import { NextResponse } from "next/server";
import { getServerSession, isDemoModeEnabled } from "@/lib/ahead/auth";
import { getDeliveryStats } from "@/lib/ahead/delivery";
import {
  getOperationsState,
  getPersistenceMode,
  listHazards,
  listObservations,
  listTraceForRun,
  listWarnings,
} from "@/lib/ahead/operations-store";
import { canAccessControlRoom } from "@/lib/ahead/scope";
import {
  getActiveOrLatestSimulation,
  setSimulationSpeed,
  startSimulation,
} from "@/lib/ahead/simulation-service";
import {
  getDemoZonesList,
  withOppositeCarriagewaySegments,
  withOppositeDemoCameras,
} from "@/lib/ahead/topology";

export async function GET() {
  const state = getOperationsState();
  const activeRun = await getActiveOrLatestSimulation();
  const runId = activeRun?.simulationRunId ?? null;
  const session =
    activeRun?.sessionId ? state.sessions.get(activeRun.sessionId) ?? null : null;

  const recentRuns = Array.from(state.runs.values())
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, 10);

  const observations = listObservations(runId, 60);
  const lastAnalyzedAt = observations[0]?.observedAt ?? null;

  return NextResponse.json({
    activeRun,
    runs: recentRuns,
    session,
    observations,
    lastAnalyzedAt,
    hazards: listHazards(runId),
    allHazards: listHazards(null),
    warnings: listWarnings({ runId }),
    trace: listTraceForRun(runId),
    persistenceMode: getPersistenceMode(),
    delivery: getDeliveryStats(),
    topology: {
      zones: getDemoZonesList(),
      segments: withOppositeCarriagewaySegments(),
      cameras: withOppositeDemoCameras(),
    },
  });
}

export async function POST(request: Request) {
  const session = await getServerSession();
  // Allow control-room users OR demo-mode judges to launch strictly simulated runs
  if (!isDemoModeEnabled() && (!session || !canAccessControlRoom(session.role))) {
    return NextResponse.json(
      { error: "Sign in as a highway admin or zone operator to start a simulation." },
      { status: session ? 403 : 401 }
    );
  }

  let body: { scenarioId?: string; idempotencyKey?: string; speed?: number } = {};
  try {
    body = (await request.json()) as {
      scenarioId?: string;
      idempotencyKey?: string;
      speed?: number;
    };
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid JSON." },
      { status: 400 }
    );
  }

  if (typeof body.speed === "number") {
    setSimulationSpeed(body.speed);
  }

  const scenarioId = body.scenarioId?.trim() || "fog_and_traffic_slowdown";
  const result = await startSimulation({
    scenarioId,
    createdBy: session?.name ?? "Demo Operator",
    idempotencyKey: body.idempotencyKey?.trim() || null,
  });

  if (result.error) {
    return NextResponse.json(
      { error: result.error, run: result.run },
      { status: 400 }
    );
  }

  return NextResponse.json(
    {
      runId: result.run.simulationRunId,
      run: result.run,
      session: result.session,
      trace: listTraceForRun(result.run.simulationRunId),
    },
    { status: 201 }
  );
}
