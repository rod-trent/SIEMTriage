#!/usr/bin/env tsx
import { runTriageAgent, type TriageStep } from "@triage/agent-core";
import {
  createTriageWorker,
  publish,
  type TriageJobData,
} from "@triage/queue";
import {
  getDb,
  incidents,
  triageRuns,
  toolCalls,
  agentThoughts,
} from "@triage/db";
import { eq } from "drizzle-orm";

const db = getDb();

const worker = createTriageWorker(async (job) => {
  const { incidentId, phase } = job.data as TriageJobData;
  let runId = job.data.runId;

  const [run] = await db
    .insert(triageRuns)
    .values({
      ...(runId ? { id: runId } : {}),
      incidentId,
      phase,
      status: "running",
    })
    .returning();
  if (!run) throw new Error("Failed to create triage run row");
  runId = run.id;

  await db
    .update(incidents)
    .set({ status: "running" })
    .where(eq(incidents.id, incidentId));

  await publish(runId, { kind: "status", status: "running" });

  let seq = 0;
  let toolCallCount = 0;
  const onStep = async (s: TriageStep) => {
    seq++;
    if (s.kind === "tool_use") {
      toolCallCount++;
      const d = s.detail as { name: string; input: unknown };
      await db.insert(toolCalls).values({
        runId,
        seq,
        toolName: d.name,
        input: d.input as object,
      });
      await publish(runId, {
        kind: "tool_use",
        seq,
        toolName: d.name,
        input: d.input,
      });
    } else if (s.kind === "thought") {
      const text = String(s.detail);
      await db.insert(agentThoughts).values({ runId, seq, text });
      await publish(runId, { kind: "thought", seq, text });
    } else if (s.kind === "error") {
      await publish(runId, { kind: "error", message: String(s.detail) });
    }
  };

  try {
    const result = await runTriageAgent(incidentId, {
      onStep: (s) => {
        void onStep(s);
      },
    });

    const verdict = result.verdict;
    const finalStatus = verdict
      ? verdict.needsDeepDive
        ? "awaiting_decision"
        : "awaiting_decision"
      : "error";

    await db
      .update(triageRuns)
      .set({
        finishedAt: new Date(),
        status: finalStatus,
        toolCalls: toolCallCount,
        durationMs: result.durationMs,
        verdict: verdict as object | undefined,
        classification: verdict?.classification,
        confidence: verdict?.confidence,
        needsDeepDive: verdict?.needsDeepDive,
      })
      .where(eq(triageRuns.id, runId));

    await db
      .update(incidents)
      .set({ status: finalStatus, lastSeenAt: new Date() })
      .where(eq(incidents.id, incidentId));

    if (verdict) await publish(runId, { kind: "verdict", verdict });
    await publish(runId, { kind: "status", status: finalStatus });
    await publish(runId, { kind: "done" });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await db
      .update(triageRuns)
      .set({ status: "error", finishedAt: new Date(), error: msg })
      .where(eq(triageRuns.id, runId));
    await db
      .update(incidents)
      .set({ status: "error" })
      .where(eq(incidents.id, incidentId));
    await publish(runId, { kind: "error", message: msg });
    await publish(runId, { kind: "done" });
    throw err;
  }
});

worker.on("ready", () => {
  process.stdout.write(`[worker] ready, listening on queue 'triage'\n`);
});
worker.on("failed", (job, err) => {
  process.stderr.write(`[worker] job ${job?.id} failed: ${err.message}\n`);
});

const shutdown = async (): Promise<void> => {
  process.stdout.write(`[worker] shutting down…\n`);
  await worker.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
