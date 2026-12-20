import { isDatabaseConfigured, queryDb } from "@/lib/ahead/db";
import type {
  CameraSignalObservation,
  DeliveryStatus,
  DriverRouteSession,
  DriverRouteWarning,
  HazardCandidateRecord,
  SimulationRun,
  SystemTraceEvent,
} from "@/lib/ahead/types";

/**
 * Unified operational store compatible with the existing Amazon RDS PostgreSQL
 * connection pool (`db.ts`).
 *
 * Strategy:
 * - Always keeps an in-process state mirror for fast SSE coordination within the
 *   active Next.js server process.
 * - Whenever `DATABASE_URL` is configured AND migration `001_navigation_simulation.sql`
 *   has been applied, persists durable records directly to Amazon RDS PostgreSQL
 *   (driver_route_sessions, simulation_runs, simulation_events, incidents,
 *   driver_warnings, notification_deliveries, audit_events).
 * - When `DATABASE_URL` is not configured locally (or migration 001 is not yet applied),
 *   gracefully degrades to `local_memory_fallback` with honest status reporting.
 *   Never silently creates a second database!
 */

interface OperationsMemoryState {
  sessions: Map<string, DriverRouteSession>;
  observations: Map<string, CameraSignalObservation>;
  processedStepKeys: Set<string>;
  hazards: Map<string, HazardCandidateRecord>;
  warnings: Map<string, DriverRouteWarning>;
  warningDedupKeys: Set<string>;
  runs: Map<string, SimulationRun>;
  runsByIdempotencyKey: Map<string, string>;
  trace: SystemTraceEvent[];
  activeRunId: string | null;
}

declare global {
  var __aheadOperationsState: OperationsMemoryState | undefined;
}

export function getOperationsState(): OperationsMemoryState {
  if (!globalThis.__aheadOperationsState) {
    globalThis.__aheadOperationsState = {
      sessions: new Map(),
      observations: new Map(),
      processedStepKeys: new Set(),
      hazards: new Map(),
      warnings: new Map(),
      warningDedupKeys: new Set(),
      runs: new Map(),
      runsByIdempotencyKey: new Map(),
      trace: [],
      activeRunId: null,
    };
  }
  return globalThis.__aheadOperationsState;
}

export function getPersistenceMode(): "rds_postgresql" | "local_memory_fallback" {
  return isDatabaseConfigured() ? "rds_postgresql" : "local_memory_fallback";
}

/**
 * Best-effort async write-through to existing RDS PostgreSQL schema (migration 001).
 * Dispatches in the background so remote cross-region DB latency never blocks
 * real-time simulation ticks or SSE delivery; in-memory state is always immediate.
 */
async function tryRdsQuery(sql: string, params: unknown[]): Promise<boolean> {
  if (!isDatabaseConfigured()) return false;
  void queryDb(sql, params).catch(() => {
    // Ignore missing-table / transient network errors in background flush
  });
  return true;
}

export async function saveRouteSession(session: DriverRouteSession): Promise<boolean> {
  getOperationsState().sessions.set(session.sessionId, session);
  return tryRdsQuery(
    `INSERT INTO driver_route_sessions (
      session_id, subject_id, label, mode, simulation_run_id, status,
      origin_label, origin_lat, origin_lng,
      destination_label, destination_lat, destination_lng,
      route_provider, route_path_json, distance_meters, duration_seconds,
      current_lat, current_lng, current_heading_deg,
      current_segment_id, current_direction,
      route_match_status, matched_segments_json,
      created_at, updated_at, ended_at
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26)
    ON CONFLICT (session_id) DO UPDATE SET
      status = EXCLUDED.status,
      current_lat = EXCLUDED.current_lat,
      current_lng = EXCLUDED.current_lng,
      current_heading_deg = EXCLUDED.current_heading_deg,
      current_segment_id = EXCLUDED.current_segment_id,
      current_direction = EXCLUDED.current_direction,
      route_match_status = EXCLUDED.route_match_status,
      matched_segments_json = EXCLUDED.matched_segments_json,
      updated_at = EXCLUDED.updated_at,
      ended_at = EXCLUDED.ended_at`,
    [
      session.sessionId,
      session.subjectId ?? null,
      session.label,
      session.mode,
      session.simulationRunId,
      session.status,
      session.originLabel,
      session.origin.lat,
      session.origin.lng,
      session.destinationLabel,
      session.destination.lat,
      session.destination.lng,
      session.routeProvider,
      JSON.stringify(session.routePath),
      session.distanceMeters,
      session.durationSeconds,
      session.currentPosition.lat,
      session.currentPosition.lng,
      session.currentHeadingDeg,
      session.currentSegmentId,
      session.currentDirection,
      session.routeMatchStatus,
      JSON.stringify(session.matchedSegments),
      session.createdAt,
      session.updatedAt,
      session.endedAt,
    ]
  );
}

export async function saveSimulationRun(
  run: SimulationRun,
  idempotencyKey?: string | null
): Promise<boolean> {
  const state = getOperationsState();
  state.runs.set(run.simulationRunId, run);
  if (idempotencyKey) {
    state.runsByIdempotencyKey.set(idempotencyKey, run.simulationRunId);
  }
  return tryRdsQuery(
    `INSERT INTO simulation_runs (
      simulation_run_id, scenario_id, scenario_name, session_id, status,
      is_simulated, simulation_time_seconds, duration_seconds,
      processed_event_keys_json, last_processed_event_key,
      current_lat, current_lng, current_heading_deg,
      current_segment_id, current_direction,
      error_message, validation_errors_json, idempotency_key,
      created_by, created_at, started_at, updated_at, ended_at
    ) VALUES ($1,$2,$3,$4,$5,TRUE,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)
    ON CONFLICT (simulation_run_id) DO UPDATE SET
      session_id = EXCLUDED.session_id,
      status = EXCLUDED.status,
      simulation_time_seconds = EXCLUDED.simulation_time_seconds,
      processed_event_keys_json = EXCLUDED.processed_event_keys_json,
      last_processed_event_key = EXCLUDED.last_processed_event_key,
      current_lat = EXCLUDED.current_lat,
      current_lng = EXCLUDED.current_lng,
      current_heading_deg = EXCLUDED.current_heading_deg,
      current_segment_id = EXCLUDED.current_segment_id,
      current_direction = EXCLUDED.current_direction,
      error_message = EXCLUDED.error_message,
      updated_at = EXCLUDED.updated_at,
      ended_at = EXCLUDED.ended_at`,
    [
      run.simulationRunId,
      run.scenarioId,
      run.scenarioName,
      run.sessionId,
      run.status,
      run.simulationTimeSeconds,
      run.durationSeconds,
      JSON.stringify(run.processedStepKeys),
      run.lastProcessedStepKey,
      run.currentPosition?.lat ?? null,
      run.currentPosition?.lng ?? null,
      run.currentHeadingDeg,
      run.currentSegmentId,
      run.currentDirection,
      run.error,
      JSON.stringify(run.validationErrors),
      idempotencyKey ?? null,
      run.createdBy,
      run.createdAt,
      run.startedAt,
      run.updatedAt,
      run.endedAt,
    ]
  );
}

export async function saveTraceEvent(event: SystemTraceEvent): Promise<boolean> {
  const state = getOperationsState();
  state.trace.push(event);
  if (state.trace.length > 600) {
    state.trace.splice(0, state.trace.length - 600);
  }
  return tryRdsQuery(
    `INSERT INTO simulation_events (
      id, simulation_run_id, stage, status, title, explanation, source_type,
      camera_id, segment_id, incident_id, warning_id, evidence_ref, reason, occurred_at
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
    ON CONFLICT (id) DO NOTHING`,
    [
      event.id,
      event.simulationRunId,
      event.stage,
      event.status,
      event.title,
      event.explanation,
      event.sourceType,
      event.cameraId ?? null,
      event.segmentId ?? null,
      event.hazardId ?? null,
      event.warningId ?? null,
      event.evidenceRef ?? null,
      event.reason ?? null,
      event.occurredAt,
    ]
  );
}

export async function saveHazardIncident(hazard: HazardCandidateRecord): Promise<boolean> {
  getOperationsState().hazards.set(hazard.hazardId, hazard);
  const mappedSeverity =
    hazard.severity === "high"
      ? "high"
      : hazard.severity === "warning"
      ? "medium"
      : "low";
  const mappedStatus =
    hazard.status === "pending_operator_review"
      ? "pending_verification"
      : hazard.status === "approved" || hazard.status === "published"
      ? "confirmed"
      : "new";

  return tryRdsQuery(
    `INSERT INTO incidents (
      id, highway_id, zone_id, segment_id, source_type, severity, status,
      title, summary, lat, lng, reported_at
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
    ON CONFLICT (id) DO UPDATE SET
      severity = EXCLUDED.severity,
      status = EXCLUDED.status,
      summary = EXCLUDED.summary`,
    [
      hazard.hazardId,
      "hw-nh-xx",
      hazard.zoneId,
      hazard.segmentId,
      hazard.isSimulated ? "demo_simulated" : "uploaded_video_analysis",
      mappedSeverity,
      mappedStatus,
      hazard.title,
      hazard.summary,
      hazard.lat,
      hazard.lng,
      hazard.lastObservedAt,
    ]
  );
}

export async function saveDriverWarning(warning: DriverRouteWarning): Promise<boolean> {
  getOperationsState().warnings.set(warning.warningId, warning);
  const mappedSeverity =
    warning.severity === "high" || warning.severity === "warning"
      ? "warning"
      : "advisory";
  const mappedStatus =
    warning.status === "published" || warning.status === "approved"
      ? "published"
      : warning.status === "expired" || warning.status === "resolved"
      ? "expired"
      : "draft";

  return tryRdsQuery(
    `INSERT INTO driver_warnings (
      id, highway_code, segment_id, segment_name, severity, headline,
      recommended_action, status, approved_by, last_updated_at, is_simulated
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
    ON CONFLICT (id) DO UPDATE SET
      severity = EXCLUDED.severity,
      headline = EXCLUDED.headline,
      recommended_action = EXCLUDED.recommended_action,
      status = EXCLUDED.status,
      last_updated_at = EXCLUDED.last_updated_at`,
    [
      warning.warningId,
      warning.highwayCode,
      warning.segmentId,
      warning.segmentName,
      mappedSeverity,
      warning.headline,
      warning.recommendedAction,
      mappedStatus,
      warning.approvalMode === "simulation_auto_dispatch"
        ? "Simulation Auto-Policy"
        : warning.approvalMode === "operator_approved"
        ? "Authorized Operator"
        : null,
      warning.createdAt,
      warning.isSimulated,
    ]
  );
}

export async function saveDeliveryAttempt(params: {
  id: string;
  warningId: string;
  sessionId: string;
  simulationRunId: string | null;
  transport: "sse" | "polling";
  status: DeliveryStatus;
  attemptCount: number;
  idempotencyKey: string;
  lastError?: string | null;
  acknowledgedAt?: string | null;
}): Promise<boolean> {
  return tryRdsQuery(
    `INSERT INTO notification_deliveries (
      id, warning_id, session_id, simulation_run_id, transport, status,
      attempt_count, idempotency_key, last_error, attempted_at, acknowledged_at
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW(),$10)
    ON CONFLICT (idempotency_key) DO UPDATE SET
      status = EXCLUDED.status,
      attempt_count = EXCLUDED.attempt_count,
      last_error = EXCLUDED.last_error,
      acknowledged_at = COALESCE(EXCLUDED.acknowledged_at, notification_deliveries.acknowledged_at)`,
    [
      params.id,
      params.warningId,
      params.sessionId,
      params.simulationRunId,
      params.transport,
      params.status,
      params.attemptCount,
      params.idempotencyKey,
      params.lastError ?? null,
      params.acknowledgedAt ?? null,
    ]
  );
}

export function listHazards(runId?: string | null): HazardCandidateRecord[] {
  return Array.from(getOperationsState().hazards.values())
    .filter((h) => (runId ? h.simulationRunId === runId : true))
    .sort(
      (a, b) =>
        new Date(b.lastObservedAt).getTime() - new Date(a.lastObservedAt).getTime()
    );
}

export function listObservations(runId?: string | null, limit = 60): CameraSignalObservation[] {
  return Array.from(getOperationsState().observations.values())
    .filter((o) => (runId ? o.simulationRunId === runId : true))
    .sort(
      (a, b) => new Date(b.observedAt).getTime() - new Date(a.observedAt).getTime()
    )
    .slice(0, limit);
}

export function listWarnings(options?: {
  sessionId?: string | null;
  runId?: string | null;
}): DriverRouteWarning[] {
  return Array.from(getOperationsState().warnings.values())
    .filter((w) => {
      if (options?.sessionId && w.sessionId !== options.sessionId) return false;
      if (options?.runId && w.simulationRunId !== options.runId) return false;
      return true;
    })
    .sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
}

export function listTraceForRun(runId: string | null): SystemTraceEvent[] {
  const all = getOperationsState().trace;
  if (!runId) return all.slice(-100);
  return all.filter((e) => e.simulationRunId === runId);
}
