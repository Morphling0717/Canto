import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowUpToLine,
  BookOpen,
  Check,
  Copy,
  Crosshair,
  Disc3,
  ExternalLink,
  Film,
  GripVertical,
  Layers,
  Mic,
  Music2,
  Play,
  Radio,
  Rows3,
  Search,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { fireflyApi, isTauriRuntime } from "../../api/bridge";
import { getActionShortcutLabel } from "../../utils/shortcuts";
import { launchCoverFlight } from "../../motion/FlightPortal";
import {
  derivePosterGradient,
  deriveSpineAccentColor,
  useStageThemeStore,
} from "../../theme/stageTheme";
import {
  extractBilibiliVideoUrl,
  formatTime,
  getAutoPlayMode,
  getPriorityBadge,
  locateNowPlayingInPlaylists,
  providerBadge,
  resolveCaptureConfig,
  type QueueItem,
  type StageSnapshot,
} from "../../types";
import { resolveLocalAssetUrl, resolveMediaProxyUrl } from "../../utils/videoFade";
import { CoverImage } from "../CoverImage";
import { CantoPhysicalCase } from "./CantoPhysicalCase";
import { StageBackstageMonitor } from "./StageBackstageMonitor";
import { ConfirmActionButton } from "../ui/ConfirmActionButton";

interface CinemaStageViewProps {
  snapshot: StageSnapshot;
  videoSeekSignal?: { seq: number; trackId: string; secs: number } | null;
  previewVideoRef: React.RefObject<HTMLVideoElement | null>;
  onOpenCarousel: () => void;
  onOpenSearch?: () => void;
  onOpenRackDrawer?: () => void;
  onLocateNowPlaying?: () => void;
  onOpenVideoInBrowser?: () => void;
  onOpenTutorial?: () => void;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // ignore
  }
  return false;
}

/**
 * Standard Playback View (`CinemaStageView`):
 * - Centerpiece album cover (or 16:9 video preview) + floating lyrics
 * - Right-edge queue panel (`queueStyle: "spines" | "posters"`)
 */
export const CinemaStageView: React.FC<CinemaStageViewProps> = ({
  snapshot,
  videoSeekSignal = null,
  previewVideoRef,
  onOpenCarousel,
  onOpenSearch,
  onOpenRackDrawer,
  onLocateNowPlaying,
  onOpenVideoInBrowser,
  onOpenTutorial,
}) => {
  const [stripTab, setStripTab] = useState<"queue" | "idle" | "history">("queue");
  const [dragItemId, setDragItemId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [elevationErr, setElevationErr] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const spotlightDim = useStageThemeStore((s) => s.spotlightDim);
  const spotlightStrength = useStageThemeStore((s) => s.spotlightStrength);
  const queueStyle = useStageThemeStore((s) => s.queueStyle);
  const setQueueStyle = useStageThemeStore((s) => s.setQueueStyle);

  const np = snapshot.now_playing;
  const cap = snapshot.capture;
  const activeSrc = cap?.active_source ?? "internal";
  const isExternalActive = activeSrc !== "internal" && Boolean(snapshot.stage_output?.title);
  const extOut = isExternalActive ? snapshot.stage_output : null;

  const resolvedProxyUrl = resolveMediaProxyUrl(np?.proxy_url);
  const isVideoActive =
    Boolean(np) && np?.effective_mode === "video_stage" && Boolean(resolvedProxyUrl);
  const playingPlaylistLoc = useMemo(
    () => locateNowPlayingInPlaylists(snapshot),
    [snapshot.now_playing?.item, snapshot.saved_playlists, snapshot.active_playlist_id],
  );
  const nowPlayingBvUrl = useMemo(
    () => (np && !isExternalActive ? extractBilibiliVideoUrl(np.item) : null),
    [np?.item, isExternalActive],
  );

  const autoPlayMode = getAutoPlayMode(snapshot.config.diange);
  const manualOnly = autoPlayMode === "manual_all";
  const deferVideos = autoPlayMode === "audio_only_auto";
  const capCfg = resolveCaptureConfig(snapshot.config);
  const duckedByExternal = Boolean(
    cap?.internal_ducked_by_external || cap?.internal_ducked_by_prior,
  );
  const duckedLabel =
    cap?.ducked_by_label || (cap?.internal_ducked_by_prior ? "全民K歌" : null);
  const duckingAutoResumeOn = cap?.internal_ducked_by_prior
    ? capCfg.auto_resume_internal_after_holding === true
    : capCfg.auto_resume_internal_after_gsmtc !== false;
  const needsElevationSrc = (cap?.sources ?? []).find(
    (s) => s.permission?.state === "needs_elevation",
  );

  const heroTitle = extOut?.title || np?.item.media.title || "";
  const heroArtist = extOut?.artist || np?.item.media.artist || "";
  const heroAlbum = extOut ? "" : np?.item.media.album || "";
  const heroCover = extOut ? resolveLocalAssetUrl(extOut.cover_url) : np?.item.media.cover.url;
  const heroTrackKey = extOut
    ? `ext:${extOut.source_id}:${extOut.title}`
    : np?.item.id || "stage-idle";
  const isPlayingLive = extOut ? extOut.status === "playing" : snapshot.status === "playing";

  const prevList = extOut?.lyric_now?.prev ?? np?.lyric_now?.prev ?? [];
  const heroLyricPrev = prevList.length > 0 ? prevList[prevList.length - 1]?.text || "" : "";
  const heroLyricNow = extOut?.lyric_now?.now.text || np?.lyric_now?.now.text || "";
  const heroLyricSub =
    extOut?.lyric_trans?.text ||
    extOut?.lyric_roma?.text ||
    np?.lyric_trans?.text ||
    np?.lyric_roma?.text ||
    "";
  const heroLyricNext =
    extOut?.lyric_now?.next?.[0]?.text || np?.lyric_now?.next?.[0]?.text || "";

  const albumQueue = snapshot.album_queue ?? [];
  const pausedAlbum = snapshot.paused_album_track ?? null;
  const hasAlbumPool = Boolean(pausedAlbum || albumQueue.length > 0);
  const activeAlbumTitle =
    pausedAlbum?.item.album_request_title ||
    pausedAlbum?.item.media.album ||
    albumQueue[0]?.album_request_title ||
    albumQueue[0]?.media.album ||
    np?.item.album_request_title ||
    "";

  // Rotate idle preview past the currently playing idle song so UP NEXT never duplicates NOW PLAYING!
  const upcomingIdleItems = useMemo(() => {
    const list = snapshot.idle_playlist;
    if (list.length <= 1) return list;
    const curId = np?.item.is_idle ? np.item.id : null;
    const curMediaKey =
      np?.item.is_idle && np.item.media.meta
        ? `${np.item.media.meta.provider}:${np.item.media.meta.identifier}`
        : null;
    if (!curId && !curMediaKey) return list;
    const idx = list.findIndex(
      (it) =>
        it.id === curId ||
        (curMediaKey && `${it.media.meta.provider}:${it.media.meta.identifier}` === curMediaKey),
    );
    if (idx < 0) return list;
    return [...list.slice(idx + 1), ...list.slice(0, idx)];
  }, [snapshot.idle_playlist, np?.item.id, np?.item.is_idle, np?.item.media.meta]);

  const isQueueFallbackToAlbum =
    stripTab === "queue" && snapshot.queue.length === 0 && albumQueue.length > 0;
  const isQueueFallbackToIdle =
    stripTab === "queue" &&
    snapshot.queue.length === 0 &&
    albumQueue.length === 0 &&
    upcomingIdleItems.length > 0;
  const isLiveViewerQueue =
    stripTab === "queue" && !isQueueFallbackToIdle && !isQueueFallbackToAlbum;
  const stripItems =
    stripTab === "queue"
      ? snapshot.queue.length > 0
        ? snapshot.queue
        : albumQueue.length > 0
        ? albumQueue.slice(0, 24)
        : upcomingIdleItems.slice(0, 12)
      : stripTab === "idle"
      ? snapshot.idle_playlist
      : snapshot.history;

  const handlePlayItem = async (item: QueueItem, anchor?: HTMLElement | null) => {
    if (item.media.cover.url && anchor) {
      launchCoverFlight({
        src: item.media.cover.url,
        title: item.media.title,
        fromElement: anchor,
      });
    }
    if (stripTab === "queue" && !isQueueFallbackToIdle && !isQueueFallbackToAlbum) {
      if (
        item.media.media_kind === "video" &&
        snapshot.config.global_video_enabled &&
        item.playback_mode !== "video_stage"
      ) {
        await fireflyApi.toggleItemMode(item.id);
      }
      await fireflyApi.playQueueItem(item.id);
    } else {
      await fireflyApi.enqueueMedia(
        item.media,
        item.media.media_kind === "video" && snapshot.config.global_video_enabled
          ? "video_stage"
          : "audio_only",
        true,
      );
    }
  };

  const handleManualAction = async (item: QueueItem) => {
    const bvUrl = extractBilibiliVideoUrl(item);
    if (bvUrl) {
      await fireflyApi.openExternalUrl(bvUrl).catch(() => {});
      if (stripTab === "queue" && !isQueueFallbackToIdle && !isQueueFallbackToAlbum) {
        await fireflyApi.removeQueueItem(item.id).catch(() => {});
      }
      return;
    }
    const ok = await copyText(item.media.title);
    if (ok) {
      setCopiedId(item.id);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedId(null), 1800);
    }
  };

  const scStageView = getActionShortcutLabel(snapshot.config, "toggle_stage_view") || "Ctrl+B";
  const scLocate = getActionShortcutLabel(snapshot.config, "locate_now_playing");

  return (
    <div className="relative flex h-full w-full min-h-0 flex-col overflow-hidden pl-[58px] pr-5 pb-[82px] pt-11 lg:flex-row lg:gap-8 xl:pl-[74px] xl:pr-7">
      {/* LEFT & CENTER: Open Atmospheric Cinema Soundstage */}
      <div className="flex min-h-0 flex-1 flex-col justify-between overflow-y-auto pr-1 [scrollbar-width:thin]">
        {/* Whisper-Clean Cinema-Gate Telemetry Strip */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-[10px]">
            <span className="rounded-full bg-[var(--canto-cta-bg)] px-2.5 py-0.5 font-semibold text-[var(--canto-cta-ink)]">
              {isExternalActive
                ? "外部播放"
                : snapshot.status === "playing"
                ? "播放中"
                : snapshot.status === "loading"
                ? "加载中"
                : snapshot.status === "paused"
                ? "已暂停"
                : "未播放"}
            </span>

            {extOut && (
              <span className="canto-mono inline-flex items-center gap-1 rounded-full border border-[var(--canto-accent)]/60 bg-[var(--canto-accent-soft)] px-2.5 py-0.5 text-[var(--canto-accent)]">
                {extOut.source === "we_sing" ? (
                  <Mic className="h-3 w-3" />
                ) : (
                  <Radio className="h-3 w-3" />
                )}
                {extOut.source_label || "外部播放"}
              </span>
            )}

            {np && !isExternalActive && (
              <>
                <span className="canto-mono rounded-full border border-[var(--canto-hairline)] bg-[var(--canto-glass)] px-2.5 py-0.5 text-[var(--canto-ink-secondary)] backdrop-blur-md">
                  {providerBadge(np.item.media.meta.provider).label}
                </span>
                <span className="rounded-full border border-[var(--canto-hairline)] bg-[var(--canto-glass)] px-2.5 py-0.5 text-[var(--canto-ink-secondary)] backdrop-blur-md">
                  点播 · {np.item.requester.name}
                </span>
                {(() => {
                  const prio = getPriorityBadge(np.item.priority, np.item.sc_price_cny, np.item.requester);
                  if (!prio) return null;
                  return (
                    <span className="canto-mono rounded-full border border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] px-2.5 py-0.5 font-semibold text-[var(--canto-accent)]">
                      {prio.label}
                    </span>
                  );
                })()}
                {playingPlaylistLoc && onLocateNowPlaying && (
                  <button
                    type="button"
                    onClick={onLocateNowPlaying}
                    title={`定位到歌单「${playingPlaylistLoc.playlistName}」${scLocate ? ` (${scLocate})` : ""}`}
                    className="inline-flex items-center gap-1 rounded-full border border-[var(--canto-accent)]/45 bg-[var(--canto-accent-soft)] px-2.5 py-0.5 text-[var(--canto-accent)] transition-colors hover:border-[var(--canto-accent)] hover:bg-[var(--canto-accent)] hover:text-[var(--canto-text-on-accent)]"
                  >
                    <Crosshair className="h-2.5 w-2.5" />
                    <span>定位歌单 · {playingPlaylistLoc.playlistName}</span>
                  </button>
                )}
                {nowPlayingBvUrl && !isVideoActive && onOpenVideoInBrowser && (
                  <button
                    type="button"
                    onClick={() => void onOpenVideoInBrowser()}
                    title="在浏览器打开视频并从当前进度续播"
                    className="canto-mono canto-tone-sky inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 transition-colors hover:brightness-110"
                  >
                    <ExternalLink className="h-2.5 w-2.5" />
                    <span>
                      浏览器打开{np.position_secs >= 1 ? ` (${formatTime(np.position_secs)})` : ""}
                    </span>
                  </button>
                )}
              </>
            )}

            {snapshot.config.loudness?.enabled && np?.measured_lufs != null && !isExternalActive && (
              <span className="canto-mono inline-flex items-center gap-1 rounded-full border border-[var(--canto-hairline)] bg-[var(--canto-glass)] px-2 py-0.5 text-[var(--canto-ink-muted)] backdrop-blur-md">
                <Activity className="h-2.5 w-2.5 text-[var(--canto-accent)]" />
                {np.measured_lufs.toFixed(1)} LUFS
              </span>
            )}

            {snapshot.vote_skip_count > 0 && (
              <span className="canto-mono rounded-full border border-[var(--canto-on-air)]/60 bg-[var(--canto-on-air)]/15 px-2.5 py-0.5 text-[var(--canto-on-air)]">
                投票切歌 {snapshot.vote_skip_count}/{snapshot.config.qiege.vote_skip_threshold}
              </span>
            )}
          </div>

          {duckedByExternal && (
            <div className="canto-capsule inline-flex items-center gap-2 rounded-full px-3.5 py-1 text-[11px] text-[var(--canto-ink)]">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--canto-accent)]" />
              已自动暂停（<strong>{duckedLabel || "外部播放器"}</strong>） ·{" "}
              {duckingAutoResumeOn ? "停播后自动恢复" : "手动恢复"}
            </div>
          )}

          {needsElevationSrc && (
            <div className="canto-capsule inline-flex flex-wrap items-center gap-2 rounded-xl px-3.5 py-2 text-[11px] text-[var(--canto-ink)]">
              <ShieldAlert className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
              <span>
                检测到 <strong>{needsElevationSrc.label}</strong> 权限更高，需管理员采集进度
                {elevationErr ? `（${elevationErr}）` : ""}
              </span>
              {isTauriRuntime() && (
                <button
                  type="button"
                  onClick={() => {
                    setElevationErr(null);
                    fireflyApi.restartAsAdmin().catch((err) => setElevationErr(String(err)));
                  }}
                  className="rounded-full bg-[var(--canto-cta-bg)] px-2.5 py-0.5 text-[10px] font-semibold text-[var(--canto-cta-ink)]"
                >
                  以管理员重启
                </button>
              )}
            </div>
          )}
        </div>

        {/* CENTERPIECE: Monumental 3D Canto Case (or Frameless 16:9 BV Screen) + Sculptural Typography */}
        <div className="my-auto flex flex-col gap-6 py-4">
          {isVideoActive && np ? (
            <div className="w-full max-w-[760px]">
              <div className="overflow-hidden rounded-2xl border border-white/15 shadow-[0_32px_90px_rgba(0,0,0,0.55)]">
                <StageBackstageMonitor
                  snapshot={snapshot}
                  np={np}
                  videoSeekSignal={videoSeekSignal}
                  previewVideoRef={previewVideoRef}
                  onOpenVideoInBrowser={onOpenVideoInBrowser}
                />
              </div>
              <div className="mt-4 flex items-baseline justify-between gap-4">
                <div className="min-w-0">
                  <h1 className="canto-serif truncate text-[26px] font-semibold tracking-[0.03em] text-[var(--canto-ink)]">
                    {np.item.media.title}
                  </h1>
                  <p className="mt-0.5 truncate text-xs text-[var(--canto-ink-secondary)]">
                    {np.item.media.artist || "B站视频"} · 点播：{np.item.requester.name}
                  </p>
                </div>
                <span className="shrink-0 rounded-full border border-[var(--canto-accent)]/50 bg-[var(--canto-accent-soft)] px-2.5 py-0.5 text-[10px] font-medium text-[var(--canto-accent)]">
                  视频播放中
                </span>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-start gap-6 xl:flex-row xl:items-center xl:gap-6 2xl:gap-8">
              <CantoPhysicalCase
                coverUrl={heroCover}
                title={heroTitle || "歌匣 Canto"}
                trackKey={heroTrackKey}
                trackCode={String(Math.max(1, snapshot.history.length + (np ? 1 : 0))).padStart(
                  3,
                  "0",
                )}
                isPlaying={isPlayingLive}
                externalKind={
                  extOut ? (extOut.source === "we_sing" ? "we_sing" : "gsmtc") : null
                }
                serverPort={snapshot.config.server_port}
              />

              {/* Direct-on-Atmosphere Sculptural Editorial Typography & Live 3-Line Karaoke Cadence */}
              <div className="flex min-w-0 flex-1 flex-col gap-5">
                <div key={`headline-${heroTrackKey}`} className="canto-title-unveil">
                  {heroTitle ? (
                    <>
                      <h1 className="canto-serif line-clamp-2 break-words text-[clamp(22px,2.1vw,34px)] font-semibold leading-[1.24] tracking-[0.03em] text-[var(--canto-ink)] drop-shadow-[0_4px_24px_rgba(0,0,0,0.22)]">
                        {heroTitle}
                      </h1>
                      <p className="mt-2 truncate text-[14px] tracking-[0.04em] text-[var(--canto-ink-secondary)]">
                        {heroArtist || "未知歌手"}
                        {heroAlbum ? ` · ${heroAlbum}` : ""}
                      </p>
                    </>
                  ) : (
                    <>
                      <h1 className="canto-serif text-[32px] font-semibold leading-tight tracking-[0.04em] text-[var(--canto-ink)] xl:text-[38px]">
                        暂无播放
                      </h1>
                      <div className="mt-4 flex flex-wrap items-center gap-2">
                        {onOpenSearch && (
                          <button
                            type="button"
                            onClick={onOpenSearch}
                            className="inline-flex items-center gap-1.5 rounded-full bg-[var(--canto-cta-bg)] px-4 py-2 text-xs font-semibold text-[var(--canto-cta-ink)] shadow-lg transition-transform hover:scale-[1.03]"
                          >
                            <Search className="h-3.5 w-3.5" /> 搜索歌曲
                          </button>
                        )}
                        {onOpenTutorial && (
                          <button
                            type="button"
                            onClick={onOpenTutorial}
                            className="canto-capsule inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs text-[var(--canto-ink)] transition-transform hover:scale-[1.03]"
                          >
                            <BookOpen className="h-3.5 w-3.5 text-[var(--canto-accent)]" /> 使用教程
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </div>

                {/* Live 3-Line Cinematic Lyric Stage directly floating over the light field */}
                {heroTitle && (
                  <div className="space-y-1.5 pt-2">
                    {heroLyricNow ? (
                      <>
                        {heroLyricPrev && (
                          <p className="truncate text-[13px] text-[var(--canto-ink-muted)] opacity-55 transition-opacity">
                            {heroLyricPrev}
                          </p>
                        )}
                        <p className="canto-serif text-[20px] font-medium leading-snug tracking-[0.02em] text-[var(--canto-ink)] drop-shadow-[0_2px_18px_rgba(var(--canto-ambient-rgb),0.32)] xl:text-[25px]">
                          {heroLyricNow}
                        </p>
                        {heroLyricSub ? (
                          <p className="truncate text-[13px] text-[var(--canto-ink-secondary)]">
                            {heroLyricSub}
                          </p>
                        ) : heroLyricNext ? (
                          <p className="truncate text-[13px] text-[var(--canto-ink-muted)]">
                            {heroLyricNext}
                          </p>
                        ) : null}
                      </>
                    ) : (
                      <p className="text-xs text-[var(--canto-ink-muted)]">
                        {np?.item.media.media_kind === "video" ? "视频播放模式" : "暂无歌词"}
                      </p>
                    )}

                    {np?.item.media.media_kind === "video" &&
                      np.effective_mode !== "video_stage" && (
                        <button
                          type="button"
                          onClick={async () => {
                            if (!snapshot.config.global_video_enabled) {
                              await fireflyApi.setGlobalVideoEnabled(true);
                            }
                            if (np.item.playback_mode !== "video_stage") {
                              await fireflyApi.toggleItemMode(np.item.id);
                            }
                          }}
                          className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-[var(--canto-accent)]/70 bg-[var(--canto-accent-soft)] px-3 py-1 text-[11px] font-medium text-[var(--canto-accent)] transition-colors hover:bg-[var(--canto-accent)] hover:text-[var(--canto-text-on-accent)]"
                        >
                          <Film className="h-3.5 w-3.5" /> 播放视频画面
                        </button>
                      )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Bottom Queue Readout */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex items-baseline gap-4">
            <div className="flex items-baseline gap-2.5 text-xs text-[var(--canto-ink-secondary)]">
              <span>
                待播{" "}
                <strong className="canto-mono text-lg font-semibold text-[var(--canto-ink)]">
                  {snapshot.queue.length}
                </strong>
              </span>
              <span className="opacity-35">/</span>
              <span>
                空闲{" "}
                <strong className="canto-mono text-lg font-semibold text-[var(--canto-ink)]">
                  {snapshot.idle_playlist.length}
                </strong>
              </span>
            </div>

            {manualOnly && (
              <span className="rounded-full border border-[var(--canto-accent)]/60 bg-[var(--canto-accent-soft)] px-2.5 py-0.5 text-[10px] text-[var(--canto-accent)]">
                手动播放 · 点击歌曲复制歌名
              </span>
            )}
            {deferVideos && (
              <span className="rounded-full border border-[var(--canto-hairline-strong)] bg-[var(--canto-glass)] px-2.5 py-0.5 text-[10px] text-[var(--canto-ink-secondary)]">
                仅音频自动播放 · 视频点击后播放
              </span>
            )}
          </div>

          {snapshot.config.capture?.enabled !== false && (cap?.sources?.length ?? 0) > 0 && (
            <div className="hidden items-center gap-3 text-[10px] xl:flex">
              {(cap?.sources ?? []).map((src) => {
                const live = src.phase === "playing";
                const paused = src.phase === "paused" || src.phase === "loading";
                return (
                  <span
                    key={src.id}
                    className={`canto-mono inline-flex items-center gap-1.5 ${
                      live
                        ? "text-[var(--canto-ink)]"
                        : paused
                        ? "text-[var(--canto-accent)]"
                        : "text-[var(--canto-ink-muted)]"
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        live
                          ? "bg-emerald-400 shadow-[0_0_8px_#34d399]"
                          : paused
                          ? "bg-[var(--canto-accent)]"
                          : "bg-[var(--canto-hairline-strong)]"
                      }`}
                    />
                    {src.label}
                  </span>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* RIGHT FLOATING QUEUE COLUMN (Live A/B Switch: `spines` Pull-Out Vinyl Rack <-> `posters` Cards) */}
      <aside className="flex min-h-0 w-full shrink-0 flex-col lg:w-[336px] xl:w-[368px]">
        {/* Header: List Tabs + Live A/B Style Toggle + 3D Carousel Trigger */}
        <div className="mb-3 flex flex-wrap items-center justify-between gap-1.5">
          <div className="canto-capsule inline-flex items-center rounded-full p-0.5 text-[11px]">
            {(
              [
                { id: "queue" as const, label: "待播", count: snapshot.queue.length },
                { id: "idle" as const, label: "空闲", count: snapshot.idle_playlist.length },
                { id: "history" as const, label: "历史", count: snapshot.history.length },
              ] as const
            ).map((t) => {
              const active = stripTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setStripTab(t.id)}
                  className={`rounded-full px-2 py-1 transition-all ${
                    active
                      ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                      : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                  }`}
                >
                  {t.label}
                  <span className="canto-mono ml-1 text-[9px] opacity-75">
                    {String(t.count).padStart(2, "0")}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1">
            {/* Queue Style Toggle (`列表` vs `卡片`) */}
            <div
              className="canto-capsule inline-flex h-7 items-center rounded-full p-0.5 text-[9px]"
              title="队列样式：列表 / 卡片"
            >
              <button
                type="button"
                onClick={() => setQueueStyle("spines")}
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 transition-all ${
                  queueStyle === "spines"
                    ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                    : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                }`}
              >
                <Rows3 className="h-2.5 w-2.5" /> 列表
              </button>
              <button
                type="button"
                onClick={() => setQueueStyle("posters")}
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 transition-all ${
                  queueStyle === "posters"
                    ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                    : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                }`}
              >
                <Layers className="h-2.5 w-2.5" /> 卡片
              </button>
            </div>

            {stripTab === "queue" && snapshot.queue.length > 0 && (
              <ConfirmActionButton
                onConfirm={() => fireflyApi.clearQueue()}
                confirmLabel="确认清空"
                title="清空待播队列"
                ariaLabel="清空待播队列"
                className="canto-capsule flex h-7 min-w-7 items-center justify-center rounded-full px-1.5 text-[10px] text-[var(--canto-ink-muted)] transition-colors hover:text-[var(--canto-on-air)] whitespace-nowrap"
                armedClassName="canto-tone-rose border px-2.5 font-semibold"
              >
                <Trash2 className="h-3 w-3" />
              </ConfirmActionButton>
            )}

            <button
              type="button"
              onClick={onOpenCarousel}
              title={`切换到封面轮播 (${scStageView})`}
              className="canto-capsule inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[10px] font-medium text-[var(--canto-ink)] transition-all hover:scale-[1.04] hover:border-[var(--canto-accent)]"
            >
              <Disc3 className="h-3 w-3 text-[var(--canto-accent)]" />
              <span>轮播</span>
            </button>
          </div>
        </div>

        {/* Requested Album Banner */}
        {(hasAlbumPool || np?.item.is_album) && (
          <div className="mb-2.5 flex items-center justify-between gap-2 rounded-2xl border border-sky-400/30 bg-sky-500/[0.08] px-3 py-2 text-[11px]">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 font-medium text-[var(--canto-ink)]">
                <Disc3 className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                <span className="truncate">
                  点播专辑{activeAlbumTitle ? ` · 《${activeAlbumTitle}》` : ""}
                </span>
              </div>
              <div className="canto-mono mt-0.5 truncate text-[10px] text-[var(--canto-ink-secondary)]">
                {pausedAlbum
                  ? `已暂停 @ ${formatTime(pausedAlbum.position_secs)}（${pausedAlbum.item.media.title}）· 剩余 ${albumQueue.length + 1} 首 · 点歌播完自动继续`
                  : np?.item.is_album
                  ? `正在播放 · 剩余 ${albumQueue.length} 首（有人点歌自动优先）`
                  : `待播 ${albumQueue.length} 首 · 点歌播完后自动播放`}
              </div>
            </div>
            <ConfirmActionButton
              onConfirm={() => fireflyApi.clearAlbumQueue().catch(() => {})}
              confirmLabel="确认清空"
              title="清空点播专辑"
              ariaLabel="清空点播专辑"
              className="shrink-0 rounded-full border border-[var(--canto-hairline-strong)] bg-[var(--canto-surface)] p-1.5 text-[10px] text-[var(--canto-ink-muted)] transition-colors hover:border-[var(--canto-tone-rose-border)] hover:text-[var(--canto-tone-rose-ink)] whitespace-nowrap"
              armedClassName="canto-tone-rose border px-2.5 py-1 font-semibold"
            >
              <Trash2 className="h-3 w-3" />
            </ConfirmActionButton>
          </div>
        )}

        {/* Scrollable Queue Container */}
        <div
          className={`min-h-0 flex-1 overflow-y-auto pr-1 ${
            queueStyle === "spines" ? "space-y-1.5 pl-4" : "space-y-2.5"
          }`}
        >
          {isQueueFallbackToAlbum && (
            <div className="flex items-center justify-between px-1 pb-0.5 text-[10px] text-sky-400/90">
              <span>待播为空 · 即将播放点播专辑 ({albumQueue.length})</span>
            </div>
          )}
          {isQueueFallbackToIdle && (
            <div className="flex items-center justify-between px-1 pb-0.5 text-[10px] text-[var(--canto-ink-muted)]">
              <span>待播为空 · 即将播放空闲歌单</span>
            </div>
          )}

          {stripItems.length === 0 ? (
            <div className="canto-capsule flex h-44 flex-col items-center justify-center rounded-2xl px-6 text-center">
              <p className="text-xs leading-relaxed text-[var(--canto-ink-secondary)]">
                {stripTab === "queue"
                  ? "暂无待播歌曲，观众发送「点歌 歌名」即可点歌"
                  : stripTab === "idle"
                  ? "空闲歌单暂无歌曲，可前往「歌单」页添加"
                  : "暂无播放历史"}
              </p>
            </div>
          ) : queueStyle === "spines" ? (
            /* ===================================================================== */
            /* QUEUE MODE A: EXPANDABLE LIST ROWS                                    */
            /* ===================================================================== */
            stripItems.map((item, idx) => {
              const prio =
                isLiveViewerQueue
                  ? getPriorityBadge(item.priority, item.sc_price_cny, item.requester)
                  : null;
              const isVip = Boolean(prio);
              const isBili = item.media.media_kind === "video";
              const isVideoStageItem = item.playback_mode === "video_stage";
              const bvUrl = extractBilibiliVideoUrl(item);
              const isDraggable = isLiveViewerQueue;
              const isHovered = hoveredId === item.id;
              const isDropTarget =
                isDraggable && dragOverId === item.id && dragItemId && dragItemId !== item.id;
              const spineColor = isVip
                ? "var(--canto-accent)"
                : deriveSpineAccentColor(item.media.title + idx);

              return (
                <div
                  key={`spine-${stripTab}-${item.id}-${idx}`}
                  draggable={isDraggable}
                  onMouseEnter={() => setHoveredId(item.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  onClick={(e) => {
                    if (manualOnly && isLiveViewerQueue) {
                      handleManualAction(item);
                    } else if (deferVideos && isLiveViewerQueue && isVideoStageItem) {
                      handlePlayItem(item, e.currentTarget);
                    }
                  }}
                  onDragStart={() => isDraggable && setDragItemId(item.id)}
                  onDragOver={(e) => {
                    if (!isDraggable) return;
                    e.preventDefault();
                    setDragOverId(item.id);
                  }}
                  onDrop={(e) => {
                    if (!isDraggable) return;
                    e.preventDefault();
                    if (dragItemId && dragItemId !== item.id) {
                      const fromIdx = snapshot.queue.findIndex((q) => q.id === dragItemId);
                      const toIdx = snapshot.queue.findIndex((q) => q.id === item.id);
                      if (fromIdx !== -1 && toIdx !== -1 && fromIdx !== toIdx) {
                        fireflyApi.reorderQueue(fromIdx, toIdx);
                      }
                    }
                    setDragItemId(null);
                    setDragOverId(null);
                  }}
                  onDragEnd={() => {
                    setDragItemId(null);
                    setDragOverId(null);
                  }}
                  style={{ ["--canto-delay" as string]: `${Math.min(idx, 10) * 22}ms` }}
                  className={`canto-stagger-row group relative overflow-hidden rounded-lg border backdrop-blur-xl transition-[height,transform,border-color,background-color,box-shadow] duration-300 ease-out ${
                    isHovered
                      ? "h-[98px] -translate-x-3 border-[var(--canto-hairline-strong)] bg-[var(--canto-glass-strong)] shadow-[-12px_16px_38px_rgba(0,0,0,0.42)]"
                      : isVip
                      ? "h-[72px] -translate-x-1.5 border-[var(--canto-accent)]/75 bg-[var(--canto-glass-strong)] shadow-[-6px_10px_26px_rgba(0,0,0,0.3)]"
                      : "h-[46px] translate-x-0 border-[var(--canto-glass-border)] bg-[var(--canto-glass)] hover:border-[var(--canto-hairline-strong)]"
                  } ${isDropTarget ? "ring-2 ring-[var(--canto-accent)]" : ""}`}
                >
                  {/* Chromatic Vinyl Spine Left Edge */}
                  <span
                    className="pointer-events-none absolute bottom-0 left-0 top-0 w-[3.5px] transition-all duration-300"
                    style={{
                      backgroundColor: spineColor,
                      boxShadow: isHovered || isVip ? `0 0 12px ${spineColor}` : undefined,
                    }}
                  />

                  {/* RESTING SLIM VINYL SPINE LAYOUT (collapsed when hovered or VIP) */}
                  {!isHovered && !isVip ? (
                    <div className="flex h-full items-center justify-between gap-2.5 pl-3.5 pr-1.5">
                      <div className="flex min-w-0 flex-1 items-center gap-2.5">
                        <span className="canto-mono w-5 shrink-0 text-[10px] font-semibold text-[var(--canto-ink-muted)]">
                          {String(idx + 1).padStart(2, "0")}
                        </span>
                        <span className="truncate text-[12.5px] font-medium text-[var(--canto-ink)]">
                          {item.media.title}
                        </span>
                        <span className="hidden truncate text-[10px] text-[var(--canto-ink-muted)] sm:inline">
                          {item.media.artist}
                        </span>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        <span className="canto-mono text-[10px] text-[var(--canto-ink-muted)]">
                          {formatTime(item.media.duration_secs)}
                        </span>
                        {/* Vertical Jacket Sliver peeking at the far right edge */}
                        <div
                          className="h-[34px] w-7 shrink-0 overflow-hidden rounded-[4px] border border-white/10"
                          style={{ background: derivePosterGradient(item.media.title + idx) }}
                        >
                          <CoverImage
                            src={item.media.cover.url}
                            alt=""
                            serverPort={snapshot.config.server_port}
                            className="h-full w-full object-cover opacity-85"
                            fallback={null}
                          />
                        </div>
                      </div>
                    </div>
                  ) : (
                    /* PULLED-OUT VINYL SLEEVE DRAWER LAYOUT (Hover or Permanently Half-Pulled VIP) */
                    <div className="flex h-full items-center justify-between gap-3 pl-3.5 pr-2.5">
                      {/* Pulled-out Square Album Cover + Tiny Peeking Grooved Vinyl Disc! */}
                      <div className="relative flex shrink-0 items-center pr-3">
                        <div
                          className={`pointer-events-none absolute right-0 top-1/2 rounded-full border border-white/15 bg-[#101217] transition-all duration-300 ${
                            isHovered ? "h-[64px] w-[64px]" : "h-[44px] w-[44px]"
                          }`}
                          style={{
                            transform: "translate3d(0, -50%, 0)",
                            backgroundImage:
                              "repeating-radial-gradient(circle at center, rgba(255,255,255,0.08) 0px, rgba(255,255,255,0.08) 1px, transparent 1.5px, transparent 4px)",
                          }}
                        />
                        <div
                          className={`relative z-10 overflow-hidden rounded-[5px] border border-white/20 shadow-lg transition-all duration-300 ${
                            isHovered ? "h-[74px] w-[74px]" : "h-[50px] w-[50px]"
                          }`}
                          style={{ background: derivePosterGradient(item.media.title + idx) }}
                        >
                          <CoverImage
                            src={item.media.cover.url}
                            alt={item.media.title}
                            serverPort={snapshot.config.server_port}
                            className="h-full w-full object-cover"
                            fallback={null}
                          />
                        </div>
                      </div>

                      {/* Track Info */}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="canto-mono text-[10px] font-bold text-[var(--canto-accent)]">
                            {String(idx + 1).padStart(2, "0")}
                          </span>
                          {prio && (
                            <span className="canto-mono shrink-0 rounded bg-[var(--canto-accent)] px-1.5 py-0.2 text-[9px] font-bold text-[var(--canto-text-on-accent)]">
                              {prio.label}
                            </span>
                          )}
                          <span className="canto-mono text-[9px] text-[var(--canto-ink-muted)]">
                            {formatTime(item.media.duration_secs)}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-[13.5px] font-semibold text-[var(--canto-ink)]">
                          {item.media.title}
                        </div>
                        <div className="mt-0.5 truncate text-[10.5px] text-[var(--canto-ink-secondary)]">
                          {item.media.artist || "未知歌手"}
                          {item.requester?.name ? ` · ${item.requester.name}` : ""}
                        </div>
                      </div>

                      {/* Surgical Broadcast Action Pills */}
                      <div
                        className="flex shrink-0 flex-col items-end gap-1"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={(e) => handlePlayItem(item, e.currentTarget)}
                            title={isLiveViewerQueue ? "立即插播" : "插播此曲"}
                            className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--canto-cta-bg)] text-[var(--canto-cta-ink)] shadow transition-transform hover:scale-105"
                          >
                            <Play className="ml-0.5 h-3 w-3 fill-current" />
                          </button>
                          {isLiveViewerQueue && idx > 0 && (
                            <button
                              type="button"
                              onClick={() => fireflyApi.promoteQueueItem(item.id)}
                              title="置顶首位"
                              className="flex h-7 w-7 items-center justify-center rounded-full border border-[var(--canto-hairline-strong)] bg-[var(--canto-surface)] text-[var(--canto-ink-secondary)] hover:border-[var(--canto-accent)] hover:text-[var(--canto-accent)]"
                            >
                              <ArrowUpToLine className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                        {isHovered && (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleManualAction(item)}
                              title={bvUrl ? "浏览器打开 BV" : "复制歌名"}
                              className="flex h-6 w-6 items-center justify-center rounded-full border border-[var(--canto-hairline)] text-[var(--canto-ink-muted)] hover:text-[var(--canto-ink)]"
                            >
                              {copiedId === item.id ? (
                                <Check className="h-2.5 w-2.5 text-[var(--canto-accent)]" />
                              ) : bvUrl ? (
                                <ExternalLink className="h-2.5 w-2.5" />
                              ) : (
                                <Copy className="h-2.5 w-2.5" />
                              )}
                            </button>
                            {isBili && isLiveViewerQueue && (
                              <button
                                type="button"
                                onClick={() => fireflyApi.toggleItemMode(item.id)}
                                title="切换视频画面/纯音频"
                                className="flex h-6 w-6 items-center justify-center rounded-full border border-[var(--canto-hairline)] text-[var(--canto-ink-muted)] hover:text-[var(--canto-accent)]"
                              >
                                {item.playback_mode === "video_stage" ? (
                                  <Film className="h-2.5 w-2.5" />
                                ) : (
                                  <Music2 className="h-2.5 w-2.5" />
                                )}
                              </button>
                            )}
                            {(isLiveViewerQueue || stripTab === "idle") && (
                              <button
                                type="button"
                                onClick={() =>
                                  stripTab === "queue"
                                    ? fireflyApi.removeQueueItem(item.id)
                                    : fireflyApi.removeIdleItem(item.id)
                                }
                                title="移除"
                                className="flex h-6 w-6 items-center justify-center rounded-full border border-[var(--canto-hairline)] text-[var(--canto-ink-muted)] hover:border-[var(--canto-on-air)] hover:text-[var(--canto-on-air)]"
                              >
                                <Trash2 className="h-2.5 w-2.5" />
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          ) : (
            /* ===================================================================== */
            /* PRESERVED A/B OPTION: PHOTOGRAPHIC POSTER TICKET CARDS (`封面卡片流`)  */
            /* ===================================================================== */
            stripItems.map((item, idx) => {
              const prio =
                isLiveViewerQueue
                  ? getPriorityBadge(item.priority, item.sc_price_cny, item.requester)
                  : null;
              const isVip = Boolean(prio);
              const isBili = item.media.media_kind === "video";
              const isVideoStageItem = item.playback_mode === "video_stage";
              const bvUrl = extractBilibiliVideoUrl(item);
              const isDraggable = isLiveViewerQueue;
              const isHovered = hoveredId === item.id;
              const isDropTarget =
                isDraggable && dragOverId === item.id && dragItemId && dragItemId !== item.id;
              const dimOpacity =
                spotlightDim && hoveredId && !isHovered
                  ? Math.min(0.76, spotlightStrength)
                  : spotlightDim && !isHovered
                  ? Math.min(0.55, spotlightStrength * 0.72)
                  : 0.14;

              return (
                <div
                  key={`poster-${stripTab}-${item.id}-${idx}`}
                  draggable={isDraggable}
                  onMouseEnter={() => setHoveredId(item.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  onClick={(e) => {
                    if (manualOnly && isLiveViewerQueue) {
                      handleManualAction(item);
                    } else if (deferVideos && isLiveViewerQueue && isVideoStageItem) {
                      handlePlayItem(item, e.currentTarget);
                    }
                  }}
                  onDragStart={() => isDraggable && setDragItemId(item.id)}
                  onDragOver={(e) => {
                    if (!isDraggable) return;
                    e.preventDefault();
                    setDragOverId(item.id);
                  }}
                  onDrop={(e) => {
                    if (!isDraggable) return;
                    e.preventDefault();
                    if (dragItemId && dragItemId !== item.id) {
                      const fromIdx = snapshot.queue.findIndex((q) => q.id === dragItemId);
                      const toIdx = snapshot.queue.findIndex((q) => q.id === item.id);
                      if (fromIdx !== -1 && toIdx !== -1 && fromIdx !== toIdx) {
                        fireflyApi.reorderQueue(fromIdx, toIdx);
                      }
                    }
                    setDragItemId(null);
                    setDragOverId(null);
                  }}
                  onDragEnd={() => {
                    setDragItemId(null);
                    setDragOverId(null);
                  }}
                  style={{ ["--canto-delay" as string]: `${Math.min(idx, 10) * 28}ms` }}
                  className={`canto-stagger-row group relative overflow-hidden rounded-xl border transition-all duration-300 ease-out ${
                    isVip ? "h-[96px]" : "h-[76px]"
                  } ${
                    isDropTarget
                      ? "border-[var(--canto-accent)] ring-2 ring-[var(--canto-accent)]"
                      : isHovered
                      ? "-translate-x-1.5 border-white/85 shadow-[0_16px_40px_rgba(0,0,0,0.48)]"
                      : isVip
                      ? "border-[var(--canto-accent)]/65 shadow-[0_10px_28px_rgba(0,0,0,0.34)]"
                      : "border-white/12 shadow-[0_8px_22px_rgba(0,0,0,0.28)]"
                  } ${manualOnly || (deferVideos && isVideoStageItem) ? "cursor-pointer" : ""}`}
                >
                  <div
                    className="absolute inset-0"
                    style={{ background: derivePosterGradient(item.media.title + idx) }}
                  >
                    <CoverImage
                      src={item.media.cover.url}
                      alt={item.media.title}
                      serverPort={snapshot.config.server_port}
                      className={`h-full w-full object-cover transition-transform duration-500 ${
                        isHovered ? "scale-[1.06]" : "scale-100"
                      }`}
                      fallback={null}
                    />
                  </div>
                  <div
                    className="pointer-events-none absolute inset-0 transition-opacity duration-300"
                    style={{ backgroundColor: "#090b0f", opacity: isHovered ? 0.16 : dimOpacity }}
                  />
                  <div
                    className="pointer-events-none absolute inset-0"
                    style={{
                      background:
                        "linear-gradient(95deg, rgba(8,10,14,0.88) 0%, rgba(8,10,14,0.52) 58%, rgba(8,10,14,0.28) 100%)",
                    }}
                  />
                  {isVip && (
                    <span className="pointer-events-none absolute bottom-0 left-0 top-0 w-[3px] bg-[var(--canto-accent)] shadow-[0_0_12px_var(--canto-accent)]" />
                  )}
                  <div className="relative z-10 flex h-full items-center justify-between gap-2 px-3.5 text-white">
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      {isDraggable && (
                        <GripVertical className="h-3.5 w-3.5 shrink-0 cursor-grab text-white/40 opacity-0 transition-opacity group-hover:opacity-90" />
                      )}
                      <span
                        className={`canto-mono w-6 shrink-0 text-[13px] font-semibold ${
                          isHovered || isVip ? "text-[var(--canto-accent)]" : "text-white/60"
                        }`}
                      >
                        {String(idx + 1).padStart(2, "0")}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[14px] font-semibold tracking-[0.01em] text-white drop-shadow">
                            {item.media.title}
                          </span>
                          {prio && (
                            <span className="canto-mono shrink-0 rounded bg-[var(--canto-accent)] px-1.5 py-0.5 text-[9px] font-bold text-[var(--canto-text-on-accent)] shadow">
                              {prio.label}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5 truncate text-[11px] text-white/70">
                          <span className="truncate">{item.media.artist || "未知歌手"}</span>
                          {item.requester?.name && (
                            <>
                              <span className="opacity-45">·</span>
                              <span className="truncate">{item.requester.name}</span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <div
                      className="flex shrink-0 items-center gap-1"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <span className="canto-mono text-[10px] text-white/65 group-hover:hidden">
                        {formatTime(item.media.duration_secs)}
                      </span>
                      <div className="hidden items-center gap-1 group-hover:flex">
                        <button
                          type="button"
                          onClick={(e) => handlePlayItem(item, e.currentTarget)}
                          title={isLiveViewerQueue ? "立即插播" : "插播此曲"}
                          className="flex h-7 w-7 items-center justify-center rounded-full bg-white text-black shadow hover:scale-105"
                        >
                          <Play className="ml-0.5 h-3 w-3 fill-current" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleManualAction(item)}
                          title={bvUrl ? "浏览器打开 BV" : "复制歌名"}
                          className="flex h-7 w-7 items-center justify-center rounded-full bg-black/55 text-white/85 backdrop-blur hover:bg-black/80"
                        >
                          {copiedId === item.id ? (
                            <Check className="h-3 w-3 text-[var(--canto-accent)]" />
                          ) : bvUrl ? (
                            <ExternalLink className="h-3 w-3" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                        </button>
                        {isBili && isLiveViewerQueue && (
                          <button
                            type="button"
                            onClick={() => fireflyApi.toggleItemMode(item.id)}
                            title="切换视频画面/纯音频"
                            className="flex h-7 w-7 items-center justify-center rounded-full bg-black/55 text-white/85 backdrop-blur hover:text-[var(--canto-accent)]"
                          >
                            {item.playback_mode === "video_stage" ? (
                              <Film className="h-3 w-3" />
                            ) : (
                              <Music2 className="h-3 w-3" />
                            )}
                          </button>
                        )}
                        {isLiveViewerQueue && idx > 0 && (
                          <button
                            type="button"
                            onClick={() => fireflyApi.promoteQueueItem(item.id)}
                            title="置顶首位"
                            className="flex h-7 w-7 items-center justify-center rounded-full bg-black/55 text-white/85 backdrop-blur hover:text-[var(--canto-accent)]"
                          >
                            <ArrowUpToLine className="h-3 w-3" />
                          </button>
                        )}
                        {(isLiveViewerQueue || stripTab === "idle") && (
                          <button
                            type="button"
                            onClick={() =>
                              stripTab === "queue"
                                ? fireflyApi.removeQueueItem(item.id)
                                : fireflyApi.removeIdleItem(item.id)
                            }
                            title="移除"
                            className="flex h-7 w-7 items-center justify-center rounded-full bg-black/55 text-white/80 backdrop-blur hover:bg-[var(--canto-on-air)] hover:text-white"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </aside>
    </div>
  );
};
