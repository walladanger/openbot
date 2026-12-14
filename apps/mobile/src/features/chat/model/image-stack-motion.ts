export interface StackPose {
  x: number;
  y: number;
  rotate: number;
  scale: number;
  opacity: number;
  zIndex: number;
}

// The fan is pure pose math, so it keeps its own worklets and imports nothing from the app root.
// A test of the motion can then run in the Node project, which does not resolve the `@/` alias.
function clamp(value: number, min: number, max: number) {
  "worklet";
  return Math.min(Math.max(value, min), max);
}

function lerp(from: number, to: number, t: number) {
  "worklet";
  return from + (to - from) * t;
}

/** Cards a message shows at once. Deeper ones fade out, so a count stays readable. */
export const MAX_VISIBLE_CARDS = 5;
const ROTATION_CAP_DEGREES = 10;
const ARC_START = 3;
const ARC_END = 14;
const THROW = 0.5;
const THROW_TURN = 10;

export function stackDepth(slot: number, position: number, count: number) {
  "worklet";
  const depth = (slot - position) % count;
  return depth < 0 ? depth + count : depth;
}

export function frontSlot(position: number, count: number) {
  "worklet";
  const slot = Math.round(position) % count;
  return slot < 0 ? slot + count : slot;
}

function visibleCards(count: number) {
  "worklet";
  return Math.max(1, Math.min(count, MAX_VISIBLE_CARDS));
}

/** The horizontal step between two cards: wider when there are few, so each face stays readable. */
function fanStep(count: number) {
  "worklet";
  const visible = visibleCards(count);
  return visible <= 2 ? 36 : visible === 3 ? 28 : 22;
}

/** The room the fan takes beside the front card, so the container and the card anchor fit it. */
export function fanSpan(count: number) {
  "worklet";
  return (visibleCards(count) - 1) * fanStep(count);
}

/**
 * A one-directional playing-card hand fan: every back card moves the same way and rotates a little
 * more, so the edges of all visible cards, and a strip of each picture, stay apart. `depth` is
 * clamped because a message may hold more cards than the fan shows.
 */
function fanLayer(depth: number, count: number) {
  "worklet";
  const visible = visibleCards(count);
  const d = clamp(depth, 0, MAX_VISIBLE_CARDS - 1);
  const rotation = visible <= 3 ? 4 : 3.2;
  return {
    x: d * fanStep(count),
    y: d === 0 ? 0 : ARC_START + ((d - 1) * (ARC_END - ARC_START)) / Math.max(1, MAX_VISIBLE_CARDS - 2),
    rotate: Math.min(ROTATION_CAP_DEGREES, d * rotation),
    scale: Math.max(0.94, 1 - d * 0.02),
    opacity: clamp(MAX_VISIBLE_CARDS - depth, 0, 1),
  };
}

export function stackPose(
  depth: number,
  count: number,
  width: number,
  direction: number,
  thrown: boolean,
  mirror: number,
): StackPose {
  "worklet";
  if (count > 1 && depth > count - 1) {
    const u = count - depth;
    const from = fanLayer(0, count);
    const to = fanLayer(visibleCards(count) - 1, count);
    const arc = thrown ? Math.sin(Math.PI * u) : 0;
    return {
      x: lerp(from.x, to.x, u) * mirror + direction * width * THROW * arc,
      y: lerp(from.y, to.y, u),
      rotate: lerp(from.rotate, to.rotate, u) * mirror + direction * THROW_TURN * arc,
      scale: lerp(from.scale, to.scale, u),
      opacity: lerp(from.opacity, to.opacity, u),
      zIndex: u < 0.5 ? (count + 1) * 100 : 0,
    };
  }
  const layer = fanLayer(depth, count);
  return {
    x: layer.x * mirror,
    y: layer.y,
    rotate: layer.rotate * mirror,
    scale: layer.scale,
    opacity: layer.opacity,
    zIndex: Math.round((count - depth) * 100),
  };
}

export function throwReach(width: number) {
  "worklet";
  return width * THROW;
}

export function dragPose(dragX: number, width: number): Pick<StackPose, "x" | "rotate"> {
  "worklet";
  return { x: dragX, rotate: (dragX / (width * THROW)) * THROW_TURN };
}

export function throwProgress(dragX: number, width: number) {
  "worklet";
  return Math.asin(clamp(Math.abs(dragX) / (width * THROW), 0, 1)) / Math.PI;
}

export function throwVelocity(velocityX: number, progress: number, width: number) {
  "worklet";
  const pace = width * THROW * Math.PI * Math.cos(Math.PI * progress);
  return pace > 1 ? clamp(Math.abs(velocityX) / pace, 0, 8) : 8;
}

const FLICK_VELOCITY = 500;

export function shouldThrow(dragX: number, velocityX: number, width: number) {
  "worklet";
  if (Math.abs(velocityX) > FLICK_VELOCITY && Math.sign(velocityX) === Math.sign(dragX)) return true;
  return Math.abs(dragX) > width * THROW * 0.4;
}
