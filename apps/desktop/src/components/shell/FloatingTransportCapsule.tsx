import React, { useEffect, useRef, useState } from "react";
import {
  Lock,
  Music2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipForward,
  Square,
  Unlock,
  Volume2,
  VolumeX,
} from "lucide-react";
import { fireflyApi, isTauriRuntime } from "../../api/bridge";
import { launchCoverFlight } from "../../motion/FlightPortal";
import type { NavTab } from "../../motion/StagePageTransition";
import {
  formatTime,
  type DesktopLyricsStatus,
  type PlayOrderMode,
  type StageSnapshot,
} from "../../types";
import { resolveLocalAssetUrl } from "../../utils/videoFade";
import { CoverImage } from "../CoverImage";

interface FloatingTransportCapsuleProps {
  snapshot: StageSnapshot;
  activeTab: NavTab;
  desktopLyrics: DesktopLyricsStatus;
  drawerOpen?: boolean;
  onNavigateStage: () => void;
  onToggleDesktopLyrics: () => void;
  onToggleClickThrough: () => void;
  onSeekVideoPreview?: (secs: number) => void;
}

/**
 * Bottom-Center Sculptural Floating Optical Transport Capsule:
 * - Zero full-width bottom bar — floats serenely 16px above the bottom edge over full-bleed visuals
 * - Circular/mini cover (click triggers M-02 Cover Flight to Stage) + stark circular Play/Pause focal block
 * - Track title + live timecode + interactive hairline optical scrubber with hover timecode bubble
 * - Play order, hover-expanded hairline volume, and `词` desktop teleprompter toggle/lock
 */
export const FloatingTransportCapsule: React.FC<FloatingTransportCapsuleProps> = ({
  snapshot,
  activeTab,
  desktopLyrics,
  drawerOpen = false,
  onNavigateStage,
  onToggleDesktopLyrics,
  onToggleClickThrough,
  onSeekVideoPreview,
}) => {
  const [inTauri] = useState(() => isTauriRuntime());
  const [localVol, setLocalVol] = useState(() => Math.round(snapshot.config.volume * 100));
  const [volOpen, setVolOpen] = useState(false);
  const [hoverFrac, setHoverFrac] = useState<number | null>(null);
  const [draggingSecs, setDraggingSecs] = useState<number | null>(null);
  const volTimerRef = useRef<number | null>(null);
  const lastVolSendRef = useRef(0);
  const railRef = useRef<HTMLDivElement | null>(null);
  const coverRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    setLocalVol(snapshot.config.muted ? 0 : Math.round(snapshot.config.volume * 100));
  }, [snapshot.config.volume, snapshot.config.muted]);

  useEffect(() => {
    return () => {
      if (volTimerRef.current) window.clearTimeout(volTimerRef.current);
    };
  }, []);

  const np = snapshot.now_playing;
  const activeSrc = snapshot.capture?.active_source ?? "internal";
  const isExternalActive = activeSrc !== "internal" && Boolean(snapshot.stage_output?.title);
  const extOut = isExternalActive ? snapshot.stage_output : null;

  const displayTitle = extOut?.title || np?.item.media.title || "静候开场 · 歌匣 Canto";
  const displayArtist = extOut?.artist || np?.item.media.artist || "按 Ctrl+K 快速点播或指挥";
  const displayCover = extOut
    ? resolveLocalAssetUrl(extOut.cover_url)
    : np?.item.media.cover.url;

  const isPlaying = extOut ? extOut.status === "playing" : snapshot.status === "playing";
  const duration = extOut
    ? Math.max(0, extOut.duration_secs || 0)
    : Math.max(0, np?.duration_secs || np?.item.media.duration_secs || 0);
  const rawElapsed = extOut ? extOut.position_secs || 0 : np?.position_secs || 0;
  const elapsed = draggingSecs !== null ? draggingSecs : rawElapsed;
  const progressPct = duration > 0 ? Math.min(100, Math.max(0, (elapsed / duration) * 100)) : 0;
  const canSeek = Boolean(np) && !isExternalActive && duration > 0;

  const commitSeek = (frac: number) => {
    if (!canSeek) return;
    const clamped = Math.max(0, Math.min(1, frac));
    const secs = clamped * duration;
    setDraggingSecs(secs);
    fireflyApi
      .seekPlayback(secs)
      .catch(() => {})
      .finally(() => {
        window.setTimeout(() => setDraggingSecs(null), 220);
      });
    onSeekVideoPreview?.(secs);
  };

  const handleVolumeChange = (nextVolPct: number) => {
    const clampedPct = Math.max(0, Math.min(100, nextVolPct));
    const volFloat = clampedPct / 100;
    setLocalVol(clampedPct);
    const now = Date.now();
    if (now - lastVolSendRef.current >= 45) {
      lastVolSendRef.current = now;
      if (snapshot.config.muted && clampedPct > 0) {
        fireflyApi.setMuted(false).catch(() => {});
      }
      fireflyApi.setVolume(volFloat).catch(() => {});
    } else {
      if (volTimerRef.current) window.clearTimeout(volTimerRef.current);
      volTimerRef.current = window.setTimeout(() => {
        lastVolSendRef.current = Date.now();
        if (snapshot.config.muted && clampedPct > 0) {
          fireflyApi.setMuted(false).catch(() => {});
        }
        fireflyApi.setVolume(volFloat).catch(() => {});
      }, 45);
    }
  };

  const cyclePlayOrder = () => {
    const order: PlayOrderMode[] = ["sequential", "shuffle", "repeat_one"];
    const cur = snapshot.config.play_order_mode ?? "sequential";
    const next = order[(order.indexOf(cur) + 1) % order.length];
    fireflyApi.setPlayOrderMode(next).catch(() => {});
  };

  const playOrder = snapshot.config.play_order_mode ?? "sequential";

  return (
    <div
      className={`pointer-events-none fixed bottom-4 z-40 flex -translate-x-1/2 items-center justify-center px-3 select-none transition-[left] duration-300 ease-out ${
        drawerOpen ? "left-[calc(50%-195px)]" : "left-1/2"
      }`}
    >
      <div className="canto-capsule pointer-events-auto relative flex h-[54px] items-center gap-3 rounded-full pl-2.5 pr-3.5 transition-shadow duration-300">
        {/* Mini Spinning Vinyl-Ring Cover -> FLIP Cover Flight to Stage & Off-Stage Dock Target */}
        <button
          ref={coverRef}
          data-stage-flight-target="transport-cover"
          type="button"
          onClick={() => {
            if (activeTab !== "stage") {
              if (displayCover && coverRef.current) {
                launchCoverFlight({
                  src: displayCover,
                  title: displayTitle,
                  fromElement: coverRef.current,
                });
              }
              onNavigateStage();
            }
          }}
          title={activeTab === "stage" ? displayTitle : "飞回「台前」主舞台"}
          className="group relative h-9 w-9 shrink-0 overflow-hidden rounded-full border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)]"
        >
          <div className={`h-full w-full ${isPlaying ? "animate-spin-slow" : ""}`}>
            <CoverImage
              src={displayCover}
              alt={displayTitle}
              className="h-full w-full object-cover"
              serverPort={snapshot.config.server_port}
              fallback={
                <div className="flex h-full w-full items-center justify-center text-[var(--canto-ink-muted)]">
                  <Music2 className="h-3.5 w-3.5" />
                </div>
              }
            />
          </div>
          <span className="pointer-events-none absolute left-1/2 top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/40 bg-[var(--canto-bg)]" />
        </button>

        {/* Focal Circular Play / Pause + Skip */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              if (np && snapshot.status !== "error") {
                fireflyApi.togglePause().catch(() => {});
              } else {
                fireflyApi.playNext().catch(() => {});
              }
            }}
            disabled={!np && snapshot.queue.length === 0 && snapshot.idle_playlist.length === 0}
            title={isPlaying ? "暂停 (Space)" : "播放 (Space)"}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--canto-cta-bg)] text-[var(--canto-cta-ink)] shadow-[0_6px_18px_rgba(0,0,0,0.28)] transition-transform duration-150 hover:scale-[1.06] active:scale-95 disabled:opacity-35"
          >
            {isPlaying ? (
              <Pause className="h-3.5 w-3.5 fill-current" />
            ) : (
              <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />
            )}
          </button>

          <button
            type="button"
            onClick={() => fireflyApi.playNext()}
            disabled={!np && snapshot.queue.length === 0 && snapshot.idle_playlist.length === 0}
            title="切下一首 (Alt+→)"
            className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--canto-ink-secondary)] transition-colors hover:bg-[var(--canto-surface-hover)] hover:text-[var(--canto-ink)] disabled:opacity-30"
          >
            <SkipForward className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() => fireflyApi.stopPlayback()}
            disabled={!np}
            title="停止播放"
            className="hidden h-7 w-7 items-center justify-center rounded-full text-[var(--canto-ink-muted)] transition-colors hover:bg-[var(--canto-surface-hover)] hover:text-[var(--canto-ink)] disabled:opacity-25 sm:flex"
          >
            <Square className="h-2.5 w-2.5 fill-current" />
          </button>
        </div>

        {/* Center Track Meta + Integrated Optical Progress Thread */}
        <div className="flex w-[210px] flex-col justify-center sm:w-[270px] lg:w-[320px]">
          <div className="flex items-baseline justify-between gap-2">
            <div className="min-w-0 truncate text-[12px] font-medium text-[var(--canto-ink)]">
              {displayTitle}
              {displayArtist && (
                <span className="ml-1.5 text-[10px] font-normal text-[var(--canto-ink-muted)]">
                  {displayArtist}
                </span>
              )}
            </div>
            <span className="canto-mono shrink-0 text-[10px] text-[var(--canto-ink-secondary)]">
              {formatTime(elapsed)}
              <span className="mx-0.5 opacity-40">/</span>
              {formatTime(duration)}
            </span>
          </div>

          {/* Interactive Optical Hairline Scrubber */}
          <div
            ref={railRef}
            onMouseMove={(e) => {
              if (!canSeek || !railRef.current) return;
              const rect = railRef.current.getBoundingClientRect();
              setHoverFrac(Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)));
            }}
            onMouseLeave={() => setHoverFrac(null)}
            onClick={(e) => {
              if (!canSeek || !railRef.current) return;
              const rect = railRef.current.getBoundingClientRect();
              commitSeek((e.clientX - rect.left) / rect.width);
            }}
            className={`group relative mt-1.5 flex h-3 items-center ${
              canSeek ? "cursor-pointer" : "cursor-default"
            }`}
          >
            {/* Hover Timecode Flag */}
            {hoverFrac !== null && canSeek && (
              <div
                style={{ left: `${hoverFrac * 100}%` }}
                className="canto-mono pointer-events-none absolute -top-7 -translate-x-1/2 rounded-full bg-[var(--canto-cta-bg)] px-2 py-0.5 text-[9px] font-semibold text-[var(--canto-cta-ink)] shadow-lg"
              >
                {formatTime(hoverFrac * duration)}
              </div>
            )}

            <div className="relative h-[2.5px] w-full overflow-visible rounded-full bg-[var(--canto-hairline-strong)]">
              <div
                className="h-full rounded-full bg-[var(--canto-accent)] transition-[width] duration-150"
                style={{ width: `${progressPct}%` }}
              />
              {duration > 0 && (
                <div
                  style={{ left: `${progressPct}%` }}
                  className="pointer-events-none absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-[var(--canto-bg)] bg-[var(--canto-ink)] shadow-[0_0_8px_var(--canto-accent)] transition-transform group-hover:scale-125"
                />
              )}
            </div>
          </div>
        </div>

        {/* Right Subtle Utility Controls: Order · Volume · Desktop Teleprompter */}
        <div className="flex items-center gap-1 border-l border-[var(--canto-hairline)] pl-2">
          <button
            type="button"
            onClick={cyclePlayOrder}
            title={
              playOrder === "repeat_one"
                ? "单曲循环（点击切换）"
                : playOrder === "shuffle"
                ? "随机播放（点击切换）"
                : "顺序播放（点击切换）"
            }
            className={`flex h-7 w-7 items-center justify-center rounded-full transition-colors ${
              playOrder !== "sequential"
                ? "text-[var(--canto-accent)]"
                : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
            }`}
          >
            {playOrder === "repeat_one" ? (
              <Repeat1 className="h-3.5 w-3.5" />
            ) : playOrder === "shuffle" ? (
              <Shuffle className="h-3.5 w-3.5" />
            ) : (
              <Repeat className="h-3.5 w-3.5" />
            )}
          </button>

          {/* Compact Volume Pill with Expandable Slider */}
          <div
            className="relative flex items-center"
            onMouseEnter={() => setVolOpen(true)}
            onMouseLeave={() => setVolOpen(false)}
          >
            <button
              type="button"
              onClick={() => fireflyApi.setMuted(!snapshot.config.muted).catch(() => {})}
              title={`音量 ${localVol}%（点击静音）`}
              className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
            >
              {snapshot.config.muted || localVol === 0 ? (
                <VolumeX className="h-3.5 w-3.5" />
              ) : (
                <Volume2 className="h-3.5 w-3.5" />
              )}
            </button>
            <div
              className={`flex items-center overflow-hidden transition-all duration-200 ${
                volOpen ? "ml-1 w-20 opacity-100" : "w-0 opacity-0"
              }`}
            >
              <input
                type="range"
                min={0}
                max={100}
                value={localVol}
                onChange={(e) => handleVolumeChange(Number(e.target.value))}
                className="h-1 w-14 cursor-pointer accent-[var(--canto-accent)]"
                aria-label="主输出音量"
              />
              <span className="canto-mono ml-1 text-[9px] text-[var(--canto-ink-muted)]">
                {localVol}
              </span>
            </div>
          </div>

          {/* Desktop Teleprompter (`词`) */}
          {inTauri && (
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={onToggleDesktopLyrics}
                title={desktopLyrics.visible ? "关闭桌面提词器" : "打开桌面提词器"}
                className={`flex h-7 w-7 items-center justify-center rounded-full text-[11px] font-bold transition-colors ${
                  desktopLyrics.visible
                    ? "bg-[var(--canto-accent)] text-[var(--canto-text-on-accent)]"
                    : "text-[var(--canto-ink-secondary)] hover:bg-[var(--canto-surface-hover)] hover:text-[var(--canto-ink)]"
                }`}
              >
                词
              </button>
              {desktopLyrics.visible && (
                <button
                  type="button"
                  onClick={onToggleClickThrough}
                  title={desktopLyrics.click_through ? "解锁提词器拖拽" : "锁定提词器防误触"}
                  className={`flex h-7 w-6 items-center justify-center rounded-full transition-colors ${
                    desktopLyrics.click_through
                      ? "text-[var(--canto-accent)]"
                      : "text-[var(--canto-ink-muted)] hover:text-[var(--canto-ink)]"
                  }`}
                >
                  {desktopLyrics.click_through ? (
                    <Lock className="h-3 w-3" />
                  ) : (
                    <Unlock className="h-3 w-3" />
                  )}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
