import Link from "next/link";
import { listIncidents } from "@/lib/data";

export const dynamic = "force-dynamic";

const SEVERITY_PILL: Record<string, string> = {
  High: "bg-tp/15 text-tp border-tp/40",
  Medium: "bg-deep/15 text-deep border-deep/40",
  Low: "bg-bp/15 text-bp border-bp/40",
  Informational: "bg-muted/15 text-muted border-muted/40",
};

const STATUS_PILL: Record<string, string> = {
  queued: "bg-muted/15 text-muted",
  running: "bg-deep/15 text-deep",
  awaiting_decision: "bg-deep/25 text-deep",
  closed: "bg-bp/15 text-bp",
  escalated: "bg-tp/15 text-tp",
  error: "bg-tp/25 text-tp",
};

const CLS_COLOR: Record<string, string> = {
  TruePositive: "text-tp",
  BenignPositive: "text-bp",
  FalsePositive: "text-fp",
  Undetermined: "text-deep",
};

export default async function QueuePage() {
  const rows = await listIncidents();

  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <h1 className="text-xl font-semibold">Incident queue</h1>
        <div className="text-sm text-muted">{rows.length} incidents</div>
      </div>
      <div className="border border-border rounded-lg overflow-hidden bg-panel">
        <table className="w-full text-sm">
          <thead className="bg-bg/40 text-muted text-xs uppercase tracking-wider">
            <tr>
              <th className="text-left px-4 py-2 font-medium">Severity</th>
              <th className="text-left px-4 py-2 font-medium">Incident</th>
              <th className="text-left px-4 py-2 font-medium">Source</th>
              <th className="text-left px-4 py-2 font-medium">Status</th>
              <th className="text-left px-4 py-2 font-medium">Agent verdict</th>
              <th className="text-left px-4 py-2 font-medium">Updated</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-muted">
                  No incidents yet. POST a Sentinel webhook to <code className="text-text">/api/ingest/sentinel</code> to enqueue one.
                </td>
              </tr>
            ) : (
              rows.map((r) => (
                <tr key={r.id} className="border-t border-border hover:bg-bg/30">
                  <td className="px-4 py-2">
                    <span className={`inline-block px-2 py-0.5 rounded text-xs border ${SEVERITY_PILL[r.severity] ?? ""}`}>
                      {r.severity}
                    </span>
                  </td>
                  <td className="px-4 py-2">
                    <Link href={`/incidents/${encodeURIComponent(r.id)}`} className="hover:underline">
                      {r.title}
                    </Link>
                    <div className="text-xs text-muted">{r.id}</div>
                  </td>
                  <td className="px-4 py-2 text-muted">{r.source}</td>
                  <td className="px-4 py-2">
                    <span className={`inline-block px-2 py-0.5 rounded text-xs ${STATUS_PILL[r.status] ?? ""}`}>
                      {r.status}
                    </span>
                  </td>
                  <td className="px-4 py-2">
                    {r.latestClassification ? (
                      <span className={CLS_COLOR[r.latestClassification] ?? ""}>
                        {r.latestClassification}
                        {r.latestConfidence != null ? ` (${Math.round(r.latestConfidence * 100)}%)` : ""}
                        {r.latestNeedsDeepDive ? " · deep" : ""}
                      </span>
                    ) : (
                      <span className="text-muted">—</span>
                    )}
                  </td>
                  <td className="px-4 py-2 text-muted text-xs">
                    {new Date(r.lastSeenAt).toLocaleString()}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
