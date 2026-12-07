const CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
type ClaudeEffort = (typeof CLAUDE_EFFORTS)[number];

function isClaudeEffort(value: string): value is ClaudeEffort {
  return CLAUDE_EFFORTS.some((effort) => effort === value);
}

/** A new Claude model starts at low when the model allows it. Discovery must not pick high on its own. */
export function claudeDefaultReasoningEffort(supported: readonly string[]): ClaudeEffort {
  if (supported.includes("low")) return "low";
  if (supported.includes("medium")) return "medium";
  const first = supported.find(isClaudeEffort);
  return first ?? "low";
}

/** An unknown effort stays low. It does not become high. */
export function normalizeClaudeEffort(effort: string): ClaudeEffort {
  return isClaudeEffort(effort) ? effort : "low";
}

const PI_THINKING_EFFORTS = new Set(["medium", "high", "xhigh", "max", "ultra"]);

/** True when the stored effort asks for thinking. The default low, and none, stay off. */
export function piThinkingRequested(effort: string): boolean {
  return PI_THINKING_EFFORTS.has(effort);
}
