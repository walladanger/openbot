import {
  type AgentModelOption,
  type AgentProviderId,
  agentProviderName,
  type ProviderAccountStatus,
} from "@openbot/contracts/ipc";
import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { Typography } from "heroui-native";
import { useThemeColor } from "heroui-native/hooks";
import ChevronRight from "lucide-react-native/icons/chevron-right";
import { Pressable, View } from "react-native";
import { useUniwind } from "uniwind";
import { useProviderAccountName } from "@/features/agents/components/agent-runtime-fields";
import { useAgentModelPicker, withAccountModels } from "@/features/agents/model/agent-model-picker";
import { hostMeterRows, isLocalModelRun, modelUsageWindows } from "@/features/agents/model/agent-usage-meter";
import { useQueryScope } from "@/features/auth/context/mobile-session-context";
import { PlanLimitMeter, UsageMeterRow } from "@/features/servers/components/plan-limit-meter";
import { ProviderMark } from "@/features/servers/components/provider-mark";
import { usePlanLimits } from "@/features/servers/model/plan-limits";
import { useMachineMetrics } from "@/features/servers/model/use-machine-metrics";
import { SettingsPicker } from "@/features/settings/components/settings-controls";
import { useMobileWorkspaceActions } from "@/features/workspace/context/mobile-workspace-context";
import { queryKeys } from "@/features/workspace/model/query-keys";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";

const PROVIDER_MARK_SIZE = 18;

/**
 * The Quick runtime card of an agent's Info page: provider, account and model above a save, and
 * the usage that governs the selected model under it. It holds no backup models; those stay in the
 * Brain section with the model row.
 */
export function AgentQuickRuntime({
  agentId,
  serverId,
  available,
  saving,
  canManageAccounts,
  provider,
  model,
  accountId,
  accounts,
  onProviderChange,
  onModelChange,
  onAccountChange,
}: {
  agentId: string;
  serverId: string;
  available: boolean;
  saving: boolean;
  canManageAccounts: boolean;
  provider: AgentProviderId | undefined;
  model: string | undefined;
  accountId: string;
  accounts: readonly ProviderAccountStatus[];
  onProviderChange: (option: AgentModelOption) => void;
  onModelChange: (option: AgentModelOption) => void;
  onAccountChange: (accountId: string) => void;
}) {
  const { t, format } = useText();
  const workspace = useMobileWorkspaceActions();
  const queryScope = useQueryScope();
  const { theme } = useUniwind();
  const muted = String(useThemeColor("muted"));
  const accountName = useProviderAccountName();
  const openModelPicker = useAgentModelPicker((state) => state.open);
  const models = useQuery({
    queryKey: queryKeys.agentModels(queryScope, serverId),
    queryFn: () => workspace.loadAgentModels(serverId),
    enabled: available,
    retry: false,
  });
  const listed = models.data ?? [];
  const accountModels = accounts.find((account) => account.id === accountId)?.models ?? [];
  const options = withAccountModels(
    listed.filter((option) => option.provider === provider),
    accountModels,
  );
  const selected = options.find((option) => option.id === model);
  const providers = Array.from(new Set(listed.map((option) => option.provider)));
  const providerOptions = [
    ...(provider && !providers.includes(provider) ? [{ value: provider, label: agentProviderName(provider) }] : []),
    ...providers.map((value) => ({ value, label: agentProviderName(value) })),
  ];
  const { usage } = usePlanLimits(serverId);
  const windows = provider ? modelUsageWindows(usage, provider, accountId, model) : [];
  const local = windows.length === 0 && provider !== undefined && isLocalModelRun(provider, model, selected?.name);
  const machine = useMachineMetrics(serverId, local);
  const hosts = local && machine.available ? hostMeterRows(machine.query.data) : [];
  const editable = available && !saving && canManageAccounts;
  const modelName = selected?.name ?? model ?? t("mobile.agent.runtime.unavailable");

  function openPlanLimits() {
    void haptics.impact("soft");
    router.push({
      pathname: "/agent-info/[agentId]/plan-limits",
      params: { agentId, serverId },
    });
  }

  function openUsage() {
    void haptics.impact("soft");
    router.push({
      pathname: "/agent-info/[agentId]/usage",
      params: { agentId, serverId },
    });
  }

  return (
    <View className="gap-2 rounded-2xl bg-grouped px-3 pb-2.5 pt-2.5">
      <View className="flex-row items-center gap-2">
        {provider ? <ProviderMark provider={provider} size={PROVIDER_MARK_SIZE} /> : null}
        <SettingsPicker<string>
          value={provider ?? ""}
          options={
            providerOptions.length > 0
              ? providerOptions
              : [{ value: provider ?? "", label: t("mobile.agent.runtime.unavailable") }]
          }
          enabled={editable && providerOptions.length > 0}
          dark={theme === "dark"}
          label={t("mobile.agent.runtime.provider")}
          onChange={(value) => {
            const next = listed.find((option) => option.provider === value && option.listing !== "kept");
            if (next) onProviderChange(next);
          }}
        />
        {canManageAccounts && accounts.length > 1 ? (
          <SettingsPicker<string>
            value={accountId}
            options={[
              ...(!accounts.some((account) => account.id === accountId)
                ? [{ value: accountId, label: t("mobile.agent.runtime.unavailable") }]
                : []),
              ...accounts.map((account, index) => ({
                value: account.id,
                label: accountName(account, index, accounts),
              })),
            ]}
            enabled={editable}
            dark={theme === "dark"}
            label={t("mobile.agent.runtime.account")}
            onChange={onAccountChange}
          />
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("mobile.agent.runtime.model")}
          accessibilityValue={{ text: modelName }}
          accessibilityState={{ disabled: !editable || !provider }}
          disabled={!editable || !provider || options.length === 0}
          onPress={() => {
            if (!provider) return;
            void haptics.impact("soft");
            openModelPicker({ serverId, provider, model, accountModels, choose: onModelChange });
            router.push({
              pathname: "/agent-info/[agentId]/model-picker",
              params: { agentId, serverId },
            });
          }}
          className="min-w-0 flex-1 flex-row items-center justify-end gap-1"
          style={({ pressed }) => ({ opacity: pressed ? 0.55 : 1 })}
        >
          <Typography.Paragraph type="body-xs" numberOfLines={1} className="min-w-0 shrink text-grouped-secondary">
            {modelName}
          </Typography.Paragraph>
          <ChevronRight size={14} color={muted} />
        </Pressable>
      </View>
      {windows.length > 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("mobile.server.planLimits.title")}
          onPress={openPlanLimits}
          className="rounded-xl"
        >
          {windows.map((window) => (
            <PlanLimitMeter
              key={`${window.group?.name ?? "window"}:${window.durationMins ?? "limit"}:${window.resetsAt ?? "none"}`}
              window={window}
              compact
            />
          ))}
        </Pressable>
      ) : hosts.length > 0 ? (
        <Pressable accessibilityRole="button" accessibilityLabel={t("mobile.server.machine.title")} onPress={openUsage}>
          {hosts.map((meter) => (
            <UsageMeterRow
              key={meter.metric}
              compact
              label={t(meter.metric === "memory" ? "mobile.server.machine.memory" : "mobile.server.machine.cpu")}
              percentLeft={meter.percentLeft}
              tone={meter.tone}
              detail={
                meter.metric === "memory"
                  ? t("mobile.server.machine.freeDetail", {
                      free: format.fileSize(meter.freeBytes ?? 0),
                      total: format.fileSize(meter.totalBytes ?? 0),
                    })
                  : t("mobile.server.machine.cores", {
                      count: meter.cores ?? 0,
                      cores: format.number(meter.cores ?? 0, { maximumFractionDigits: 2 }),
                    })
              }
            />
          ))}
        </Pressable>
      ) : null}
    </View>
  );
}
