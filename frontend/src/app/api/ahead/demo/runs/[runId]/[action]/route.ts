import { NextResponse } from "next/server";
import { getServerSession, isDemoModeEnabled } from "@/lib/ahead/auth";
import { listTraceForRun } from "@/lib/ahead/operations-store";
import { canAccessControlRoom } from "@/lib/ahead/scope";
import {
  pauseSimulation,
  resetSimulation,
  resumeSimulation,
  setSimulationSpeed,
  stopSimulation,
} from "@/lib/ahead/simulation-service";

export async function POST(
  request: Request,
  context: { params: Promise<{ runId: string; action: string }> }
) {
  const session = await getServerSession();
  if (!isDemoModeEnabled() && (!session || !canAccessControlRoom(session.role))) {
    return NextResponse.json(
      { error: "Control-room authorization required." },
      { status: session ? 403 : 401 }
    );
  }

  const { runId, action } = await context.params;

  if (action === "pause") {
    const run = await pauseSimulation(runId);
    if (!run) return NextResponse.json({ error: "Run not found." }, { status: 404 });
    return NextResponse.json({ run, trace: listTraceForRun(runId) });
  }
  if (action === "resume") {
    const run = await resumeSimulation(runId);
    if (!run) return NextResponse.json({ error: "Run not found." }, { status: 404 });
    return NextResponse.json({ run, trace: listTraceForRun(runId) });
  }
  if (action === "stop") {
    const run = await stopSimulation(runId);
    if (!run) return NextResponse.json({ error: "Run not found." }, { status: 404 });
    return NextResponse.json({ run, trace: listTraceForRun(runId) });
  }
  if (action === "speed") {
    const body = (await request.json().catch(() => ({}))) as { speed?: number };
    const speed = setSimulationSpeed(Number(body.speed));
    return NextResponse.json({ speed });
  }
  if (action === "reset") {
    const body = (await request.json().catch(() => ({}))) as { scenarioId?: string };
    const result = await resetSimulation({
      runId,
      scenarioIdOverride: body.scenarioId,
      createdBy: session?.name ?? "Demo Operator",
    });
    return NextResponse.json({
      runId: result.run.simulationRunId,
      run: result.run,
      session: result.session,
      trace: listTraceForRun(result.run.simulationRunId),
    });
  }

  return NextResponse.json(
    { error: `Unsupported action "${action}". Use pause, resume, stop, or reset.` },
    { status: 400 }
  );
}
