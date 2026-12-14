import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Disc3,
  Film,
  ListMusic,
  Maximize2,
  MessageSquareText,
  Pause,
  Play,
  RefreshCw,
  Repeat,
  Repeat1,
  RotateCcw,
  Shuffle,
  SkipForward,
  Sliders,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
} from "lucide-react";
import type { AutoPlayMode, PlayOrderMode, StageSnapshot } from "../../types";
import { formatTime, getAutoPlayMode, getPriorityBadge, providerBadge } from "../../types";
import {
  advanceClockFrame,
  createSyncClockState,
  ingestClockTick,
} from "../../utils/lyricSyncClock";
import { resolveRemoteCoverUrl } from "../../remote/useRemoteSession";
import type { RemoteSpectrumFeed } from "../../remote/useRemoteSpectrum";
import { hapticCommit, hapticTick } from "../../remote/remotePhysics";
import { RemotePocketCase } from "./RemotePocketCase";
import { RemoteVuMeter } from "./RemoteVuMeter";
import { StudioFader } from "./StudioFader";
import { RemoteStageQueueSubView } from "./RemoteStageQueueSubView";
import { RemoteStagePatchbaySubView } from "./RemoteStagePatchbaySubView";

interface RemoteStageTabProps {
  snapshot: StageSnapshot;
  serverClockOffsetMs: number;
  rttMs: number | null;
  spectrumFeed: RemoteSpectrumFeed;
  ecoMode: boolean;
  sendCmd: (payload: Record<string, unknown>) => boolean;
  remoteFetch: <T = unknown>(path: string, init?: RequestInit) => Promise<T>;
  refreshSnapshot: () => Promise<void>;
  patchSnapshot: (updater: (prev: StageSnapshot) => StageSnapshot) => void;
  onToast: (level: "info" | "success" | "warning" | "error", title: string, detail?: string) => void;
  onOpenTeleprompter: () => void;
}

type StageSubTab = "main" | "queue" | "teletype" | "patchbay";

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

const VIDEO_RATES = [0.75, 1.0, 1.25, 1.5, 2.0];
const VIDEO_QUALITIES = ["360p", "480p", "720p", "1080p"];

export const RemoteStageTab: React.FC<RemoteStageTabProps> = ({
  snapshot,
  serverClockOffsetMs,
  rttMs,
  spectrumFeed,
  ecoMode,
  sendCmd,
  remoteFetch,
  refreshSnapshot,
  patchSnapshot,
  onToast,
  onOpenTeleprompter,
}) => {
  const [subTab, setSubTab] = useState<StageSubTab>("main");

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
  const effectiveVol = localVol !== null ? localVol : snapshot.config.volume;
  const volPercent = Math.round(Math.min(1, Math.max(0, effectiveVol)) * 100);
  const isVideoStage = !isExternalActive && np?.effective_mode === "video_stage";
  const currentAutoPlay: AutoPlayMode = getAutoPlayMode(snapshot.config.diange);
  const currentVideoRate = snapshot.config.video_playback_rate ?? 1.0;
  const currentVideoQuality = snapshot.config.video_quality ?? "720p";
  const externalKind: "we_sing" | "gsmtc" | null = isExternalActive
    ? stage?.source === "we_sing"
      ? "we_sing"
      : "gsmtc"
    : null;
  const spineCode = isExternalActive
    ? stage?.source === "we_sing"
      ? "EXT // K歌"
      : "EXT // LIVE"
    : activeTrackKey
      ? "CANTO // NOW"
      : "CANTO // IDLE";

  const handleSetVideoRate = async (rate: number) => {
    hapticTick();
    try {
      await remoteFetch("/api/player/video_rate", {
        method: "POST",
        body: JSON.stringify({ rate }),
      });
      onToast("info", `视频倍速已切换为 ${rate}x`);
    } catch (e) {
      onToast("error", "设置视频倍速失败", e instanceof Error ? e.message : String(e));
    }
  };

  const handleSetVideoQuality = async (quality: string) => {
    hapticTick();
    try {
      await remoteFetch("/api/player/video_quality", {
        method: "POST",
        body: JSON.stringify({ quality }),
      });
      onToast("info", `视频清晰度已切换为 ${quality}`);
    } catch (e) {
      onToast("error", "切换清晰度失败", e instanceof Error ? e.message : String(e));
    }
  };

  const handleResetDevPrio = async () => {
    try {
      await remoteFetch("/api/developer/reset_priority", { method: "POST" });
      onToast("info", "已恢复默认优先度档位");
      void refreshSnapshot();
    } catch (e) {
      onToast("error", "重置优先度失败", e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="flex flex-col gap-3 px-4 pb-28 pt-3">
      {/* 01 Soundstage 4-Channel Segmented Bar */}
      <div className="grid grid-cols-4 gap-1 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)]/88 p-1 backdrop-blur-xl">
        {(
          [
            { id: "main", label: "主控", icon: <Disc3 className="h-3.5 w-3.5" /> },
            {
              id: "queue",
              label: `队列${snapshot.queue.length > 0 ? ` ${snapshot.queue.length}` : ""}`,
              icon: <ListMusic className="h-3.5 w-3.5" />,
            },
            {
              id: "teletype",
              label: `电传${snapshot.recent_danmaku.length > 0 ? ` ${snapshot.recent_danmaku.length}` : ""}`,
              icon: <MessageSquareText className="h-3.5 w-3.5" />,
            },
            { id: "patchbay", label: "跳线", icon: <Sliders className="h-3.5 w-3.5" /> },
          ] as { id: StageSubTab; label: string; icon: React.ReactNode }[]
        ).map((t) => {
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                hapticTick();
                setSubTab(t.id);
              }}
              className={`flex items-center justify-center gap-1 rounded-xl py-2 text-[11px] font-semibold transition-all duration-200 active:scale-95 ${
                active
                  ? "bg-[var(--canto-accent)] text-[var(--canto-text-on-accent)] shadow-sm"
                  : "text-[var(--canto-ink-secondary)]"
              }`}
            >
              {t.icon}
              <span className="truncate">{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* Subview: Queue / Album / History */}
      {subTab === "queue" && (
        <RemoteStageQueueSubView
          snapshot={snapshot}
          ecoMode={ecoMode}
          remoteFetch={remoteFetch}
          refreshSnapshot={refreshSnapshot}
          patchSnapshot={patchSnapshot}
          onToast={onToast}
        />
      )}

      {/* Subview: Teletype / Patchbay */}
      {(subTab === "teletype" || subTab === "patchbay") && (
        <RemoteStagePatchbaySubView
          mode={subTab}
          snapshot={snapshot}
          ecoMode={ecoMode}
          sendCmd={sendCmd}
          remoteFetch={remoteFetch}
          refreshSnapshot={refreshSnapshot}
          onToast={onToast}
        />
      )}

      {/* Subview: Main Soundstage Pocket Vinyl Console */}
      {subTab === "main" && (
        <div className="flex flex-col gap-3">
          {/* Developer Priority Override Banner */}
          {snapshot.developer_priority_override && (
            <div className="flex items-center justify-between gap-2 rounded-2xl border border-violet-400/40 bg-violet-500/12 px-3.5 py-2 text-[12px] text-violet-200 backdrop-blur-md">
              <span>当前开发者优先度覆盖：{snapshot.developer_priority_override}</span>
              <button
                type="button"
                onClick={() => void handleResetDevPrio()}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-violet-400/45 px-2 py-1 text-[11px] font-medium active:scale-95"
              >
                <RotateCcw className="h-3 w-3" />
                重置
              </button>
            </div>
          )}

          {/* Hero Pocket Vinyl Song-Box Console */}
          <section className="relative overflow-hidden rounded-[28px] border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)]/86 p-4 shadow-[0_20px_56px_rgba(0,0,0,0.28)] backdrop-blur-xl">
            {/* Subtle Architectural Top Rule */}
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5">
                {badge && (
                  <span
                    className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${badge.color}`}
                  >
                    {badge.label}
                  </span>
                )}
                {priorityBadge && (
                  <span
                    className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] ${priorityBadge.className}`}
                  >
                    {priorityBadge.shortLabel}
                  </span>
                )}
                {isVideoStage && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-sky-400/35 bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-300">
                    <Film className="h-2.5 w-2.5" />
                    BV 视频
                  </span>
                )}
                {isExternalActive && (
                  <span className="inline-flex items-center rounded-md border border-cyan-400/35 bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-medium text-cyan-300">
                    外源接管中
                  </span>
                )}
                {!badge && !isExternalActive && (
                  <span className="canto-mono text-[10px] uppercase tracking-[0.2em] text-[var(--canto-ink-muted)]">
                    SOUNDSTAGE // STANDBY
                  </span>
                )}
              </div>
              {!isExternalActive && np?.item.requester.name && (
                <span className="max-w-[130px] truncate text-[10.5px] text-[var(--canto-ink-muted)]">
                  点歌 · <strong className="font-medium text-[var(--canto-ink-secondary)]">{np.item.requester.name}</strong>
                </span>
              )}
            </div>

            {/* Centerpiece: Pocket Physical Song-Box + Peeking Spinning Vinyl */}
            <div className="flex flex-col items-center">
              <RemotePocketCase
                coverUrl={activeCover}
                title={activeTitle}
                trackKey={activeTrackKey ?? "idle"}
                spineCode={spineCode}
                isPlaying={activePlaying}
                ecoMode={ecoMode}
                externalKind={externalKind}
                onTap={() => {
                  hapticTick();
                  onOpenTeleprompter();
                }}
              />

              <div key={activeTrackKey ?? "idle"} className="canto-title-unveil mt-2.5 w-full text-center">
                <h1 className="canto-serif truncate text-[20px] font-bold leading-snug tracking-tight text-[var(--canto-ink-primary)]">
                  {activeTitle}
                </h1>
                <p className="mt-0.5 truncate text-[12.5px] text-[var(--canto-ink-secondary)]">
                  {activeArtist}
                  {!isExternalActive && np?.item.is_album && np?.item.album_request_title
                    ? ` · 专辑《${np.item.album_request_title}》`
                    : ""}
                </p>
              </div>
            </div>

            {/* Recessed Obsidian OLED Stereo VU & 22-Band Live Oscilloscope */}
            <div className="mt-3.5">
              <RemoteVuMeter
                spectrumFeed={spectrumFeed}
                isPlaying={activePlaying}
                ecoMode={ecoMode}
                measuredLufs={!isExternalActive ? np?.measured_lufs : null}
              />
            </div>

            {/* Clickable Live Teleprompter Ticker Strip */}
            <button
              type="button"
              onClick={() => {
                hapticCommit();
                onOpenTeleprompter();
              }}
              className="mt-3 flex w-full items-center justify-between gap-3 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)]/85 px-3.5 py-2.5 text-left transition-transform duration-150 active:scale-[0.98]"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--canto-accent)]">
                  <Sparkles className="h-3 w-3" />
                  <span>无线提词台</span>
                  {rttMs !== null && (
                    <span className="canto-mono rounded bg-[var(--canto-surface-1)] px-1.5 py-0.5 text-[9px] text-[var(--canto-ink-muted)]">
                      {rttMs}ms
                    </span>
                  )}
                </div>
                <p className="mt-1 truncate text-[14px] font-semibold text-[var(--canto-ink-primary)]">
                  {currentLyricText ||
                    (activeTrackKey ? "♪ 间奏 / 等待歌词同步..." : "轻点打开全屏弹簧流光提词台")}
                </p>
                {nextLyricText && (
                  <p className="mt-0.5 truncate text-[11px] text-[var(--canto-ink-muted)]">
                    下一句：{nextLyricText}
                  </p>
                )}
              </div>
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] text-[var(--canto-accent)]">
                <Maximize2 className="h-4 w-4" />
              </div>
            </button>

            {/* Engraved StudioFader Seek Scrubber */}
            <div className="mt-3">
              <StudioFader
                ariaLabel="播放进度"
                compact
                min={0}
                max={Math.max(1, activeDuration)}
                step={0.5}
                value={Math.min(Math.max(0, effectivePos), Math.max(1, activeDuration))}
                disabled={isExternalActive || !np || activeDuration <= 0}
                tickCount={13}
                formatValue={(v) => formatTime(v)}
                onChange={(v) => setSeekingPos(v)}
                onCommit={(target) => {
                  setSeekingPos(null);
                  if (!isExternalActive && np) {
                    hapticCommit();
                    sendCmd({ cmd: "seek", secs: target });
                  }
                }}
              />
              <div className="canto-mono mt-0.5 flex items-center justify-between text-[10.5px] text-[var(--canto-ink-muted)]">
                <span>{formatTime(effectivePos)}</span>
                <span>{formatTime(activeDuration)}</span>
              </div>
            </div>

            {/* Tactile Transport Core */}
            <div className="mt-3 flex items-center justify-center gap-5">
              <button
                type="button"
                onClick={() => {
                  hapticTick();
                  sendCmd({ cmd: "stop" });
                }}
                aria-label="停止播放"
                className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] text-[var(--canto-ink-secondary)] shadow-sm transition-transform duration-150 active:scale-90"
              >
                <Square className="h-4 w-4 fill-current" />
              </button>

              <button
                type="button"
                onClick={() => {
                  hapticCommit();
                  sendCmd({ cmd: "toggle_pause" });
                }}
                aria-label={snapshot.status === "playing" ? "暂停" : "播放"}
                className="relative flex h-16 w-16 items-center justify-center rounded-full bg-[var(--canto-accent)] text-[var(--canto-text-on-accent)] shadow-[0_10px_28px_rgba(223,176,91,0.38)] transition-transform duration-150 focus:outline-none active:scale-90"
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
                  hapticTick();
                  sendCmd({ cmd: "play_next" });
                }}
                aria-label="切歌"
                className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] text-[var(--canto-ink-primary)] shadow-sm transition-transform duration-150 active:scale-90"
              >
                <SkipForward className="h-5 w-5" />
              </button>
            </div>

            {/* BV Video Speed / Quality / Resync Deck */}
            {isVideoStage && (
              <div className="mt-4 space-y-2.5 rounded-2xl border border-sky-400/30 bg-sky-500/8 p-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-sky-300">BV 视频银幕精调</span>
                  <button
                    type="button"
                    onClick={() => {
                      hapticCommit();
                      sendCmd({ cmd: "resync_video" });
                      onToast("info", "已触发视频音画重对齐");
                    }}
                    className="inline-flex items-center gap-1 rounded-full border border-sky-400/45 bg-sky-500/15 px-2.5 py-1 text-[11px] font-medium text-sky-300 active:scale-95"
                  >
                    <RefreshCw className="h-3 w-3" />
                    <span>校准音画</span>
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  <span className="shrink-0 text-[10px] text-[var(--canto-ink-muted)]">倍速</span>
                  <div className="grid flex-1 grid-cols-5 gap-1">
                    {VIDEO_RATES.map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => void handleSetVideoRate(r)}
                        className={`canto-mono rounded-lg py-1 text-[10.5px] font-medium transition active:scale-95 ${
                          Math.abs(currentVideoRate - r) < 0.05
                            ? "bg-sky-400 text-[#090b0e]"
                            : "border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] text-[var(--canto-ink-secondary)]"
                        }`}
                      >
                        {r}x
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  <span className="shrink-0 text-[10px] text-[var(--canto-ink-muted)]">画质</span>
                  <div className="grid flex-1 grid-cols-4 gap-1">
                    {VIDEO_QUALITIES.map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => void handleSetVideoQuality(q)}
                        className={`canto-mono rounded-lg py-1 text-[10.5px] font-medium transition active:scale-95 ${
                          currentVideoQuality === q
                            ? "bg-sky-400 text-[#090b0e]"
                            : "border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] text-[var(--canto-ink-secondary)]"
                        }`}
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* Master Volume Engraved StudioFader Card */}
          <section className="rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)]/86 px-3.5 py-2.5 backdrop-blur-xl">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  hapticTick();
                  sendCmd({ cmd: "set_muted", muted: !snapshot.config.muted });
                }}
                aria-label={snapshot.config.muted ? "取消静音" : "静音"}
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition active:scale-90 ${
                  snapshot.config.muted
                    ? "border-rose-400/45 bg-rose-500/15 text-rose-400"
                    : "border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] text-[var(--canto-ink-primary)]"
                }`}
              >
                {snapshot.config.muted ? (
                  <VolumeX className="h-4.5 w-4.5" />
                ) : (
                  <Volume2 className="h-4.5 w-4.5" />
                )}
              </button>

              <div className="min-w-0 flex-1">
                <StudioFader
                  ariaLabel="主输出音量"
                  min={0}
                  max={1}
                  step={0.01}
                  value={effectiveVol}
                  detents={[0, 0.5, 1]}
                  defaultValue={0.5}
                  tickCount={11}
                  accentColor={snapshot.config.muted ? "#fb7185" : undefined}
                  formatValue={(v) => `${Math.round(v * 100)}%`}
                  onChange={(v) => {
                    setLocalVol(v);
                    sendCmd({ cmd: "set_volume", volume: v });
                  }}
                  onCommit={(v) => {
                    setLocalVol(null);
                    sendCmd({ cmd: "set_volume", volume: v });
                  }}
                />
              </div>

              <span className="canto-mono w-10 shrink-0 text-right text-[12px] font-semibold text-[var(--canto-ink-secondary)]">
                {snapshot.config.muted ? "静音" : `${volPercent}%`}
              </span>
            </div>
          </section>

          {/* Play Order & Auto-Play Policy Rack */}
          <section className="grid grid-cols-1 gap-3 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)]/86 p-3.5 backdrop-blur-xl">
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
                        hapticTick();
                        sendCmd({ cmd: "set_order_mode", mode: m.id });
                      }}
                      className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-[12px] font-medium transition active:scale-95 ${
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
                        hapticTick();
                        sendCmd({ cmd: "set_auto_play_mode", mode: m.id });
                      }}
                      className={`rounded-lg py-2 text-[12px] font-medium transition active:scale-95 ${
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
      )}
    </div>
  );
};
