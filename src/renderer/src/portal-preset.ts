import { createSignal } from "solid-js";

export const PORTAL_PRESETS = ["night", "portal", "ember", "cream"] as const;

export type PortalPreset = (typeof PORTAL_PRESETS)[number];

export const PORTAL_TINTS = ["0", "4", "8", "12"] as const;

export type PortalTint = (typeof PORTAL_TINTS)[number];

export const DEFAULT_PORTAL_PRESET: PortalPreset = "night";

export const DEFAULT_PORTAL_TINT: PortalTint = "0";

const PRESET_KEY = "openbot.portalPreset";
const TINT_KEY = "openbot.schemeTint";

export function isPortalPreset(value: unknown): value is PortalPreset {
  return typeof value === "string" && PORTAL_PRESETS.some((preset) => preset === value);
}

export function isPortalTint(value: unknown): value is PortalTint {
  return typeof value === "string" && PORTAL_TINTS.some((tint) => tint === value);
}

function readStored<T extends string>(key: string, fallback: T, check: (value: unknown) => value is T): T {
  try {
    const value = window.localStorage.getItem(key);
    return check(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

function applyPortalLook(preset: PortalPreset, tint: PortalTint): void {
  const root = document.documentElement;
  if (preset === DEFAULT_PORTAL_PRESET) delete root.dataset.openbotPortal;
  else root.dataset.openbotPortal = preset;
  if (tint === DEFAULT_PORTAL_TINT) delete root.dataset.openbotSchemeTint;
  else root.dataset.openbotSchemeTint = tint;
}

const [portalPreset, setPortalPresetSignal] = createSignal<PortalPreset>(DEFAULT_PORTAL_PRESET);
const [portalTint, setPortalTintSignal] = createSignal<PortalTint>(DEFAULT_PORTAL_TINT);

export function usePortalPreset(): () => PortalPreset {
  return portalPreset;
}

export function usePortalTint(): () => PortalTint {
  return portalTint;
}

export function setPortalPreset(preset: PortalPreset): void {
  setPortalPresetSignal(preset);
  applyPortalLook(preset, portalTint());
  try {
    window.localStorage.setItem(PRESET_KEY, preset);
  } catch {}
}

export function setPortalTint(tint: PortalTint): void {
  setPortalTintSignal(tint);
  applyPortalLook(portalPreset(), tint);
  try {
    window.localStorage.setItem(TINT_KEY, tint);
  } catch {}
}

export function bootPortalLook(): void {
  const preset = readStored(PRESET_KEY, DEFAULT_PORTAL_PRESET, isPortalPreset);
  const tint = readStored(TINT_KEY, DEFAULT_PORTAL_TINT, isPortalTint);
  setPortalPresetSignal(preset);
  setPortalTintSignal(tint);
  applyPortalLook(preset, tint);
}

if (typeof window !== "undefined") bootPortalLook();
