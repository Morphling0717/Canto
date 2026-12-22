import test from "node:test";
import assert from "node:assert/strict";
import { playbackClockFeed, type PlaybackClockSample } from "../utils/playbackClockFeed";
import type { StageSnapshot } from "../types";

const g = globalThis as unknown as { window?: unknown };
if (!g.window) {
  g.window = {
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
  };
}

function makeSnapshot(posSecs: number, posAtMs: number, status: "playing" | "paused" = "playing"): StageSnapshot {
  return {
    status,
    now_playing: {
      item: {
        id: "track-1",
        media: { title: "Demo", artist: "Artist", duration_secs: 200 },
      },
      effective_mode: "audio_only",
      duration_secs: 200,
      position_secs: posSecs,
      position_at_ms: posAtMs,
    },
    config: { video_playback_rate: 1 },
    capture: { active_source: "internal" },
    stage_output: null,
  } as unknown as StageSnapshot;
}

test("playbackClockFeed latches optimistic seek without snap-back on stale pre-seek ticks", () => {
  playbackClockFeed.syncFromSnapshot(makeSnapshot(10, 1000, "playing"));
  assert.equal(playbackClockFeed.canSeekNow(), true);

  // Dragging overrides displayed elapsed position cleanly
  playbackClockFeed.beginDrag(80);
  assert.equal(playbackClockFeed.getSample().isDragging, true);
  assert.equal(playbackClockFeed.getSample().elapsed, 80);

  playbackClockFeed.updateDrag(120);
  assert.equal(playbackClockFeed.getSample().elapsed, 120);

  const committed = playbackClockFeed.commitSeek(120);
  assert.equal(committed, 120);
  assert.equal(playbackClockFeed.getSample().isDragging, false);

  // Stale pre-seek tick (still at 10.5s) MUST NOT snap scrubber back from ~120s
  playbackClockFeed.syncFromSnapshot(makeSnapshot(10.5, 1050, "playing"));
  const afterStale = playbackClockFeed.getSample();
  assert.ok(
    afterStale.elapsed >= 119.5 && afterStale.elapsed <= 122,
    `expected seek latch to hold ~120s against stale 10.5s tick, got ${afterStale.elapsed}`,
  );

  // Reset feed cleanly so fallback timer doesn't keep Node event loop open
  playbackClockFeed.syncFromSnapshot(null);
});

test("playbackClockFeed caps runaway interpolation at 0.45s and cleans up subscribers", () => {
  const samples: PlaybackClockSample[] = [];
  const unsub = playbackClockFeed.subscribe((s) => samples.push(s));

  playbackClockFeed.syncFromSnapshot(makeSnapshot(30, 5000, "playing"));
  const anchorNow = performance.now();
  // Even 5 seconds later without a fresh backend tick, extrapolation is capped at +0.45s
  const capped = playbackClockFeed.getSample(anchorNow + 5000);
  assert.ok(capped.elapsed >= 30.4 && capped.elapsed <= 30.5, `expected <=30.45s cap, got ${capped.elapsed}`);

  const countBeforeUnsub = samples.length;
  unsub();
  playbackClockFeed.syncFromSnapshot(makeSnapshot(35, 6000, "paused"));
  assert.equal(samples.length, countBeforeUnsub, "unsubscribed listener must receive no more updates");
  assert.equal(playbackClockFeed.getSample().elapsed, 35);

  playbackClockFeed.syncFromSnapshot(null);
});
