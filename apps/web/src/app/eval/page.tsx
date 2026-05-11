import { readFile } from "node:fs/promises";
import path from "node:path";
import { existsSync } from "node:fs";

export const dynamic = "force-dynamic";

interface EvalCase {
  truth: { id: string; title: string; classification: string };
  predicted: string;
  confidence: number | null;
  needsDeepDive: boolean | null;
  agreed: boolean;
  falseNegative: boolean;
  toolCalls: number;
  durationMs: number;
}
interface EvalReport {
  cases: EvalCase[];
  summary: {
    total: number;
    agreed: number;
    fn: number;
    realTps: number;
    noVerdict: number;
    autoCloseCandidates: number;
    dangerousAutoCloses: number;
  };
  confusionMatrix: Record<string, Record<string, number>>;
}

const LABELS = ["TruePositive", "BenignPositive", "FalsePositive", "Undetermined", "NO_VERDICT"];

export default async function EvalPage() {
  // From apps/web, eval-output is at the workspace root
  const file = path.resolve(process.cwd(), "..", "..", "eval-output", "eval.json");
  if (!existsSync(file)) {
    return (
      <div className="text-sm text-muted">
        No eval report yet. Run <code className="text-text">npm run eval</code> to generate one.
      </div>
    );
  }
  const report = JSON.parse(await readFile(file, "utf8")) as EvalReport;
  const s = report.summary;
  const accuracy = ((s.agreed / Math.max(1, s.total)) * 100).toFixed(1);
  const fnRate = ((s.fn / Math.max(1, s.realTps)) * 100).toFixed(1);

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold">Eval report</h1>
      <section className="grid grid-cols-4 gap-4">
        <Stat label="Accuracy" value={`${accuracy}%`} sub={`${s.agreed}/${s.total}`} />
        <Stat label="False-negative rate" value={`${fnRate}%`} sub={`${s.fn}/${s.realTps} real TPs`} tone={s.fn > 0 ? "warn" : "good"} />
        <Stat label="Auto-close candidates" value={`${s.autoCloseCandidates}`} sub="conf≥0.9 + not deep" />
        <Stat label="Dangerous auto-closes" value={`${s.dangerousAutoCloses}`} sub="must be 0" tone={s.dangerousAutoCloses > 0 ? "bad" : "good"} />
      </section>

      <section className="border border-border rounded-lg bg-panel p-4">
        <div className="text-xs uppercase tracking-wider text-muted mb-3">
          Confusion matrix (rows = truth, cols = predicted)
        </div>
        <table className="text-xs font-mono">
          <thead>
            <tr>
              <th className="text-left pr-3">truth ↓ / pred →</th>
              {LABELS.map((l) => (
                <th key={l} className="text-right px-2 text-muted">{l}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {LABELS.map((t) => (
              <tr key={t}>
                <td className="text-muted pr-3">{t}</td>
                {LABELS.map((p) => {
                  const n = report.confusionMatrix[t]?.[p] ?? 0;
                  const diag = t === p;
                  const dangerous = t === "TruePositive" && (p === "FalsePositive" || p === "BenignPositive");
                  return (
                    <td key={p} className={`text-right px-2 ${diag && n > 0 ? "text-fp" : dangerous && n > 0 ? "text-tp" : ""}`}>
                      {n}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="border border-border rounded-lg bg-panel p-4">
        <div className="text-xs uppercase tracking-wider text-muted mb-2">Cases</div>
        <table className="w-full text-sm">
          <thead className="text-xs text-muted">
            <tr>
              <th className="text-left py-1">id</th>
              <th className="text-left py-1">truth</th>
              <th className="text-left py-1">predicted</th>
              <th className="text-left py-1">conf</th>
              <th className="text-left py-1">outcome</th>
            </tr>
          </thead>
          <tbody>
            {report.cases.map((c) => (
              <tr key={c.truth.id} className="border-t border-border">
                <td className="py-1">{c.truth.id}</td>
                <td className="py-1 text-muted">{c.truth.classification}</td>
                <td className="py-1">{c.predicted}</td>
                <td className="py-1 text-muted">{c.confidence != null ? `${Math.round(c.confidence * 100)}%` : "—"}</td>
                <td className="py-1">
                  {c.falseNegative ? <span className="text-tp">FN</span> : c.agreed ? <span className="text-fp">ok</span> : <span className="text-deep">miss</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

function Stat({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: "good" | "warn" | "bad";
}) {
  const color = tone === "bad" ? "text-tp" : tone === "warn" ? "text-deep" : tone === "good" ? "text-fp" : "text-text";
  return (
    <div className="border border-border rounded-lg bg-panel p-4">
      <div className="text-xs uppercase tracking-wider text-muted">{label}</div>
      <div className={`text-2xl font-semibold mt-1 ${color}`}>{value}</div>
      {sub && <div className="text-xs text-muted mt-1">{sub}</div>}
    </div>
  );
}
