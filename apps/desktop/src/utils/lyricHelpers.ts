import { useEffect, useRef, useState } from "react";
import {
  advanceClockFrame,
  createSyncClockState,
  ingestClockTick,
  type SyncClockState,
} from "./lyricSyncClock";
import type { LyricLine, Lyrics } from "../types";

export function lineDisplayStart(line: LyricLine): number {
  const w0 = line.words?.[0];
  if (w0 && Number.isFinite(w0.start) && w0.start >= 0) {
    return Math.min(w0.start, line.time);
  }
  return line.time;
}

export function findActiveIndex(lines: LyricLine[], t: number): number {
  if (!lines.length || !Number.isFinite(t)) return -1;
  let lo = 0;
  let hi = lines.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (lineDisplayStart(lines[mid]) <= t) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  if (lo === 0) {
    return lineDisplayStart(lines[0]) <= t + 0.15 ? 0 : -1;
  }
  return lo - 1;
}

export function findAlignedAuxLine(
  aux: Lyrics | undefined,
  primaryLines: LyricLine[],
  activeIdx: number,
): LyricLine | null {
  if (!aux || !aux.lines.length || activeIdx < 0 || activeIdx >= primaryLines.length) {
    return null;
  }
  const nowTime = primaryLines[activeIdx].time;
  const maxTol = 0.5;
  const prevTol =
    activeIdx > 0
      ? Math.min(Math.max(0, nowTime - primaryLines[activeIdx - 1].time) * 0.45, maxTol)
      : maxTol;
  const nextTol =
    activeIdx + 1 < primaryLines.length
      ? Math.min(Math.max(0, primaryLines[activeIdx + 1].time - nowTime) * 0.45, maxTol)
      : maxTol;

  const minT = nowTime - prevTol;
  const maxT = nowTime + nextTol;

  let lo = 0;
  let hi = aux.lines.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (aux.lines[mid].time < minT) lo = mid + 1;
    else hi = mid;
  }

  let best: LyricLine | null = null;
  let bestDist = Infinity;
  for (let i = lo; i < aux.lines.length; i++) {
    const cand = aux.lines[i];
    if (cand.time > maxT) break;
    if (!cand.text.trim()) continue;
    const dist = Math.abs(cand.time - nowTime);
    if (dist < bestDist) {
      bestDist = dist;
      best = cand;
    }
  }
  return best;
}

/**
 * 60fps interpolated playback clock hook:
 * Smoothly extrapolates between 4Hz ProgressTicks via requestAnimationFrame while playing,
 * freezes immediately when paused, snaps cleanly on track changes / seeks, and supports
 * looping demo preview in OverlayStudio.
 *
 * Extracted out of `LyricStage.tsx` so lightweight pages like `desktop-lyrics.html` never pull
 * the 70 KB OBS karaoke stage renderer into their static bundle.
 */
export function useInterpolatedPosition(
  trackId: string | null,
  anchorPos: number,
  duration: number,
  isPlaying: boolean,
  playbackRate: number,
  lyricOffsetMs: number,
  demoClockLoop: boolean,
  demoSpan: { start: number; end: number } | null,
  anchorAtMs?: number,
): number {
  const clockRef = useRef<SyncClockState>(
    createSyncClockState(trackId, anchorPos, duration, isPlaying, playbackRate),
  );
  const [livePos, setLivePos] = useState(anchorPos);

  useEffect(() => {
    const nextPos = ingestClockTick(
      clockRef.current,
      {
        trackKey: trackId,
        positionSecs: anchorPos,
        positionAtMs: anchorAtMs,
        durationSecs: duration,
        playing: isPlaying,
        rate: playbackRate,
      },
      performance.now(),
      Date.now(),
    );
    setLivePos(nextPos);
  }, [trackId, anchorPos, anchorAtMs, duration, isPlaying, playbackRate]);

  useEffect(() => {
    if (demoClockLoop && demoSpan && demoSpan.end > demoSpan.start) {
      let rafId = 0;
      const spanDur = demoSpan.end - demoSpan.start + 0.9;
      const startPerf = performance.now();
      const tick = (now: number) => {
        const elapsed = ((now - startPerf) / 1000) % spanDur;
        setLivePos(demoSpan.start + Math.min(elapsed, demoSpan.end - demoSpan.start + 0.3));
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(rafId);
    }

    if (!isPlaying || !trackId) {
      return;
    }

    let rafId = 0;
    let lastRafPerf = performance.now();
    clockRef.current.lastFramePerf = lastRafPerf;

    const advance = (now: number) => {
      const next = advanceClockFrame(clockRef.current, now);
      setLivePos((prev) => (Math.abs(next - prev) < 1e-4 ? prev : next));
    };

    const tick = (now: number) => {
      lastRafPerf = now;
      advance(now);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);

    const fallbackTimer = window.setInterval(() => {
      const now = performance.now();
      if (now - lastRafPerf > 90) {
        advance(now);
      }
    }, 50);

    return () => {
      cancelAnimationFrame(rafId);
      window.clearInterval(fallbackTimer);
    };
  }, [isPlaying, trackId, duration, playbackRate, demoClockLoop, demoSpan?.start, demoSpan?.end]);

  return Math.max(0, livePos + lyricOffsetMs / 1000);
}
