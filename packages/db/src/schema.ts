import {
  pgTable,
  text,
  timestamp,
  jsonb,
  integer,
  doublePrecision,
  boolean,
  pgEnum,
  uuid,
  index,
} from "drizzle-orm/pg-core";

export const runStatus = pgEnum("run_status", [
  "queued",
  "running",
  "awaiting_decision",
  "closed",
  "escalated",
  "error",
]);

export const decisionAction = pgEnum("decision_action", [
  "close",
  "proceed_deep_dive",
  "reassign",
  "escalate",
]);

/**
 * Each Sentinel/XDR incident the system has seen. One row per incidentId.
 * Updated when the agent or an analyst takes action.
 */
export const incidents = pgTable(
  "incidents",
  {
    id: text("id").primaryKey(),
    title: text("title").notNull(),
    severity: text("severity").notNull(),
    source: text("source").notNull(),
    createdTimeUtc: timestamp("created_time_utc", { withTimezone: true }).notNull(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    rawSnapshot: jsonb("raw_snapshot"),
    status: runStatus("status").notNull().default("queued"),
    assignee: text("assignee"),
  },
  (t) => [index("incidents_status_idx").on(t.status)],
);

/**
 * One row per triage attempt on an incident. The agent may be re-run after a
 * deep-dive decision or rule tuning, so an incident can have multiple runs.
 */
export const triageRuns = pgTable(
  "triage_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    incidentId: text("incident_id")
      .notNull()
      .references(() => incidents.id, { onDelete: "cascade" }),
    phase: text("phase").notNull().default("triage"),
    status: runStatus("status").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    model: text("model"),
    toolCalls: integer("tool_calls").notNull().default(0),
    durationMs: integer("duration_ms"),
    verdict: jsonb("verdict"),
    classification: text("classification"),
    confidence: doublePrecision("confidence"),
    needsDeepDive: boolean("needs_deep_dive"),
    error: text("error"),
  },
  (t) => [
    index("triage_runs_incident_idx").on(t.incidentId),
    index("triage_runs_started_idx").on(t.startedAt),
  ],
);

/**
 * Append-only log of every tool call the agent made during a run. This is the
 * audit trail an auditor or CISO reads to understand WHY the agent reached its
 * verdict.
 */
export const toolCalls = pgTable(
  "tool_calls",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id")
      .notNull()
      .references(() => triageRuns.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
    toolName: text("tool_name").notNull(),
    input: jsonb("input").notNull(),
    outputSummary: text("output_summary"),
    isError: boolean("is_error").notNull().default(false),
  },
  (t) => [index("tool_calls_run_idx").on(t.runId, t.seq)],
);

/**
 * Append-only stream of agent reasoning text. UI streams these to the analyst.
 */
export const agentThoughts = pgTable(
  "agent_thoughts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id")
      .notNull()
      .references(() => triageRuns.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
    text: text("text").notNull(),
  },
  (t) => [index("agent_thoughts_run_idx").on(t.runId, t.seq)],
);

/**
 * Analyst decisions on incidents. The agent never closes — these are the
 * actions an analyst took, recorded for audit and for measuring agreement.
 */
export const decisions = pgTable(
  "decisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    incidentId: text("incident_id")
      .notNull()
      .references(() => incidents.id, { onDelete: "cascade" }),
    runId: uuid("run_id").references(() => triageRuns.id, { onDelete: "set null" }),
    decidedBy: text("decided_by").notNull(),
    decidedAt: timestamp("decided_at", { withTimezone: true }).notNull().defaultNow(),
    action: decisionAction("action").notNull(),
    classificationOverride: text("classification_override"),
    note: text("note"),
  },
  (t) => [index("decisions_incident_idx").on(t.incidentId)],
);
