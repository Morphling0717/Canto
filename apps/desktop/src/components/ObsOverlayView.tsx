import React, { useEffect, useMemo, useRef, useState } from "react";
import { Film, User } from "lucide-react";
import { LyricStage } from "./LyricStage";
import { OverflowAutoScroller } from "./danmaku/platform/primitives/OverflowAutoScroller";
import { ScaledStageBox } from "./ScaledStageBox";
import { SpectrumStage } from "./SpectrumStage";
import { SongBoardDispatcher } from "./boards/SongBoardDispatcher";
import { useCoverColors } from "../utils/coverColor";
import { resolveLocalAssetUrl, resolveMediaProxyUrl, VideoFadeController } from "../utils/videoFade";
import { useVideoSyncGuard } from "../utils/videoSyncGuard";
import {
  formatTime,
  getPriorityBadge,
  providerBadge,
  resolveLyricsWidget,
  resolveSpectrumWidget,
  resolveVideoWidget,
  type DiangeConfig,
  type NowPlaying,
  type ObsSourceParam,
  type OverlayConfig,
  type PlayerStatus,
  type QiegeConfig,
  type QueueItem,
} from "../types";

export type ObsWidgetMode = "auto" | "all" | "board" | "video" | "lyrics" | "spectrum";

interface ObsOverlayViewProps {
  /** Which OBS widget surface to render (`board` / `video` / `lyrics` / `all` / `auto`) */
  widget?: ObsWidgetMode;
  /** Which stage audio/lyric source to bind (`auto` | `internal` | `wesing`) */
  stageSource?: ObsSourceParam;
  status: PlayerStatus;
  nowPlaying?: NowPlaying | null;
  queue: QueueItem[];
  overlay: OverlayConfig;
  diange?: DiangeConfig;
  qiege?: QiegeConfig;
  volume: number;
  muted: boolean;
  /** Smooth raised-cosine pause fade-out toggle & duration */
  pauseFadeEnabled?: boolean;
  pauseFadeMs?: number;
  /** Video playback speed multiplier (`0.5` .. `2.0`, default `1.0`) */
  videoPlaybackRate?: number;
  /** Global lyric lead/lag fine-tuning offset in milliseconds */
  lyricOffsetMs?: number;
  /** Local backend HTTP/WS port (used by /ws/spectrum & /proxy/image inside Tauri preview) */
  serverPort?: number;
  /** Loop synthetic 60fps karaoke/spectrum preview clock in OverlayStudio demo mode */
  demoClockLoop?: boolean;
  /** Monotonic seek command signal from host scrubber */
  videoSeekSignal?: { seq: number; trackId: string; secs: number } | null;
  /** True when mounted in real OBS Browser Source; false in Desktop preview */
  isLiveObs?: boolean;
  audioEnabled?: boolean;
  onVideoProgress?: (trackId: string, pos: number, dur: number) => void;
  onVideoEnded?: (trackId: string) => void;
}

function buildFontStack(customFamily?: string): string | undefined {
  const trimmed = (customFamily || "").trim();
  if (!trimmed) return undefined;
  const escaped = trimmed.replace(/"/g, '\\"');
  return `"${escaped}", "PingFang SC", "Microsoft YaHei UI", "Noto Sans SC", system-ui, sans-serif`;
}

const SOURCE_LABELS: Record<string, string> = {
  netease: "网易云",
  qq: "QQ音乐",
  kuwo: "酷我",
  kugou: "酷狗",
  "kugou-instr": "酷狗伴奏",
  migu: "咪咕",
  "bilibili-video": "B站视频",
  bilibili: "B站音频",
  local: "本地曲库",
};

export function buildCommandMarqueeItems(diange?: DiangeConfig, qiege?: QiegeConfig): string[] {
  if (!diange) {
    return [
      "点歌 <歌名>",
      "点视频 <BV号>",
      "点w歌 <网易云>",
      "点q歌 <QQ音乐>",
      "点k歌 <酷我>",
      "点kg歌 <酷狗>",
      "点b歌 <B站>",
      "切歌",
    ];
  }
  const items: string[] = [];
  const firstCmd = (raw: string) => raw.split("|")[0]?.trim() || "";
  const songCmd = firstCmd(diange.song_commands);
  const videoCmd = firstCmd(diange.video_commands);
  if (songCmd) items.push(`${songCmd} <歌名/歌手>`);
  if (videoCmd) items.push(`${videoCmd} <BV号/关键词>`);

  const sortedSources = Object.entries(diange.sources || {}).sort(
    ([, a], [, b]) => a.priority - b.priority,
  );
  for (const [key, rule] of sortedSources) {
    const cmd = firstCmd(rule.command);
    if (!cmd) continue;
    // Include enabled sources + explicit accompaniment shortcut (`kugou-instr`)
    if (!rule.enable && key !== "kugou-instr") continue;
    const label = SOURCE_LABELS[key] || key;
    items.push(`${cmd} <${label}>`);
  }

  if (diange.sc_priority_insert !== false) {
    const minPrice = diange.sc_min_price_cny ?? 30;
    items.push(minPrice > 0 ? `SC ≥¥${minPrice} 点歌插队` : "SC 点歌插队");
  }

  if (diange.album_enabled !== false) {
    const albumCmd = firstCmd(diange.album_commands || "点专辑|点播专辑");
    if (albumCmd) {
      const minG = diange.album_min_guard_level ?? 3;
      const gLabel = minG <= 1 ? "总督" : minG === 2 ? "提督+" : "舰长+";
      const roles = [gLabel];
      if (diange.album_allow_admin !== false) roles.push("房管");
      if (diange.album_sc_enabled !== false) {
        const scAmt = diange.album_sc_min_price_cny ?? 100;
        roles.push(`SC≥¥${scAmt}`);
      }
      items.push(`${albumCmd} <专辑名>（${roles.join("/")}）`);
    }
  }

  const cancelCmd = firstCmd(diange.cancel_commands || "取消点歌|撤回点歌");
  if (cancelCmd) {
    items.push(cancelCmd);
  }

  if (qiege?.enabled) {
    const skipCmd = firstCmd(qiege.commands);
    if (skipCmd) {
      items.push(
        qiege.vote_skip_threshold > 0
          ? `${skipCmd}（${qiege.vote_skip_threshold}人投票）`
          : skipCmd,
      );
    }
  }
  return items.length > 0 ? items : ["点歌 <歌名>", "点视频 <BV号>", "切歌"];
}

function getThemeSurface(theme: string, isLiveObs: boolean): string {
  // IMPORTANT for 100% OBS transparency:
  // In live OBS Browser Source (`isLiveObs = true`), avoid `backdrop-blur-*` and huge outer dark
  // `shadow-[0_20px_60px_rgba(0,0,0,0.68)]`, which cause CEF/OBS to render a faint smoky dark film
  // on the surrounding transparent canvas!
  if (theme === "transparent" || theme === "minimal") {
    return "bg-transparent border-transparent";
  }
  if (theme === "pill") {
    return isLiveObs
      ? "bg-[#090d19]/82 border-white/18"
      : "bg-[#090d19]/76 border-white/18 backdrop-blur-xl";
  }
  if (isLiveObs) {
    switch (theme) {
      case "glass":
        return "bg-slate-900/72 border-white/25";
      case "vinyl":
        return "bg-[#17110f]/92 border-amber-200/25";
      case "cyber":
        return "bg-[#070b18]/92 border-cyan-400/45";
      case "sakura":
        return "bg-gradient-to-br from-[#241322]/90 via-[#1a1020]/90 to-[#140e1c]/92 border-pink-300/35";
      case "bar":
        return "bg-[#0b0f1c]/88 border-white/18";
      case "firefly":
      default:
        return "bg-[#0c1020]/88 border-amber-300/28";
    }
  }
  switch (theme) {
    case "glass":
      return "bg-slate-900/62 border-white/22 backdrop-blur-xl";
    case "vinyl":
      return "bg-[#17110f]/90 border-amber-200/22 backdrop-blur-lg";
    case "cyber":
      return "bg-[#070b18]/90 border-cyan-400/40 backdrop-blur-lg";
    case "sakura":
      return "bg-gradient-to-br from-[#241322]/88 via-[#1a1020]/88 to-[#140e1c]/90 border-pink-300/30 backdrop-blur-xl";
    case "bar":
      return "bg-[#0b0f1c]/86 border-white/15 backdrop-blur-xl";
    case "firefly":
    default:
      return "bg-[#0c1020]/86 border-amber-300/25 backdrop-blur-xl";
  }
}

export const ObsOverlayView: React.FC<ObsOverlayViewProps> = ({
  widget = "auto",
  stageSource = "auto",
  status,
  nowPlaying,
  queue,
  overlay,
  diange,
  qiege,
  volume,
  muted,
  pauseFadeEnabled = true,
  pauseFadeMs = 450,
  videoPlaybackRate = 1,
  lyricOffsetMs = 0,
  serverPort = 29580,
  demoClockLoop = false,
  videoSeekSignal = null,
  isLiveObs = false,
  audioEnabled = true,
  onVideoProgress,
  onVideoEnded,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const videoContainerRef = useRef<HTMLDivElement | null>(null);
  const [videoHudScale, setVideoHudScale] = useState(1);
  const fadeCtrlRef = useRef<VideoFadeController>(new VideoFadeController());
  const prevStatusRef = useRef<PlayerStatus>(status);
  const errorRetryTimerRef = useRef<number | null>(null);
  const lastReportRef = useRef<number>(0);
  const appliedInitialSeekRef = useRef<string | null>(null);
  const [videoRetry, setVideoRetry] = useState(0);

  const separateVideo = overlay.separate_video_source !== false;
  const effectiveWidget: "all" | "board" | "video" | "lyrics" | "spectrum" =
    widget === "auto" ? (separateVideo ? "board" : "all") : widget;

  const resolvedProxyUrl = resolveMediaProxyUrl(nowPlaying?.proxy_url);
  const isVideoStage =
    Boolean(nowPlaying) &&
    nowPlaying?.effective_mode === "video_stage" &&
    (Boolean(resolvedProxyUrl) || !isLiveObs);

  const shouldRenderVideoPlayer =
    effectiveWidget === "video" || (effectiveWidget === "all" && isVideoStage);

  const safeVideoRate = Math.max(0.5, Math.min(2.0, Number(videoPlaybackRate) || 1.0));
  const effectivePauseFadeMs = pauseFadeEnabled
    ? Math.max(0, Math.min(1500, Math.round(pauseFadeMs || 0)))
    : 0;

  useEffect(() => {
    return () => {
      fadeCtrlRef.current.cancel();
      if (errorRetryTimerRef.current) window.clearTimeout(errorRetryTimerRef.current);
    };
  }, []);

  // Scale down video corner HUD proportionally when video frame is shrunk small so text/badges never overlap
  useEffect(() => {
    const box = videoContainerRef.current;
    if (!box || !shouldRenderVideoPlayer) {
      setVideoHudScale(1);
      return;
    }
    const updateHudScale = () => {
      const w = box.clientWidth;
      const h = box.clientHeight;
      if (w <= 0 || h <= 0) return;
      const next = Math.min(1, Math.max(0.55, Math.min(w / 640, h / 360)));
      const rounded = Math.round(next * 100) / 100;
      setVideoHudScale((prev) => (Math.abs(prev - rounded) > 0.02 ? rounded : prev));
    };
    updateHudScale();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(updateHudScale);
    ro.observe(box);
    return () => ro.disconnect();
  }, [shouldRenderVideoPlayer, isVideoStage]);

  // Reset retry counter & fade controller whenever a fresh track or quality stream URL arrives
  useEffect(() => {
    setVideoRetry(0);
    appliedInitialSeekRef.current = null;
    fadeCtrlRef.current.cancel();
    if (errorRetryTimerRef.current) {
      window.clearTimeout(errorRetryTimerRef.current);
      errorRetryTimerRef.current = null;
    }
  }, [nowPlaying?.item.id, resolvedProxyUrl]);

  // 1) Volume / mute / playbackRate sync (decoupled from play/pause fade!)
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !shouldRenderVideoPlayer || !isVideoStage || !resolvedProxyUrl) return;
    const wantMuted = muted || !audioEnabled;
    const clampedVol = Math.max(0, Math.min(1, Number(volume) || 0));
    fadeCtrlRef.current.setTargetVolume(el, clampedVol, wantMuted);
    if (Math.abs(el.playbackRate - safeVideoRate) > 0.01) {
      el.playbackRate = safeVideoRate;
    }
  }, [
    volume,
    muted,
    audioEnabled,
    safeVideoRate,
    shouldRenderVideoPlayer,
    isVideoStage,
    resolvedProxyUrl,
    videoRetry,
  ]);

  // 2) Play / Pause / Smooth Raised-Cosine Fade-Out & Resume Fade-In sync
  useEffect(() => {
    const el = videoRef.current;
    const prevStatus = prevStatusRef.current;
    prevStatusRef.current = status;
    if (!el || !shouldRenderVideoPlayer || !isVideoStage || !resolvedProxyUrl) return;
    const wantMuted = muted || !audioEnabled;
    const clampedVol = Math.max(0, Math.min(1, Number(volume) || 0));
    if (status === "paused") {
      fadeCtrlRef.current.fadeOutAndPause(el, audioEnabled ? effectivePauseFadeMs : 0);
    } else if (status === "playing") {
      const isResuming = prevStatus === "paused" || fadeCtrlRef.current.isFadingOut();
      fadeCtrlRef.current.playWithOptionalFadeIn(
        el,
        clampedVol,
        wantMuted,
        isResuming && audioEnabled ? effectivePauseFadeMs : 0,
        true,
      );
    } else {
      fadeCtrlRef.current.cancel();
      el.pause();
    }
  }, [
    status,
    shouldRenderVideoPlayer,
    isVideoStage,
    resolvedProxyUrl,
    videoRetry,
  ]);

  // Apply explicit seek commands immediately to OBS <video>
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !videoSeekSignal || !nowPlaying) return;
    if (videoSeekSignal.trackId !== nowPlaying.item.id) return;
    const target = Math.max(
      0,
      Number.isFinite(el.duration) && el.duration > 0
        ? Math.min(el.duration, videoSeekSignal.secs)
        : videoSeekSignal.secs,
    );
    try {
      el.currentTime = target;
    } catch {
      // ignore if metadata not yet loaded (onLoadedMetadata will pick up initial_seek_secs)
    }
  }, [videoSeekSignal?.seq, nowPlaying?.item.id]);

  // Lag-resilient A/V sync guard:
  // - When `audioEnabled` (OBS Master): detects internal CEF hardware decode skew via rVFC / PC lag / stalls & self-heals
  // - When `!audioEnabled` (OBS Slave in `desktop_preview` mode): smoothly phase-locks OBS video to Desktop audio clock!
  useVideoSyncGuard({
    videoRef,
    enabled: Boolean(isLiveObs && shouldRenderVideoPlayer && isVideoStage && resolvedProxyUrl),
    isMaster: Boolean(audioEnabled),
    status,
    trackKey: `${nowPlaying?.item.id ?? ""}-${resolvedProxyUrl ?? ""}-${videoRetry}`,
    basePlaybackRate: safeVideoRate,
    masterPositionSecs: nowPlaying?.position_secs ?? 0,
    masterPositionAtMs: nowPlaying?.position_at_ms,
    isFadingOut: () => fadeCtrlRef.current.isFadingOut(),
    onMasterResynced: (pos, dur) => {
      if (isLiveObs && onVideoProgress && nowPlaying) {
        lastReportRef.current = performance.now();
        onVideoProgress(nowPlaying.item.id, pos, dur > 0 ? dur : nowPlaying.duration_secs);
      }
    },
  });

  // OBS live video blank-frame / stall recovery watchdog:
  // Only retries on fatal error, blank decode (`videoWidth === 0`), or 2 consecutive stalled ticks
  // (~7s without buffering/advancing), preventing false reloads on normal 1080p buffering or pause fades.
  useEffect(() => {
    if (
      !isLiveObs ||
      !shouldRenderVideoPlayer ||
      !isVideoStage ||
      !resolvedProxyUrl ||
      status !== "playing"
    ) {
      return;
    }
    if (videoRetry >= 4) return;
    let lastTime = -1;
    let stuckTicks = 0;
    const timer = window.setInterval(() => {
      const el = videoRef.current;
      if (!el || fadeCtrlRef.current.isFadingOut()) {
        stuckTicks = 0;
        return;
      }
      const fatalBroken =
        Boolean(el.error) || (el.currentTime > 0.8 && el.videoWidth === 0);
      if (fatalBroken) {
        setVideoRetry((n) => (n < 4 ? n + 1 : n));
        return;
      }
      if (el.paused && el.readyState >= 2) {
        el.play().catch(() => {});
      }
      const notAdvancing =
        el.readyState < 2 ||
        (lastTime >= 0 && Math.abs(el.currentTime - lastTime) < 0.05);
      lastTime = el.currentTime;
      if (notAdvancing) {
        stuckTicks += 1;
        if (stuckTicks >= 2) {
          stuckTicks = 0;
          setVideoRetry((n) => (n < 4 ? n + 1 : n));
        }
      } else {
        stuckTicks = 0;
      }
    }, 3500);
    return () => window.clearInterval(timer);
  }, [isLiveObs, shouldRenderVideoPlayer, isVideoStage, resolvedProxyUrl, status, videoRetry]);

  // Board-specific visual settings (isolated from Video & Lyrics widgets)
  const theme = overlay.theme || "firefly";
  const accent = overlay.accent_color || "#f5b95f";
  const radius = `${overlay.corner_radius ?? 20}px`;
  const fontScale = Math.max(0.65, Math.min(2.2, overlay.font_scale ?? 1.15));
  const titleFontScale = Math.max(0.8, Math.min(2.0, overlay.title_font_scale ?? 1.35));
  const cardWidth = Math.max(360, Math.min(960, overlay.card_width ?? 540));
  const animOn = overlay.enable_animations !== false;
  const boardTitle = (overlay.board_title ?? "直播间点歌台").trim();
  const boardFontFamily = buildFontStack(overlay.font_family);
  const showMarquee = overlay.show_marquee !== false;
  const marqueeSpeed = Math.max(8, Math.min(80, overlay.marquee_speed ?? 26));
  const marqueeFontSize = Math.max(10, Math.min(42, overlay.marquee_font_size ?? 15));
  const queueAutoScroll = overlay.queue_auto_scroll !== false;
  const lyricsSeparate = overlay.lyrics_mode === "separate";

  // Independent Video & Lyrics widget configs
  const videoCfg = resolveVideoWidget(overlay);
  const lyricsCfg = resolveLyricsWidget(overlay);
  const spectrumCfg = resolveSpectrumWidget(overlay);

  const coverAmbientEnabled = overlay.cover_ambient_glow !== false;
  const resolvedCoverUrl = resolveLocalAssetUrl(nowPlaying?.item.media.cover.url);
  const needCoverPalette =
    (effectiveWidget === "spectrum" && spectrumCfg.color_mode === "cover_auto") ||
    (effectiveWidget === "lyrics" && lyricsCfg.color_mode === "cover_auto") ||
    ((effectiveWidget === "board" || effectiveWidget === "all") &&
      (coverAmbientEnabled || overlay.color_mode === "cover_auto"));
  const coverPalette = useCoverColors(
    resolvedCoverUrl,
    needCoverPalette,
    serverPort,
  );

  // Helper that actually applies a widget's own `fontScale` cleanly in px so scaling ALWAYS works!
  const scalePx = (basePx: number, factor: number) => `${Math.round(basePx * factor * 10) / 10}px`;
  const fs = (basePx: number) => scalePx(basePx, fontScale);

  const marqueeText = useMemo(() => {
    const custom = (overlay.marquee_custom_text || "").trim();
    if (custom) return custom;
    return buildCommandMarqueeItems(diange, qiege).join("   ✦   ");
  }, [overlay.marquee_custom_text, diange, qiege]);

  const themeSurface = getThemeSurface(theme, isLiveObs);

  const pct =
    nowPlaying && nowPlaying.duration_secs > 0
      ? Math.min(100, Math.max(0, (nowPlaying.position_secs / nowPlaying.duration_secs) * 100))
      : 0;

  const visibleQueue = queue.slice(0, overlay.max_visible_queue || 5);

  // =========================================================================
  // 0. STANDALONE REAL-TIME AUDIO SPECTRUM OBS SOURCE (`?widget=spectrum`)
  //    Default style: `mirror` (centered symmetric FFT bars via Drop-Oldest `/ws/spectrum`)
  // =========================================================================
  if (effectiveWidget === "spectrum") {
    const sTheme = spectrumCfg.theme || "transparent";
    const sSurface = getThemeSurface(sTheme, isLiveObs);
    return (
      <SpectrumStage
        config={spectrumCfg}
        isPlaying={status === "playing"}
        coverPalette={coverPalette}
        serverPort={serverPort}
        stageSource={stageSource}
        isLiveObs={isLiveObs}
        demoPreview={demoClockLoop}
        surfaceClassName={sSurface}
      />
    );
  }

  // =========================================================================
  // 1. STANDALONE SCROLLING LYRICS OBS SOURCE (`?widget=lyrics`)
  //    Driven by 60fps LyricStage (10 stage layouts × 8 decoupled word motions × Canvas 2D FX)!
  // =========================================================================
  if (effectiveWidget === "lyrics") {
    const lFontFamily = buildFontStack(lyricsCfg.font_family);

    return (
      <LyricStage
        status={status}
        nowPlaying={nowPlaying}
        lyricsCfg={lyricsCfg}
        lyricOffsetMs={lyricOffsetMs}
        videoPlaybackRate={videoPlaybackRate}
        isLiveObs={isLiveObs}
        demoClockLoop={demoClockLoop}
        fontFamily={lFontFamily}
        coverAccent={coverPalette?.primary ?? null}
        coverSecondary={coverPalette?.secondary ?? null}
        resolvedCoverUrl={resolvedCoverUrl}
        serverPort={serverPort}
        stageSource={stageSource}
      />
    );
  }

  // =========================================================================
  // 2. STANDALONE VIDEO STAGE OBS SOURCE (`?widget=video`) OR LEGACY COMBINED
  //    When `?widget=video`, 100% controlled by `overlay.video`!
  // =========================================================================
  if (effectiveWidget === "video" || (effectiveWidget === "all" && isVideoStage)) {
    const isDedicatedVideo = effectiveWidget === "video";
    const vTheme = isDedicatedVideo ? videoCfg.theme || "firefly" : theme;
    const vAccent = isDedicatedVideo ? videoCfg.accent_color || "#38bdf8" : accent;
    const vFontScale = isDedicatedVideo
      ? Math.max(0.65, Math.min(2.2, videoCfg.font_scale ?? 1.1))
      : fontScale;
    const vFs = (basePx: number) => scalePx(basePx, vFontScale);
    const vScale = isDedicatedVideo ? Math.max(0.5, Math.min(2.0, videoCfg.scale ?? 1.0)) : overlay.scale || 1;
    const vOpacity = isDedicatedVideo ? Math.max(0.25, Math.min(1, videoCfg.opacity ?? 1.0)) : overlay.opacity ?? 0.95;
    const vRadius = isDedicatedVideo ? `${videoCfg.corner_radius ?? 16}px` : radius;
    const vAnim = isDedicatedVideo ? videoCfg.enable_animations !== false : animOn;
    const vShowHud = isDedicatedVideo ? videoCfg.show_hud !== false : true;
    const vShowRequester = isDedicatedVideo ? videoCfg.show_requester !== false : overlay.show_requester;
    const vShowProgress = isDedicatedVideo ? videoCfg.show_progress !== false : true;
    const vFillCanvas = isDedicatedVideo ? videoCfg.fill_canvas !== false : overlay.video_layout === "fullscreen";
    const vWidth = Math.max(420, Math.min(1920, videoCfg.width ?? 960));
    const vIsMinimal = vTheme === "minimal";
    const vSurface = getThemeSurface(vTheme, isLiveObs);
    const vFontFamily = buildFontStack(isDedicatedVideo ? videoCfg.font_family : overlay.font_family);
    const effectiveVideoSrc = resolvedProxyUrl
      ? videoRetry > 0
        ? `${resolvedProxyUrl}${resolvedProxyUrl.includes("?") ? "&" : "?"}r=${videoRetry}`
        : resolvedProxyUrl
      : undefined;

    if (!isVideoStage || !nowPlaying) {
      if (isLiveObs) {
        // 100% pure transparent when no BV video is active!
        return null;
      }
      const placeholderW = Math.min(vWidth, 720);
      return (
        <ScaledStageBox widthPx={placeholderW} scale={vFillCanvas ? 1 : vScale} fitViewport={false}>
          <div
            className={`flex aspect-video flex-col items-center justify-center px-6 text-center ${
              vIsMinimal ? "border border-dashed border-white/25 bg-black/75" : `border ${vSurface}`
            }`}
            style={{
              width: `${placeholderW}px`,
              borderRadius: vRadius,
              opacity: vOpacity,
              fontFamily: vFontFamily,
            }}
          >
            <Film className="h-12 w-12" style={{ color: vAccent }} />
            <div className="mt-2 font-semibold text-slate-200" style={{ fontSize: vFs(16) }}>
              独立 BV 视频舞台源（无视频播放时在 OBS 中 100% 透明隐藏）
            </div>
            <div className="mt-1 text-slate-400" style={{ fontSize: vFs(12) }}>
              主题、字体、字号、圆角与大小均与点歌板/歌词源完全独立调试
            </div>
          </div>
        </ScaledStageBox>
      );
    }

    const isFullscreen = (isDedicatedVideo && vFillCanvas && isLiveObs) || (!isDedicatedVideo && overlay.video_layout === "fullscreen");
    const isPip = !isDedicatedVideo && overlay.video_layout === "pip";
    const cappedHudFactor = Math.min(
      vFontScale * videoHudScale,
      videoHudScale < 0.85 ? Math.max(0.75, videoHudScale * 1.45) : 2.2,
    );
    const vHudFs = (basePx: number) => scalePx(basePx, cappedHudFactor);

    // IMPORTANT for OBS CEF GPU stability: avoid CSS transform keyframes (`animate-track-enter`)
    // directly on a live OBS `<video>` container, which can cause blank/black compositing frames on some GPUs.
    const applyOuterAnim = vAnim && !(isLiveObs && isDedicatedVideo);
    const fixedVideoWidth = isPip ? 480 : isDedicatedVideo ? vWidth : 760;
    const useFluidWidth = isFullscreen || (isDedicatedVideo && vFillCanvas);

    const videoInner = (
      <div
        className={`relative select-none ${applyOuterAnim ? "animate-track-enter" : ""} ${
          isFullscreen ? "h-full w-full" : useFluidWidth ? "w-full" : ""
        }`}
        style={{
          width: useFluidWidth ? "100%" : `${fixedVideoWidth}px`,
          opacity: vOpacity,
          fontFamily: vFontFamily,
        }}
      >
        <div
          ref={videoContainerRef}
          className={`relative overflow-hidden ${
            isFullscreen
              ? vIsMinimal
                ? "h-full w-full bg-black"
                : `h-full w-full border ${vSurface}`
              : vIsMinimal
              ? "bg-black"
              : `border ${vSurface}`
          }`}
          style={{ borderRadius: useFluidWidth && vIsMinimal ? "0px" : vRadius }}
        >
          {vTheme === "cyber" && (
            <div className="cyber-scanlines pointer-events-none absolute inset-0 z-10 opacity-45" />
          )}

          {effectiveVideoSrc ? (
            <video
              ref={videoRef}
              key={`${nowPlaying.item.id}-${resolvedProxyUrl}-${videoRetry}`}
              src={effectiveVideoSrc}
              autoPlay={status === "playing"}
              playsInline
              preload="auto"
              muted={muted || !audioEnabled}
              className={`w-full bg-black object-contain ${
                isFullscreen ? "h-full" : isPip ? "aspect-video" : "aspect-video"
              }`}
              style={isFullscreen ? { width: "100%", height: "100%", display: "block" } : { display: "block" }}
              onLoadedMetadata={(e) => {
                const v = e.currentTarget;
                v.playbackRate = safeVideoRate;
                const initSeek = Math.max(
                  nowPlaying.initial_seek_secs ?? 0,
                  videoRetry > 0 || isLiveObs ? nowPlaying.position_secs ?? 0 : 0,
                );
                const seekKey = `${nowPlaying.item.id}-${resolvedProxyUrl}-${videoRetry}`;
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
                if (Math.abs(v.playbackRate - safeVideoRate) > 0.01) {
                  v.playbackRate = safeVideoRate;
                }
                if (status !== "playing" || fadeCtrlRef.current.isFadingOut()) return;
                if (v.paused) {
                  v.play().catch((err) => {
                    if (!v.muted && err && String(err.name) === "NotAllowedError") {
                      v.muted = true;
                      v.play().catch(() => {});
                    }
                  });
                }
              }}
              onPlaying={(e) => {
                if (fadeCtrlRef.current.isFadingOut()) return;
                const v = e.currentTarget;
                const wantMuted = muted || !audioEnabled;
                if (!wantMuted && v.muted) {
                  v.muted = false;
                  v.volume = Math.max(0, Math.min(1, Number(volume) || 0));
                }
                if (isLiveObs && onVideoProgress && status === "playing") {
                  lastReportRef.current = performance.now();
                  const safeDur =
                    Number.isFinite(v.duration) && v.duration > 0
                      ? v.duration
                      : nowPlaying.duration_secs;
                  onVideoProgress(nowPlaying.item.id, v.currentTime, safeDur);
                }
              }}
              onSeeked={(e) => {
                if (!isLiveObs || !onVideoProgress || fadeCtrlRef.current.isFadingOut()) return;
                if (status !== "playing") return;
                const v = e.currentTarget;
                lastReportRef.current = performance.now();
                const safeDur =
                  Number.isFinite(v.duration) && v.duration > 0
                    ? v.duration
                    : nowPlaying.duration_secs;
                onVideoProgress(nowPlaying.item.id, v.currentTime, safeDur);
              }}
              onError={() => {
                if (isLiveObs && videoRetry < 4) {
                  if (errorRetryTimerRef.current) window.clearTimeout(errorRetryTimerRef.current);
                  errorRetryTimerRef.current = window.setTimeout(() => {
                    errorRetryTimerRef.current = null;
                    setVideoRetry((n) => (n < 4 ? n + 1 : n));
                  }, 900);
                }
              }}
              onTimeUpdate={(e) => {
                if (!isLiveObs || !onVideoProgress || fadeCtrlRef.current.isFadingOut()) return;
                if (status !== "playing") return;
                const v = e.currentTarget;
                if (v.seeking) return;
                const now = performance.now();
                if (now - lastReportRef.current >= 240) {
                  lastReportRef.current = now;
                  const safeDur =
                    Number.isFinite(v.duration) && v.duration > 0
                      ? v.duration
                      : nowPlaying.duration_secs;
                  onVideoProgress(nowPlaying.item.id, v.currentTime, safeDur);
                }
              }}
              onEnded={() => {
                if (fadeCtrlRef.current.isFadingOut()) return;
                if (isLiveObs && onVideoEnded) {
                  onVideoEnded(nowPlaying.item.id);
                }
              }}
            />
          ) : (
            <div className="relative flex aspect-video w-full flex-col items-center justify-center bg-gradient-to-br from-slate-900 via-[#121933] to-slate-950">
              <Film className="h-14 w-14 opacity-85" style={{ color: vAccent }} />
              <div className="mt-2 font-medium text-slate-200" style={{ fontSize: vFs(15) }}>
                独立 BV 视频舞台源（16:9 联动画面）
              </div>
              {!vFillCanvas && (
                <div className="mt-1 font-mono text-slate-400" style={{ fontSize: vFs(11) }}>
                  固定宽度：{vWidth}px · 缩放 {vScale.toFixed(2)}x
                </div>
              )}
            </div>
          )}

          {/* Video Corner HUD (independently styled & responsively scaled when frame shrinks!) */}
          {vShowHud && (
            <div
              className="pointer-events-none absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/88 via-black/48 to-transparent"
              style={{
                paddingLeft: `${Math.round(20 * videoHudScale)}px`,
                paddingRight: `${Math.round(20 * videoHudScale)}px`,
                paddingBottom: `${Math.round(14 * videoHudScale)}px`,
                paddingTop: `${Math.round(32 * videoHudScale)}px`,
              }}
            >
              <div className="flex items-end justify-between gap-2.5">
                <div className="min-w-0 flex-1">
                  <div className="mb-1 flex flex-wrap items-center gap-1.5">
                    <span
                      className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 font-semibold text-slate-950"
                      style={{ backgroundColor: vAccent, fontSize: vHudFs(11) }}
                    >
                      <Film className="h-3 w-3" />
                      BV 视频点播
                    </span>
                    {vShowRequester && nowPlaying.item.requester.name.trim() && (
                      <span
                        className="inline-flex max-w-[260px] items-center gap-1 rounded-full bg-white/15 px-2 py-0.5 text-slate-100"
                        style={{ fontSize: vHudFs(11) }}
                      >
                        <User className="h-3 w-3 shrink-0 opacity-85" />
                        <OverflowAutoScroller axis="x" disabled={!vAnim} className="min-w-0 flex-1">
                          <span>{nowPlaying.item.requester.name}</span>
                        </OverflowAutoScroller>
                      </span>
                    )}
                    {(() => {
                      const prioBadge = getPriorityBadge(
                        nowPlaying.item.priority,
                        nowPlaying.item.sc_price_cny,
                        nowPlaying.item.requester,
                      );
                      if (!prioBadge) return null;
                      return (
                        <span
                          className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 ${prioBadge.className}`}
                          style={{ fontSize: vHudFs(11) }}
                        >
                          {prioBadge.shortLabel}
                        </span>
                      );
                    })()}
                  </div>
                  <OverflowAutoScroller
                    axis="x"
                    disabled={!vAnim}
                    className="w-full font-bold text-white drop-shadow"
                    style={{ fontSize: vHudFs(18) }}
                  >
                    <span>{nowPlaying.item.media.title}</span>
                  </OverflowAutoScroller>
                  <OverflowAutoScroller
                    axis="x"
                    disabled={!vAnim}
                    className="w-full text-slate-300"
                    style={{ fontSize: vHudFs(13) }}
                  >
                    <span>
                      UP主：{nowPlaying.item.media.artist || "Bilibili"} ·{" "}
                      {nowPlaying.item.media.meta.identifier}
                    </span>
                  </OverflowAutoScroller>
                </div>
                <div
                  className="shrink-0 font-mono tabular-nums text-slate-200"
                  style={{ fontSize: vHudFs(13) }}
                >
                  {formatTime(nowPlaying.position_secs)} / {formatTime(nowPlaying.duration_secs)}
                </div>
              </div>
              {vShowProgress && (
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/20">
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{ width: `${pct}%`, backgroundColor: vAccent }}
                  />
                </div>
              )}
            </div>
          )}
        </div>

        {/* Compact next-up pill under legacy non-fullscreen video */}
        {!isDedicatedVideo && overlay.show_queue && visibleQueue.length > 0 && !isFullscreen && (
          <div
            className={`mt-2.5 flex items-center gap-2 border px-3.5 py-2 text-slate-200 ${themeSurface}`}
            style={{ borderRadius: radius, fontSize: fs(13) }}
          >
            <span className="shrink-0 font-semibold" style={{ color: accent }}>
              下一首
            </span>
            <OverflowAutoScroller
              axis="x"
              disabled={!vAnim}
              className="min-w-0 flex-1 font-medium text-white"
            >
              <span>{visibleQueue[0].media.title}</span>
            </OverflowAutoScroller>
            <span className="ml-auto shrink-0 text-slate-400" style={{ fontSize: fs(12) }}>
              待播 {queue.length} 项
            </span>
          </div>
        )}
      </div>
    );

    return useFluidWidth ? (
      videoInner
    ) : (
      <ScaledStageBox widthPx={fixedVideoWidth} scale={vScale} fitViewport={isLiveObs}>
        {videoInner}
      </ScaledStageBox>
    );
  }

  // =========================================================================
  // 3. SIX ARCHITECTURALLY DISTINCT OBS SONG BOARDS (`?widget=board` / `all`)
  //    glass | vinyl | bar | firefly | cyber | sakura
  // =========================================================================
  const badge = nowPlaying
    ? providerBadge(nowPlaying.item.media.meta.provider, nowPlaying.source_label)
    : null;
  const requesterName = (nowPlaying?.item.requester.name || "").trim();
  const showEmbeddedLyrics = overlay.show_lyrics && !lyricsSeparate;

  return (
    <SongBoardDispatcher
      status={status}
      nowPlaying={nowPlaying}
      queue={queue}
      overlay={overlay}
      coverPalette={coverPalette}
      coverAmbientEnabled={coverAmbientEnabled}
      resolvedCoverUrl={resolvedCoverUrl}
      badge={badge}
      requesterName={requesterName}
      boardTitle={boardTitle}
      boardFontFamily={boardFontFamily}
      marqueeText={marqueeText}
      showMarquee={showMarquee}
      marqueeSpeed={marqueeSpeed}
      marqueeFontSize={marqueeFontSize}
      showEmbeddedLyrics={showEmbeddedLyrics}
      queueAutoScroll={queueAutoScroll}
      animOn={animOn}
      accent={accent}
      radius={radius}
      cardWidth={cardWidth}
      fontScale={fontScale}
      titleFontScale={titleFontScale}
      pct={pct}
      fs={fs}
      isLiveObs={isLiveObs}
      demoClockLoop={demoClockLoop}
      serverPort={serverPort}
      stageSource={stageSource}
    />
  );
};
