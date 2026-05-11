import type { Client as GraphClient } from "@microsoft/microsoft-graph-client";
import type { EnrichmentResult } from "@triage/shared";
import type { UserContext } from "../backend/types.js";

export interface Indicator {
  kind: "ip" | "domain" | "url" | "filehash";
  value: string;
}

interface SourceVerdict {
  name: string;
  verdict: string;
  detail?: string;
}

function combine(
  ind: Indicator,
  sources: SourceVerdict[],
  details?: Record<string, unknown>,
): EnrichmentResult {
  const labels = sources.map((s) => s.verdict.toLowerCase());
  const reputation = labels.some((l) => l.includes("malicious"))
    ? "malicious"
    : labels.some((l) => l.includes("suspicious"))
      ? "suspicious"
      : labels.some((l) => l.includes("benign"))
        ? "benign"
        : "unknown";
  return {
    indicator: ind.value,
    indicatorType: ind.kind,
    reputation,
    sources,
    details,
  };
}

export async function enrichIndicator(
  ind: Indicator,
): Promise<EnrichmentResult | null> {
  const sources: SourceVerdict[] = [];
  const details: Record<string, unknown> = {};

  const vt = await queryVirusTotal(ind);
  if (vt) {
    sources.push(vt.source);
    Object.assign(details, vt.details);
  }
  if (ind.kind === "ip") {
    const gn = await queryGreyNoise(ind.value);
    if (gn) sources.push(gn);
    const ab = await queryAbuseIpdb(ind.value);
    if (ab) sources.push(ab);
  }
  if (sources.length === 0) return null;
  return combine(ind, sources, Object.keys(details).length ? details : undefined);
}

async function queryVirusTotal(
  ind: Indicator,
): Promise<{ source: SourceVerdict; details: Record<string, unknown> } | null> {
  const key = process.env.VIRUSTOTAL_API_KEY;
  if (!key) return null;
  let url: string;
  switch (ind.kind) {
    case "filehash":
      url = `https://www.virustotal.com/api/v3/files/${ind.value}`;
      break;
    case "ip":
      url = `https://www.virustotal.com/api/v3/ip_addresses/${ind.value}`;
      break;
    case "domain":
      url = `https://www.virustotal.com/api/v3/domains/${ind.value}`;
      break;
    case "url": {
      const id = Buffer.from(ind.value)
        .toString("base64")
        .replace(/=+$/, "")
        .replace(/\+/g, "-")
        .replace(/\//g, "_");
      url = `https://www.virustotal.com/api/v3/urls/${id}`;
      break;
    }
  }
  const res = await fetch(url, { headers: { "x-apikey": key } });
  if (!res.ok) return null;
  const data = (await res.json()) as {
    data?: {
      attributes?: {
        last_analysis_stats?: {
          malicious?: number;
          suspicious?: number;
          harmless?: number;
          undetected?: number;
        };
        meaningful_name?: string;
        type_description?: string;
        first_submission_date?: number;
      };
    };
  };
  const stats = data.data?.attributes?.last_analysis_stats;
  if (!stats) return null;
  const total =
    (stats.malicious ?? 0) +
    (stats.suspicious ?? 0) +
    (stats.harmless ?? 0) +
    (stats.undetected ?? 0);
  const flag = (stats.malicious ?? 0) + (stats.suspicious ?? 0);
  const verdict =
    (stats.malicious ?? 0) >= 5
      ? "malicious"
      : flag > 0
        ? "suspicious"
        : "benign";
  return {
    source: {
      name: "VirusTotal",
      verdict,
      detail: `${flag}/${total} vendors flag (${stats.malicious ?? 0} malicious, ${stats.suspicious ?? 0} suspicious)`,
    },
    details: data.data?.attributes ?? {},
  };
}

async function queryGreyNoise(ip: string): Promise<SourceVerdict | null> {
  const key = process.env.GREYNOISE_API_KEY;
  if (!key) return null;
  const res = await fetch(`https://api.greynoise.io/v3/community/${ip}`, {
    headers: { key },
  });
  if (!res.ok) return null;
  const data = (await res.json()) as {
    classification?: string;
    name?: string;
    noise?: boolean;
    riot?: boolean;
    message?: string;
  };
  const verdict =
    data.classification === "malicious"
      ? "malicious"
      : data.classification === "benign"
        ? "benign"
        : data.classification === "unknown"
          ? "unknown"
          : "benign";
  return {
    name: "GreyNoise",
    verdict,
    detail: `${data.name ?? data.message ?? ""}${data.noise ? " (internet noise)" : ""}${data.riot ? " (RIOT)" : ""}`.trim(),
  };
}

async function queryAbuseIpdb(ip: string): Promise<SourceVerdict | null> {
  const key = process.env.ABUSEIPDB_API_KEY;
  if (!key) return null;
  const res = await fetch(
    `https://api.abuseipdb.com/api/v2/check?ipAddress=${ip}&maxAgeInDays=90`,
    { headers: { Key: key, Accept: "application/json" } },
  );
  if (!res.ok) return null;
  const data = (await res.json()) as {
    data?: {
      abuseConfidenceScore?: number;
      totalReports?: number;
      countryCode?: string;
      isp?: string;
      domain?: string;
      usageType?: string;
    };
  };
  const score = data.data?.abuseConfidenceScore ?? 0;
  const verdict =
    score >= 75 ? "malicious" : score >= 25 ? "suspicious" : "benign";
  return {
    name: "AbuseIPDB",
    verdict,
    detail: `${data.data?.totalReports ?? 0} reports, confidence ${score}% (${data.data?.isp ?? ""}, ${data.data?.countryCode ?? ""})`,
  };
}

interface GraphUser {
  userPrincipalName?: string;
  displayName?: string;
  department?: string;
  accountEnabled?: boolean;
}
interface GraphRiskyUser {
  riskLevel?: string;
  riskState?: string;
  riskLastUpdatedDateTime?: string;
}
interface GraphAuthMethod {
  "@odata.type"?: string;
}

export async function enrichUserViaGraph(
  graph: GraphClient,
  upn: string,
): Promise<UserContext | null> {
  try {
    const user: GraphUser = await graph.api(`/users/${upn}`).get();
    let risky: GraphRiskyUser | null = null;
    try {
      const rr: { value?: GraphRiskyUser[] } = await graph
        .api(`/identityProtection/riskyUsers`)
        .filter(`userPrincipalName eq '${upn}'`)
        .top(1)
        .get();
      risky = rr.value?.[0] ?? null;
    } catch {
      /* tenant may not have AAD P2 */
    }
    let methods: string[] = [];
    try {
      const mr: { value?: GraphAuthMethod[] } = await graph
        .api(`/users/${upn}/authentication/methods`)
        .get();
      methods = (mr.value ?? [])
        .map((m) => (m["@odata.type"] ?? "").split(".").pop() ?? "")
        .filter(Boolean);
    } catch {
      /* needs UserAuthenticationMethod.Read.All */
    }
    return {
      userPrincipalName: user.userPrincipalName ?? upn,
      displayName: user.displayName,
      department: user.department,
      riskyUserScore: (risky?.riskLevel as UserContext["riskyUserScore"]) ?? "none",
      riskState: risky?.riskState,
      mfa: { registered: methods.length > 0, methods },
    };
  } catch {
    return null;
  }
}
