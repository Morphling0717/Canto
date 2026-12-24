import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Film } from "lucide-react";
import { ObsOverlayView } from "./ObsOverlayView";
import { DanmakuOverlayWidget } from "./danmaku/DanmakuOverlayWidget";
import { StageFxProvider } from "./theme/CantoStageFxHost";
import { normalizeCantoThemeId, normalizeFxQuality } from "./theme/cantoThemeSuites";
import { useCoverColors } from "../utils/coverColor";
import { resolveLocalAssetUrl } from "../utils/videoFade";
import {
  StageCompositeChildContext,
  StageRenderScaleContext,
  useStageViewport,
} from "../utils/stageViewport";
import {
  computeAspectFitDstRect,
  DEFAULT_SPOUT_COMPOSITE,
  effectiveIncludeEffectLyrics,
  resolveCompositeLayout,
  resolveCompositePlaneAssignments,
  type CompositePlane,
  type CompositeWidgetPlacement,
  type DanmakuAssistantConfig,
  type DiangeConfig,
  type NowPlaying,
  type ObsSourceParam,
  type OverlayConfig,
  type PlayerStatus,
  type QiegeConfig,
  type QueueItem,
  type SpoutCompositeConfig,
} from "../types";

export type CompositeWidgetId = "board" | "lyrics" | "spectrum" | "video" | "danmaku";

export interface CompositeMeasuredBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface StageCompositeViewProps {
  stageSource: ObsSourceParam;
  status: PlayerStatus;
  nowPlaying?: NowPlaying | null;
  /** Internal BV video track (always bound to internal FireflyStage, even if stageSource is external) */
  videoNowPlaying?: NowPlaying | null;
  videoStatus?: PlayerStatus;
  queue: QueueItem[];
  overlay: OverlayConfig;
  composite?: Partial<SpoutCompositeConfig> | null;
  danmaku?: Partial<DanmakuAssistantConfig> | null;
  diange?: DiangeConfig;
  qiege?: QiegeConfig;
  volume: number;
  muted: boolean;
  pauseFadeEnabled?: boolean;
  pauseFadeMs?: number;
  videoPlaybackRate?: number;
  lyricOffsetMs?: number;
  serverPort?: number;
  videoSeekSignal?: { seq: number; trackId: string; secs: number } | null;
  /** When true (`&hud_only=1`), lightweight lyrics are omitted unless `allow_lyrics_with_effect` is enabled. */
  hudOnly?: boolean;
  /** Depth-plane filter for VTuber 2-layer sandwich (`"all"` default, `"back"` behind avatar, `"front"` in front). */
  planeFilter?: "all" | CompositePlane;
  /** Live resolved lyric plane from engine (used when automatic singing/BGM rule drives lightweight lyrics). */
  effectiveLyricPlane?: CompositePlane | null;
  /** When true (`&no_video=1`), skip duplicate `<video>` decode because standalone `Canto - Video` is composited directly in D3D11. */
  disableVideo?: boolean;
  isSpout?: boolean;
  demoWhenIdle?: boolean;
  audioEnabled?: boolean;
  /** Darkroom visual editor: show a crisp 16:9 placeholder for Video when no BV video is active */
  editorShowVideoPlaceholder?: boolean;
  /** Darkroom visual editor: live measured pixel boxes in canvas coordinates for selection handles */
  onReportWidgetBox?: (id: CompositeWidgetId, box: CompositeMeasuredBox | null) => void;
  onVideoProgress?: (trackId: string, pos: number, dur: number) => void;
  onVideoEnded?: (trackId: string) => void;
}

// Lightweight built-in idle demo payload (kept self-contained so `overlay.html` never imports darkroom chunks)
const DEMO_IDLE_NOW_PLAYING: NowPlaying = {
  item: {
    id: "demo-idle-composite",
    media: {
      title: "星光舞台 · 歌匣 Canto",
      artist: "待机演示曲目",
      artists: ["待机演示曲目"],
      album: "Canto Stage",
      cover: { url: "" },
      duration_secs: 215,
      media_kind: "audio",
      meta: { provider: "netease", identifier: "demo" },
    },
    requester: { uid: "0", name: "点歌台待机", is_admin: false, guard_level: 0 },
    playback_mode: "audio_only",
    priority: "normal",
    requested_at_ms: 0,
    is_idle: true,
  },
  effective_mode: "audio_only",
  duration_secs: 215,
  position_secs: 12.2,
  position_at_ms: 0,
  lyrics: [
    {
      lang: "zh",
      lines: [
        {
          time: 10.0,
          end_time: 14.5,
          text: "星光落满舞台 每一拍都为你亮起",
          words: [
            { start: 10.0, duration: 0.45, text: "星" },
            { start: 10.45, duration: 0.45, text: "光" },
            { start: 10.9, duration: 0.4, text: "落" },
            { start: 11.3, duration: 0.45, text: "满" },
            { start: 11.75, duration: 0.45, text: "舞" },
            { start: 12.2, duration: 0.5, text: "台" },
            { start: 12.7, duration: 0.35, text: " " },
            { start: 13.05, duration: 0.45, text: "每" },
            { start: 13.5, duration: 0.5, text: "一" },
            { start: 14.0, duration: 0.5, text: "拍" },
          ],
        },
        {
          time: 14.8,
          end_time: 19.2,
          text: "把喜欢唱给世界听 歌匣与你同频",
          words: [
            { start: 14.8, duration: 0.45, text: "把" },
            { start: 15.25, duration: 0.45, text: "喜" },
            { start: 15.7, duration: 0.45, text: "欢" },
            { start: 16.15, duration: 0.5, text: "唱" },
            { start: 16.65, duration: 0.45, text: "给" },
            { start: 17.1, duration: 0.5, text: "世" },
            { start: 17.6, duration: 0.5, text: "界" },
            { start: 18.1, duration: 0.6, text: "听" },
          ],
        },
      ],
    },
    {
      lang: "trans",
      lines: [
        { time: 10.0, end_time: 14.5, text: "Starlight fills the stage on every beat" },
        { time: 14.8, end_time: 19.2, text: "Singing every favorite melody in sync" },
      ],
    },
  ],
};

interface CompositeFreeSlotProps {
  id: CompositeWidgetId;
  placement: CompositeWidgetPlacement;
  viewportW: number;
  viewportH: number;
  resScale: number;
  clampToSafeBounds: boolean;
  onReportBox?: (id: CompositeWidgetId, box: CompositeMeasuredBox | null) => void;
  children: React.ReactNode;
}

/**
 * Single-authority canonical transform slot inside `StageCompositeView`:
 * - Positions widget center at `(placement.x * W, placement.y * H)`
 * - Applies `resScale * placement.scale` ONCE via Chromium CSS `zoom` (>1) or `transform: scale` (<1)
 * - Clamps measured visual bounds inside `[0, W] × [0, H]` when `clampToSafeBounds` is enabled
 *   so switching to a wider/taller skin NEVER pushes a widget off-screen.
 */
const CompositeFreeSlot: React.FC<CompositeFreeSlotProps> = ({
  id,
  placement,
  viewportW,
  viewportH,
  resScale,
  clampToSafeBounds,
  onReportBox,
  children,
}) => {
  const innerRef = useRef<HTMLDivElement | null>(null);
  const [natSize, setNatSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

  useLayoutEffect(() => {
    const el = innerRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      setNatSize((prev) => (Math.abs(prev.w - w) < 1 && Math.abs(prev.h - h) < 1 ? prev : { w, h }));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const effScale = Math.round(Math.max(0.2, Math.min(3.0, resScale * placement.scale)) * 1000) / 1000;
  const useZoom = effScale > 1.001;
  const useShrink = effScale < 0.999;

  // CSS `zoom` scales `offsetWidth`/`offsetHeight` in Chromium's layout box vs `transform: scale` which doesn't;
  // measuring the unscaled inner content gives deterministic visual dimensions for BOTH paths!
  const visualW = natSize.w > 0 ? natSize.w * effScale : 0;
  const visualH = natSize.h > 0 ? natSize.h * effScale : 0;

  let centerX = placement.x * viewportW;
  let centerY = placement.y * viewportH;
  if (clampToSafeBounds && visualW > 0 && visualH > 0) {
    const halfW = visualW * 0.5;
    const halfH = visualH * 0.5;
    centerX = halfW * 2 >= viewportW ? viewportW * 0.5 : Math.max(halfW, Math.min(viewportW - halfW, centerX));
    centerY = halfH * 2 >= viewportH ? viewportH * 0.5 : Math.max(halfH, Math.min(viewportH - halfH, centerY));
  }

  useEffect(() => {
    if (!onReportBox) return;
    if (visualW > 0 && visualH > 0) {
      onReportBox(id, {
        left: centerX - visualW * 0.5,
        top: centerY - visualH * 0.5,
        width: visualW,
        height: visualH,
      });
    }
    return () => {
      onReportBox(id, null);
    };
  }, [onReportBox, id, centerX, centerY, visualW, visualH]);

  return (
    <div
      className="pointer-events-none absolute"
      style={{
        left: `${Math.round(centerX)}px`,
        top: `${Math.round(centerY)}px`,
        transform: "translate(-50%, -50%)",
        opacity: Math.max(0, Math.min(1, placement.opacity)),
        zIndex: Math.max(20, Math.min(100, Math.round(placement.z_index))),
      }}
    >
      <div
        style={{
          width: visualW > 0 ? `${Math.ceil(visualW)}px` : undefined,
          height: visualH > 0 ? `${Math.ceil(visualH)}px` : undefined,
          position: "relative",
        }}
      >
        <div
          ref={innerRef}
          style={{
            display: "inline-block",
            position: visualW > 0 ? "absolute" : "relative",
            top: 0,
            left: 0,
            zoom: useZoom ? effScale : undefined,
            transform: useShrink ? `scale(${effScale})` : undefined,
            transformOrigin: useShrink ? "top left" : undefined,
          }}
        >
          <StageCompositeChildContext.Provider value={true}>
            <StageRenderScaleContext.Provider value={useZoom ? effScale : 1}>
              {children}
            </StageRenderScaleContext.Provider>
          </StageCompositeChildContext.Provider>
        </div>
      </div>
    </div>
  );
};

/**
 * Responsive free-layout stage composite view (`overlay.html?widget=composite`).
 *
 * Shared 1:1 across Darkroom `06 全包舞台`, OBS Browser Source, and Spout2 `Canto - Stage`:
 * - Independent landscape & portrait layouts with normalized center coordinates
 * - Single-authority canonical transform (`resScale * placement.scale`) with safe-bounds clamping
 * - `Video` strictly locked beneath HUD widgets (`zIndex <= 10` vs `>= 20`) for 3-way parity
 * - 100% pure transparent root (`rgba(0,0,0,0)`) for seamless VTuber `FgOnly` & GPU compositing
 */
export const StageCompositeView: React.FC<StageCompositeViewProps> = ({
  stageSource,
  status,
  nowPlaying,
  videoNowPlaying,
  videoStatus,
  queue,
  overlay,
  composite,
  danmaku,
  diange,
  qiege,
  volume,
  muted,
  pauseFadeEnabled = true,
  pauseFadeMs = 450,
  videoPlaybackRate = 1,
  lyricOffsetMs = 0,
  serverPort = 29580,
  videoSeekSignal = null,
  hudOnly = false,
  planeFilter = "all",
  effectiveLyricPlane = null,
  disableVideo = false,
  isSpout = false,
  demoWhenIdle = false,
  audioEnabled = false,
  editorShowVideoPlaceholder = false,
  onReportWidgetBox,
  onVideoProgress,
  onVideoEnded,
}) => {
  const viewport = useStageViewport(true);

  const cfg: SpoutCompositeConfig = useMemo(
    () => ({
      ...DEFAULT_SPOUT_COMPOSITE,
      ...(composite ?? {}),
    }),
    [composite],
  );

  const { layout } = useMemo(
    () => resolveCompositeLayout(cfg, viewport.w, viewport.h),
    [cfg, viewport.w, viewport.h],
  );
  const planes = useMemo(() => resolveCompositePlaneAssignments(cfg), [cfg]);
  const hasEffectLyrics = effectiveIncludeEffectLyrics(cfg);
  const resolvedLightLyricsPlane: CompositePlane =
    !hasEffectLyrics &&
    cfg.lyric_auto_plane_rule &&
    cfg.lyric_auto_plane_rule !== "manual" &&
    effectiveLyricPlane
      ? effectiveLyricPlane
      : planes.lyrics;
  const matchesPlane = (target: CompositePlane) =>
    planeFilter === "all" || target === planeFilter;

  const clampToSafeBounds = cfg.clamp_to_safe_bounds !== false;
  // Baseline proportional factor normalized against 1080p short edge
  const resScale = Math.max(0.45, Math.min(2.2, Math.min(viewport.w, viewport.h) / 1080));

  const effectiveVideoNp = videoNowPlaying ?? nowPlaying ?? null;
  const effectiveVideoStatus = videoStatus ?? status;
  const videoInPlane = matchesPlane(planes.video);
  const hasRealVideo =
    videoInPlane &&
    !disableVideo &&
    cfg.include_video &&
    Boolean(effectiveVideoNp) &&
    effectiveVideoNp?.effective_mode === "video_stage" &&
    Boolean(effectiveVideoNp?.proxy_url);
  const showVideoSlot =
    hasRealVideo || (videoInPlane && editorShowVideoPlaceholder && cfg.include_video && !disableVideo);

  const allowLyricsWithEffect = Boolean(cfg.allow_lyrics_with_effect);
  const showLightLyrics =
    matchesPlane(resolvedLightLyricsPlane) &&
    cfg.include_lyrics &&
    (!hasEffectLyrics || allowLyricsWithEffect) &&
    (!hudOnly || allowLyricsWithEffect);
  const showSpectrum = cfg.include_spectrum && matchesPlane(planes.spectrum);
  const showBoard = cfg.include_board && matchesPlane(planes.board);
  const showDanmaku = Boolean(cfg.include_danmaku) && matchesPlane(planes.danmaku);

  const isIdle = status === "idle" && !nowPlaying;
  const demoLoop = demoWhenIdle && isIdle;
  const effectiveNp = demoLoop ? DEMO_IDLE_NOW_PLAYING : nowPlaying;
  const effectiveStatus: PlayerStatus = demoLoop ? "playing" : status;

  const danmakuCoverUrl = resolveLocalAssetUrl(effectiveNp?.item.media.cover.url);
  const danmakuCoverPalette = useCoverColors(
    danmakuCoverUrl,
    showDanmaku && danmaku?.color_mode === "cover_auto",
    serverPort,
  );

  // Single shared demand-driven FX host for the entire composite WebView2 (Board + Lyrics + Danmaku)
  const sharedFxTheme = normalizeCantoThemeId(
    danmaku?.theme ?? overlay.theme ?? overlay.lyrics?.theme,
    "nocturne",
  );
  const sharedFxQuality = normalizeFxQuality(
    danmaku?.fx_quality ?? overlay.fx_quality ?? overlay.lyrics?.fx_quality,
  );
  const sharedFxEnabled =
    (overlay.enable_animations !== false || danmaku?.enable_animations !== false) &&
    sharedFxQuality !== "minimal";
  const sharedFxIntensity = Math.max(
    overlay.fx_intensity ?? 1,
    danmaku?.fx_intensity ?? 1,
  );

  const videoDstRect = useMemo(
    () =>
      computeAspectFitDstRect(
        viewport.w,
        viewport.h,
        1920,
        1080,
        layout.video,
        layout.video_fullscreen,
        clampToSafeBounds,
      ),
    [viewport.w, viewport.h, layout.video, layout.video_fullscreen, clampToSafeBounds],
  );

  useEffect(() => {
    if (!onReportWidgetBox) return;
    if (showVideoSlot) {
      onReportWidgetBox("video", {
        left: videoDstRect[0] * viewport.w,
        top: videoDstRect[1] * viewport.h,
        width: videoDstRect[2] * viewport.w,
        height: videoDstRect[3] * viewport.h,
      });
    } else {
      onReportWidgetBox("video", null);
    }
    return () => {
      onReportWidgetBox("video", null);
    };
  }, [onReportWidgetBox, showVideoSlot, videoDstRect, viewport.w, viewport.h]);

  return (
    <StageFxProvider
      theme={sharedFxTheme}
      quality={sharedFxQuality}
      enabled={sharedFxEnabled}
      fxIntensity={sharedFxIntensity}
    >
      <div
        className="relative h-full w-full overflow-hidden select-none"
        style={{ background: "transparent", backgroundColor: "rgba(0, 0, 0, 0)" }}
      >
      {/* Layer 1: BV Video Stage (strictly locked below HUD `zIndex <= 10` for 3-way Darkroom/OBS/Spout2 parity) */}
      {showVideoSlot && (
        <div
          className="pointer-events-none absolute overflow-hidden"
          style={{
            left: `${(videoDstRect[0] * 100).toFixed(4)}%`,
            top: `${(videoDstRect[1] * 100).toFixed(4)}%`,
            width: `${(videoDstRect[2] * 100).toFixed(4)}%`,
            height: `${(videoDstRect[3] * 100).toFixed(4)}%`,
            opacity: Math.max(0, Math.min(1, layout.video.opacity)),
            zIndex: Math.max(0, Math.min(10, Math.round(layout.video.z_index))),
          }}
        >
          {hasRealVideo ? (
            <StageCompositeChildContext.Provider value={true}>
              <ObsOverlayView
                widget="video"
                stageSource="internal"
                status={effectiveVideoStatus}
                nowPlaying={effectiveVideoNp}
                queue={queue}
                overlay={{
                  ...overlay,
                  video: {
                    ...(overlay.video ?? {}),
                    fill_canvas: true,
                  } as OverlayConfig["video"],
                }}
                diange={diange}
                qiege={qiege}
                volume={volume}
                muted={muted}
                pauseFadeEnabled={pauseFadeEnabled}
                pauseFadeMs={pauseFadeMs}
                videoPlaybackRate={videoPlaybackRate}
                lyricOffsetMs={lyricOffsetMs}
                serverPort={serverPort}
                videoSeekSignal={videoSeekSignal}
                isLiveObs={true}
                audioEnabled={audioEnabled}
                onVideoProgress={onVideoProgress}
                onVideoEnded={onVideoEnded}
              />
            </StageCompositeChildContext.Provider>
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center rounded-2xl border-2 border-dashed border-sky-400/55 bg-slate-950/65 px-4 text-center backdrop-blur-sm">
              <Film className="h-9 w-9 text-sky-400" />
              <div className="mt-2 text-sm font-semibold text-slate-100">
                B 站视频画面位（{layout.video_fullscreen ? "满屏自适应" : "画中画 PiP"}）
              </div>
              <div className="mt-0.5 text-xs text-slate-400">
                有人点视频时自动浮现 · 平时 100% 透明隐藏 · 始终位于点歌板与字幕底层
              </div>
            </div>
          )}
        </div>
      )}

      {/* Layer 2: Lightweight Scrolling Lyrics */}
      {showLightLyrics && (
        <CompositeFreeSlot
          id="lyrics"
          placement={layout.lyrics}
          viewportW={viewport.w}
          viewportH={viewport.h}
          resScale={resScale}
          clampToSafeBounds={clampToSafeBounds}
          onReportBox={onReportWidgetBox}
        >
          <ObsOverlayView
            widget="lyrics"
            stageSource={stageSource}
            status={effectiveStatus}
            nowPlaying={effectiveNp}
            queue={queue}
            overlay={overlay}
            diange={diange}
            qiege={qiege}
            volume={volume}
            muted={muted}
            pauseFadeEnabled={pauseFadeEnabled}
            pauseFadeMs={pauseFadeMs}
            videoPlaybackRate={videoPlaybackRate}
            lyricOffsetMs={lyricOffsetMs}
            serverPort={serverPort}
            demoClockLoop={demoLoop}
            isLiveObs={true}
            audioEnabled={false}
          />
        </CompositeFreeSlot>
      )}

      {/* Layer 3: Real-time Audio Spectrum */}
      {showSpectrum && (
        <CompositeFreeSlot
          id="spectrum"
          placement={layout.spectrum}
          viewportW={viewport.w}
          viewportH={viewport.h}
          resScale={resScale}
          clampToSafeBounds={clampToSafeBounds}
          onReportBox={onReportWidgetBox}
        >
          <ObsOverlayView
            widget="spectrum"
            stageSource={stageSource}
            status={effectiveStatus}
            nowPlaying={effectiveNp}
            queue={queue}
            overlay={overlay}
            diange={diange}
            qiege={qiege}
            volume={volume}
            muted={muted}
            pauseFadeEnabled={pauseFadeEnabled}
            pauseFadeMs={pauseFadeMs}
            videoPlaybackRate={videoPlaybackRate}
            lyricOffsetMs={lyricOffsetMs}
            serverPort={serverPort}
            demoClockLoop={demoLoop}
            isLiveObs={true}
            audioEnabled={false}
          />
        </CompositeFreeSlot>
      )}

      {/* Layer 4: Song Board HUD Card */}
      {showBoard && (
        <CompositeFreeSlot
          id="board"
          placement={layout.board}
          viewportW={viewport.w}
          viewportH={viewport.h}
          resScale={resScale}
          clampToSafeBounds={clampToSafeBounds}
          onReportBox={onReportWidgetBox}
        >
          <ObsOverlayView
            widget="board"
            stageSource={stageSource}
            status={effectiveStatus}
            nowPlaying={effectiveNp}
            queue={queue}
            overlay={overlay}
            diange={diange}
            qiege={qiege}
            volume={volume}
            muted={muted}
            pauseFadeEnabled={pauseFadeEnabled}
            pauseFadeMs={pauseFadeMs}
            videoPlaybackRate={videoPlaybackRate}
            lyricOffsetMs={lyricOffsetMs}
            serverPort={serverPort}
            demoClockLoop={demoLoop}
            isLiveObs={true}
            audioEnabled={false}
          />
        </CompositeFreeSlot>
      )}

      {/* Layer 5: Danmaku Assistant Live Stream (Front or Back plane assignable!) */}
      {showDanmaku && layout.danmaku && (
        <CompositeFreeSlot
          id="danmaku"
          placement={layout.danmaku}
          viewportW={viewport.w}
          viewportH={viewport.h}
          resScale={resScale}
          clampToSafeBounds={clampToSafeBounds}
          onReportBox={onReportWidgetBox}
        >
          <DanmakuOverlayWidget
            serverPort={serverPort}
            config={danmaku}
            width={Math.min(460, danmaku?.overlay_width ?? 420)}
            height={Math.min(640, danmaku?.overlay_height ?? 560)}
            isSpout={isSpout}
            demoWhenIdle={demoWhenIdle || editorShowVideoPlaceholder}
            coverPalette={danmakuCoverPalette}
          />
        </CompositeFreeSlot>
      )}
      </div>
    </StageFxProvider>
  );
};
