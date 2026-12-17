export const ATTACHMENT_TILE_SIZE = 112;
/** The part of a fanned tile that stays visible: every picture behind the first stays readable. */
const FAN_VISIBLE_WIDTH = 74;
const ROTATION_STEP = 3.5;
const ROTATION_CAP = 5.5;
const ARC_STEP = 1.2;
const ARC_CAP = 2.5;

export interface ComposerFanPose {
  /** Negative start margin that overlaps the tile before it. */
  marginStart: number;
  rotate: number;
  translateY: number;
  /** Later cards sit behind, so every tile keeps its own remove button tappable. */
  zIndex: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Where one tile sits in a fan of draft pictures. The fan is centered: cards lean left of the
 * middle, right of it, and the rotation is capped so the arc stays subtle. `count` below two, or an
 * index outside it, keeps the tile flat.
 */
export function composerFanPose(index: number, count: number): ComposerFanPose | null {
  if (count < 2 || index < 0 || index >= count) return null;
  const offset = index - (count - 1) / 2;
  return {
    marginStart: index === 0 ? 0 : -(ATTACHMENT_TILE_SIZE - FAN_VISIBLE_WIDTH),
    rotate: clamp(offset * ROTATION_STEP, -ROTATION_CAP, ROTATION_CAP),
    translateY: Math.min(ARC_CAP, Math.abs(offset) * ARC_STEP),
    zIndex: count - index,
  };
}

/** How far a rotated tile reaches past its own edge, at the largest rotation the fan can use. */
export function composerFanOverflow(rotate: number): number {
  const radians = (Math.abs(rotate) * Math.PI) / 180;
  const half = ATTACHMENT_TILE_SIZE / 2;
  return half * (Math.sin(radians) + Math.cos(radians)) - half;
}
