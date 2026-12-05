/**
 * Reporting presets live in the existing channel instructions. No schema or migration is needed:
 * older clients retain the full text, and every provider receives the same reporting policy.
 * Only an exact generated prefix is replaced, never arbitrary user-written instructions.
 */
export const CHANNEL_REPORTING_MODES = [
  { id: "custom", label: "Custom (instructions only)", policy: "" },
  {
    id: "minimal",
    label: "Minimal — results and blockers",
    policy:
      "Reporting (minimal): Investigate fully; report only completed results, critical risks, blockers and required approvals. Aim for 60 words. No routine narration. Lead consolidates delegated results.",
  },
  {
    id: "concise",
    label: "Concise — milestone updates",
    policy:
      "Reporting (concise): Investigate fully. Limit routine updates to 150 words, only at meaningful milestones. Lead consolidates results; report changes, blockers, next steps and links. Omit repetition.",
  },
  {
    id: "standard",
    label: "Standard — summarized findings",
    policy:
      "Reporting (standard): Summarize results, evidence, blockers and next steps; omit repeated acknowledgments and raw logs. Lead consolidates delegated results.",
  },
  {
    id: "detailed",
    label: "Detailed — technical reports",
    policy:
      "Reporting (detailed): Provide relevant technical findings, evidence, verification and next steps. Avoid repeated narration and unnecessary raw logs.",
  },
] as const;

export type ChannelReportingMode = (typeof CHANNEL_REPORTING_MODES)[number]["id"];

export function getChannelReportingMode(instructions: string): ChannelReportingMode {
  return (
    CHANNEL_REPORTING_MODES.find(
      ({ policy }) => policy && (instructions === policy || instructions.startsWith(`${policy}\n\n`)),
    )?.id ?? "custom"
  );
}

export function withChannelReportingMode(instructions: string, mode: ChannelReportingMode): string {
  const previous = CHANNEL_REPORTING_MODES.find(({ id }) => id === getChannelReportingMode(instructions));
  const original = previous?.policy
    ? instructions.slice(previous.policy.length + (instructions === previous.policy ? 0 : 2))
    : instructions;
  const policy = CHANNEL_REPORTING_MODES.find(({ id }) => id === mode)?.policy;
  return policy ? policy + (original ? `\n\n${original}` : "") : original;
}
