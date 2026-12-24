import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Disc3,
  Film,
  ListMusic,
  Loader2,
  Maximize2,
  MessageSquareText,
  Minus,
  Music2,
  Pause,
  Play,
  Plus,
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
import type {
  AutoPlayMode,
  CompositePlane,
  LyricLine,
  PlayOrderMode,
  StageSnapshot,
} from "../../types";
import {
  effectiveIncludeEffectLyrics,
  formatTime,
  getAutoPlayMode,
  getPriorityBadge,
  providerBadge,
  resolveCompositePlaneAssignments,
} from "../../types";
import {
  advanceClockFrame,
  createSyncClockState,
  ingestClockTick,
} from "../../utils/lyricSyncClock";
import {
  resolveRemoteCoverUrl,
  type RemoteClockFeed,
} from "../../remote/useRemoteSession";
import type { RemoteSpectrumFeed } from "../../remote/useRemoteSpectrum";
import { hapticCommit, hapticTick } from "../../remote/remotePhysics";
import { RemotePocketCase } from "./RemotePocketCase";
import { RemoteVuMeter } from "./RemoteVuMeter";
import { StudioFader } from "./StudioFader";

const RemoteStageQueueSubView = React.lazy(() =>
  import("./RemoteStageQueueSubView").then((m) => ({ default: m.RemoteStageQueueSubView })),
);
const RemoteStagePatchbaySubView = React.lazy(() =>
  import("./RemoteStagePatchbaySubView").then((m) => ({
    default: m.RemoteStagePatchbaySubView,
  })),
);

interface RemoteStageTabProps {
  snapshot: StageSnapshot;
  clockFeed: RemoteClockFeed;
  serverClockOffsetMs: number;
  rttMs: number | null;
  spectrumFeed: RemoteSpectrumFeed;
  ecoMode: boolean;
  isActive?: boolean;
  suspended?: boolean;
  sendCmd: (payload: Record<string, unknown>) => boolean;
  remoteFetch: <T = unknown>(path: string, init?: RequestInit) => Promise<T>;
  refreshSnapshot: (force?: boolean) => Promise<void>;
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
const VOLUME_DETENTS = [0, 0.5, 1];

function findStageLyricSnippet(
  lines: LyricLine[],
  lyricTime: number,
): { now: string; next: string } {
  if (!lines.length || !Number.isFinite(lyricTime)) {
    return { now: "", next: "" };
  }
  let lo = 0;
  let hi = lines.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const w0 = lines[mid].words?.[0];
    const start = w0 && Number.isFinite(w0.start) && w0.start >= 0 ? Math.min(w0.start, lines[mid].time) : lines[mid].time;
    if (start <= lyricTime) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  const idx = lo > 0 ? lo - 1 : -1;
  let nowText = "";
  if (idx >= 0 && idx < lines.length) {
    nowText = lines[idx].text.trim();
  }
  let nextText = "";
  for (let i = Math.max(0, idx + 1); i < lines.length; i++) {
    const t = lines[i].text.trim();
    if (t) {
      nextText = t;
      break;
    }
  }
  return { now: nowText, next: nextText };
}

export const RemoteStageTab: React.FC<RemoteStageTabProps> = React.memo(({
  snapshot,
  clockFeed,
  serverClockOffsetMs,
  rttMs,
  spectrumFeed,
  ecoMode,
  isActive = true,
  suspended = false,
  sendCmd,
  remoteFetch,
  refreshSnapshot,
  patchSnapshot,
  onToast,
  onOpenTeleprompter,
}) => {
  const [subTab, setSubTab] = useState<StageSubTab>("main");
  const [busyQuality, setBusyQuality] = useState(false);
  const [busyRate, setBusyRate] = useState(false);

  const np = snapshot.now_playing ?? null;
  const stage = snapshot.stage_output ?? null;
  const isExternalActive = Boolean(stage && stage.source !== "internal");
  const isLoading = !isExternalActive && snapshot.status === "loading";
  const mainVisible = isActive && !suspended && subTab === "main";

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

  const primaryLines = useMemo(() => {
    const list = isExternalActive ? stage?.lyrics ?? [] : np?.lyrics ?? [];
    const primary = list.find(
      (t) => t.lang !== "trans" && t.lang !== "roma" && t.lines.length > 0,
    );
    return primary?.lines ?? [];
  }, [isExternalActive, stage?.lyrics, np?.lyrics]);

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
    ? getPriorityBadge(np.item.priority, np.item.sc_price_cny, np.item.requester)
    : null;

  // Smooth local playback position interpolation driven by zero-re-render clockFeed
  const clockRef = useRef(createSyncClockState());
  const clockOffsetRef = useRef(serverClockOffsetMs);
  clockOffsetRef.current = serverClockOffsetMs;
  const [displayPos, setDisplayPos] = useState(activePosition);
  const [liveTickLyric, setLiveTickLyric] = useState<{ now: string; next: string }>({
    now: "",
    next: "",
  });
  const [seekingPos, setSeekingPos] = useState<number | null>(null);
  const [localVol, setLocalVol] = useState<number | null>(null);
  const [localVideoVol, setLocalVideoVol] = useState<number | null>(null);
  const volReleaseTimerRef = useRef<number | null>(null);
  const videoVolReleaseTimerRef = useRef<number | null>(null);
  const seekReleaseTimerRef = useRef<number | null>(null);
  const pendingSeekRef = useRef<{
    trackKey: string | null;
    targetSecs: number;
    committedPerfMs: number;
    wasPlaying: boolean;
    rate: number;
    isVideo: boolean;
  } | null>(null);
  const lastVolSentAtRef = useRef<number>(0);
  const lastVideoVolSentAtRef = useRef<number>(0);

  useEffect(() => {
    return () => {
      if (volReleaseTimerRef.current !== null) window.clearTimeout(volReleaseTimerRef.current);
      if (videoVolReleaseTimerRef.current !== null)
        window.clearTimeout(videoVolReleaseTimerRef.current);
      if (seekReleaseTimerRef.current !== null) window.clearTimeout(seekReleaseTimerRef.current);
    };
  }, []);

  // Re-anchor clock when structural snapshot track/status changes — ALWAYS prefer fresher clockFeed
  // for the active track so periodic NTP offset updates or theme/config changes NEVER rewind to 0:00!
  useEffect(() => {
    if (pendingSeekRef.current && pendingSeekRef.current.trackKey !== activeTrackKey) {
      pendingSeekRef.current = null;
      if (seekReleaseTimerRef.current !== null) {
        window.clearTimeout(seekReleaseTimerRef.current);
        seekReleaseTimerRef.current = null;
      }
      setSeekingPos(null);
    }
    const latest = clockFeed.getLatest();
    const useFeed = Boolean(latest && latest.trackKey === activeTrackKey);
    const seedPos = useFeed ? latest!.positionSecs : activePosition;
    const seedPosAt = useFeed ? latest!.positionAtMs : activePositionAt;
    const seedDur = useFeed && latest!.durationSecs > 0 ? latest!.durationSecs : activeDuration;
    const seedPlaying = useFeed ? latest!.status === "playing" : activePlaying;
    const seedRate = useFeed ? latest!.playbackRate : activeRate;
    const ps = pendingSeekRef.current;
    if (ps && ps.trackKey === activeTrackKey) {
      const elapsedSec = Math.max(0, (performance.now() - ps.committedPerfMs) / 1000);
      const expected = ps.wasPlaying
        ? Math.min(seedDur > 0 ? seedDur : ps.targetSecs + elapsedSec, ps.targetSecs + elapsedSec * ps.rate)
        : ps.targetSecs;
      const minHoldSec = ps.isVideo ? 0.3 : 0.16;
      const behindTol = ps.isVideo ? 0.35 : 0.15;
      const tol = ps.isVideo ? 1.1 : 0.75;
      if (
        elapsedSec < minHoldSec ||
        seedPos + behindTol < ps.targetSecs ||
        Math.abs(seedPos - expected) > tol
      ) {
        return;
      }
      pendingSeekRef.current = null;
      if (seekReleaseTimerRef.current !== null) {
        window.clearTimeout(seekReleaseTimerRef.current);
        seekReleaseTimerRef.current = null;
      }
    }
    const anchored = ingestClockTick(
      clockRef.current,
      {
        trackKey: activeTrackKey,
        positionSecs: seedPos,
        positionAtMs: seedPosAt,
        durationSecs: seedDur,
        playing: seedPlaying,
        rate: seedRate,
      },
      performance.now(),
      Date.now() + clockOffsetRef.current,
    );
    setDisplayPos(anchored);
    const snapNow =
      (useFeed ? latest!.lyricNow?.now?.text : null) ||
      (isExternalActive ? stage?.lyric_now?.now?.text : np?.lyric_now?.now?.text) ||
      "";
    const snapNext =
      (useFeed ? latest!.lyricNow?.next?.[0]?.text : null) ||
      (isExternalActive ? stage?.lyric_now?.next?.[0]?.text : np?.lyric_now?.next?.[0]?.text) ||
      "";
    setLiveTickLyric({ now: snapNow, next: snapNext });
  }, [
    clockFeed,
    activeTrackKey,
    activePosition,
    activePositionAt,
    activeDuration,
    activePlaying,
    activeRate,
    isExternalActive,
    stage?.lyric_now,
    np?.lyric_now,
  ]);

  // Subscribe to 4Hz clockFeed without triggering root App re-renders
  useEffect(() => {
    const applyTick = (tick: NonNullable<ReturnType<RemoteClockFeed["getLatest"]>>) => {
      const ps = pendingSeekRef.current;
      if (ps) {
        if (tick.trackKey !== ps.trackKey) {
          pendingSeekRef.current = null;
          if (seekReleaseTimerRef.current !== null) {
            window.clearTimeout(seekReleaseTimerRef.current);
            seekReleaseTimerRef.current = null;
          }
        } else {
          const elapsedSec = Math.max(0, (performance.now() - ps.committedPerfMs) / 1000);
          const expected = ps.wasPlaying
            ? Math.min(
                tick.durationSecs > 0 ? tick.durationSecs : ps.targetSecs + elapsedSec,
                ps.targetSecs + elapsedSec * ps.rate,
              )
            : ps.targetSecs;
          const minHoldSec = ps.isVideo ? 0.3 : 0.16;
          const behindTol = ps.isVideo ? 0.35 : 0.15;
          const tol = ps.isVideo ? 1.1 : 0.75;
          if (
            elapsedSec < minHoldSec ||
            tick.positionSecs + behindTol < ps.targetSecs ||
            Math.abs(tick.positionSecs - expected) > tol
          ) {
            return;
          }
          pendingSeekRef.current = null;
          if (seekReleaseTimerRef.current !== null) {
            window.clearTimeout(seekReleaseTimerRef.current);
            seekReleaseTimerRef.current = null;
          }
        }
      }
      const anchored = ingestClockTick(
        clockRef.current,
        {
          trackKey: tick.trackKey,
          positionSecs: tick.positionSecs,
          positionAtMs: tick.positionAtMs,
          durationSecs: tick.durationSecs,
          playing: tick.status === "playing",
          rate: tick.playbackRate,
        },
        performance.now(),
        Date.now() + clockOffsetRef.current,
      );
      if (mainVisible) {
        setDisplayPos(anchored);
      }
      const nextNow = tick.lyricNow?.now?.text || "";
      const nextUp = tick.lyricNow?.next?.[0]?.text || "";
      setLiveTickLyric((prev) =>
        prev.now === nextNow && prev.next === nextUp ? prev : { now: nextNow, next: nextUp },
      );
    };
    const latest = clockFeed.getLatest();
    if (latest) {
      applyTick(latest);
    }
    return clockFeed.subscribe(applyTick);
  }, [clockFeed, mainVisible]);

  // Only run 12.5Hz progress interpolation when Stage main panel is visible & actively playing
  useEffect(() => {
    if (!activePlaying || !mainVisible) return;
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
  }, [activePlaying, mainVisible]);

  const activeTrackLyricOffsetMs = isExternalActive
    ? stage?.track_lyric_offset_ms ?? 0
    : np?.track_lyric_offset_ms ?? 0;
  const stageLyricTime =
    displayPos + ((snapshot.config.lyric_offset_ms ?? 0) + activeTrackLyricOffsetMs) / 1000;
  const computedLyric = useMemo(
    () =>
      primaryLines.length > 0
        ? findStageLyricSnippet(primaryLines, stageLyricTime)
        : liveTickLyric,
    [primaryLines, stageLyricTime, liveTickLyric],
  );
  const currentLyricText = computedLyric.now;
  const nextLyricText = computedLyric.next;

  const dispatchCmd = useCallback(
    (payload: Record<string, unknown>): boolean => {
      const ok = sendCmd(payload);
      if (!ok) {
        onToast("warning", "控制通道正在重连，请稍后再试");
      }
      return ok;
    },
    [sendCmd, onToast],
  );

  const effectivePos = seekingPos !== null ? seekingPos : displayPos;
  const effectiveVol = localVol !== null ? localVol : snapshot.config.volume;
  const volPercent = Math.round(Math.min(1, Math.max(0, effectiveVol)) * 100);
  const effectiveVideoVol =
    localVideoVol !== null ? localVideoVol : (snapshot.config.video_volume ?? snapshot.config.volume);
  const videoVolPercent = Math.round(Math.min(1, Math.max(0, effectiveVideoVol)) * 100);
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
    if (busyRate) return;
    hapticTick();
    setBusyRate(true);
    try {
      await remoteFetch("/api/player/video_rate", {
        method: "POST",
        body: JSON.stringify({ rate }),
      });
      onToast("info", `视频倍速已切换为 ${rate}x`);
    } catch (e) {
      onToast("error", "设置视频倍速失败", e instanceof Error ? e.message : String(e));
    } finally {
      setBusyRate(false);
    }
  };

  const handleSetVideoQuality = async (quality: string) => {
    if (busyQuality) return;
    hapticTick();
    setBusyQuality(true);
    try {
      await remoteFetch("/api/player/video_quality", {
        method: "POST",
        body: JSON.stringify({ quality }),
      });
      onToast("info", `视频清晰度已切换为 ${quality}`);
    } catch (e) {
      onToast("error", "切换清晰度失败", e instanceof Error ? e.message : String(e));
    } finally {
      setBusyQuality(false);
    }
  };

  const handleResetDevPrio = async () => {
    try {
      await remoteFetch("/api/developer/reset_priority", { method: "POST" });
      onToast("info", "已恢复默认优先度档位");
      void refreshSnapshot(true);
    } catch (e) {
      onToast("error", "重置优先度失败", e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="flex flex-col gap-3 px-4 pb-28 pt-3 [@media(max-height:700px)]:gap-2 [@media(max-height:700px)]:pt-2">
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
        <Suspense fallback={null}>
          <RemoteStageQueueSubView
            snapshot={snapshot}
            ecoMode={ecoMode}
            remoteFetch={remoteFetch}
            refreshSnapshot={refreshSnapshot}
            patchSnapshot={patchSnapshot}
            onToast={onToast}
          />
        </Suspense>
      )}

      {/* Subview: Teletype / Patchbay */}
      {(subTab === "teletype" || subTab === "patchbay") && (
        <Suspense fallback={null}>
          <RemoteStagePatchbaySubView
            mode={subTab}
            snapshot={snapshot}
            ecoMode={ecoMode}
            sendCmd={sendCmd}
            remoteFetch={remoteFetch}
            refreshSnapshot={refreshSnapshot}
            onToast={onToast}
          />
        </Suspense>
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
          <section className="relative overflow-hidden rounded-[28px] border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)]/86 p-4 shadow-[0_20px_56px_rgba(0,0,0,0.28)] backdrop-blur-xl [@media(max-height:700px)]:rounded-[24px] [@media(max-height:700px)]:p-3">
            {/* Subtle Architectural Top Rule */}
            <div className="mb-3 flex items-center justify-between gap-2 [@media(max-height:700px)]:mb-1.5">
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
                isLoading={isLoading}
                ecoMode={ecoMode}
                externalKind={externalKind}
                onTap={() => {
                  hapticTick();
                  onOpenTeleprompter();
                }}
              />

              <div key={activeTrackKey ?? "idle"} className="canto-title-unveil mt-2.5 w-full text-center [@media(max-height:700px)]:mt-1.5">
                <h1 className="canto-serif truncate text-[20px] font-bold leading-snug tracking-tight text-[var(--canto-ink-primary)] [@media(max-height:700px)]:text-[18px]">
                  {activeTitle}
                </h1>
                <p className="mt-0.5 truncate text-[12.5px] text-[var(--canto-ink-secondary)] [@media(max-height:700px)]:text-[11.5px]">
                  {activeArtist}
                  {!isExternalActive && np?.item.is_album && np?.item.album_request_title
                    ? ` · 专辑《${np.item.album_request_title}》`
                    : ""}
                </p>
              </div>
            </div>

            {/* Recessed Obsidian OLED Stereo VU & 22-Band Live Oscilloscope */}
            <div className="mt-3.5 [@media(max-height:700px)]:mt-2">
              <RemoteVuMeter
                spectrumFeed={spectrumFeed}
                isPlaying={activePlaying}
                ecoMode={ecoMode}
                suspended={!mainVisible}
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
              className="mt-3 flex w-full items-center justify-between gap-3 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)]/85 px-3.5 py-2.5 text-left transition-transform duration-150 active:scale-[0.98] [@media(max-height:700px)]:mt-2 [@media(max-height:700px)]:px-3 [@media(max-height:700px)]:py-2"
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
            <div className="mt-3 [@media(max-height:700px)]:mt-2">
              <StudioFader
                ariaLabel="播放进度"
                compact
                min={0}
                max={Math.max(1, activeDuration)}
                step={0.25}
                value={Math.min(Math.max(0, effectivePos), Math.max(1, activeDuration))}
                disabled={isExternalActive || !np || activeDuration <= 0}
                tickCount={13}
                formatValue={(v) => formatTime(v)}
                onChange={(v) => {
                  pendingSeekRef.current = null;
                  if (seekReleaseTimerRef.current !== null) {
                    window.clearTimeout(seekReleaseTimerRef.current);
                    seekReleaseTimerRef.current = null;
                  }
                  setSeekingPos(v);
                }}
                onCommit={(target) => {
                  if (!isExternalActive && np) {
                    hapticCommit();
                    const nowPerf = performance.now();
                    pendingSeekRef.current = {
                      trackKey: activeTrackKey,
                      targetSecs: target,
                      committedPerfMs: nowPerf,
                      wasPlaying: activePlaying,
                      rate: activeRate,
                      isVideo: isVideoStage,
                    };
                    // Optimistically re-anchor local clock to target so the bar glides forward immediately with zero rollback
                    ingestClockTick(
                      clockRef.current,
                      {
                        trackKey: activeTrackKey,
                        positionSecs: target,
                        positionAtMs: Date.now() + clockOffsetRef.current,
                        durationSecs: activeDuration,
                        playing: activePlaying,
                        rate: activeRate,
                      },
                      nowPerf,
                      Date.now() + clockOffsetRef.current,
                    );
                    setDisplayPos(target);
                    setSeekingPos(null);
                    dispatchCmd({ cmd: "seek", secs: target });
                    if (seekReleaseTimerRef.current !== null) {
                      window.clearTimeout(seekReleaseTimerRef.current);
                    }
                    seekReleaseTimerRef.current = window.setTimeout(
                      () => {
                        pendingSeekRef.current = null;
                        seekReleaseTimerRef.current = null;
                      },
                      isVideoStage ? 2400 : 1400,
                    );
                  } else {
                    pendingSeekRef.current = null;
                    setSeekingPos(null);
                  }
                }}
              />
              <div className="canto-mono mt-0.5 flex items-center justify-between text-[10.5px] text-[var(--canto-ink-muted)]">
                <span>{formatTime(effectivePos)}</span>
                <span>{formatTime(activeDuration)}</span>
              </div>
            </div>

            {/* Tactile Transport Core */}
            <div className="mt-3 flex items-center justify-center gap-5 [@media(max-height:700px)]:mt-1.5 [@media(max-height:700px)]:gap-4">
              <button
                type="button"
                onClick={() => {
                  hapticTick();
                  dispatchCmd({ cmd: "stop" });
                }}
                aria-label="停止播放"
                className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] text-[var(--canto-ink-secondary)] shadow-sm transition-transform duration-150 active:scale-90 [@media(max-height:700px)]:h-11 [@media(max-height:700px)]:w-11"
              >
                <Square className="h-4 w-4 fill-current" />
              </button>

              <button
                type="button"
                onClick={() => {
                  hapticCommit();
                  if (isExternalActive) {
                    onToast("info", "当前由外部播放器接管", "请在原播放器中暂停或恢复播放");
                    return;
                  }
                  dispatchCmd({ cmd: "toggle_pause" });
                }}
                aria-label={isLoading ? "加载中" : activePlaying ? "暂停" : "播放"}
                className="relative flex h-16 w-16 items-center justify-center rounded-full bg-[var(--canto-accent)] text-[var(--canto-text-on-accent)] shadow-[0_10px_28px_rgba(223,176,91,0.38)] transition-transform duration-150 focus:outline-none active:scale-90 [@media(max-height:700px)]:h-13 [@media(max-height:700px)]:w-13"
              >
                {isLoading ? (
                  <Loader2 className="h-7 w-7 animate-spin" />
                ) : activePlaying ? (
                  <Pause className="h-7 w-7 fill-current" />
                ) : (
                  <Play className="ml-0.5 h-7 w-7 fill-current" />
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  hapticTick();
                  dispatchCmd({ cmd: "play_next" });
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
                      if (dispatchCmd({ cmd: "resync_video" })) {
                        onToast("info", "已触发视频音画重对齐");
                      }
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
                        disabled={busyRate}
                        onClick={() => void handleSetVideoRate(r)}
                        className={`canto-mono rounded-lg py-1 text-[10.5px] font-medium transition active:scale-95 disabled:opacity-50 ${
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
                        disabled={busyQuality}
                        onClick={() => void handleSetVideoQuality(q)}
                        className={`canto-mono rounded-lg py-1 text-[10.5px] font-medium transition active:scale-95 disabled:opacity-50 ${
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

          {/* Dual-Channel Independent Volume StudioFader Card (Music + Video) */}
          <section className="space-y-2.5 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)]/86 px-3.5 py-2.5 backdrop-blur-xl">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  hapticTick();
                  dispatchCmd({ cmd: "set_muted", muted: !snapshot.config.muted });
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

              <div className="min-w-0 flex-1 space-y-2">
                {/* Music Channel */}
                <div className="flex items-center gap-2">
                  <span
                    className={`inline-flex w-11 shrink-0 items-center gap-1 text-[10.5px] font-medium ${
                      !isVideoStage
                        ? "text-[var(--canto-accent)]"
                        : "text-[var(--canto-ink-muted)]"
                    }`}
                  >
                    <Music2 className="h-3 w-3 shrink-0" />
                    音乐
                  </span>
                  <div className="min-w-0 flex-1">
                    <StudioFader
                      ariaLabel="音乐输出音量"
                      min={0}
                      max={1}
                      step={0.01}
                      value={effectiveVol}
                      detents={VOLUME_DETENTS}
                      defaultValue={0.5}
                      tickCount={11}
                      accentColor={snapshot.config.muted ? "#fb7185" : undefined}
                      formatValue={(v) => `${Math.round(v * 100)}%`}
                      onChange={(v) => {
                        if (volReleaseTimerRef.current !== null) {
                          window.clearTimeout(volReleaseTimerRef.current);
                          volReleaseTimerRef.current = null;
                        }
                        setLocalVol(v);
                        const now = performance.now();
                        if (now - lastVolSentAtRef.current >= 50) {
                          lastVolSentAtRef.current = now;
                          sendCmd({ cmd: "set_volume", volume: v });
                        }
                      }}
                      onCommit={(v) => {
                        lastVolSentAtRef.current = performance.now();
                        dispatchCmd({ cmd: "set_volume", volume: v });
                        setLocalVol(v);
                        if (volReleaseTimerRef.current !== null) {
                          window.clearTimeout(volReleaseTimerRef.current);
                        }
                        volReleaseTimerRef.current = window.setTimeout(() => {
                          setLocalVol(null);
                          volReleaseTimerRef.current = null;
                        }, 350);
                      }}
                    />
                  </div>
                  <span className="canto-mono w-9 shrink-0 text-right text-[11px] font-semibold text-[var(--canto-ink-secondary)]">
                    {snapshot.config.muted ? "静音" : `${volPercent}%`}
                  </span>
                </div>

                {/* Bilibili Video Channel */}
                <div className="flex items-center gap-2">
                  <span
                    className={`inline-flex w-11 shrink-0 items-center gap-1 text-[10.5px] font-medium ${
                      isVideoStage
                        ? "text-sky-300"
                        : "text-[var(--canto-ink-muted)]"
                    }`}
                  >
                    <Film className="h-3 w-3 shrink-0" />
                    视频
                  </span>
                  <div className="min-w-0 flex-1">
                    <StudioFader
                      ariaLabel="B站视频独立音量"
                      min={0}
                      max={1}
                      step={0.01}
                      value={effectiveVideoVol}
                      detents={VOLUME_DETENTS}
                      defaultValue={0.75}
                      tickCount={11}
                      accentColor={
                        snapshot.config.muted
                          ? "#fb7185"
                          : isVideoStage
                          ? "#38bdf8"
                          : undefined
                      }
                      formatValue={(v) => `${Math.round(v * 100)}%`}
                      onChange={(v) => {
                        if (videoVolReleaseTimerRef.current !== null) {
                          window.clearTimeout(videoVolReleaseTimerRef.current);
                          videoVolReleaseTimerRef.current = null;
                        }
                        setLocalVideoVol(v);
                        const now = performance.now();
                        if (now - lastVideoVolSentAtRef.current >= 50) {
                          lastVideoVolSentAtRef.current = now;
                          sendCmd({ cmd: "set_video_volume", volume: v });
                        }
                      }}
                      onCommit={(v) => {
                        lastVideoVolSentAtRef.current = performance.now();
                        dispatchCmd({ cmd: "set_video_volume", volume: v });
                        setLocalVideoVol(v);
                        if (videoVolReleaseTimerRef.current !== null) {
                          window.clearTimeout(videoVolReleaseTimerRef.current);
                        }
                        videoVolReleaseTimerRef.current = window.setTimeout(() => {
                          setLocalVideoVol(null);
                          videoVolReleaseTimerRef.current = null;
                        }, 350);
                      }}
                    />
                  </div>
                  <span className="canto-mono w-9 shrink-0 text-right text-[11px] font-semibold text-[var(--canto-ink-secondary)]">
                    {snapshot.config.muted ? "静音" : `${videoVolPercent}%`}
                  </span>
                </div>
              </div>
            </div>
          </section>

          {/* Ephemeral Real-Time Key Shift Card (Mobile Singer Console) */}
          {(() => {
            const pitchSemi = snapshot.pitch_semitones ?? 0;
            const pitchFormants = snapshot.pitch_preserve_formants !== false;
            const pitchCap = snapshot.pitch_capability ?? { status: "supported" as const };
            const pitchSupported = pitchCap.status === "supported";
            const pitchReason = pitchCap.status === "unsupported" ? pitchCap.reason : null;
            const sendPitch = (nextSemi: number, nextFormants?: boolean) => {
              if (!pitchSupported) {
                onToast("warning", "当前无法升降调", pitchReason ?? "仅歌匣内置音频模式支持升降调");
                return;
              }
              hapticTick();
              const clamped = Math.max(-6, Math.min(6, nextSemi));
              const pf = nextFormants ?? pitchFormants;
              patchSnapshot((prev) => ({
                ...prev,
                pitch_semitones: clamped,
                pitch_preserve_formants: pf,
              }));
              dispatchCmd({
                cmd: "set_pitch",
                semitones: clamped,
                preserve_formants: pf,
              });
            };
            return (
              <section className="rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)]/86 px-3.5 py-2.5 backdrop-blur-xl">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-semibold text-[var(--canto-ink-primary)]">
                      实时升降调
                    </span>
                    <span className="text-[10px] text-[var(--canto-ink-muted)]">仅本首生效</span>
                  </div>
                  <button
                    type="button"
                    disabled={!pitchSupported}
                    onClick={() => sendPitch(pitchSemi, !pitchFormants)}
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-medium transition active:scale-95 disabled:opacity-40 ${
                      pitchFormants
                        ? "border-[var(--canto-accent)]/45 bg-[var(--canto-accent)]/12 text-[var(--canto-accent)]"
                        : "border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] text-[var(--canto-ink-muted)]"
                    }`}
                  >
                    共振峰保护 {pitchFormants ? "开" : "关"}
                  </button>
                </div>

                {!pitchSupported ? (
                  <p className="mt-2 rounded-xl border border-amber-400/25 bg-amber-500/8 px-2.5 py-1.5 text-[10.5px] text-[var(--canto-ink-secondary)]">
                    {pitchReason}
                  </p>
                ) : (
                  <div className="mt-2 flex items-center gap-2">
                    <button
                      type="button"
                      disabled={pitchSemi <= -6}
                      onClick={() => sendPitch(pitchSemi - 1)}
                      aria-label="降半音"
                      className="flex h-10 w-12 shrink-0 items-center justify-center rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] text-[var(--canto-ink-primary)] transition active:scale-90 disabled:opacity-35"
                    >
                      <Minus className="h-4 w-4" />
                    </button>

                    <button
                      type="button"
                      disabled={pitchSemi === 0}
                      onClick={() => {
                        hapticCommit();
                        patchSnapshot((prev) => ({ ...prev, pitch_semitones: 0 }));
                        dispatchCmd({ cmd: "reset_pitch" });
                      }}
                      className={`canto-mono flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl border text-[13px] font-bold transition active:scale-95 ${
                        pitchSemi !== 0
                          ? "border-[var(--canto-accent)]/50 bg-[var(--canto-accent)]/14 text-[var(--canto-accent)]"
                          : "border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] text-[var(--canto-ink-secondary)]"
                      }`}
                    >
                      <span>
                        {pitchSemi === 0
                          ? "原调 (0 Key)"
                          : pitchSemi > 0
                          ? `+${pitchSemi} Key`
                          : `${pitchSemi} Key`}
                      </span>
                      {pitchSemi !== 0 && <RotateCcw className="h-3.5 w-3.5 opacity-80" />}
                    </button>

                    <button
                      type="button"
                      disabled={pitchSemi >= 6}
                      onClick={() => sendPitch(pitchSemi + 1)}
                      aria-label="升半音"
                      className="flex h-10 w-12 shrink-0 items-center justify-center rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] text-[var(--canto-ink-primary)] transition active:scale-90 disabled:opacity-35"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                )}
              </section>
            );
          })()}

          {/* VTuber 2-Layer Stage Lyric Depth Quick Switch (`皮套后` <-> `皮套前`) */}
          {(() => {
            const sp = snapshot.config.spout;
            const comp = sp?.composite_options;
            if (!sp?.stage_composite?.enabled || comp?.effect_layer_mode !== "fg_only") {
              return null;
            }
            const hasEffLy = effectiveIncludeEffectLyrics(comp);
            if (!hasEffLy && !comp.include_lyrics) return null;
            const planes = resolveCompositePlaneAssignments(comp);
            const curPlane: CompositePlane =
              snapshot.effective_lyric_plane ??
              (hasEffLy ? planes.effect_lyrics : planes.lyrics);
            const switchPlane = (target: CompositePlane) => {
              if (target === curPlane) return;
              hapticCommit();
              patchSnapshot((prev) => ({ ...prev, effective_lyric_plane: target }));
              dispatchCmd({ cmd: "toggle_stage_lyric_plane", plane: target });
            };
            return (
              <section className="rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)]/86 px-3.5 py-2.5 backdrop-blur-xl">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-semibold text-[var(--canto-ink-primary)]">
                    舞台歌词层级（皮套夹心）
                  </span>
                  <span className="text-[10px] text-[var(--canto-ink-muted)]">
                    {snapshot.lyric_plane_overridden
                      ? "本首临时覆盖"
                      : curPlane === "front"
                        ? "唱歌置前"
                        : "放歌置后"}
                  </span>
                </div>
                <div className="mt-2 grid grid-cols-2 gap-1.5 rounded-xl bg-[var(--canto-surface-2)] p-1">
                  <button
                    type="button"
                    onClick={() => switchPlane("back")}
                    className={`rounded-lg py-2 text-[12px] font-semibold transition active:scale-95 ${
                      curPlane === "back"
                        ? "bg-sky-500/85 text-slate-950 shadow-sm"
                        : "text-[var(--canto-ink-muted)]"
                    }`}
                  >
                    皮套后（放歌不挡脸）
                  </button>
                  <button
                    type="button"
                    onClick={() => switchPlane("front")}
                    className={`rounded-lg py-2 text-[12px] font-semibold transition active:scale-95 ${
                      curPlane === "front"
                        ? "bg-[var(--canto-accent)] text-[#090b0e] shadow-sm"
                        : "text-[var(--canto-ink-muted)]"
                    }`}
                  >
                    皮套前（唱歌 PV）
                  </button>
                </div>
              </section>
            );
          })()}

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
                        dispatchCmd({ cmd: "set_order_mode", mode: m.id });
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
                        dispatchCmd({ cmd: "set_auto_play_mode", mode: m.id });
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
});
RemoteStageTab.displayName = "RemoteStageTab";
