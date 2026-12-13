import type { CoverPalette } from "../../utils/coverColor";

export type TeleprompterPresetId = "prism" | "kinetic" | "atelier" | "cyber" | "studio";
export type TeleprompterFxLevel = "vivid" | "subtle" | "off";
export type TeleprompterColorMode = "cover" | "gold" | "cyan" | "rose" | "ivory";
export type TeleprompterAlign = "center" | "left" | "right";

export interface TeleprompterPrefs {
  preset: TeleprompterPresetId;
  fxLevel: TeleprompterFxLevel;
  colorMode: TeleprompterColorMode;
  align: TeleprompterAlign;
  /** Unlocked frosted frame opacity (0.45..0.95); locked click-through is always 0% */
  glassOpacity: number;
  /** Number of upcoming lyric lines to preview (independent of OBS `show_prev_next`) */
  nextLines: 0 | 1 | 2;
  /** Whether to also show the previous sung line above current lyric */
  showPrev: boolean;
  /** Independent translation toggle */
  showTranslation: boolean;
  /** Independent romanization / pronunciation toggle */
  showRoma: boolean;
  /** Independent Japanese furigana toggle */
  showFurigana: boolean;
  /** Independent teleprompter font scale (0.7..1.8), decoupled from OBS canvas font_scale */
  fontScale: number;
}

export interface TeleprompterPresetMeta {
  id: TeleprompterPresetId;
  shortName: string;
  name: string;
  code: string;
  desc: string;
  dot: string;
}

export const TELEPROMPTER_PRESETS: readonly TeleprompterPresetMeta[] = [
  {
    id: "prism",
    shortName: "棱镜",
    name: "棱镜流光 · Prism",
    code: "FX-01",
    desc: "逐字棱镜高光针扫过 + 实字迸发星尘 + 鼓点极光基线",
    dot: "#67e8f9",
  },
  {
    id: "kinetic",
    shortName: "律动",
    name: "律动引力 · Wave",
    code: "FX-02",
    desc: "相邻字词弹簧波浪链 + Rust 32段真 FFT 镜像声纹丝带",
    dot: "#c084fc",
  },
  {
    id: "atelier",
    shortName: "墨韵",
    name: "墨韵金箔 · Ink",
    code: "FX-03",
    desc: "典雅衬线宣纸晕染流金 + 温柔升腾的微光金箔火星",
    dot: "#f5b95f",
  },
  {
    id: "cyber",
    shortName: "霓虹",
    name: "霓虹扫描 · Cyber",
    code: "FX-04",
    desc: "双层霓虹发光 + 重鼓 RGB 色差微抖 + 激光游标与战术括号",
    dot: "#f472b6",
  },
  {
    id: "studio",
    shortName: "纯净",
    name: "纯净剧场 · Studio",
    code: "FX-05",
    desc: "零粒子高锐度纯提词 + 弹簧切行传送带 + 呼吸引信（零负载）",
    dot: "#e2e8f0",
  },
] as const;

export const TELEPROMPTER_COLOR_MODES: readonly {
  id: TeleprompterColorMode;
  label: string;
  swatch: string;
}[] = [
  { id: "cover", label: "封面取色", swatch: "conic-gradient(#67e8f9, #f5b95f, #f472b6, #67e8f9)" },
  { id: "gold", label: "香槟金", swatch: "#f5c26b" },
  { id: "cyan", label: "极光青", swatch: "#5eead4" },
  { id: "rose", label: "樱花绯", swatch: "#f9a8d4" },
  { id: "ivory", label: "剧场白", swatch: "#f8fafc" },
] as const;

export interface ActiveWordAnchor {
  active: boolean;
  /** Viewport-relative coordinates inside the teleprompter window */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Baseline of the active lyric block */
  lineY: number;
  lineLeft: number;
  lineWidth: number;
  /** 0..1 fill progress inside the active syllable */
  progress: number;
  /** Changes whenever the sung word advances (triggers burst emission!) */
  wordSeq: number;
  /** Changes whenever the active line advances (triggers ribbon shimmer!) */
  lineSeq: number;
}

export interface TeleprompterPalette {
  primary: string;
  secondary: string;
  glow: string;
  text: string;
}

const TELEPROMPTER_PREFS_KEY = "firefly_teleprompter_prefs_v1";

export const DEFAULT_TELEPROMPTER_PREFS: TeleprompterPrefs = {
  preset: "prism",
  fxLevel: "vivid",
  colorMode: "cover",
  align: "center",
  glassOpacity: 0.78,
  nextLines: 2,
  showPrev: false,
  showTranslation: true,
  showRoma: true,
  showFurigana: true,
  fontScale: 1.08,
};

const VALID_PRESETS = new Set<TeleprompterPresetId>([
  "prism",
  "kinetic",
  "atelier",
  "cyber",
  "studio",
]);
const VALID_FX = new Set<TeleprompterFxLevel>(["vivid", "subtle", "off"]);
const VALID_COLORS = new Set<TeleprompterColorMode>(["cover", "gold", "cyan", "rose", "ivory"]);
const VALID_ALIGNS = new Set<TeleprompterAlign>(["center", "left", "right"]);

export function loadTeleprompterPrefs(): TeleprompterPrefs {
  try {
    const raw = window.localStorage.getItem(TELEPROMPTER_PREFS_KEY);
    if (!raw) return DEFAULT_TELEPROMPTER_PREFS;
    const parsed = JSON.parse(raw) as Partial<TeleprompterPrefs>;
    const nextLines =
      parsed.nextLines === 0 || parsed.nextLines === 1 || parsed.nextLines === 2
        ? parsed.nextLines
        : DEFAULT_TELEPROMPTER_PREFS.nextLines;
    const fontScale =
      typeof parsed.fontScale === "number" && Number.isFinite(parsed.fontScale)
        ? Math.max(0.7, Math.min(1.8, Math.round(parsed.fontScale * 100) / 100))
        : DEFAULT_TELEPROMPTER_PREFS.fontScale;
    const glassOpacity =
      typeof parsed.glassOpacity === "number" && Number.isFinite(parsed.glassOpacity)
        ? Math.max(0.42, Math.min(0.95, Math.round(parsed.glassOpacity * 100) / 100))
        : DEFAULT_TELEPROMPTER_PREFS.glassOpacity;

    return {
      preset:
        parsed.preset && VALID_PRESETS.has(parsed.preset)
          ? parsed.preset
          : DEFAULT_TELEPROMPTER_PREFS.preset,
      fxLevel:
        parsed.fxLevel && VALID_FX.has(parsed.fxLevel)
          ? parsed.fxLevel
          : DEFAULT_TELEPROMPTER_PREFS.fxLevel,
      colorMode:
        parsed.colorMode && VALID_COLORS.has(parsed.colorMode)
          ? parsed.colorMode
          : DEFAULT_TELEPROMPTER_PREFS.colorMode,
      align:
        parsed.align && VALID_ALIGNS.has(parsed.align)
          ? parsed.align
          : DEFAULT_TELEPROMPTER_PREFS.align,
      glassOpacity,
      nextLines,
      showPrev:
        typeof parsed.showPrev === "boolean"
          ? parsed.showPrev
          : DEFAULT_TELEPROMPTER_PREFS.showPrev,
      showTranslation:
        typeof parsed.showTranslation === "boolean"
          ? parsed.showTranslation
          : DEFAULT_TELEPROMPTER_PREFS.showTranslation,
      showRoma:
        typeof parsed.showRoma === "boolean"
          ? parsed.showRoma
          : DEFAULT_TELEPROMPTER_PREFS.showRoma,
      showFurigana:
        typeof parsed.showFurigana === "boolean"
          ? parsed.showFurigana
          : DEFAULT_TELEPROMPTER_PREFS.showFurigana,
      fontScale,
    };
  } catch {
    return DEFAULT_TELEPROMPTER_PREFS;
  }
}

export function saveTeleprompterPrefs(prefs: TeleprompterPrefs) {
  try {
    window.localStorage.setItem(TELEPROMPTER_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}

export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "").trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
  }
  return `rgba(255, 255, 255, ${alpha})`;
}

/** Lift dark album cover colors so floating lyrics ALWAYS stay bright & legible on transparent desktops */
function liftHexLuminance(hex: string, minLightness = 0.68): string {
  const clean = hex.replace("#", "").trim();
  if (clean.length !== 6) return hex;
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return hex;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let l = (max + min) / 2;
  if (l >= minLightness) return hex;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  l = minLightness;
  s = Math.min(0.92, Math.max(s, 0.52));
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let rn = 0;
  let gn = 0;
  let bn = 0;
  if (h < 60) [rn, gn, bn] = [c, x, 0];
  else if (h < 120) [rn, gn, bn] = [x, c, 0];
  else if (h < 180) [rn, gn, bn] = [0, c, x];
  else if (h < 240) [rn, gn, bn] = [0, x, c];
  else if (h < 300) [rn, gn, bn] = [x, 0, c];
  else [rn, gn, bn] = [c, 0, x];
  const toHex = (v: number) =>
    Math.round(Math.max(0, Math.min(255, (v + m) * 255)))
      .toString(16)
      .padStart(2, "0");
  return `#${toHex(rn)}${toHex(gn)}${toHex(bn)}`;
}

export function resolveTeleprompterPalette(
  preset: TeleprompterPresetId,
  colorMode: TeleprompterColorMode,
  coverPalette: CoverPalette | null,
  fallbackAccent = "#f5b95f",
): TeleprompterPalette {
  if (colorMode === "gold") {
    return { primary: "#f8ca72", secondary: "#fb923c", glow: "#f5b95f", text: "#f8fafc" };
  }
  if (colorMode === "cyan") {
    return { primary: "#67e8f9", secondary: "#818cf8", glow: "#22d3ee", text: "#f8fafc" };
  }
  if (colorMode === "rose") {
    return { primary: "#f9a8d4", secondary: "#c084fc", glow: "#f472b6", text: "#fff7fb" };
  }
  if (colorMode === "ivory") {
    return { primary: "#ffffff", secondary: "#cbd5e1", glow: "#e2e8f0", text: "#f8fafc" };
  }

  // Cover-color chameleon with preset-specific fallback artistry
  if (coverPalette?.primary) {
    const p = liftHexLuminance(coverPalette.primary, preset === "atelier" ? 0.74 : 0.69);
    const s =
      preset === "atelier"
        ? "#f6c977"
        : liftHexLuminance(
            coverPalette.secondary || coverPalette.primary,
            preset === "cyber" ? 0.66 : 0.68,
          );
    return { primary: p, secondary: s, glow: preset === "atelier" ? "#f6c977" : p, text: "#f8fafc" };
  }

  if (preset === "cyber") {
    return { primary: "#22d3ee", secondary: "#f472b6", glow: "#38bdf8", text: "#f8fafc" };
  }
  if (preset === "kinetic") {
    return { primary: "#c084fc", secondary: "#67e8f9", glow: "#a855f7", text: "#f8fafc" };
  }
  if (preset === "atelier") {
    return { primary: "#f6c977", secondary: "#fb7185", glow: "#f5b95f", text: "#fbf8f2" };
  }
  if (preset === "studio") {
    return { primary: "#ffffff", secondary: "#f5c26b", glow: "#e2e8f0", text: "#f8fafc" };
  }
  const lifted = liftHexLuminance(fallbackAccent, 0.68);
  return { primary: lifted, secondary: "#67e8f9", glow: lifted, text: "#f8fafc" };
}
