import { createHash } from "node:crypto";

export const COMPUTER_USE_GUIDE_URI = "skill://cua-driver/SKILL.md";

export function piMcpServerName(kind: "external" | "local", name: string): string {
  return `openbot_${createHash("sha256").update(`${kind}:${name}`).digest("hex").slice(0, 8)}`;
}
