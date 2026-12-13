import { useEffect, useRef } from "react";
import type { PlayerStatus } from "../types";

export interface VideoSyncGuardOptions {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  enabled: boolean;
  /** True when this `<video>` is the active audio-outputting Master clock; false when muted Slave */
  isMaster: boolean;
  status: PlayerStatus;
  /** Unique key per track/stream (`${trackId}-${proxyUrl}-${retry}`) */
  trackKey: string;
  basePlaybackRate: number;
  masterPositionSecs: number;
  masterPositionAtMs?: number;
  isFadingOut: () => boolean;
  /** Called right after Master performs a self-healing pipeline resync so backend & lyrics snap immediately */
  onMasterResynced?: (currentTime: number, duration: number) => void;
}

interface RvfcMetadata {
  mediaTime: number;
  presentedFrames?: number;
}

type VideoWithRvfc = HTMLVideoElement & {
  requestVideoFrameCallback?: (cb: (now: number, meta: RvfcMetadata) => void) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Dual-mode lag-resilient A/V synchronization guard for Bilibili BV `<video>` elements:
 *
 * 1. **Slave mode (`isMaster === false`)**:
 *    Continuously locks the muted secondary `<video>` (OBS CEF or Desktop WebView2) to the
 *    authoritative Master clock via gentle ±8% playbackRate gliding (0.16s..1.2s) or clean seek (>1.2s),
 *    eliminating permanent cross-process drift after any PC lag spike.
 *
 * 2. **Master mode (`isMaster === true`)**:
 *    Never alters playbackRate (pure audio pitch). Monitors three real internal decoder desync signals:
 *    - `requestVideoFrameCallback` (`|el.currentTime - metadata.mediaTime| > 0.22s` sustained >= 450ms)
 *    - Main-thread / OS freeze heartbeat (`> 700ms` gap) + `droppedVideoFrames` burst
 *    - `<video>` `waiting` / `stalled` stall recovery (`> 500ms`)
 *    When confirmed, performs a single guarded zero-reload pipeline micro-seek (`currentTime + 0.02`)
 *    that forces Chromium's hardware decoder to flush stalled frames back onto the audio master clock.
 */
export function useVideoSyncGuard(opts: VideoSyncGuardOptions): void {
  const optsRef = useRef(opts);
  optsRef.current = opts;

  useEffect(() => {
    if (!opts.enabled || opts.status !== "playing") {
      return;
    }

    let cancelled = false;
    let rvfcHandle: number | null = null;
    let postLagTimer: number | null = null;

    // Shared guards
    let lastSlaveSeekPerf = 0;
    let lastMasterResyncPerf = 0;
    let masterResyncCount = 0;
    const MAX_MASTER_RESYNCS_PER_TRACK = 8;

    // Master lag / skew detectors
    let lastBeatPerf = performance.now();
    let lastDroppedFrames = 0;
    let skewStartPerf = 0;
    let latestAvSkewSec = 0;
    let stallStartedPerf = 0;

    const readDroppedFrames = (el: HTMLVideoElement): number => {
      try {
        const q = el.getVideoPlaybackQuality?.();
        return q && Number.isFinite(q.droppedVideoFrames) ? q.droppedVideoFrames : 0;
      } catch {
        return 0;
      }
    };

    const elInit = optsRef.current.videoRef.current;
    if (elInit) {
      lastDroppedFrames = readDroppedFrames(elInit);
    }

    const triggerMasterPipelineResync = (reason: string) => {
      const cur = optsRef.current;
      const el = cur.videoRef.current;
      if (!el || !cur.isMaster || cur.status !== "playing" || cur.isFadingOut()) return;
      if (el.paused || el.seeking || el.readyState < 3) return;
      if (el.currentTime < 1.0) return;
      if (Number.isFinite(el.duration) && el.duration > 0 && el.duration - el.currentTime <= 2.0) {
        return;
      }
      const now = performance.now();
      if (now - lastMasterResyncPerf < 5000 || masterResyncCount >= MAX_MASTER_RESYNCS_PER_TRACK) {
        return;
      }
      lastMasterResyncPerf = now;
      masterResyncCount += 1;
      skewStartPerf = 0;
      try {
        const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
        const nudged = dur > 0 ? Math.min(dur - 0.2, el.currentTime + 0.02) : el.currentTime + 0.02;
        el.currentTime = nudged;
        cur.onMasterResynced?.(nudged, dur);
        if (typeof console !== "undefined" && console.debug) {
          console.debug(`[Canto VideoSyncGuard] master A/V pipeline resync (${reason}) @ ${nudged.toFixed(2)}s`);
        }
      } catch {
        // ignore transient media errors
      }
    };

    // 1. Master-only rVFC direct Video-Frame vs Audio-Clock skew detector
    const videoEl = optsRef.current.videoRef.current as VideoWithRvfc | null;
    if (opts.isMaster && videoEl && typeof videoEl.requestVideoFrameCallback === "function") {
      const onVideoFrame = (_now: number, meta: RvfcMetadata) => {
        if (cancelled) return;
        const cur = optsRef.current;
        const el = cur.videoRef.current as VideoWithRvfc | null;
        if (!el) return;

        if (
          cur.isMaster &&
          cur.status === "playing" &&
          !cur.isFadingOut() &&
          !el.paused &&
          !el.seeking &&
          el.readyState >= 3 &&
          el.currentTime > 1.0 &&
          Number.isFinite(meta?.mediaTime)
        ) {
          const skew = Math.abs(el.currentTime - meta.mediaTime);
          latestAvSkewSec = skew;
          const nowPerf = performance.now();
          if (skew > 0.22) {
            if (skewStartPerf === 0) {
              skewStartPerf = nowPerf;
            } else if (nowPerf - skewStartPerf >= 450) {
              triggerMasterPipelineResync(`rvfc_skew_${skew.toFixed(2)}s`);
            }
          } else {
            skewStartPerf = 0;
          }
        } else {
          skewStartPerf = 0;
        }

        if (!cancelled && typeof el.requestVideoFrameCallback === "function") {
          rvfcHandle = el.requestVideoFrameCallback(onVideoFrame);
        }
      };
      rvfcHandle = videoEl.requestVideoFrameCallback(onVideoFrame);
    }

    // 2. Master-only waiting / stalled recovery listeners
    const onWaitingOrStalled = () => {
      if (stallStartedPerf === 0) {
        stallStartedPerf = performance.now();
      }
    };
    const onPlayingResumed = () => {
      if (stallStartedPerf > 0) {
        const stallMs = performance.now() - stallStartedPerf;
        stallStartedPerf = 0;
        const cur = optsRef.current;
        const el = cur.videoRef.current;
        if (cur.isMaster && el && stallMs >= 500) {
          if (postLagTimer) window.clearTimeout(postLagTimer);
          postLagTimer = window.setTimeout(() => {
            postLagTimer = null;
            if (cancelled) return;
            const liveEl = optsRef.current.videoRef.current;
            if (!liveEl) return;
            const droppedNow = readDroppedFrames(liveEl);
            const droppedDelta = Math.max(0, droppedNow - lastDroppedFrames);
            lastDroppedFrames = droppedNow;
            if (latestAvSkewSec > 0.16 || stallMs >= 1400 || droppedDelta >= 6) {
              triggerMasterPipelineResync(`stall_recover_${Math.round(stallMs)}ms`);
            }
          }, 350);
        }
      }
    };
    if (videoEl && opts.isMaster) {
      videoEl.addEventListener("waiting", onWaitingOrStalled);
      videoEl.addEventListener("stalled", onWaitingOrStalled);
      videoEl.addEventListener("playing", onPlayingResumed);
    }

    // 3. Periodic 250ms loop:
    //    - Master: detects OS/CPU event-loop freezes (>700ms) + dropped-frame bursts
    //    - Slave (every 2nd tick = 500ms): smoothly phase-locks muted <video> to Master clock
    let tickCount = 0;
    const timer = window.setInterval(() => {
      if (cancelled) return;
      tickCount += 1;
      const cur = optsRef.current;
      const el = cur.videoRef.current;
      if (!el || !cur.enabled || cur.status !== "playing" || cur.isFadingOut()) {
        lastBeatPerf = performance.now();
        return;
      }

      const now = performance.now();
      const beatGapMs = now - lastBeatPerf;
      lastBeatPerf = now;

      if (cur.isMaster) {
        const droppedNow = readDroppedFrames(el);
        const droppedDelta = Math.max(0, droppedNow - lastDroppedFrames);
        if (tickCount % 4 === 0 || droppedDelta >= 8 || beatGapMs > 650) {
          lastDroppedFrames = droppedNow;
        }
        // Detect severe OS/CPU freeze or hitch+frame-drop burst
        if (beatGapMs > 700 || (beatGapMs > 420 && droppedDelta >= 10)) {
          if (postLagTimer) window.clearTimeout(postLagTimer);
          const capturedGap = beatGapMs;
          const capturedDrops = droppedDelta;
          postLagTimer = window.setTimeout(() => {
            postLagTimer = null;
            if (cancelled) return;
            if (
              latestAvSkewSec > 0.16 ||
              capturedGap > 1100 ||
              capturedDrops >= 8
            ) {
              triggerMasterPipelineResync(
                `pc_lag_${Math.round(capturedGap)}ms_drop_${capturedDrops}`,
              );
            }
          }, 360);
        }
        return;
      }

      // Slave continuous phase-lock every 500ms
      if (tickCount % 2 !== 0) return;
      if (el.readyState < 2 || el.paused || el.seeking) return;

      const baseRate = clamp(Number(cur.basePlaybackRate) || 1, 0.5, 2.0);
      const ageSecs =
        cur.masterPositionAtMs && Number.isFinite(cur.masterPositionAtMs) && cur.masterPositionAtMs > 0
          ? clamp((Date.now() - cur.masterPositionAtMs) / 1000, 0, 0.5)
          : 0;
      const rawTarget = Math.max(0, (cur.masterPositionSecs || 0) + ageSecs * baseRate);
      const target =
        Number.isFinite(el.duration) && el.duration > 0
          ? Math.min(el.duration - 0.15, rawTarget)
          : rawTarget;

      // Wait until Master has actually started moving so we don't seek backwards to 0 on cold boot
      if (target < 0.25) return;

      const drift = target - el.currentTime;
      const absDrift = Math.abs(drift);

      if (absDrift < 0.16) {
        if (Math.abs(el.playbackRate - baseRate) > 0.005) {
          el.playbackRate = baseRate;
        }
      } else if (absDrift <= 1.2) {
        const bend = clamp(drift * 0.12, -0.08, 0.08);
        const nextRate = Math.round(baseRate * (1 + bend) * 100) / 100;
        if (Math.abs(el.playbackRate - nextRate) > 0.005) {
          el.playbackRate = nextRate;
        }
      } else if (now - lastSlaveSeekPerf > 1500) {
        lastSlaveSeekPerf = now;
        el.playbackRate = baseRate;
        try {
          el.currentTime = target;
        } catch {
          // ignore transient seek error while buffering
        }
      }
    }, 250);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      if (postLagTimer) window.clearTimeout(postLagTimer);
      if (videoEl) {
        if (rvfcHandle !== null && typeof videoEl.cancelVideoFrameCallback === "function") {
          try {
            videoEl.cancelVideoFrameCallback(rvfcHandle);
          } catch {
            // ignore
          }
        }
        videoEl.removeEventListener("waiting", onWaitingOrStalled);
        videoEl.removeEventListener("stalled", onWaitingOrStalled);
        videoEl.removeEventListener("playing", onPlayingResumed);
      }
    };
  }, [opts.enabled, opts.isMaster, opts.status, opts.trackKey]);
}
