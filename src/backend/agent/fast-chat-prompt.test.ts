import {
  type AgentSummary,
  CHANNEL_REPORTING_MODES,
  DEFAULT_AGENT_DEFAULTS,
  defaultAgentAccessForPlatform,
  defaultApprovalAutomationForPlatform,
} from "@openbot/contracts/ipc";
import { describe, expect, it } from "vitest";
import { claudeDefaultReasoningEffort, normalizeClaudeEffort } from "../claude-client";
import { customModelContextWindow, isOllamaBaseUrl, OLLAMA_CONTEXT_WINDOW } from "../opencode-config";
import { piThinkingRequested } from "../pi-client";
import { developerInstructions } from "./developer-instructions";
import { VISIBLE_DYNAMIC_TOOLS } from "./tool-catalog";

const agent: AgentSummary = {
  id: "agent-1",
  name: "Tester",
  title: "",
  description: "",
  notifications: false,
  provider: "codex",
  model: "gpt-5.5",
  reasoningEffort: "medium",
  threadId: null,
  workspacePath: "/workspace",
  preview: "",
  updatedAt: null,
  avatarSeed: "agent-1",
  avatarHue: null,
  avatarUrl: null,
};

function instructions(provider: "claude" | "codex"): string {
  const inTurns = provider === "claude";
  return developerInstructions({ ...agent, provider }, "/shared", [], "/automation", DEFAULT_AGENT_DEFAULTS, {
    computerUseInOwnChat: false,
    sideThread: false,
    passwordVault: false,
    storedMemoryCount: 0,
    memoriesInTurns: inTurns,
    teammatesInTurns: inTurns,
    sectionTeammates: null,
    homeSkills: [],
  });
}

describe("fast chat defaults", () => {
  it("keeps an empty standing prompt inside the 8192-token llama window", () => {
    const codex = Buffer.byteLength(instructions("codex"));
    const claude = Buffer.byteLength(instructions("claude"));
    const tools = Buffer.byteLength(JSON.stringify(VISIBLE_DYNAMIC_TOOLS));
    // 8192 tokens is about 32_000 characters. Leave room for the question, the answer, and a short profile.
    expect(codex).toBeLessThan(12_000);
    expect(claude).toBeLessThan(12_000);
    expect(tools).toBeLessThan(8_000);
    expect(codex + tools).toBeLessThan(16_000);
  });

  it("tells a plain reply to lead with the answer and not to narrate a tool", () => {
    const text = instructions("codex");
    expect(text).toContain("Lead with the answer");
    expect(text).toContain("do not write a line before a tool call");
    expect(text).not.toContain("For three or more steps");
    expect(text).not.toContain("Investigate fully");
  });

  it("does not list every tool name in the visible schemas", () => {
    const encoded = JSON.stringify(VISIBLE_DYNAMIC_TOOLS);
    expect(encoded).not.toContain("Catalog:");
  });

  it("starts Claude at low and does not map an unknown effort to high", () => {
    expect(claudeDefaultReasoningEffort(["low", "medium", "high"])).toBe("low");
    expect(claudeDefaultReasoningEffort(["high", "xhigh"])).toBe("high");
    expect(claudeDefaultReasoningEffort([])).toBe("low");
    expect(normalizeClaudeEffort("nope")).toBe("low");
    expect(normalizeClaudeEffort("medium")).toBe("medium");
  });

  it("sends a Pi thinking level only when the effort asks for it", () => {
    expect(piThinkingRequested("low")).toBe(false);
    expect(piThinkingRequested("none")).toBe(false);
    expect(piThinkingRequested("medium")).toBe(true);
    expect(piThinkingRequested("high")).toBe(true);
  });

  it("gives Ollama an explicit 8192 window and leaves another endpoint alone", () => {
    const ollama = {
      id: "ollama",
      name: "Ollama",
      baseUrl: "http://127.0.0.1:11434/v1",
      apiKey: null,
      models: [],
      headers: [],
    };
    const other = { ...ollama, id: "lab", baseUrl: "http://127.0.0.1:8000/v1" };
    const model = { id: "qwen", name: "Qwen" };
    expect(isOllamaBaseUrl(ollama.baseUrl)).toBe(true);
    expect(customModelContextWindow(ollama, model, 128_000)).toBe(OLLAMA_CONTEXT_WINDOW);
    expect(customModelContextWindow(other, model, 128_000)).toBe(128_000);
    expect(customModelContextWindow(ollama, { ...model, contextWindow: 32_768 }, 128_000)).toBe(32_768);
  });

  it("starts a new Windows agent in the sandbox and asks before an action", () => {
    expect(defaultAgentAccessForPlatform("win32")).toBe("workspace");
    expect(defaultAgentAccessForPlatform("darwin")).toBe("full");
    expect(defaultApprovalAutomationForPlatform("win32").defaultAutoApprove).toBe(false);
    expect(defaultApprovalAutomationForPlatform("linux").defaultAutoApprove).toBe(true);
  });

  it("does not tell a short channel report to investigate fully", () => {
    const minimal = CHANNEL_REPORTING_MODES.find((mode) => mode.id === "minimal");
    const concise = CHANNEL_REPORTING_MODES.find((mode) => mode.id === "concise");
    expect(minimal?.policy).not.toContain("Investigate fully");
    expect(concise?.policy).not.toContain("Investigate fully");
  });
});
