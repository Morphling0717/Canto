/**
 * Lag-resilient Phase-Locked Loop (PLL) lyric & effect playback clock.
 *
 * Shared by:
 * - `LyricStage.tsx` (OBS standalone lyrics)
 * - `TeleprompterStage.tsx` (Desktop floating kinetic teleprompter)
 * - `EffectStageApp.tsx` (OBS 21-preset / mod kinetic effect subtitles)
 *
 * Fixes two systemic lag/CPU-spike desync bugs:
 * 1. Permanent forward-overshoot lock when negative drift falls inside `-0.90s..-0.06s`
 *    (previously `Math.max(lastEmittedSec, localEst + drift * 0.35)` zeroed out catch-down forever).
 * 2. Runaway blind dead-reckoning during OS/GPU freezes (previously extrapolated up to 15s
 *    without a fresh authoritative backend tick, throwing lyrics seconds ahead of stalled audio).
 */

export interface SyncClockState {
  trackKey: string | null;
  posSec: number;
  durSec: number;
  anchoredAtPerf: number;
  lastServerTickPerf: number;
  lastFramePerf: number;
  playing: boolean;
  rate: number;
  /** Gentle PLL speed multiplier (`0.82..1.06`) absorbing minor ahead/behind drift smoothly */
  pllRatio: number;
  lastEmittedSec: number;
  /** Consecutive authoritative ticks confirming local clock is ahead of real audio (>140ms) */
  negDriftStreak: number;
  /** Sensitivity window opened right after a main-thread lag hitch (>300ms frame gap) */
  postHitchUntilPerf: number;
}

export interface SyncClockTickInput {
  trackKey: string | null;
  positionSecs: number;
  positionAtMs?: number;
  durationSecs: number;
  playing: boolean;
  rate: number;
}

const MAX_BLIND_EXTRAPOLATION_SECS = 2.2;
const HITCH_FRAME_GAP_MS = 300;
const HITCH_MAX_STEP_SECS = 0.12;
const POST_HITCH_WINDOW_MS = 2200;

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

export function createSyncClockState(
  trackKey: string | null = null,
  initialPos = 0,
  durationSecs = 0,
  playing = false,
  rate = 1,
  nowPerf = typeof performance !== "undefined" ? performance.now() : 0,
): SyncClockState {
  const safePos = Number.isFinite(initialPos) && initialPos > 0 ? initialPos : 0;
  const safeDur = Number.isFinite(durationSecs) && durationSecs > 0 ? durationSecs : 0;
  const safeRate = clamp(Number(rate) || 1, 0.25, 4.0);
  return {
    trackKey,
    posSec: safePos,
    durSec: safeDur,
    anchoredAtPerf: nowPerf,
    lastServerTickPerf: nowPerf,
    lastFramePerf: nowPerf,
    playing,
    rate: safeRate,
    pllRatio: 1.0,
    lastEmittedSec: safePos,
    negDriftStreak: 0,
    postHitchUntilPerf: 0,
  };
}

/**
 * Ingest an authoritative backend / video / external-player timestamp tick into the PLL clock.
 * Mutates `state` in place and returns the newly anchored playback position in seconds.
 */
export function ingestClockTick(
  state: SyncClockState,
  tick: SyncClockTickInput,
  nowPerf: number,
  nowWall: number,
): number {
  const safeRate = clamp(Number(tick.rate) || 1, 0.25, 4.0);
  const safeDur = Number.isFinite(tick.durationSecs) && tick.durationSecs > 0 ? tick.durationSecs : 0;
  const basePos = Number.isFinite(tick.positionSecs) && tick.positionSecs > 0 ? tick.positionSecs : 0;

  // Compensate for transport/poll age (clamped 0..500ms) when actively playing
  const ageSecs =
    tick.playing && tick.positionAtMs && Number.isFinite(tick.positionAtMs) && tick.positionAtMs > 0
      ? clamp((nowWall - tick.positionAtMs) / 1000, 0, 0.5)
      : 0;
  const rawIncoming = basePos + (tick.playing ? ageSecs * safeRate : 0);
  const incoming = safeDur > 0 ? Math.min(safeDur, rawIncoming) : rawIncoming;

  const trackChanged = state.trackKey !== tick.trackKey;
  const playStateChanged = state.playing !== tick.playing;

  if (trackChanged || !tick.playing || playStateChanged) {
    const target = tick.playing ? incoming : basePos;
    state.trackKey = tick.trackKey;
    state.posSec = target;
    state.durSec = safeDur;
    state.anchoredAtPerf = nowPerf;
    state.lastServerTickPerf = nowPerf;
    state.lastFramePerf = nowPerf;
    state.playing = tick.playing;
    state.rate = safeRate;
    state.pllRatio = 1.0;
    state.lastEmittedSec = target;
    state.negDriftStreak = 0;
    if (trackChanged) {
      state.postHitchUntilPerf = 0;
    }
    return target;
  }

  // Continuous playback tick: compare incoming authoritative time against current local estimate
  const elapsedSinceAnchor = clamp((nowPerf - state.anchoredAtPerf) / 1000, 0, MAX_BLIND_EXTRAPOLATION_SECS);
  const rawEst = state.posSec + elapsedSinceAnchor * state.rate * state.pllRatio;
  const boundedEst = safeDur > 0 ? Math.min(safeDur, Math.max(0, rawEst)) : Math.max(0, rawEst);
  const currentPos = Math.max(state.lastEmittedSec, boundedEst);

  // Positive drift => real audio is AHEAD of local clock; negative drift => local clock is AHEAD of audio
  const drift = incoming - currentPos;
  const inPostHitch = nowPerf < state.postHitchUntilPerf;

  if (drift < -0.14) {
    state.negDriftStreak = Math.min(10, state.negDriftStreak + 1);
  } else if (drift > -0.06) {
    state.negDriftStreak = 0;
  }

  const mustHardSnap =
    drift > 0.30 ||
    drift < -0.45 ||
    (inPostHitch && drift < -0.18) ||
    (state.negDriftStreak >= 3 && drift < -0.16);

  state.durSec = safeDur;
  state.rate = safeRate;
  state.lastServerTickPerf = nowPerf;
  state.anchoredAtPerf = nowPerf;

  if (mustHardSnap) {
    // Hard resync: update BOTH `posSec` and `lastEmittedSec` so negative drift can NEVER lock!
    state.posSec = incoming;
    state.lastEmittedSec = incoming;
    state.pllRatio = 1.0;
    state.negDriftStreak = 0;
    return incoming;
  }

  if (drift > 0.05) {
    // Slightly behind real audio -> gently pull forward + slight PLL boost
    const pulled = Math.max(state.lastEmittedSec, currentPos + drift * 0.45);
    const clamped = safeDur > 0 ? Math.min(safeDur, pulled) : pulled;
    state.posSec = clamped;
    state.lastEmittedSec = clamped;
    state.pllRatio = clamp(1.0 + drift * 0.25, 1.01, 1.06);
    return clamped;
  }

  if (drift < -0.10) {
    // Slightly ahead of real audio -> keep visual continuity (no backwards jump) while slowing PLL
    // down to 82%..95% so real audio catches right back up smoothly (and streak>=3 hard-snaps if needed).
    state.posSec = currentPos;
    state.pllRatio = clamp(1.0 + drift * 0.48, 0.82, 0.95);
    return currentPos;
  }

  // In-sync sweet spot (-100ms..+50ms): refresh anchor at exact 1.0x speed
  state.posSec = currentPos;
  state.pllRatio = 1.0;
  return currentPos;
}

/**
 * Advance the local 60fps clock by one animation frame with automatic OS/main-thread hitch protection
 * and stale-tick runaway capping.
 */
export function advanceClockFrame(state: SyncClockState, nowPerf: number): number {
  if (!state.playing) {
    state.lastFramePerf = nowPerf;
    return state.posSec;
  }

  const frameGapMs = nowPerf - state.lastFramePerf;
  state.lastFramePerf = nowPerf;

  // Main-thread / GPU / OS lag spike detected (>300ms between consecutive frames):
  // Cap this frame's forward dead-reckoning to 120ms and open the post-hitch sensitivity window so
  // the very next authoritative tick snaps cleanly whether audio stalled OR kept playing!
  if (frameGapMs > HITCH_FRAME_GAP_MS) {
    state.postHitchUntilPerf = Math.max(state.postHitchUntilPerf, nowPerf + POST_HITCH_WINDOW_MS);
    const boundedStep = HITCH_MAX_STEP_SECS * state.rate;
    const nextPos = state.lastEmittedSec + boundedStep;
    const clamped = state.durSec > 0 ? Math.min(state.durSec, nextPos) : nextPos;
    state.posSec = clamped;
    state.anchoredAtPerf = nowPerf;
    state.lastEmittedSec = clamped;
    return clamped;
  }

  // If no backend/video tick has arrived for >2.2s (playback/decoder stalled), hold position
  // rather than flying up to 15s ahead of frozen audio!
  const sinceTickSecs = Math.max(0, (nowPerf - state.lastServerTickPerf) / 1000);
  if (sinceTickSecs > MAX_BLIND_EXTRAPOLATION_SECS) {
    return state.lastEmittedSec;
  }

  const elapsed = clamp((nowPerf - state.anchoredAtPerf) / 1000, 0, MAX_BLIND_EXTRAPOLATION_SECS);
  const raw = state.posSec + elapsed * state.rate * state.pllRatio;
  const clamped = state.durSec > 0 ? Math.min(state.durSec, Math.max(0, raw)) : Math.max(0, raw);
  const mono = Math.max(state.lastEmittedSec, clamped);
  state.lastEmittedSec = mono;
  return mono;
}
