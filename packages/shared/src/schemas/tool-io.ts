import { z } from "zod";

export const KqlResult = z.object({
  table: z.string(),
  columns: z.array(z.string()),
  rows: z.array(z.array(z.unknown())),
  rowCount: z.number(),
  truncated: z.boolean().default(false),
});
export type KqlResult = z.infer<typeof KqlResult>;

export const Reputation = z.enum([
  "malicious",
  "suspicious",
  "benign",
  "unknown",
]);
export type Reputation = z.infer<typeof Reputation>;

export const EnrichmentResult = z.object({
  indicator: z.string(),
  indicatorType: z.enum(["ip", "domain", "url", "filehash", "user"]),
  reputation: Reputation,
  sources: z.array(
    z.object({
      name: z.string(),
      verdict: z.string(),
      detail: z.string().optional(),
    }),
  ),
  details: z.record(z.string(), z.unknown()).optional(),
});
export type EnrichmentResult = z.infer<typeof EnrichmentResult>;
