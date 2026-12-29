import React, { createContext, useContext, useLayoutEffect, useRef, useState } from "react";
import { Crown, Gift, Sparkles, Zap } from "lucide-react";
import type { ResolvedDanmakuConfig } from "../../../types";
import type { CantoSurfaceTokens } from "../../theme/cantoThemeSuites";
import {
  buildTextShadowCss,
  computeRelativeLuminance,
  hexToRgbTuple,
  themeRgba,
} from "../../theme/cantoThemeSuites";
import {
  isCoutureSuiteTheme,
  type CoutureSuiteThemeId,
} from "../../lyrics/platform/lyricsThemeContract";
import {
  getActiveExternalThemePack,
  resolveThemePackAssetUrl,
} from "../../theme/externalThemePacks";
import {
  deriveVisualEmphasisHint,
  getIdentityPrivilegeDisplay,
  getPlatformChipLabel,
  type ActivitySummary,
  type BlindBoxEvent,
  type DanmakuEvent,
  type FloodState,
  type GiftItemEvent,
  type GuardEvent,
  type PinnedSuperChatItem,
  type RedPocketEvent,
  type RoomRuntimeMeta,
  type SuperChatEvent,
  type UserIdentityFacts,
  type VisualEmphasisHint,
} from "./eventContract";
import { AmountLabel } from "./primitives/AmountLabel";
import { AssetSlot } from "./primitives/AssetSlot";
import { Avatar } from "./primitives/Avatar";
import { OverflowAutoScroller } from "./primitives/OverflowAutoScroller";
import {
  hasAccompanyingTextWithSticker,
  RichText,
  StickerPrimitive,
} from "./primitives/RichText";

export const DanmakuPlatformBadgeContext = createContext<boolean>(false);

export interface DanmakuSpatialEngineProps {
  events: readonly DanmakuEvent[];
  pinnedSuperChats: readonly PinnedSuperChatItem[];
  latestActivity: ActivitySummary | null;
  roomMeta: RoomRuntimeMeta | null;
  floodState: FloodState;
  cfg: ResolvedDanmakuConfig;
  tokens: CantoSurfaceTokens;
  isSpout: boolean;
  freezeStatic: boolean;
  isEventFresh: (eventId: string) => boolean;
}

export interface DanmakuThemeKit {
  coutureId: CoutureSuiteThemeId | null;
  isLight: boolean;
  accent: string;
  secondary: string;
  gold: string;
  /** WCAG >= 4.5:1 foreground-safe accent text color against active light/dark surface */
  textAccent: string;
  /** WCAG >= 4.5:1 foreground-safe secondary text color against active light/dark surface */
  textSecondary: string;
  /** WCAG >= 4.5:1 foreground-safe gold/value highlight text color against active surface */
  textGold: string;
  textPrimary: string;
  textMuted: string;
  surfaceBg: string;
  surfaceVipBg: string;
  surfaceBorder: string;
  /** Light/dark polarity-aware backdrop for special event monuments (SC/Guard/BlindBox/Gift/RedPocket) */
  monumentBg: string;
  monumentInsetShadow: string;
  monumentText: string;
  monumentSubText: string;
  amountPillBg: string;
  amountPillBorder: string;
  amountPillText: string;
  pinnedChipBg: string;
  pinnedChipText: string;
  replyChipBg: string;
  ledgerChipBg: string;
  ledgerChipText: string;
  progressTrackBg: string;
  hairlineSoft: string;
  subtleRowBg: string;
  heroCardBg: string;
  nodeCoreBg: string;
  cardRadius: string;
  cardClipPath?: string;
  contourShadow: string;
  motifAsset?: string;
  scAsset?: string;
  guardAsset?: string;
  giftAsset?: string;
  dividerKind: "staff" | "pearls" | "lace" | "orbit" | "huiwen" | "hazard" | "clean";
  fontSerif?: boolean;
  fontMonoAccent?: boolean;
}

const DANMIST_DARK_CONTOUR =
  "1.2px 0 0 rgba(4,6,14,0.96), -1.2px 0 0 rgba(4,6,14,0.96), 0 1.2px 0 rgba(4,6,14,0.96), 0 -1.2px 0 rgba(4,6,14,0.96), 1.2px 1.2px 1px rgba(4,6,14,0.92), -1.2px 1.2px 1px rgba(4,6,14,0.92), 1.2px -1.2px 1px rgba(4,6,14,0.88), -1.2px -1.2px 1px rgba(4,6,14,0.88), 0 2px 6px rgba(0,0,0,0.72)";
const DANMIST_LIGHT_CONTOUR =
  "1.2px 0 0 rgba(255,252,246,0.96), -1.2px 0 0 rgba(255,252,246,0.96), 0 1.2px 0 rgba(255,252,246,0.96), 0 -1.2px 0 rgba(255,252,246,0.96), 1.1px 1.1px 0 rgba(255,252,246,0.92), -1.1px 1.1px 0 rgba(255,252,246,0.92), 1.1px -1.1px 0 rgba(255,252,246,0.92), -1.1px -1.1px 0 rgba(255,252,246,0.92), 0 1px 4px rgba(255,250,242,0.75)";

export function computeWcagContrast(lumA: number, lumB: number): number {
  const hi = Math.max(lumA, lumB);
  const lo = Math.min(lumA, lumB);
  return (hi + 0.05) / (lo + 0.05);
}

function rgbToHex(r: number, g: number, b: number): string {
  const to2 = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, "0");
  return `#${to2(r)}${to2(g)}${to2(b)}`;
}

/**
 * Guarantees WCAG >= 4.5:1 foreground contrast on either light parchment/porcelain (`lum ≈ 0.90`)
 * or dark velvet/obsidian (`lum ≈ 0.03`) surfaces — even if `color_mode === "custom"` supplies
 * pale pastel colors (`#e9d5ff`, `#fde68a`) on a light theme or dark ink on a dark theme!
 */
export function ensureReadableForeground(
  rawColor: string | undefined | null,
  isLightSurface: boolean,
  fallback: string,
  minContrast = 4.6,
): string {
  const trimmed = (rawColor ?? "").trim();
  if (!trimmed || !trimmed.startsWith("#")) return fallback;
  const rgb = hexToRgbTuple(trimmed);
  if (!rgb) return fallback;

  const refBgLum = isLightSurface ? 0.89 : 0.035;
  const curLum = computeRelativeLuminance(trimmed);
  if (computeWcagContrast(curLum, refBgLum) >= minContrast) {
    return trimmed;
  }

  // If color is nearly achromatic white on light or nearly black on dark, jump cleanly to curated fallback
  const maxC = Math.max(rgb[0], rgb[1], rgb[2]);
  const minC = Math.min(rgb[0], rgb[1], rgb[2]);
  if (maxC - minC < 18) {
    return fallback;
  }

  // Iteratively darken (for light surface) or lighten (for dark surface) while preserving hue
  let [r, g, b] = rgb;
  for (let step = 0; step < 12; step++) {
    if (isLightSurface) {
      r *= 0.8;
      g *= 0.8;
      b *= 0.8;
    } else {
      r = r + (255 - r) * 0.24;
      g = g + (255 - g) * 0.24;
      b = b + (255 - b) * 0.24;
    }
    const candidate = rgbToHex(r, g, b);
    if (computeWcagContrast(computeRelativeLuminance(candidate), refBgLum) >= minContrast) {
      return candidate;
    }
  }
  return fallback;
}

/**
 * Returns crisp dark or white text color for solid colored pill badges (`醒目留言 SC`, `盲盒`, etc.).
 */
export function pickBadgeInk(bgHex: string): string {
  const lum = computeRelativeLuminance(bgHex);
  return lum > 0.36 ? "#1c1012" : "#fffaf5";
}

/**
 * Ensures text color always maintains high contrast against the theme's surface polarity
 * (guards against saved dark `#1f1a16` from light themes carrying into dark couture themes, and vice versa).
 */
export function resolveSafeDanmakuTextColor(
  rawColor: string | undefined | null,
  isLightSurface: boolean,
  fallback: string,
): string {
  const trimmed = (rawColor ?? "").trim();
  if (!trimmed || !trimmed.startsWith("#")) return fallback;
  const lum = computeRelativeLuminance(trimmed);
  if (!isLightSurface && lum < 0.24) return fallback;
  if (isLightSurface && lum > 0.68) return fallback;
  return trimmed;
}

export interface SpatialItemGeometry {
  alignSelf: "flex-start" | "center" | "flex-end" | "stretch";
  justifyContent: "flex-start" | "center" | "flex-end";
  width?: string;
  minWidth?: string;
  maxWidth: string;
  isRight: boolean;
  isCenter: boolean;
}

/**
 * Resolves unified `bubble_width_mode` (`fill` | `fit` | `custom`), `bubble_width_pct` (`50..100`),
 * and `message_align` (`left` | `center` | `right`) geometry for `DM-02..DM-08` spatial engines.
 */
export function resolveSpatialItemGeometry(
  cfg: ResolvedDanmakuConfig,
  options?: { minFitPct?: number; fullWidthPct?: number },
): SpatialItemGeometry {
  const pct = Math.max(50, Math.min(100, Math.round(cfg.bubble_width_pct || 86)));
  const minFitPct = options?.minFitPct ?? 46;
  const fullWidthPct = options?.fullWidthPct ?? 100;
  const alignSelf =
    cfg.message_align === "right"
      ? "flex-end"
      : cfg.message_align === "center"
        ? "center"
        : "flex-start";
  const justifyContent =
    cfg.message_align === "right"
      ? "flex-end"
      : cfg.message_align === "center"
        ? "center"
        : "flex-start";

  if (cfg.bubble_width_mode === "fit") {
    return {
      alignSelf,
      justifyContent,
      width: "fit-content",
      minWidth: `${minFitPct}%`,
      maxWidth: `${pct}%`,
      isRight: cfg.message_align === "right",
      isCenter: cfg.message_align === "center",
    };
  }
  if (cfg.bubble_width_mode === "custom") {
    return {
      alignSelf,
      justifyContent,
      width: `${pct}%`,
      maxWidth: "100%",
      isRight: cfg.message_align === "right",
      isCenter: cfg.message_align === "center",
    };
  }
  return {
    alignSelf: fullWidthPct >= 100 ? "stretch" : alignSelf,
    justifyContent,
    width: `${fullWidthPct}%`,
    maxWidth: "100%",
    isRight: cfg.message_align === "right",
    isCenter: cfg.message_align === "center",
  };
}

export function resolveSpatialTextStyle(
  cfg: ResolvedDanmakuConfig,
  isLight: boolean,
): React.CSSProperties {
  const sw = Math.max(0, Math.min(4, cfg.stroke_width || 0));
  const shadowStrength = Math.max(0, Math.min(1.5, cfg.text_shadow_strength ?? 0.65));
  const strokeHex = (cfg.stroke_color || "").trim() || (isLight ? "#ffffff" : "#080614");
  const strokeCss = sw > 0.01 ? `${sw.toFixed(2)}px ${strokeHex}` : "0px transparent";
  const textShadow = buildTextShadowCss(
    sw,
    strokeHex,
    shadowStrength,
    isLight,
    cfg.panel_bg_opacity <= 0.01 || cfg.card_bg_opacity <= 0.01,
  );
  return {
    paintOrder: sw > 0.01 ? "stroke fill" : undefined,
    WebkitTextStroke: strokeCss,
    textShadow,
  };
}

export function resolveCardPaddingPx(
  cfg: ResolvedDanmakuConfig,
  baseY: number,
  baseX: number,
): string {
  const scale = Math.max(0.6, Math.min(1.5, cfg.card_padding ?? 1.0));
  return `${(baseY * scale).toFixed(1)}px ${(baseX * scale).toFixed(1)}px`;
}

function buildDarkDefaults(
  accent: string,
  secondary: string,
  gold: string,
  cardAlpha: number,
  surfaceBg: string,
) {
  return {
    textAccent: ensureReadableForeground(accent, false, "#f0abfc"),
    textSecondary: ensureReadableForeground(secondary, false, "#e2e8f0"),
    textGold: ensureReadableForeground(gold, false, "#fde68a"),
    monumentBg:
      cardAlpha <= 0.01
        ? "transparent"
        : `linear-gradient(128deg, ${themeRgba(accent, 0.34 * cardAlpha)} 0%, rgba(14, 10, 28, ${(0.95 * cardAlpha).toFixed(3)}) 64%, ${themeRgba(secondary, 0.2 * cardAlpha)} 100%)`,
    monumentInsetShadow:
      cardAlpha <= 0.01 ? "none" : `inset 0 0 0 2.5px rgba(10, 8, 22, ${(0.48 * cardAlpha).toFixed(3)})`,
    monumentText: "#ffffff",
    monumentSubText: "rgba(241, 245, 249, 0.86)",
    amountPillBg: "rgba(10, 6, 20, 0.88)",
    amountPillBorder: gold,
    amountPillText: gold,
    pinnedChipBg: "rgba(12, 10, 26, 0.9)",
    pinnedChipText: "#ffffff",
    replyChipBg: "rgba(0, 0, 0, 0.3)",
    ledgerChipBg: "rgba(0, 0, 0, 0.44)",
    ledgerChipText: "rgba(255, 255, 255, 0.92)",
    progressTrackBg: "rgba(255, 255, 255, 0.16)",
    hairlineSoft: `rgba(255, 255, 255, ${(0.12 * cardAlpha).toFixed(3)})`,
    subtleRowBg: `rgba(10, 12, 24, ${(cardAlpha * 0.42).toFixed(3)})`,
    heroCardBg:
      cardAlpha <= 0.01
        ? "transparent"
        : `linear-gradient(135deg, ${themeRgba(accent, 0.32 * cardAlpha)} 0%, ${surfaceBg} 74%)`,
    nodeCoreBg: "#0c1020",
  };
}

export function resolveDanmakuThemeKit(
  cfg: ResolvedDanmakuConfig,
  tokens: CantoSurfaceTokens,
): DanmakuThemeKit {
  const coutureId: CoutureSuiteThemeId | null = isCoutureSuiteTheme(cfg.theme)
    ? (cfg.theme as CoutureSuiteThemeId)
    : null;
  const cardAlpha = Math.max(0, Math.min(1, cfg.card_bg_opacity));
  const useCustomAccent = cfg.color_mode !== "theme_native";

  if (coutureId === "nocturne") {
    const accent = useCustomAccent ? tokens.accent : "#d946ef";
    const secondary = useCustomAccent ? tokens.secondary : "#e9d5ff";
    const gold = "#fde68a";
    const surfaceBg = `rgba(26, 12, 46, ${(cardAlpha * 0.92).toFixed(3)})`;
    return {
      coutureId,
      isLight: false,
      accent,
      secondary,
      gold,
      textPrimary: resolveSafeDanmakuTextColor(cfg.text_color, false, "#faf5ff"),
      textMuted: "#d8b4fe",
      surfaceBg,
      surfaceVipBg: `linear-gradient(135deg, ${themeRgba(accent, cardAlpha * 0.42)}, rgba(30, 12, 54, ${(cardAlpha * 0.94).toFixed(3)}))`,
      surfaceBorder: themeRgba(accent, 0.56 * cardAlpha),
      ...buildDarkDefaults(accent, secondary, gold, cardAlpha, surfaceBg),
      cardRadius: "10px",
      cardClipPath:
        "polygon(9px 0, calc(100% - 9px) 0, 100% 9px, 100% calc(100% - 9px), calc(100% - 9px) 100%, 9px 100%, 0 calc(100% - 9px), 0 9px)",
      contourShadow: DANMIST_DARK_CONTOUR,
      motifAsset: "./danmaku-assets/nocturne/satin-bow.png",
      scAsset: "./danmaku-assets/nocturne/wax-seal.png",
      guardAsset: "./danmaku-assets/nocturne/opera-crown.png",
      giftAsset: "./danmaku-assets/nocturne/satin-bow.png",
      dividerKind: "staff",
    };
  }

  if (coutureId === "morpho") {
    const accent = useCustomAccent ? tokens.accent : "#c084fc";
    const secondary = useCustomAccent ? tokens.secondary : "#67e8f9";
    const gold = "#fde68a";
    const surfaceBg = `rgba(22, 24, 58, ${(cardAlpha * 0.9).toFixed(3)})`;
    return {
      coutureId,
      isLight: false,
      accent,
      secondary,
      gold,
      textPrimary: resolveSafeDanmakuTextColor(cfg.text_color, false, "#f5f3ff"),
      textMuted: "#bae6fd",
      surfaceBg,
      surfaceVipBg: `linear-gradient(135deg, ${themeRgba(accent, cardAlpha * 0.42)}, ${themeRgba(secondary, cardAlpha * 0.28)})`,
      surfaceBorder: themeRgba(secondary, 0.56 * cardAlpha),
      ...buildDarkDefaults(accent, secondary, gold, cardAlpha, surfaceBg),
      cardRadius: "14px",
      contourShadow: DANMIST_DARK_CONTOUR,
      motifAsset: "./danmaku-assets/morpho/morpho-butterfly-mini.png",
      scAsset: "./danmaku-assets/morpho/morpho-butterfly-hero.png",
      guardAsset: "./danmaku-assets/morpho/morpho-butterfly-hero.png",
      giftAsset: "./danmaku-assets/morpho/moon-lantern.png",
      dividerKind: "pearls",
    };
  }

  if (coutureId === "velvet_lace") {
    const accent = useCustomAccent ? tokens.accent : "#fb7185";
    const secondary = useCustomAccent ? tokens.secondary : "#ffe4e6";
    const gold = "#fde68a";
    const surfaceBg = `rgba(68, 20, 44, ${(cardAlpha * 0.92).toFixed(3)})`;
    return {
      coutureId,
      isLight: false,
      accent,
      secondary,
      gold,
      textPrimary: resolveSafeDanmakuTextColor(cfg.text_color, false, "#fff5f7"),
      textMuted: "#fecdd3",
      surfaceBg,
      surfaceVipBg: `linear-gradient(135deg, ${themeRgba(accent, cardAlpha * 0.46)}, rgba(80, 18, 46, ${(cardAlpha * 0.94).toFixed(3)}))`,
      surfaceBorder: themeRgba(secondary, 0.62 * cardAlpha),
      ...buildDarkDefaults(accent, secondary, gold, cardAlpha, surfaceBg),
      cardRadius: "14px",
      contourShadow: DANMIST_DARK_CONTOUR,
      motifAsset: "./danmaku-assets/velvet_lace/velvet-bow-hero.png",
      scAsset: "./danmaku-assets/velvet_lace/velvet-sachet.png",
      guardAsset: "./danmaku-assets/velvet_lace/velvet-rose-brooch.png",
      giftAsset: "./danmaku-assets/velvet_lace/velvet-sachet.png",
      dividerKind: "lace",
      fontSerif: true,
    };
  }

  if (coutureId === "astral") {
    const accent = useCustomAccent ? tokens.accent : "#818cf8";
    const secondary = useCustomAccent ? tokens.secondary : "#e2e8f0";
    const gold = "#fcd34d";
    const surfaceBg = `rgba(14, 19, 36, ${(cardAlpha * 0.94).toFixed(3)})`;
    return {
      coutureId,
      isLight: false,
      accent,
      secondary,
      gold,
      textPrimary: resolveSafeDanmakuTextColor(cfg.text_color, false, "#f8fafc"),
      textMuted: "#cbd5e1",
      surfaceBg,
      surfaceVipBg: `linear-gradient(135deg, ${themeRgba(accent, cardAlpha * 0.42)}, rgba(15, 23, 42, ${(cardAlpha * 0.95).toFixed(3)}))`,
      surfaceBorder: themeRgba(secondary, 0.56 * cardAlpha),
      ...buildDarkDefaults(accent, secondary, gold, cardAlpha, surfaceBg),
      cardRadius: "6px",
      cardClipPath:
        "polygon(8px 0, calc(100% - 8px) 0, 100% 8px, 100% calc(100% - 8px), calc(100% - 8px) 100%, 8px 100%, 0 calc(100% - 8px), 0 8px)",
      contourShadow: DANMIST_DARK_CONTOUR,
      motifAsset: "./danmaku-assets/astral/astral-comet-gem.png",
      scAsset: "./danmaku-assets/astral/astral-compass-seal.png",
      guardAsset: "./danmaku-assets/astral/astral-eclipse-emblem.png",
      giftAsset: "./danmaku-assets/astral/astral-comet-gem.png",
      dividerKind: "orbit",
    };
  }

  if (coutureId === "sakura") {
    const accent = useCustomAccent ? tokens.accent : "#fda4af";
    const secondary = useCustomAccent ? tokens.secondary : "#fde68a";
    const gold = "#fde68a";
    const surfaceBg = `rgba(52, 18, 38, ${(cardAlpha * 0.92).toFixed(3)})`;
    return {
      coutureId,
      isLight: false,
      accent,
      secondary,
      gold,
      textPrimary: resolveSafeDanmakuTextColor(cfg.text_color, false, "#fff7f2"),
      textMuted: "#fed7aa",
      surfaceBg,
      surfaceVipBg: `linear-gradient(135deg, ${themeRgba(accent, cardAlpha * 0.4)}, rgba(64, 18, 38, ${(cardAlpha * 0.94).toFixed(3)}))`,
      surfaceBorder: themeRgba(secondary, 0.64 * cardAlpha),
      ...buildDarkDefaults(accent, secondary, gold, cardAlpha, surfaceBg),
      cardRadius: "4px",
      contourShadow: DANMIST_DARK_CONTOUR,
      motifAsset: "./danmaku-assets/sakura/sakura-fan-crest.png",
      scAsset: "./danmaku-assets/sakura/sakura-fan-crest.png",
      guardAsset: "./danmaku-assets/sakura/sakura-lantern-charm.png",
      giftAsset: "./danmaku-assets/sakura/sakura-lantern-charm.png",
      dividerKind: "huiwen",
      fontSerif: true,
    };
  }

  if (coutureId === "cyber") {
    const accent = useCustomAccent ? tokens.accent : "#22d3ee";
    const secondary = useCustomAccent ? tokens.secondary : "#f43f5e";
    const gold = "#facc15";
    const surfaceBg = `rgba(7, 16, 32, ${(cardAlpha * 0.95).toFixed(3)})`;
    return {
      coutureId,
      isLight: false,
      accent,
      secondary,
      gold,
      textPrimary: resolveSafeDanmakuTextColor(cfg.text_color, false, "#ecfeff"),
      textMuted: "#67e8f9",
      surfaceBg,
      surfaceVipBg: `linear-gradient(135deg, ${themeRgba(accent, cardAlpha * 0.34)}, ${themeRgba(secondary, cardAlpha * 0.32)})`,
      surfaceBorder: themeRgba(accent, 0.68 * cardAlpha),
      ...buildDarkDefaults(accent, secondary, gold, cardAlpha, surfaceBg),
      cardRadius: "3px",
      cardClipPath:
        "polygon(10px 0, 100% 0, 100% calc(100% - 10px), calc(100% - 10px) 100%, 0 100%, 0 10px)",
      contourShadow: DANMIST_DARK_CONTOUR,
      motifAsset: "./danmaku-assets/cyber/cyber-energy-cell.png",
      scAsset: "./danmaku-assets/cyber/cyber-energy-cell.png",
      guardAsset: "./danmaku-assets/cyber/cyber-core-emblem.png",
      giftAsset: "./danmaku-assets/cyber/cyber-energy-cell.png",
      dividerKind: "hazard",
      fontMonoAccent: true,
    };
  }

  if (coutureId === "playbill") {
    const accent = useCustomAccent ? tokens.accent : "#b8742a";
    const secondary = useCustomAccent ? tokens.secondary : "#8c1d3d";
    const gold = "#8f510e";
    const textAccent = ensureReadableForeground(accent, true, "#8c1d3d");
    const textSecondary = ensureReadableForeground(secondary, true, "#6b1128");
    const textGold = ensureReadableForeground(gold, true, "#7c3f08");
    return {
      coutureId,
      isLight: true,
      accent,
      secondary,
      gold,
      textAccent,
      textSecondary,
      textGold,
      textPrimary: resolveSafeDanmakuTextColor(cfg.text_color, true, "#231914"),
      textMuted: "#5e4636",
      surfaceBg: `rgba(255, 251, 242, ${(cardAlpha * 0.96).toFixed(3)})`,
      surfaceVipBg: `linear-gradient(135deg, rgba(254, 243, 210, ${(cardAlpha * 0.98).toFixed(3)}), rgba(250, 236, 208, ${(cardAlpha * 0.97).toFixed(3)}))`,
      surfaceBorder: themeRgba(accent, 0.66 * cardAlpha),
      monumentBg:
        cardAlpha <= 0.01
          ? "transparent"
          : `linear-gradient(132deg, rgba(255, 252, 244, ${(0.98 * cardAlpha).toFixed(3)}) 0%, rgba(250, 238, 212, ${(0.98 * cardAlpha).toFixed(3)}) 58%, rgba(247, 229, 206, ${(0.97 * cardAlpha).toFixed(3)}) 100%)`,
      monumentInsetShadow:
        cardAlpha <= 0.01 ? "none" : `inset 0 0 0 2px rgba(184, 116, 42, ${(0.22 * cardAlpha).toFixed(3)})`,
      monumentText: "#231914",
      monumentSubText: "#5e4230",
      amountPillBg: "linear-gradient(135deg, #9f1239, #6b1128)",
      amountPillBorder: "#ebd08c",
      amountPillText: "#fef3c7",
      pinnedChipBg: "linear-gradient(90deg, rgba(255, 251, 242, 0.97), rgba(248, 236, 210, 0.97))",
      pinnedChipText: "#3b1b12",
      replyChipBg: "rgba(184, 116, 42, 0.14)",
      ledgerChipBg: "rgba(255, 252, 244, 0.95)",
      ledgerChipText: "#3d2415",
      progressTrackBg: "rgba(74, 42, 18, 0.16)",
      hairlineSoft: `rgba(124, 72, 28, ${(0.2 * cardAlpha).toFixed(3)})`,
      subtleRowBg: `rgba(255, 251, 242, ${(cardAlpha * 0.78).toFixed(3)})`,
      heroCardBg:
        cardAlpha <= 0.01
          ? "transparent"
          : `linear-gradient(135deg, rgba(255, 252, 244, ${(0.99 * cardAlpha).toFixed(3)}) 0%, rgba(248, 235, 206, ${(0.98 * cardAlpha).toFixed(3)}) 100%)`,
      nodeCoreBg: "#fffaf0",
      cardRadius: "8px",
      contourShadow: DANMIST_LIGHT_CONTOUR,
      motifAsset: "./danmaku-assets/playbill/playbill-gold-corner.png",
      scAsset: "./danmaku-assets/playbill/playbill-quill-crest.png",
      guardAsset: "./danmaku-assets/playbill/playbill-quill-crest.png",
      giftAsset: "./danmaku-assets/playbill/playbill-tassel-bookmark.png",
      dividerKind: "clean",
      fontSerif: true,
    };
  }

  if (coutureId === "pastel") {
    const accent = useCustomAccent ? tokens.accent : "#ec6fa4";
    const secondary = useCustomAccent ? tokens.secondary : "#38bdf8";
    const gold = "#b45309";
    const textAccent = ensureReadableForeground(accent, true, "#9d174d");
    const textSecondary = ensureReadableForeground(secondary, true, "#0369a1");
    const textGold = ensureReadableForeground(gold, true, "#9a3412");
    return {
      coutureId,
      isLight: true,
      accent,
      secondary,
      gold,
      textAccent,
      textSecondary,
      textGold,
      textPrimary: resolveSafeDanmakuTextColor(cfg.text_color, true, "#2e1936"),
      textMuted: "#63426e",
      surfaceBg: `rgba(255, 252, 254, ${(cardAlpha * 0.96).toFixed(3)})`,
      surfaceVipBg: `linear-gradient(135deg, rgba(253, 234, 246, ${(cardAlpha * 0.98).toFixed(3)}), rgba(232, 246, 255, ${(cardAlpha * 0.96).toFixed(3)}))`,
      surfaceBorder: themeRgba(accent, 0.62 * cardAlpha),
      monumentBg:
        cardAlpha <= 0.01
          ? "transparent"
          : `linear-gradient(130deg, rgba(255, 243, 250, ${(0.98 * cardAlpha).toFixed(3)}) 0%, rgba(255, 252, 254, ${(0.98 * cardAlpha).toFixed(3)}) 52%, rgba(236, 247, 255, ${(0.98 * cardAlpha).toFixed(3)}) 100%)`,
      monumentInsetShadow:
        cardAlpha <= 0.01 ? "none" : `inset 0 0 0 2px rgba(255, 255, 255, ${(0.88 * cardAlpha).toFixed(3)})`,
      monumentText: "#361a34",
      monumentSubText: "#6d4268",
      amountPillBg: "linear-gradient(90deg, #db2777, #ec4899)",
      amountPillBorder: "#ffffff",
      amountPillText: "#ffffff",
      pinnedChipBg: "linear-gradient(90deg, rgba(255, 242, 249, 0.97), rgba(238, 248, 255, 0.97))",
      pinnedChipText: "#5b1f4c",
      replyChipBg: "rgba(236, 111, 164, 0.14)",
      ledgerChipBg: "rgba(255, 255, 255, 0.96)",
      ledgerChipText: "#5b1f4c",
      progressTrackBg: "rgba(157, 23, 77, 0.14)",
      hairlineSoft: `rgba(219, 39, 119, ${(0.18 * cardAlpha).toFixed(3)})`,
      subtleRowBg: `rgba(255, 252, 254, ${(cardAlpha * 0.8).toFixed(3)})`,
      heroCardBg:
        cardAlpha <= 0.01
          ? "transparent"
          : `linear-gradient(135deg, rgba(255, 243, 250, ${(0.99 * cardAlpha).toFixed(3)}) 0%, rgba(238, 248, 255, ${(0.99 * cardAlpha).toFixed(3)}) 100%)`,
      nodeCoreBg: "#fff9fc",
      cardRadius: "18px",
      contourShadow: DANMIST_LIGHT_CONTOUR,
      motifAsset: "./danmaku-assets/pastel/pastel-ribbon-bow.png",
      scAsset: "./danmaku-assets/pastel/pastel-teapot-seal.png",
      guardAsset: "./danmaku-assets/pastel/pastel-sugar-bell.png",
      giftAsset: "./danmaku-assets/pastel/pastel-teapot-seal.png",
      dividerKind: "pearls",
    };
  }

  if (coutureId === "simple") {
    const safeHex = (v: string | undefined | null, fb: string) => {
      const t = (v ?? "").trim();
      return t && hexToRgbTuple(t) ? t : fb;
    };
    const bgHex = safeHex(cfg.bg_color, "#111520");
    const isLight = computeRelativeLuminance(bgHex) > 0.44;
    const accent = safeHex(cfg.accent_color, isLight ? "#2563eb" : "#38bdf8");
    const secondary = safeHex(cfg.accent_secondary_color, isLight ? "#7c3aed" : "#a78bfa");
    const cardBgHex = safeHex(cfg.card_bg_color, isLight ? "#f4f6fa" : "#1b2234");
    const cardBorderHex = safeHex(cfg.card_border_color, isLight ? "#dde3ee" : "#334155");
    const giftBgHex = safeHex(cfg.gift_card_bg_color, isLight ? "#eef4ff" : "#1e293b");
    const cardLum = computeRelativeLuminance(cardBgHex);
    const cardIsLight = cardLum > 0.44;
    const gold = cardIsLight ? "#b45309" : "#fde68a";
    const pickContrastSafe = (raw: string | undefined | null, fallback: string, minC: number) => {
      const c = safeHex(raw, "");
      if (!c) return fallback;
      return computeWcagContrast(computeRelativeLuminance(c), cardLum) >= minC ? c : fallback;
    };
    const textPrimary = pickContrastSafe(
      cfg.text_color,
      cardIsLight ? "#1e293b" : "#f8fafc",
      3.5,
    );
    const textMuted = pickContrastSafe(
      cfg.meta_color,
      cardIsLight ? "#475569" : "#94a3b8",
      3.0,
    );
    const surfaceBg = cardAlpha <= 0.01 ? "transparent" : themeRgba(cardBgHex, cardAlpha);
    const surfaceBorder = cardAlpha <= 0.01 ? "transparent" : themeRgba(cardBorderHex, cardAlpha);
    const cardRadius = `${Math.max(4, Math.min(26, (cfg.corner_radius || 14) - 2))}px`;

    if (cardIsLight) {
      return {
        coutureId,
        isLight: true,
        accent,
        secondary,
        gold,
        textAccent: ensureReadableForeground(accent, true, "#1d4ed8"),
        textSecondary: ensureReadableForeground(secondary, true, "#6d28d9"),
        textGold: ensureReadableForeground(gold, true, "#9a3412"),
        textPrimary,
        textMuted,
        surfaceBg,
        surfaceVipBg: cardAlpha <= 0.01 ? "transparent" : themeRgba(giftBgHex, cardAlpha),
        surfaceBorder,
        monumentBg: cardAlpha <= 0.01 ? "transparent" : themeRgba(giftBgHex, cardAlpha),
        monumentInsetShadow: "none",
        monumentText: textPrimary,
        monumentSubText: textMuted,
        amountPillBg: accent,
        amountPillBorder: cardBorderHex,
        amountPillText: pickBadgeInk(accent),
        pinnedChipBg: themeRgba(giftBgHex, 0.96),
        pinnedChipText: textPrimary,
        replyChipBg: "rgba(15, 23, 42, 0.07)",
        ledgerChipBg: "rgba(255, 255, 255, 0.92)",
        ledgerChipText: "#1e293b",
        progressTrackBg: "rgba(15, 23, 42, 0.14)",
        hairlineSoft: themeRgba(cardBorderHex, 0.65 * cardAlpha),
        subtleRowBg: cardAlpha <= 0.01 ? "transparent" : themeRgba(cardBgHex, cardAlpha * 0.78),
        heroCardBg: cardAlpha <= 0.01 ? "transparent" : themeRgba(giftBgHex, cardAlpha),
        nodeCoreBg: bgHex,
        cardRadius,
        contourShadow: DANMIST_LIGHT_CONTOUR,
        dividerKind: "clean",
      };
    }

    const darkDefaults = buildDarkDefaults(accent, secondary, gold, cardAlpha, surfaceBg);
    return {
      coutureId,
      isLight: false,
      accent,
      secondary,
      gold,
      textPrimary,
      textMuted,
      surfaceBg,
      surfaceVipBg: cardAlpha <= 0.01 ? "transparent" : themeRgba(giftBgHex, cardAlpha),
      surfaceBorder,
      ...darkDefaults,
      monumentBg: cardAlpha <= 0.01 ? "transparent" : themeRgba(giftBgHex, cardAlpha),
      monumentInsetShadow: "none",
      monumentText: textPrimary,
      monumentSubText: textMuted,
      heroCardBg: cardAlpha <= 0.01 ? "transparent" : themeRgba(giftBgHex, cardAlpha),
      hairlineSoft: themeRgba(cardBorderHex, 0.55 * cardAlpha),
      nodeCoreBg: bgHex,
      cardRadius,
      contourShadow: DANMIST_DARK_CONTOUR,
      dividerKind: "clean",
    };
  }

  // External declarative theme packs (`ext:<id>`) or custom themes
  const extPack = getActiveExternalThemePack(cfg.theme);
  const isLight = extPack ? extPack.polarity === "light" : tokens.isLight;
  const pt = extPack?.tokens;
  const pc = extPack?.components;
  const accent = cfg.color_mode === "theme_native" && pt ? pt.accent : tokens.accent;
  const secondary = cfg.color_mode === "theme_native" && pt ? pt.secondary : tokens.secondary;
  const gold = isLight ? "#9a3412" : "#f5b95f";
  const motifAsset = resolveThemePackAssetUrl(
    pc?.card_ornament || extPack?.ornaments.badge_icon,
  );
  const scAsset = resolveThemePackAssetUrl(pc?.super_chat_seal || pc?.gift_seal);
  const guardAsset = resolveThemePackAssetUrl(pc?.guard_seal || pc?.governor_crest);
  const giftAsset = resolveThemePackAssetUrl(pc?.gift_seal || pc?.blind_box_seal);

  const cardPct = Math.round(cardAlpha * 100);
  const surfaceBg =
    cardAlpha <= 0.01
      ? "transparent"
      : pt?.card_bg
        ? `color-mix(in srgb, ${pt.card_bg} ${cardPct}%, transparent)`
        : isLight
          ? `rgba(255, 251, 244, ${(cardAlpha * 0.95).toFixed(3)})`
          : themeRgba(tokens.bgBaseHex, cardAlpha * 0.9, "14, 18, 32");
  const surfaceBorder =
    cardAlpha <= 0.01
      ? "transparent"
      : pt?.border_color
        ? `color-mix(in srgb, ${pt.border_color} ${cardPct}%, transparent)`
        : themeRgba(accent, (isLight ? 0.48 : 0.52) * cardAlpha);

  if (isLight) {
    return {
      coutureId: null,
      isLight: true,
      accent,
      secondary,
      gold,
      textAccent: ensureReadableForeground(accent, true, "#8c1d3d"),
      textSecondary: ensureReadableForeground(secondary, true, "#3b2434"),
      textGold: ensureReadableForeground(gold, true, "#8f4a0c"),
      textPrimary: resolveSafeDanmakuTextColor(
        pt?.text_color || tokens.textPrimary,
        true,
        "#1f1a16",
      ),
      textMuted: ensureReadableForeground(pt?.muted_color, true, "#5e4c3e", 3.5),
      surfaceBg,
      surfaceVipBg:
        cardAlpha <= 0.01
          ? "transparent"
          : `linear-gradient(135deg, ${themeRgba(accent, 0.18 * cardAlpha)}, rgba(255, 251, 244, ${(0.97 * cardAlpha).toFixed(3)}))`,
      surfaceBorder,
      monumentBg:
        cardAlpha <= 0.01
          ? "transparent"
          : pt?.monument_bg
            ? `color-mix(in srgb, ${pt.monument_bg} ${cardPct}%, transparent)`
            : `linear-gradient(130deg, rgba(255, 252, 246, ${(0.98 * cardAlpha).toFixed(3)}), rgba(248, 239, 224, ${(0.98 * cardAlpha).toFixed(3)}))`,
      monumentInsetShadow:
        cardAlpha <= 0.01 ? "none" : `inset 0 0 0 2px rgba(42, 33, 25, ${(0.1 * cardAlpha).toFixed(3)})`,
      monumentText: ensureReadableForeground(pt?.monument_text, true, "#231914"),
      monumentSubText: ensureReadableForeground(pt?.muted_color, true, "#5e4c3e", 3.5),
      amountPillBg: pt?.amount_bg || ensureReadableForeground(accent, true, "#8c1d3d"),
      amountPillBorder: "#ffffff",
      amountPillText: pt?.amount_text || "#ffffff",
      pinnedChipBg: pt?.header_bg || "rgba(255, 251, 244, 0.96)",
      pinnedChipText: ensureReadableForeground(pt?.header_text, true, "#231914"),
      replyChipBg: "rgba(42, 33, 25, 0.08)",
      ledgerChipBg: "rgba(255, 255, 255, 0.95)",
      ledgerChipText: "#231914",
      progressTrackBg: "rgba(42, 33, 25, 0.15)",
      hairlineSoft: `rgba(42, 33, 25, ${(0.16 * cardAlpha).toFixed(3)})`,
      subtleRowBg: `rgba(255, 251, 244, ${(cardAlpha * 0.78).toFixed(3)})`,
      heroCardBg:
        cardAlpha <= 0.01
          ? "transparent"
          : pt?.monument_bg
            ? `color-mix(in srgb, ${pt.monument_bg} ${cardPct}%, transparent)`
            : `linear-gradient(135deg, rgba(255, 252, 246, ${(0.98 * cardAlpha).toFixed(3)}), rgba(248, 240, 226, ${(0.98 * cardAlpha).toFixed(3)}))`,
      nodeCoreBg: "#fffaf2",
      cardRadius: `${Math.max(6, Math.min(22, cfg.corner_radius))}px`,
      contourShadow: DANMIST_LIGHT_CONTOUR,
      motifAsset,
      scAsset,
      guardAsset,
      giftAsset,
      dividerKind: "clean",
    };
  }

  const darkDefaults = buildDarkDefaults(accent, secondary, gold, cardAlpha, surfaceBg);
  return {
    coutureId: null,
    isLight: false,
    accent,
    secondary,
    gold,
    textPrimary: resolveSafeDanmakuTextColor(
      pt?.text_color || tokens.textPrimary,
      false,
      "#f8fafc",
    ),
    textMuted: pt?.muted_color || tokens.textMuted,
    surfaceBg,
    surfaceVipBg:
      cardAlpha <= 0.01
        ? "transparent"
        : `linear-gradient(135deg, ${themeRgba(accent, 0.34 * cardAlpha)}, rgba(16, 20, 44, ${(0.94 * cardAlpha).toFixed(3)}))`,
    surfaceBorder,
    ...darkDefaults,
    monumentBg:
      cardAlpha <= 0.01
        ? "transparent"
        : pt?.monument_bg
          ? `color-mix(in srgb, ${pt.monument_bg} ${cardPct}%, transparent)`
          : darkDefaults.monumentBg,
    monumentText: pt?.monument_text || darkDefaults.monumentText,
    amountPillBg: pt?.amount_bg || darkDefaults.amountPillBg,
    amountPillText: pt?.amount_text || darkDefaults.amountPillText,
    pinnedChipBg: pt?.header_bg || darkDefaults.pinnedChipBg,
    pinnedChipText: pt?.header_text || darkDefaults.pinnedChipText,
    cardRadius: `${Math.max(6, Math.min(22, cfg.corner_radius))}px`,
    contourShadow: DANMIST_DARK_CONTOUR,
    motifAsset,
    scAsset,
    guardAsset,
    giftAsset,
    dividerKind: "clean",
  };
}

export function getTierColors(
  tier: VisualEmphasisHint,
  kit: DanmakuThemeKit,
): { border: string; badgeBg: string; badgeText: string; nameBg: string; nameText: string; glow: string } {
  if (tier === "governor") {
    return {
      border: "#d97706",
      badgeBg: "linear-gradient(135deg, #f59e0b, #fbbf24)",
      badgeText: "#1c1205",
      nameBg: "linear-gradient(90deg, #fef08a, #f59e0b)",
      nameText: "#1f1204",
      glow: kit.isLight ? "0 3px 12px rgba(217, 119, 6, 0.22)" : "0 0 14px rgba(251, 191, 36, 0.36)",
    };
  }
  if (tier === "admiral") {
    return {
      border: kit.isLight ? "#c026d3" : "#e879f9",
      badgeBg: "linear-gradient(135deg, #c026d3, #9333ea)",
      badgeText: "#fdf4ff",
      nameBg: "linear-gradient(90deg, #f0abfc, #c084fc)",
      nameText: "#230536",
      glow: kit.isLight ? "0 3px 10px rgba(192, 38, 211, 0.18)" : "0 0 12px rgba(217, 70, 239, 0.32)",
    };
  }
  if (tier === "captain") {
    return {
      border: kit.isLight ? "#0284c7" : "#38bdf8",
      badgeBg: "linear-gradient(135deg, #0284c7, #38bdf8)",
      badgeText: "#f0f9ff",
      nameBg: "linear-gradient(90deg, #7dd3fc, #38bdf8)",
      nameText: "#062138",
      glow: kit.isLight ? "0 3px 10px rgba(2, 132, 199, 0.18)" : "0 0 10px rgba(56, 189, 248, 0.28)",
    };
  }
  if (tier === "fan") {
    return {
      border: kit.accent,
      badgeBg: themeRgba(kit.accent, kit.isLight ? 0.18 : 0.28),
      badgeText: kit.isLight ? "#2b1912" : "#fff7fb",
      nameBg: themeRgba(kit.accent, kit.isLight ? 0.18 : 0.3),
      nameText: kit.isLight ? "#2b1912" : "#ffffff",
      glow: "none",
    };
  }
  return {
    border: kit.surfaceBorder,
    badgeBg: kit.isLight ? "rgba(42, 33, 25, 0.08)" : "rgba(255, 255, 255, 0.1)",
    badgeText: kit.textMuted,
    nameBg: "transparent",
    nameText: kit.textPrimary,
    glow: "none",
  };
}

export function fmtShortTime(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function formatInteractionPillText(ev: DanmakuEvent): string {
  switch (ev.kind) {
    case "entry_effect":
      return ev.copyWriting.replace(/<%|%>/g, "");
    case "enter":
      return `${ev.user.name} 进入了直播间`;
    case "follow":
      return `${ev.user.name} 关注了主播`;
    case "share":
      return `${ev.user.name} 分享了直播间`;
    case "like":
      return `♥ ${ev.user.name} ${ev.likeText || "为主播点赞了"}`;
    case "system_notice":
      return ev.message;
    default:
      return "";
  }
}

export function isElevatedTurn(
  ev: DanmakuEvent,
  currentRoomMedalOnly: boolean,
  tierStylingEnabled: boolean,
): boolean {
  if (ev.kind !== "chat") return true;
  if (ev.replyTo) return true;
  if (ev.user.platformRoles.length > 0) return true;
  const tier = deriveVisualEmphasisHint(ev.user, currentRoomMedalOnly, tierStylingEnabled);
  return tier === "captain" || tier === "admiral" || tier === "governor";
}

/**
 * Exact-Width Vertical Calligraphy Column Measurer (`DM-05 竖排诗笺卷`).
 *
 * Eliminates Blink's orthogonal `writing-mode: vertical-rl` flex intrinsic-width collapse bug
 * permanently: measures the exact rendered multi-column union width synchronously inside
 * `useLayoutEffect` before browser paint, expands the slip cleanly up to `maxWidthPx`, and
 * engages smooth right-to-left `<OverflowAutoScroller axis="x-rtl">` if an extreme 120+ char
 * essay exceeds `maxWidthPx` — so ZERO text ever spills across cards and ZERO messages are dropped!
 */
export const VerticalCalligraphyColumns: React.FC<{
  maxWidthPx: number;
  minWidthPx?: number;
  disabled?: boolean;
  style?: React.CSSProperties;
  children: React.ReactNode;
}> = ({ maxWidthPx, minWidthPx = 24, disabled = false, style, children }) => {
  const measureRef = useRef<HTMLDivElement | null>(null);
  const [boxW, setBoxW] = useState<number>(minWidthPx);

  useLayoutEffect(() => {
    const el = measureRef.current;
    if (!el) return;

    const update = () => {
      // Measure real horizontal span across all vertical columns (immune to orthogonal flex collapse!)
      let contentW = el.scrollWidth;
      const firstChild = el.firstElementChild as HTMLElement | null;
      if (firstChild) {
        const childRect = firstChild.getBoundingClientRect();
        if (childRect.width > contentW) contentW = childRect.width;
      }
      const nextW = Math.max(minWidthPx, Math.min(maxWidthPx, Math.ceil(contentW) + 4));
      setBoxW((prev) => (Math.abs(prev - nextW) <= 1 ? prev : nextW));
    };

    update();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [maxWidthPx, minWidthPx, children]);

  return (
    <OverflowAutoScroller
      axis="x-rtl"
      disabled={disabled}
      className="h-full shrink-0"
      style={{ width: `${boxW}px` }}
    >
      <div
        ref={measureRef}
        style={{
          writingMode: "vertical-rl",
          textOrientation: "mixed",
          height: "100%",
          width: "max-content",
          boxSizing: "border-box",
          paddingRight: "2px",
          paddingLeft: "2px",
          ...style,
        }}
      >
        {children}
      </div>
    </OverflowAutoScroller>
  );
};

/**
 * Ornate Couture horizontal divider beam used by `DM-02 荣光双区台`
 * to separate the Upper Honor Shrine from the Lower Live Feed.
 */
export const CoutureDividerBeam: React.FC<{ kit: DanmakuThemeKit; label?: string }> = ({
  kit,
  label,
}) => {
  return (
    <div className="relative my-2 flex shrink-0 items-center gap-2 px-1 select-none">
      <div
        className="h-[1.5px] flex-1"
        style={{
          background: `linear-gradient(90deg, transparent 0%, ${kit.accent} 50%, ${kit.secondary} 100%)`,
          opacity: 0.78,
        }}
      />
      <div
        className="flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[9.5px] font-extrabold tracking-[0.14em] uppercase"
        style={{
          background: kit.isLight ? "rgba(255, 250, 242, 0.96)" : "rgba(10, 12, 26, 0.86)",
          border: `1px solid ${kit.surfaceBorder}`,
          color: kit.textSecondary,
          fontFamily: kit.fontMonoAccent ? "ui-monospace, monospace" : undefined,
        }}
      >
        <span style={{ color: kit.textAccent }}>
          {kit.dividerKind === "staff"
            ? "♪"
            : kit.dividerKind === "lace"
              ? "♡"
              : kit.dividerKind === "huiwen"
                ? "❀"
                : kit.dividerKind === "hazard"
                  ? "▸"
                  : "✦"}
        </span>
        <span>{label || "LIVE STREAM"}</span>
        <span style={{ color: kit.textAccent }}>
          {kit.dividerKind === "staff"
            ? "♫"
            : kit.dividerKind === "lace"
              ? "♡"
              : kit.dividerKind === "huiwen"
                ? "❀"
                : kit.dividerKind === "hazard"
                  ? "◂"
                  : "✦"}
        </span>
      </div>
      <div
        className="h-[1.5px] flex-1"
        style={{
          background: `linear-gradient(90deg, ${kit.secondary} 0%, ${kit.accent} 50%, transparent 100%)`,
          opacity: 0.78,
        }}
      />
    </div>
  );
};

/**
 * Compact orthogonal role + guard + medal + nameplate ribbon (supports horizontal & vertical-rl).
 */
export const CoutureIdentityRibbon: React.FC<{
  user: UserIdentityFacts;
  cfg: ResolvedDanmakuConfig;
  kit: DanmakuThemeKit;
  namePx: number;
  metaPx: number;
  vertical?: boolean;
  compact?: boolean;
  alignRight?: boolean;
  noContour?: boolean;
  showPlatformBadge?: boolean;
  leadingSlot?: React.ReactNode;
  trailingSlot?: React.ReactNode;
  containerClassName?: string;
  containerStyle?: React.CSSProperties;
}> = ({
  user,
  cfg,
  kit,
  namePx,
  metaPx,
  vertical = false,
  compact = false,
  alignRight = false,
  noContour = false,
  showPlatformBadge: showPlatformBadgeProp,
  leadingSlot,
  trailingSlot,
  containerClassName,
  containerStyle,
}) => {
  const ctxPlatformBadge = useContext(DanmakuPlatformBadgeContext);
  const showPlatformBadge = showPlatformBadgeProp ?? ctxPlatformBadge;
  const tier = deriveVisualEmphasisHint(
    user,
    cfg.fan_medal_current_room_only,
    cfg.tier_styling_enabled,
  );
  const tc = getTierColors(tier, kit);
  const privilege = getIdentityPrivilegeDisplay(user);
  const isDouyin = user.platform === "douyin";
  const showDouyinHonor = isDouyin && (user.wealthLevel ?? 0) > 0;
  const showMedal =
    cfg.show_medal &&
    user.fanMedal &&
    user.fanMedal.name.trim().length > 0 &&
    (!cfg.fan_medal_current_room_only || user.fanMedal.isCurrentRoom);

  const isElevated = tier === "captain" || tier === "admiral" || tier === "governor";
  const resolvedNameColor = isElevated
    ? tc.nameText
    : cfg.respect_user_name_color && user.nameColor
      ? ensureReadableForeground(user.nameColor, kit.isLight, tc.nameText)
      : ensureReadableForeground(cfg.name_color, kit.isLight, tc.nameText);

  if (vertical) {
    return (
      <div
        className="flex shrink-0 items-center gap-1"
        style={{
          writingMode: "vertical-rl",
          textOrientation: "mixed",
        }}
      >
        {showPlatformBadge && (
          <span
            style={{
              background: isDouyin
                ? "linear-gradient(180deg, #06b6d4, #ec4899)"
                : "linear-gradient(180deg, #fb7185, #f472b6)",
              color: "#ffffff",
              fontSize: `${Math.max(9.5, metaPx - 1)}px`,
              fontWeight: 900,
              padding: "3px 2px",
              borderRadius: "3px",
              lineHeight: 1.05,
            }}
          >
            {getPlatformChipLabel(user.platform)}
          </span>
        )}
        {privilege && (
          <span
            style={{
              background: tc.badgeBg,
              color: tc.badgeText,
              fontSize: `${Math.max(10, metaPx - 0.5)}px`,
              fontWeight: 900,
              padding: "3px 2px",
              borderRadius: "3px",
              lineHeight: 1.05,
            }}
          >
            {privilege.label}
          </span>
        )}
        <span
          style={{
            fontSize: `${namePx}px`,
            fontWeight: isElevated ? 800 : 700,
            color: resolvedNameColor,
            background: isElevated ? tc.nameBg : tier === "fan" ? tc.nameBg : undefined,
            padding: isElevated || tier === "fan" ? "4px 2.5px" : "2px 0",
            borderRadius: "3px",
          }}
        >
          {user.name}
        </span>
        {showMedal && user.fanMedal && (
          <span
            style={{
              fontSize: `${Math.max(11, metaPx)}px`,
              fontWeight: 700,
              color: kit.textGold,
              border: `1px solid ${themeRgba(kit.gold, 0.55)}`,
              background: kit.isLight ? "rgba(255, 250, 240, 0.94)" : "rgba(18, 10, 24, 0.78)",
              padding: "2px 1.5px",
              borderRadius: "2px",
              lineHeight: 1.05,
            }}
          >
            {user.fanMedal.name}
            <span style={{ textCombineUpright: "all", fontFamily: "ui-monospace, monospace" }}>
              {user.fanMedal.level}
            </span>
          </span>
        )}
        {showDouyinHonor && (
          <span
            style={{
              fontSize: `${Math.max(9.5, metaPx - 1)}px`,
              fontWeight: 700,
              color: kit.isLight ? "#92400e" : "#fde68a",
              border: `1px solid ${themeRgba(kit.gold, 0.45)}`,
              background: kit.isLight ? "rgba(254, 243, 199, 0.85)" : "rgba(245, 158, 11, 0.16)",
              padding: "2px 1.5px",
              borderRadius: "2px",
              lineHeight: 1.05,
            }}
          >
            荣誉
            <span style={{ textCombineUpright: "all", fontFamily: "ui-monospace, monospace" }}>
              {user.wealthLevel}
            </span>
          </span>
        )}
      </div>
    );
  }

  return (
    <div
      className={`flex min-w-0 flex-wrap items-center gap-x-1 gap-y-0.5 leading-none ${
        alignRight ? "justify-end" : "justify-start"
      } ${containerClassName ?? ""}`.trim()}
      style={containerStyle}
    >
      {leadingSlot}
      {showPlatformBadge && (
        <span
          className="rounded px-1.5 py-0.5 font-extrabold"
          style={{
            fontSize: `${Math.max(10.5, metaPx)}px`,
            background: isDouyin
              ? kit.isLight
                ? "#e0f2fe"
                : "rgba(6, 182, 212, 0.24)"
              : kit.isLight
                ? "#ffe4e6"
                : "rgba(251, 113, 133, 0.24)",
            border: isDouyin
              ? "1px solid rgba(34, 211, 238, 0.65)"
              : "1px solid rgba(251, 113, 133, 0.65)",
            color: isDouyin
              ? kit.isLight
                ? "#0e7490"
                : "#a5f3fc"
              : kit.isLight
                ? "#be123c"
                : "#fecdd3",
          }}
        >
          {getPlatformChipLabel(user.platform)}
        </span>
      )}
      {user.platformRoles.includes("owner") && (
        <span
          className="rounded px-1.5 py-0.5 font-extrabold"
          style={{
            fontSize: `${Math.max(11, metaPx)}px`,
            background: "linear-gradient(135deg, #fb7185, #f59e0b)",
            color: "#1f090f",
          }}
        >
          主播
        </span>
      )}
      {user.platformRoles.includes("moderator") && (
        <span
          className="rounded px-1.5 py-0.5 font-extrabold"
          style={{
            fontSize: `${Math.max(11, metaPx)}px`,
            background: kit.isLight ? "rgba(2, 132, 199, 0.14)" : "rgba(56, 189, 248, 0.24)",
            border: "1px solid rgba(56, 189, 248, 0.55)",
            color: kit.isLight ? "#0c4a6e" : "#bae6fd",
          }}
        >
          房管
        </span>
      )}
      {privilege && (
        <span
          className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 font-extrabold"
          style={{
            fontSize: `${Math.max(11, metaPx)}px`,
            background: tc.badgeBg,
            color: tc.badgeText,
          }}
        >
          {privilege.kind === "guard" && user.guardLevel === 1 ? (
            <Crown className="h-3 w-3" />
          ) : privilege.kind === "douyin_vip" ? (
            <span>{privilege.icon}</span>
          ) : null}
          {privilege.label}
        </span>
      )}
      <span
        className="break-words"
        style={{
          fontSize: `${namePx}px`,
          fontWeight: isElevated ? 800 : 700,
          color: resolvedNameColor,
          background: isElevated ? tc.nameBg : tier === "fan" && !compact ? tc.nameBg : undefined,
          padding: isElevated ? "2px 8px" : tier === "fan" && !compact ? "1.5px 6px" : undefined,
          borderRadius: isElevated || (tier === "fan" && !compact) ? "999px" : undefined,
          textShadow: isElevated || noContour ? "none" : kit.contourShadow,
          lineHeight: 1.25,
        }}
      >
        {user.name}
      </span>
      {showMedal && user.fanMedal && (
        <span
          className="inline-flex shrink-0 items-center overflow-hidden rounded font-bold"
          style={{
            fontSize: `${Math.max(11, metaPx)}px`,
            border: `1px solid ${themeRgba(kit.accent, 0.55)}`,
            background: kit.isLight ? "rgba(255, 251, 244, 0.94)" : "rgba(10, 12, 24, 0.78)",
            color: kit.isLight ? "#2a1d15" : "#f8fafc",
          }}
        >
          <span className="px-1.5 py-0.5">{user.fanMedal.name}</span>
          <span
            className="px-1.5 py-0.5 font-mono"
            style={{
              background: kit.isLight ? kit.textAccent : themeRgba(kit.accent, 0.55),
              color: "#ffffff",
            }}
          >
            {user.fanMedal.level}
          </span>
        </span>
      )}
      {showDouyinHonor && (
        <span
          className="inline-flex shrink-0 items-center rounded px-1.5 py-0.5 font-mono font-bold"
          style={{
            fontSize: `${Math.max(10, metaPx - 0.5)}px`,
            border: `1px solid ${themeRgba(kit.gold, 0.5)}`,
            background: kit.isLight ? "rgba(254, 243, 199, 0.88)" : "rgba(245, 158, 11, 0.16)",
            color: kit.isLight ? "#92400e" : "#fde68a",
          }}
        >
          荣誉 Lv.{user.wealthLevel}
        </span>
      )}
      {trailingSlot}
    </div>
  );
};

export type MonumentMode =
  | "pedestal"
  | "banner"
  | "vertical_edict"
  | "ribbon_dock"
  | "floating_crest";

type SpecialEvent =
  | SuperChatEvent
  | GuardEvent
  | BlindBoxEvent
  | GiftItemEvent
  | RedPocketEvent;

export function isSpecialEvent(ev: DanmakuEvent): ev is SpecialEvent {
  return (
    ev.kind === "super_chat" ||
    ev.kind === "guard" ||
    ev.kind === "blind_box" ||
    ev.kind === "gift" ||
    ev.kind === "red_pocket"
  );
}

/**
 * Multi-Morphology Couture Special Event Centerpiece:
 * Adapts SuperChat / Guard / BlindBox / Gift / RedPocket into 5 distinct architectural
 * presentations (`pedestal`, `banner`, `vertical_edict`, `ribbon_dock`, `floating_crest`)
 * with full light/dark Couture polarity support, exact-width vertical calligraphy, integer-line
 * vertical scrolling, and Rust MonetarySummary single truth.
 */
export const CoutureMonumentCard: React.FC<{
  event?: SpecialEvent | null;
  pinnedSc?: PinnedSuperChatItem | null;
  mode: MonumentMode;
  kit: DanmakuThemeKit;
  cfg: ResolvedDanmakuConfig;
  enterCls?: string;
  maxVerticalBodyPx?: number;
  alignRight?: boolean;
}> = ({
  event,
  pinnedSc,
  mode,
  kit,
  cfg,
  enterCls = "",
  maxVerticalBodyPx = 220,
  alignRight = false,
}) => {
  const kind = pinnedSc ? "super_chat" : event?.kind ?? "super_chat";
  const user = pinnedSc ? pinnedSc.user : event?.user;
  const money = pinnedSc ? pinnedSc.money : event?.money;

  const badgeTitle =
    kind === "super_chat"
      ? "醒目留言 SC"
      : kind === "guard"
        ? `大航海 · ${(event as GuardEvent)?.guardName || "舰长"}`
        : kind === "blind_box"
          ? `璀璨盲盒 · ${(event as BlindBoxEvent)?.boxName || "盲盒"}`
          : kind === "red_pocket"
            ? `直播红包 · ${(event as RedPocketEvent)?.pocketName || "红包"}`
            : "礼物致谢";

  const headline =
    kind === "super_chat"
      ? pinnedSc?.message || (event as SuperChatEvent)?.message || ""
      : kind === "guard"
        ? `开通 ${(event as GuardEvent)?.guardName} ×${(event as GuardEvent)?.num}${(event as GuardEvent)?.unit || "月"}`
        : kind === "blind_box"
          ? `开出 ${(event as BlindBoxEvent)?.revealedGiftName} ×${(event as BlindBoxEvent)?.revealedNum}`
          : kind === "red_pocket"
            ? `派发 ${(event as RedPocketEvent)?.count} 个幸运红包`
            : `${(event as GiftItemEvent)?.action || "投喂"} ${(event as GiftItemEvent)?.giftName} ×${(event as GiftItemEvent)?.num}`;

  const ledger = kind === "blind_box" ? (event as BlindBoxEvent)?.ledger : null;
  const liveGiftImg =
    kind === "gift"
      ? (event as GiftItemEvent)?.giftWebpUrl || (event as GiftItemEvent)?.giftIconUrl
      : null;
  const emblemSrc =
    liveGiftImg ||
    (kind === "guard"
      ? kit.guardAsset
      : kind === "super_chat"
        ? kit.scAsset
        : kit.giftAsset ?? kit.motifAsset);

  const accentBarColor =
    kind === "guard"
      ? kit.isLight
        ? "#b45309"
        : "#fbbf24"
      : kind === "super_chat"
        ? kit.isLight
          ? kit.textAccent
          : kit.accent
        : kind === "red_pocket"
          ? kit.isLight
            ? "#be123c"
            : "#fb7185"
          : kind === "blind_box"
            ? kit.isLight
              ? "#9333ea"
              : "#c084fc"
            : kit.isLight
              ? kit.textSecondary
              : kit.secondary;
  const badgeInk = pickBadgeInk(accentBarColor);

  const giftPx = Math.max(12, Math.round(12.8 * cfg.font_scale * cfg.gift_font_scale * 10) / 10);
  const metaPx = Math.max(11, Math.round(11 * cfg.font_scale * cfg.meta_font_scale * 10) / 10);

  // 1. VERTICAL EDICT (`DM-05 竖排诗笺卷`: Zero-overflow exact-column hanging brocade plaque!)
  if (mode === "vertical_edict") {
    return (
      <div
        data-dm-monument="vertical_edict"
        data-fit-item="true"
        data-event-kind={kind}
        className={`relative flex h-full shrink-0 flex-row-reverse items-stretch gap-2 overflow-hidden ${enterCls}`}
        style={{
          padding: resolveCardPaddingPx(cfg, 10, 10),
          borderRadius: kit.cardRadius,
          background: kit.monumentBg,
          border: `1.5px solid ${accentBarColor}`,
          boxShadow: `${kit.monumentInsetShadow}, 0 4px 12px rgba(0, 0, 0, ${kit.isLight ? "0.14" : "0.38"})`,
        }}
      >
        {/* Rightmost Pillar: Emblem + Event Seal + Vertical Author Colophon + Amount Seal */}
        <div
          className="flex shrink-0 flex-col items-center justify-between gap-1.5"
          style={{ minWidth: "38px" }}
        >
          <div className="flex shrink-0 flex-col items-center gap-1">
            {emblemSrc ? (
              <AssetSlot
                src={emblemSrc}
                alt=""
                width={40}
                height={40}
                style={{ width: "26px", height: "26px", objectFit: "contain" }}
              />
            ) : (
              <Sparkles className="h-4 w-4" style={{ color: accentBarColor }} />
            )}
            <span
              className="rounded px-1.5 py-0.5 text-center font-extrabold"
              style={{
                fontSize: "11px",
                background: accentBarColor,
                color: badgeInk,
                whiteSpace: "nowrap",
              }}
            >
              {kind === "super_chat"
                ? "醒目"
                : kind === "guard"
                  ? "上舰"
                  : kind === "blind_box"
                    ? "盲盒"
                    : kind === "red_pocket"
                      ? "红包"
                      : "致谢"}
            </span>
          </div>

          <div
            className="min-h-0 flex-1 overflow-hidden py-0.5"
            style={{
              writingMode: "vertical-rl",
              textOrientation: "mixed",
              fontSize: `${Math.max(11.5, giftPx - 0.5)}px`,
              fontWeight: 800,
              color: kit.textGold,
              display: "flex",
              alignItems: "center",
              justifyContent: "flex-start",
              wordBreak: "break-all",
            }}
          >
            {user?.name || "观众"}
          </div>

          {money && (
            <div
              className="shrink-0 rounded px-1.5 py-0.5 font-mono font-black"
              style={{
                fontSize: "11px",
                background: kit.amountPillBg,
                border: `1px solid ${kit.amountPillBorder}`,
                color: kit.amountPillText,
                whiteSpace: "nowrap",
              }}
            >
              <AmountLabel money={money} />
            </div>
          )}
        </div>

        {/* Hairline Divider */}
        <div
          aria-hidden="true"
          className="my-1 w-[1px] shrink-0"
          style={{
            background: `linear-gradient(180deg, transparent 0%, ${themeRgba(accentBarColor, 0.55)} 20%, ${themeRgba(accentBarColor, 0.55)} 80%, transparent 100%)`,
          }}
        />

        {/* Exact-Width Multi-Column Calligraphy Body (auto-scrolls RTL if > maxVerticalBodyPx!) */}
        <VerticalCalligraphyColumns
          maxWidthPx={maxVerticalBodyPx}
          minWidthPx={Math.ceil(giftPx * 1.6)}
          disabled={!cfg.enable_animations}
          style={{
            fontSize: `${giftPx}px`,
            fontWeight: 700,
            color: kit.monumentText,
            lineHeight: 1.42,
            fontFamily: kit.fontSerif
              ? '"Songti SC", "Noto Serif SC", "SimSun", serif'
              : undefined,
          }}
        >
          <span>{headline}</span>
          {ledger && (ledger.paidText || ledger.netProfitText) && (
            <span
              style={{
                display: "inline-block",
                marginTop: "6px",
                fontSize: `${Math.max(11.5, Math.round(giftPx * 0.88))}px`,
                fontWeight: 800,
                color: ledger.isProfitPositive
                  ? kit.isLight
                    ? "#14532d"
                    : "#6ee7b7"
                  : kit.isLight
                    ? "#881337"
                    : "#fda4af",
              }}
            >
              {[ledger.paidText, ledger.unboxedValueText, ledger.netProfitText]
                .filter(Boolean)
                .join(" · ")}
            </span>
          )}
        </VerticalCalligraphyColumns>
      </div>
    );
  }

  // 2. RIBBON DOCK (`DM-06 演播横幕带`: Left Patron Monument Chamber with exact integer-line vertical scroll!)
  if (mode === "ribbon_dock") {
    const dockBodyPx = Math.max(12, Math.round((giftPx - 0.5) * 10) / 10);
    const dockLinePx = Math.round(dockBodyPx * 1.38 * 10) / 10;
    return (
      <div
        data-dm-monument="ribbon_dock"
        data-event-kind={kind}
        className={`relative flex h-full w-full flex-col justify-between overflow-hidden px-3 py-2 ${enterCls}`}
        style={{
          borderRadius: kit.cardRadius,
          clipPath: kit.cardClipPath,
          background: kit.monumentBg,
          border: `1.5px solid ${accentBarColor}`,
          boxShadow: `${kit.monumentInsetShadow}, 0 2px 10px rgba(0, 0, 0, ${kit.isLight ? "0.1" : "0.28"})`,
        }}
      >
        <div className="flex items-center justify-between gap-1.5">
          <span
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-extrabold tracking-wider"
            style={{
              fontSize: "11px",
              background: accentBarColor,
              color: badgeInk,
              whiteSpace: "nowrap",
            }}
          >
            {kind === "guard" ? (
              <Crown className="h-3 w-3" />
            ) : kind === "gift" || kind === "blind_box" ? (
              <Gift className="h-3 w-3" />
            ) : (
              <Zap className="h-3 w-3" />
            )}
            {badgeTitle}
          </span>
          {money && (
            <span
              className="shrink-0 rounded-full px-2 py-0.5 font-mono font-black"
              style={{
                fontSize: "11.5px",
                background: kit.amountPillBg,
                border: `1px solid ${kit.amountPillBorder}`,
                color: kit.amountPillText,
                whiteSpace: "nowrap",
              }}
            >
              <AmountLabel money={money} />
            </span>
          )}
        </div>

        <div className="my-1 flex min-h-0 flex-1 items-start gap-2">
          {emblemSrc && (
            <AssetSlot
              src={emblemSrc}
              alt=""
              width={44}
              height={44}
              className="shrink-0"
              style={{ width: "30px", height: "30px", objectFit: "contain" }}
            />
          )}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <div
              className="break-words font-extrabold leading-tight"
              style={{ fontSize: `${Math.max(11.5, giftPx - 0.5)}px`, color: kit.textGold }}
            >
              {user?.name || "观众"}
            </div>
            <OverflowAutoScroller
              axis="y"
              disabled={!cfg.enable_animations}
              lineHeightPx={dockLinePx}
              maxLines={2}
              className="mt-0.5 min-h-0 flex-1"
            >
              <div
                className="break-words font-bold"
                style={{
                  fontSize: `${dockBodyPx}px`,
                  lineHeight: `${dockLinePx}px`,
                  color: kit.monumentText,
                }}
              >
                {headline}
              </div>
            </OverflowAutoScroller>
          </div>
        </div>

        {pinnedSc ? (
          <div className="flex items-center gap-2">
            <div
              className="h-1 flex-1 overflow-hidden rounded-full"
              style={{ background: kit.progressTrackBg }}
            >
              <div
                className="h-full rounded-full"
                style={{
                  width: `${Math.round(pinnedSc.progressRatio * 100)}%`,
                  background: `linear-gradient(90deg, ${kit.accent}, ${kit.gold})`,
                }}
              />
            </div>
            <span
              className="font-mono text-[11px] font-bold"
              style={{ color: kit.monumentSubText }}
            >
              {pinnedSc.remainingSecs}s
            </span>
          </div>
        ) : ledger?.netProfitText ? (
          <div
            className="flex flex-wrap gap-1 tabular-nums font-extrabold"
            style={{
              fontSize: `${Math.max(12, Math.round(giftPx * 0.88))}px`,
              color: kit.monumentText,
            }}
          >
            {[ledger.paidText, ledger.unboxedValueText, ledger.netProfitText]
              .filter(Boolean)
              .join(" · ")}
          </div>
        ) : (
          <div
            className="h-[2px] w-full rounded-full"
            style={{ background: `linear-gradient(90deg, ${accentBarColor}, transparent)` }}
          />
        )}
      </div>
    );
  }

  // 3. PEDESTAL SHRINE (`DM-02 荣光双区台`: Illuminated Upper Hero Shrine with integer-line scroll!)
  if (mode === "pedestal") {
    const pedBodyPx = Math.max(13, Math.round((giftPx + 0.6) * 10) / 10);
    const pedLinePx = Math.round(pedBodyPx * 1.42 * 10) / 10;
    return (
      <div
        data-dm-monument="pedestal"
        data-event-kind={kind}
        className={`relative flex h-full w-full flex-col justify-between overflow-hidden ${enterCls}`}
        style={{
          padding: resolveCardPaddingPx(cfg, 10, 14),
          borderRadius: kit.cardRadius,
          clipPath: kit.cardClipPath,
          background: kit.monumentBg,
          border: `1.5px solid ${accentBarColor}`,
          boxShadow: `${kit.monumentInsetShadow}, 0 6px 18px rgba(0, 0, 0, ${kit.isLight ? "0.14" : "0.38"})`,
        }}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            {cfg.show_avatar && user && (
              <Avatar
                avatarUrl={user.avatarUrl}
                name={user.name}
                sizePx={cfg.avatar_size}
                ringColor={accentBarColor}
              />
            )}
            <div className="min-w-0">
              <div
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-extrabold tracking-wider"
                style={{
                  fontSize: "11px",
                  background: accentBarColor,
                  color: badgeInk,
                }}
              >
                {badgeTitle}
              </div>
              <div
                className="mt-0.5 break-words font-extrabold"
                style={{ fontSize: `${Math.max(12.5, giftPx)}px`, color: kit.monumentText }}
              >
                {user?.name || "观众"}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {money && (
              <span
                className="rounded-full px-2.5 py-1 font-mono font-black"
                style={{
                  fontSize: `${Math.max(12, giftPx)}px`,
                  background: kit.amountPillBg,
                  border: `1.4px solid ${kit.amountPillBorder}`,
                  color: kit.amountPillText,
                }}
              >
                <AmountLabel money={money} />
              </span>
            )}
            {emblemSrc && (
              <AssetSlot
                src={emblemSrc}
                alt=""
                width={54}
                height={54}
                style={{ width: "40px", height: "40px", objectFit: "contain" }}
              />
            )}
          </div>
        </div>

        <OverflowAutoScroller
          axis="y"
          disabled={!cfg.enable_animations}
          lineHeightPx={pedLinePx}
          maxLines={4}
          className="my-1.5 min-h-0 flex-1"
        >
          <div
            className="break-words font-bold"
            style={{
              fontSize: `${pedBodyPx}px`,
              lineHeight: `${pedLinePx}px`,
              color: kit.monumentText,
              textShadow: kit.isLight ? "none" : "0 1px 4px rgba(0, 0, 0, 0.65)",
            }}
          >
            {headline}
          </div>
        </OverflowAutoScroller>

        {ledger && (ledger.paidText || ledger.netProfitText) && (
          <div
            className="mb-1 flex flex-wrap gap-1.5 tabular-nums font-extrabold"
            style={{ fontSize: `${Math.max(12.5, Math.round(giftPx * 0.88))}px` }}
          >
            {ledger.paidText && (
              <span
                className="rounded px-1.5 py-0.5"
                style={{
                  background: kit.ledgerChipBg,
                  border: `1px solid ${kit.hairlineSoft}`,
                  color: kit.ledgerChipText,
                }}
              >
                {ledger.paidText}
              </span>
            )}
            {ledger.unboxedValueText && (
              <span
                className="rounded px-1.5 py-0.5"
                style={{
                  background: kit.ledgerChipBg,
                  border: `1px solid ${kit.hairlineSoft}`,
                  color: kit.textGold,
                }}
              >
                {ledger.unboxedValueText}
              </span>
            )}
            {ledger.netProfitText && (
              <span
                className="rounded px-1.5 py-0.5"
                style={{
                  background: ledger.isProfitPositive
                    ? kit.isLight
                      ? "#dcfce7"
                      : "rgba(16, 185, 129, 0.25)"
                    : kit.isLight
                      ? "#ffe4e6"
                      : "rgba(244, 63, 94, 0.24)",
                  color: ledger.isProfitPositive
                    ? kit.isLight
                      ? "#14532d"
                      : "#6ee7b7"
                    : kit.isLight
                      ? "#881337"
                      : "#fda4af",
                }}
              >
                {ledger.netProfitText}
              </span>
            )}
          </div>
        )}

        {pinnedSc && (
          <div className="flex items-center gap-2">
            <div
              className="h-1.5 flex-1 overflow-hidden rounded-full"
              style={{ background: kit.progressTrackBg }}
            >
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{
                  width: `${Math.round(pinnedSc.progressRatio * 100)}%`,
                  background: `linear-gradient(90deg, ${kit.accent}, ${kit.gold})`,
                }}
              />
            </div>
            <span
              className="font-mono text-[11px] font-bold"
              style={{ color: kit.textGold }}
            >
              {pinnedSc.remainingSecs}s
            </span>
          </div>
        )}
      </div>
    );
  }

  // 4. FLOATING CREST (`DM-08 无框悬浮流`: Zero-Box Open Emblem Monument — supports right-edge Live2D mirroring!)
  if (mode === "floating_crest") {
    const dir = alignRight ? "270deg" : "90deg";
    const fcAlpha = Math.max(0, Math.min(1, cfg.card_bg_opacity));
    const fcTextStyle = resolveSpatialTextStyle(cfg, kit.isLight);
    return (
      <div
        data-dm-monument="floating_crest"
        data-event-kind={kind}
        className={`relative flex shrink-0 items-center gap-2.5 ${
          alignRight ? "flex-row-reverse text-right" : "text-left"
        } ${enterCls}`}
        style={{
          padding: resolveCardPaddingPx(cfg, 6, 10),
          borderLeft: alignRight ? undefined : `3px solid ${accentBarColor}`,
          borderRight: alignRight ? `3px solid ${accentBarColor}` : undefined,
          background:
            fcAlpha <= 0.01
              ? "transparent"
              : kit.isLight
                ? `linear-gradient(${dir}, rgba(255, 250, 245, ${(0.92 * fcAlpha).toFixed(3)}) 0%, rgba(255, 250, 245, ${(0.7 * fcAlpha).toFixed(3)}) 58%, transparent 100%)`
                : `linear-gradient(${dir}, ${themeRgba(accentBarColor, 0.28 * fcAlpha)} 0%, rgba(8, 10, 20, ${(0.48 * fcAlpha).toFixed(3)}) 56%, transparent 100%)`,
          borderRadius: alignRight ? "10px 0 0 10px" : "0 10px 10px 0",
        }}
      >
        {emblemSrc ? (
          <AssetSlot
            src={emblemSrc}
            alt=""
            width={40}
            height={40}
            className="shrink-0"
            style={{ width: "30px", height: "30px", objectFit: "contain" }}
          />
        ) : (
          <Sparkles className="h-4 w-4 shrink-0" style={{ color: accentBarColor }} />
        )}
        <div className="min-w-0 flex-1" style={fcTextStyle}>
          <div
            className={`flex flex-wrap items-center gap-1.5 ${
              alignRight ? "justify-end" : "justify-start"
            }`}
          >
            <span
              className="rounded px-1.5 py-0.5 font-extrabold"
              style={{
                fontSize: `${Math.max(11, metaPx)}px`,
                background: accentBarColor,
                color: badgeInk,
                textShadow: "none",
              }}
            >
              {badgeTitle}
            </span>
            <span
              className="break-words font-extrabold"
              style={{ fontSize: `${giftPx}px`, color: kit.textGold }}
            >
              {user?.name || "观众"}
            </span>
            {money && (
              <span
                className="rounded-full px-2 py-0.5 font-mono font-black"
                style={{
                  fontSize: `${Math.max(11, giftPx - 0.5)}px`,
                  background: kit.amountPillBg,
                  border: `1px solid ${kit.amountPillBorder}`,
                  color: kit.amountPillText,
                  textShadow: "none",
                }}
              >
                <AmountLabel money={money} />
              </span>
            )}
          </div>
          <div
            className="mt-0.5 break-words font-bold"
            style={{ fontSize: `${giftPx}px`, color: kit.monumentText }}
          >
            {headline}
          </div>
          {ledger && (ledger.paidText || ledger.netProfitText) && (
            <div
              className={`mt-1 flex flex-wrap gap-1.5 tabular-nums font-extrabold ${
                alignRight ? "justify-end" : "justify-start"
              }`}
              style={{
                fontSize: `${Math.max(12.5, Math.round(giftPx * 0.88))}px`,
                textShadow: "none",
              }}
            >
              {ledger.paidText && (
                <span
                  className="rounded px-1.5 py-0.5"
                  style={{
                    background: kit.ledgerChipBg,
                    border: `1px solid ${kit.hairlineSoft}`,
                    color: kit.ledgerChipText,
                  }}
                >
                  {ledger.paidText}
                </span>
              )}
              {ledger.unboxedValueText && (
                <span
                  className="rounded px-1.5 py-0.5"
                  style={{
                    background: kit.ledgerChipBg,
                    border: `1px solid ${kit.hairlineSoft}`,
                    color: kit.textGold,
                  }}
                >
                  {ledger.unboxedValueText}
                </span>
              )}
              {ledger.netProfitText && (
                <span
                  className="rounded px-1.5 py-0.5"
                  style={{
                    background: ledger.isProfitPositive
                      ? kit.isLight
                        ? "#dcfce7"
                        : "rgba(16, 185, 129, 0.28)"
                      : kit.isLight
                        ? "#ffe4e6"
                        : "rgba(244, 63, 94, 0.28)",
                    color: ledger.isProfitPositive
                      ? kit.isLight
                        ? "#14532d"
                        : "#6ee7b7"
                      : kit.isLight
                        ? "#881337"
                        : "#fda4af",
                  }}
                >
                  {ledger.netProfitText}
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  // 5. BANNER (`DM-02 / DM-03 / DM-04 / DM-07`: Regal Stage Interlude Monument)
  return (
    <div
      data-dm-monument="banner"
      data-event-kind={kind}
      className={`relative flex shrink-0 items-center justify-between gap-2 overflow-hidden ${enterCls}`}
      style={{
        padding: resolveCardPaddingPx(cfg, 8, 10),
        borderRadius: kit.cardRadius,
        clipPath: kit.cardClipPath,
        background: kit.monumentBg,
        border: `1.5px solid ${accentBarColor}`,
        boxShadow: `${kit.monumentInsetShadow}, 0 4px 12px rgba(0, 0, 0, ${kit.isLight ? "0.12" : "0.32"})`,
      }}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {emblemSrc && (
          <AssetSlot
            src={emblemSrc}
            alt=""
            width={42}
            height={42}
            className="shrink-0"
            style={{ width: "32px", height: "32px", objectFit: "contain" }}
          />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className="rounded px-1.5 py-0.5 font-extrabold tracking-wide"
              style={{
                fontSize: `${Math.max(11, metaPx)}px`,
                background: accentBarColor,
                color: badgeInk,
              }}
            >
              {badgeTitle}
            </span>
            <span
              className="break-words font-extrabold"
              style={{ fontSize: `${Math.max(12, giftPx)}px`, color: kit.textGold }}
            >
              {user?.name || "观众"}
            </span>
          </div>
          <div
            className="mt-0.5 break-words font-bold leading-snug"
            style={{ fontSize: `${giftPx}px`, color: kit.monumentText }}
          >
            {headline}
          </div>
          {ledger && (ledger.paidText || ledger.netProfitText) && (
            <div
              className="mt-1.5 flex flex-wrap gap-1.5 tabular-nums font-extrabold"
              style={{
                fontSize: `${Math.max(12.5, Math.round(giftPx * 0.88))}px`,
              }}
            >
              {ledger.paidText && (
                <span
                  className="rounded px-1.5 py-0.5"
                  style={{
                    background: kit.ledgerChipBg,
                    border: `1px solid ${kit.hairlineSoft}`,
                    color: kit.ledgerChipText,
                  }}
                >
                  {ledger.paidText}
                </span>
              )}
              {ledger.unboxedValueText && (
                <span
                  className="rounded px-1.5 py-0.5"
                  style={{
                    background: kit.ledgerChipBg,
                    border: `1px solid ${kit.hairlineSoft}`,
                    color: kit.textGold,
                  }}
                >
                  {ledger.unboxedValueText}
                </span>
              )}
              {ledger.netProfitText && (
                <span
                  className="rounded px-1.5 py-0.5"
                  style={{
                    background: ledger.isProfitPositive
                      ? kit.isLight
                        ? "#dcfce7"
                        : "rgba(16, 185, 129, 0.28)"
                      : kit.isLight
                        ? "#ffe4e6"
                        : "rgba(244, 63, 94, 0.28)",
                    color: ledger.isProfitPositive
                      ? kit.isLight
                        ? "#14532d"
                        : "#6ee7b7"
                      : kit.isLight
                        ? "#881337"
                        : "#fda4af",
                  }}
                >
                  {ledger.netProfitText}
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      {money && (
        <span
          className="shrink-0 rounded-full px-2.5 py-1 font-mono font-black"
          style={{
            fontSize: `${Math.max(11.5, giftPx)}px`,
            background: kit.amountPillBg,
            border: `1px solid ${kit.amountPillBorder}`,
            color: kit.amountPillText,
          }}
        >
          <AmountLabel money={money} />
        </span>
      )}
    </div>
  );
};

export const CoutureRichBody: React.FC<{
  event: Extract<DanmakuEvent, { kind: "chat" }>;
  cfg: ResolvedDanmakuConfig;
  kit: DanmakuThemeKit;
  freezeStatic: boolean;
  bodyPx: number;
  vertical?: boolean;
  alignRight?: boolean;
  style?: React.CSSProperties;
}> = ({
  event,
  cfg,
  kit,
  freezeStatic,
  bodyPx,
  vertical = false,
  alignRight = false,
  style,
}) => {
  const showText = hasAccompanyingTextWithSticker(event.text, event.segments, event.sticker);
  const textStyle = resolveSpatialTextStyle(cfg, kit.isLight);
  const textNode = showText ? (
    <div
      data-canto-body="true"
      className="break-words"
      style={{
        fontSize: `${bodyPx}px`,
        fontWeight: cfg.font_weight,
        letterSpacing: cfg.letter_spacing !== 0 ? `${cfg.letter_spacing}px` : undefined,
        lineHeight: cfg.line_height,
        color: kit.textPrimary,
        textAlign: !vertical && alignRight ? "right" : undefined,
        ...textStyle,
        ...style,
      }}
    >
      <RichText segments={event.segments} freezeDynamic={freezeStatic} />
    </div>
  ) : null;

  if (event.sticker) {
    const stickerNode = (
      <StickerPrimitive
        sticker={event.sticker}
        freezeDynamic={freezeStatic}
        maxHeightPx={vertical ? 72 : 64}
        fallbackText={event.sticker.label || event.text}
        className={!vertical && alignRight ? "ml-auto" : undefined}
      />
    );
    if (!textNode) return stickerNode;
    return (
      <div
        className={
          vertical
            ? "flex flex-row items-start gap-2"
            : `flex flex-col gap-1 ${alignRight ? "items-end" : "items-start"}`
        }
      >
        {stickerNode}
        {textNode}
      </div>
    );
  }
  return textNode;
};
