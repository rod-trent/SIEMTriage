import type { NextRequest } from "next/server";
import {
  isDemoMode,
  getReplaySteps,
  runIdToIncidentId,
  type AgentStep,
} from "@/lib/data";

export const dynamic = "force-dynamic";

interface Ctx {
  params: Promise<{ runId: string }>;
}

export async function GET(_req: NextRequest, ctx: Ctx): Promise<Response> {
  const { runId } = await ctx.params;
  const encoder = new TextEncoder();

  if (isDemoMode()) {
    const incidentId = runIdToIncidentId(runId);
    const steps = incidentId ? await getReplaySteps(incidentId) : null;
    const stream = new ReadableStream({
      async start(controller) {
        const send = (obj: unknown) =>
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
        send({ kind: "status", status: "running" });
        if (!steps || steps.length === 0) {
          send({ kind: "status", status: "awaiting_decision" });
          send({ kind: "done" });
          controller.close();
          return;
        }
        let seq = 0;
        for (const s of steps) {
          await new Promise((r) => setTimeout(r, 400));
          seq++;
          if (s.kind === "tool_use") {
            const d = s.detail as { name: string; input: unknown };
            send({
              kind: "tool_use",
              seq,
              toolName: d.name,
              input: d.input,
            });
          } else if (s.kind === "thought") {
            send({ kind: "thought", seq, text: String(s.detail) });
          } else if (s.kind === "error") {
            send({ kind: "error", message: String(s.detail) });
          }
        }
        send({ kind: "status", status: "awaiting_decision" });
        send({ kind: "done" });
        controller.close();
      },
    });
    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  }

  // Production: subscribe to Redis pub/sub
  const { subscribe } = await import("@triage/queue");
  type StreamedEvent = Parameters<Parameters<typeof subscribe>[1]>[0];
  let closed = false;
  let sub: { close: () => Promise<void> } | null = null;
  const stream = new ReadableStream({
    start(controller) {
      const send = (e: StreamedEvent) => {
        if (closed) return;
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\n\n`));
        if (e.kind === "done") {
          closed = true;
          void sub?.close();
          controller.close();
        }
      };
      const heartbeat = setInterval(() => {
        if (closed) return;
        controller.enqueue(encoder.encode(`: keep-alive\n\n`));
      }, 15_000);
      sub = subscribe(runId, send);
      // @ts-expect-error - controller cancel
      controller.onCancel = () => {
        clearInterval(heartbeat);
        void sub?.close();
      };
    },
    cancel() {
      closed = true;
      void sub?.close();
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}

export type { AgentStep };
