#!/usr/bin/env tsx
import { readdir, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { runTriageAgent, type TriageRunResult } from "@triage/agent-core";

/**
 * Offline triage replay harness.
 *
 *   npm run replay -- --incident inc-001-failed-signins-fp
 *   npm run replay -- --all
 *
 * Runs the Triage Agent against fixture-backed tools, prints a structured
 * report per incident, and writes full transcripts to ./replay-output/.
 */

interface Args {
  incidentIds: string[];
  outDir: string;
  verbose: boolean;
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    incidentIds: [],
    outDir: "./replay-output",
    verbose: false,
  };
  let runAll = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--incident" || a === "-i") {
      const next = argv[++i];
      if (!next) throw new Error("--incident requires a value");
      args.incidentIds.push(next);
    } else if (a === "--all") {
      runAll = true;
    } else if (a === "--out") {
      const next = argv[++i];
      if (!next) throw new Error("--out requires a value");
      args.outDir = next;
    } else if (a === "--verbose" || a === "-v") {
      args.verbose = true;
    } else if (a === "--help" || a === "-h") {
      printUsage();
      process.exit(0);
    } else if (a && !a.startsWith("-")) {
      args.incidentIds.push(a);
    }
  }
  if (runAll) args.incidentIds = [];
  if (!runAll && args.incidentIds.length === 0) {
    printUsage();
    process.exit(1);
  }
  return args;
}

function printUsage(): void {
  process.stdout.write(
    [
      "Usage: triage-replay [options]",
      "",
      "Options:",
      "  --incident, -i <id>   Incident fixture id (repeatable)",
      "  --all                 Run every fixture in TRIAGE_FIXTURES_DIR/incidents",
      "  --out <dir>           Output directory (default: ./replay-output)",
      "  --verbose, -v         Print every tool call as it happens",
      "  --help, -h            Show this help",
      "",
      "Env:",
      "  TRIAGE_FIXTURES_DIR   Path to fixtures (default: ./packages/mcp-soc-tools/fixtures)",
      "  ANTHROPIC_API_KEY     Required",
      "  TRIAGE_MODEL          Override model (default: claude-sonnet-4-6)",
      "",
    ].join("\n"),
  );
}

async function listFixtureIncidents(): Promise<string[]> {
  const fixturesDir =
    process.env.TRIAGE_FIXTURES_DIR ?? "./packages/mcp-soc-tools/fixtures";
  const incidentsDir = path.join(fixturesDir, "incidents");
  const entries = await readdir(incidentsDir, { withFileTypes: true });
  return entries
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
}

function formatVerdictLine(r: TriageRunResult): string {
  if (!r.verdict) {
    return `  ${red("✗")} no verdict produced (resultSubtype=${r.raw.resultSubtype})`;
  }
  const v = r.verdict;
  const color =
    v.classification === "TruePositive"
      ? red
      : v.classification === "FalsePositive" || v.classification === "BenignPositive"
        ? green
        : yellow;
  const confPct = (v.confidence * 100).toFixed(0);
  const deep = v.needsDeepDive ? yellow(" [needs deep dive]") : "";
  return `  ${color(v.classification)} (conf ${confPct}%)${deep}`;
}

function red(s: string): string {
  return process.stdout.isTTY ? `\x1b[31m${s}\x1b[0m` : s;
}
function green(s: string): string {
  return process.stdout.isTTY ? `\x1b[32m${s}\x1b[0m` : s;
}
function yellow(s: string): string {
  return process.stdout.isTTY ? `\x1b[33m${s}\x1b[0m` : s;
}
function dim(s: string): string {
  return process.stdout.isTTY ? `\x1b[2m${s}\x1b[0m` : s;
}
function bold(s: string): string {
  return process.stdout.isTTY ? `\x1b[1m${s}\x1b[0m` : s;
}

async function runOne(
  incidentId: string,
  args: Args,
): Promise<TriageRunResult> {
  process.stdout.write(`\n${bold(incidentId)}\n`);
  process.stdout.write(dim(`  starting triage…\n`));

  const result = await runTriageAgent(incidentId, {
    onStep: (s) => {
      if (!args.verbose) return;
      if (s.kind === "tool_use") {
        const d = s.detail as { name: string; input: unknown };
        const inputStr = JSON.stringify(d.input).slice(0, 120);
        process.stdout.write(dim(`    → ${d.name}(${inputStr})\n`));
      } else if (s.kind === "error") {
        process.stdout.write(red(`    ! ${s.detail}\n`));
      }
    },
  });

  process.stdout.write(formatVerdictLine(result) + "\n");
  process.stdout.write(
    dim(
      `  ${result.toolCalls} tool calls, ${(result.durationMs / 1000).toFixed(1)}s\n`,
    ),
  );
  if (result.verdict) {
    process.stdout.write(`  ${dim("summary:")} ${result.verdict.summary}\n`);
    process.stdout.write(`  ${dim("evidence:")}\n`);
    for (const e of result.verdict.evidence) {
      process.stdout.write(
        `    • [${e.tool}] ${e.observation}\n`,
      );
    }
    if (result.verdict.needsDeepDive) {
      process.stdout.write(`  ${yellow("deep dive plan:")}\n`);
      for (const step of result.verdict.deepDivePlan) {
        process.stdout.write(`    • ${step}\n`);
      }
    }
    if (result.verdict.recommendedActions.length > 0) {
      process.stdout.write(`  ${dim("recommended actions:")}\n`);
      for (const a of result.verdict.recommendedActions) {
        process.stdout.write(
          `    • ${a.action} (${a.target}) — ${a.rationale}\n`,
        );
      }
    }
  }

  return result;
}

async function main(): Promise<void> {
  if (
    !process.env.ANTHROPIC_API_KEY &&
    !process.env.CLAUDE_CODE_USE_BEDROCK &&
    !process.env.CLAUDE_CODE_USE_VERTEX
  ) {
    process.stderr.write(
      dim(
        "note: no ANTHROPIC_API_KEY set. The SDK will use your logged-in Claude Code session.\n",
      ),
    );
  }
  if (!process.env.TRIAGE_FIXTURES_DIR) {
    process.env.TRIAGE_FIXTURES_DIR = path.resolve(
      "./packages/mcp-soc-tools/fixtures",
    );
  }

  const args = parseArgs(process.argv.slice(2));
  const incidentIds =
    args.incidentIds.length > 0
      ? args.incidentIds
      : await listFixtureIncidents();

  await mkdir(args.outDir, { recursive: true });

  const results: TriageRunResult[] = [];
  for (const id of incidentIds) {
    try {
      const r = await runOne(id, args);
      results.push(r);
      await writeFile(
        path.join(args.outDir, `${id}.json`),
        JSON.stringify(r, null, 2),
        "utf8",
      );
    } catch (err) {
      process.stderr.write(red(`\n${id}: ${String(err)}\n`));
    }
  }

  // Summary table
  process.stdout.write(`\n${bold("Summary")}\n`);
  for (const r of results) {
    const v = r.verdict;
    const cls = v ? v.classification : "NO_VERDICT";
    const conf = v ? `${(v.confidence * 100).toFixed(0)}%` : "—";
    const deep = v?.needsDeepDive ? " [deep]" : "";
    process.stdout.write(
      `  ${r.incidentId.padEnd(40)} ${cls.padEnd(16)} ${conf}${deep}\n`,
    );
  }
  process.stdout.write(`\nFull transcripts written to ${args.outDir}\n`);
}

main().catch((err) => {
  process.stderr.write(red(`\nfatal: ${String(err)}\n`));
  process.exit(1);
});
