import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { getBackend } from "./backend/index.js";

const textResult = (data: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
});
const empty = (note: string) => ({
  content: [{ type: "text" as const, text: note }],
});

export function createSocToolsServer() {
  const getIncident = tool(
    "get_incident",
    "Fetch the Sentinel/Defender XDR incident envelope: title, severity, status, timestamps, description, owner. Use this first.",
    { incidentId: z.string() },
    async (args) => textResult(await getBackend().getIncident(args.incidentId)),
    { annotations: { readOnlyHint: true } },
  );

  const getAlerts = tool(
    "get_alerts",
    "List the alerts (detections) that make up this incident, with MITRE tactics/techniques and timestamps.",
    { incidentId: z.string() },
    async (args) => textResult(await getBackend().getAlerts(args.incidentId)),
    { annotations: { readOnlyHint: true } },
  );

  const getEntities = tool(
    "get_entities",
    "List entities (accounts, hosts, IPs, hashes, URLs, mailboxes) extracted from the incident's alerts.",
    { incidentId: z.string() },
    async (args) => textResult(await getBackend().getEntities(args.incidentId)),
    { annotations: { readOnlyHint: true } },
  );

  const runKqlLa = tool(
    "run_kql_la",
    "Run a KQL query against the Sentinel Log Analytics workspace. Use for SigninLogs, AuditLogs, OfficeActivity, CommonSecurityLog, custom tables.",
    {
      query: z.string(),
      timespan: z.string().default("P1D").describe("ISO-8601 duration, e.g. P1D, PT1H"),
    },
    async (args) => {
      const r = await getBackend().runKqlLogAnalytics(args.query, args.timespan);
      if (r.rowCount === 0) return empty(`No rows. Query: ${args.query.slice(0, 200)}`);
      return textResult(r);
    },
    { annotations: { readOnlyHint: true } },
  );

  const runKqlXdr = tool(
    "run_kql_xdr",
    "Run a KQL query against Defender XDR Advanced Hunting. Use for DeviceProcessEvents, DeviceNetworkEvents, DeviceFileEvents, IdentityLogonEvents, EmailEvents.",
    { query: z.string(), timespan: z.string().default("P1D") },
    async (args) => {
      const r = await getBackend().runKqlXdr(args.query, args.timespan);
      if (r.rowCount === 0) return empty(`No rows. Query: ${args.query.slice(0, 200)}`);
      return textResult(r);
    },
    { annotations: { readOnlyHint: true } },
  );

  const enrichIp = tool(
    "enrich_ip",
    "Threat-intel reputation lookup for an IP. Aggregates VirusTotal, GreyNoise, AbuseIPDB.",
    { ip: z.string() },
    async (args) => {
      const r = await getBackend().enrichIp(args.ip);
      return r ? textResult(r) : empty(`No reputation data for ${args.ip}.`);
    },
    { annotations: { readOnlyHint: true } },
  );

  const enrichHash = tool(
    "enrich_hash",
    "Threat-intel reputation lookup for a file hash (SHA-256/SHA-1/MD5).",
    { hash: z.string() },
    async (args) => {
      const r = await getBackend().enrichHash(args.hash);
      return r ? textResult(r) : empty(`No reputation data for hash ${args.hash}.`);
    },
    { annotations: { readOnlyHint: true } },
  );

  const enrichDomain = tool(
    "enrich_domain",
    "Threat-intel reputation lookup for a domain or URL.",
    { indicator: z.string() },
    async (args) => {
      const r = await getBackend().enrichDomain(args.indicator);
      return r ? textResult(r) : empty(`No reputation data for ${args.indicator}.`);
    },
    { annotations: { readOnlyHint: true } },
  );

  const enrichUser = tool(
    "enrich_user",
    "Entra ID context for a user: risky-user score, recent sign-in patterns, MFA state, group membership summary.",
    { userPrincipalName: z.string() },
    async (args) => {
      const r = await getBackend().enrichUser(args.userPrincipalName);
      return r ? textResult(r) : empty(`No Entra data for ${args.userPrincipalName}.`);
    },
    { annotations: { readOnlyHint: true } },
  );

  const getDeviceTimeline = tool(
    "get_device_timeline",
    "Defender for Endpoint device timeline summary: recent process/network/file events around an event of interest.",
    {
      deviceId: z.string(),
      aroundUtc: z.string().describe("ISO-8601 timestamp to center the timeline on").optional(),
    },
    async (args) => {
      const r = await getBackend().getDeviceTimeline(args.deviceId, args.aroundUtc);
      return r ? textResult(r) : empty(`No device timeline for ${args.deviceId}.`);
    },
    { annotations: { readOnlyHint: true } },
  );

  return createSdkMcpServer({
    name: "soc",
    version: "0.1.0",
    tools: [
      getIncident,
      getAlerts,
      getEntities,
      runKqlLa,
      runKqlXdr,
      enrichIp,
      enrichHash,
      enrichDomain,
      enrichUser,
      getDeviceTimeline,
    ],
  });
}

export const SOC_TOOL_NAMES = [
  "mcp__soc__get_incident",
  "mcp__soc__get_alerts",
  "mcp__soc__get_entities",
  "mcp__soc__run_kql_la",
  "mcp__soc__run_kql_xdr",
  "mcp__soc__enrich_ip",
  "mcp__soc__enrich_hash",
  "mcp__soc__enrich_domain",
  "mcp__soc__enrich_user",
  "mcp__soc__get_device_timeline",
] as const;
