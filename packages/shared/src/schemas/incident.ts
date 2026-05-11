import { z } from "zod";

export const EntityKind = z.enum([
  "account",
  "host",
  "ip",
  "url",
  "domain",
  "file",
  "filehash",
  "process",
  "mailbox",
  "mail-message",
  "other",
]);
export type EntityKind = z.infer<typeof EntityKind>;

export const Entity = z.object({
  kind: EntityKind,
  value: z.string(),
  attributes: z.record(z.string(), z.unknown()).optional(),
});
export type Entity = z.infer<typeof Entity>;

export const SentinelAlert = z.object({
  id: z.string(),
  title: z.string(),
  severity: z.enum(["Informational", "Low", "Medium", "High"]),
  productName: z.string(),
  tactics: z.array(z.string()).default([]),
  techniques: z.array(z.string()).default([]),
  description: z.string().optional(),
  startTimeUtc: z.string(),
  endTimeUtc: z.string().optional(),
});
export type SentinelAlert = z.infer<typeof SentinelAlert>;

export const SentinelIncident = z.object({
  id: z.string(),
  title: z.string(),
  severity: z.enum(["Informational", "Low", "Medium", "High"]),
  status: z.enum(["New", "Active", "Closed"]),
  createdTimeUtc: z.string(),
  lastModifiedTimeUtc: z.string(),
  description: z.string().optional(),
  owner: z.string().nullable().optional(),
  alerts: z.array(SentinelAlert),
  entities: z.array(Entity),
  tactics: z.array(z.string()).default([]),
  source: z.enum(["Sentinel", "DefenderXDR"]).default("Sentinel"),
});
export type SentinelIncident = z.infer<typeof SentinelIncident>;
