import React, { useEffect, useRef, useState } from "react";
import {
  Ban,
  ExternalLink,
  EyeOff,
  Film,
  RefreshCw,
  SkipForward,
  Volume2,
  VolumeX,
} from "lucide-react";
import { fireflyApi } from "../../api/bridge";
import {
  extractBilibiliVideoUrl,
  formatTime,
  type NowPlaying,
  type StageSnapshot,
} from "../../types";
import { resolveMediaProxyUrl, VideoFadeController } from "../../utils/videoFade";
import { useVideoSyncGuard } from "../../utils/videoSyncGuard";

const VIDEO_SPEED_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const VIDEO_QUALITY_PRESETS = [
  { id: "360p", label: "360P" },
  { id: "480p", label: "480P" },
  { id: "720p", label: "720P" },
  { id: "1080p", label: "1080P" },
];

interface StageBackstageMonitorProps {
  snapshot: StageSnapshot;
  np: NowPlaying;
  videoSeekSignal?: { seq: number; trackId: string; secs: number } | null;
  previewVideoRef: React.RefObject<HTMLVideoElement | null>;
  onOpenVideoInBrowser?: () => void;
}

/**
 * Projection Viewfinder for backstage Bilibili BV moderation:
 * - Preserves 100% of VideoFadeController, OBS fallback progress/ended reporting, speed/quality sync,
 *   and emergency anti-troll actions inside a crisp Stagehouse optical monitor frame.
 */
export const StageBackstageMonitor: React.FC<StageBackstageMonitorProps> = ({
  snapshot,
  np,
  videoSeekSignal = null,
  previewVideoRef,
  onOpenVideoInBrowser,
}) => {
  const [switchingQuality, setSwitchingQuality] = useState(false);
  const rawVideoVol = snapshot.config.video_volume ?? snapshot.config.volume;
  const [localVideoVolPct, setLocalVideoVolPct] = useState(() =>
    Math.round(Math.max(0, Math.min(1, Number(rawVideoVol) || 0)) * 100),
  );
  const videoVolTimerRef = useRef<number | null>(null);
  const lastVideoVolSendRef = useRef(0);
  const fadeCtrlRef = useRef<VideoFadeController>(new VideoFadeController());
  const prevStatusRef = useRef(snapshot.status);
  const appliedInitialSeekRef = useRef<string | null>(null);
  const endedFallbackTimerRef = useRef<number | null>(null);
  const lastMasterProgressRef = useRef<number>(0);
  const lastFallbackProgressRef = useRef<number>(0);
  const lastExternalPosRef = useRef<number>(-1);
  const lastExternalAdvancePerfRef = useRef<number>(performance.now());
  const lastOwnFallbackPosRef = useRef<number>(-1);

  const resolvedProxyUrl = resolveMediaProxyUrl(np.proxy_url);
  const desktopOutputsVideoAudio = snapshot.config.video_audio_output === "desktop_preview";
  const videoPlaybackRate = Math.max(0.5, Math.min(2.0, snapshot.config.video_playback_rate ?? 1.0));
  const videoQualityPref = (snapshot.config.video_quality || "720p").toLowerCase();
  const pauseFadeMs =
    snapshot.config.pause_fade_enabled === false
      ? 0
      : Math.max(0, Math.min(1500, snapshot.config.pause_fade_ms ?? 450));

  useVideoSyncGuard({
    videoRef: previewVideoRef,
    enabled: Boolean(resolvedProxyUrl),
    isMaster: desktopOutputsVideoAudio,
    status: snapshot.status,
    trackKey: `${np.item.id}-${resolvedProxyUrl ?? ""}`,
    basePlaybackRate: videoPlaybackRate,
    masterPositionSecs: np.position_secs ?? 0,
    masterPositionAtMs: np.position_at_ms,
    isFadingOut: () => fadeCtrlRef.current.isFadingOut(),
    onMasterResynced: (pos, dur) => {
      lastMasterProgressRef.current = performance.now();
      fireflyApi
        .reportVideoProgress(np.item.id, pos, dur > 0 ? dur : np.duration_secs)
        .catch(() => {});
    },
  });

  useEffect(() => {
    setLocalVideoVolPct(
      snapshot.config.muted
        ? 0
        : Math.round(Math.max(0, Math.min(1, Number(rawVideoVol) || 0)) * 100),
    );
  }, [rawVideoVol, snapshot.config.muted]);

  useEffect(() => {
    return () => {
      if (endedFallbackTimerRef.current) window.clearTimeout(endedFallbackTimerRef.current);
      if (videoVolTimerRef.current) window.clearTimeout(videoVolTimerRef.current);
      fadeCtrlRef.current.cancel();
    };
  }, []);

  useEffect(() => {
    appliedInitialSeekRef.current = null;
    fadeCtrlRef.current.cancel();
    if (endedFallbackTimerRef.current) {
      window.clearTimeout(endedFallbackTimerRef.current);
      endedFallbackTimerRef.current = null;
    }
    lastExternalPosRef.current = np.position_secs ?? -1;
    lastExternalAdvancePerfRef.current = performance.now();
    lastOwnFallbackPosRef.current = -1;
  }, [np.item.id, np.proxy_url]);

  useEffect(() => {
    const pos = np.position_secs;
    if (pos == null) return;
    if (
      Math.abs(pos - lastExternalPosRef.current) > 0.02 &&
      Math.abs(pos - lastOwnFallbackPosRef.current) > 0.05
    ) {
      lastExternalPosRef.current = pos;
      lastExternalAdvancePerfRef.current = performance.now();
    }
  }, [np.item.id, np.position_secs]);

  useEffect(() => {
    const v = previewVideoRef.current;
    if (!v) return;
    const wantMuted = !desktopOutputsVideoAudio || snapshot.config.muted;
    const clampedVol = Math.max(0, Math.min(1, Number(rawVideoVol) || 0));
    fadeCtrlRef.current.setTargetVolume(v, clampedVol, wantMuted);
    if (Math.abs(v.playbackRate - videoPlaybackRate) > 0.01) {
      v.playbackRate = videoPlaybackRate;
    }
  }, [
    desktopOutputsVideoAudio,
    snapshot.config.muted,
    rawVideoVol,
    videoPlaybackRate,
    resolvedProxyUrl,
  ]);

  useEffect(() => {
    const v = previewVideoRef.current;
    const prevStatus = prevStatusRef.current;
    prevStatusRef.current = snapshot.status;
    if (!v) return;
    const wantMuted = !desktopOutputsVideoAudio || snapshot.config.muted;
    const clampedVol = Math.max(0, Math.min(1, Number(rawVideoVol) || 0));
    if (snapshot.status === "paused") {
      fadeCtrlRef.current.fadeOutAndPause(v, desktopOutputsVideoAudio ? pauseFadeMs : 0);
    } else if (snapshot.status === "playing") {
      const isResuming = prevStatus === "paused" || fadeCtrlRef.current.isFadingOut();
      fadeCtrlRef.current.playWithOptionalFadeIn(
        v,
        clampedVol,
        wantMuted,
        isResuming && desktopOutputsVideoAudio ? pauseFadeMs : 0,
        false,
      );
    } else {
      fadeCtrlRef.current.cancel();
      v.pause();
    }
  }, [snapshot.status, resolvedProxyUrl]);

  useEffect(() => {
    const v = previewVideoRef.current;
    if (!v || !videoSeekSignal) return;
    if (videoSeekSignal.trackId !== np.item.id) return;
    const target = Math.max(
      0,
      Number.isFinite(v.duration) && v.duration > 0
        ? Math.min(v.duration, videoSeekSignal.secs)
        : videoSeekSignal.secs,
    );
    try {
      v.currentTime = target;
    } catch {
      // ignore if metadata not loaded
    }
  }, [videoSeekSignal?.seq, np.item.id]);

  const handleQualityChange = async (q: string) => {
    if (switchingQuality) return;
    setSwitchingQuality(true);
    try {
      await fireflyApi.setVideoQuality(q);
    } finally {
      setSwitchingQuality(false);
    }
  };

  const handleVideoVolChange = (nextPct: number) => {
    const clamped = Math.max(0, Math.min(100, nextPct));
    setLocalVideoVolPct(clamped);
    const val = clamped / 100;
    const now = Date.now();
    if (now - lastVideoVolSendRef.current >= 45) {
      lastVideoVolSendRef.current = now;
      if (snapshot.config.muted && clamped > 0) {
        fireflyApi.setMuted(false).catch(() => {});
      }
      fireflyApi.setVideoVolume(val).catch(() => {});
    } else {
      if (videoVolTimerRef.current) window.clearTimeout(videoVolTimerRef.current);
      videoVolTimerRef.current = window.setTimeout(() => {
        lastVideoVolSendRef.current = Date.now();
        if (snapshot.config.muted && clamped > 0) {
          fireflyApi.setMuted(false).catch(() => {});
        }
        fireflyApi.setVideoVolume(val).catch(() => {});
      }, 45);
    }
  };

  const handleOpenInBrowserFallback = async () => {
    if (onOpenVideoInBrowser) {
      onOpenVideoInBrowser();
      return;
    }
    const videoEl = previewVideoRef.current;
    const liveSecs =
      videoEl && Number.isFinite(videoEl.currentTime) && videoEl.currentTime > 0
        ? videoEl.currentTime
        : np.position_secs ?? 0;
    const url = extractBilibiliVideoUrl(np.item, liveSecs);
    if (!url) return;
    if (snapshot.status === "playing") {
      await fireflyApi.togglePause().catch(() => {});
    }
    await fireflyApi.openExternalUrl(url).catch(() => {});
  };

  const canOpenInBrowser = Boolean(extractBilibiliVideoUrl(np.item));
  const livePosSecs =
    previewVideoRef.current &&
    Number.isFinite(previewVideoRef.current.currentTime) &&
    previewVideoRef.current.currentTime > 0
      ? previewVideoRef.current.currentTime
      : np.position_secs ?? 0;

  return (
    <div className="w-full border border-[var(--canto-hairline-strong)] border-t-2 border-t-[var(--canto-accent)] bg-[var(--canto-bg-elevated)]">
      {/* Viewfinder Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--canto-hairline)] px-3 py-2 text-[11px]">
        <div className="flex items-center gap-2">
          <Film className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
          <span className="canto-mono tracking-[0.14em] text-[var(--canto-ink)]">
            BACKSTAGE MONITOR · 后台审片窗
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {canOpenInBrowser && (
            <button
              type="button"
              onClick={() => void handleOpenInBrowserFallback()}
              className="inline-flex items-center gap-1 border border-[var(--canto-accent)]/60 bg-[var(--canto-accent-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--canto-accent)] transition-colors hover:bg-[var(--canto-accent)] hover:text-[var(--canto-text-on-accent)]"
              title="在浏览器打开此视频并从当前进度续播（同时自动暂停歌匣，防止双重出声回音）"
            >
              <ExternalLink className="h-3 w-3" />
              <span>
                浏览器续播{livePosSecs >= 1 ? ` (${formatTime(livePosSecs)})` : ""}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => fireflyApi.resyncVideoNow().catch(() => {})}
            className="inline-flex items-center gap-1 border border-[var(--canto-hairline-strong)] px-2 py-0.5 text-[10px] text-[var(--canto-ink-secondary)] transition-colors hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
            title="电脑卡顿后一键校准 OBS 与本窗的音画及字幕同步"
          >
            <RefreshCw className="h-3 w-3" /> 音画校准
          </button>
          <button
            type="button"
            onClick={() =>
              fireflyApi
                .updateConfig({
                  ...snapshot.config,
                  video_audio_output: desktopOutputsVideoAudio ? "obs_overlay" : "desktop_preview",
                })
                .catch(() => {})
            }
            className="inline-flex items-center gap-1 border border-[var(--canto-hairline-strong)] px-2 py-0.5 text-[10px] text-[var(--canto-ink-secondary)] transition-colors hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
            title="切换 BV 视频出声端（OBS 混音器 vs 歌匣桌面窗口）"
          >
            {desktopOutputsVideoAudio ? (
              <>
                <Volume2 className="h-3 w-3 text-[var(--canto-accent)]" /> 本窗出声（切 OBS）
              </>
            ) : (
              <>
                <VolumeX className="h-3 w-3" /> OBS 出声（切本窗）
              </>
            )}
          </button>
        </div>
      </div>

      {/* 16:9 Optical Projection Video Surface */}
      <div className="relative bg-black">
        <video
          ref={previewVideoRef}
          key={`${np.item.id}-${resolvedProxyUrl ?? ""}`}
          src={resolvedProxyUrl}
          autoPlay={snapshot.status === "playing"}
          playsInline
          preload="auto"
          muted={!desktopOutputsVideoAudio || snapshot.config.muted}
          className="aspect-video w-full object-contain [@media(max-height:760px)]:max-h-[164px]"
          onLoadedMetadata={(e) => {
            const v = e.currentTarget;
            v.playbackRate = videoPlaybackRate;
            const initSeek = Math.max(np.initial_seek_secs ?? 0, np.position_secs ?? 0);
            const seekKey = `${np.item.id}-${resolvedProxyUrl ?? ""}`;
            if (initSeek > 0.8 && appliedInitialSeekRef.current !== seekKey) {
              appliedInitialSeekRef.current = seekKey;
              try {
                v.currentTime =
                  Number.isFinite(v.duration) && v.duration > 0
                    ? Math.min(v.duration - 0.2, initSeek)
                    : initSeek;
              } catch {
                // ignore
              }
            }
          }}
          onCanPlay={(e) => {
            const v = e.currentTarget;
            if (Math.abs(v.playbackRate - videoPlaybackRate) > 0.01) {
              v.playbackRate = videoPlaybackRate;
            }
            if (snapshot.status === "playing" && v.paused && !fadeCtrlRef.current.isFadingOut()) {
              v.play().catch(() => {});
            }
          }}
          onPlaying={(e) => {
            if (fadeCtrlRef.current.isFadingOut() || snapshot.status !== "playing") return;
            if (desktopOutputsVideoAudio) {
              const v = e.currentTarget;
              lastMasterProgressRef.current = performance.now();
              const safeDur =
                Number.isFinite(v.duration) && v.duration > 0 ? v.duration : np.duration_secs;
              fireflyApi.reportVideoProgress(np.item.id, v.currentTime, safeDur).catch(() => {});
            }
          }}
          onSeeked={(e) => {
            if (fadeCtrlRef.current.isFadingOut() || snapshot.status !== "playing") return;
            if (desktopOutputsVideoAudio) {
              const v = e.currentTarget;
              lastMasterProgressRef.current = performance.now();
              const safeDur =
                Number.isFinite(v.duration) && v.duration > 0 ? v.duration : np.duration_secs;
              fireflyApi.reportVideoProgress(np.item.id, v.currentTime, safeDur).catch(() => {});
            }
          }}
          onTimeUpdate={(e) => {
            if (fadeCtrlRef.current.isFadingOut() || snapshot.status !== "playing") return;
            const v = e.currentTarget;
            if (v.seeking) return;
            const safeDur =
              Number.isFinite(v.duration) && v.duration > 0 ? v.duration : np.duration_secs;
            const now = performance.now();
            if (desktopOutputsVideoAudio) {
              if (now - lastMasterProgressRef.current >= 240) {
                lastMasterProgressRef.current = now;
                fireflyApi.reportVideoProgress(np.item.id, v.currentTime, safeDur).catch(() => {});
              }
            } else if (
              now - lastExternalAdvancePerfRef.current > 3000 &&
              now - lastFallbackProgressRef.current > 450
            ) {
              lastFallbackProgressRef.current = now;
              lastOwnFallbackPosRef.current = v.currentTime;
              fireflyApi.reportVideoProgress(np.item.id, v.currentTime, safeDur).catch(() => {});
            }
          }}
          onEnded={() => {
            if (fadeCtrlRef.current.isFadingOut()) return;
            const endedId = np.item.id;
            if (endedFallbackTimerRef.current) {
              window.clearTimeout(endedFallbackTimerRef.current);
              endedFallbackTimerRef.current = null;
            }
            if (desktopOutputsVideoAudio) {
              fireflyApi.reportVideoEnded(endedId).catch(() => {});
            } else {
              endedFallbackTimerRef.current = window.setTimeout(() => {
                endedFallbackTimerRef.current = null;
                if (performance.now() - lastExternalAdvancePerfRef.current > 3000) {
                  fireflyApi.reportVideoEnded(endedId).catch(() => {});
                }
              }, 1500);
            }
          }}
        />
        <span className="canto-mono pointer-events-none absolute left-2 top-1 text-[10px] text-white/45">
          +
        </span>
        <span className="canto-mono pointer-events-none absolute right-2 top-1 text-[10px] text-white/45">
          +
        </span>
      </div>

      {/* Video Volume, Speed & Quality Ledger */}
      <div className="space-y-1.5 border-t border-[var(--canto-hairline)] px-3 py-2 text-[11px]">
        <div className="flex items-center justify-between gap-3">
          <span className="canto-mono shrink-0 text-[10px] tracking-[0.12em] text-[var(--canto-ink-muted)]">
            VIDEO VOL · 视频音量
          </span>
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <input
              type="range"
              min={0}
              max={100}
              value={localVideoVolPct}
              onChange={(e) => handleVideoVolChange(Number(e.target.value))}
              className="h-1.5 min-w-0 flex-1 cursor-pointer accent-[var(--canto-accent)]"
              aria-label="视频独立音量"
              title="独立控制 B站视频音量，不影响音乐播放音量"
            />
            <span className="canto-mono w-9 shrink-0 text-right text-[10px] font-semibold text-[var(--canto-accent)]">
              {snapshot.config.muted ? "静音" : `${localVideoVolPct}%`}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="canto-mono text-[10px] tracking-[0.12em] text-[var(--canto-ink-muted)]">
            SPEED · 倍速
          </span>
          <div className="flex flex-wrap gap-1">
            {VIDEO_SPEED_PRESETS.map((rate) => {
              const active = Math.abs(videoPlaybackRate - rate) < 0.01;
              return (
                <button
                  key={rate}
                  type="button"
                  onClick={() => fireflyApi.setVideoPlaybackRate(rate).catch(() => {})}
                  className={`canto-mono border px-1.5 py-0.5 text-[10px] transition-colors ${
                    active
                      ? "border-[var(--canto-rule-heavy)] bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                      : "border-[var(--canto-hairline)] text-[var(--canto-ink-secondary)] hover:border-[var(--canto-hairline-strong)] hover:text-[var(--canto-ink)]"
                  }`}
                >
                  {rate}x
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <span className="canto-mono text-[10px] tracking-[0.12em] text-[var(--canto-ink-muted)]">
              QUALITY · 画质
            </span>
            {np.video_quality_label && (
              <span className="canto-mono text-[10px] text-[var(--canto-accent)]">
                [{np.video_quality_label}]
              </span>
            )}
          </div>
          <div className="flex flex-wrap gap-1">
            {VIDEO_QUALITY_PRESETS.map((q) => {
              const active = videoQualityPref === q.id;
              return (
                <button
                  key={q.id}
                  type="button"
                  disabled={switchingQuality}
                  onClick={() => handleQualityChange(q.id)}
                  className={`canto-mono border px-1.5 py-0.5 text-[10px] transition-colors disabled:opacity-50 ${
                    active
                      ? "border-[var(--canto-rule-heavy)] bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                      : "border-[var(--canto-hairline)] text-[var(--canto-ink-secondary)] hover:border-[var(--canto-hairline-strong)] hover:text-[var(--canto-ink)]"
                  }`}
                >
                  {q.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Emergency Anti-Troll Actions */}
      <div className="grid grid-cols-3 border-t border-[var(--canto-hairline)] text-[11px]">
        <button
          type="button"
          onClick={() => fireflyApi.toggleItemMode(np.item.id)}
          className="inline-flex items-center justify-center gap-1 border-r border-[var(--canto-hairline)] py-2 text-[var(--canto-ink-secondary)] transition-colors hover:bg-[var(--canto-surface-hover)] hover:text-[var(--canto-ink)]"
        >
          <EyeOff className="h-3.5 w-3.5" /> 仅播音频
        </button>
        <button
          type="button"
          onClick={() => fireflyApi.playNext()}
          className="inline-flex items-center justify-center gap-1 border-r border-[var(--canto-hairline)] py-2 text-[var(--canto-ink-secondary)] transition-colors hover:bg-[var(--canto-surface-hover)] hover:text-[var(--canto-ink)]"
        >
          <SkipForward className="h-3.5 w-3.5" /> 紧急切掉
        </button>
        <button
          type="button"
          onClick={async () => {
            await fireflyApi.addBlacklist(
              "bvid",
              np.item.media.meta.identifier,
              false,
              `后台审片拦截：${np.item.media.title}`,
            );
            await fireflyApi.playNext();
          }}
          className="inline-flex items-center justify-center gap-1 py-2 text-[var(--canto-on-air)] transition-colors hover:bg-[var(--canto-on-air)] hover:text-white"
          title="拉黑该 BV 并立即切歌"
        >
          <Ban className="h-3.5 w-3.5" /> 拉黑 BV
        </button>
      </div>
    </div>
  );
};
