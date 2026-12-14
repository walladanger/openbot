import { describe, expect, it } from "vitest";
import { ATTACHMENT_TILE_SIZE, composerFanOverflow, composerFanPose } from "./composer-image-fan";

/** The composer draws the fanned block at this height, with this padding above the tiles. */
const BLOCK_HEIGHT = 128;
const TOP_PADDING = 8;

describe("the fan of draft pictures", () => {
  it("stays flat for a single picture and outside the range", () => {
    expect(composerFanPose(0, 1)).toBeNull();
    expect(composerFanPose(0, 0)).toBeNull();
    expect(composerFanPose(2, 2)).toBeNull();
    expect(composerFanPose(-1, 2)).toBeNull();
  });

  it("overlaps every card after the first, keeping most of each picture visible", () => {
    for (const count of [2, 3, 4, 5]) {
      const poses = Array.from({ length: count }, (_, index) => composerFanPose(index, count));
      expect(poses[0]?.marginStart).toBe(0);
      for (const entry of poses.slice(1)) {
        expect(entry?.marginStart).toBeLessThan(0);
        const visible = ATTACHMENT_TILE_SIZE + (entry?.marginStart ?? 0);
        expect(visible).toBeGreaterThanOrEqual(70);
        expect(visible).toBeLessThanOrEqual(76);
      }
    }
  });

  it("leans the cards either side of the middle, never past the cap", () => {
    const rotations = (count: number) =>
      Array.from({ length: count }, (_, index) => composerFanPose(index, count)?.rotate);
    expect(rotations(2)).toEqual([-1.75, 1.75]);
    expect(rotations(3)).toEqual([-3.5, 0, 3.5]);
    expect(rotations(4)).toEqual([-5.25, -1.75, 1.75, 5.25]);
    expect(rotations(5)).toEqual([-5.5, -3.5, 0, 3.5, 5.5]);
    expect(rotations(9).every((rotation) => Math.abs(rotation ?? 0) <= 5.5)).toBe(true);
  });

  it("keeps the later cards behind, so every remove button stays on top", () => {
    for (const count of [2, 3, 4, 5]) {
      const indexes = Array.from({ length: count }, (_, index) => composerFanPose(index, count)?.zIndex);
      expect(indexes).toEqual(indexes.slice().sort((left, right) => (right ?? 0) - (left ?? 0)));
      expect(indexes[0]).toBe(count);
      expect(indexes[count - 1]).toBe(1);
    }
  });

  it("fits the rotated corners in the composer block", () => {
    for (const count of [2, 3, 4, 5, 9]) {
      for (let index = 0; index < count; index += 1) {
        const entry = composerFanPose(index, count);
        const bottom =
          TOP_PADDING + ATTACHMENT_TILE_SIZE + composerFanOverflow(entry?.rotate ?? 0) + (entry?.translateY ?? 0);
        expect(bottom).toBeLessThanOrEqual(BLOCK_HEIGHT);
      }
    }
  });

  it("reports the corner a rotation adds", () => {
    expect(composerFanOverflow(0)).toBe(0);
    expect(composerFanOverflow(5.5)).toBeGreaterThan(4);
    expect(composerFanOverflow(5.5)).toBeLessThan(6);
  });
});
