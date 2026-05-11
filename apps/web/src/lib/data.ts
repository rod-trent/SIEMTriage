import { readdir, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";

/**
 * Data layer abstraction. In production (DB-backed) this calls Drizzle.
 * In TRIAGE_DEMO_MODE this reads pre-computed verdicts from replay-output/
 * and fixture incident envelopes, so the UI can run with no infrastructure.
 */

export interface IncidentRow {
  id: string;
  title: string;
  severity: string;
  source: string;
  status: string;
  lastSeenAt: Date;
  assignee: string | null;
  rawSnapshot: unknown;
  createdTimeUtc: Date;
}

export interface IncidentQueueRow extends IncidentRow {
  latestRunId: string | null;
  latestClassification: string | null;
  latestConfidence: number | null;
  latestNeedsDeepDive: boolean | null;
}

export interface RunRow {
  id: string;
  incidentId: string;
  phase: string;
  status: string;
  startedAt: Date;
  finishedAt: Date | null;
  model: string | null;
  toolCalls: number;
  durationMs: number | null;
  verdict: unknown;
  classification: string | null;
  confidence: number | null;
  needsDeepDive: boolean | null;
  error: string | null;
}

export interface DecisionRow {
  id: string;
  incidentId: string;
  runId: string | null;
  decidedBy: string;
  decidedAt: Date;
  action: string;
  classificationOverride: string | null;
  note: string | null;
}

export interface AgentStep {
  kind: "tool_use" | "thought" | "verdict" | "error";
  detail: unknown;
}

export function isDemoMode(): boolean {
  return process.env.TRIAGE_DEMO_MODE === "1";
}

// --- DB-backed impl ---

async function dbListIncidents(): Promise<IncidentQueueRow[]> {
  const { getDb, incidents, triageRuns } = await import("@triage/db");
  const { desc, eq, sql } = await import("drizzle-orm");
  const db = getDb();
  const rows = await db
    .select({
      id: incidents.id,
      title: incidents.title,
      severity: incidents.severity,
      source: incidents.source,
      status: incidents.status,
      lastSeenAt: incidents.lastSeenAt,
      assignee: incidents.assignee,
      rawSnapshot: incidents.rawSnapshot,
      createdTimeUtc: incidents.createdTimeUtc,
      latestRunId: sql<string | null>`(SELECT id FROM ${triageRuns} WHERE ${eq(triageRuns.incidentId, incidents.id)} ORDER BY ${desc(triageRuns.startedAt)} LIMIT 1)`,
      latestClassification: sql<string | null>`(SELECT classification FROM ${triageRuns} WHERE ${eq(triageRuns.incidentId, incidents.id)} ORDER BY ${desc(triageRuns.startedAt)} LIMIT 1)`,
      latestConfidence: sql<number | null>`(SELECT confidence FROM ${triageRuns} WHERE ${eq(triageRuns.incidentId, incidents.id)} ORDER BY ${desc(triageRuns.startedAt)} LIMIT 1)`,
      latestNeedsDeepDive: sql<boolean | null>`(SELECT needs_deep_dive FROM ${triageRuns} WHERE ${eq(triageRuns.incidentId, incidents.id)} ORDER BY ${desc(triageRuns.startedAt)} LIMIT 1)`,
    })
    .from(incidents)
    .orderBy(desc(incidents.lastSeenAt))
    .limit(200);
  return rows as IncidentQueueRow[];
}

async function dbGetIncident(id: string): Promise<IncidentRow | null> {
  const { getDb, incidents } = await import("@triage/db");
  const { eq } = await import("drizzle-orm");
  const db = getDb();
  const [row] = await db.select().from(incidents).where(eq(incidents.id, id)).limit(1);
  return (row as IncidentRow | undefined) ?? null;
}

async function dbGetRuns(incidentId: string): Promise<RunRow[]> {
  const { getDb, triageRuns } = await import("@triage/db");
  const { desc, eq } = await import("drizzle-orm");
  const db = getDb();
  return (await db
    .select()
    .from(triageRuns)
    .where(eq(triageRuns.incidentId, incidentId))
    .orderBy(desc(triageRuns.startedAt))
    .limit(10)) as RunRow[];
}

async function dbGetDecisions(incidentId: string): Promise<DecisionRow[]> {
  const { getDb, decisions } = await import("@triage/db");
  const { desc, eq } = await import("drizzle-orm");
  const db = getDb();
  return (await db
    .select()
    .from(decisions)
    .where(eq(decisions.incidentId, incidentId))
    .orderBy(desc(decisions.decidedAt))
    .limit(20)) as DecisionRow[];
}

// --- Demo (file-backed) impl ---

interface ReplayOutput {
  incidentId: string;
  verdict: {
    classification: string;
    confidence: number;
    summary: string;
    needsDeepDive: boolean;
    deepDivePlan: string[];
    evidence: { tool: string; query: string; observation: string }[];
    recommendedActions: { action: string; target: string; rationale: string }[];
  } | null;
  steps: AgentStep[];
  toolCalls: number;
  durationMs: number;
}

function replayDir(): string {
  return path.resolve(process.cwd(), "..", "..", "replay-output");
}

function fixturesDir(): string {
  return path.resolve(
    process.cwd(),
    "..",
    "..",
    "packages",
    "mcp-soc-tools",
    "fixtures",
    "incidents",
  );
}

async function loadFixtureIncident(id: string): Promise<{
  title: string;
  severity: string;
  source: string;
  createdTimeUtc: string;
  raw: unknown;
} | null> {
  const file = path.join(fixturesDir(), id, "incident.json");
  if (!existsSync(file)) return null;
  const raw = JSON.parse(await readFile(file, "utf8")) as {
    title: string;
    severity: string;
    source: string;
    createdTimeUtc: string;
  };
  return { ...raw, raw };
}

async function loadReplay(id: string): Promise<ReplayOutput | null> {
  const file = path.join(replayDir(), `${id}.json`);
  if (!existsSync(file)) return null;
  return JSON.parse(await readFile(file, "utf8")) as ReplayOutput;
}

function deriveRunId(incidentId: string): string {
  // Stable synthetic UUID so links round-trip
  return `demo-${incidentId}`;
}

async function demoListIncidents(): Promise<IncidentQueueRow[]> {
  if (!existsSync(replayDir())) return [];
  const files = (await readdir(replayDir())).filter((f) => f.endsWith(".json"));
  const rows: IncidentQueueRow[] = [];
  for (const f of files) {
    const id = f.replace(/\.json$/, "");
    const replay = await loadReplay(id);
    const fixture = await loadFixtureIncident(id);
    if (!replay || !fixture) continue;
    rows.push({
      id,
      title: fixture.title,
      severity: fixture.severity,
      source: fixture.source,
      status: "awaiting_decision",
      lastSeenAt: new Date(fixture.createdTimeUtc),
      assignee: null,
      rawSnapshot: fixture.raw,
      createdTimeUtc: new Date(fixture.createdTimeUtc),
      latestRunId: deriveRunId(id),
      latestClassification: replay.verdict?.classification ?? null,
      latestConfidence: replay.verdict?.confidence ?? null,
      latestNeedsDeepDive: replay.verdict?.needsDeepDive ?? null,
    });
  }
  rows.sort(
    (a, b) =>
      severityRank(b.severity) - severityRank(a.severity) ||
      b.lastSeenAt.getTime() - a.lastSeenAt.getTime(),
  );
  return rows;
}

function severityRank(s: string): number {
  return { High: 3, Medium: 2, Low: 1, Informational: 0 }[s] ?? 0;
}

async function demoGetIncident(id: string): Promise<IncidentRow | null> {
  const fixture = await loadFixtureIncident(id);
  if (!fixture) return null;
  return {
    id,
    title: fixture.title,
    severity: fixture.severity,
    source: fixture.source,
    status: "awaiting_decision",
    lastSeenAt: new Date(fixture.createdTimeUtc),
    assignee: null,
    rawSnapshot: fixture.raw,
    createdTimeUtc: new Date(fixture.createdTimeUtc),
  };
}

async function demoGetRuns(incidentId: string): Promise<RunRow[]> {
  const replay = await loadReplay(incidentId);
  if (!replay) return [];
  return [
    {
      id: deriveRunId(incidentId),
      incidentId,
      phase: "triage",
      status: "awaiting_decision",
      startedAt: new Date(Date.now() - replay.durationMs),
      finishedAt: new Date(),
      model: "claude-sonnet-4-6",
      toolCalls: replay.toolCalls,
      durationMs: replay.durationMs,
      verdict: replay.verdict,
      classification: replay.verdict?.classification ?? null,
      confidence: replay.verdict?.confidence ?? null,
      needsDeepDive: replay.verdict?.needsDeepDive ?? null,
      error: null,
    },
  ];
}

async function demoGetDecisions(_incidentId: string): Promise<DecisionRow[]> {
  return [];
}

export async function getReplaySteps(
  incidentId: string,
): Promise<AgentStep[] | null> {
  const replay = await loadReplay(incidentId);
  return replay?.steps ?? null;
}

export function runIdToIncidentId(runId: string): string | null {
  if (!runId.startsWith("demo-")) return null;
  return runId.slice("demo-".length);
}

// --- Dispatching ---

export async function listIncidents(): Promise<IncidentQueueRow[]> {
  return isDemoMode() ? demoListIncidents() : dbListIncidents();
}
export async function getIncident(id: string): Promise<IncidentRow | null> {
  return isDemoMode() ? demoGetIncident(id) : dbGetIncident(id);
}
export async function getRuns(incidentId: string): Promise<RunRow[]> {
  return isDemoMode() ? demoGetRuns(incidentId) : dbGetRuns(incidentId);
}
export async function getDecisions(
  incidentId: string,
): Promise<DecisionRow[]> {
  return isDemoMode() ? demoGetDecisions(incidentId) : dbGetDecisions(incidentId);
}
