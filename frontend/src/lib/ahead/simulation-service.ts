import crypto from "node:crypto";
import { publishDelivery } from "@/lib/ahead/delivery";
import {
  processCameraObservation,
  refreshSessionWarnings,
} from "@/lib/ahead/hazard-engine";
import {
  getOperationsState,
  getPersistenceMode,
  listHazards,
  listObservations,
  listWarnings,
  saveRouteSession,
  saveSimulationRun,
  saveTraceEvent,
} from "@/lib/ahead/operations-store";
import {
  interpolateScenarioPath,
  matchRouteToDirectedSegments,
  polylineLengthMeters,
  validateSimulationScenario,
} from "@/lib/ahead/route-matching";
import { getSimulationScenario } from "@/lib/ahead/scenarios";
import {
  withOppositeCarriagewaySegments,
  withOppositeDemoCameras,
} from "@/lib/ahead/topology";
import type { DriverRouteSession, SimulationRun } from "@/lib/ahead/types";

interface ClockState {
  timer: ReturnType<typeof setInterval> | null;
  lastWallMs: Map<string, number>;
  lastPersistMs: Map<string, number>;
  ticking: Set<string>;
  speedMultiplier: number;
}

declare global {
  var __aheadSimClock: ClockState | undefined;
}

function getClock(): ClockState {
  if (!globalThis.__aheadSimClock) {
    globalThis.__aheadSimClock = {
      timer: null,
      lastWallMs: new Map(),
      lastPersistMs: new Map(),
      ticking: new Set(),
      speedMultiplier: 2,
    };
  }
  if (!globalThis.__aheadSimClock.lastPersistMs) {
    globalThis.__aheadSimClock.lastPersistMs = new Map();
  }
  if (!globalThis.__aheadSimClock.speedMultiplier) {
    globalThis.__aheadSimClock.speedMultiplier = 2;
  }
  return globalThis.__aheadSimClock;
}

export function setSimulationSpeed(speed: number): number {
  const allowed = [1, 2, 4];
  const next = allowed.includes(speed) ? speed : 2;
  getClock().speedMultiplier = next;
  return next;
}

export function getSimulationSpeed(): number {
  return getClock().speedMultiplier;
}

function ensureClockRunning(): void {
  const clock = getClock();
  if (clock.timer) return;
  clock.timer = setInterval(() => {
    const state = getOperationsState();
    let active = 0;
    for (const run of state.runs.values()) {
      if (run.status === "running") {
        active += 1;
        void tickRun(run.simulationRunId);
      }
    }
    if (active === 0 && clock.timer) {
      clearInterval(clock.timer);
      clock.timer = null;
    }
  }, 150);
  if (typeof clock.timer.unref === "function") {
    clock.timer.unref();
  }
}

function broadcastRun(run: SimulationRun): void {
  const channels = ["admin:global", `run:${run.simulationRunId}`];
  if (run.sessionId) channels.push(`driver:${run.sessionId}`);
  publishDelivery(channels, {
    type: "run_updated",
    simulationRunId: run.simulationRunId,
    sessionId: run.sessionId,
    isSimulated: true,
    payload: run,
  });
}

export async function startSimulation(params: {
  scenarioId: string;
  createdBy: string;
  idempotencyKey?: string | null;
}): Promise<{ run: SimulationRun; session: DriverRouteSession | null; error?: string }> {
  const state = getOperationsState();

  // Idempotent start guard against double-clicks / retries
  if (params.idempotencyKey && state.runsByIdempotencyKey.has(params.idempotencyKey)) {
    const existingId = state.runsByIdempotencyKey.get(params.idempotencyKey)!;
    const existing = state.runs.get(existingId);
    if (existing) {
      const session = existing.sessionId ? state.sessions.get(existing.sessionId) ?? null : null;
      return { run: existing, session };
    }
  }

  const scenario = getSimulationScenario(params.scenarioId);
  const nowIso = new Date().toISOString();
  const runId = `run-${crypto.randomUUID().slice(0, 8)}`;

  if (!scenario) {
    const failed: SimulationRun = {
      simulationRunId: runId,
      scenarioId: params.scenarioId,
      scenarioName: params.scenarioId,
      sessionId: null,
      status: "failed",
      isSimulated: true,
      simulationTimeSeconds: 0,
      durationSeconds: 0,
      processedStepKeys: [],
      lastProcessedStepKey: null,
      currentPosition: null,
      currentHeadingDeg: 0,
      currentSegmentId: null,
      currentDirection: null,
      observationCount: 0,
      hazardCount: 0,
      warningCount: 0,
      persistenceMode: getPersistenceMode(),
      deliveryTransport: "sse",
      createdBy: params.createdBy,
      createdAt: nowIso,
      startedAt: null,
      updatedAt: nowIso,
      endedAt: nowIso,
      error: `Unknown scenario "${params.scenarioId}".`,
      validationErrors: [`Unknown scenario "${params.scenarioId}".`],
    };
    await saveSimulationRun(failed, params.idempotencyKey);
    return { run: failed, session: null, error: failed.error ?? undefined };
  }

  // Stop any previously active run so driver, admin, and trace share ONE active run
  if (state.activeRunId && state.runs.has(state.activeRunId)) {
    const prev = state.runs.get(state.activeRunId)!;
    if (prev.status === "running" || prev.status === "paused") {
      await stopSimulation(prev.simulationRunId);
    }
  }

  const segments = withOppositeCarriagewaySegments();
  const cameras = withOppositeDemoCameras();
  const validation = validateSimulationScenario(scenario, segments, cameras);

  const run: SimulationRun = {
    simulationRunId: runId,
    scenarioId: scenario.scenarioId,
    scenarioName: scenario.name,
    sessionId: null,
    status: validation.valid ? "ready" : "failed",
    isSimulated: true,
    simulationTimeSeconds: 0,
    durationSeconds: scenario.durationSeconds,
    processedStepKeys: [],
    lastProcessedStepKey: null,
    currentPosition: { lat: scenario.path[0].lat, lng: scenario.path[0].lng },
    currentHeadingDeg: 0,
    currentSegmentId: scenario.path[0].segmentId,
    currentDirection: scenario.path[0].direction,
    observationCount: 0,
    hazardCount: 0,
    warningCount: 0,
    persistenceMode: getPersistenceMode(),
    deliveryTransport: "sse",
    createdBy: params.createdBy,
    createdAt: nowIso,
    startedAt: null,
    updatedAt: nowIso,
    endedAt: validation.valid ? null : nowIso,
    error: validation.valid ? null : `Validation failed: ${validation.errors.join("; ")}`,
    validationErrors: validation.errors,
  };

  if (!validation.valid) {
    await saveSimulationRun(run, params.idempotencyKey);
    return { run, session: null, error: run.error ?? undefined };
  }

  const routePath = scenario.path.map((p) => ({ lat: p.lat, lng: p.lng }));
  const routeMatch = matchRouteToDirectedSegments(routePath, segments);
  const distM = Math.round(polylineLengthMeters(routePath));
  const initPos = interpolateScenarioPath(scenario.path, 0);

  const session: DriverRouteSession = {
    sessionId: `sim-${runId}`,
    subjectId: params.createdBy,
    label: "Simulated Driver · NH-XX Southbound",
    mode: "simulation",
    simulationRunId: runId,
    status: "active",
    originLabel: scenario.originLabel,
    origin: routePath[0],
    destinationLabel: scenario.destinationLabel,
    destination: routePath[routePath.length - 1],
    routeProvider: "nh-xx-corridor-graph",
    routePath,
    distanceMeters: distM,
    durationSeconds: Math.round(distM / (65 / 3.6)),
    currentPosition: initPos?.position ?? routePath[0],
    currentHeadingDeg: initPos?.headingDeg ?? 145,
    currentSegmentId: initPos?.segmentId ?? scenario.path[0].segmentId,
    currentDirection: initPos?.direction ?? scenario.path[0].direction,
    routeMatchStatus: routeMatch.status,
    matchedSegments: routeMatch.matches,
    createdAt: nowIso,
    updatedAt: nowIso,
    endedAt: null,
  };

  await saveRouteSession(session);

  run.sessionId = session.sessionId;
  run.currentPosition = session.currentPosition;
  run.currentHeadingDeg = session.currentHeadingDeg;
  run.status = "running";
  run.startedAt = nowIso;
  run.updatedAt = nowIso;
  state.activeRunId = runId;
  await saveSimulationRun(run, params.idempotencyKey);

  getClock().lastWallMs.set(runId, Date.now());

  const t1 = {
    id: `tr-${crypto.randomUUID().slice(0, 8)}`,
    simulationRunId: runId,
    stage: "route_selected" as const,
    status: "completed" as const,
    title: "Route selected",
    explanation: `${scenario.originLabel} → ${scenario.destinationLabel} (${(
      distM / 1000
    ).toFixed(1)} km) matched across ${routeMatch.matches.length} directed segment(s).`,
    sourceType: "simulated" as const,
    segmentId: session.currentSegmentId,
    occurredAt: nowIso,
  };
  await saveTraceEvent(t1);
  publishDelivery(["admin:global", `run:${runId}`], {
    type: "trace_added",
    simulationRunId: runId,
    sessionId: session.sessionId,
    isSimulated: true,
    payload: t1,
  });

  const t2 = {
    id: `tr-${crypto.randomUUID().slice(0, 8)}`,
    simulationRunId: runId,
    stage: "driver_movement_started" as const,
    status: "completed" as const,
    title: "Simulated driver movement started",
    explanation: `Authoritative backend simulation clock started for session ${session.sessionId} (persistence: ${run.persistenceMode}).`,
    sourceType: "simulated" as const,
    segmentId: session.currentSegmentId,
    occurredAt: new Date().toISOString(),
  };
  await saveTraceEvent(t2);
  publishDelivery(["admin:global", `run:${runId}`], {
    type: "trace_added",
    simulationRunId: runId,
    sessionId: session.sessionId,
    isSimulated: true,
    payload: t2,
  });

  broadcastRun(run);
  ensureClockRunning();
  return { run, session };
}

export async function tickRun(runId: string): Promise<SimulationRun | null> {
  const state = getOperationsState();
  const clock = getClock();
  const run = state.runs.get(runId);
  if (!run || run.status !== "running" || clock.ticking.has(runId)) return run ?? null;

  clock.ticking.add(runId);
  try {
    const scenario = getSimulationScenario(run.scenarioId);
    if (!scenario) return run;

    const nowMs = Date.now();
    const lastMs = clock.lastWallMs.get(runId) ?? nowMs;
    const dt = Math.max(0, Math.min(5, ((nowMs - lastMs) / 1000) * clock.speedMultiplier));
    clock.lastWallMs.set(runId, nowMs);

    run.simulationTimeSeconds = Math.min(
      scenario.durationSeconds,
      Number((run.simulationTimeSeconds + dt).toFixed(2))
    );
    run.updatedAt = new Date(nowMs).toISOString();

    const interp = interpolateScenarioPath(scenario.path, run.simulationTimeSeconds);
    if (interp) {
      run.currentPosition = interp.position;
      run.currentHeadingDeg = interp.headingDeg;
      run.currentSegmentId = interp.segmentId;
      run.currentDirection = interp.direction;

      if (run.sessionId && state.sessions.has(run.sessionId)) {
        const session = state.sessions.get(run.sessionId)!;
        session.currentPosition = interp.position;
        session.currentHeadingDeg = interp.headingDeg;
        session.currentSegmentId = interp.segmentId;
        session.currentDirection = interp.direction;
        session.updatedAt = run.updatedAt;
        await refreshSessionWarnings(session.sessionId);

        publishDelivery(
          ["admin:global", `run:${runId}`, `driver:${session.sessionId}`],
          {
            type: "position_updated",
            simulationRunId: runId,
            sessionId: session.sessionId,
            isSimulated: true,
            payload: {
              position: interp.position,
              headingDeg: interp.headingDeg,
              segmentId: interp.segmentId,
              direction: interp.direction,
              simulationTimeSeconds: run.simulationTimeSeconds,
            },
          }
        );
      }
    }

    for (const step of scenario.steps) {
      if (
        step.atSeconds <= run.simulationTimeSeconds &&
        !run.processedStepKeys.includes(step.stepKey)
      ) {
        run.processedStepKeys.push(step.stepKey);
        run.lastProcessedStepKey = step.stepKey;

        await processCameraObservation({
          stepKey: step.stepKey,
          cameraId: step.cameraId,
          segmentId: step.segmentId,
          direction: step.direction,
          observedAt: new Date(nowMs).toISOString(),
          sourceType: "simulated",
          hazardCategory: step.hazardCategory,
          fogIndicator: step.fogIndicator,
          imageQuality: step.imageQuality,
          relativeMovement: step.relativeMovement,
          vehicleDensity: step.vehicleDensity,
          score: step.score,
          confidence: step.confidence,
          evidenceRef: step.evidenceRef,
          note: step.note,
          verifiedSimulationRunId: runId,
        });
      }
    }

    run.observationCount = listObservations(runId, 200).length;
    run.hazardCount = listHazards(runId).length;
    run.warningCount = listWarnings({ runId }).length;

    if (run.simulationTimeSeconds >= scenario.durationSeconds) {
      run.status = "completed";
      run.endedAt = new Date(nowMs).toISOString();
      if (run.sessionId && state.sessions.has(run.sessionId)) {
        const s = state.sessions.get(run.sessionId)!;
        s.status = "ended";
        s.endedAt = run.endedAt;
        await saveRouteSession(s);
      }
      const tr = {
        id: `tr-${crypto.randomUUID().slice(0, 8)}`,
        simulationRunId: runId,
        stage: "hazard_resolved_or_expired" as const,
        status: "completed" as const,
        title: "Simulation completed",
        explanation: `Scenario "${scenario.name}" finished at ${scenario.durationSeconds}s (${run.observationCount} observations, ${run.hazardCount} hazards, ${run.warningCount} warnings).`,
        sourceType: "simulated" as const,
        occurredAt: run.endedAt,
      };
      await saveTraceEvent(tr);
      publishDelivery(["admin:global", `run:${runId}`], {
        type: "trace_added",
        simulationRunId: runId,
        sessionId: run.sessionId,
        isSimulated: true,
        payload: tr,
      });
    }

    const lastPersist = clock.lastPersistMs.get(runId) ?? 0;
    if (run.status !== "running" || nowMs - lastPersist >= 2000) {
      clock.lastPersistMs.set(runId, nowMs);
      await saveSimulationRun(run);
    }
    broadcastRun(run);
    return run;
  } finally {
    clock.ticking.delete(runId);
  }
}

export async function pauseSimulation(runId: string): Promise<SimulationRun | null> {
  const state = getOperationsState();
  const run = state.runs.get(runId);
  if (!run || run.status !== "running") return run ?? null;
  await tickRun(runId);
  if (run.status === "running") {
    run.status = "paused";
    run.updatedAt = new Date().toISOString();
    getClock().lastWallMs.delete(runId);
    await saveSimulationRun(run);
    broadcastRun(run);
  }
  return run;
}

export async function resumeSimulation(runId: string): Promise<SimulationRun | null> {
  const state = getOperationsState();
  const run = state.runs.get(runId);
  if (!run || run.status !== "paused") return run ?? null;
  run.status = "running";
  run.updatedAt = new Date().toISOString();
  getClock().lastWallMs.set(runId, Date.now());
  await saveSimulationRun(run);
  broadcastRun(run);
  ensureClockRunning();
  return run;
}

export async function stopSimulation(runId: string): Promise<SimulationRun | null> {
  const state = getOperationsState();
  const run = state.runs.get(runId);
  if (!run) return null;
  if (run.status === "running" || run.status === "paused" || run.status === "ready") {
    run.status = "stopped";
    run.endedAt = new Date().toISOString();
    run.updatedAt = run.endedAt;
    getClock().lastWallMs.delete(runId);
    if (run.sessionId && state.sessions.has(run.sessionId)) {
      const s = state.sessions.get(run.sessionId)!;
      s.status = "ended";
      s.endedAt = run.endedAt;
      await saveRouteSession(s);
    }
    await saveSimulationRun(run);
    const tr = {
      id: `tr-${crypto.randomUUID().slice(0, 8)}`,
      simulationRunId: runId,
      stage: "hazard_resolved_or_expired" as const,
      status: "completed" as const,
      title: "Simulation stopped",
      explanation: `Run ${runId} stopped at ${run.simulationTimeSeconds.toFixed(1)}s. Audit trail preserved.`,
      sourceType: "simulated" as const,
      occurredAt: run.endedAt,
    };
    await saveTraceEvent(tr);
    publishDelivery(["admin:global", `run:${runId}`], {
      type: "trace_added",
      simulationRunId: runId,
      sessionId: run.sessionId,
      isSimulated: true,
      payload: tr,
    });
    broadcastRun(run);
  }
  return run;
}

export async function resetSimulation(params: {
  runId: string;
  scenarioIdOverride?: string;
  createdBy: string;
}): Promise<{ run: SimulationRun; session: DriverRouteSession | null; error?: string }> {
  const state = getOperationsState();
  const prev = state.runs.get(params.runId);
  const scenarioId =
    params.scenarioIdOverride ?? prev?.scenarioId ?? "fog_and_traffic_slowdown";
  if (prev) await stopSimulation(prev.simulationRunId);
  return startSimulation({ scenarioId, createdBy: params.createdBy });
}

export async function getActiveOrLatestSimulation(): Promise<SimulationRun | null> {
  const state = getOperationsState();
  const clock = getClock();
  if (state.activeRunId && state.runs.has(state.activeRunId)) {
    const run = state.runs.get(state.activeRunId)!;
    // Only catch up the clock on read if the server interval hasn't ticked recently,
    // preventing GET -> SSE broadcast -> GET feedback loops.
    const lastMs = clock.lastWallMs.get(run.simulationRunId) ?? 0;
    if (run.status === "running" && (!clock.timer || Date.now() - lastMs > 1800)) {
      await tickRun(run.simulationRunId);
    } else if (run.status === "running" && !clock.timer) {
      ensureClockRunning();
    }
    return run;
  }
  const latest = Array.from(state.runs.values()).sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  )[0];
  return latest ?? null;
}

export async function getSimulationById(runId: string): Promise<SimulationRun | null> {
  const state = getOperationsState();
  const clock = getClock();
  const run = state.runs.get(runId);
  if (!run) return null;
  const lastMs = clock.lastWallMs.get(runId) ?? 0;
  if (run.status === "running" && (!clock.timer || Date.now() - lastMs > 1800)) {
    await tickRun(runId);
  }
  return run;
}
