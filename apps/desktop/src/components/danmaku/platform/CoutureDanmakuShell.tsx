import React, { useEffect, useMemo } from "react";
import type {
  CantoColorMode,
  DanmakuBubbleWidthMode,
  DanmakuMessageAlign,
} from "../../../types";
import {
  computeSafeTiltTransform,
  isLightSurface,
  resolveCoutureColorVars,
  type DanmakuLayoutOrientation,
} from "../../theme/cantoThemeSuites";
import "../../theme/coutureAmbientMotion.css";
import type { CoutureShellThemeId } from "../../lyrics/platform/lyricsThemeContract";
import {
  formatRoomOnlineLabel,
  type ActivitySummary,
  type RoomRuntimeMeta,
} from "./eventContract";
import { AssetSlot } from "./primitives/AssetSlot";
import { OverflowAutoScroller } from "./primitives/OverflowAutoScroller";
import "./coutureDanmakuShell.css";

const SHELL_ASSETS: Record<CoutureShellThemeId, readonly string[]> = {
  canvas: [],
  prism: [],
  simple: [],
  nocturne: [
    "./danmaku-assets/nocturne/opera-crown.png",
    "./danmaku-assets/nocturne/corner-filigree.png",
    "./danmaku-assets/nocturne/satin-bow.png",
    "./danmaku-assets/nocturne/treble-clef-staff.svg",
  ],
  morpho: [
    "./danmaku-assets/morpho/morpho-butterfly-hero.png",
    "./danmaku-assets/morpho/morpho-butterfly-mini.png",
    "./danmaku-assets/morpho/moon-pearl-garland.svg",
    "./danmaku-assets/morpho/starlight-crescent.svg",
  ],
  velvet_lace: [
    "./danmaku-assets/velvet_lace/velvet-bow-hero.png",
    "./danmaku-assets/velvet_lace/lace-scallop-trim.svg",
  ],
  astral: [
    "./danmaku-assets/astral/astral-eclipse-emblem.png",
    "./danmaku-assets/astral/astral-constellation-grid.svg",
    "./danmaku-assets/astral/astral-moon-phases.svg",
  ],
  sakura: [
    "./danmaku-assets/sakura/sakura-branch-hero.png",
    "./danmaku-assets/sakura/sakura-gold-dust.svg",
  ],
  cyber: [
    "./danmaku-assets/cyber/cyber-visor-crest.png",
    "./danmaku-assets/cyber/cyber-grid-overlay.svg",
  ],
  playbill: [
    "./danmaku-assets/playbill/playbill-quill-crest.png",
    "./danmaku-assets/playbill/playbill-gold-corner.png",
    "./danmaku-assets/playbill/playbill-tassel-bookmark.png",
  ],
  pastel: [
    "./danmaku-assets/pastel/pastel-sugar-bell.png",
    "./danmaku-assets/pastel/pastel-ribbon-bow.png",
    "./danmaku-assets/pastel/pastel-lace-scallop.svg",
  ],
};

const DEFAULT_STAGE_TITLES: Record<CoutureShellThemeId, string> = {
  canvas: "CANTO · LIVE",
  prism: "PRISM · MEDALLION",
  simple: "直播弹幕",
  nocturne: "NOCTURNE · OPERA",
  morpho: "MORPHO · SANCTUARY",
  velvet_lace: "VELVET LACE",
  astral: "ASTRAL · OBSERVATORY",
  sakura: "宣纸花笺",
  cyber: "CYBER // TACTICAL HUD",
  playbill: "GRAND PLAYBILL · OPERA",
  pastel: "CLOUD TEA PARTY",
};

export interface CoutureDanmakuShellProps {
  theme: CoutureShellThemeId;
  polarityOverride?: "dark" | "light";
  orientation: DanmakuLayoutOrientation;
  frameless?: boolean;
  surfaceOpacity: number;
  frameOpacity: number;
  showStageFrame: boolean;
  showStageHeader: boolean;
  stageTitle: string;
  showOrnaments?: boolean;
  hideNativeFrameLine?: boolean;
  ornamentScale?: number;
  ambientMotionEnabled?: boolean;
  ornamentHueSync?: boolean;
  colorMode?: CantoColorMode | string;
  accentColor?: string;
  secondaryColor?: string;
  bgColor?: string;
  frameBorderColor?: string;
  cornerRadius?: number;
  coverPalette?: { primary: string; secondary: string } | null;
  showOnlineCount?: boolean;
  fontScale?: number;
  statusFontScale?: number;
  cardPadding?: number;
  stagePaddingScale?: number;
  stageMaskCssUrl?: string;
  enableStageTilt?: boolean;
  stageTiltDeg?: number;
  stageWidthPx?: number;
  stageHeightPx?: number;
  bubbleWidthMode?: DanmakuBubbleWidthMode;
  bubbleWidthPct?: number;
  messageAlign?: DanmakuMessageAlign;
  roomMeta: RoomRuntimeMeta | null;
  latestActivity: ActivitySummary | null;
  auditionFlash?: string | null;
  floodActive?: boolean;
  motionEnabled?: boolean;
  backdropLayer?: React.ReactNode;
  externalSceneLayers?: React.ReactNode;
  children: React.ReactNode;
}

/**
 * Aspect-Ratio-Independent 8-Theme Couture Stage Shell for `DM-02..DM-08` (and fallback for new suites).
 *
 * - 4-Layer decoupled opacity (`surfaceOpacity` 0% = hollow frame!)
 * - Independent `showOrnaments` + `ornamentScale (0.6..1.4)` + GPU continuous looping ambient motion
 * - 3-Mode Couture color engine (`theme_native` | `cover_auto` | `custom`) + optional `ornamentHueSync`
 * - Broadcast-legible `13px+` independent Welcome (`latestActivity`) & Online Count (`showOnlineCount`) pills
 *   using `<OverflowAutoScroller axis="x">` (zero truncation/ellipsis!) across all 8 layouts including `DM-08`.
 */
export const CoutureDanmakuShell: React.FC<CoutureDanmakuShellProps> = ({
  theme,
  polarityOverride,
  orientation,
  frameless = false,
  surfaceOpacity,
  frameOpacity,
  showStageFrame,
  showStageHeader,
  stageTitle,
  showOrnaments = true,
  hideNativeFrameLine = false,
  ornamentScale = 1,
  ambientMotionEnabled = true,
  ornamentHueSync = false,
  colorMode = "theme_native",
  accentColor,
  secondaryColor,
  bgColor,
  frameBorderColor,
  cornerRadius = 14,
  coverPalette = null,
  showOnlineCount = true,
  fontScale = 1,
  statusFontScale = 1,
  cardPadding = 1,
  stagePaddingScale = 1,
  stageMaskCssUrl,
  enableStageTilt = false,
  stageTiltDeg = 0,
  stageWidthPx = 480,
  stageHeightPx = 720,
  bubbleWidthMode = "fill",
  bubbleWidthPct = 86,
  messageAlign = "left",
  roomMeta,
  latestActivity,
  auditionFlash,
  floodActive = false,
  motionEnabled = true,
  backdropLayer,
  externalSceneLayers,
  children,
}) => {
  useEffect(() => {
    const urls = SHELL_ASSETS[theme] ?? [];
    for (const url of urls) {
      const img = new Image();
      img.decoding = "async";
      img.src = url;
    }
  }, [theme]);

  const colorVars = useMemo(
    () =>
      resolveCoutureColorVars({
        theme,
        colorMode,
        accentColor,
        secondaryColor,
        bgColor,
        coverPalette,
        ornamentHueSync,
      }),
    [theme, colorMode, accentColor, secondaryColor, bgColor, coverPalette, ornamentHueSync],
  );

  const showFrame = !frameless && showStageFrame && frameOpacity > 0.01;
  const showBg = !frameless && surfaceOpacity > 0.01;
  const hasOrnaments = showFrame && showOrnaments && theme !== "simple";
  const ambientOn = motionEnabled && ambientMotionEnabled && !floodActive;
  const isRibbon = orientation === "ribbon";
  const isHandscroll = orientation === "handscroll";
  const isLightTheme =
    polarityOverride !== undefined
      ? polarityOverride === "light"
      : isLightSurface(theme, bgColor, colorMode);
  const headerText = stageTitle.trim() || DEFAULT_STAGE_TITLES[theme];
  const safeOrnScale = Math.max(0.6, Math.min(1.4, Number.isFinite(ornamentScale) ? ornamentScale : 1));
  const safePadScale = Math.max(0.6, Math.min(1.5, Number.isFinite(cardPadding) ? cardPadding : 1));
  const safeStagePadScale = Math.max(
    0.65,
    Math.min(1.65, Number.isFinite(stagePaddingScale) ? stagePaddingScale : 1),
  );

  // Completely decoupled broadcast status pills (`13px+` high-contrast!)
  const onlineLabel = showOnlineCount ? formatRoomOnlineLabel(roomMeta) : null;
  const showWelcomePill = !isRibbon && Boolean(latestActivity?.text);
  const showOnlinePill = !isRibbon && Boolean(onlineLabel);
  const showStatusBar = showWelcomePill || showOnlinePill;
  const statusFontPx = Math.max(
    12,
    Math.round(13 * Math.max(0.7, fontScale) * Math.max(0.75, statusFontScale) * 10) / 10,
  );
  const statusBottomReserve = showStatusBar ? Math.round(statusFontPx + 26) : 0;
  const isCompactWidth = stageWidthPx < 370;
  const breathSidePx = Math.round((isCompactWidth ? 13 : 17) * safeStagePadScale);
  const breathTopExtraPx = Math.round(8 * safeStagePadScale);
  const breathBotExtraPx = Math.round(10 * safeStagePadScale);

  const innerFrameSidePx =
    frameless || !showFrame
      ? 0
      : theme === "sakura"
        ? 27
        : theme === "morpho" || theme === "velvet_lace" || theme === "pastel" || theme === "canvas"
          ? 22
          : 20;
  const sideClearancePx =
    frameless || !showFrame
      ? Math.round((isCompactWidth ? 12 : 16) * (0.65 + 0.35 * safeStagePadScale))
      : innerFrameSidePx + breathSidePx;

  const getContentPadding = (): string => {
    const scaleSide = (px: number) => Math.round(px * (0.75 + 0.25 * safePadScale));
    if (frameless || !showFrame) {
      const baseB = (isRibbon ? 8 : 12 + breathBotExtraPx) + statusBottomReserve;
      return isRibbon
        ? `8px ${scaleSide(12)}px ${baseB}px ${scaleSide(12)}px`
        : `${10 + breathTopExtraPx}px ${sideClearancePx}px ${baseB}px ${sideClearancePx}px`;
    }
    if (isRibbon) {
      return `24px ${sideClearancePx}px 18px ${sideClearancePx}px`;
    }
    if (isHandscroll) {
      const b = 22 + breathBotExtraPx + statusBottomReserve;
      if (theme === "sakura") return `${46 + breathTopExtraPx}px ${sideClearancePx}px ${b}px ${sideClearancePx}px`;
      if (theme === "astral" || theme === "cyber") {
        return `${66 + breathTopExtraPx}px ${sideClearancePx}px ${b}px ${sideClearancePx}px`;
      }
      if (theme === "nocturne") {
        return `${58 + breathTopExtraPx}px ${sideClearancePx}px ${b + 2}px ${sideClearancePx}px`;
      }
      return `${44 + breathTopExtraPx}px ${sideClearancePx}px ${b}px ${sideClearancePx}px`;
    }
    // portrait
    const b = 22 + breathBotExtraPx + statusBottomReserve;
    if (theme === "nocturne") return `${62 + breathTopExtraPx}px ${sideClearancePx}px ${b + 4}px ${sideClearancePx}px`;
    if (theme === "astral" || theme === "cyber") return `${68 + breathTopExtraPx}px ${sideClearancePx}px ${b + 4}px ${sideClearancePx}px`;
    if (theme === "sakura") return `${48 + breathTopExtraPx}px ${sideClearancePx}px ${b + 2}px ${sideClearancePx}px`;
    if (theme === "velvet_lace") return `${46 + breathTopExtraPx}px ${sideClearancePx}px ${b + 2}px ${sideClearancePx}px`;
    return `${46 + breathTopExtraPx}px ${sideClearancePx}px ${b + 2}px ${sideClearancePx}px`;
  };

  const customTintStyle: React.CSSProperties | undefined =
    colorVars.colorMode !== "theme_native"
      ? { backgroundColor: colorVars.bgTintHex }
      : undefined;

  const renderCoutureLayers = () => {
    if (frameless) return null;

    switch (theme) {
      case "simple": {
        const simpleBg = (bgColor || "").trim() || "#111520";
        const simpleBorder = (frameBorderColor || "").trim() || colorVars.accent || "#334155";
        const rad = `${Math.max(0, Math.min(32, Math.round(cornerRadius || 14)))}px`;
        return (
          <>
            {showBg && (
              <div
                aria-hidden="true"
                className="cdm-layer-bg"
                data-canto-part="stage-backdrop"
                style={{
                  inset: "6px",
                  borderRadius: rad,
                  backgroundColor: simpleBg,
                  opacity: surfaceOpacity,
                }}
              />
            )}
            {showFrame && !hideNativeFrameLine && (
              <div
                aria-hidden="true"
                className="cdm-layer-frame"
                data-canto-part="stage-frame"
                style={{
                  inset: "6px",
                  borderRadius: rad,
                  border: `1.5px solid ${simpleBorder}`,
                  opacity: frameOpacity,
                }}
              />
            )}
            {showFrame && showStageHeader && (
              <div className="cdm-layer-ornaments" style={{ opacity: frameOpacity }}>
                <div
                  className="cdm-top-plaque"
                  data-canto-part="stage-header"
                  style={{
                    top: "14px",
                    padding: "4px 12px",
                    borderRadius: "999px",
                    background: isLightTheme
                      ? "rgba(255, 255, 255, 0.96)"
                      : "rgba(17, 21, 32, 0.94)",
                    border: `1px solid ${simpleBorder}`,
                    color: isLightTheme ? "#0f172a" : "#f8fafc",
                  }}
                >
                  <span style={{ color: colorVars.accent }}>●</span>
                  <span>{headerText}</span>
                </div>
              </div>
            )}
          </>
        );
      }
      case "canvas":
        return (
          <>
            {showBg && (
              <div
                aria-hidden="true"
                className="cdm-layer-bg"
                data-canto-part="stage-backdrop"
                style={{
                  inset: `var(--canto-stage-inset, ${isRibbon ? "14px 16px 12px 16px" : "20px 16px 14px 16px"})`,
                  borderRadius: "var(--canto-stage-radius, 16px)",
                  backgroundColor: "var(--canto-pack-bg, rgba(16, 12, 32, 0.94))",
                  opacity: surfaceOpacity,
                  ...customTintStyle,
                }}
              />
            )}
            {showFrame && (
              <>
                {!hideNativeFrameLine && (
                  <div
                    aria-hidden="true"
                    className="cdm-layer-frame"
                    data-canto-part="stage-frame"
                    style={{
                      inset: `var(--canto-stage-inset, ${isRibbon ? "14px 16px 12px 16px" : "20px 16px 14px 16px"})`,
                      borderRadius: "var(--canto-stage-radius, 16px)",
                      border: `1.5px solid var(--canto-pack-border, ${colorVars.accent})`,
                      opacity: frameOpacity,
                    }}
                  />
                )}
                {showStageHeader && !isRibbon && (
                  <div
                    className="cdm-top-plaque"
                    data-canto-part="stage-header"
                    style={{
                      top: "var(--canto-header-top, 11px)",
                      padding: "4px 14px",
                      borderRadius: "999px",
                      background:
                        "var(--canto-pack-header-bg, " +
                        (isLightTheme ? "rgba(255, 250, 244, 0.96)" : "rgba(16, 12, 32, 0.94)") +
                        ")",
                      border: `1.2px solid var(--canto-pack-accent, ${colorVars.accent})`,
                      color:
                        "var(--canto-pack-header-text, " +
                        (isLightTheme ? "#2b1d16" : "#f8fafc") +
                        ")",
                      boxShadow: "0 2px 6px rgba(0, 0, 0, 0.24)",
                      zIndex: 29,
                    }}
                  >
                    <span style={{ color: colorVars.accent }}>✦</span>
                    <span>{headerText}</span>
                    <span style={{ color: colorVars.secondary }}>✦</span>
                  </div>
                )}
              </>
            )}
          </>
        );

      case "nocturne":
        return (
          <>
            {showBg && (
              <div
                aria-hidden="true"
                className="cdm-layer-bg cdm-nocturne-bg"
                style={{ opacity: surfaceOpacity, ...customTintStyle }}
              />
            )}
            {showFrame && (
              <>
                <div
                  aria-hidden="true"
                  className="cdm-layer-frame cdm-nocturne-frame"
                  style={{
                    opacity: frameOpacity,
                    borderColor:
                      colorVars.colorMode === "theme_native"
                        ? undefined
                        : colorVars.cssVars["--couture-accent-78"],
                  }}
                />
                {hasOrnaments && (
                  <div
                    aria-hidden="true"
                    className="cdm-layer-ornaments canto-ornament-hue-target"
                    style={{ opacity: frameOpacity }}
                  >
                    <AssetSlot
                      src="./danmaku-assets/nocturne/opera-crown.png"
                      alt=""
                      width={560}
                      height={222}
                      className="cdm-nocturne-crown canto-amb-is-crown"
                    />
                    <AssetSlot
                      src="./danmaku-assets/nocturne/corner-filigree.png"
                      alt=""
                      width={280}
                      height={278}
                      className="cdm-nocturne-corner"
                      style={{ top: isRibbon ? "17px" : "24px", left: "10px" }}
                    />
                    <AssetSlot
                      src="./danmaku-assets/nocturne/corner-filigree.png"
                      alt=""
                      width={280}
                      height={278}
                      className="cdm-nocturne-corner"
                      style={{ bottom: "10px", left: "10px", transform: "scaleY(-1)" }}
                    />
                    <AssetSlot
                      src="./danmaku-assets/nocturne/corner-filigree.png"
                      alt=""
                      width={280}
                      height={278}
                      className="cdm-nocturne-corner"
                      style={{ bottom: "10px", right: "10px", transform: "scale(-1, -1)" }}
                    />
                    <AssetSlot
                      src="./danmaku-assets/nocturne/satin-bow.png"
                      alt=""
                      width={202}
                      height={219}
                      className="cdm-nocturne-bow canto-amb-is-bow-tr"
                    />
                    {!isRibbon && (
                      <AssetSlot
                        src="./danmaku-assets/nocturne/treble-clef-staff.svg"
                        alt=""
                        className="cdm-nocturne-staff"
                      />
                    )}
                    {ambientOn && !isRibbon && (
                      <>
                        <span className="canto-amb-note canto-amb-note-1" style={{ bottom: "18px", right: "48px" }}>♪</span>
                        <span className="canto-amb-note canto-amb-note-2" style={{ bottom: "20px", right: "98px" }}>♫</span>
                        <span className="canto-amb-note canto-amb-note-3" style={{ bottom: "18px", right: "148px" }}>♬</span>
                      </>
                    )}
                  </div>
                )}
                {showStageHeader && !isRibbon && (
                  <div
                    className="cdm-top-plaque"
                    style={{
                      top: "44px",
                      padding: "2px 12px",
                      borderRadius: "999px",
                      background: "rgba(233, 213, 255, 0.94)",
                      color: "#3b0764",
                      border: `1px solid ${colorVars.accent}`,
                      fontSize: "10.5px",
                      zIndex: 29,
                    }}
                  >
                    <span style={{ color: colorVars.accent }}>♪</span>
                    <span>{headerText}</span>
                  </div>
                )}
              </>
            )}
          </>
        );

      case "morpho":
        return (
          <>
            {showBg && (
              <div
                aria-hidden="true"
                className="cdm-layer-bg cdm-morpho-bg"
                style={{ opacity: surfaceOpacity, ...customTintStyle }}
              />
            )}
            {showFrame && (
              <>
                <div
                  aria-hidden="true"
                  className="cdm-layer-frame cdm-morpho-frame"
                  style={{
                    opacity: frameOpacity,
                    borderColor:
                      colorVars.colorMode === "theme_native"
                        ? undefined
                        : colorVars.cssVars["--couture-accent-78"],
                  }}
                />
                {hasOrnaments && (
                  <div
                    aria-hidden="true"
                    className="cdm-layer-ornaments canto-ornament-hue-target"
                    style={{ opacity: frameOpacity }}
                  >
                    <AssetSlot
                      src="./danmaku-assets/morpho/morpho-butterfly-hero.png"
                      alt=""
                      width={320}
                      height={310}
                      className="cdm-morpho-hero-bf canto-amb-is-butterfly-hero"
                    />
                    <AssetSlot
                      src="./danmaku-assets/morpho/morpho-butterfly-mini.png"
                      alt=""
                      width={193}
                      height={200}
                      className="cdm-morpho-mini-bf canto-amb-is-butterfly-mini"
                    />
                    {!isRibbon && (
                      <>
                        <AssetSlot
                          src="./danmaku-assets/morpho/moon-pearl-garland.svg"
                          alt=""
                          className="cdm-morpho-garland canto-amb-is-twinkle"
                        />
                        <AssetSlot
                          src="./danmaku-assets/morpho/starlight-crescent.svg"
                          alt=""
                          className="cdm-morpho-crescent canto-amb-is-twinkle"
                        />
                      </>
                    )}
                  </div>
                )}
                {showStageHeader && !isRibbon && (
                  <div
                    className="cdm-top-plaque"
                    style={{
                      top: "11px",
                      padding: "4px 14px",
                      borderRadius: "999px",
                      background: "rgba(18, 16, 44, 0.94)",
                      border: `1px solid ${colorVars.accent}`,
                      color: "#f3e8ff",
                      boxShadow: "0 2px 6px rgba(88, 28, 135, 0.34)",
                      zIndex: 29,
                    }}
                  >
                    <span style={{ color: colorVars.secondary }}>✦</span>
                    <span>{headerText}</span>
                    <span style={{ color: colorVars.accent }}>✦</span>
                  </div>
                )}
              </>
            )}
          </>
        );

      case "velvet_lace":
        return (
          <>
            {showBg && (
              <div
                aria-hidden="true"
                className="cdm-layer-bg cdm-velvet-bg"
                style={{ opacity: surfaceOpacity, ...customTintStyle }}
              />
            )}
            {showFrame && (
              <>
                <div
                  aria-hidden="true"
                  className="cdm-layer-frame cdm-velvet-frame"
                  style={{
                    opacity: frameOpacity,
                    borderColor:
                      colorVars.colorMode === "theme_native" ? undefined : colorVars.secondary,
                  }}
                />
                {hasOrnaments && (
                  <div
                    aria-hidden="true"
                    className="cdm-layer-ornaments canto-ornament-hue-target"
                    style={{ opacity: frameOpacity }}
                  >
                    <AssetSlot
                      src="./danmaku-assets/velvet_lace/velvet-bow-hero.png"
                      alt=""
                      width={322}
                      height={340}
                      className="cdm-velvet-bow-tr canto-amb-is-bow-tr"
                    />
                    <AssetSlot
                      src="./danmaku-assets/velvet_lace/velvet-bow-hero.png"
                      alt=""
                      width={322}
                      height={340}
                      className="cdm-velvet-bow-bl canto-amb-is-bow-bl"
                    />
                    {!isRibbon && (
                      <AssetSlot
                        src="./danmaku-assets/velvet_lace/lace-scallop-trim.svg"
                        alt=""
                        className="cdm-velvet-lace-hem canto-amb-is-lace"
                      />
                    )}
                  </div>
                )}
                {showStageHeader && !isRibbon && (
                  <div
                    className="cdm-top-plaque"
                    style={{
                      top: "23px",
                      color: "#ffe4e6",
                      fontSize: "11px",
                      letterSpacing: "0.18em",
                      textShadow: "0 1px 4px rgba(34, 8, 20, 0.85)",
                      zIndex: 29,
                    }}
                  >
                    <span style={{ color: colorVars.accent }}>··· ♡</span>
                    <span>{headerText}</span>
                    <span style={{ color: colorVars.accent }}>♡ ···</span>
                  </div>
                )}
              </>
            )}
          </>
        );

      case "astral":
        return (
          <>
            {showBg && (
              <div
                aria-hidden="true"
                className="cdm-layer-bg cdm-astral-bg"
                style={{ opacity: surfaceOpacity, ...customTintStyle }}
              >
                <AssetSlot
                  src="./danmaku-assets/astral/astral-constellation-grid.svg"
                  alt=""
                  className="cdm-astral-grid canto-amb-is-grid"
                />
              </div>
            )}
            {showFrame && (
              <>
                <div
                  aria-hidden="true"
                  className="cdm-layer-frame cdm-astral-frame"
                  style={{ opacity: frameOpacity }}
                >
                  <div style={{ position: "absolute", top: 0, left: "14px", right: "14px", height: "1.5px", background: `linear-gradient(90deg, ${colorVars.secondary}, ${colorVars.accent} 34%, transparent 38%, transparent 62%, ${colorVars.accent} 66%, ${colorVars.secondary})` }} />
                  <div style={{ position: "absolute", bottom: 0, left: "14px", right: "14px", height: "1.5px", background: `linear-gradient(90deg, ${colorVars.accent}, ${colorVars.secondary} 50%, ${colorVars.accent})` }} />
                  <div style={{ position: "absolute", left: 0, top: "14px", bottom: "14px", width: "1.5px", background: `linear-gradient(180deg, ${colorVars.secondary}, ${colorVars.accent} 55%, ${colorVars.accent})` }} />
                  <div style={{ position: "absolute", right: 0, top: "14px", bottom: "14px", width: "1.5px", background: `linear-gradient(180deg, ${colorVars.secondary}, ${colorVars.accent} 55%, ${colorVars.accent})` }} />
                  <div style={{ position: "absolute", top: "5px", left: "17px", right: "17px", height: "1px", background: "rgba(226, 232, 240, 0.25)" }} />
                  <div style={{ position: "absolute", bottom: "5px", left: "17px", right: "17px", height: "1px", background: "rgba(226, 232, 240, 0.25)" }} />
                  <div style={{ position: "absolute", left: "5px", top: "17px", bottom: "17px", width: "1px", background: "rgba(165, 180, 252, 0.22)" }} />
                  <div style={{ position: "absolute", right: "5px", top: "17px", bottom: "17px", width: "1px", background: "rgba(165, 180, 252, 0.22)" }} />
                  {(
                    [
                      { top: 0, left: 0, transform: undefined },
                      { top: 0, right: 0, transform: "scaleX(-1)" },
                      { bottom: 0, left: 0, transform: "scaleY(-1)" },
                      { bottom: 0, right: 0, transform: "scale(-1, -1)" },
                    ] as const
                  ).map((c, idx) => (
                    <svg key={idx} width="18" height="18" viewBox="0 0 18 18" fill="none" style={{ position: "absolute", ...c }}>
                      <path d="M0.75 14.5 L14.5 0.75" stroke={colorVars.secondary} strokeWidth="1.5" strokeLinecap="square" />
                      <path d="M5.2 17 L17 5.2" stroke="rgba(165, 180, 252, 0.34)" strokeWidth="1" />
                      <circle cx="14.5" cy="1.2" r="1.4" fill={colorVars.accent} />
                    </svg>
                  ))}
                </div>
                {hasOrnaments && (
                  <div
                    aria-hidden="true"
                    className="cdm-layer-ornaments canto-ornament-hue-target"
                    style={{ opacity: frameOpacity }}
                  >
                    <AssetSlot
                      src="./danmaku-assets/astral/astral-eclipse-emblem.png"
                      alt=""
                      width={560}
                      height={205}
                      className="cdm-astral-eclipse canto-amb-is-crown"
                    />
                    {!isRibbon && (
                      <AssetSlot
                        src="./danmaku-assets/astral/astral-moon-phases.svg"
                        alt=""
                        className="cdm-astral-phases canto-amb-is-twinkle"
                      />
                    )}
                  </div>
                )}
                {showStageHeader && !isRibbon && (
                  <div
                    className="cdm-top-plaque"
                    style={{
                      top: "56px",
                      color: "#e2e8f0",
                      fontSize: "10.5px",
                      letterSpacing: "0.2em",
                      opacity: 0.94,
                      zIndex: 29,
                    }}
                  >
                    <span style={{ color: colorVars.accent }}>✦</span>
                    <span>{headerText}</span>
                    <span style={{ color: colorVars.accent }}>✦</span>
                  </div>
                )}
              </>
            )}
          </>
        );

      case "sakura":
        return (
          <>
            {showBg && (
              <div
                aria-hidden="true"
                className="cdm-layer-bg cdm-sakura-bg"
                style={{ opacity: surfaceOpacity, ...customTintStyle }}
              >
                <AssetSlot
                  src="./danmaku-assets/sakura/sakura-gold-dust.svg"
                  alt=""
                  className="cdm-sakura-foil"
                />
              </div>
            )}
            {showFrame && (
              <>
                <div
                  aria-hidden="true"
                  className="cdm-layer-frame cdm-sakura-frame"
                  style={{
                    opacity: frameOpacity,
                    borderColor:
                      colorVars.colorMode === "theme_native" ? undefined : colorVars.secondary,
                  }}
                >
                  {(
                    [
                      { top: "5px", left: "5px", transform: undefined },
                      { top: "5px", right: "5px", transform: "scaleX(-1)" },
                      { bottom: "5px", left: "5px", transform: "scaleY(-1)" },
                      { bottom: "5px", right: "5px", transform: "scale(-1, -1)" },
                    ] as const
                  ).map((c, idx) => (
                    <svg key={idx} width="24" height="24" viewBox="0 0 24 24" fill="none" style={{ position: "absolute", ...c }}>
                      <path d="M1 19 V1 H19 V8 H8 V13 H14" stroke={colorVars.secondary} strokeWidth="1.2" strokeOpacity="0.78" />
                    </svg>
                  ))}
                </div>
                {hasOrnaments && (
                  <div
                    aria-hidden="true"
                    className="cdm-layer-ornaments canto-ornament-hue-target"
                    style={{ opacity: frameOpacity }}
                  >
                    <div className="cdm-sakura-dowel-l" />
                    <div className="cdm-sakura-dowel-r" />
                    <AssetSlot
                      src="./danmaku-assets/sakura/sakura-branch-hero.png"
                      alt=""
                      width={360}
                      height={260}
                      className="cdm-sakura-branch canto-amb-is-branch"
                    />
                    {ambientOn && (
                      <>
                        <span className="canto-amb-petal canto-amb-petal-1" style={{ top: "24px", right: "32px" }} />
                        <span className="canto-amb-petal canto-amb-petal-2" style={{ top: "30px", right: "60px" }} />
                        <span className="canto-amb-petal canto-amb-petal-3" style={{ top: "18px", right: "84px" }} />
                        <span className="canto-amb-petal canto-amb-petal-4" style={{ top: "34px", right: "46px" }} />
                      </>
                    )}
                  </div>
                )}
                {showStageHeader && !isRibbon && (
                  <div
                    className="cdm-top-plaque"
                    style={{
                      top: "23px",
                      padding: "3px 12px",
                      borderRadius: "2px",
                      background: "rgba(38, 12, 26, 0.94)",
                      border: `1px solid ${colorVars.secondary}`,
                      color: "#fef3c7",
                      fontFamily: '"Songti SC", "SimSun", serif',
                      letterSpacing: "0.2em",
                      zIndex: 29,
                    }}
                  >
                    <span style={{ background: "#be123c", border: "1px solid #fde68a", color: "#fff7f2", fontSize: "10px", padding: "1px 3px", borderRadius: "2px" }}>花</span>
                    <span>{headerText}</span>
                    <span style={{ background: "#be123c", border: "1px solid #fde68a", color: "#fff7f2", fontSize: "10px", padding: "1px 3px", borderRadius: "2px" }}>笺</span>
                  </div>
                )}
              </>
            )}
          </>
        );

      case "cyber":
        return (
          <>
            {showBg && (
              <div
                aria-hidden="true"
                className="cdm-layer-bg cdm-cyber-bg"
                style={{ opacity: surfaceOpacity, ...customTintStyle }}
              >
                <AssetSlot
                  src="./danmaku-assets/cyber/cyber-grid-overlay.svg"
                  alt=""
                  className="cdm-cyber-grid"
                />
              </div>
            )}
            {showFrame && (
              <>
                <div
                  aria-hidden="true"
                  className="cdm-layer-frame cdm-cyber-frame"
                  style={{ opacity: frameOpacity }}
                >
                  <div style={{ position: "absolute", top: 0, left: "18px", right: "18px", height: "1.6px", background: `linear-gradient(90deg, ${colorVars.accent}, #38bdf8 34%, transparent 38%, transparent 62%, #38bdf8 66%, ${colorVars.accent})` }} />
                  <div style={{ position: "absolute", bottom: 0, left: "18px", right: "18px", height: "1.6px", background: `linear-gradient(90deg, ${colorVars.secondary}, ${colorVars.accent} 48%, ${colorVars.secondary})` }} />
                  <div style={{ position: "absolute", left: 0, top: "18px", bottom: "18px", width: "1.6px", background: `linear-gradient(180deg, ${colorVars.accent}, #38bdf8 55%, ${colorVars.secondary})` }} />
                  <div style={{ position: "absolute", right: 0, top: "18px", bottom: "18px", width: "1.6px", background: `linear-gradient(180deg, ${colorVars.accent}, #38bdf8 55%, ${colorVars.secondary})` }} />
                  {(
                    [
                      { top: 0, left: 0, stroke: colorVars.accent, transform: undefined },
                      { top: 0, right: 0, stroke: colorVars.accent, transform: "scaleX(-1)" },
                      { bottom: 0, left: 0, stroke: colorVars.secondary, transform: "scaleY(-1)" },
                      { bottom: 0, right: 0, stroke: colorVars.secondary, transform: "scale(-1, -1)" },
                    ] as const
                  ).map((c, idx) => (
                    <svg key={idx} width="22" height="22" viewBox="0 0 22 22" fill="none" style={{ position: "absolute", ...c }}>
                      <path d="M1 19 L19 1" stroke={c.stroke} strokeWidth="2.2" strokeLinecap="square" />
                      <path d="M5 20.5 L20.5 5" stroke="rgba(250, 204, 21, 0.45)" strokeWidth="1" />
                    </svg>
                  ))}
                </div>
                {hasOrnaments && (
                  <div
                    aria-hidden="true"
                    className="cdm-layer-ornaments canto-ornament-hue-target"
                    style={{ opacity: frameOpacity }}
                  >
                    <AssetSlot
                      src="./danmaku-assets/cyber/cyber-visor-crest.png"
                      alt=""
                      width={560}
                      height={165}
                      className="cdm-cyber-visor canto-amb-is-visor"
                    />
                    {ambientOn && (
                      <div className="canto-amb-laser" style={{ top: isRibbon ? "22px" : "30px", left: "50%" }} />
                    )}
                  </div>
                )}
                {showStageHeader && !isRibbon && (
                  <div
                    className="cdm-top-plaque"
                    style={{
                      top: "54px",
                      fontFamily: "ui-monospace, monospace",
                      color: colorVars.accent,
                      fontSize: "10.5px",
                      letterSpacing: "0.18em",
                      zIndex: 29,
                    }}
                  >
                    <span className="canto-amb-is-beacon" style={{ color: colorVars.secondary }}>▸</span>
                    <span>{headerText}</span>
                    <span className="canto-amb-is-beacon" style={{ color: colorVars.secondary }}>◂</span>
                  </div>
                )}
              </>
            )}
          </>
        );

      case "playbill":
        return (
          <>
            {showBg && (
              <div
                aria-hidden="true"
                className="cdm-layer-bg cdm-playbill-bg"
                style={{ opacity: surfaceOpacity, ...customTintStyle }}
              />
            )}
            {showFrame && (
              <>
                <div
                  aria-hidden="true"
                  className="cdm-layer-frame cdm-playbill-frame"
                  style={{ opacity: frameOpacity, borderColor: colorVars.accent }}
                />
                {hasOrnaments && (
                  <div
                    aria-hidden="true"
                    className="cdm-layer-ornaments canto-ornament-hue-target"
                    style={{ opacity: frameOpacity }}
                  >
                    <AssetSlot
                      src="./danmaku-assets/playbill/playbill-quill-crest.png"
                      alt=""
                      width={560}
                      height={177}
                      className="cdm-playbill-crest canto-amb-is-crown"
                    />
                    <AssetSlot
                      src="./danmaku-assets/playbill/playbill-gold-corner.png"
                      alt=""
                      width={280}
                      height={279}
                      className="cdm-playbill-corner"
                      style={{ top: isRibbon ? "14px" : "22px", left: "10px" }}
                    />
                    <AssetSlot
                      src="./danmaku-assets/playbill/playbill-gold-corner.png"
                      alt=""
                      width={280}
                      height={279}
                      className="cdm-playbill-corner"
                      style={{ bottom: "10px", left: "10px", transform: "scaleY(-1)" }}
                    />
                    <AssetSlot
                      src="./danmaku-assets/playbill/playbill-gold-corner.png"
                      alt=""
                      width={280}
                      height={279}
                      className="cdm-playbill-corner"
                      style={{ bottom: "10px", right: "10px", transform: "scale(-1, -1)" }}
                    />
                    <AssetSlot
                      src="./danmaku-assets/playbill/playbill-tassel-bookmark.png"
                      alt=""
                      width={67}
                      height={260}
                      className="cdm-playbill-tassel canto-amb-is-tassel"
                    />
                    {ambientOn && (
                      <>
                        <span className="canto-amb-glint canto-amb-glint-1" style={{ top: "24px", right: "26%" }} />
                        <span className="canto-amb-glint canto-amb-glint-2" style={{ bottom: "26px", left: "22%" }} />
                      </>
                    )}
                  </div>
                )}
                {showStageHeader && !isRibbon && (
                  <div
                    className="cdm-top-plaque"
                    style={{
                      top: "44px",
                      padding: "2px 14px",
                      borderRadius: "4px",
                      background: "rgba(255, 251, 242, 0.96)",
                      border: `1.2px solid ${colorVars.accent}`,
                      color: "#3d2214",
                      fontFamily: '"Songti SC", Georgia, serif',
                      fontSize: "10.5px",
                      zIndex: 29,
                    }}
                  >
                    <span style={{ color: colorVars.secondary }}>❖</span>
                    <span>{headerText}</span>
                    <span style={{ color: colorVars.secondary }}>❖</span>
                  </div>
                )}
              </>
            )}
          </>
        );

      case "pastel":
      default:
        return (
          <>
            {showBg && (
              <div
                aria-hidden="true"
                className="cdm-layer-bg cdm-pastel-bg"
                style={{ opacity: surfaceOpacity, ...customTintStyle }}
              />
            )}
            {showFrame && (
              <>
                <div
                  aria-hidden="true"
                  className="cdm-layer-frame cdm-pastel-frame"
                  style={{ opacity: frameOpacity, borderColor: colorVars.accent }}
                />
                {hasOrnaments && (
                  <div
                    aria-hidden="true"
                    className="cdm-layer-ornaments canto-ornament-hue-target"
                    style={{ opacity: frameOpacity }}
                  >
                    <AssetSlot
                      src="./danmaku-assets/pastel/pastel-sugar-bell.png"
                      alt=""
                      width={164}
                      height={320}
                      className="cdm-pastel-bell canto-amb-is-sugar"
                    />
                    <AssetSlot
                      src="./danmaku-assets/pastel/pastel-ribbon-bow.png"
                      alt=""
                      width={320}
                      height={305}
                      className="cdm-pastel-bow canto-amb-is-bow-tr"
                    />
                    {!isRibbon && (
                      <AssetSlot
                        src="./danmaku-assets/pastel/pastel-lace-scallop.svg"
                        alt=""
                        className="cdm-pastel-lace canto-amb-is-lace"
                      />
                    )}
                    {ambientOn && (
                      <>
                        <span className="canto-amb-bubble canto-amb-bubble-1" style={{ bottom: "20px", right: "28%" }} />
                        <span className="canto-amb-bubble canto-amb-bubble-2" style={{ bottom: "24px", left: "26%" }} />
                      </>
                    )}
                  </div>
                )}
                {showStageHeader && !isRibbon && (
                  <div
                    className="cdm-top-plaque"
                    style={{
                      top: "12px",
                      padding: "4px 14px",
                      borderRadius: "999px",
                      background: "rgba(255, 250, 253, 0.96)",
                      border: `1.5px solid ${colorVars.accent}`,
                      color: "#4a1d4f",
                      fontSize: "11px",
                      zIndex: 29,
                    }}
                  >
                    <span style={{ color: colorVars.accent }}>♡</span>
                    <span>{headerText}</span>
                    <span style={{ color: colorVars.secondary }}>✦</span>
                  </div>
                )}
              </>
            )}
          </>
        );
    }
  };

  const tiltTransform = computeSafeTiltTransform(
    enableStageTilt ? stageTiltDeg : 0,
    stageWidthPx,
    stageHeightPx,
  );

  return (
    <section
      className={`cdm-shell ${isRibbon ? "cdm-ribbon" : ""} ${isHandscroll ? "cdm-handscroll" : ""} ${
        floodActive ? "canto-flood" : ""
      } ${!motionEnabled ? "canto-motion-off" : ""}`}
      data-canto-couture-danmaku-shell={theme}
      data-canto-orientation={orientation}
      data-canto-frameless={frameless ? "true" : "false"}
      data-canto-ambient={ambientOn ? "on" : "off"}
      data-canto-ornaments={hasOrnaments ? "on" : "off"}
      data-bubble-width-mode={bubbleWidthMode}
      data-message-align={messageAlign}
      style={{
        ...(colorVars.cssVars as React.CSSProperties),
        ["--couture-ornament-scale" as string]: String(safeOrnScale),
        ["--canto-stage-pad-scale" as string]: String(safeStagePadScale),
        ["--canto-status-reserve" as string]: `${statusBottomReserve}px`,
        ["--canto-bubble-width-pct" as string]: `${Math.max(50, Math.min(100, bubbleWidthPct))}%`,
        transform: tiltTransform,
        transformOrigin: "center center",
        transition: "transform 220ms ease",
      }}
    >
      {(theme === "canvas" || !hideNativeFrameLine) && renderCoutureLayers()}
      {theme !== "canvas" && hideNativeFrameLine && !frameless && showBg && (
        <div
          aria-hidden="true"
          data-canto-part="stage-backdrop"
          className={`cdm-layer-bg cdm-${theme === "velvet_lace" ? "velvet" : theme}-bg`}
          style={{ opacity: surfaceOpacity, ...customTintStyle }}
        />
      )}
      {externalSceneLayers}

      {backdropLayer && (
        <div
          aria-hidden="true"
          className="cdm-layer-fx"
          style={{
            inset: frameless
              ? 0
              : theme === "nocturne" || theme === "astral" || theme === "cyber"
                ? isRibbon
                  ? "21px 15px 13px 15px"
                  : "29px 15px 15px 15px"
                : theme === "sakura"
                  ? "17px 23px 15px 23px"
                  : "17px 17px 15px 17px",
          }}
        >
          {backdropLayer}
        </div>
      )}

      {auditionFlash && (
        <div
          style={{
            position: "absolute",
            left: "28px",
            right: "28px",
            top: isRibbon ? "10px" : "60px",
            zIndex: 45,
            pointerEvents: "none",
            display: "flex",
            justifyContent: "center",
          }}
        >
          <div
            style={{
              padding: "4px 14px",
              borderRadius: "999px",
              background: "rgba(18, 12, 34, 0.94)",
              border: "1px solid rgba(253, 230, 138, 0.85)",
              color: "#fef3c7",
              fontSize: "12px",
              fontWeight: 800,
              boxShadow: "0 4px 14px rgba(0, 0, 0, 0.48)",
            }}
          >
            {auditionFlash}
          </div>
        </div>
      )}

      <div
        className="cdm-layer-content"
        data-canto-part="stage-viewport"
        style={{
          padding:
            theme === "canvas" && showFrame && !frameless
              ? `var(--canto-viewport-padding, ${getContentPadding()})`
              : getContentPadding(),
          ...(showFrame && stageMaskCssUrl
            ? {
                WebkitMaskImage: `url("${stageMaskCssUrl}")`,
                maskImage: `url("${stageMaskCssUrl}")`,
                WebkitMaskSize: "100% 100%",
                maskSize: "100% 100%",
                WebkitMaskRepeat: "no-repeat",
                maskRepeat: "no-repeat",
              }
            : {}),
        }}
      >
        {children}
      </div>

      {/* Independent Broadcast-Legible 13px+ Welcome & Online Count Status Bar (ALL layouts incl. DM-08!) */}
      {showStatusBar && (
        <div
          className="cdm-activity-footer"
          data-canto-status-bar="true"
          data-canto-part="status-bar"
          style={{
            left: `var(--canto-status-left, ${sideClearancePx}px)`,
            right: `var(--canto-status-right, ${sideClearancePx}px)`,
            bottom: `var(--canto-status-bottom, ${frameless || !showFrame ? "14px" : "24px"})`,
            justifyContent:
              "var(--canto-status-justify, " +
              (showWelcomePill && showOnlinePill
                ? "space-between"
                : showOnlinePill
                  ? "flex-end"
                  : "flex-start") +
              ")",
          }}
        >
          {showWelcomePill && latestActivity && (
            <div
              data-canto-welcome-pill="true"
              data-canto-part="welcome-pill"
              style={{
                flex: "1 1 auto",
                minWidth: 0,
                maxWidth: showOnlinePill ? "68%" : "100%",
                display: "inline-flex",
                alignItems: "center",
                gap: "6px",
                padding: "3px 11px",
                borderRadius: "999px",
                fontSize: `${statusFontPx}px`,
                fontWeight: 700,
                lineHeight: 1.25,
                color: isLightTheme ? "#2b1d16" : "#f8fafc",
                background: isLightTheme
                  ? "rgba(255, 250, 242, 0.94)"
                  : "rgba(10, 11, 24, 0.88)",
                border: `1.2px solid ${colorVars.accent}`,
                boxShadow: "0 1px 4px rgba(0, 0, 0, 0.28)",
              }}
            >
              <span style={{ color: colorVars.accent, flexShrink: 0 }}>✦</span>
              <OverflowAutoScroller
                axis="x"
                disabled={!motionEnabled || floodActive}
                className="min-w-0 flex-1"
              >
                <span>{latestActivity.text}</span>
              </OverflowAutoScroller>
            </div>
          )}

          {showOnlinePill && onlineLabel && (
            <div
              data-canto-online-pill="true"
              data-canto-part="online-pill"
              style={{
                flexShrink: 0,
                display: "inline-flex",
                alignItems: "center",
                gap: "5px",
                padding: "3px 11px",
                borderRadius: "999px",
                fontFamily: "ui-monospace, SFMono-Regular, monospace",
                fontSize: `${statusFontPx}px`,
                fontWeight: 800,
                lineHeight: 1.25,
                color: isLightTheme ? "#3a1e12" : "#fef3c7",
                background: isLightTheme
                  ? "rgba(255, 248, 236, 0.95)"
                  : "rgba(12, 10, 26, 0.9)",
                border: `1.2px solid ${colorVars.secondary}`,
                boxShadow: "0 1px 4px rgba(0, 0, 0, 0.28)",
                whiteSpace: "nowrap",
              }}
            >
              <span
                style={{
                  width: "7px",
                  height: "7px",
                  borderRadius: "999px",
                  backgroundColor: "#34d399",
                  display: "inline-block",
                }}
              />
              <span>{onlineLabel}</span>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
