import {
  type PlanLimitListedWindow,
  type PlanLimitTone,
  usagePaceRemainingPercent,
} from "@openbot/team-client/plan-limits";
import { Typography } from "heroui-native";
import { useThemeColor } from "heroui-native/hooks";
import { View } from "react-native";
import { useCSSVariable } from "uniwind";
import { PLAN_LIMIT_TONE_TEXT } from "@/features/servers/components/plan-limit-ring";
import {
  PLAN_LIMIT_RESET_FORMAT,
  planLimitListedWindowLabel,
  planLimitResetDate,
} from "@/features/servers/model/plan-limits";
import { useText } from "@/shared/lib/text";

/**
 * One full-length usage bar: label and percent, the `h-1.5` track with its pacing tick, and a
 * detail line under it. The plan limits screen and the agent quick runtime card share it, so their
 * bars cannot drift apart. `compact` only tightens the padding and the text, not the geometry.
 */
export function UsageMeterRow({
  label,
  percentLeft,
  tone,
  detail,
  pace = null,
  compact = false,
}: {
  label: string;
  percentLeft: number;
  tone: PlanLimitTone;
  detail?: string | null | undefined;
  pace?: number | null | undefined;
  compact?: boolean;
}) {
  const { t } = useText();
  const track = String(useThemeColor("foreground"));
  const [success, warning, danger] = useCSSVariable(["--openbot-success", "--openbot-warning", "--openbot-danger"]);
  const fill = { neutral: success, warning, critical: danger }[tone];
  const textType = compact ? "body-xs" : undefined;
  return (
    <View className={compact ? "gap-1 py-1.5" : "gap-1.5 px-4 py-3"}>
      <View className="flex-row items-baseline justify-between gap-3">
        <Typography.Paragraph
          numberOfLines={1}
          type={textType}
          className={compact ? "shrink text-grouped-secondary" : "shrink"}
        >
          {label}
        </Typography.Paragraph>
        <Typography.Paragraph
          type={textType}
          className={PLAN_LIMIT_TONE_TEXT[tone]}
          style={{ fontVariant: ["tabular-nums"] }}
        >
          {t("mobile.server.planLimits.left", { percent: percentLeft })}
        </Typography.Paragraph>
      </View>
      <View className="h-1.5 justify-center">
        <View className="h-full overflow-hidden rounded-full">
          <View className="absolute inset-0" style={{ backgroundColor: track, opacity: 0.15 }} />
          <View className="h-full rounded-full" style={{ width: `${percentLeft}%`, backgroundColor: String(fill) }} />
        </View>
        {pace === null ? null : (
          <View
            className="absolute h-2.5 w-0.5 rounded-full"
            style={{ start: `${pace}%`, marginStart: -1, backgroundColor: track }}
          />
        )}
      </View>
      {detail ? (
        <Typography.Paragraph type="body-xs" className="text-grouped-secondary">
          {detail}
        </Typography.Paragraph>
      ) : null}
    </View>
  );
}

/** The plan limits screen row of one reported window. */
export function PlanLimitMeter({ window, compact = false }: { window: PlanLimitListedWindow; compact?: boolean }) {
  const { t, format } = useText();
  const resetsAt = planLimitResetDate(window);
  return (
    <UsageMeterRow
      label={planLimitListedWindowLabel(window, t)}
      percentLeft={window.remainingPercent}
      tone={window.tone}
      detail={
        resetsAt
          ? t("mobile.server.planLimits.resetsAt", { time: format.date(resetsAt, PLAN_LIMIT_RESET_FORMAT) })
          : null
      }
      pace={usagePaceRemainingPercent(window.durationMins, window.resetsAt, Date.now())}
      compact={compact}
    />
  );
}
