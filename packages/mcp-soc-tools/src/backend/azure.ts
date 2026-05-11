import { Client as GraphClient } from "@microsoft/microsoft-graph-client";
import { TokenCredentialAuthenticationProvider } from "@microsoft/microsoft-graph-client/authProviders/azureTokenCredentials/index.js";
import { DefaultAzureCredential } from "@azure/identity";
import { LogsQueryClient, LogsQueryResultStatus } from "@azure/monitor-query";
import {
  SentinelIncident,
  SentinelAlert,
  Entity,
  type EntityKind as EntityKindT,
  KqlResult,
  type EnrichmentResult,
} from "@triage/shared";
import type {
  Backend,
  UserContext,
  DeviceTimeline,
  ClosedIncidentSummary,
} from "./types.js";
import { enrichIndicator, enrichUserViaGraph } from "../enrichment/index.js";

export interface AzureBackendConfig {
  /** Azure AD tenant ID (also used for Graph). */
  tenantId: string;
  /** Log Analytics workspace ID (GUID, not resource path). */
  logAnalyticsWorkspaceId: string;
  /** Sentinel/XDR uses the same workspace; kept distinct for clarity. */
  defaultTimespan?: string;
}

const SEVERITY_MAP: Record<string, SentinelIncident["severity"]> = {
  informational: "Informational",
  low: "Low",
  medium: "Medium",
  high: "High",
};
const STATUS_MAP: Record<string, SentinelIncident["status"]> = {
  active: "Active",
  redirected: "Active",
  inProgress: "Active",
  resolved: "Closed",
  closed: "Closed",
  new: "New",
};

function normSeverity(s: string | undefined): SentinelIncident["severity"] {
  return SEVERITY_MAP[(s ?? "").toLowerCase()] ?? "Medium";
}
function normStatus(s: string | undefined): SentinelIncident["status"] {
  return STATUS_MAP[(s ?? "").toLowerCase()] ?? "New";
}

interface GraphIncident {
  id: string;
  displayName?: string;
  severity?: string;
  status?: string;
  createdDateTime?: string;
  lastModifiedDateTime?: string;
  description?: string;
  assignedTo?: string | null;
  determination?: string;
  alerts?: GraphAlert[];
}
interface GraphAlert {
  id: string;
  title?: string;
  severity?: string;
  serviceSource?: string;
  status?: string;
  category?: string;
  mitreTechniques?: string[];
  description?: string;
  createdDateTime?: string;
  lastUpdateDateTime?: string;
  evidence?: GraphEvidence[];
}
interface GraphEvidence {
  "@odata.type"?: string;
  userAccount?: { userPrincipalName?: string; azureAdUserId?: string };
  ipAddress?: { address?: string };
  url?: { url?: string };
  fileDetails?: { fileName?: string; sha256?: string; sha1?: string };
  processDetails?: { processId?: number; name?: string };
  deviceEvidence?: { deviceDnsName?: string; mdeDeviceId?: string };
  mailboxEvidence?: { primaryAddress?: string };
}

function evidenceToEntities(ev: GraphEvidence[]): Entity[] {
  const out: Entity[] = [];
  const push = (kind: EntityKindT, value: string | undefined, attrs?: Record<string, unknown>) => {
    if (value) out.push({ kind, value, attributes: attrs });
  };
  for (const e of ev) {
    if (e.userAccount) push("account", e.userAccount.userPrincipalName, { azureAdUserId: e.userAccount.azureAdUserId });
    if (e.ipAddress) push("ip", e.ipAddress.address);
    if (e.url) push("url", e.url.url);
    if (e.fileDetails?.sha256) push("filehash", e.fileDetails.sha256, { algo: "sha256", fileName: e.fileDetails.fileName });
    else if (e.fileDetails?.sha1) push("filehash", e.fileDetails.sha1, { algo: "sha1", fileName: e.fileDetails.fileName });
    if (e.fileDetails?.fileName && !e.fileDetails.sha256 && !e.fileDetails.sha1) push("file", e.fileDetails.fileName);
    if (e.processDetails?.name) push("process", e.processDetails.name, { processId: e.processDetails.processId });
    if (e.deviceEvidence) push("host", e.deviceEvidence.deviceDnsName, { mdeDeviceId: e.deviceEvidence.mdeDeviceId });
    if (e.mailboxEvidence) push("mailbox", e.mailboxEvidence.primaryAddress);
  }
  return dedupe(out);
}

function dedupe(ents: Entity[]): Entity[] {
  const seen = new Set<string>();
  const out: Entity[] = [];
  for (const e of ents) {
    const key = `${e.kind}|${e.value}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(e);
  }
  return out;
}

export class AzureBackend implements Backend {
  readonly name = "azure";
  private graph: GraphClient;
  private logs: LogsQueryClient;
  private credential: DefaultAzureCredential;
  private cfg: AzureBackendConfig;

  constructor(cfg: AzureBackendConfig) {
    this.cfg = cfg;
    this.credential = new DefaultAzureCredential();
    const authProvider = new TokenCredentialAuthenticationProvider(
      this.credential,
      { scopes: ["https://graph.microsoft.com/.default"] },
    );
    this.graph = GraphClient.initWithMiddleware({ authProvider });
    this.logs = new LogsQueryClient(this.credential);
  }

  async getIncident(incidentId: string): Promise<SentinelIncident> {
    const inc: GraphIncident = await this.graph
      .api(`/security/incidents/${incidentId}`)
      .expand("alerts")
      .get();
    const alerts: GraphAlert[] = inc.alerts ?? [];
    const entities = dedupe(alerts.flatMap((a) => evidenceToEntities(a.evidence ?? [])));
    return SentinelIncident.parse({
      id: inc.id,
      title: inc.displayName ?? "(no title)",
      severity: normSeverity(inc.severity),
      status: normStatus(inc.status),
      createdTimeUtc: inc.createdDateTime ?? new Date(0).toISOString(),
      lastModifiedTimeUtc: inc.lastModifiedDateTime ?? new Date(0).toISOString(),
      description: inc.description ?? undefined,
      owner: inc.assignedTo ?? null,
      source: "Sentinel",
      tactics: [],
      alerts: alerts.map(this.normalizeAlert),
      entities,
    });
  }

  private normalizeAlert(a: GraphAlert): SentinelAlert {
    return SentinelAlert.parse({
      id: a.id,
      title: a.title ?? "(no title)",
      severity: normSeverity(a.severity),
      productName: a.serviceSource ?? "Microsoft Graph Security",
      tactics: a.category ? [a.category] : [],
      techniques: a.mitreTechniques ?? [],
      description: a.description ?? undefined,
      startTimeUtc: a.createdDateTime ?? new Date(0).toISOString(),
      endTimeUtc: a.lastUpdateDateTime ?? undefined,
    });
  }

  async getAlerts(incidentId: string): Promise<SentinelAlert[]> {
    const inc = await this.getIncident(incidentId);
    return inc.alerts;
  }
  async getEntities(incidentId: string): Promise<Entity[]> {
    const inc = await this.getIncident(incidentId);
    return inc.entities;
  }

  async runKqlLogAnalytics(query: string, timespan?: string): Promise<KqlResult> {
    const result = await this.logs.queryWorkspace(
      this.cfg.logAnalyticsWorkspaceId,
      query,
      { duration: timespan ?? this.cfg.defaultTimespan ?? "P1D" },
    );
    if (result.status !== LogsQueryResultStatus.Success) {
      throw new Error(`Log Analytics query failed: ${JSON.stringify(result)}`);
    }
    const table = result.tables[0];
    if (!table) return { table: "(empty)", columns: [], rows: [], rowCount: 0, truncated: false };
    return KqlResult.parse({
      table: table.name,
      columns: table.columnDescriptors?.map((c) => c.name) ?? [],
      rows: table.rows as unknown[][],
      rowCount: table.rows.length,
      truncated: false,
    });
  }

  async runKqlXdr(query: string): Promise<KqlResult> {
    const body = { Query: query };
    const res: { Schema?: { Name: string }[]; Results?: Record<string, unknown>[] } =
      await this.graph.api("/security/runHuntingQuery").post(body);
    const columns = res.Schema?.map((s) => s.Name) ?? [];
    const rows = (res.Results ?? []).map((r) => columns.map((c) => r[c]));
    return KqlResult.parse({
      table: "AdvancedHunting",
      columns,
      rows,
      rowCount: rows.length,
      truncated: false,
    });
  }

  async enrichIp(ip: string): Promise<EnrichmentResult | null> {
    return enrichIndicator({ kind: "ip", value: ip });
  }
  async enrichHash(hash: string): Promise<EnrichmentResult | null> {
    return enrichIndicator({ kind: "filehash", value: hash });
  }
  async enrichDomain(indicator: string): Promise<EnrichmentResult | null> {
    const kind = indicator.startsWith("http") ? "url" : "domain";
    return enrichIndicator({ kind, value: indicator });
  }
  async enrichUser(upn: string): Promise<UserContext | null> {
    return enrichUserViaGraph(this.graph, upn);
  }

  async getDeviceTimeline(
    deviceId: string,
    aroundUtc?: string,
  ): Promise<DeviceTimeline | null> {
    const center = aroundUtc ?? new Date().toISOString();
    const startMs = Date.parse(center) - 5 * 60_000;
    const endMs = Date.parse(center) + 5 * 60_000;
    const window = `datetime(${new Date(startMs).toISOString()}) .. datetime(${new Date(endMs).toISOString()})`;
    const procs = await this.runKqlXdr(
      `DeviceProcessEvents | where DeviceId == "${deviceId}" | where Timestamp between (${window}) | project Timestamp, FileName, ProcessCommandLine, InitiatingProcessFileName | take 50`,
    );
    const net = await this.runKqlXdr(
      `DeviceNetworkEvents | where DeviceId == "${deviceId}" | where Timestamp between (${window}) | project Timestamp, InitiatingProcessFileName, RemoteIP, RemotePort, ActionType | take 50`,
    );
    const highlights = [
      ...procs.rows.slice(0, 10).map((r) => `${r[0]} — proc ${r[1]} (${String(r[2]).slice(0, 80)})`),
      ...net.rows.slice(0, 10).map((r) => `${r[0]} — net ${r[1]} → ${r[2]}:${r[3]} (${r[4]})`),
    ];
    return {
      deviceId,
      deviceName: deviceId,
      lastSeenUtc: center,
      summary: { windowUtc: [new Date(startMs).toISOString(), new Date(endMs).toISOString()], processEvents: procs.rowCount, networkEvents: net.rowCount },
      highlights,
    };
  }

  async listClosedIncidents(since: string, until: string, max = 200): Promise<ClosedIncidentSummary[]> {
    const filter = `status eq 'resolved' and lastModifiedDateTime ge ${since} and lastModifiedDateTime le ${until}`;
    const res: { value: GraphIncident[] } = await this.graph
      .api("/security/incidents")
      .filter(filter)
      .top(max)
      .get();
    const map: Record<string, ClosedIncidentSummary["classification"]> = {
      truePositive: "TruePositive",
      benignPositive: "BenignPositive",
      falsePositive: "FalsePositive",
      unknown: "Undetermined",
    };
    return res.value.map((i) => ({
      id: i.id,
      title: i.displayName ?? "",
      classification: map[i.determination ?? "unknown"] ?? "Undetermined",
      closedTimeUtc: i.lastModifiedDateTime ?? "",
      severity: i.severity ?? "medium",
    }));
  }
}
