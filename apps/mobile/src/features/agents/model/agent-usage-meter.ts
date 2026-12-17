import {
  type AccountUsage,
  type AccountUsageWindow,
  type AgentProviderId,
  DEFAULT_MACHINE_ALERT_SETTINGS,
  DEFAULT_PROVIDER_ACCOUNT_ID,
  type MachineMetric,
  type MachineMetrics,
  type MachineMetricTone,
  machineAlertLevel,
  machineMetricPercent,
  machineMetricTone,
  usageGroupForModel,
} from "@openbot/contracts/ipc";
import {
  type PlanLimitListedWindow,
  type PlanLimitTone,
  reportedUsageWindows,
  usageRemainingPercent,
  usageTone,
} from "@openbot/team-client/plan-limits";

/** Report rows name the default account `null`, while an agent names it `"default"`. */
export function meterAccountId(accountId: string | null | undefined): string {
  return accountId ?? DEFAULT_PROVIDER_ACCOUNT_ID;
}

/**
 * The windows that govern one model on one account. A provider with model pools (Antigravity
 * splits Claude and GPT from Gemini) reports only the pool the model belongs to; a provider with
 * flat windows (Claude and ChatGPT report a 5-hour and a weekly window) reports all of them, and a
 * model that matches no pool falls back to every pool, as the plan limits screen shows it.
 */
export function modelUsageWindows(
  usage: AccountUsage | null | undefined,
  provider: AgentProviderId,
  accountId: string | null | undefined,
  model: string | null | undefined,
): PlanLimitListedWindow[] {
  const account = meterAccountId(accountId);
  const limit = (usage?.limits ?? []).find(
    (candidate) => candidate.id === provider && meterAccountId(candidate.accountId) === account,
  );
  if (!limit) return [];
  const pools = (limit.groups ?? [])
    .map((group) => ({ group, windows: reportedUsageWindows(group) }))
    .filter((pool) => pool.windows.length > 0);
  const chosen = model ? usageGroupForModel(limit.groups ?? [], model) : undefined;
  const pool = chosen === undefined ? undefined : pools.find((candidate) => candidate.group.name === chosen.name);
  if (pool) return pool.windows.map((window) => planListedWindow(window, pool.group.name, pool.windows.length));
  if (pools.length > 0)
    return pools.flatMap((candidate) =>
      candidate.windows.map((window) => planListedWindow(window, candidate.group.name, candidate.windows.length)),
    );
  return reportedUsageWindows(limit).map((window) => planListedWindow(window, null, 0));
}

function planListedWindow(
  window: AccountUsageWindow,
  group: string | null,
  windowCount: number,
): PlanLimitListedWindow {
  const remainingPercent = usageRemainingPercent(window.usedPercent);
  return {
    durationMins: window.windowDurationMins,
    remainingPercent,
    tone: usageTone(remainingPercent),
    resetsAt: window.resetsAt,
    group: group === null ? null : { name: group, windowCount },
  };
}

const LOCAL_MODEL_PREFIXES = [
  "lmstudio/",
  "ollama/",
  "llamacpp/",
  "llama.cpp/",
  "vllm/",
  "mlx/",
  "local/",
  "jan/",
] as const;
const LOCAL_MODEL_NAMES = ["(local)", "lm studio", "lmstudio", "ollama", "llama.cpp", "llamacpp", "vllm"] as const;
const LOCAL_MODEL_PROVIDERS: readonly AgentProviderId[] = ["opencode", "pi"];

/**
 * A model that runs on the host, so its only limit is the machine. The model id carries a local
 * server prefix ("ollama/llama3", "lmstudio/qwen") under a provider that can list local models, or
 * the listing names the runtime. A cloud model is never local, because it matches none of these.
 */
export function isLocalModelRun(
  provider: AgentProviderId,
  model: string | null | undefined,
  modelName?: string | null,
): boolean {
  const id = (model ?? "").trim().toLowerCase();
  const name = (modelName ?? "").trim().toLowerCase();
  if (LOCAL_MODEL_NAMES.some((marker) => name.includes(marker))) return true;
  return (
    LOCAL_MODEL_PROVIDERS.includes(provider) &&
    LOCAL_MODEL_PREFIXES.some((prefix) => id.startsWith(prefix) || id.includes(`/${prefix}`))
  );
}

const HOST_TONES = { normal: "neutral", warning: "warning", danger: "critical" } as const satisfies Record<
  MachineMetricTone,
  PlanLimitTone
>;

export interface HostMeter {
  metric: Extract<MachineMetric, "memory" | "cpu">;
  percentLeft: number;
  tone: PlanLimitTone;
  cores: number | null;
  freeBytes: number | null;
  usedBytes: number | null;
  totalBytes: number | null;
}

/**
 * The host headroom that bounds a local model, in the same percent-left and tone form as a plan
 * window, so the card draws both with one bar. Memory comes first. A metric the host does not
 * report is left out rather than shown as an empty bar.
 */
export function hostMeterRows(metrics: MachineMetrics | null | undefined): HostMeter[] {
  if (!metrics) return [];
  const rows: HostMeter[] = [];
  const memoryUsed = machineMetricPercent(metrics, "memory");
  const { memoryTotalBytes: total, memoryAvailableBytes: free } = metrics;
  if (memoryUsed !== null && total !== null && free !== null)
    rows.push({
      metric: "memory",
      percentLeft: 100 - memoryUsed,
      tone: HOST_TONES[machineMetricTone(memoryUsed, machineAlertLevel(DEFAULT_MACHINE_ALERT_SETTINGS, "memory"))],
      cores: null,
      freeBytes: free,
      usedBytes: Math.max(0, total - free),
      totalBytes: total,
    });
  const cpuUsed = machineMetricPercent(metrics, "cpu");
  if (cpuUsed !== null)
    rows.push({
      metric: "cpu",
      percentLeft: 100 - cpuUsed,
      tone: HOST_TONES[machineMetricTone(cpuUsed, machineAlertLevel(DEFAULT_MACHINE_ALERT_SETTINGS, "cpu"))],
      cores: metrics.cpuMillicores / 1000,
      freeBytes: null,
      usedBytes: null,
      totalBytes: null,
    });
  return rows;
}
