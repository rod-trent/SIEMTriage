import { Queue, Worker, type Job, type Processor } from "bullmq";
import { Redis } from "ioredis";

export interface TriageJobData {
  incidentId: string;
  phase: "triage" | "deep_dive";
  /** Optional run ID; the worker creates one if absent. */
  runId?: string;
}

export const TRIAGE_QUEUE = "triage";

let cachedConn: Redis | null = null;
export function getRedis(): Redis {
  if (cachedConn) return cachedConn;
  const url = process.env.REDIS_URL ?? "redis://localhost:6379";
  const client: Redis = new Redis(url, { maxRetriesPerRequest: null });
  cachedConn = client;
  return client;
}

let cachedQueue: Queue<TriageJobData> | null = null;
export function getTriageQueue(): Queue<TriageJobData> {
  if (cachedQueue) return cachedQueue;
  cachedQueue = new Queue<TriageJobData>(TRIAGE_QUEUE, {
    connection: getRedis(),
    defaultJobOptions: { attempts: 1, removeOnComplete: 1000, removeOnFail: 1000 },
  });
  return cachedQueue;
}

export function createTriageWorker(
  processor: Processor<TriageJobData>,
  concurrency = 2,
): Worker<TriageJobData> {
  return new Worker<TriageJobData>(TRIAGE_QUEUE, processor, {
    connection: getRedis(),
    concurrency,
  });
}

/**
 * Per-run event channel for SSE streaming. The worker publishes; the web API
 * subscribes.
 */
export function runChannel(runId: string): string {
  return `triage:run:${runId}`;
}

export type StreamedEvent =
  | { kind: "tool_use"; seq: number; toolName: string; input: unknown }
  | { kind: "thought"; seq: number; text: string }
  | { kind: "verdict"; verdict: unknown }
  | { kind: "status"; status: string }
  | { kind: "error"; message: string }
  | { kind: "done" };

export async function publish(runId: string, event: StreamedEvent): Promise<void> {
  await getRedis().publish(runChannel(runId), JSON.stringify(event));
}

export function subscribe(
  runId: string,
  handler: (e: StreamedEvent) => void,
): { close: () => Promise<void> } {
  const sub = new Redis(process.env.REDIS_URL ?? "redis://localhost:6379", {
    maxRetriesPerRequest: null,
  });
  void sub.subscribe(runChannel(runId));
  sub.on("message", (_ch: string, payload: string) => {
    try {
      handler(JSON.parse(payload) as StreamedEvent);
    } catch {
      /* ignore malformed */
    }
  });
  return {
    close: async () => {
      await sub.unsubscribe();
      await sub.quit();
    },
  };
}

export type { Job, Worker } from "bullmq";
