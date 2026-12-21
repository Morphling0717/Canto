import type { StageSnapshot } from "../types";

export interface PlaybackClockSample {
  trackId: string | null;
  elapsed: number;
  duration: number;
  progressFrac: number;
  isPlaying: boolean;
  isDragging: boolean;
  canSeek: boolean;
}

interface PendingSeekLatch {
  trackId: string;
  targetSecs: number;
  committedPerfMs: number;
  wasPlaying: boolean;
  rate: number;
  baselineKey: string;
  isVideo: boolean;
}

type ClockListener = (sample: PlaybackClockSample) => void;

/**
 * Engine-authoritative high-frequency playback clock feed for desktop transport scrubbers.
 *
 * - Syncs authoritative anchors from `StageSnapshot` / `progress_tick` / `stage_progress_tick` / `video_seek`.
 * - Runs a single shared rAF loop ONLY while subscribers exist, playback/seek is active, and tab is visible.
 * - Drives progress fill (`scaleX`), thumb (`translateX`), and `mm:ss` text directly via DOM refs so
 *   `FloatingTransportCapsule` performs ZERO React `setState` re-renders during smooth playback!
 * - Preserves full drag + optimistic seek latch convergence with zero snap-back.
 */
class DesktopPlaybackClockFeed {
  private listeners = new Set<ClockListener>();
  private rafId: number | null = null;
  private lastEmitPerfMs = 0;

  private trackId: string | null = null;
  private isPlaying = false;
  private isVideo = false;
  private isExternal = false;
  private hasNowPlaying = false;
  private duration = 0;
  private rawElapsed = 0;
  private rawTickKey = "";
  private rate = 1;
  private anchorPos = 0;
  private anchorPerfMs = 0;

  private dragSecs: number | null = null;
  private pendingSeek: PendingSeekLatch | null = null;
  private pendingSeekTimer: number | null = null;
  private visibilityBound = false;

  private bindVisibility(): void {
    if (this.visibilityBound || typeof document === "undefined") return;
    this.visibilityBound = true;
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        this.stopLoop();
      } else {
        this.emitNow();
        this.ensureLoop();
      }
    });
  }

  private clearPendingSeekInternal(): void {
    if (this.pendingSeekTimer !== null) {
      window.clearTimeout(this.pendingSeekTimer);
      this.pendingSeekTimer = null;
    }
    this.pendingSeek = null;
  }

  public syncFromSnapshot(snapshot: StageSnapshot | null): void {
    const nowPerf = typeof performance !== "undefined" ? performance.now() : Date.now();
    if (!snapshot) {
      this.trackId = null;
      this.isPlaying = false;
      this.isVideo = false;
      this.isExternal = false;
      this.hasNowPlaying = false;
      this.duration = 0;
      this.rawElapsed = 0;
      this.rawTickKey = "";
      this.rate = 1;
      this.anchorPos = 0;
      this.anchorPerfMs = nowPerf;
      this.dragSecs = null;
      this.clearPendingSeekInternal();
      this.stopLoop();
      this.emitNow();
      return;
    }

    const np = snapshot.now_playing;
    const activeSrc = snapshot.capture?.active_source ?? "internal";
    const isExternal = activeSrc !== "internal" && Boolean(snapshot.stage_output?.title);
    const extOut = isExternal ? snapshot.stage_output : null;
    const isVideo = !isExternal && np?.effective_mode === "video_stage";
    const trackId = extOut
      ? `ext:${extOut.source_id}:${extOut.track_key}`
      : np?.item.id ?? null;
    const isPlaying = extOut ? extOut.status === "playing" : snapshot.status === "playing";
    const duration = extOut
      ? Math.max(0, extOut.duration_secs || 0)
      : Math.max(0, np?.duration_secs || np?.item.media.duration_secs || 0);
    const rawElapsed = extOut ? extOut.position_secs || 0 : np?.position_secs || 0;
    const rawPosAtMs = extOut ? extOut.position_at_ms || 0 : np?.position_at_ms || 0;
    const rate = extOut
      ? extOut.playback_rate ?? 1
      : isVideo
      ? snapshot.config.video_playback_rate ?? 1
      : 1;
    const rawTickKey = `${trackId ?? ""}|${rawElapsed.toFixed(3)}|${rawPosAtMs}`;

    const trackChanged = trackId !== this.trackId;
    const tickChanged =
      trackChanged ||
      rawTickKey !== this.rawTickKey ||
      isPlaying !== this.isPlaying ||
      rate !== this.rate;

    // Update pending seek latch state when track switches or pause/resume happens
    if (this.pendingSeek) {
      if (!np || isExternal || trackId !== this.pendingSeek.trackId) {
        this.clearPendingSeekInternal();
      } else if (this.pendingSeek.wasPlaying !== isPlaying) {
        const currentTarget = this.pendingSeek.wasPlaying
          ? Math.min(
              duration,
              this.pendingSeek.targetSecs +
                (Math.max(0, nowPerf - this.pendingSeek.committedPerfMs) / 1000) *
                  this.pendingSeek.rate,
            )
          : this.pendingSeek.targetSecs;
        this.pendingSeek = {
          ...this.pendingSeek,
          targetSecs: currentTarget,
          committedPerfMs: nowPerf,
          wasPlaying: isPlaying,
          rate,
        };
      }
    }

    this.trackId = trackId;
    this.isPlaying = isPlaying;
    this.isVideo = isVideo;
    this.isExternal = isExternal;
    this.hasNowPlaying = Boolean(np);
    this.duration = duration;
    this.rawElapsed = rawElapsed;
    this.rawTickKey = rawTickKey;
    this.rate = rate;

    if (!this.canSeekNow() && this.dragSecs !== null) {
      this.dragSecs = null;
    }

    // Re-anchor interpolation whenever fresh authoritative tick or play-state arrives
    if (tickChanged) {
      this.anchorPos = rawElapsed;
      this.anchorPerfMs = nowPerf;
    }

    // Release pending seek latch seamlessly ONLY once a genuine post-seek tick converges
    if (this.pendingSeek && rawTickKey !== this.pendingSeek.baselineKey) {
      const elapsedSec = Math.max(0, (nowPerf - this.pendingSeek.committedPerfMs) / 1000);
      const minHoldSec = this.pendingSeek.isVideo ? 0.28 : 0.14;
      if (elapsedSec >= minHoldSec) {
        const expectedPos = this.pendingSeek.wasPlaying
          ? Math.min(duration, this.pendingSeek.targetSecs + elapsedSec * this.pendingSeek.rate)
          : this.pendingSeek.targetSecs;
        const behindTol = this.pendingSeek.isVideo ? 0.35 : 0.14;
        const tol = this.pendingSeek.isVideo ? 1.0 : 0.65;
        if (
          rawElapsed + behindTol >= this.pendingSeek.targetSecs &&
          Math.abs(rawElapsed - expectedPos) <= tol
        ) {
          this.clearPendingSeekInternal();
        }
      }
    }

    this.emitNow();
    this.ensureLoop();
  }

  public canSeekNow(): boolean {
    return this.hasNowPlaying && !this.isExternal && this.duration > 0;
  }

  public beginDrag(secs: number): void {
    if (!this.canSeekNow()) return;
    this.clearPendingSeekInternal();
    this.dragSecs = Math.max(0, Math.min(this.duration, secs));
    this.stopLoop();
    this.emitNow();
  }

  public updateDrag(secs: number): void {
    if (!this.canSeekNow()) return;
    this.dragSecs = Math.max(0, Math.min(this.duration, secs));
    this.emitNow();
  }

  public cancelDrag(): void {
    this.dragSecs = null;
    this.emitNow();
    this.ensureLoop();
  }

  public commitSeek(targetSecs: number): number | null {
    if (!this.canSeekNow() || !this.trackId) return null;
    const clampedSecs = Math.max(0, Math.min(this.duration, targetSecs));
    const nowPerf = typeof performance !== "undefined" ? performance.now() : Date.now();
    this.clearPendingSeekInternal();
    this.anchorPos = clampedSecs;
    this.anchorPerfMs = nowPerf;
    this.dragSecs = null;
    this.pendingSeek = {
      trackId: this.trackId,
      targetSecs: clampedSecs,
      committedPerfMs: nowPerf,
      wasPlaying: this.isPlaying,
      rate: this.rate,
      baselineKey: this.rawTickKey,
      isVideo: this.isVideo,
    };
    const fallbackMs = this.isVideo ? 2400 : 1200;
    this.pendingSeekTimer = window.setTimeout(() => {
      this.pendingSeekTimer = null;
      this.pendingSeek = null;
      this.emitNow();
      this.ensureLoop();
    }, fallbackMs);
    this.emitNow();
    this.ensureLoop();
    return clampedSecs;
  }

  public getSample(nowPerf?: number): PlaybackClockSample {
    const now = nowPerf ?? (typeof performance !== "undefined" ? performance.now() : Date.now());
    const duration = this.duration;
    let elapsed: number;

    if (this.dragSecs !== null) {
      elapsed = Math.max(0, Math.min(duration, this.dragSecs));
    } else if (this.pendingSeek && this.trackId === this.pendingSeek.trackId) {
      const dtSec = this.pendingSeek.wasPlaying
        ? Math.max(0, (now - this.pendingSeek.committedPerfMs) / 1000) * this.pendingSeek.rate
        : 0;
      elapsed = Math.max(0, Math.min(duration, this.pendingSeek.targetSecs + dtSec));
    } else if (this.isPlaying && duration > 0 && this.trackId !== null) {
      // Cap local extrapolation between 4Hz backend ticks to 0.45s so a stalled buffer never runs away
      const dtSec = Math.min(0.45, Math.max(0, (now - this.anchorPerfMs) / 1000));
      elapsed = Math.max(0, Math.min(duration, this.anchorPos + dtSec * this.rate));
    } else {
      elapsed = Math.max(0, Math.min(duration > 0 ? duration : this.rawElapsed, this.rawElapsed));
    }

    const progressFrac = duration > 0 ? Math.min(1, Math.max(0, elapsed / duration)) : 0;
    return {
      trackId: this.trackId,
      elapsed,
      duration,
      progressFrac,
      isPlaying: this.isPlaying,
      isDragging: this.dragSecs !== null,
      canSeek: this.canSeekNow(),
    };
  }

  public subscribe(listener: ClockListener): () => void {
    this.bindVisibility();
    this.listeners.add(listener);
    listener(this.getSample());
    this.ensureLoop();
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) {
        this.stopLoop();
      }
    };
  }

  private emitNow(nowPerf?: number): void {
    if (this.listeners.size === 0) return;
    const sample = this.getSample(nowPerf);
    this.listeners.forEach((fn) => fn(sample));
  }

  private shouldRunLoop(): boolean {
    if (this.listeners.size === 0) return false;
    if (typeof document !== "undefined" && document.hidden) return false;
    if (this.dragSecs !== null) return false;
    return this.isPlaying && this.duration > 0;
  }

  private ensureLoop(): void {
    if (!this.shouldRunLoop()) {
      this.stopLoop();
      return;
    }
    if (this.rafId !== null) return;
    const step = (now: number) => {
      if (!this.shouldRunLoop()) {
        this.rafId = null;
        return;
      }
      // ~30fps direct-DOM paint (zero React re-renders, crisp linear motion on hairline rail)
      if (now - this.lastEmitPerfMs >= 33) {
        this.lastEmitPerfMs = now;
        this.emitNow(now);
      }
      this.rafId = window.requestAnimationFrame(step);
    };
    this.rafId = window.requestAnimationFrame(step);
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }
}

export const playbackClockFeed = new DesktopPlaybackClockFeed();
