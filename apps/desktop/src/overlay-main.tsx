import "./utils/spoutFrameLimiter";
import React, { useEffect, useMemo, useRef, useState } from "react";
import ReactDOM from "react-dom/client";
import { ObsOverlayView, type ObsWidgetMode } from "./components/ObsOverlayView";
import { StageCompositeView } from "./components/StageCompositeView";
import { DanmakuOverlayWidget } from "./components/danmaku/DanmakuOverlayWidget";
import { GiftFxStandaloneOverlay } from "./components/danmaku/vap/CantoStageMediaFxHost";
import { applyEngineEvent } from "./utils/engineEvents";
import { useCoverColors } from "./utils/coverColor";
import { resolveLocalAssetUrl } from "./utils/videoFade";
import {
  SpoutWidgetFillContext,
  StageRenderScaleContext,
  StageViewportContext,
  useStageViewport,
} from "./utils/stageViewport";
import {
  resolveLyricsWidget,
  resolveVideoWidget,
  stageOutputToNowPlaying,
  type EngineEvent,
  type ObsSourceParam,
  type PlayerStatus,
  type StageSnapshot,
} from "./types";
import "./index.css";

type OverlaySurfaceWidget = ObsWidgetMode | "composite" | "danmaku" | "gift_fx" | "spout_atlas";

interface SpoutAtlasTileSpec {
  id: string;
  widget: "composite" | "board" | "lyrics" | "spectrum" | "video" | "danmaku";
  x: number;
  y: number;
  w: number;
  h: number;
  source?: ObsSourceParam;
  plane?: "all" | "back" | "front";
  hud_only?: boolean;
  no_video?: boolean;
  demo?: boolean;
}

type SpoutAtlasWindow = Window & {
  __cantoUpdateSpoutAtlas?: (specOrJson: string | SpoutAtlasTileSpec[]) => void;
  __cantoPendingAtlas?: string | SpoutAtlasTileSpec[];
};

function parseAtlasSpecParam(raw: string | null): SpoutAtlasTileSpec[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SpoutAtlasTileSpec[]) : [];
  } catch {
    return [];
  }
}

function parseOverlayParams(): {
  widgetMode: OverlaySurfaceWidget;
  sourceParam: ObsSourceParam;
  planeParam: "all" | "back" | "front";
  isSpout: boolean;
  forceMuted: boolean;
  hudOnly: boolean;
  noVideo: boolean;
  demoWhenIdle: boolean;
  initialAtlasTiles: SpoutAtlasTileSpec[];
} {
  const params = new URLSearchParams(window.location.search);
  const w = (params.get("widget") || "").trim().toLowerCase();
  const widgetMode: OverlaySurfaceWidget =
    w === "board" ||
    w === "video" ||
    w === "lyrics" ||
    w === "spectrum" ||
    w === "danmaku" ||
    w === "gift_fx" ||
    w === "all" ||
    w === "composite" ||
    w === "spout_atlas"
      ? w
      : "auto";
  const s = (params.get("source") || "").trim().toLowerCase();
  const sourceParam: ObsSourceParam = s === "internal" || s === "wesing" ? s : "auto";
  const p = (params.get("plane") || "").trim().toLowerCase();
  const planeParam: "all" | "back" | "front" = p === "back" || p === "front" ? p : "all";
  const isSpout = params.get("spout") === "1";
  const forceMuted = params.get("muted") === "1" || isSpout;
  const hudOnly = params.get("hud_only") === "1";
  const noVideo = params.get("no_video") === "1";
  const demoWhenIdle = params.get("demo") === "1";
  const initialAtlasTiles =
    widgetMode === "spout_atlas" ? parseAtlasSpecParam(params.get("atlas")) : [];
  return {
    widgetMode,
    sourceParam,
    planeParam,
    isSpout,
    forceMuted,
    hudOnly,
    noVideo,
    demoWhenIdle,
    initialAtlasTiles,
  };
}

function resolveWidgetRouting(
  snapshot: StageSnapshot,
  widgetMode: OverlaySurfaceWidget,
  sourceParam: ObsSourceParam,
) {
  const isVideoOnly = widgetMode === "video";
  const isLyricsOnly = widgetMode === "lyrics";
  const isSpectrumOnly = widgetMode === "spectrum";

  let effectiveStatus: PlayerStatus = snapshot.status;
  let effectiveNowPlaying = snapshot.now_playing ?? null;
  let effectiveRate =
    snapshot.now_playing?.effective_mode === "video_stage"
      ? (snapshot.config.video_playback_rate ?? 1)
      : 1;

  if (!isVideoOnly) {
    if (sourceParam === "wesing") {
      if (snapshot.wesing_output) {
        effectiveStatus = snapshot.wesing_output.status;
        effectiveNowPlaying = stageOutputToNowPlaying(snapshot.wesing_output);
        effectiveRate = snapshot.wesing_output.playback_rate ?? 1;
      } else {
        effectiveStatus = "idle";
        effectiveNowPlaying = null;
      }
    } else if (sourceParam === "auto" && snapshot.stage_output) {
      const isExternalStage = snapshot.stage_output.source !== "internal";
      const allowExternalForThisWidget =
        isLyricsOnly ||
        isSpectrumOnly ||
        snapshot.config.capture?.show_external_on_board !== false;
      if (isExternalStage && allowExternalForThisWidget) {
        effectiveStatus = snapshot.stage_output.status;
        effectiveNowPlaying = stageOutputToNowPlaying(snapshot.stage_output);
        effectiveRate = snapshot.stage_output.playback_rate ?? 1;
      }
    }
  }

  return { effectiveStatus, effectiveNowPlaying, effectiveRate };
}

const OVERLAY_RETRY_BACKOFF_MS = [2000, 5000, 15000] as const;
const OVERLAY_HEALTHY_RESET_MS = 10_000;

interface OverlayBoundaryProps {
  children: React.ReactNode;
  /** Track / skin / layout signature; changing this gives a fresh recovery attempt. */
  recoveryKey: string;
}

interface OverlayBoundaryState {
  hasError: boolean;
  retryCount: number;
}

/**
 * Bounded auto-recovering Error Boundary for OBS / Spout2 transparent browser sources.
 * Never renders an error box onto a live broadcast stream: stays transparent while backing
 * off (`2s -> 5s -> 15s`, max 3 automatic retries), resets count after 10s of healthy render,
 * and allows a fresh attempt whenever `recoveryKey` changes (e.g. next track or skin switch).
 */
class OverlayBoundedErrorBoundary extends React.Component<
  OverlayBoundaryProps,
  OverlayBoundaryState
> {
  private retryTimer: number | null = null;
  private healthyTimer: number | null = null;

  constructor(props: OverlayBoundaryProps) {
    super(props);
    this.state = { hasError: false, retryCount: 0 };
  }

  static getDerivedStateFromError(): Partial<OverlayBoundaryState> {
    return { hasError: true };
  }

  componentDidCatch(err: unknown, info: React.ErrorInfo): void {
    console.error("[Canto OverlayErrorBoundary] Render exception isolated:", err, info);
    this.clearTimers();
    const attempt = this.state.retryCount;
    if (attempt < OVERLAY_RETRY_BACKOFF_MS.length) {
      const delayMs = OVERLAY_RETRY_BACKOFF_MS[attempt];
      this.retryTimer = window.setTimeout(() => {
        this.retryTimer = null;
        this.setState((prev) => ({
          hasError: false,
          retryCount: prev.retryCount + 1,
        }));
      }, delayMs);
    } else {
      console.error(
        "[Canto OverlayErrorBoundary] Automatic retry budget exhausted; holding transparent until track/skin/layout changes.",
      );
    }
  }

  componentDidUpdate(prevProps: OverlayBoundaryProps, prevState: OverlayBoundaryState): void {
    if (prevProps.recoveryKey !== this.props.recoveryKey) {
      if (this.state.hasError || this.state.retryCount > 0) {
        this.clearTimers();
        this.setState({ hasError: false, retryCount: 0 });
      }
      return;
    }
    if (prevState.hasError && !this.state.hasError && this.state.retryCount > 0) {
      this.clearHealthyTimer();
      this.healthyTimer = window.setTimeout(() => {
        this.healthyTimer = null;
        this.setState((prev) => (prev.hasError ? prev : { ...prev, retryCount: 0 }));
      }, OVERLAY_HEALTHY_RESET_MS);
    }
  }

  componentWillUnmount(): void {
    this.clearTimers();
  }

  private clearHealthyTimer(): void {
    if (this.healthyTimer !== null) {
      window.clearTimeout(this.healthyTimer);
      this.healthyTimer = null;
    }
  }

  private clearTimers(): void {
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    this.clearHealthyTimer();
  }

  render(): React.ReactNode {
    if (this.state.hasError) {
      return null;
    }
    return this.props.children;
  }
}

/**
 * Vector-sharp HiDPI Spout2 wrapper for standalone `Canto - Danmaku`.
 *
 * Spout2 offscreen WebView2 intentionally locks `deviceScaleFactor = 1.0`. When the Danmaku
 * channel outputs at Retina resolutions (e.g. `960×1440` = 2× of `480×720`), we scale the
 * canonical `480px`-wide stage via Chromium native CSS `zoom` (matching `ScaledStageBox` for
 * Board/Lyrics/Spectrum) so CJK fonts, hairline borders, SVGs, and `@2x` art rasterize at
 * crisp physical pixels instead of shrinking tiny or blurring after Shoost upscaling.
 */
const SpoutDanmakuHiDpiSurface: React.FC<{
  isSpout: boolean;
  targetWidth?: number;
  targetHeight?: number;
  children: React.ReactNode;
}> = ({ isSpout, targetWidth = 480, targetHeight = 720, children }) => {
  const viewport = useStageViewport(isSpout);
  const safeW = Math.max(260, Math.min(1200, Math.round(targetWidth || 480)));
  const safeH = Math.max(240, Math.min(1920, Math.round(targetHeight || 720)));
  const scaleW = viewport.w / safeW;
  const scaleH = viewport.h / safeH;
  const fitScale = Math.min(2.5, scaleW, scaleH);
  const hiDpiZoom = isSpout && fitScale > 1.01 ? Math.round(fitScale * 1000) / 1000 : 1;

  const vpAspect = viewport.w / Math.max(1, viewport.h);
  const targetAspect = safeW / Math.max(1, safeH);
  const aspectMismatch = Math.abs(vpAspect - targetAspect) / Math.max(0.25, targetAspect) > 0.18;

  if (!isSpout) {
    if (!aspectMismatch) {
      return <>{children}</>;
    }
    const obsScale = Math.min(1, viewport.w / safeW, viewport.h / safeH);
    return (
      <div
        className="flex h-full w-full items-end justify-center overflow-hidden"
        style={{ background: "transparent", backgroundColor: "rgba(0, 0, 0, 0)" }}
      >
        <div
          style={{
            width: `${safeW}px`,
            height: `${safeH}px`,
            zoom: obsScale < 0.999 ? obsScale : 1,
            overflow: "hidden",
            background: "transparent",
          }}
        >
          {children}
        </div>
      </div>
    );
  }

  const logicalW = viewport.w / hiDpiZoom;
  const logicalH = viewport.h / hiDpiZoom;
  const innerW = aspectMismatch ? Math.min(logicalW, safeW) : logicalW;
  const innerH = aspectMismatch ? Math.min(logicalH, safeH) : logicalH;

  return (
    <StageRenderScaleContext.Provider value={hiDpiZoom}>
      <div
        data-spout-danmaku-zoom={hiDpiZoom}
        style={{
          width: `${logicalW}px`,
          height: `${logicalH}px`,
          zoom: hiDpiZoom,
          overflow: "hidden",
          display: "flex",
          alignItems: aspectMismatch ? "flex-end" : "stretch",
          justifyContent: "center",
          background: "transparent",
          backgroundColor: "rgba(0, 0, 0, 0)",
        }}
      >
        <div
          style={{
            width: `${innerW}px`,
            height: `${innerH}px`,
            overflow: "hidden",
            background: "transparent",
          }}
        >
          {children}
        </div>
      </div>
    </StageRenderScaleContext.Provider>
  );
};

const ObsOverlayApp: React.FC = () => {
  const {
    widgetMode,
    sourceParam,
    planeParam,
    isSpout,
    forceMuted,
    hudOnly,
    noVideo,
    demoWhenIdle,
    initialAtlasTiles,
  } = useMemo(() => parseOverlayParams(), []);

  const [snapshot, setSnapshot] = useState<StageSnapshot | null>(null);
  const [atlasTiles, setAtlasTiles] = useState<SpoutAtlasTileSpec[]>(initialAtlasTiles);
  const [videoSeekSignal, setVideoSeekSignal] = useState<{
    seq: number;
    trackId: string;
    secs: number;
  } | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const resyncTimerRef = useRef<number | null>(null);
  const hasWsSnapshotRef = useRef(false);

  // Hot-update hook for Rust `SpoutHudAtlas` so toggling/resizing tiles never reloads WebView2!
  useEffect(() => {
    if (widgetMode !== "spout_atlas") return;
    const win = window as SpoutAtlasWindow;
    const applySpec = (specOrJson: string | SpoutAtlasTileSpec[]) => {
      try {
        const next =
          typeof specOrJson === "string"
            ? (JSON.parse(specOrJson) as SpoutAtlasTileSpec[])
            : specOrJson;
        if (Array.isArray(next)) {
          setAtlasTiles(next);
        }
      } catch {
        // ignore malformed hot-update payload
      }
    };
    if (win.__cantoPendingAtlas) {
      applySpec(win.__cantoPendingAtlas);
      delete win.__cantoPendingAtlas;
    }
    win.__cantoUpdateSpoutAtlas = applySpec;
    return () => {
      delete win.__cantoUpdateSpoutAtlas;
    };
  }, [widgetMode]);

  const fetchFreshSnapshot = async () => {
    try {
      const res = await fetch("/api/snapshot", { cache: "no-store" });
      if (res.ok) {
        const snap = (await res.json()) as StageSnapshot;
        setSnapshot(snap);
      }
    } catch {
      // ignore transient HTTP errors
    }
  };

  useEffect(() => {
    let closed = false;
    let timer: number | null = null;
    let openFallbackTimer: number | null = null;

    const connect = () => {
      if (closed) return;
      hasWsSnapshotRef.current = false;
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      const host = window.location.host || "127.0.0.1:29580";
      const ws = new WebSocket(`${proto}//${host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        if (openFallbackTimer) window.clearTimeout(openFallbackTimer);
        openFallbackTimer = window.setTimeout(() => {
          if (!closed && !hasWsSnapshotRef.current) {
            fetchFreshSnapshot();
          }
        }, 400);
      };

      ws.onmessage = (evt) => {
        try {
          const ev = JSON.parse(evt.data) as EngineEvent;
          // Ignore irrelevant chat/room/toast/update events so OBS/Spout surfaces never re-render on chat bursts
          if (
            ev.event === "danmaku_received" ||
            ev.event === "rooms_updated" ||
            ev.event === "room_status_changed" ||
            ev.event === "toast" ||
            ev.event === "update_checked"
          ) {
            return;
          }
          if (ev.event === "snapshot") {
            hasWsSnapshotRef.current = true;
          } else if (ev.event === "video_seek") {
            setVideoSeekSignal((prev) => ({
              seq: (prev?.seq ?? 0) + 1,
              trackId: ev.data.track_id,
              secs: ev.data.position_secs,
            }));
          }
          setSnapshot((prev) => applyEngineEvent(prev, ev));
        } catch {
          // ignore malformed payload
        }
      };

      ws.onclose = () => {
        if (!closed) {
          timer = window.setTimeout(connect, 2000);
        }
      };
    };

    connect();
    return () => {
      closed = true;
      if (timer) window.clearTimeout(timer);
      if (openFallbackTimer) window.clearTimeout(openFallbackTimer);
      if (resyncTimerRef.current) window.clearTimeout(resyncTimerRef.current);
      wsRef.current?.close();
    };
  }, []);

  // Self-healing guard: if OBS sees an active video_stage track missing proxy_url (e.g. missed WS event
  // during a mode switch), immediately re-fetch /api/snapshot so the video source never stays stuck blank!
  useEffect(() => {
    const np = snapshot?.now_playing;
    if (
      np &&
      np.effective_mode === "video_stage" &&
      !np.proxy_url &&
      (snapshot.status === "playing" || np.position_secs > 0)
    ) {
      if (resyncTimerRef.current) window.clearTimeout(resyncTimerRef.current);
      resyncTimerRef.current = window.setTimeout(() => {
        fetchFreshSnapshot();
      }, 350);
    }
    return () => {
      if (resyncTimerRef.current) {
        window.clearTimeout(resyncTimerRef.current);
        resyncTimerRef.current = null;
      }
    };
  }, [
    snapshot?.status,
    snapshot?.now_playing?.item.id,
    snapshot?.now_playing?.effective_mode,
    snapshot?.now_playing?.proxy_url,
    snapshot?.now_playing?.position_secs,
  ]);

  // Memoize viewport `{ w, h }` objects per atlas tile so 4Hz ticks never invalidate context consumers
  const atlasViewportMap = useMemo(() => {
    const map = new Map<string, { w: number; h: number }>();
    for (const tile of atlasTiles) {
      map.set(tile.id, { w: tile.w, h: tile.h });
    }
    return map;
  }, [atlasTiles]);

  const danmakuCoverUrl = resolveLocalAssetUrl(snapshot?.now_playing?.item.media.cover.url);
  const wantStandaloneDanmakuCover = Boolean(
    snapshot &&
      snapshot.config.danmaku?.color_mode === "cover_auto" &&
      (widgetMode === "danmaku" ||
        (widgetMode === "spout_atlas" && atlasTiles.some((t) => t.widget === "danmaku"))),
  );
  const danmakuCoverPalette = useCoverColors(
    danmakuCoverUrl,
    wantStandaloneDanmakuCover,
    snapshot?.config.server_port ?? 29580,
  );

  if (!snapshot) return null;

  const sendWs = (payload: Record<string, unknown>) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(payload));
    }
  };

  const videoFillCanvas = resolveVideoWidget(snapshot.config.overlay).fill_canvas;
  const allowVideoAudio = !forceMuted && snapshot.config.video_audio_output === "obs_overlay";
  const lyricsAlign = resolveLyricsWidget(snapshot.config.overlay).align;
  const lyricsJustify =
    lyricsAlign === "left"
      ? "justify-start"
      : lyricsAlign === "right"
      ? "justify-end"
      : "justify-center";

  const renderSingleWidget = (
    wMode: ObsWidgetMode | "composite" | "danmaku" | "gift_fx",
    sParam: ObsSourceParam,
    tileHudOnly: boolean,
    tileNoVideo: boolean,
    tileDemo: boolean,
    tilePlane: "all" | "back" | "front" = "all",
  ) => {
    if (wMode === "gift_fx") {
      return <GiftFxStandaloneOverlay serverPort={snapshot.config.server_port} />;
    }
    if (wMode === "danmaku") {
      return (
        <SpoutDanmakuHiDpiSurface
          isSpout={isSpout}
          targetWidth={snapshot.config.danmaku?.overlay_width}
          targetHeight={snapshot.config.danmaku?.overlay_height}
        >
          <DanmakuOverlayWidget
            serverPort={snapshot.config.server_port}
            config={snapshot.config.danmaku}
            isSpout={isSpout}
            demoWhenIdle={tileDemo}
            fillParent={true}
            coverPalette={danmakuCoverPalette}
          />
        </SpoutDanmakuHiDpiSurface>
      );
    }

    const { effectiveStatus, effectiveNowPlaying, effectiveRate } = resolveWidgetRouting(
      snapshot,
      wMode,
      sParam,
    );

    if (wMode === "composite") {
      return (
        <StageCompositeView
          stageSource={sParam}
          status={effectiveStatus}
          nowPlaying={effectiveNowPlaying}
          videoNowPlaying={snapshot.now_playing ?? null}
          videoStatus={snapshot.status}
          queue={snapshot.queue}
          overlay={snapshot.config.overlay}
          composite={snapshot.config.spout?.composite_options}
          danmaku={snapshot.config.danmaku}
          diange={snapshot.config.diange}
          qiege={snapshot.config.qiege}
          volume={snapshot.config.video_volume ?? snapshot.config.volume}
          muted={forceMuted || snapshot.config.muted}
          pauseFadeEnabled={snapshot.config.pause_fade_enabled !== false}
          pauseFadeMs={snapshot.config.pause_fade_ms ?? 450}
          videoPlaybackRate={effectiveRate}
          lyricOffsetMs={snapshot.config.lyric_offset_ms ?? 0}
          serverPort={snapshot.config.server_port}
          videoSeekSignal={videoSeekSignal}
          hudOnly={tileHudOnly}
          planeFilter={tilePlane}
          effectiveLyricPlane={snapshot.effective_lyric_plane ?? null}
          disableVideo={tileNoVideo}
          isSpout={isSpout}
          demoWhenIdle={tileDemo}
          audioEnabled={allowVideoAudio}
          onVideoProgress={
            isSpout
              ? undefined
              : (trackId, pos, dur) =>
                  sendWs({
                    cmd: "video_progress",
                    track_id: trackId,
                    position_secs: pos,
                    duration_secs: dur,
                  })
          }
          onVideoEnded={
            isSpout ? undefined : (trackId) => sendWs({ cmd: "video_ended", track_id: trackId })
          }
        />
      );
    }

    const isVideoOnly = wMode === "video";
    const isLyricsOnly = wMode === "lyrics";
    const isSpectrumOnly = wMode === "spectrum";
    const isCombinedFullscreenVideo =
      (wMode === "all" ||
        (wMode === "auto" && snapshot.config.overlay.separate_video_source === false)) &&
      snapshot.config.overlay.video_layout === "fullscreen" &&
      effectiveNowPlaying?.effective_mode === "video_stage";
    const isSpoutStandaloneWidget =
      isSpout && !isVideoOnly && !isCombinedFullscreenVideo;

    const wrapperClass =
      (isVideoOnly && videoFillCanvas) || isCombinedFullscreenVideo
        ? "h-full w-full"
        : isSpoutStandaloneWidget
        ? isLyricsOnly
          ? `flex h-full w-full items-center ${lyricsJustify} p-6`
          : isSpectrumOnly
          ? "flex h-full w-full items-center justify-center p-4"
          : "flex h-full w-full items-start justify-center p-5"
        : isLyricsOnly
        ? `flex w-full ${lyricsJustify} px-3 py-4`
        : isSpectrumOnly
        ? "flex w-full justify-center p-2"
        : "p-2";

    const viewNode = (
      <div
        className={wrapperClass}
        style={{ background: "transparent", backgroundColor: "rgba(0, 0, 0, 0)" }}
      >
        <ObsOverlayView
          widget={wMode}
          stageSource={sParam}
          status={effectiveStatus}
          nowPlaying={effectiveNowPlaying}
          queue={snapshot.queue}
          overlay={snapshot.config.overlay}
          diange={snapshot.config.diange}
          qiege={snapshot.config.qiege}
          volume={snapshot.config.video_volume ?? snapshot.config.volume}
          muted={forceMuted || snapshot.config.muted}
          pauseFadeEnabled={snapshot.config.pause_fade_enabled !== false}
          pauseFadeMs={snapshot.config.pause_fade_ms ?? 450}
          videoPlaybackRate={effectiveRate}
          lyricOffsetMs={snapshot.config.lyric_offset_ms ?? 0}
          serverPort={snapshot.config.server_port}
          demoClockLoop={tileDemo && effectiveStatus === "idle"}
          videoSeekSignal={videoSeekSignal}
          isLiveObs={true}
          audioEnabled={allowVideoAudio}
          onVideoProgress={
            isSpout
              ? undefined
              : (trackId, pos, dur) =>
                  sendWs({
                    cmd: "video_progress",
                    track_id: trackId,
                    position_secs: pos,
                    duration_secs: dur,
                  })
          }
          onVideoEnded={
            isSpout ? undefined : (trackId) => sendWs({ cmd: "video_ended", track_id: trackId })
          }
        />
      </div>
    );

    return isSpoutStandaloneWidget ? (
      <SpoutWidgetFillContext.Provider value={true}>{viewNode}</SpoutWidgetFillContext.Provider>
    ) : (
      viewNode
    );
  };

  const recoveryKey = [
    widgetMode,
    snapshot.now_playing?.item.id ?? "idle",
    snapshot.stage_output?.title ?? "",
    snapshot.config.overlay.theme,
    snapshot.config.overlay.lyrics?.theme ?? "",
    snapshot.config.overlay.effect?.mode ?? "",
    snapshot.config.overlay.video?.theme ?? "",
    snapshot.config.danmaku?.skin ?? "",
    snapshot.effective_lyric_plane ?? "",
  ].join("|");

  if (widgetMode === "spout_atlas") {
    return (
      <div
        className="relative h-full w-full overflow-hidden select-none"
        style={{ background: "transparent", backgroundColor: "rgba(0, 0, 0, 0)" }}
      >
        {atlasTiles.map((tile) => {
          const tileSource: ObsSourceParam =
            tile.source === "internal" || tile.source === "wesing" ? tile.source : "auto";
          const tilePlane: "all" | "back" | "front" =
            tile.plane === "back" || tile.plane === "front" ? tile.plane : "all";
          return (
            <div
              key={tile.id}
              style={{
                position: "absolute",
                left: `${tile.x}px`,
                top: `${tile.y}px`,
                width: `${tile.w}px`,
                height: `${tile.h}px`,
                overflow: "hidden",
                background: "transparent",
                backgroundColor: "rgba(0, 0, 0, 0)",
              }}
            >
              <StageViewportContext.Provider
                value={atlasViewportMap.get(tile.id) ?? { w: tile.w, h: tile.h }}
              >
                <OverlayBoundedErrorBoundary recoveryKey={`${tile.id}|${recoveryKey}`}>
                  {renderSingleWidget(
                    tile.widget,
                    tileSource,
                    Boolean(tile.hud_only),
                    Boolean(tile.no_video),
                    Boolean(tile.demo),
                    tilePlane,
                  )}
                </OverlayBoundedErrorBoundary>
              </StageViewportContext.Provider>
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <OverlayBoundedErrorBoundary recoveryKey={recoveryKey}>
      {renderSingleWidget(widgetMode, sourceParam, hudOnly, noVideo, demoWhenIdle, planeParam)}
    </OverlayBoundedErrorBoundary>
  );
};

ReactDOM.createRoot(document.getElementById("overlay-root")!).render(
  <React.StrictMode>
    <OverlayBoundedErrorBoundary recoveryKey="overlay-root">
      <ObsOverlayApp />
    </OverlayBoundedErrorBoundary>
  </React.StrictMode>,
);
