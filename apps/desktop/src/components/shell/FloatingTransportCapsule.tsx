import React, { useEffect, useRef, useState } from "react";
import {
  Film,
  Lock,
  Minus,
  Music2,
  Pause,
  Play,
  Plus,
  Repeat,
  Repeat1,
  RotateCcw,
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
import { LyricPickerPopover } from "../lyrics/LyricPickerPopover";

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
  const [localVideoVol, setLocalVideoVol] = useState(() =>
    Math.round((snapshot.config.video_volume ?? snapshot.config.volume) * 100),
  );
  const [volOpen, setVolOpen] = useState(false);
  const [pitchOpen, setPitchOpen] = useState(false);
  const [hoverFrac, setHoverFrac] = useState<number | null>(null);
  const [draggingSecs, setDraggingSecs] = useState<number | null>(null);
  const volTimerRef = useRef<number | null>(null);
  const lastVolSendRef = useRef(0);
  const videoVolTimerRef = useRef<number | null>(null);
  const lastVideoVolSendRef = useRef(0);
  const railRef = useRef<HTMLDivElement | null>(null);
  const coverRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    setLocalVol(snapshot.config.muted ? 0 : Math.round(snapshot.config.volume * 100));
  }, [snapshot.config.volume, snapshot.config.muted]);

  useEffect(() => {
    const raw = snapshot.config.video_volume ?? snapshot.config.volume;
    setLocalVideoVol(snapshot.config.muted ? 0 : Math.round(raw * 100));
  }, [snapshot.config.video_volume, snapshot.config.volume, snapshot.config.muted]);

  useEffect(() => {
    return () => {
      if (volTimerRef.current) window.clearTimeout(volTimerRef.current);
      if (videoVolTimerRef.current) window.clearTimeout(videoVolTimerRef.current);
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

  const handleVideoVolumeChange = (nextVolPct: number) => {
    const clampedPct = Math.max(0, Math.min(100, nextVolPct));
    const volFloat = clampedPct / 100;
    setLocalVideoVol(clampedPct);
    const now = Date.now();
    if (now - lastVideoVolSendRef.current >= 45) {
      lastVideoVolSendRef.current = now;
      if (snapshot.config.muted && clampedPct > 0) {
        fireflyApi.setMuted(false).catch(() => {});
      }
      fireflyApi.setVideoVolume(volFloat).catch(() => {});
    } else {
      if (videoVolTimerRef.current) window.clearTimeout(videoVolTimerRef.current);
      videoVolTimerRef.current = window.setTimeout(() => {
        lastVideoVolSendRef.current = Date.now();
        if (snapshot.config.muted && clampedPct > 0) {
          fireflyApi.setMuted(false).catch(() => {});
        }
        fireflyApi.setVideoVolume(volFloat).catch(() => {});
      }, 45);
    }
  };

  const isVideoStage = !isExternalActive && np?.effective_mode === "video_stage";
  const activeChannelVol = isVideoStage ? localVideoVol : localVol;
  const pitchSemitones = snapshot.pitch_semitones ?? 0;
  const pitchPreserveFormants = snapshot.pitch_preserve_formants !== false;
  const pitchCap = snapshot.pitch_capability ?? { status: "supported" as const };
  const pitchSupported = pitchCap.status === "supported";
  const pitchDisabledReason =
    pitchCap.status === "unsupported" ? pitchCap.reason : undefined;
  const pitchLabel =
    pitchSemitones === 0
      ? "原调"
      : pitchSemitones > 0
      ? `+${pitchSemitones}K`
      : `${pitchSemitones}K`;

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

          {/* Dual-Channel Independent Volume Pill (Music + Bilibili Video) */}
          <div
            className="relative flex items-center"
            onMouseEnter={() => setVolOpen(true)}
            onMouseLeave={() => setVolOpen(false)}
          >
            <button
              type="button"
              onClick={() => fireflyApi.setMuted(!snapshot.config.muted).catch(() => {})}
              title={`音乐 ${localVol}% · 视频 ${localVideoVol}%（点击静音，悬停分别调节）`}
              className={`relative flex h-7 items-center gap-1 rounded-full px-1.5 transition-colors ${
                isVideoStage
                  ? "text-[var(--canto-accent)] hover:bg-[var(--canto-surface-hover)]"
                  : "text-[var(--canto-ink-secondary)] hover:bg-[var(--canto-surface-hover)] hover:text-[var(--canto-ink)]"
              }`}
            >
              {snapshot.config.muted || activeChannelVol === 0 ? (
                <VolumeX className="h-3.5 w-3.5" />
              ) : (
                <Volume2 className="h-3.5 w-3.5" />
              )}
              <span className="canto-mono text-[9.5px] font-medium opacity-85">
                {snapshot.config.muted ? "静音" : `${activeChannelVol}%`}
              </span>
            </button>

            {/* Hover-Bridged Upward Dual-Volume Micro-Mixer */}
            {volOpen && (
              <div className="absolute bottom-full right-0 z-50 pb-3">
                <div className="canto-glass-sheet w-[224px] rounded-2xl border border-[var(--canto-hairline-strong)] p-3 shadow-[0_18px_46px_rgba(0,0,0,0.42)]">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-[10.5px] font-semibold text-[var(--canto-ink)]">
                      独立音量混音
                    </span>
                    <span className="canto-mono text-[9px] text-[var(--canto-ink-muted)]">
                      Alt+↑/↓ 随当前通道
                    </span>
                  </div>

                  {/* Music Channel */}
                  <div
                    className={`rounded-xl border px-2.5 py-2 transition-colors ${
                      !isVideoStage
                        ? "border-[var(--canto-accent)]/45 bg-[var(--canto-accent-soft)]/55"
                        : "border-[var(--canto-hairline)] bg-[var(--canto-surface)]/50"
                    }`}
                  >
                    <div className="mb-1 flex items-center justify-between text-[10.5px]">
                      <span className="inline-flex items-center gap-1.5 font-medium text-[var(--canto-ink)]">
                        <Music2
                          className={`h-3 w-3 ${
                            !isVideoStage
                              ? "text-[var(--canto-accent)]"
                              : "text-[var(--canto-ink-muted)]"
                          }`}
                        />
                        音乐音量
                        {!isVideoStage && (
                          <span className="rounded bg-[var(--canto-accent)]/20 px-1 py-0.2 text-[8.5px] text-[var(--canto-accent)]">
                            当前
                          </span>
                        )}
                      </span>
                      <span className="canto-mono text-[10px] font-semibold text-[var(--canto-ink-secondary)]">
                        {localVol}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={localVol}
                      onChange={(e) => handleVolumeChange(Number(e.target.value))}
                      className="h-1.5 w-full cursor-pointer accent-[var(--canto-accent)]"
                      aria-label="音乐输出音量"
                    />
                  </div>

                  {/* Bilibili Video Channel */}
                  <div
                    className={`mt-2 rounded-xl border px-2.5 py-2 transition-colors ${
                      isVideoStage
                        ? "border-[var(--canto-accent)]/45 bg-[var(--canto-accent-soft)]/55"
                        : "border-[var(--canto-hairline)] bg-[var(--canto-surface)]/50"
                    }`}
                  >
                    <div className="mb-1 flex items-center justify-between text-[10.5px]">
                      <span className="inline-flex items-center gap-1.5 font-medium text-[var(--canto-ink)]">
                        <Film
                          className={`h-3 w-3 ${
                            isVideoStage
                              ? "text-[var(--canto-accent)]"
                              : "text-[var(--canto-ink-muted)]"
                          }`}
                        />
                        视频音量
                        {isVideoStage && (
                          <span className="rounded bg-[var(--canto-accent)]/20 px-1 py-0.2 text-[8.5px] text-[var(--canto-accent)]">
                            当前
                          </span>
                        )}
                      </span>
                      <span className="canto-mono text-[10px] font-semibold text-[var(--canto-ink-secondary)]">
                        {localVideoVol}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={localVideoVol}
                      onChange={(e) => handleVideoVolumeChange(Number(e.target.value))}
                      className="h-1.5 w-full cursor-pointer accent-[var(--canto-accent)]"
                      aria-label="B站视频独立音量"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Ephemeral Real-Time Key Shift Pill (- / Key / +) with Hover Micro-Popover */}
          <div
            className="relative flex items-center"
            onMouseEnter={() => setPitchOpen(true)}
            onMouseLeave={() => setPitchOpen(false)}
          >
            <div
              title={
                pitchDisabledReason ||
                "本首实时升降调（不改变速度，切歌自动归零；Alt+[ 降调 / Alt+] 升调 / Alt+0 原调）"
              }
              className={`inline-flex h-7 items-center rounded-full border px-0.5 transition-colors ${
                !pitchSupported
                  ? "border-[var(--canto-hairline)] bg-[var(--canto-surface)]/40 opacity-45"
                  : pitchSemitones !== 0
                  ? "border-[var(--canto-accent)]/55 bg-[var(--canto-accent-soft)] text-[var(--canto-accent)]"
                  : "border-[var(--canto-hairline)] bg-[var(--canto-surface)]/70 text-[var(--canto-ink-secondary)]"
              }`}
            >
              <button
                type="button"
                disabled={!pitchSupported || pitchSemitones <= -6}
                onClick={() => fireflyApi.adjustPitch(-1).catch(() => {})}
                aria-label="降半音"
                className="flex h-6 w-5 items-center justify-center rounded-full transition-colors hover:bg-[var(--canto-surface-hover)] hover:text-[var(--canto-ink)] disabled:cursor-not-allowed disabled:opacity-35"
              >
                <Minus className="h-3 w-3" />
              </button>
              <button
                type="button"
                disabled={!pitchSupported || pitchSemitones === 0}
                onClick={() => fireflyApi.resetPitch().catch(() => {})}
                aria-label="恢复原调"
                className="canto-mono min-w-[30px] px-0.5 text-center text-[10px] font-semibold transition-colors hover:text-[var(--canto-ink)] disabled:cursor-default"
              >
                {pitchLabel}
              </button>
              <button
                type="button"
                disabled={!pitchSupported || pitchSemitones >= 6}
                onClick={() => fireflyApi.adjustPitch(1).catch(() => {})}
                aria-label="升半音"
                className="flex h-6 w-5 items-center justify-center rounded-full transition-colors hover:bg-[var(--canto-surface-hover)] hover:text-[var(--canto-ink)] disabled:cursor-not-allowed disabled:opacity-35"
              >
                <Plus className="h-3 w-3" />
              </button>
            </div>

            {pitchOpen && (
              <div className="absolute bottom-full right-0 z-50 pb-3">
                <div className="canto-glass-sheet w-[238px] rounded-2xl border border-[var(--canto-hairline-strong)] p-3 shadow-[0_18px_46px_rgba(0,0,0,0.42)]">
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-[var(--canto-ink)]">
                      实时升降调（仅本首生效）
                    </span>
                    {pitchSemitones !== 0 && pitchSupported && (
                      <button
                        type="button"
                        onClick={() => fireflyApi.resetPitch().catch(() => {})}
                        className="inline-flex items-center gap-0.5 rounded-md border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-1.5 py-0.5 text-[9.5px] text-[var(--canto-ink-secondary)] hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
                      >
                        <RotateCcw className="h-2.5 w-2.5" />
                        原调
                      </button>
                    )}
                  </div>

                  {!pitchSupported ? (
                    <p className="rounded-xl border border-amber-400/35 bg-amber-500/10 px-2.5 py-2 text-[10.5px] leading-relaxed text-amber-200">
                      {pitchDisabledReason}
                    </p>
                  ) : (
                    <>
                      <div className="grid grid-cols-7 gap-1">
                        {[-3, -2, -1, 0, 1, 2, 3].map((k) => {
                          const active = pitchSemitones === k;
                          return (
                            <button
                              key={k}
                              type="button"
                              onClick={() => fireflyApi.setPitch(k).catch(() => {})}
                              className={`canto-mono rounded-lg py-1 text-[10px] font-semibold transition-colors ${
                                active
                                  ? "bg-[var(--canto-cta-bg)] text-[var(--canto-cta-ink)]"
                                  : "border border-[var(--canto-hairline)] bg-[var(--canto-surface)] text-[var(--canto-ink-secondary)] hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
                              }`}
                            >
                              {k === 0 ? "0" : k > 0 ? `+${k}` : `${k}`}
                            </button>
                          );
                        })}
                      </div>

                      <label className="mt-2.5 flex cursor-pointer items-center justify-between rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2.5 py-1.5 text-[10.5px] text-[var(--canto-ink-secondary)]">
                        <span>人声共振峰保护（防花栗鼠）</span>
                        <input
                          type="checkbox"
                          checked={pitchPreserveFormants}
                          onChange={(e) =>
                            fireflyApi.setPitch(pitchSemitones, e.target.checked).catch(() => {})
                          }
                          className="accent-[var(--canto-accent)]"
                        />
                      </label>

                      <div className="mt-2 flex items-center justify-between text-[9.5px] text-[var(--canto-ink-muted)]">
                        <span>切歌/停止自动回原调</span>
                        <span className="canto-mono">Alt+[ / ] / 0</span>
                      </div>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Manual Lyric Switcher & Ephemeral ±0.5s Track Offset */}
          <LyricPickerPopover snapshot={snapshot} variant="capsule" />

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
