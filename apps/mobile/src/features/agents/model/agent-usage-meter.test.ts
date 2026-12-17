import type { AccountUsage, AccountUsageLimit, MachineMetrics } from "@openbot/contracts/ipc";
import { describe, expect, it } from "vitest";
import { hostMeterRows, isLocalModelRun, meterAccountId, modelUsageWindows } from "./agent-usage-meter";

const window = (usedPercent: number, windowDurationMins: number | null, resetsAt: number | null = null) => ({
  usedPercent,
  windowDurationMins,
  resetsAt,
});

const limit = (entry: Omit<AccountUsageLimit, "primary" | "secondary"> & Partial<AccountUsageLimit>): AccountUsage => ({
  limits: [{ primary: null, secondary: null, ...entry }],
});

const metrics = (entry: Partial<MachineMetrics>): MachineMetrics => ({
  diskUsedBytes: null,
  diskFreeBytes: null,
  diskTotalBytes: null,
  memoryAvailableBytes: null,
  memoryTotalBytes: null,
  cpuPercent: null,
  cpuMillicores: 0,
  checkedAt: "2026-12-14T00:00:00.000Z",
  ...entry,
});

describe("the quota windows of one model", () => {
  it("shows every window of a flat provider, soonest first", () => {
    const usage = limit({
      id: "claude",
      primary: window(7, 300, 1_700_000_000),
      secondary: window(45, 10_080, 1_700_500_000),
    });
    const windows = modelUsageWindows(usage, "claude", "default", "claude-sonnet-4.5");
    expect(windows.map((entry) => entry.durationMins)).toEqual([300, 10_080]);
    expect(windows.map((entry) => entry.remainingPercent)).toEqual([93, 55]);
    expect(windows.map((entry) => entry.tone)).toEqual(["neutral", "neutral"]);
    expect(windows.every((entry) => entry.group === null)).toBe(true);
    expect(windows[0]?.resetsAt).toBe(1_700_000_000);
  });

  it("shows only the pool that governs the model of a provider that splits its models", () => {
    const usage = limit({
      id: "antigravity",
      primary: window(30, 300),
      groups: [
        {
          name: "Claude and GPT models",
          models: ["Claude Sonnet 4.5", "GPT-5"],
          primary: window(100, 300),
          secondary: null,
        },
        { name: "Gemini models", models: ["Gemini 3 Pro"], primary: window(20, 300), secondary: null },
      ],
    });
    const cloud = modelUsageWindows(usage, "antigravity", "default", "claude-sonnet-4.5");
    expect(cloud).toHaveLength(1);
    expect(cloud[0]?.group).toEqual({ name: "Claude and GPT models", windowCount: 1 });
    expect(cloud[0]?.remainingPercent).toBe(0);
    expect(cloud[0]?.tone).toBe("critical");
    const gemini = modelUsageWindows(usage, "antigravity", "default", "gemini-3-pro");
    expect(gemini.map((entry) => entry.group?.name)).toEqual(["Gemini models"]);
    expect(gemini[0]?.remainingPercent).toBe(80);
  });

  it("falls back to every pool when the model belongs to none, and to the flat windows with no pools", () => {
    const usage = limit({
      id: "antigravity",
      primary: null,
      groups: [
        { name: "Claude and GPT models", models: ["Claude Sonnet 4.5"], primary: window(100, 300), secondary: null },
        { name: "Gemini models", models: ["Gemini 3 Pro"], primary: window(20, 300), secondary: null },
      ],
    });
    expect(modelUsageWindows(usage, "antigravity", "default", "grok-4").map((entry) => entry.group?.name)).toEqual([
      "Claude and GPT models",
      "Gemini models",
    ]);
    expect(modelUsageWindows(usage, "antigravity", "default", undefined)).toHaveLength(2);
    const flat = limit({ id: "codex", primary: window(40, 300), secondary: window(60, 10_080) });
    expect(modelUsageWindows(flat, "codex", "default", "anything")).toHaveLength(2);
  });

  it("matches the account the agent names, treating the default account as the unnamed one", () => {
    expect(meterAccountId(null)).toBe("default");
    expect(meterAccountId(undefined)).toBe("default");
    expect(meterAccountId("work")).toBe("work");
    const shared = limit({ id: "opencode", primary: window(10, 300) });
    expect(modelUsageWindows(shared, "opencode", "default", "x")).toHaveLength(1);
    expect(modelUsageWindows(shared, "opencode", null, "x")).toHaveLength(1);
    expect(modelUsageWindows(shared, "opencode", "work", "x")).toEqual([]);
    const work = limit({ id: "opencode", accountId: "work", primary: window(10, 300) });
    expect(modelUsageWindows(work, "opencode", "work", "x")).toHaveLength(1);
    expect(modelUsageWindows(work, "opencode", "default", "x")).toEqual([]);
  });

  it("draws nothing when the provider is not in the reading", () => {
    expect(modelUsageWindows(null, "claude", "default", "claude-sonnet-4.5")).toEqual([]);
    expect(modelUsageWindows(limit({ id: "codex", primary: window(1, 300) }), "claude", "default", "x")).toEqual([]);
    expect(
      modelUsageWindows(
        limit({ id: "claude", readFailed: true, primary: null, secondary: null }),
        "claude",
        "default",
        "x",
      ),
    ).toEqual([]);
  });
});

describe("a model that runs on the host", () => {
  it("recognises a local model under a provider that lists local models", () => {
    expect(isLocalModelRun("opencode", "ollama/llama3.2")).toBe(true);
    expect(isLocalModelRun("opencode", "lmstudio/qwen3-32b")).toBe(true);
    expect(isLocalModelRun("opencode", "llama.cpp/tiny")).toBe(true);
    expect(isLocalModelRun("pi", "vllm/mistral")).toBe(true);
    expect(isLocalModelRun("acp", "cursor/gpt", "Qwen (local)")).toBe(true);
  });

  it("does not mistake a cloud model for one", () => {
    expect(isLocalModelRun("claude", "claude-sonnet-4.5")).toBe(false);
    expect(isLocalModelRun("codex", "gpt-6-luna")).toBe(false);
    expect(isLocalModelRun("opencode", "opencode/gpt-5")).toBe(false);
    expect(isLocalModelRun("claude", "ollama/llama3.2")).toBe(false);
    expect(isLocalModelRun("codex", "gpt-6-luna", "GPT-6 Luna")).toBe(false);
  });
});

describe("the host headroom under a local model", () => {
  it("turns machine use into percent left with the same tones as a quota", () => {
    const rows = hostMeterRows(
      metrics({ memoryAvailableBytes: 20, memoryTotalBytes: 100, cpuPercent: 12, cpuMillicores: 8_000 }),
    );
    expect(rows.map((row) => row.metric)).toEqual(["memory", "cpu"]);
    expect(rows[0]).toMatchObject({
      percentLeft: 20,
      tone: "neutral",
      freeBytes: 20,
      usedBytes: 80,
      totalBytes: 100,
      cores: null,
    });
    expect(rows[1]).toMatchObject({ percentLeft: 88, tone: "neutral", cores: 8, freeBytes: null, usedBytes: null });
  });

  it("warns before the host runs out and leaves out a meter the host does not report", () => {
    const rows = hostMeterRows(metrics({ memoryAvailableBytes: 5, memoryTotalBytes: 100, cpuPercent: 99 }));
    expect(rows[0]).toMatchObject({ percentLeft: 5, tone: "warning" });
    expect(rows[1]).toMatchObject({ percentLeft: 1, tone: "warning" });
    expect(hostMeterRows(metrics({ cpuPercent: 3 })).map((row) => row.metric)).toEqual(["cpu"]);
    expect(hostMeterRows(null)).toEqual([]);
  });
});
