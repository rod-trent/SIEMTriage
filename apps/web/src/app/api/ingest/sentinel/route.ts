import { NextResponse } from "next/server";
import { getDb, incidents } from "@triage/db";
import { getTriageQueue } from "@triage/queue";

/**
 * Sentinel webhook entry point.
 *
 * Wire this up in Sentinel via:
 *   Automation rule → Run playbook (Logic App) → HTTP POST to
 *   https://<your-host>/api/ingest/sentinel with the incident envelope.
 *
 * For dev/eval you can POST a fixture incident envelope here directly to
 * enqueue triage without a real Sentinel hookup.
 *
 * Auth: protect this endpoint with a shared secret header. In prod, restrict
 * the egress IP at the Logic App and rotate the secret regularly.
 */

interface IncomingPayload {
  /** Sentinel/XDR incident id (GUID in prod, fixture id locally). */
  id: string;
  title?: string;
  displayName?: string;
  severity?: string;
  source?: "Sentinel" | "DefenderXDR";
  createdTimeUtc?: string;
  createdDateTime?: string;
  raw?: unknown;
}

export async function POST(req: Request): Promise<Response> {
  const expected = process.env.INGEST_SECRET;
  if (expected) {
    const got = req.headers.get("x-ingest-secret");
    if (got !== expected) {
      return new NextResponse("forbidden", { status: 403 });
    }
  }

  let payload: IncomingPayload;
  try {
    payload = (await req.json()) as IncomingPayload;
  } catch {
    return new NextResponse("invalid json", { status: 400 });
  }
  if (!payload.id) return new NextResponse("id required", { status: 400 });

  const db = getDb();
  await db
    .insert(incidents)
    .values({
      id: payload.id,
      title: payload.title ?? payload.displayName ?? "(no title)",
      severity: normSeverity(payload.severity),
      source: payload.source ?? "Sentinel",
      createdTimeUtc: new Date(
        payload.createdTimeUtc ?? payload.createdDateTime ?? Date.now(),
      ),
      lastSeenAt: new Date(),
      rawSnapshot: (payload.raw ?? payload) as object,
      status: "queued",
    })
    .onConflictDoUpdate({
      target: incidents.id,
      set: { lastSeenAt: new Date(), status: "queued" },
    });

  await getTriageQueue().add("triage", { incidentId: payload.id, phase: "triage" });

  return NextResponse.json({ ok: true, queued: payload.id });
}

function normSeverity(s: string | undefined): string {
  const map: Record<string, string> = {
    informational: "Informational",
    low: "Low",
    medium: "Medium",
    high: "High",
  };
  return map[(s ?? "").toLowerCase()] ?? "Medium";
}
