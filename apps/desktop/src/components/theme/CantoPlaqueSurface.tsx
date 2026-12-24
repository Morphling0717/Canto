import React from "react";
import type { CantoColorMode, CantoThemeId } from "../../types";
import { CoutureLyricShell } from "../lyrics/platform/CoutureLyricShell";
import {
  isCoutureSuiteTheme,
  type CoutureShellThemeId,
} from "../lyrics/platform/lyricsThemeContract";
import { normalizeCantoThemeId } from "./cantoThemeSuites";
import {
  buildExternalPackRootCssVars,
  ExternalPackSceneLayers,
  hasCustomPackOrnaments,
  hasCustomPackTopCrest,
  isPureCanvasPack,
  packReplacesNativeFrameBox,
  resolveBaseCoutureSuite,
  resolveExternalPackVariantId,
  resolveThemePackAssetUrl,
  useExternalThemePack,
} from "./externalThemePacks";

export type CantoPlaqueMode = "lyrics" | "board" | "danmaku_panel";

export interface CantoPlaqueSurfaceProps {
  theme: CantoThemeId | string;
  accentColor: string;
  secondaryColor: string;
  bgColor?: string;
  frameBorderColor?: string;
  colorMode?: CantoColorMode | string;
  coverPalette?: { primary: string; secondary: string } | null;
  /** Strictly controls interior stage backdrop opacity (`0.0..1.0`); `0%` yields a hollow Couture frame when `showStageFrame` is true. */
  bgOpacity: number;
  /** Strictly controls foreground children opacity (`0.2..1.0`), orthogonal to `bgOpacity`. */
  textOpacity?: number;
  /** Decoupled outer Couture sculpted frame visibility (`undefined` falls back to `bgOpacity > 0.01`). */
  showStageFrame?: boolean;
  /** Independent outer Couture frame & rim opacity (`0.0..1.0`). */
  frameOpacity?: number;
  /** Show `@2x` break-out Couture ornaments. */
  showOrnaments?: boolean;
  /** Break-out ornament size scale (`0.6..1.4`). */
  ornamentScale?: number;
  /** Show optional top Couture stage header crest. */
  showStageHeader?: boolean;
  /** Custom top stage header title. */
  stageTitle?: string;
  /** Enable signature continuous looping ambient motion. */
  ambientMotionEnabled?: boolean;
  /** Gently shift ornament hue toward active accent color in `cover_auto` / `custom` modes. */
  ornamentHueSync?: boolean;
  /** Legacy field kept optional for call-site backward compatibility (retired from live rendering). */
  backdropBlur?: number;
  /** Legacy field kept optional for call-site backward compatibility (retired from live rendering). */
  cornerRadius?: number;
  cardPadding?: number;
  /** Explicit CSS padding override (e.g. Song Board / Danmaku layouts that control inner padding) */
  paddingCss?: string;
  enableAnimations: boolean;
  isLiveObs?: boolean;
  align?: "left" | "center" | "right";
  mode?: CantoPlaqueMode;
  orientation?: "portrait" | "handscroll" | "ribbon" | "landscape";
  layoutId?: string;
  className?: string;
  contentClassName?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}

/**
 * Unified 8-Suite High-Couture Stage Surface Delegate shared across:
 * - `03 逐字歌词` (LyricStage)
 * - `01 点歌板` (`BRD-02..06` spatial layouts)
 *
 * All legacy crude CSS-only skins have been retired; every surface routes directly through
 * the 4-layer decoupled `CoutureLyricShell` with hollow-frame support (`bgOpacity = 0%`).
 */
export const CantoPlaqueSurface: React.FC<CantoPlaqueSurfaceProps> = ({
  theme,
  accentColor,
  secondaryColor,
  bgColor,
  frameBorderColor,
  colorMode = "theme_native",
  coverPalette = null,
  bgOpacity,
  textOpacity = 1,
  showStageFrame,
  frameOpacity = 0.95,
  showOrnaments = true,
  ornamentScale = 1,
  showStageHeader = false,
  stageTitle = "",
  ambientMotionEnabled = true,
  ornamentHueSync = false,
  backdropBlur = 0,
  cornerRadius = 18,
  cardPadding = 1,
  paddingCss,
  enableAnimations,
  isLiveObs = false,
  align = "center",
  mode = "lyrics",
  orientation = "landscape",
  layoutId = "",
  className = "",
  contentClassName = "",
  style,
  children,
}) => {
  const canonical = normalizeCantoThemeId(theme, "nocturne");
  const extPack = useExternalThemePack(canonical);
  const isCanvasBase = isPureCanvasPack(extPack);
  const resolvedTheme: CoutureShellThemeId = isCanvasBase
    ? "canvas"
    : extPack
      ? (resolveBaseCoutureSuite(extPack, "nocturne") as CoutureShellThemeId)
      : isCoutureSuiteTheme(canonical)
        ? canonical
        : "nocturne";
  const packHasOrnaments = hasCustomPackOrnaments(extPack);
  const targetKind = mode === "board" ? "board" : "lyrics";
  const variantId = resolveExternalPackVariantId(extPack);
  const packSuppliesFrame = packReplacesNativeFrameBox(extPack, {
    target: targetKind,
    orientation,
    layoutId,
    variantId,
  });
  const effectiveShowFrame = showStageFrame ?? bgOpacity > 0.01;
  const packRootVars = buildExternalPackRootCssVars(extPack);
  const stageMaskCssUrl = resolveThemePackAssetUrl(
    orientation === "portrait"
      ? extPack?.stage_mask?.portrait
      : orientation === "handscroll"
        ? extPack?.stage_mask?.handscroll
        : extPack?.stage_mask?.landscape,
  );
  // SongBoardDispatcher already emits the canonical `[data-canto-ext-theme][data-canto-source="board"]` root;
  // avoid emitting a nested duplicate `[data-canto-ext-theme]` for `mode === "board"` so CSS descendant selectors never double-match!
  const emitThemeRootAttrs = mode !== "board";

  return (
    <div
      className="relative"
      data-canto-ext-theme={emitThemeRootAttrs && extPack ? extPack.id : undefined}
      data-canto-source={emitThemeRootAttrs ? targetKind : undefined}
      data-canto-plaque-host={targetKind}
      data-canto-layout={layoutId || undefined}
      data-canto-orientation={orientation}
      data-canto-variant={emitThemeRootAttrs ? (extPack ? variantId : "default") : undefined}
      data-canto-polarity={
        extPack ? (extPack.polarity === "light" ? "light" : "dark") : undefined
      }
      data-canto-hollow={bgOpacity <= 0.01 ? "true" : "false"}
      style={emitThemeRootAttrs ? packRootVars : undefined}
    >
      <CoutureLyricShell
        theme={resolvedTheme}
        polarityOverride={
          extPack ? (extPack.polarity === "light" ? "light" : "dark") : undefined
        }
        hideNativeFrameLine={packSuppliesFrame}
        accentColor={accentColor}
        secondaryColor={secondaryColor}
        bgColor={bgColor}
        frameBorderColor={frameBorderColor}
        colorMode={colorMode}
        coverPalette={coverPalette}
        bgOpacity={bgOpacity}
        textOpacity={textOpacity}
        showStageFrame={
          !isCanvasBase && packSuppliesFrame ? false : showStageFrame
        }
        frameOpacity={frameOpacity}
        showOrnaments={packHasOrnaments ? false : showOrnaments}
        ornamentScale={ornamentScale}
        showStageHeader={
          extPack &&
          hasCustomPackTopCrest(extPack, targetKind, { orientation, layoutId })
            ? false
            : showStageHeader
        }
        stageTitle={stageTitle || extPack?.emblem_label || ""}
        ambientMotionEnabled={ambientMotionEnabled}
        ornamentHueSync={ornamentHueSync}
        backdropBlur={backdropBlur}
        cornerRadius={cornerRadius}
        cardPadding={cardPadding}
        paddingCss={paddingCss}
        enableAnimations={enableAnimations}
        isLiveObs={isLiveObs}
        align={align}
        mode={mode}
        orientation={orientation}
        layoutId={layoutId}
        stageMaskCssUrl={stageMaskCssUrl}
        externalSceneLayers={
          extPack && packHasOrnaments ? (
            <ExternalPackSceneLayers
              pack={extPack}
              target={targetKind}
              orientation={orientation}
              layoutId={layoutId}
              variantId={variantId}
              bgOpacity={bgOpacity}
              showFrame={effectiveShowFrame}
              frameOpacity={frameOpacity}
              showOrnaments={showOrnaments}
              ornamentScale={ornamentScale}
              ambientOn={enableAnimations && ambientMotionEnabled}
              ornamentHueSync={ornamentHueSync}
            />
          ) : undefined
        }
        className={className}
        contentClassName={contentClassName}
        style={style}
      >
        {children}
      </CoutureLyricShell>
    </div>
  );
};
