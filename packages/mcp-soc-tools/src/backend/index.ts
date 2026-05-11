import { FixtureBackend } from "./fixture.js";
import { AzureBackend } from "./azure.js";
import type { Backend } from "./types.js";

export type { Backend, UserContext, DeviceTimeline, ClosedIncidentSummary } from "./types.js";
export { FixtureBackend } from "./fixture.js";
export { AzureBackend } from "./azure.js";
export { setActiveIncident, clearActiveIncident } from "./fixture.js";

let cached: Backend | null = null;

export function getBackend(): Backend {
  if (cached) return cached;
  const mode = (process.env.TRIAGE_BACKEND ?? "fixture").toLowerCase();
  if (mode === "azure") {
    const tenantId = required("AZURE_TENANT_ID");
    const logAnalyticsWorkspaceId = required("AZURE_LOG_ANALYTICS_WORKSPACE_ID");
    cached = new AzureBackend({ tenantId, logAnalyticsWorkspaceId });
  } else {
    cached = new FixtureBackend();
  }
  return cached;
}

export function resetBackendForTests(): void {
  cached = null;
}

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is required when TRIAGE_BACKEND=azure`);
  return v;
}
