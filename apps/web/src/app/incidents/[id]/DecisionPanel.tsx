"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

type Action = "close" | "proceed_deep_dive" | "reassign" | "escalate";

export default function DecisionPanel({
  incidentId,
  runId,
  status,
}: {
  incidentId: string;
  runId: string;
  status: string;
}) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [busy, startTransition] = useTransition();
  const [err, setErr] = useState<string | null>(null);

  const submit = (action: Action) => {
    setErr(null);
    startTransition(async () => {
      const res = await fetch(`/api/incidents/${encodeURIComponent(incidentId)}/decide`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ runId, action, note }),
      });
      if (!res.ok) {
        setErr(await res.text());
        return;
      }
      router.refresh();
    });
  };

  const ready = status === "awaiting_decision" || status === "running";

  return (
    <section className="border border-border rounded-lg bg-panel p-4 space-y-3">
      <div className="text-xs uppercase tracking-wider text-muted">Decide</div>
      {!ready ? (
        <div className="text-sm text-muted">
          Run is {status}. Re-run the agent to take a new decision.
        </div>
      ) : (
        <>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Note (optional, included in audit trail)"
            className="w-full text-sm bg-bg/60 border border-border rounded p-2 outline-none focus:border-muted resize-none"
            rows={3}
          />
          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={() => submit("close")}
              disabled={busy}
              className="px-3 py-2 rounded border border-fp/40 text-fp hover:bg-fp/10 disabled:opacity-50 text-sm"
            >
              Close (agree)
            </button>
            <button
              onClick={() => submit("proceed_deep_dive")}
              disabled={busy}
              className="px-3 py-2 rounded border border-deep/40 text-deep hover:bg-deep/10 disabled:opacity-50 text-sm"
            >
              Proceed (deep dive)
            </button>
            <button
              onClick={() => submit("reassign")}
              disabled={busy}
              className="px-3 py-2 rounded border border-muted/40 text-muted hover:bg-muted/10 disabled:opacity-50 text-sm"
            >
              Reassign
            </button>
            <button
              onClick={() => submit("escalate")}
              disabled={busy}
              className="px-3 py-2 rounded border border-tp/40 text-tp hover:bg-tp/10 disabled:opacity-50 text-sm"
            >
              Escalate
            </button>
          </div>
          {err && <div className="text-xs text-tp">{err}</div>}
        </>
      )}
    </section>
  );
}
