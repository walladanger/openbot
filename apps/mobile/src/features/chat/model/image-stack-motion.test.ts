import { describe, expect, it } from "vitest";
import { fanSpan, frontSlot, MAX_VISIBLE_CARDS, stackDepth, stackPose } from "./image-stack-motion";

const pose = (depth: number, count: number, mirror = 1) => stackPose(depth, count, 196, -1, false, mirror);

describe("the picture fan of a message", () => {
  it("fans every visible card one way, with a readable step and a growing rotation", () => {
    for (const count of [2, 3, 4, 5]) {
      const poses = Array.from({ length: count }, (_, depth) => pose(depth, count));
      expect(poses[0]?.x).toBe(0);
      expect(poses[0]?.rotate).toBe(0);
      const steps = poses.slice(1).map((entry, index) => entry.x - (poses[index]?.x ?? 0));
      expect(steps.every((step) => step > 0)).toBe(true);
      expect(Math.min(...steps)).toBeGreaterThanOrEqual(22);
      expect(poses.every((entry, index) => index === 0 || entry.rotate > (poses[index - 1]?.rotate ?? 0))).toBe(true);
      expect(Math.abs(poses[count - 1]?.rotate ?? 0)).toBeLessThanOrEqual(10);
      expect(poses.every((entry) => entry.opacity === 1)).toBe(true);
      expect(poses.every((entry, index) => index === 0 || entry.y > (poses[index - 1]?.y ?? 0))).toBe(true);
      expect(poses[count - 1]?.y).toBeLessThanOrEqual(14);
      expect(poses.every((entry) => entry.scale <= 1 && entry.scale >= 0.94)).toBe(true);
    }
  });

  it("reports the room the container must leave for the fan", () => {
    expect(fanSpan(1)).toBe(0);
    expect(fanSpan(2)).toBe(36);
    expect(fanSpan(3)).toBe(56);
    expect(fanSpan(4)).toBe(66);
    expect(fanSpan(5)).toBe(88);
    for (const count of [2, 3, 4, 5, 8]) {
      const deepest = pose(Math.min(count, MAX_VISIBLE_CARDS) - 1, count).x;
      expect(deepest).toBe(fanSpan(count));
    }
  });

  it("opens inward when it is mirrored", () => {
    expect(pose(1, 3, -1).x).toBe(-pose(1, 3, 1).x);
    expect(pose(1, 3, -1).rotate).toBe(-pose(1, 3, 1).rotate);
    expect(pose(1, 3, -1).y).toBe(pose(1, 3, 1).y);
  });

  it("hides cards past the fifth instead of stacking them off the scale", () => {
    for (const count of [6, 7, 12]) {
      expect(pose(MAX_VISIBLE_CARDS - 1, count).opacity).toBe(1);
      expect(pose(MAX_VISIBLE_CARDS, count).opacity).toBe(0);
      expect(pose(count - 1, count).opacity).toBe(0);
      const deepest = pose(count - 1, count);
      expect(Number.isFinite(deepest.x)).toBe(true);
      expect(deepest.x).toBeLessThanOrEqual(fanSpan(count));
      expect(pose(count - 1, count).scale).toBeGreaterThanOrEqual(0.94);
    }
  });

  it("moves a thrown card along the throw, and takes it out of the deck first", () => {
    const count = 4;
    const early = stackPose(count - 0.1, count, 196, -1, true, 1);
    const middle = stackPose(count - 0.5, count, 196, -1, true, 1);
    const late = stackPose(count - 0.9, count, 196, -1, true, 1);
    expect(early.zIndex).toBe((count + 1) * 100);
    expect(late.zIndex).toBe(0);
    expect(early.x).toBeLessThan(0);
    expect(middle.x).toBeLessThan(early.x);
    expect(middle.rotate).toBeLessThan(early.rotate);
    for (const entry of [early, middle, late]) {
      expect(Number.isFinite(entry.x)).toBe(true);
      expect(Math.abs(entry.x)).toBeLessThanOrEqual(fanSpan(count) + 196 * 0.5);
      expect(entry.opacity).toBe(1);
    }
  });

  it("rounds a position back to a slot", () => {
    expect(frontSlot(-1.2, 3)).toBe(2);
    expect(frontSlot(3.4, 3)).toBe(0);
    expect(stackDepth(0, 2, 5)).toBe(3);
    expect(stackDepth(4, 2, 5)).toBe(2);
  });
});
