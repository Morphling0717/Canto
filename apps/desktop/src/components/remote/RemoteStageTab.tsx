import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Disc3,
  Maximize2,
  Pause,
  Play,
  RefreshCw,
  Repeat,
  Repeat1,
  Shuffle,
  SkipForward,
  Square,
  Volume2,
  VolumeX,
  Film,
  Sparkles,
} from "lucide-react";
import type { AutoPlayMode, PlayOrderMode, StageSnapshot } from "../../types";
import { formatTime, getPriorityBadge, providerBadge } from "../../types";
import {
  advanceClockFrame,
  createSyncClockState,
  ingestClockTick,
} from "../../utils/lyricSyncClock";
import { resolveRemoteCoverUrl } from "../../remote/useRemoteSession";

interface RemoteStageTabProps {
  snapshot: StageSnapshot;
  serverClockOffsetMs: number;
  rttMs: number | null;
  sendCmd: (payload: Record<string, unknown>) => boolean;
  onOpenTeleprompter: () => void;
}

const ORDER_MODES: { id: PlayOrderMode; label: string; icon: React.ReactNode }[] = [
  { id: "sequential", label: "顺序", icon: <Repeat className="h-3.5 w-3.5" /> },
  { id: "shuffle", label: "随机", icon: <Shuffle className="h-3.5 w-3.5" /> },
  { id: "repeat_one", label: "单曲", icon: <Repeat1 className="h-3.5 w-3.5" /> },
];

const AUTO_PLAY_MODES: { id: AutoPlayMode; label: string }[] = [
  { id: "auto_all", label: "全自动" },
  { id: "audio_only_auto", label: "仅歌自动" },
  { id: "manual_all", label: "全手动" },
];

function haptic(ms = 8) {
  try {
    navigator.vibrate?.(ms);
  } catch {
    // ignore unsupported browsers
  }
}

export const RemoteStageTab: React.FC<RemoteStageTabProps> = ({
  snapshot,
  serverClockOffsetMs,
  rttMs,
  sendCmd,
  onOpenTeleprompter,
}) => {
  const np = snapshot.now_playing ?? null;
  const stage = snapshot.stage_output ?? null;
  const isExternalActive = Boolean(stage && stage.source !== "internal");

  const activeTitle = isExternalActive
    ? stage?.title || "外部舞台播放中"
    : np?.item.media.title || "等待开场曲目";
  const activeArtist = isExternalActive
    ? stage?.artist || stage?.source_label || ""
    : np?.item.media.artist || "点歌队列空闲";
  const activeCoverRaw = isExternalActive ? stage?.cover_url : np?.item.media.cover.url;
  const activeCover = resolveRemoteCoverUrl(activeCoverRaw);
  const activeDuration = isExternalActive
    ? stage?.duration_secs ?? 0
    : np?.duration_secs ?? np?.item.media.duration_secs ?? 0;
  const activePosition = isExternalActive ? stage?.position_secs ?? 0 : np?.position_secs ?? 0;
  const activePositionAt = isExternalActive ? stage?.position_at_ms : np?.position_at_ms;
  const activePlaying = isExternalActive
    ? stage?.status === "playing"
    : snapshot.status === "playing";
  const activeRate = isExternalActive
    ? stage?.playback_rate ?? 1.0
    : np?.effective_mode === "video_stage"
      ? snapshot.config.video_playback_rate ?? 1.0
      : 1.0;
  const activeTrackKey = isExternalActive
    ? `ext:${stage?.source_id}:${stage?.track_key}`
    : np?.item.id ?? null;

  const badge = useMemo(() => {
    if (isExternalActive && stage) {
      const providerKey = stage.source === "we_sing" ? "wesing" : stage.source_id;
      return providerBadge(providerKey, stage.source_label);
    }
    if (np) {
      return providerBadge(np.item.media.meta.provider, np.source_label);
    }
    return null;
  }, [isExternalActive, stage, np]);

  const priorityBadge = !isExternalActive && np
    ? getPriorityBadge(np.item.priority, np.item.sc_price_cny)
    : null;

  const currentLyricText = isExternalActive
    ? stage?.lyric_now?.now?.text
    : np?.lyric_now?.now?.text;
  const nextLyricText = isExternalActive
    ? stage?.lyric_now?.next?.[0]?.text
    : np?.lyric_now?.next?.[0]?.text;

  // Smooth local playback position interpolation
  const clockRef = useRef(createSyncClockState());
  const [displayPos, setDisplayPos] = useState(activePosition);
  const [seekingPos, setSeekingPos] = useState<number | null>(null);
  const [localVol, setLocalVol] = useState<number | null>(null);

  useEffect(() => {
    const nowPerf = performance.now();
    const anchored = ingestClockTick(
      clockRef.current,
      {
        trackKey: activeTrackKey,
        positionSecs: activePosition,
        positionAtMs: activePositionAt,
        durationSecs: activeDuration,
        playing: activePlaying,
        rate: activeRate,
      },
      nowPerf,
      Date.now() + serverClockOffsetMs,
    );
    setDisplayPos(anchored);
  }, [
    activeTrackKey,
    activePosition,
    activePositionAt,
    activeDuration,
    activePlaying,
    activeRate,
    serverClockOffsetMs,
  ]);

  useEffect(() => {
    if (!activePlaying) return;
    let rafId = 0;
    let lastPaint = 0;
    const step = (now: number) => {
      const pos = advanceClockFrame(clockRef.current, now);
      if (now - lastPaint >= 80) {
        lastPaint = now;
        setDisplayPos(pos);
      }
      rafId = window.requestAnimationFrame(step);
    };
    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [activePlaying]);

  const effectivePos = seekingPos !== null ? seekingPos : displayPos;
  const progressPct = activeDuration > 0
    ? Math.min(100, Math.max(0, (effectivePos / activeDuration) * 100))
    : 0;
  const effectiveVol = localVol !== null ? localVol : snapshot.config.volume;
  const volPercent = Math.round(Math.min(1, Math.max(0, effectiveVol)) * 100);
  const isVideoStage = !isExternalActive && np?.effective_mode === "video_stage";
  const currentAutoPlay: AutoPlayMode = snapshot.config.diange?.auto_play_mode ?? "auto_all";

  return (
    <div className="flex flex-col gap-3.5 px-4 pb-6 pt-3">
      {/* Main Vinyl / Stage Card */}
      <section className="relative overflow-hidden rounded-[26px] border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] p-4 shadow-lg">
        {/* Ambient blurred cover wash */}
        {activeCover && (
          <div
            className="pointer-events-none absolute -inset-6 opacity-25 blur-3xl transition-opacity duration-500"
            style={{
              backgroundImage: `url("${activeCover}")`,
              backgroundSize: "cover",
              backgroundPosition: "center",
            }}
          />
        )}

        <div className="relative z-10 flex items-center gap-4">
          {/* Album Art / Spinning Disc */}
          <div className="relative h-24 w-24 shrink-0 overflow-hidden rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] shadow-md">
            {activeCover ? (
              <img
                src={activeCover}
                alt={activeTitle}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-[var(--canto-ink-muted)]">
                <Disc3 className={`h-10 w-10 ${activePlaying ? "animate-spin" : ""}`} style={{ animationDuration: "9s" }} />
              </div>
            )}
            {isVideoStage && (
              <span className="absolute bottom-1.5 right-1.5 inline-flex items-center gap-1 rounded-md bg-black/75 px-1.5 py-0.5 text-[10px] font-medium text-sky-300 backdrop-blur">
                <Film className="h-2.5 w-2.5" />
                视频
              </span>
            )}
          </div>

          {/* Track Metadata */}
          <div className="min-w-0 flex-1">
            <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
              {badge && (
                <span className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${badge.color}`}>
                  {badge.label}
                </span>
              )}
              {priorityBadge && (
                <span className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] ${priorityBadge.className}`}>
                  {priorityBadge.shortLabel}
                </span>
              )}
              {isExternalActive && (
                <span className="inline-flex items-center rounded-md border border-cyan-400/35 bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-medium text-cyan-200">
                  外源接管中
                </span>
              )}
            </div>
            <h1 className="truncate text-[18px] font-semibold leading-tight tracking-tight text-[var(--canto-ink-primary)]">
              {activeTitle}
            </h1>
            <p className="mt-0.5 truncate text-[13px] text-[var(--canto-ink-secondary)]">
              {activeArtist}
            </p>
            {!isExternalActive && np?.item.requester.name && (
              <p className="mt-1.5 truncate text-[11px] text-[var(--canto-ink-muted)]">
                点歌观众 · <span className="text-[var(--canto-ink-secondary)]">{np.item.requester.name}</span>
                {np.item.is_album && np.item.album_request_title ? ` · 专辑「${np.item.album_request_title}」` : ""}
              </p>
            )}
          </div>
        </div>

        {/* Clickable Live Teleprompter Strip */}
        <button
          type="button"
          onClick={() => {
            haptic(10);
            onOpenTeleprompter();
          }}
          className="relative z-10 mt-4 flex w-full items-center justify-between gap-3 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)]/85 px-3.5 py-2.5 text-left transition active:scale-[0.99]"
        >
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-[0.14em] text-[var(--canto-accent)]">
              <Sparkles className="h-3 w-3" />
              <span>无线提词台</span>
              {rttMs !== null && (
                <span className="canto-mono rounded bg-[var(--canto-surface-1)] px-1.5 py-0.5 text-[9px] text-[var(--canto-ink-muted)]">
                  {rttMs}ms
                </span>
              )}
            </div>
            <p className="mt-1 truncate text-[14px] font-medium text-[var(--canto-ink-primary)]">
              {currentLyricText || (activeTrackKey ? "♪ 间奏 / 等待歌词同步..." : "点击打开全屏横屏提词台")}
            </p>
            {nextLyricText && (
              <p className="mt-0.5 truncate text-[11px] text-[var(--canto-ink-muted)]">
                下一句：{nextLyricText}
              </p>
            )}
          </div>
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] text-[var(--canto-ink-secondary)]">
            <Maximize2 className="h-4 w-4" />
          </div>
        </button>

        {/* Seek Scrubber */}
        <div className="relative z-10 mt-4">
          <div className="relative flex h-6 items-center">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--canto-surface-2)]">
              <div
                className="h-full rounded-full bg-[var(--canto-accent)] transition-[width] duration-75"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <input
              type="range"
              aria-label="播放进度"
              min={0}
              max={Math.max(1, activeDuration)}
              step={0.5}
              disabled={isExternalActive || !np || activeDuration <= 0}
              value={Math.min(Math.max(0, effectivePos), Math.max(1, activeDuration))}
              onChange={(e) => setSeekingPos(Number(e.target.value))}
              onPointerUp={(e) => {
                const target = Number((e.target as HTMLInputElement).value);
                setSeekingPos(null);
                if (!isExternalActive && np) {
                  haptic(8);
                  sendCmd({ cmd: "seek", secs: target });
                }
              }}
              onTouchEnd={() => {
                if (seekingPos !== null && !isExternalActive && np) {
                  haptic(8);
                  sendCmd({ cmd: "seek", secs: seekingPos });
                }
                setSeekingPos(null);
              }}
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
            />
          </div>
          <div className="canto-mono flex items-center justify-between text-[11px] text-[var(--canto-ink-muted)]">
            <span>{formatTime(effectivePos)}</span>
            <span>{formatTime(activeDuration)}</span>
          </div>
        </div>

        {/* Transport Controls */}
        <div className="relative z-10 mt-3 flex items-center justify-center gap-4">
          <button
            type="button"
            onClick={() => {
              haptic(10);
              sendCmd({ cmd: "stop" });
            }}
            aria-label="停止播放"
            className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] text-[var(--canto-ink-secondary)] transition active:scale-95"
          >
            <Square className="h-4 w-4 fill-current" />
          </button>

          <button
            type="button"
            onClick={() => {
              haptic(12);
              sendCmd({ cmd: "toggle_pause" });
            }}
            aria-label={snapshot.status === "playing" ? "暂停" : "播放"}
            className="flex h-16 w-16 items-center justify-center rounded-full bg-[var(--canto-accent)] text-[#090b0e] shadow-lg transition active:scale-95"
          >
            {snapshot.status === "playing" ? (
              <Pause className="h-7 w-7 fill-current" />
            ) : (
              <Play className="ml-0.5 h-7 w-7 fill-current" />
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              haptic(10);
              sendCmd({ cmd: "play_next" });
            }}
            aria-label="切歌"
            className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] text-[var(--canto-ink-primary)] transition active:scale-95"
          >
            <SkipForward className="h-5 w-5" />
          </button>
        </div>

        {/* BV Video Sync Action when playing video */}
        {isVideoStage && (
          <div className="relative z-10 mt-3 flex justify-center">
            <button
              type="button"
              onClick={() => {
                haptic(10);
                sendCmd({ cmd: "resync_video" });
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-sky-400/40 bg-sky-500/15 px-3.5 py-1.5 text-[12px] font-medium text-sky-200 transition active:scale-95"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>立即校准视频音画</span>
            </button>
          </div>
        )}
      </section>

      {/* Volume Fader Card */}
      <section className="rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] px-4 py-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => {
              haptic(8);
              sendCmd({ cmd: "set_muted", muted: !snapshot.config.muted });
            }}
            aria-label={snapshot.config.muted ? "取消静音" : "静音"}
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition active:scale-95 ${
              snapshot.config.muted
                ? "border-rose-400/40 bg-rose-500/15 text-rose-300"
                : "border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] text-[var(--canto-ink-primary)]"
            }`}
          >
            {snapshot.config.muted ? (
              <VolumeX className="h-4.5 w-4.5" />
            ) : (
              <Volume2 className="h-4.5 w-4.5" />
            )}
          </button>

          <div className="relative flex flex-1 items-center">
            <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--canto-surface-2)]">
              <div
                className={`h-full rounded-full transition-[width] duration-75 ${
                  snapshot.config.muted ? "bg-rose-400/50" : "bg-[var(--canto-accent)]"
                }`}
                style={{ width: `${volPercent}%` }}
              />
            </div>
            <input
              type="range"
              aria-label="音量"
              min={0}
              max={1}
              step={0.02}
              value={effectiveVol}
              onChange={(e) => {
                const v = Number(e.target.value);
                setLocalVol(v);
                sendCmd({ cmd: "set_volume", volume: v });
              }}
              onPointerUp={() => setLocalVol(null)}
              onTouchEnd={() => setLocalVol(null)}
              className="absolute inset-0 h-8 w-full cursor-pointer opacity-0"
            />
          </div>

          <span className="canto-mono w-10 text-right text-[12px] font-medium text-[var(--canto-ink-secondary)]">
            {snapshot.config.muted ? "静音" : `${volPercent}%`}
          </span>
        </div>
      </section>

      {/* Play Order & Auto-Play Mode */}
      <section className="grid grid-cols-1 gap-3 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] p-3.5">
        <div>
          <div className="mb-2 flex items-center justify-between text-[11px] text-[var(--canto-ink-muted)]">
            <span>闲时轮播顺序</span>
            <span className="canto-mono">待播 {snapshot.queue.length} 首</span>
          </div>
          <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-[var(--canto-surface-2)] p-1">
            {ORDER_MODES.map((m) => {
              const active = snapshot.config.play_order_mode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    haptic(6);
                    sendCmd({ cmd: "set_order_mode", mode: m.id });
                  }}
                  className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-[12px] font-medium transition ${
                    active
                      ? "bg-[var(--canto-surface-1)] text-[var(--canto-ink-primary)] shadow-sm"
                      : "text-[var(--canto-ink-muted)]"
                  }`}
                >
                  {m.icon}
                  <span>{m.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between text-[11px] text-[var(--canto-ink-muted)]">
            <span>点歌自动放行策略</span>
            <span>{snapshot.config.global_video_enabled ? "视频已开" : "视频已关"}</span>
          </div>
          <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-[var(--canto-surface-2)] p-1">
            {AUTO_PLAY_MODES.map((m) => {
              const active = currentAutoPlay === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    haptic(6);
                    sendCmd({ cmd: "set_auto_play_mode", mode: m.id });
                  }}
                  className={`rounded-lg py-2 text-[12px] font-medium transition ${
                    active
                      ? "bg-[var(--canto-surface-1)] text-[var(--canto-ink-primary)] shadow-sm"
                      : "text-[var(--canto-ink-muted)]"
                  }`}
                >
                  {m.label}
                </button>
              );
            })}
          </div>
        </div>
      </section>
    </div>
  );
};
