import { z } from "zod";

export const EvidenceItem = z.object({
  tool: z
    .string()
    .describe("Name of the tool whose output supports this finding"),
  query: z
    .string()
    .describe(
      "Exact KQL, indicator, or argument string passed to the tool. Must be reproducible.",
    ),
  observation: z
    .string()
    .describe(
      "The specific result observed (e.g. '3 successful sign-ins after the failures, all from same IP'). Cite numbers, not adjectives.",
    ),
  supports: z
    .array(z.string())
    .describe(
      "Which verdict fields this evidence supports (e.g. ['classification', 'confidence']).",
    ),
});
export type EvidenceItem = z.infer<typeof EvidenceItem>;
