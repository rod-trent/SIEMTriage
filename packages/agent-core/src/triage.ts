import {
  query,
  tool,
  createSdkMcpServer,
} from "@anthropic-ai/claude-agent-sdk";
import {
  createSocToolsServer,
  setActiveIncident,
  clearActiveIncident,
} from "@triage/mcp-soc-tools";
import { Verdict } from "@triage/shared";
import { TRIAGE_SYSTEM_PROMPT } from "./prompts.js";

export interface TriageStep {
  kind: "tool_use" | "thought" | "verdict" | "error";
  detail: unknown;
}

export interface TriageRunResult {
  incidentId: string;
  verdict: Verdict | null;
  steps: TriageStep[];
  toolCalls: number;
  durationMs: number;
  raw: {
    /** Last assistant text, useful when the agent fails to call submit_verdict. */
    lastText: string | null;
    resultSubtype: string | null;
  };
}

const MODEL = process.env.TRIAGE_MODEL ?? "claude-sonnet-4-6";

export async function runTriageAgent(
  incidentId: string,
  opts: { onStep?: (s: TriageStep) => void } = {},
): Promise<TriageRunResult> {
  setActiveIncident(incidentId);
  const start = Date.now();

  let capturedVerdict: Verdict | null = null;
  let verdictError: string | null = null;

  // The submit_verdict tool IS the completion signal. The agent calls it once
  // with a fully populated verdict; the zod schema enforces structure.
  const verdictServer = createSdkMcpServer({
    name: "verdict",
    version: "0.1.0",
    tools: [
      tool(
        "submit_verdict",
        "Submit the final triage verdict. Call this exactly once when you have enough evidence to classify. After calling this, stop — do not produce additional output.",
        Verdict.shape,
        async (args) => {
          const parsed = Verdict.safeParse(args);
          if (!parsed.success) {
            verdictError = parsed.error.toString();
            return {
              content: [
                {
                  type: "text" as const,
                  text: `Verdict failed schema validation. Fix and resubmit. Errors:\n${parsed.error.toString()}`,
                },
              ],
              isError: true,
            };
          }
          if (parsed.data.incidentId !== incidentId) {
            return {
              content: [
                {
                  type: "text" as const,
                  text: `incidentId mismatch — verdict was for ${parsed.data.incidentId}, run is for ${incidentId}. Resubmit with the correct ID.`,
                },
              ],
              isError: true,
            };
          }
          capturedVerdict = parsed.data;
          return {
            content: [
              {
                type: "text" as const,
                text: "Verdict accepted. Triage complete.",
              },
            ],
          };
        },
      ),
    ],
  });

  const socServer = createSocToolsServer();

  const steps: TriageStep[] = [];
  const pushStep = (s: TriageStep) => {
    steps.push(s);
    opts.onStep?.(s);
  };

  let toolCalls = 0;
  let lastText: string | null = null;
  let resultSubtype: string | null = null;

  const userPrompt = `Triage Sentinel/Defender XDR incident **${incidentId}**.

Start by loading the incident envelope, then enrich the entities that matter, then submit your verdict via submit_verdict.`;

  try {
    for await (const message of query({
      prompt: userPrompt,
      options: {
        model: MODEL,
        systemPrompt: TRIAGE_SYSTEM_PROMPT,
        // No built-in tools. Agent has only SOC tools + submit_verdict.
        tools: [],
        mcpServers: {
          soc: socServer,
          verdict: verdictServer,
        },
        allowedTools: ["mcp__soc__*", "mcp__verdict__submit_verdict"],
        permissionMode: "bypassPermissions",
        maxTurns: 20,
      },
    })) {
      if (message.type === "assistant") {
        for (const block of message.message.content) {
          if (block.type === "tool_use") {
            toolCalls++;
            pushStep({
              kind: "tool_use",
              detail: { name: block.name, input: block.input },
            });
          } else if (block.type === "text") {
            lastText = block.text;
            if (block.text.trim().length > 0) {
              pushStep({ kind: "thought", detail: block.text });
            }
          }
        }
      } else if (message.type === "result") {
        resultSubtype = message.subtype;
      }
    }
  } catch (err) {
    pushStep({
      kind: "error",
      detail: err instanceof Error ? err.message : String(err),
    });
  } finally {
    clearActiveIncident();
  }

  if (capturedVerdict) {
    pushStep({ kind: "verdict", detail: capturedVerdict });
  } else if (verdictError) {
    pushStep({
      kind: "error",
      detail: `Agent attempted submit_verdict but it failed validation: ${verdictError}`,
    });
  }

  return {
    incidentId,
    verdict: capturedVerdict,
    steps,
    toolCalls,
    durationMs: Date.now() - start,
    raw: { lastText, resultSubtype },
  };
}
