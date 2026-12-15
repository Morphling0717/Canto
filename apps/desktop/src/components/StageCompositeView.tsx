import React, { useEffect, useMemo, useState } from "react";
import { ObsOverlayView } from "./ObsOverlayView";
import {
  DEFAULT_SPOUT_COMPOSITE,
  type DiangeConfig,
  type NowPlaying,
  type ObsSourceParam,
  type OverlayConfig,
  type PlayerStatus,
  type QiegeConfig,
  type QueueItem,
  type SpoutCompositeConfig,
} from "../types";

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
  /** When true (`&hud_only=1`), lightweight lyrics are omitted because Folia Effect PV renders underneath in D3D11 GPU Compositor. */
  hudOnly?: boolean;
  demoWhenIdle?: boolean;
  audioEnabled?: boolean;
  onVideoProgress?: (trackId: string, pos: number, dur: number) => void;
  onVideoEnded?: (trackId: string) => void;
}

/**
 * Responsive multi-aspect single-channel stage composite view (`overlay.html?widget=composite&spout=1`).
 *
 * Adapts cleanly across 16:9 (720p/1080p/2K/4K), 16:10, 21:9, 32:9, 4:3, 1:1, and 9:16 portrait canvases.
 * Keeps a 100% pure transparent root (`rgba(0,0,0,0)`) so when `hudOnly = true` (Effect PV enabled),
 * the D3D11 Porter-Duff SrcOver GPU Compositor composites this HUD seamlessly above all 18 Folia Effect engines!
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
  demoWhenIdle = false,
  audioEnabled = false,
  onVideoProgress,
  onVideoEnded,
}) => {
  const [viewport, setViewport] = useState<{ w: number; h: number }>(() => ({
    w: typeof window !== "undefined" ? Math.max(1, window.innerWidth) : 1920,
    h: typeof window !== "undefined" ? Math.max(1, window.innerHeight) : 1080,
  }));

  useEffect(() => {
    const sync = () => {
      setViewport({
        w: Math.max(1, window.innerWidth || 1920),
        h: Math.max(1, window.innerHeight || 1080),
      });
    };
    sync();
    window.addEventListener("resize", sync);
    return () => window.removeEventListener("resize", sync);
  }, []);

  const cfg: SpoutCompositeConfig = useMemo(
    () => ({
      ...DEFAULT_SPOUT_COMPOSITE,
      ...(composite ?? {}),
    }),
    [composite],
  );

  const aspect = viewport.w / Math.max(1, viewport.h);
  const isPortrait = aspect < 0.85;
  const isSquare = aspect >= 0.85 && aspect < 1.2;
  const isUltrawide = aspect >= 2.0;

  // Baseline proportional factor normalized against 1080p short edge
  const resScale = Math.max(0.45, Math.min(2.2, Math.min(viewport.w, viewport.h) / 1080));
  const safePad = Math.round(28 * resScale);

  const effectiveVideoNp = videoNowPlaying ?? nowPlaying ?? null;
  const effectiveVideoStatus = videoStatus ?? status;
  const hasActiveVideo =
    cfg.include_video &&
    Boolean(effectiveVideoNp) &&
    effectiveVideoNp?.effective_mode === "video_stage" &&
    Boolean(effectiveVideoNp?.proxy_url);

  const showLightLyrics = !hudOnly && !cfg.include_effect && cfg.include_lyrics;
  const isIdle = status === "idle" && !nowPlaying;
  const demoLoop = demoWhenIdle && isIdle;

  // Responsive board scale & corner placement
  const rawBoardScale = Number.isFinite(cfg.board_scale)
    ? Math.max(0.5, Math.min(1.5, cfg.board_scale))
    : 0.85;
  const boardEffectiveScale = isPortrait
    ? Math.min(rawBoardScale * resScale * 0.92, (viewport.w - safePad * 2) / 560)
    : rawBoardScale * resScale * (isSquare ? 0.86 : 1.0);

  const boardCorner = cfg.board_corner || "top_right";
  const boardPosStyle: React.CSSProperties = useMemo(() => {
    if (isPortrait) {
      const isBottom = boardCorner === "bottom_left" || boardCorner === "bottom_right";
      return {
        position: "absolute",
        left: "50%",
        ...(isBottom ? { bottom: `${Math.round(safePad * 3.8)}px` } : { top: `${safePad}px` }),
        transform: `translateX(-50%) scale(${boardEffectiveScale.toFixed(4)})`,
        transformOrigin: isBottom ? "bottom center" : "top center",
      };
    }
    const base: React.CSSProperties = {
      position: "absolute",
      transform: `scale(${boardEffectiveScale.toFixed(4)})`,
    };
    switch (boardCorner) {
      case "top_left":
        return { ...base, top: `${safePad}px`, left: `${safePad}px`, transformOrigin: "top left" };
      case "bottom_left":
        return {
          ...base,
          bottom: `${safePad}px`,
          left: `${safePad}px`,
          transformOrigin: "bottom left",
        };
      case "bottom_right":
        return {
          ...base,
          bottom: `${safePad}px`,
          right: `${safePad}px`,
          transformOrigin: "bottom right",
        };
      case "top_right":
      default:
        return {
          ...base,
          top: `${safePad}px`,
          right: `${safePad}px`,
          transformOrigin: "top right",
        };
    }
  }, [isPortrait, boardCorner, safePad, boardEffectiveScale]);

  const spectrumScale = isPortrait
    ? Math.min(resScale * (hudOnly ? 0.78 : 0.88), (viewport.w - safePad * 2) / 900)
    : resScale * (hudOnly ? 0.64 : isUltrawide ? 1.05 : 0.92);

  // When composited over Effect PV (`hudOnly = true`), keep the bottom-center translation lane
  // 100% unobstructed: place Spectrum in the opposite bottom corner on landscape/square,
  // or cleanly above the bottom translation subtitle on 9:16 portrait.
  const spectrumPosStyle: React.CSSProperties = useMemo(() => {
    if (!hudOnly) {
      return {
        position: "absolute",
        left: "50%",
        bottom: `${Math.round(safePad * 0.7)}px`,
        transform: `translateX(-50%) scale(${spectrumScale.toFixed(4)})`,
        transformOrigin: "bottom center",
      };
    }
    if (isPortrait) {
      return {
        position: "absolute",
        left: "50%",
        bottom: `${Math.round(112 * resScale)}px`,
        transform: `translateX(-50%) scale(${spectrumScale.toFixed(4)})`,
        transformOrigin: "bottom center",
      };
    }
    const placeRight = boardCorner === "bottom_left";
    return {
      position: "absolute",
      bottom: `${safePad}px`,
      ...(placeRight
        ? { right: `${safePad}px`, transformOrigin: "bottom right" }
        : { left: `${Math.round(safePad * 1.4)}px`, transformOrigin: "bottom left" }),
      transform: `scale(${spectrumScale.toFixed(4)})`,
    };
  }, [hudOnly, isPortrait, boardCorner, safePad, resScale, spectrumScale]);

  const lyricsScale = isPortrait
    ? Math.min(resScale * 0.95, (viewport.w - safePad * 2) / 760)
    : resScale;

  return (
    <div
      className="relative h-screen w-screen overflow-hidden select-none"
      style={{ background: "transparent", backgroundColor: "rgba(0, 0, 0, 0)" }}
    >
      {/* Layer 1: BV Video Stage (auto-appears ONLY during active video_stage playback; 100% transparent otherwise) */}
      {hasActiveVideo && (
        <div
          className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center"
          style={{ padding: isPortrait ? `${safePad}px` : "0px" }}
        >
          <div className={isPortrait ? "w-full aspect-video" : "h-full w-full"}>
            <ObsOverlayView
              widget="video"
              stageSource="internal"
              status={effectiveVideoStatus}
              nowPlaying={effectiveVideoNp}
              queue={queue}
              overlay={overlay}
              diange={diange}
              qiege={qiege}
              volume={volume}
              muted={true}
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
          </div>
        </div>
      )}

      {/* Layer 2: Lightweight Scrolling Lyrics (only when Effect PV underlay is disabled) */}
      {showLightLyrics && (
        <div
          className="pointer-events-none absolute inset-x-0 z-20 flex justify-center"
          style={{
            bottom: cfg.include_spectrum
              ? `${Math.round((isPortrait ? 200 : 150) * resScale)}px`
              : `${Math.round(72 * resScale)}px`,
          }}
        >
          <div
            style={{
              transform: `scale(${lyricsScale.toFixed(4)})`,
              transformOrigin: "bottom center",
            }}
          >
            <ObsOverlayView
              widget="lyrics"
              stageSource={stageSource}
              status={status}
              nowPlaying={nowPlaying}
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
          </div>
        </div>
      )}

      {/* Layer 3: Real-time Audio Spectrum (avoids bottom-center Effect translation when hudOnly=true) */}
      {cfg.include_spectrum && (
        <div className="pointer-events-none z-30" style={spectrumPosStyle}>
          <ObsOverlayView
            widget="spectrum"
            stageSource={stageSource}
            status={status}
            nowPlaying={nowPlaying}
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
        </div>
      )}

      {/* Layer 4: Song Board HUD Card anchored to configurable corner */}
      {cfg.include_board && (
        <div className="pointer-events-none z-40" style={boardPosStyle}>
          <ObsOverlayView
            widget="board"
            stageSource={stageSource}
            status={status}
            nowPlaying={nowPlaying}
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
        </div>
      )}
    </div>
  );
};
