import { describe, expect, it } from "vitest";
import { getChannelReportingMode, withChannelReportingMode } from "./channel-reporting";
import { INPUT_LIMITS } from "./input-limits";
import { isAgentProfileDraft } from "./ipc-agent-profile";
import { CHANNEL_PARALLEL_LIMIT, isChannelDraft } from "./ipc-chat-channels";
import { decodeProfileV1Draft } from "./team-protocol/profile-v1";
import { decodeProfileV4Draft } from "./team-protocol/profile-v4";

const profile = {
  name: "Reviewer",
  title: "Code reviewer",
  avatarSeed: "reviewer",
  avatarHue: null,
  sectionId: null,
};

describe("fork agent and channel limits", () => {
  it("preserves a 16,000-character description across local and remote profile validation", () => {
    const draft = { ...profile, description: "x".repeat(15999) + "!" };
    expect(INPUT_LIMITS.agentDescription).toBe(16000);
    expect(isAgentProfileDraft(draft)).toBe(true);
    expect(decodeProfileV1Draft(draft, true).description).toBe(draft.description);
    expect(decodeProfileV4Draft(draft, true).description).toBe(draft.description);
  });

  it("rejects a 16,001-character description rather than truncating it", () => {
    const draft = { ...profile, description: "x".repeat(16001) };
    expect(isAgentProfileDraft(draft)).toBe(false);
    expect(() => decodeProfileV1Draft(draft, true)).toThrow();
    expect(() => decodeProfileV4Draft(draft, true)).toThrow();
  });

  it("keeps channel instruction bounds and permits five simultaneous assignments", () => {
    const channel = { name: "Triage", title: "", members: [], leadAgentId: null };
    expect(isChannelDraft({ ...channel, instructions: "x".repeat(2000) })).toBe(true);
    expect(isChannelDraft({ ...channel, instructions: "x".repeat(2001) })).toBe(false);
    expect(CHANNEL_PARALLEL_LIMIT).toBe(5);
  });
});

describe("channel reporting presets", () => {
  it("preserves custom instructions when switching presets or returning to custom", () => {
    const original = "Review thoroughly.\nDo not merge without approval.\n";
    const minimal = withChannelReportingMode(original, "minimal");
    expect(getChannelReportingMode(minimal)).toBe("minimal");
    expect(minimal).toContain(original);
    const detailed = withChannelReportingMode(minimal, "detailed");
    expect(getChannelReportingMode(detailed)).toBe("detailed");
    expect(detailed).not.toContain("Reporting (minimal)");
    expect(withChannelReportingMode(detailed, "custom")).toBe(original);
  });

  it("does not duplicate the preset or discard a manually written instruction", () => {
    const text = "Reporting (minimal): my own rules";
    const concise = withChannelReportingMode(text, "concise");
    expect(withChannelReportingMode(concise, "concise")).toBe(concise);
    expect(withChannelReportingMode(concise, "custom")).toBe(text);
  });

  it("leaves oversized policy text for validation instead of silently truncating", () => {
    const original = "x".repeat(2000);
    const updated = withChannelReportingMode(original, "minimal");
    expect(updated.length).toBeGreaterThan(2000);
    expect(withChannelReportingMode(updated, "custom")).toBe(original);
  });
});
