import React, { useEffect, useMemo, useRef } from "react";
import type { BoardLayoutId } from "../../types";
import { ScaledStageBox } from "../ScaledStageBox";
import {
  CantoStageFxHost,
  useSharedStageFx,
  type CantoStageFxHandle,
} from "../theme/CantoStageFxHost";
import {
  resolveCantoSurfaceTokens,
  resolveCoutureColorVars,
  resolveOverlayBoardConfig,
} from "../theme/cantoThemeSuites";
import {
  buildExternalPackRootCssVars,
  ExternalPackSceneLayers,
  hasCustomPackOrnaments,
  isPureCanvasPack,
  packReplacesNativeFrameBox,
  resolveBaseCoutureSuite,
  resolveExternalPackVariantId,
  useExternalThemePack,
} from "../theme/externalThemePacks";
import { BoardBroadcastBar } from "./BoardBroadcastBar";
import { BoardCyberHud } from "./BoardCyberHud";
import { BoardGlass } from "./BoardGlass";
import { BoardInkBlossom } from "./BoardInkBlossom";
import { BoardOrbital } from "./BoardOrbital";
import { BoardTurntable } from "./BoardTurntable";
import { boardThemeRegistry } from "./platform/boardThemeRegistry";
import { useBoardAudio } from "./useBoardAudio";
import type { SongBoardProps } from "./boardTypes";

export type SongBoardDispatcherProps = Omit<
  SongBoardProps,
  | "audioRef"
  | "resolvedCfg"
  | "tokens"
  | "coutureCssVars"
  | "ambientOn"
  | "coverSizePx"
  | "resolveCoverRadius"
  | "showFxCanvas"
  | "fsTitle"
  | "fsSong"
  | "fsMeta"
  | "fsQueue"
  | "fsLyric"
  | "boardTextStyle"
>;

const AUDIO_ENABLED_LAYOUTS = new Set<BoardLayoutId>([
  "orbital_timeline",
  "tactical_hud",
  "broadcast_bar",
  "editorial_scroll",
]);

function scalePx(basePx: number, factor: number): string {
  return `${Math.round(basePx * factor * 10) / 10}px`;
}

/**
 * Dispatches OBS `?widget=board` to one of the 6 architecturally distinct spatial layouts,
 * decoupling layout strictly from the 14 unified Canto couture surface themes + 6 independent
 * section font scalers + demand-driven track-change GPU particle celebrations.
 */
export const SongBoardDispatcher: React.FC<SongBoardDispatcherProps> = (props) => {
  const resolvedCfg = useMemo(
    () => resolveOverlayBoardConfig(props.overlay),
    [props.overlay],
  );
  const extPack = useExternalThemePack(resolvedCfg.theme, props.serverPort);
  const packHasOrnaments = hasCustomPackOrnaments(extPack);

  const tokens = useMemo(
    () =>
      resolveCantoSurfaceTokens({
        theme: resolvedCfg.theme,
        accentColor: resolvedCfg.accent_color,
        secondaryColor: resolvedCfg.accent_secondary_color,
        textColor: resolvedCfg.text_color,
        mutedColor: resolvedCfg.muted_text_color,
        strokeColor: resolvedCfg.stroke_color,
        bgColor: resolvedCfg.bg_color,
        frameBorderColor: resolvedCfg.frame_border_color,
        cardBgColor: resolvedCfg.card_bg_color,
        cardBorderColor: resolvedCfg.card_border_color,
        bgOpacity: resolvedCfg.bg_opacity,
        cardBgOpacity: resolvedCfg.card_bg_opacity,
        strokeWidth: resolvedCfg.stroke_width,
        textShadowStrength: resolvedCfg.text_shadow_strength,
        coverPalette: props.coverPalette,
        colorMode: resolvedCfg.color_mode,
      }),
    [resolvedCfg, props.coverPalette, extPack],
  );

  const showFxCanvas =
    props.animOn && resolvedCfg.fx_quality !== "minimal" && resolvedCfg.fx_intensity > 0.02;

  const wantsLiveAudio =
    showFxCanvas &&
    props.status === "playing" &&
    AUDIO_ENABLED_LAYOUTS.has(resolvedCfg.board_layout);
  const audioRef = useBoardAudio(wantsLiveAudio, props.serverPort, props.stageSource);

  const sharedFx = useSharedStageFx();
  const localFxRef = useRef<CantoStageFxHandle | null>(null);
  const prevTrackIdRef = useRef<string | null>(props.nowPlaying?.item.id ?? null);

  // Demand-driven track-change celebration burst (0 WebGL contexts while idle!)
  useEffect(() => {
    const nextId = props.nowPlaying?.item.id ?? null;
    const prevId = prevTrackIdRef.current;
    prevTrackIdRef.current = nextId;

    if (!nextId || !prevId || nextId === prevId) return;
    if (!showFxCanvas) return;

    const burstPayload = {
      id: `board-track-${nextId}`,
      theme: resolvedCfg.theme,
      accent: tokens.accent,
      secondary: tokens.secondary,
      priority: "normal" as const,
      intensity: resolvedCfg.fx_intensity * 0.85,
      originX: 0.25,
      originY: 0.35,
      coalesceKey: "board-track-swap",
    };

    if (sharedFx) {
      sharedFx.submitBurst(burstPayload);
    } else {
      localFxRef.current?.triggerBurst(burstPayload);
    }
  }, [
    props.nowPlaying?.item.id,
    showFxCanvas,
    resolvedCfg.theme,
    resolvedCfg.fx_intensity,
    tokens.accent,
    tokens.secondary,
    sharedFx,
  ]);

  const effectiveAccent = tokens.accent;

  const baseFontScale = resolvedCfg.font_scale;
  const fs = (basePx: number) => scalePx(basePx, baseFontScale);
  const fsTitle = (basePx: number) =>
    scalePx(basePx, baseFontScale * resolvedCfg.title_font_scale);
  const fsSong = (basePx: number) =>
    scalePx(basePx, baseFontScale * resolvedCfg.song_title_font_scale);
  const fsMeta = (basePx: number) =>
    scalePx(basePx, baseFontScale * resolvedCfg.meta_font_scale);
  const fsQueue = (basePx: number) =>
    scalePx(basePx, baseFontScale * resolvedCfg.queue_font_scale);
  const fsLyric = (basePx: number) =>
    scalePx(basePx, baseFontScale * resolvedCfg.lyric_font_scale);

  const boardTextStyle = useMemo<React.CSSProperties>(
    () => ({
      fontFamily: props.boardFontFamily,
      fontWeight: Math.max(500, resolvedCfg.font_weight),
      letterSpacing:
        resolvedCfg.letter_spacing !== 0 ? `${resolvedCfg.letter_spacing}px` : undefined,
      lineHeight: resolvedCfg.line_height,
      textShadow: tokens.textShadowCss !== "none" ? tokens.textShadowCss : undefined,
      paintOrder: tokens.textStrokeCss ? "stroke fill" : undefined,
      WebkitTextStroke: tokens.textStrokeCss,
      color: tokens.textPrimary,
    }),
    [
      props.boardFontFamily,
      resolvedCfg.font_weight,
      resolvedCfg.letter_spacing,
      resolvedCfg.line_height,
      tokens.textShadowCss,
      tokens.textStrokeCss,
      tokens.textPrimary,
    ],
  );

  const effectiveWidth =
    resolvedCfg.board_layout === "broadcast_bar"
      ? Math.max(resolvedCfg.card_width, 640)
      : resolvedCfg.board_layout === "turntable_deck"
        ? Math.max(resolvedCfg.card_width, 580)
        : resolvedCfg.card_width;

  const coutureColorResult = useMemo(
    () =>
      resolveCoutureColorVars({
        theme: resolvedCfg.theme,
        colorMode: resolvedCfg.color_mode,
        accentColor: resolvedCfg.accent_color,
        secondaryColor: resolvedCfg.accent_secondary_color,
        bgColor: resolvedCfg.bg_color,
        coverPalette: props.coverPalette,
        ornamentHueSync: resolvedCfg.ornament_hue_sync,
      }),
    [resolvedCfg, props.coverPalette, extPack],
  );

  const coutureCssVars = useMemo<React.CSSProperties>(
    () => ({
      ...(coutureColorResult.cssVars as React.CSSProperties),
      ["--couture-ornament-scale" as string]: String(
        Math.max(0.6, Math.min(1.4, resolvedCfg.ornament_scale || 1)),
      ),
      ["--couture-card-opacity" as string]: String(resolvedCfg.card_bg_opacity),
    }),
    [coutureColorResult.cssVars, resolvedCfg.ornament_scale, resolvedCfg.card_bg_opacity],
  );

  const ambientOn = props.animOn && resolvedCfg.ambient_motion_enabled;
  const coverSizePx = Math.round(Math.max(48, Math.min(128, 80 * resolvedCfg.cover_scale)));
  const resolveCoverRadius = (themeDefaultRadius: string): string => {
    switch (resolvedCfg.cover_shape) {
      case "disc":
        return "50%";
      case "rounded":
        return "12px";
      case "chamfer":
        return "2px";
      default:
        return themeDefaultRadius;
    }
  };

  const isCanvasBase = isPureCanvasPack(extPack);
  const boardOrientation =
    resolvedCfg.board_layout === "broadcast_bar" ? "ribbon" : "landscape";
  const extVariantId = resolveExternalPackVariantId(extPack);
  const packSuppliesFrame = packReplacesNativeFrameBox(extPack, {
    target: "board",
    orientation: boardOrientation,
    layoutId: resolvedCfg.board_layout,
    variantId: extVariantId,
  });

  const effectiveResolvedCfg = useMemo(
    () =>
      extPack && !isCanvasBase && packHasOrnaments
        ? {
            ...resolvedCfg,
            show_ornaments: false,
            show_stage_frame: packSuppliesFrame
              ? false
              : resolvedCfg.show_stage_frame,
          }
        : resolvedCfg,
    [extPack, isCanvasBase, packHasOrnaments, packSuppliesFrame, resolvedCfg],
  );

  const fullProps: SongBoardProps = {
    ...props,
    resolvedCfg: effectiveResolvedCfg,
    tokens,
    coutureCssVars,
    ambientOn,
    coverSizePx,
    resolveCoverRadius,
    accent: effectiveAccent,
    radius: `${resolvedCfg.corner_radius}px`,
    cardWidth: effectiveWidth,
    fontScale: baseFontScale,
    titleFontScale: resolvedCfg.title_font_scale,
    showFxCanvas,
    fs,
    fsTitle,
    fsSong,
    fsMeta,
    fsQueue,
    fsLyric,
    boardTextStyle,
    audioRef,
  };

  const boardLookupTheme = isCanvasBase
    ? "canvas"
    : extPack
      ? resolveBaseCoutureSuite(extPack, "nocturne")
      : resolvedCfg.theme;

  const boardRootRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = boardRootRef.current;
    if (!el) return;
    if (!wantsLiveAudio && props.status !== "playing") {
      el.style.setProperty("--canto-audio-level", "0");
      el.style.setProperty("--canto-audio-bass", "0");
      return;
    }
    const id = window.setInterval(() => {
      const a = audioRef.current;
      const lvl = Math.max(0, Math.min(1, (a.rms ?? 0) * 2.2));
      const bass = Math.max(0, Math.min(1, a.bass ?? lvl));
      el.style.setProperty("--canto-audio-level", lvl.toFixed(3));
      el.style.setProperty("--canto-audio-bass", bass.toFixed(3));
    }, 36);
    return () => {
      window.clearInterval(id);
      el.style.setProperty("--canto-audio-level", "0");
      el.style.setProperty("--canto-audio-bass", "0");
    };
  }, [wantsLiveAudio, props.status, audioRef]);

  const packRootVars = useMemo(
    () => buildExternalPackRootCssVars(extPack, props.serverPort),
    [extPack, props.serverPort],
  );

  const coutureBoard = useMemo(
    () =>
      resolvedCfg.board_layout === "orbital_timeline"
        ? boardThemeRegistry.get(boardLookupTheme)
        : undefined,
    [resolvedCfg.board_layout, boardLookupTheme],
  );

  // Zero-CLS prewarm of couture board PNG & SVG assets
  useEffect(() => {
    if (!coutureBoard) return;
    for (const url of coutureBoard.manifest.assets) {
      const img = new Image();
      img.decoding = "async";
      img.src = url;
    }
  }, [coutureBoard]);

  let boardNode: React.ReactNode;
  if (coutureBoard) {
    const CoutureRenderer = coutureBoard.Renderer;
    boardNode = <CoutureRenderer {...fullProps} />;
  } else {
    switch (resolvedCfg.board_layout) {
      case "card_bento":
        boardNode = <BoardGlass {...fullProps} />;
        break;
      case "turntable_deck":
        boardNode = <BoardTurntable {...fullProps} />;
        break;
      case "broadcast_bar":
        boardNode = <BoardBroadcastBar {...fullProps} />;
        break;
      case "tactical_hud":
        boardNode = <BoardCyberHud {...fullProps} />;
        break;
      case "editorial_scroll":
        boardNode = <BoardInkBlossom {...fullProps} />;
        break;
      case "orbital_timeline":
      default:
        boardNode = <BoardOrbital {...fullProps} />;
        break;
    }
  }

  return (
    <ScaledStageBox
      widthPx={effectiveWidth}
      scale={resolvedCfg.scale}
      fitViewport={props.isLiveObs}
      stableRefHeightPx={Math.round(effectiveWidth * 1.15)}
      viewportPadding={24}
    >
      <div
        ref={boardRootRef}
        className="relative"
        data-canto-ext-theme={extPack ? extPack.id : undefined}
        data-canto-source="board"
        data-canto-layout={resolvedCfg.board_layout}
        data-canto-orientation={
          resolvedCfg.board_layout === "broadcast_bar" ? "ribbon" : "landscape"
        }
        data-canto-variant={extPack ? extVariantId : "default"}
        data-canto-polarity={
          extPack
            ? extPack.polarity === "light"
              ? "light"
              : "dark"
            : tokens.isLight
              ? "light"
              : "dark"
        }
        data-canto-playing={props.status === "playing" ? "true" : "false"}
        data-canto-hollow={resolvedCfg.bg_opacity <= 0.01 ? "true" : "false"}
        style={{ ...packRootVars, isolation: "isolate" }}
      >
        {boardNode}
        {extPack && resolvedCfg.board_layout === "orbital_timeline" && packHasOrnaments && (
          <ExternalPackSceneLayers
            pack={extPack}
            serverPort={props.serverPort}
            target="board"
            orientation="landscape"
            layoutId={resolvedCfg.board_layout}
            variantId={extVariantId}
            bgOpacity={resolvedCfg.bg_opacity}
            showFrame={resolvedCfg.show_stage_frame}
            frameOpacity={resolvedCfg.frame_opacity}
            showOrnaments={resolvedCfg.show_ornaments}
            ornamentScale={resolvedCfg.ornament_scale}
            ambientOn={ambientOn}
            ornamentHueSync={resolvedCfg.ornament_hue_sync}
          />
        )}
        {!sharedFx && (
          <CantoStageFxHost
            hostRef={localFxRef}
            theme={resolvedCfg.theme}
            quality={resolvedCfg.fx_quality}
            enabled={showFxCanvas}
            fxIntensity={resolvedCfg.fx_intensity}
            className="z-30"
          />
        )}
      </div>
    </ScaledStageBox>
  );
};
