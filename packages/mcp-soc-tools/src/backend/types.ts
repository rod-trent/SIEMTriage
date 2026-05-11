import type {
  SentinelIncident,
  SentinelAlert,
  Entity,
  KqlResult,
  EnrichmentResult,
} from "@triage/shared";

export interface UserContext {
  userPrincipalName: string;
  displayName?: string;
  department?: string;
  riskyUserScore?: "none" | "low" | "medium" | "high";
  riskState?: string;
  mfa?: { registered: boolean; methods: string[] };
  lastPasswordChangeUtc?: string | null;
  recentSignins?: {
    last30Days: number;
    distinctIps: number;
    distinctCountries: string[];
    topIps?: string[];
  };
  groups?: string[];
  notes?: string;
}

export interface DeviceTimeline {
  deviceId: string;
  deviceName: string;
  lastSeenUtc?: string;
  loggedOnUsers?: string[];
  summary?: Record<string, unknown>;
  highlights: string[];
}

export interface Backend {
  readonly name: string;
  getIncident(incidentId: string): Promise<SentinelIncident>;
  getAlerts(incidentId: string): Promise<SentinelAlert[]>;
  getEntities(incidentId: string): Promise<Entity[]>;
  runKqlLogAnalytics(query: string, timespan?: string): Promise<KqlResult>;
  runKqlXdr(query: string, timespan?: string): Promise<KqlResult>;
  enrichIp(ip: string): Promise<EnrichmentResult | null>;
  enrichHash(hash: string): Promise<EnrichmentResult | null>;
  enrichDomain(indicator: string): Promise<EnrichmentResult | null>;
  enrichUser(upn: string): Promise<UserContext | null>;
  getDeviceTimeline(
    deviceId: string,
    aroundUtc?: string,
  ): Promise<DeviceTimeline | null>;

  /** Optional: list recent closed incidents for the eval harness. */
  listClosedIncidents?(
    since: string,
    until: string,
    max?: number,
  ): Promise<ClosedIncidentSummary[]>;
}

export interface ClosedIncidentSummary {
  id: string;
  title: string;
  classification:
    | "TruePositive"
    | "BenignPositive"
    | "FalsePositive"
    | "Undetermined";
  closedTimeUtc: string;
  severity: string;
}
