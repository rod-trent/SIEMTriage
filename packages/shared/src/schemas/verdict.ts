import { z } from "zod";
import { EvidenceItem } from "./evidence.js";

/**
 * Sentinel closure classifications. Mirrors the values Microsoft expects on
 * incident close (with "Undetermined" for cases the agent can't decide).
 */
export const Classification = z.enum([
  "TruePositive",
  "BenignPositive",
  "FalsePositive",
  "Undetermined",
]);
export type Classification = z.infer<typeof Classification>;

export const RecommendedAction = z.object({
  action: z.enum([
    "close_incident",
    "escalate_to_analyst",
    "isolate_host",
    "disable_user",
    "revoke_sessions",
    "block_indicator",
    "request_user_confirmation",
    "monitor",
  ]),
  target: z
    .string()
    .describe("Entity the action applies to (user UPN, device id, IP, hash)."),
  rationale: z.string(),
});
export type RecommendedAction = z.infer<typeof RecommendedAction>;

export const Verdict = z.object({
  incidentId: z.string(),
  classification: Classification,
  confidence: z
    .number()
    .min(0)
    .max(1)
    .describe(
      "0-1. Reserve >=0.9 for cases where evidence is unambiguous and the FP/TP signature matches known patterns.",
    ),
  summary: z
    .string()
    .describe(
      "2-4 sentence analyst-readable summary of what happened and why this classification.",
    ),
  evidence: z
    .array(EvidenceItem)
    .min(1)
    .describe("Every claim in the summary must be backed by an evidence item."),
  needsDeepDive: z
    .boolean()
    .describe(
      "True if a human analyst should run additional investigation before any auto-close.",
    ),
  deepDivePlan: z
    .array(z.string())
    .describe(
      "Ordered list of next investigation steps if needsDeepDive is true. Empty array otherwise.",
    ),
  recommendedActions: z.array(RecommendedAction),
});
export type Verdict = z.infer<typeof Verdict>;
