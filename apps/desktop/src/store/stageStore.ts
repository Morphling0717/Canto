import { desktopConfigWriter } from "../api/configWriter";
import type { EngineEvent, StageSnapshot } from "../types";
import { applyEngineEvent } from "../utils/engineEvents";
import { createMicroStore } from "../utils/microStore";
import { playbackClockFeed } from "../utils/playbackClockFeed";

export interface StageStoreState {
  /** Full authoritative snapshot (updates on every event, including 4Hz progress ticks). */
  snapshot: StageSnapshot | null;
  /**
   * Clock-free snapshot reference: DOES NOT change identity when a `progress_tick` or
   * `stage_progress_tick` ONLY advances `position_secs` / `position_at_ms` without changing
   * status, duration, track, or active lyric lines.
   *
   * Chrome, sidebar, Rules, Playlists, Search, Room, and Transport subscribe to this slice so
   * they perform ZERO React re-renders during steady-state 4Hz playback ticks!
   */
  stableSnapshot: StageSnapshot | null;
  /** Latest danmaku count (isolated so incoming chat does not force unrelated tabs to re-render). */
  danmakuCount: number;
}

const store = createMicroStore<StageStoreState>({
  snapshot: null,
  stableSnapshot: null,
  danmakuCount: 0,
});

function isPureClockProgressTick(
  prev: StageSnapshot | null,
  next: StageSnapshot | null,
  ev: EngineEvent,
): boolean {
  if (!prev || !next) return false;
  if (ev.event === "progress_tick") {
    if (prev.status !== next.status) return false;
    const pNp = prev.now_playing;
    const nNp = next.now_playing;
    if (!pNp || !nNp) return false;
    return (
      pNp.item.id === nNp.item.id &&
      pNp.duration_secs === nNp.duration_secs &&
      pNp.lyric_now === nNp.lyric_now &&
      pNp.lyric_trans === nNp.lyric_trans &&
      pNp.lyric_roma === nNp.lyric_roma
    );
  }
  if (ev.event === "stage_progress_tick") {
    const pOut = prev.stage_output;
    const nOut = next.stage_output;
    const pWs = prev.wesing_output;
    const nWs = next.wesing_output;
    const sameView = (a: StageSnapshot["stage_output"], b: StageSnapshot["stage_output"]) => {
      if (a === b) return true;
      if (!a || !b) return false;
      return (
        a.source_id === b.source_id &&
        a.track_key === b.track_key &&
        a.status === b.status &&
        a.duration_secs === b.duration_secs &&
        a.playback_rate === b.playback_rate &&
        a.lyric_now === b.lyric_now &&
        a.lyric_trans === b.lyric_trans &&
        a.lyric_roma === b.lyric_roma
      );
    };
    return sameView(pOut, nOut) && sameView(pWs, nWs);
  }
  return false;
}

export function hydrateStageSnapshot(snap: StageSnapshot): void {
  desktopConfigWriter.syncAuthoritative(snap.config);
  playbackClockFeed.syncFromSnapshot(snap);
  store.setState({
    snapshot: snap,
    stableSnapshot: snap,
    danmakuCount: snap.recent_danmaku.length,
  });
}

export function applyStageEngineEvent(ev: EngineEvent): StageSnapshot | null {
  const prevState = store.getState();
  const nextSnap = applyEngineEvent(prevState.snapshot, ev);
  if (nextSnap === prevState.snapshot) {
    return nextSnap;
  }

  if (nextSnap) {
    if (
      ev.event === "snapshot" ||
      ev.event === "config_updated" ||
      ev.event === "video_playback_rate_changed"
    ) {
      desktopConfigWriter.syncAuthoritative(nextSnap.config);
    }
    playbackClockFeed.syncFromSnapshot(nextSnap);
  }

  const pureClock = isPureClockProgressTick(prevState.snapshot, nextSnap, ev);
  const pureDanmaku = ev.event === "danmaku_received";

  store.setState({
    snapshot: nextSnap,
    // Keep `stableSnapshot` referentially unchanged on pure clock ticks AND pure danmaku bursts
    // so top-level chrome / settings / playlists / search tabs never re-render needlessly!
    stableSnapshot: pureClock || pureDanmaku ? prevState.stableSnapshot : nextSnap,
    danmakuCount: nextSnap ? nextSnap.recent_danmaku.length : 0,
  });

  return nextSnap;
}

export const stageStore = store;
export const getStageSnapshot = (): StageSnapshot | null => store.getState().snapshot;
export const useStageStore = store.useStore;
export const useShallowStageStore = store.useShallowStore;
export const useStageSnapshot = (): StageSnapshot | null => store.useStore((s) => s.snapshot);
export const useStageStableSnapshot = (): StageSnapshot | null =>
  store.useStore((s) => s.stableSnapshot);
export const useStageDanmakuCount = (): number => store.useStore((s) => s.danmakuCount);
