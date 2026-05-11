import { readFile, readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import {
  SentinelIncident,
  SentinelAlert,
  Entity,
  KqlResult,
  EnrichmentResult,
} from "@triage/shared";
import type {
  Backend,
  UserContext,
  DeviceTimeline,
  ClosedIncidentSummary,
} from "./types.js";

let activeIncidentId: string | null = null;
export function setActiveIncident(id: string): void {
  activeIncidentId = id;
}
export function clearActiveIncident(): void {
  activeIncidentId = null;
}
function getActiveIncidentId(): string {
  if (!activeIncidentId) {
    throw new Error(
      "FixtureBackend: no active incident pinned. Call setActiveIncident(id) first.",
    );
  }
  return activeIncidentId;
}

function fixturesRoot(): string {
  const dir = process.env.TRIAGE_FIXTURES_DIR;
  if (!dir)
    throw new Error("TRIAGE_FIXTURES_DIR is not set (FixtureBackend).");
  return path.resolve(dir);
}

async function readJson<T>(file: string): Promise<T> {
  return JSON.parse(await readFile(file, "utf8")) as T;
}

interface PatternFixture<T> {
  match: string[];
  response: T;
  notes?: string;
}

async function loadPattern<T>(
  filename: string,
  needle: string,
): Promise<T | null> {
  const file = path.join(
    fixturesRoot(),
    "incidents",
    getActiveIncidentId(),
    filename,
  );
  if (!existsSync(file)) return null;
  const patterns = await readJson<PatternFixture<T>[]>(file);
  const q = needle.toLowerCase();
  let fallback: T | null = null;
  for (const p of patterns) {
    if (p.match.length === 0) {
      fallback = p.response;
      continue;
    }
    if (p.match.every((kw) => q.includes(kw.toLowerCase()))) return p.response;
  }
  return fallback;
}

async function loadStatic<T>(filename: string): Promise<T> {
  const file = path.join(
    fixturesRoot(),
    "incidents",
    getActiveIncidentId(),
    filename,
  );
  return readJson<T>(file);
}

const EMPTY_KQL: KqlResult = {
  table: "(empty)",
  columns: [],
  rows: [],
  rowCount: 0,
  truncated: false,
};

export class FixtureBackend implements Backend {
  readonly name = "fixture";

  async getIncident(_id: string): Promise<SentinelIncident> {
    return SentinelIncident.parse(await loadStatic<unknown>("incident.json"));
  }
  async getAlerts(_id: string): Promise<SentinelAlert[]> {
    return SentinelAlert.array().parse(
      await loadStatic<unknown[]>("alerts.json"),
    );
  }
  async getEntities(_id: string): Promise<Entity[]> {
    return Entity.array().parse(await loadStatic<unknown[]>("entities.json"));
  }
  async runKqlLogAnalytics(query: string): Promise<KqlResult> {
    const r = await loadPattern<unknown>("kql_la.json", query);
    return r ? KqlResult.parse(r) : EMPTY_KQL;
  }
  async runKqlXdr(query: string): Promise<KqlResult> {
    const r = await loadPattern<unknown>("kql_xdr.json", query);
    return r ? KqlResult.parse(r) : EMPTY_KQL;
  }
  async enrichIp(ip: string): Promise<EnrichmentResult | null> {
    const r = await loadPattern<unknown>("enrich.json", ip);
    return r ? EnrichmentResult.parse(r) : null;
  }
  async enrichHash(hash: string): Promise<EnrichmentResult | null> {
    const r = await loadPattern<unknown>("enrich.json", hash);
    return r ? EnrichmentResult.parse(r) : null;
  }
  async enrichDomain(indicator: string): Promise<EnrichmentResult | null> {
    const r = await loadPattern<unknown>("enrich.json", indicator);
    return r ? EnrichmentResult.parse(r) : null;
  }
  async enrichUser(upn: string): Promise<UserContext | null> {
    return loadPattern<UserContext>("enrich.json", upn);
  }
  async getDeviceTimeline(
    deviceId: string,
    _aroundUtc?: string,
  ): Promise<DeviceTimeline | null> {
    return loadPattern<DeviceTimeline>("device_timeline.json", deviceId);
  }

  async listClosedIncidents(): Promise<ClosedIncidentSummary[]> {
    const dir = path.join(fixturesRoot(), "incidents");
    if (!existsSync(dir)) return [];
    const entries = await readdir(dir, { withFileTypes: true });
    const out: ClosedIncidentSummary[] = [];
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const incPath = path.join(dir, e.name, "incident.json");
      if (!existsSync(incPath)) continue;
      const inc = await readJson<SentinelIncident>(incPath);
      // For eval we treat the suffix of the fixture id as the ground-truth label.
      let label: ClosedIncidentSummary["classification"] = "Undetermined";
      if (e.name.endsWith("-fp")) label = "FalsePositive";
      else if (e.name.endsWith("-tp")) label = "TruePositive";
      else if (e.name.includes("benign")) label = "BenignPositive";
      out.push({
        id: inc.id,
        title: inc.title,
        classification: label,
        closedTimeUtc: inc.lastModifiedTimeUtc,
        severity: inc.severity,
      });
    }
    return out;
  }
}
