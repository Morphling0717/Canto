import test from "node:test";
import assert from "node:assert/strict";
import {
  computeAspectFitDstRect,
  migrateLegacyCompositeLandscape,
  resolveCompositeLayout,
  resolveSpoutConfig,
  type SpoutCompositeConfig,
} from "../types";

test("resolveCompositeLayout detects portrait vs landscape and clamps invalid values", () => {
  const dirty = {
    landscape_layout: {
      board: { x: -5, y: 99, scale: 10, opacity: -1, z_index: 5 },
      lyrics: { x: Number.NaN, y: Number.POSITIVE_INFINITY, scale: 0.01, opacity: 4, z_index: 999 },
      spectrum: { x: 0.5, y: 0.5, scale: 1.0, opacity: 0.8, z_index: 40 },
      video: { x: 0.2, y: 0.2, scale: 0.9, opacity: 1, z_index: 99 },
      video_fullscreen: false,
    },
  } as unknown as Partial<SpoutCompositeConfig>;

  const land = resolveCompositeLayout(dirty, 1920, 1080);
  assert.equal(land.isPortrait, false);
  assert.equal(land.layout.board.x, 0);
  assert.equal(land.layout.board.y, 1);
  assert.equal(land.layout.board.scale, 2.0);
  assert.equal(land.layout.board.opacity, 0);
  assert.equal(land.layout.board.z_index, 20, "HUD z_index must be clamped to >= 20");
  assert.equal(land.layout.lyrics.scale, 0.3);
  assert.equal(land.layout.lyrics.opacity, 1);
  assert.equal(land.layout.lyrics.z_index, 100);
  assert.equal(land.layout.video.z_index, 10, "video z_index must stay <= 10 underneath HUD");

  const port = resolveCompositeLayout(undefined, 1080, 1920);
  assert.equal(port.isPortrait, true);
  assert.ok(port.layout.board.x >= 0 && port.layout.board.x <= 1);
});

test("legacy board_corner and board_scale migrate cleanly into landscape composite layout", () => {
  const migrated = migrateLegacyCompositeLandscape("bottom_left", 1.25);
  assert.equal(migrated.board.x, 0.16);
  assert.equal(migrated.board.y, 0.76);
  assert.equal(migrated.board.scale, 1.25);
  assert.equal(migrated.spectrum.x, 0.78);
});

test("resolveSpoutConfig preserves plane assignment defaults and computeAspectFitDstRect preserves 16:9", () => {
  const resolved = resolveSpoutConfig(undefined);
  assert.equal(resolved.composite_options.plane_assignments?.stage_light, "back");
  assert.equal(resolved.composite_options.plane_assignments?.board, "front");

  const rect = computeAspectFitDstRect(
    1920,
    1080,
    1920,
    1080,
    { x: 0.5, y: 0.5, scale: 1, opacity: 1, z_index: 5 },
    true,
    true,
  );
  assert.deepEqual(rect, [0, 0, 1, 1]);
});
