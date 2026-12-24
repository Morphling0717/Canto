import React, { useEffect } from "react";
import type {
  CoutureLyricShellProps,
  CoutureLyricThemeManifest,
  CoutureShellThemeId,
} from "./lyricsThemeContract";
import { AssetSlot } from "../../danmaku/platform/primitives/AssetSlot";
import { isLightSurface, resolveCoutureColorVars } from "../../theme/cantoThemeSuites";
import "../../theme/coutureAmbientMotion.css";
import "./coutureLyrics.css";

export const COUTURE_LYRIC_MANIFESTS: Record<CoutureShellThemeId, CoutureLyricThemeManifest> = {
  canvas: {
    id: "canvas",
    name: "纯净画布底盘",
    emblemLabel: "CANTO · LYRICS",
    polarity: "dark",
    assets: [],
  },
  prism: {
    id: "prism",
    name: "棱镜圣咏",
    emblemLabel: "PRISM · MEDALLION",
    polarity: "dark",
    assets: [],
  },
  simple: {
    id: "simple",
    name: "极简自定义",
    emblemLabel: "LYRICS",
    polarity: "dark",
    assets: [],
  },
  nocturne: {
    id: "nocturne",
    name: "Nocturne · 夜曲乐章",
    emblemLabel: "NOCTURNE · LIBRETTO",
    polarity: "dark",
    assets: [
      "./danmaku-assets/nocturne/opera-crown.png",
      "./danmaku-assets/nocturne/corner-filigree.png",
      "./danmaku-assets/nocturne/satin-bow.png",
      "./danmaku-assets/nocturne/treble-clef-staff.svg",
    ],
  },
  morpho: {
    id: "morpho",
    name: "Morpho · 星蝶浮光",
    emblemLabel: "MORPHO · SANCTUARY",
    polarity: "dark",
    assets: [
      "./danmaku-assets/morpho/morpho-butterfly-hero.png",
      "./danmaku-assets/morpho/morpho-butterfly-mini.png",
      "./danmaku-assets/morpho/moon-pearl-garland.svg",
      "./danmaku-assets/morpho/starlight-crescent.svg",
    ],
  },
  velvet_lace: {
    id: "velvet_lace",
    name: "Velvet Lace · 绒缎蕾丝",
    emblemLabel: "VELVET LACE",
    polarity: "dark",
    assets: [
      "./danmaku-assets/velvet_lace/velvet-bow-hero.png",
      "./danmaku-assets/velvet_lace/lace-scallop-trim.svg",
    ],
  },
  astral: {
    id: "astral",
    name: "Astral · 月蚀星图",
    emblemLabel: "ASTRAL · OBSERVATORY",
    polarity: "dark",
    assets: [
      "./danmaku-assets/astral/astral-eclipse-emblem.png",
      "./danmaku-assets/astral/astral-constellation-grid.svg",
      "./danmaku-assets/astral/astral-moon-phases.svg",
    ],
  },
  sakura: {
    id: "sakura",
    name: "Sakura · 宣纸花笺",
    emblemLabel: "宣纸花笺",
    polarity: "dark",
    assets: [
      "./danmaku-assets/sakura/sakura-branch-hero.png",
      "./danmaku-assets/sakura/sakura-gold-dust.svg",
    ],
  },
  cyber: {
    id: "cyber",
    name: "Cyber · 赛博战术仪",
    emblemLabel: "CYBER // LYRIC SYNC",
    polarity: "dark",
    assets: [
      "./danmaku-assets/cyber/cyber-visor-crest.png",
      "./danmaku-assets/cyber/cyber-grid-overlay.svg",
    ],
  },
  playbill: {
    id: "playbill",
    name: "Playbill · 鎏金暖笺",
    emblemLabel: "GRAND PLAYBILL · OPERA",
    polarity: "light",
    assets: [
      "./danmaku-assets/playbill/playbill-quill-crest.png",
      "./danmaku-assets/playbill/playbill-gold-corner.png",
      "./danmaku-assets/playbill/playbill-tassel-bookmark.png",
    ],
  },
  pastel: {
    id: "pastel",
    name: "Pastel · 云朵茶会",
    emblemLabel: "CLOUD TEA PARTY",
    polarity: "light",
    assets: [
      "./danmaku-assets/pastel/pastel-sugar-bell.png",
      "./danmaku-assets/pastel/pastel-ribbon-bow.png",
      "./danmaku-assets/pastel/pastel-lace-scallop.svg",
    ],
  },
};

/**
 * Shared 8-Theme High-Couture Stage Shell for `03 逐字歌词` (all K-01..K-10 compositions)
 * and `01 点歌板` (`BRD-02..06` layouts).
 *
 * 4-Layer Decoupled Architecture:
 * - Layer 0 (`bgOpacity`): Interior stage fill (`0%` = 100% hollow transparent Couture frame!)
 * - Layer 1 (`showStageFrame && frameOpacity`): Unstretched geometric Couture outer frame
 * - Layer 2 (`textOpacity`): Content children with safe padding
 * - Layer 3 (`showOrnaments && ornamentScale`): `@2x` die-cut break-out ornaments + GPU ambient living motion
 */
export const CoutureLyricShell: React.FC<CoutureLyricShellProps> = ({
  theme,
  polarityOverride,
  hideNativeFrameLine = false,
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
  cornerRadius = 18,
  cardPadding = 1,
  paddingCss,
  enableAnimations = true,
  mode = "lyrics",
  orientation = "landscape",
  layoutId = "",
  stageMaskCssUrl,
  externalSceneLayers,
  className = "",
  contentClassName = "",
  style,
  children,
}) => {
  const manifest = COUTURE_LYRIC_MANIFESTS[theme] ?? COUTURE_LYRIC_MANIFESTS.nocturne;

  // Zero-CLS prewarm of declared `@2x` PNG & SVG assets
  useEffect(() => {
    for (const url of manifest.assets) {
      const img = new Image();
      img.decoding = "async";
      img.src = url;
    }
  }, [manifest]);

  const safeBg = Math.max(0, Math.min(1, Number.isFinite(bgOpacity) ? bgOpacity : 0.78));
  const safeText = Math.max(0.2, Math.min(1, Number.isFinite(textOpacity) ? textOpacity : 1));
  const safeFrameOp = Math.max(0, Math.min(1, Number.isFinite(frameOpacity) ? frameOpacity : 0.95));
  const safeOrnScale = Math.max(0.6, Math.min(1.4, Number.isFinite(ornamentScale) ? ornamentScale : 1));

  // Decoupled frame visibility: explicit `showStageFrame` wins; fallback preserves `bgOpacity > 0.01`
  const hasFrame = (showStageFrame ?? safeBg > 0.01) && safeFrameOp > 0.01;
  const hasBg = safeBg > 0.01;
  const hasOrnaments = hasFrame && showOrnaments && theme !== "simple";
  const ambientOn = enableAnimations && ambientMotionEnabled;
  const headerText = stageTitle.trim() || manifest.emblemLabel;

  // Pure frameless + zero backdrop -> lightweight zero-chrome transparent stage
  if (!hasFrame && !hasBg) {
    const transPad =
      paddingCss ?? `${Math.round(10 * cardPadding)}px ${Math.round(16 * cardPadding)}px`;
    return (
      <div className={`relative ${className}`} style={{ padding: transPad, ...style }}>
        <div className={`relative z-20 ${contentClassName}`} style={{ opacity: safeText }}>
          {children}
        </div>
      </div>
    );
  }

  const colorVars = resolveCoutureColorVars({
    theme,
    colorMode,
    accentColor,
    secondaryColor,
    bgColor,
    coverPalette,
    ornamentHueSync,
  });

  const crownTopExtra =
    hasOrnaments && orientation !== "ribbon"
      ? theme === "astral"
        ? 14
        : theme === "nocturne" || theme === "cyber"
          ? 12
          : theme === "playbill"
            ? 9
            : 4
      : 0;
  const innerPadY = Math.round(14 * cardPadding);
  const innerPadX = Math.round(22 * cardPadding);
  const contentPad =
    paddingCss ??
    (mode === "lyrics"
      ? `${innerPadY + crownTopExtra}px ${innerPadX}px ${innerPadY}px ${innerPadX}px`
      : `${Math.round(16 * cardPadding) + Math.round(crownTopExtra * 0.65)}px ${Math.round(16 * cardPadding)}px ${Math.round(16 * cardPadding)}px ${Math.round(16 * cardPadding)}px`);

  const customTintStyle: React.CSSProperties | undefined =
    colorVars.colorMode !== "theme_native"
      ? {
          backgroundColor: colorVars.bgTintHex,
        }
      : undefined;

  const renderHeaderPill = () => {
    if (!showStageHeader || !hasFrame) return null;
    const isLight =
      polarityOverride !== undefined
        ? polarityOverride === "light"
        : isLightSurface(theme, bgColor, colorMode);
    const pillBg =
      theme === "simple"
        ? isLight
          ? "rgba(255, 255, 255, 0.96)"
          : "rgba(15, 23, 42, 0.92)"
        : isLight
          ? "rgba(255, 250, 240, 0.94)"
          : "rgba(12, 10, 26, 0.88)";
    const pillText =
      theme === "simple"
        ? isLight
          ? "#0f172a"
          : "#f8fafc"
        : isLight
          ? "#2a1d15"
          : "#f8fafc";
    return (
      <div
        className="cl-stage-header-pill"
        data-canto-part="lyric-header"
        style={{
          borderColor:
            theme === "simple"
              ? (frameBorderColor || "").trim() || colorVars.accent
              : "var(--canto-pack-accent, " + colorVars.accent + ")",
          color: "var(--canto-pack-header-text, " + pillText + ")",
          background: "var(--canto-pack-header-bg, " + pillBg + ")",
        }}
      >
        <span style={{ color: colorVars.accent }}>✦</span>
        <span>{headerText}</span>
        <span style={{ color: colorVars.secondary }}>✦</span>
      </div>
    );
  };

  const renderShellLayers = () => {
    switch (theme) {
      case "simple": {
        const simpleBg = (bgColor || "").trim() || "#111520";
        const simpleBorder = (frameBorderColor || "").trim() || colorVars.accent || "#334155";
        const rad = `${Math.max(0, Math.min(40, Math.round(cornerRadius || 16)))}px`;
        return (
          <>
            {hasBg && (
              <div
                aria-hidden="true"
                className="canto-couture-layer-bg"
                data-canto-part={mode === "board" ? "board-backdrop" : "lyric-backdrop"}
                style={{
                  inset: "6px",
                  borderRadius: rad,
                  backgroundColor: simpleBg,
                  opacity: safeBg,
                }}
              />
            )}
            {hasFrame && !hideNativeFrameLine && (
              <div
                aria-hidden="true"
                className="canto-couture-layer-frame"
                data-canto-part={mode === "board" ? "board-frame" : "lyric-frame"}
                style={{
                  inset: "6px",
                  borderRadius: rad,
                  border: `1.5px solid ${simpleBorder}`,
                  opacity: safeFrameOp,
                }}
              />
            )}
          </>
        );
      }
      case "canvas":
        return (
          <>
            {hasBg && (
              <div
                aria-hidden="true"
                className="canto-couture-layer-bg"
                data-canto-part={mode === "board" ? "board-backdrop" : "lyric-backdrop"}
                style={{
                  inset:
                    mode === "board"
                      ? "var(--canto-board-inset, var(--canto-stage-inset, 14px))"
                      : "var(--canto-lyric-inset, var(--canto-stage-inset, 14px))",
                  borderRadius:
                    mode === "board"
                      ? "var(--canto-board-radius, var(--canto-stage-radius, 16px))"
                      : "var(--canto-lyric-radius, var(--canto-stage-radius, 16px))",
                  backgroundColor: "var(--canto-pack-bg, rgba(16, 12, 32, 0.92))",
                  opacity: safeBg,
                  ...customTintStyle,
                }}
              />
            )}
            {hasFrame && !hideNativeFrameLine && (
              <div
                aria-hidden="true"
                className="canto-couture-layer-frame"
                data-canto-part={mode === "board" ? "board-frame" : "lyric-frame"}
                style={{
                  inset:
                    mode === "board"
                      ? "var(--canto-board-inset, var(--canto-stage-inset, 14px))"
                      : "var(--canto-lyric-inset, var(--canto-stage-inset, 14px))",
                  borderRadius:
                    mode === "board"
                      ? "var(--canto-board-radius, var(--canto-stage-radius, 16px))"
                      : "var(--canto-lyric-radius, var(--canto-stage-radius, 16px))",
                  border: "1.5px solid var(--canto-pack-border, var(--canto-pack-accent, " + colorVars.accent + "))",
                  opacity: safeFrameOp,
                }}
              />
            )}
          </>
        );
      case "nocturne":
        return (
          <>
            {hasBg && (
              <div
                aria-hidden="true"
                className="canto-couture-layer-bg cl-nocturne-bg"
                style={{ opacity: safeBg, ...customTintStyle }}
              />
            )}
            {hasFrame && (
              <div
                aria-hidden="true"
                className="canto-couture-layer-frame cl-nocturne-frame"
                style={{
                  opacity: safeFrameOp,
                  borderColor:
                    colorVars.colorMode === "theme_native"
                      ? undefined
                      : colorVars.cssVars["--couture-accent-78"],
                }}
              />
            )}
            {hasOrnaments && (
              <div
                aria-hidden="true"
                className="canto-couture-layer-ornaments canto-ornament-hue-target"
                style={{ opacity: safeFrameOp }}
              >
                <AssetSlot
                  src="./danmaku-assets/nocturne/opera-crown.png"
                  alt=""
                  width={560}
                  height={222}
                  className="cl-nocturne-crown canto-amb-is-crown"
                />
                <AssetSlot
                  src="./danmaku-assets/nocturne/corner-filigree.png"
                  alt=""
                  width={280}
                  height={278}
                  className="cl-nocturne-corner"
                  style={{ top: "17px", left: "8px" }}
                />
                <AssetSlot
                  src="./danmaku-assets/nocturne/corner-filigree.png"
                  alt=""
                  width={280}
                  height={278}
                  className="cl-nocturne-corner"
                  style={{ bottom: "8px", left: "8px", transform: "scaleY(-1)" }}
                />
                <AssetSlot
                  src="./danmaku-assets/nocturne/corner-filigree.png"
                  alt=""
                  width={280}
                  height={278}
                  className="cl-nocturne-corner"
                  style={{ bottom: "8px", right: "8px", transform: "scale(-1, -1)" }}
                />
                <AssetSlot
                  src="./danmaku-assets/nocturne/satin-bow.png"
                  alt=""
                  width={202}
                  height={219}
                  className="cl-nocturne-bow canto-amb-is-bow-tr"
                />
                <AssetSlot
                  src="./danmaku-assets/nocturne/treble-clef-staff.svg"
                  alt=""
                  className="cl-nocturne-staff"
                />
                {ambientOn && (
                  <>
                    <span className="canto-amb-note canto-amb-note-1" style={{ bottom: "14px", left: "26%" }}>♪</span>
                    <span className="canto-amb-note canto-amb-note-2" style={{ bottom: "16px", left: "52%" }}>♫</span>
                    <span className="canto-amb-note canto-amb-note-3" style={{ bottom: "14px", right: "24%" }}>♬</span>
                  </>
                )}
              </div>
            )}
          </>
        );

      case "morpho":
        return (
          <>
            {hasBg && (
              <div
                aria-hidden="true"
                className="canto-couture-layer-bg cl-morpho-bg"
                style={{ opacity: safeBg, ...customTintStyle }}
              />
            )}
            {hasFrame && (
              <div
                aria-hidden="true"
                className="canto-couture-layer-frame cl-morpho-frame"
                style={{
                  opacity: safeFrameOp,
                  borderColor:
                    colorVars.colorMode === "theme_native"
                      ? undefined
                      : colorVars.cssVars["--couture-accent-78"],
                }}
              />
            )}
            {hasOrnaments && (
              <div
                aria-hidden="true"
                className="canto-couture-layer-ornaments canto-ornament-hue-target"
                style={{ opacity: safeFrameOp }}
              >
                <AssetSlot
                  src="./danmaku-assets/morpho/morpho-butterfly-hero.png"
                  alt=""
                  width={320}
                  height={310}
                  className="cl-morpho-hero-bf canto-amb-is-butterfly-hero"
                />
                <AssetSlot
                  src="./danmaku-assets/morpho/morpho-butterfly-mini.png"
                  alt=""
                  width={193}
                  height={200}
                  className="cl-morpho-mini-bf canto-amb-is-butterfly-mini"
                />
                <AssetSlot
                  src="./danmaku-assets/morpho/moon-pearl-garland.svg"
                  alt=""
                  className="cl-morpho-garland canto-amb-is-twinkle"
                />
                <AssetSlot
                  src="./danmaku-assets/morpho/starlight-crescent.svg"
                  alt=""
                  className="cl-morpho-crescent canto-amb-is-twinkle"
                />
              </div>
            )}
          </>
        );

      case "velvet_lace":
        return (
          <>
            {hasBg && (
              <div
                aria-hidden="true"
                className="canto-couture-layer-bg cl-velvet-bg"
                style={{ opacity: safeBg, ...customTintStyle }}
              />
            )}
            {hasFrame && (
              <div
                aria-hidden="true"
                className="canto-couture-layer-frame cl-velvet-frame"
                style={{
                  opacity: safeFrameOp,
                  borderColor:
                    colorVars.colorMode === "theme_native" ? undefined : colorVars.secondary,
                }}
              />
            )}
            {hasOrnaments && (
              <div
                aria-hidden="true"
                className="canto-couture-layer-ornaments canto-ornament-hue-target"
                style={{ opacity: safeFrameOp }}
              >
                <AssetSlot
                  src="./danmaku-assets/velvet_lace/velvet-bow-hero.png"
                  alt=""
                  width={322}
                  height={340}
                  className="cl-velvet-bow-tr canto-amb-is-bow-tr"
                />
                <AssetSlot
                  src="./danmaku-assets/velvet_lace/velvet-bow-hero.png"
                  alt=""
                  width={322}
                  height={340}
                  className="cl-velvet-bow-bl canto-amb-is-bow-bl"
                />
                <AssetSlot
                  src="./danmaku-assets/velvet_lace/lace-scallop-trim.svg"
                  alt=""
                  className="cl-velvet-lace-hem canto-amb-is-lace"
                />
              </div>
            )}
          </>
        );

      case "astral":
        return (
          <>
            {hasBg && (
              <div
                aria-hidden="true"
                className="canto-couture-layer-bg cl-astral-bg"
                style={{ opacity: safeBg, ...customTintStyle }}
              />
            )}
            {hasFrame && (
              <div
                aria-hidden="true"
                className="canto-couture-layer-frame cl-astral-frame"
                style={{ opacity: safeFrameOp }}
              >
                <div style={{ position: "absolute", top: 0, left: "14px", right: "14px", height: "1.5px", background: `linear-gradient(90deg, ${colorVars.secondary}, ${colorVars.accent} 34%, transparent 38%, transparent 62%, ${colorVars.accent} 66%, ${colorVars.secondary})` }} />
                <div style={{ position: "absolute", bottom: 0, left: "14px", right: "14px", height: "1.5px", background: `linear-gradient(90deg, ${colorVars.accent}, ${colorVars.secondary} 50%, ${colorVars.accent})` }} />
                <div style={{ position: "absolute", left: 0, top: "14px", bottom: "14px", width: "1.5px", background: `linear-gradient(180deg, ${colorVars.secondary}, ${colorVars.accent} 55%, ${colorVars.accent})` }} />
                <div style={{ position: "absolute", right: 0, top: "14px", bottom: "14px", width: "1.5px", background: `linear-gradient(180deg, ${colorVars.secondary}, ${colorVars.accent} 55%, ${colorVars.accent})` }} />
                <div style={{ position: "absolute", top: "5px", left: "17px", right: "17px", height: "1px", background: "rgba(226, 232, 240, 0.28)" }} />
                <div style={{ position: "absolute", bottom: "5px", left: "17px", right: "17px", height: "1px", background: "rgba(226, 232, 240, 0.28)" }} />
                <div style={{ position: "absolute", left: "5px", top: "17px", bottom: "17px", width: "1px", background: "rgba(165, 180, 252, 0.24)" }} />
                <div style={{ position: "absolute", right: "5px", top: "17px", bottom: "17px", width: "1px", background: "rgba(165, 180, 252, 0.24)" }} />
                {(
                  [
                    { top: 0, left: 0, transform: undefined },
                    { top: 0, right: 0, transform: "scaleX(-1)" },
                    { bottom: 0, left: 0, transform: "scaleY(-1)" },
                    { bottom: 0, right: 0, transform: "scale(-1, -1)" },
                  ] as const
                ).map((c, idx) => (
                  <svg
                    key={idx}
                    width="18"
                    height="18"
                    viewBox="0 0 18 18"
                    fill="none"
                    style={{ position: "absolute", ...c }}
                  >
                    <path d="M 0.8 14.5 L 14.5 0.8" stroke={colorVars.secondary} strokeWidth="1.5" />
                    <path d="M 5.4 17.2 L 17.2 5.4" stroke="rgba(226, 232, 240, 0.3)" strokeWidth="1" />
                  </svg>
                ))}
                <AssetSlot
                  src="./danmaku-assets/astral/astral-constellation-grid.svg"
                  alt=""
                  className="cl-astral-grid canto-amb-is-grid"
                />
              </div>
            )}
            {hasOrnaments && (
              <div
                aria-hidden="true"
                className="canto-couture-layer-ornaments canto-ornament-hue-target"
                style={{ opacity: safeFrameOp }}
              >
                <div className="cl-astral-top-cluster">
                  <svg width="14" height="16" viewBox="0 0 18 20" fill="none" aria-hidden="true">
                    <path d="M 14 2 A 8 8 0 1 0 14 18 A 6 6 0 1 1 14 2 Z" fill={colorVars.secondary} fillOpacity="0.9" />
                  </svg>
                  <AssetSlot
                    src="./danmaku-assets/astral/astral-eclipse-emblem.png"
                    alt=""
                    width={560}
                    height={186}
                    className="cl-astral-emblem canto-amb-is-eclipse"
                  />
                  <svg width="14" height="16" viewBox="0 0 18 20" fill="none" style={{ transform: "scaleX(-1)" }} aria-hidden="true">
                    <path d="M 14 2 A 8 8 0 1 0 14 18 A 6 6 0 1 1 14 2 Z" fill={colorVars.secondary} fillOpacity="0.9" />
                  </svg>
                </div>
                <AssetSlot
                  src="./danmaku-assets/astral/astral-moon-phases.svg"
                  alt=""
                  className="cl-astral-moons canto-amb-is-twinkle"
                />
              </div>
            )}
          </>
        );

      case "sakura":
        return (
          <>
            {hasBg && (
              <div
                aria-hidden="true"
                className="canto-couture-layer-bg cl-sakura-bg"
                style={{ opacity: safeBg, ...customTintStyle }}
              />
            )}
            {hasFrame && (
              <div
                aria-hidden="true"
                className="canto-couture-layer-frame cl-sakura-frame"
                style={{
                  opacity: safeFrameOp,
                  borderColor:
                    colorVars.colorMode === "theme_native" ? undefined : colorVars.secondary,
                }}
              >
                <AssetSlot
                  src="./danmaku-assets/sakura/sakura-gold-dust.svg"
                  alt=""
                  className="cl-sakura-foil"
                />
              </div>
            )}
            {hasOrnaments && (
              <div
                aria-hidden="true"
                className="canto-couture-layer-ornaments canto-ornament-hue-target"
                style={{ opacity: safeFrameOp }}
              >
                <div className="cl-sakura-dowel-l" />
                <div className="cl-sakura-dowel-r" />
                <span className="cl-sakura-chop">{mode === "lyrics" ? "词" : "曲"}</span>
                <AssetSlot
                  src="./danmaku-assets/sakura/sakura-branch-hero.png"
                  alt=""
                  width={360}
                  height={260}
                  className="cl-sakura-branch canto-amb-is-branch"
                />
                {ambientOn && (
                  <>
                    <span className="canto-amb-petal canto-amb-petal-1" style={{ top: "18px", right: "32px" }} />
                    <span className="canto-amb-petal canto-amb-petal-2" style={{ top: "24px", right: "56px" }} />
                    <span className="canto-amb-petal canto-amb-petal-3" style={{ top: "14px", right: "76px" }} />
                    <span className="canto-amb-petal canto-amb-petal-4" style={{ top: "28px", right: "44px" }} />
                  </>
                )}
              </div>
            )}
          </>
        );

      case "cyber":
        return (
          <>
            {hasBg && (
              <div
                aria-hidden="true"
                className="canto-couture-layer-bg cl-cyber-bg"
                style={{ opacity: safeBg, ...customTintStyle }}
              />
            )}
            {hasFrame && (
              <div
                aria-hidden="true"
                className="canto-couture-layer-frame cl-cyber-frame"
                style={{ opacity: safeFrameOp }}
              >
                <div style={{ position: "absolute", top: 0, left: "18px", right: "18px", height: "1.8px", background: `linear-gradient(90deg, ${colorVars.accent}, #38bdf8 34%, transparent 38%, transparent 62%, #38bdf8 66%, ${colorVars.accent})` }} />
                <div style={{ position: "absolute", bottom: 0, left: "18px", right: "18px", height: "1.8px", background: `linear-gradient(90deg, ${colorVars.secondary}, #f472b6 50%, ${colorVars.secondary})` }} />
                <div style={{ position: "absolute", left: 0, top: "18px", bottom: "18px", width: "1.8px", background: `linear-gradient(180deg, ${colorVars.accent} 0%, #38bdf8 50%, ${colorVars.secondary} 100%)` }} />
                <div style={{ position: "absolute", right: 0, top: "18px", bottom: "18px", width: "1.8px", background: `linear-gradient(180deg, ${colorVars.accent} 0%, #38bdf8 50%, ${colorVars.secondary} 100%)` }} />
                <div style={{ position: "absolute", top: "6px", left: "21px", right: "21px", height: "1px", background: "rgba(103, 232, 249, 0.28)" }} />
                <div style={{ position: "absolute", bottom: "6px", left: "21px", right: "21px", height: "1px", background: "rgba(244, 114, 182, 0.28)" }} />
                <div style={{ position: "absolute", left: "6px", top: "21px", bottom: "21px", width: "1px", background: "rgba(103, 232, 249, 0.24)" }} />
                <div style={{ position: "absolute", right: "6px", top: "21px", bottom: "21px", width: "1px", background: "rgba(103, 232, 249, 0.24)" }} />
                {(
                  [
                    { top: "-1px", left: "-1px", color: colorVars.accent, transform: undefined },
                    { top: "-1px", right: "-1px", color: colorVars.accent, transform: "scaleX(-1)" },
                    { bottom: "-1px", left: "-1px", color: colorVars.secondary, transform: "scaleY(-1)" },
                    { bottom: "-1px", right: "-1px", color: colorVars.secondary, transform: "scale(-1, -1)" },
                  ] as const
                ).map((c, idx) => (
                  <svg
                    key={idx}
                    width="36"
                    height="36"
                    viewBox="0 0 36 36"
                    fill="none"
                    style={{
                      position: "absolute",
                      top: "top" in c ? c.top : undefined,
                      bottom: "bottom" in c ? c.bottom : undefined,
                      left: "left" in c ? c.left : undefined,
                      right: "right" in c ? c.right : undefined,
                      transform: c.transform,
                    }}
                  >
                    <path d="M 1.4 34 V 19 L 19 1.4 H 34" stroke={c.color} strokeWidth="2.8" strokeLinecap="square" />
                    <path d="M 7 22 L 22 7" stroke={c.color} strokeOpacity="0.38" strokeWidth="1" />
                  </svg>
                ))}
                <AssetSlot
                  src="./danmaku-assets/cyber/cyber-grid-overlay.svg"
                  alt=""
                  className="cl-cyber-grid"
                />
              </div>
            )}
            {hasOrnaments && (
              <div
                aria-hidden="true"
                className="canto-couture-layer-ornaments canto-ornament-hue-target"
                style={{ opacity: safeFrameOp }}
              >
                <AssetSlot
                  src="./danmaku-assets/cyber/cyber-visor-crest.png"
                  alt=""
                  width={560}
                  height={165}
                  className="cl-cyber-visor canto-amb-is-visor"
                />
                {ambientOn && (
                  <div className="canto-amb-laser" style={{ top: "24px", left: "50%" }} />
                )}
                <div className="cl-cyber-accent-l canto-amb-is-beacon" />
                <div className="cl-cyber-accent-r canto-amb-is-beacon" />
              </div>
            )}
          </>
        );

      case "playbill":
        return (
          <>
            {hasBg && (
              <div
                aria-hidden="true"
                className="canto-couture-layer-bg cl-playbill-bg"
                style={{ opacity: safeBg, ...customTintStyle }}
              />
            )}
            {hasFrame && (
              <div
                aria-hidden="true"
                className="canto-couture-layer-frame cl-playbill-frame"
                style={{ opacity: safeFrameOp, borderColor: colorVars.accent }}
              />
            )}
            {hasOrnaments && (
              <div
                aria-hidden="true"
                className="canto-couture-layer-ornaments canto-ornament-hue-target"
                style={{ opacity: safeFrameOp }}
              >
                <AssetSlot
                  src="./danmaku-assets/playbill/playbill-quill-crest.png"
                  alt=""
                  width={560}
                  height={177}
                  className="cl-playbill-crest canto-amb-is-crown"
                />
                <AssetSlot
                  src="./danmaku-assets/playbill/playbill-gold-corner.png"
                  alt=""
                  width={280}
                  height={279}
                  className="cl-playbill-corner"
                  style={{ top: "20px", left: "10px" }}
                />
                <AssetSlot
                  src="./danmaku-assets/playbill/playbill-gold-corner.png"
                  alt=""
                  width={280}
                  height={279}
                  className="cl-playbill-corner"
                  style={{ bottom: "10px", left: "10px", transform: "scaleY(-1)" }}
                />
                <AssetSlot
                  src="./danmaku-assets/playbill/playbill-gold-corner.png"
                  alt=""
                  width={280}
                  height={279}
                  className="cl-playbill-corner"
                  style={{ bottom: "10px", right: "10px", transform: "scale(-1, -1)" }}
                />
                <AssetSlot
                  src="./danmaku-assets/playbill/playbill-tassel-bookmark.png"
                  alt=""
                  width={67}
                  height={260}
                  className="cl-playbill-tassel canto-amb-is-tassel"
                />
                {ambientOn && (
                  <>
                    <span className="canto-amb-glint canto-amb-glint-1" style={{ top: "22px", right: "26%" }} />
                    <span className="canto-amb-glint canto-amb-glint-2" style={{ bottom: "18px", left: "22%" }} />
                    <span className="canto-amb-glint canto-amb-glint-3" style={{ top: "24px", left: "34%" }} />
                  </>
                )}
              </div>
            )}
          </>
        );

      case "pastel":
      default:
        return (
          <>
            {hasBg && (
              <div
                aria-hidden="true"
                className="canto-couture-layer-bg cl-pastel-bg"
                style={{ opacity: safeBg, ...customTintStyle }}
              />
            )}
            {hasFrame && (
              <div
                aria-hidden="true"
                className="canto-couture-layer-frame cl-pastel-frame"
                style={{ opacity: safeFrameOp, borderColor: colorVars.accent }}
              />
            )}
            {hasOrnaments && (
              <div
                aria-hidden="true"
                className="canto-couture-layer-ornaments canto-ornament-hue-target"
                style={{ opacity: safeFrameOp }}
              >
                <AssetSlot
                  src="./danmaku-assets/pastel/pastel-sugar-bell.png"
                  alt=""
                  width={164}
                  height={320}
                  className="cl-pastel-bell canto-amb-is-sugar"
                />
                <AssetSlot
                  src="./danmaku-assets/pastel/pastel-ribbon-bow.png"
                  alt=""
                  width={320}
                  height={305}
                  className="cl-pastel-bow canto-amb-is-bow-tr"
                />
                <AssetSlot
                  src="./danmaku-assets/pastel/pastel-lace-scallop.svg"
                  alt=""
                  className="cl-pastel-lace canto-amb-is-lace"
                />
                {ambientOn && (
                  <>
                    <span className="canto-amb-bubble canto-amb-bubble-1" style={{ bottom: "18px", right: "28%" }} />
                    <span className="canto-amb-bubble canto-amb-bubble-2" style={{ bottom: "20px", left: "26%" }} />
                    <span className="canto-amb-bubble canto-amb-bubble-3" style={{ bottom: "16px", left: "58%" }} />
                  </>
                )}
              </div>
            )}
          </>
        );
    }
  };

  const shellCls =
    theme === "canvas"
      ? "cl-canvas-shell"
      : theme === "nocturne"
      ? "cl-nocturne-shell"
      : theme === "morpho"
        ? "cl-morpho-shell"
        : theme === "velvet_lace"
          ? "cl-velvet-shell"
          : theme === "astral"
            ? "cl-astral-shell"
            : theme === "sakura"
              ? "cl-sakura-shell"
              : theme === "cyber"
                ? "cl-cyber-shell"
                : theme === "playbill"
                  ? "cl-playbill-shell"
                  : "cl-pastel-shell";

  const cavityCls =
    theme === "canvas"
      ? "cl-canvas-cavity"
      : theme === "nocturne"
        ? "cl-nocturne-cavity"
        : theme === "morpho"
          ? "cl-morpho-cavity"
          : theme === "velvet_lace"
            ? "cl-velvet-cavity"
            : theme === "astral"
              ? "cl-astral-cavity"
              : theme === "sakura"
                ? "cl-sakura-cavity"
                : theme === "cyber"
                  ? "cl-cyber-cavity"
                  : theme === "playbill"
                    ? "cl-playbill-cavity"
                    : "cl-pastel-cavity";

  const hasStageMask = Boolean(hasFrame && stageMaskCssUrl);

  return (
    <div
      className={`canto-couture-shell ${shellCls} ${className}`}
      data-canto-couture-surface="true"
      data-couture-theme={theme}
      data-couture-mode={mode}
      data-canto-orientation={orientation}
      data-canto-layout={layoutId || undefined}
      data-canto-ambient={ambientOn ? "on" : "off"}
      data-has-stage-mask={hasStageMask ? "true" : undefined}
      style={{
        isolation: "isolate",
        ...(colorVars.cssVars as React.CSSProperties),
        ["--couture-ornament-scale" as string]: String(safeOrnScale),
        ...style,
      }}
    >
      {renderShellLayers()}
      {externalSceneLayers}
      {renderHeaderPill()}
      <div
        className={hasStageMask ? "canto-couture-stage-mask-plane" : undefined}
        style={
          hasStageMask
            ? {
                WebkitMaskImage: `url("${stageMaskCssUrl}")`,
                maskImage: `url("${stageMaskCssUrl}")`,
                WebkitMaskSize: "100% 100%",
                maskSize: "100% 100%",
                WebkitMaskRepeat: "no-repeat",
                maskRepeat: "no-repeat",
              }
            : undefined
        }
      >
        <div
          className={`canto-couture-inner-cavity ${cavityCls}`}
          data-canto-part="inner-cavity"
        >
          <div
            className={`canto-couture-layer-content ${contentClassName}`}
            data-canto-part={mode === "board" ? "board-viewport" : "lyric-viewport"}
            style={{ padding: contentPad, opacity: safeText }}
          >
            {children}
          </div>
        </div>
      </div>
    </div>
  );
};
