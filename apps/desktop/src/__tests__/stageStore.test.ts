import test from "node:test";
import assert from "node:assert/strict";
import {
  applyStageEngineEvent,
  hydrateStageSnapshot,
  stageStore,
} from "../store/stageStore";
import { playbackClockFeed } from "../utils/playbackClockFeed";
import type { DanmakuMessage, EngineEvent, LyricContext, StageSnapshot } from "../types";

const g = globalThis as unknown as { window?: unknown };
if (!g.window) {
  g.window = {
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
  };
}

function makeLyric(text: string, idx: number): LyricContext {
  return {
    now: { time: idx * 3, text },
    index: idx,
    total: 10,
    prev: [],
    next: [],
  };
}

function makeInitialSnapshot(lyricNow: LyricContext): StageSnapshot {
  return {
    status: "playing",
    now_playing: {
      item: {
        id: "np-1",
        media: { title: "Song A", artist: "Singer", duration_secs: 180 },
      },
      effective_mode: "audio_only",
      duration_secs: 180,
      position_secs: 12,
      position_at_ms: 1000,
      lyric_now: lyricNow,
      lyric_trans: null,
      lyric_roma: null,
    },
    queue: [],
    recent_danmaku: [],
    config: {
      volume: 0.8,
      video_playback_rate: 1,
    },
    capture: { active_source: "internal" },
    stage_output: null,
    wesing_output: null,
  } as unknown as StageSnapshot;
}

test("stageStore isolates pure progress_tick and danmaku_received from stableSnapshot", () => {
  const firstLyric = makeLyric("First line", 0);
  const initial = makeInitialSnapshot(firstLyric);
  hydrateStageSnapshot(initial);
  const stableBefore = stageStore.getState().stableSnapshot;
  assert.equal(stableBefore, initial);

  // Pure progress tick (same lyric_now reference, same duration, same status)
  const tick1: EngineEvent = {
    event: "progress_tick",
    data: {
      position_secs: 12.25,
      duration_secs: 180,
      server_ts_ms: 1250,
      lyric_now: firstLyric,
      lyric_trans: null,
      lyric_roma: null,
    },
  };
  applyStageEngineEvent(tick1);

  assert.equal(stageStore.getState().snapshot?.now_playing?.position_secs, 12.25);
  assert.equal(
    stageStore.getState().stableSnapshot,
    stableBefore,
    "pure 4Hz progress_tick MUST NOT churn stableSnapshot reference",
  );

  // Incoming danmaku updates danmakuCount without churning stableSnapshot
  const dm: DanmakuMessage = {
    room_id: 12345,
    text: "点歌 夜航星",
    user: { uid: "u1", name: "Viewer", is_admin: false, guard_level: 0 },
    timestamp_ms: 1300,
  };
  applyStageEngineEvent({ event: "danmaku_received", data: dm });

  assert.equal(stageStore.getState().danmakuCount, 1);
  assert.equal(
    stageStore.getState().stableSnapshot,
    stableBefore,
    "danmaku_received MUST NOT churn stableSnapshot reference",
  );

  // Lyric line change DOES advance stableSnapshot
  const secondLyric = makeLyric("Second line", 1);
  const tick2: EngineEvent = {
    event: "progress_tick",
    data: {
      position_secs: 15.0,
      duration_secs: 180,
      server_ts_ms: 4000,
      lyric_now: secondLyric,
      lyric_trans: null,
      lyric_roma: null,
    },
  };
  applyStageEngineEvent(tick2);

  assert.notEqual(
    stageStore.getState().stableSnapshot,
    stableBefore,
    "lyric line change must update stableSnapshot",
  );
  assert.equal(stageStore.getState().stableSnapshot?.now_playing?.lyric_now?.now.text, "Second line");

  playbackClockFeed.syncFromSnapshot(null);
});
