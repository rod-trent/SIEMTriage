#!/usr/bin/env tsx
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { runTriageAgent } from "@triage/agent-core";
import { getBackend, type ClosedIncidentSummary } from "@triage/mcp-soc-tools";
import type { Classification } from "@triage/shared";

/**
 * Offline eval harness.
 *
 *   npm run eval -- --since 2026-02-10 --until 2026-05-10 --max 100
 *
 * Pulls closed incidents from the active backend (fixture or azure), runs the
 * Triage Agent against each, compares the agent's classification with the
 * analyst-recorded closure, prints a confusion matrix and a few headline metrics
 * (overall accuracy, FN rate on real TPs — the number you actually care about).
 */

interface Args {
  since: string;
  until: string;
  max: number;
  outDir: string;
  concurrency: number;
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    since: isoDaysAgo(90),
    until: new Date().toISOString(),
    max: 100,
    outDir: "./eval-output",
    concurrency: 3,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const v = () => {
      const n = argv[++i];
      if (!n) throw new Error(`${a} requires a value`);
      return n;
    };
    if (a === "--since") args.since = v();
    else if (a === "--until") args.until = v();
    else if (a === "--max") args.max = Number(v());
    else if (a === "--out") args.outDir = v();
    else if (a === "--concurrency") args.concurrency = Number(v());
    else if (a === "--help" || a === "-h") {
      usage();
      process.exit(0);
    }
  }
  return args;
}

function isoDaysAgo(d: number): string {
  return new Date(Date.now() - d * 86_400_000).toISOString();
}

function usage(): void {
  process.stdout.write(
    [
      "Usage: triage-eval [options]",
      "",
      "Options:",
      "  --since <iso>         Start of window (default: 90 days ago)",
      "  --until <iso>         End of window (default: now)",
      "  --max <n>             Max incidents (default: 100)",
      "  --concurrency <n>     Parallel agent runs (default: 3)",
      "  --out <dir>           Output directory (default: ./eval-output)",
      "",
      "Env:",
      "  TRIAGE_BACKEND        'fixture' (default) or 'azure'",
      "  ANTHROPIC_API_KEY     Required",
      "",
    ].join("\n"),
  );
}

interface EvalCase {
  truth: ClosedIncidentSummary;
  predicted: Classification | "NO_VERDICT";
  confidence: number | null;
  needsDeepDive: boolean | null;
  toolCalls: number;
  durationMs: number;
  agreed: boolean;
  /** Critical: agent said FP/Benign on a real TP. The worst error. */
  falseNegative: boolean;
}

async function runWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T, i: number) => Promise<R>,
): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const i = cursor++;
      if (i >= items.length) return;
      const item = items[i];
      if (item === undefined) return;
      out[i] = await fn(item, i);
    }
  });
  await Promise.all(workers);
  return out;
}

function classify(predicted: Classification | "NO_VERDICT", truth: Classification): { agreed: boolean; falseNegative: boolean } {
  const agreed = predicted === truth;
  const benignAgent = predicted === "FalsePositive" || predicted === "BenignPositive";
  const falseNegative = truth === "TruePositive" && benignAgent;
  return { agreed, falseNegative };
}

function pct(n: number, d: number): string {
  return d === 0 ? "—" : `${((n / d) * 100).toFixed(1)}%`;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  await mkdir(args.outDir, { recursive: true });

  const backend = getBackend();
  if (!backend.listClosedIncidents) {
    process.stderr.write(
      `Backend '${backend.name}' does not support listClosedIncidents. Eval requires fixture or azure backend.\n`,
    );
    process.exit(2);
  }

  process.stdout.write(
    `Loading closed incidents from ${args.since} → ${args.until} (max ${args.max}, backend=${backend.name})…\n`,
  );
  const truthSet = await backend.listClosedIncidents(args.since, args.until, args.max);
  process.stdout.write(`Got ${truthSet.length} incidents. Running agent with concurrency=${args.concurrency}.\n\n`);

  const cases = await runWithConcurrency(truthSet, args.concurrency, async (truth, i) => {
    const tag = `[${i + 1}/${truthSet.length}] ${truth.id}`;
    process.stdout.write(`${tag} → running…\n`);
    try {
      const r = await runTriageAgent(truth.id);
      const predicted: Classification | "NO_VERDICT" = r.verdict?.classification ?? "NO_VERDICT";
      const cls = classify(predicted, truth.classification);
      const c: EvalCase = {
        truth,
        predicted,
        confidence: r.verdict?.confidence ?? null,
        needsDeepDive: r.verdict?.needsDeepDive ?? null,
        toolCalls: r.toolCalls,
        durationMs: r.durationMs,
        ...cls,
      };
      const flag = cls.falseNegative ? "FN!!" : cls.agreed ? "ok" : "miss";
      process.stdout.write(
        `${tag} → ${predicted} (truth=${truth.classification}) ${flag}\n`,
      );
      return c;
    } catch (err) {
      process.stderr.write(`${tag} → error: ${String(err)}\n`);
      return {
        truth,
        predicted: "NO_VERDICT" as const,
        confidence: null,
        needsDeepDive: null,
        toolCalls: 0,
        durationMs: 0,
        agreed: false,
        falseNegative: truth.classification === "TruePositive",
      };
    }
  });

  // Confusion matrix
  const labels: (Classification | "NO_VERDICT")[] = ["TruePositive", "BenignPositive", "FalsePositive", "Undetermined", "NO_VERDICT"];
  const counts: Record<string, Record<string, number>> = {};
  for (const tlab of labels) {
    counts[tlab] = {};
    for (const plab of labels) counts[tlab][plab] = 0;
  }
  for (const c of cases) {
    const row = counts[c.truth.classification];
    if (row) row[c.predicted] = (row[c.predicted] ?? 0) + 1;
  }

  const total = cases.length;
  const agreed = cases.filter((c) => c.agreed).length;
  const fn = cases.filter((c) => c.falseNegative).length;
  const realTps = cases.filter((c) => c.truth.classification === "TruePositive").length;
  const noVerdict = cases.filter((c) => c.predicted === "NO_VERDICT").length;
  const meanTools = cases.reduce((s, c) => s + c.toolCalls, 0) / Math.max(1, total);
  const meanSecs = cases.reduce((s, c) => s + c.durationMs, 0) / Math.max(1, total) / 1000;

  // Print report
  process.stdout.write(`\n=== Results ===\n`);
  process.stdout.write(`Total incidents:     ${total}\n`);
  process.stdout.write(`Overall accuracy:    ${agreed}/${total} (${pct(agreed, total)})\n`);
  process.stdout.write(`False negatives:     ${fn}/${realTps} real TPs (${pct(fn, realTps)})  ← the number that gates autonomy\n`);
  process.stdout.write(`No verdict:          ${noVerdict}/${total} (${pct(noVerdict, total)})\n`);
  process.stdout.write(`Mean tool calls:     ${meanTools.toFixed(1)}\n`);
  process.stdout.write(`Mean duration:       ${meanSecs.toFixed(1)}s\n`);

  process.stdout.write(`\n=== Confusion matrix (rows = truth, cols = predicted) ===\n`);
  const colWidth = 16;
  const pad = (s: string) => s.padStart(colWidth);
  process.stdout.write(pad("") + labels.map((l) => pad(l)).join("") + "\n");
  for (const tlab of labels) {
    const row = counts[tlab] ?? {};
    process.stdout.write(pad(tlab) + labels.map((p) => pad(String(row[p] ?? 0))).join("") + "\n");
  }

  // High-confidence FP candidates — what the agent thinks it can auto-close
  const autoCloseCandidates = cases.filter(
    (c) =>
      (c.predicted === "FalsePositive" || c.predicted === "BenignPositive") &&
      !c.needsDeepDive &&
      (c.confidence ?? 0) >= 0.9,
  );
  const dangerousAutoCloses = autoCloseCandidates.filter(
    (c) => c.truth.classification === "TruePositive",
  );
  process.stdout.write(`\n=== Auto-close gate ===\n`);
  process.stdout.write(`Cases meeting auto-close criteria (FP/Benign + !deepDive + conf >= 0.9): ${autoCloseCandidates.length}\n`);
  process.stdout.write(`  …of which were actually TPs: ${dangerousAutoCloses.length}  ← MUST be zero before enabling auto-close\n`);
  if (dangerousAutoCloses.length > 0) {
    for (const d of dangerousAutoCloses) {
      process.stdout.write(`    ${d.truth.id} — ${d.truth.title}\n`);
    }
  }

  await writeFile(
    path.join(args.outDir, "eval.json"),
    JSON.stringify({ args, cases, summary: { total, agreed, fn, realTps, noVerdict, meanTools, meanSecs, autoCloseCandidates: autoCloseCandidates.length, dangerousAutoCloses: dangerousAutoCloses.length }, confusionMatrix: counts }, null, 2),
    "utf8",
  );
  process.stdout.write(`\nFull eval data written to ${path.join(args.outDir, "eval.json")}\n`);

  if (dangerousAutoCloses.length > 0) process.exit(1);
}

main().catch((err) => {
  process.stderr.write(`fatal: ${String(err)}\n`);
  process.exit(1);
});
