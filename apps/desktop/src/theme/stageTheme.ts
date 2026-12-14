import { createMicroStore } from "../utils/microStore";

export type StageThemeId = "nocturne" | "playbill";
export type StageAccentMode = "signature" | "cover";
export type StageViewMode = "cinema" | "carousel";
export type QueueStyleMode = "spines" | "posters";

export interface StagePaletteTokens {
  bg: string;
  bgElevated: string;
  surface: string;
  surfaceHover: string;
  glass: string;
  glassStrong: string;
  glassBorder: string;
  rackBg: string;
  rackSurface: string;
  rackKey: string;
  rackKeyActive: string;
  rackKeyBorder: string;
  ink: string;
  inkSecondary: string;
  inkMuted: string;
  hairline: string;
  hairlineStrong: string;
  ruleHeavy: string;
  ctaBg: string;
  ctaInk: string;
  accent: string;
  accentSoft: string;
  textOnAccent: string;
  onAir: string;
  ambientRgb: string;
  ambientSecondaryRgb: string;
}

const THEME_STORAGE_KEY = "canto_ui_theme_v1";
const ACCENT_MODE_STORAGE_KEY = "canto_ui_accent_mode_v1";
const STAGE_VIEW_STORAGE_KEY = "canto_ui_stage_view_v3";
const QUEUE_STYLE_STORAGE_KEY = "canto_ui_queue_style_v3";
const SPOTLIGHT_DIM_STORAGE_KEY = "canto_ui_spotlight_dim_v2";
const SPOTLIGHT_STRENGTH_STORAGE_KEY = "canto_ui_spotlight_strength_v2";
const COVER_AURA_STORAGE_KEY = "canto_ui_cover_aura_v2";

function readStoredTheme(): StageThemeId {
  if (typeof window === "undefined") return "nocturne";
  try {
    return window.localStorage.getItem(THEME_STORAGE_KEY) === "playbill"
      ? "playbill"
      : "nocturne";
  } catch {
    return "nocturne";
  }
}

function readStoredAccentMode(): StageAccentMode {
  if (typeof window === "undefined") return "signature";
  try {
    return window.localStorage.getItem(ACCENT_MODE_STORAGE_KEY) === "cover"
      ? "cover"
      : "signature";
  } catch {
    return "signature";
  }
}

function readStoredStageView(): StageViewMode {
  if (typeof window === "undefined") return "cinema";
  try {
    const raw = window.localStorage.getItem(STAGE_VIEW_STORAGE_KEY);
    return raw === "carousel" ? "carousel" : "cinema";
  } catch {
    return "cinema";
  }
}

function readStoredQueueStyle(): QueueStyleMode {
  if (typeof window === "undefined") return "spines";
  try {
    const raw = window.localStorage.getItem(QUEUE_STYLE_STORAGE_KEY);
    return raw === "posters" ? "posters" : "spines";
  } catch {
    return "spines";
  }
}

function readStoredBool(key: string, fallback: boolean): boolean {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === "true") return true;
    if (raw === "false") return false;
    return fallback;
  } catch {
    return fallback;
  }
}

function readStoredNumber(key: string, fallback: number, min: number, max: number): number {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = Number(window.localStorage.getItem(key));
    if (Number.isFinite(raw)) return Math.min(max, Math.max(min, raw));
    return fallback;
  } catch {
    return fallback;
  }
}

// ---------------------------------------------------------------------------
// OKLab Perceptual Color Math + WCAG Contrast Utilities
// ---------------------------------------------------------------------------

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function hexToRgb(hex: string): [number, number, number] | null {
  const clean = hex.trim().replace(/^#/, "");
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) ? null : [r, g, b];
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) ? null : [r, g, b];
  }
  return null;
}

function srgbToLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function linearToSrgb(c: number): number {
  const v = clamp(c, 0, 1);
  const out = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
  return Math.round(clamp(out * 255, 0, 255));
}

export function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) => Math.round(clamp(n, 0, 255)).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function rgbToOklab(r: number, g: number, b: number): [number, number, number] {
  const rl = srgbToLinear(r);
  const gl = srgbToLinear(g);
  const bl = srgbToLinear(b);

  const l = Math.cbrt(0.4122214708 * rl + 0.5363325363 * gl + 0.0514459929 * bl);
  const m = Math.cbrt(0.2119034982 * rl + 0.6806995451 * gl + 0.1073969566 * bl);
  const s = Math.cbrt(0.0883024619 * rl + 0.2817188376 * gl + 0.6299787005 * bl);

  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bVal = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [L, a, bVal];
}

export function oklabToRgb(L: number, a: number, bVal: number): [number, number, number] {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * bVal;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * bVal;
  const s_ = L - 0.0894841775 * a - 1.291485548 * bVal;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  const rl = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const gl = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const bl = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
  return [linearToSrgb(rl), linearToSrgb(gl), linearToSrgb(bl)];
}

function relativeLuminance(hex: string): number {
  const rgb = hexToRgb(hex);
  if (!rgb) return 0;
  const [r, g, b] = rgb.map(srgbToLinear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function getContrastRatio(hexA: string, hexB: string): number {
  const la = relativeLuminance(hexA);
  const lb = relativeLuminance(hexB);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

export function resolveTextOnAccent(accentHex: string, bgHex: string, inkHex: string): string {
  return getContrastRatio(inkHex, accentHex) > getContrastRatio(bgHex, accentHex)
    ? inkHex
    : bgHex;
}

export function deriveCoverAccentHex(coverPrimaryHex: string, theme: StageThemeId): string {
  const rgb = hexToRgb(coverPrimaryHex);
  if (!rgb) return theme === "nocturne" ? "#dfb05b" : "#b8781f";
  const [L, a, b] = rgbToOklab(rgb[0], rgb[1], rgb[2]);
  const chroma = Math.hypot(a, b);
  const hue = Math.atan2(b, a);
  if (chroma < 0.015) {
    return theme === "nocturne" ? "#dfb05b" : "#b8781f";
  }
  const targetL =
    theme === "nocturne" ? clamp(L, 0.74, 0.85) : clamp(L, 0.43, 0.55);
  const targetC =
    theme === "nocturne" ? clamp(chroma, 0.095, 0.15) : clamp(chroma, 0.10, 0.155);
  const [r, g, bOut] = oklabToRgb(targetL, Math.cos(hue) * targetC, Math.sin(hue) * targetC);
  return rgbToHex(r, g, bOut);
}

export function deriveCoverAmbientRgb(
  coverPrimaryHex: string | null | undefined,
  theme: StageThemeId,
  hueOffsetRad = 0,
): string {
  const fallback =
    hueOffsetRad === 0
      ? theme === "nocturne"
        ? "46, 128, 102"
        : "194, 146, 76"
      : theme === "nocturne"
      ? "204, 152, 72"
      : "78, 124, 148";
  if (!coverPrimaryHex) return fallback;
  const rgb = hexToRgb(coverPrimaryHex);
  if (!rgb) return fallback;
  const [, a, b] = rgbToOklab(rgb[0], rgb[1], rgb[2]);
  const chroma = Math.hypot(a, b);
  if (chroma < 0.015) return fallback;
  const hue = Math.atan2(b, a) + hueOffsetRad;
  const targetL = theme === "nocturne" ? 0.56 : 0.68;
  const targetC = clamp(chroma * 0.9, 0.065, 0.12);
  const [r, g, bOut] = oklabToRgb(targetL, Math.cos(hue) * targetC, Math.sin(hue) * targetC);
  return `${r}, ${g}, ${bOut}`;
}

/**
 * Deterministic architectural poster gradients for cover-less tracks or standby tiles —
 * ensures every square inch of the Playbill Mosaic looks like an art gallery, never an empty box.
 */
const ARCHITECTURAL_POSTER_PALETTES = [
  "linear-gradient(155deg, #2d6650 0%, #16362b 48%, #0b1614 100%)",
  "linear-gradient(150deg, #324a78 0%, #1a2744 52%, #0c101b 100%)",
  "linear-gradient(155deg, #744432 0%, #3d2119 50%, #150e0d 100%)",
  "linear-gradient(148deg, #543d6b 0%, #281d38 52%, #110d17 100%)",
  "linear-gradient(152deg, #6b5630 0%, #362a16 50%, #13100a 100%)",
  "linear-gradient(155deg, #2c5b69 0%, #15313a 52%, #0a1418 100%)",
];

export function derivePosterGradient(seed: string): string {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const idx = Math.abs(hash) % ARCHITECTURAL_POSTER_PALETTES.length;
  return ARCHITECTURAL_POSTER_PALETTES[idx];
}

const SPINE_CHROMA_COLORS = [
  "#54b897",
  "#68a4e8",
  "#dfb05b",
  "#d9736c",
  "#a685e2",
  "#4bb8c4",
  "#d98f54",
  "#84c274",
];

export function deriveSpineAccentColor(seed: string): string {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return SPINE_CHROMA_COLORS[Math.abs(hash) % SPINE_CHROMA_COLORS.length];
}

export function resolveStagePalette(
  theme: StageThemeId,
  accentMode: StageAccentMode,
  coverPrimaryHex?: string | null,
): StagePaletteTokens {
  const isNocturne = theme === "nocturne";
  const baseBg = isNocturne ? "#090b0e" : "#f2efe8";
  const baseInk = isNocturne ? "#f4f1ea" : "#161614";
  const signatureAccent = isNocturne ? "#dfb05b" : "#b8781f";
  const accent =
    accentMode === "cover" && coverPrimaryHex
      ? deriveCoverAccentHex(coverPrimaryHex, theme)
      : signatureAccent;
  const accentRgb = hexToRgb(accent) ?? (isNocturne ? [223, 176, 91] : [184, 120, 31]);
  const ambientRgb = deriveCoverAmbientRgb(coverPrimaryHex, theme, 0);
  const ambientSecondaryRgb = deriveCoverAmbientRgb(coverPrimaryHex, theme, 0.72);

  return {
    bg: baseBg,
    bgElevated: isNocturne ? "#111419" : "#faf8f3",
    surface: isNocturne ? "rgba(244, 241, 234, 0.045)" : "rgba(22, 22, 20, 0.04)",
    surfaceHover: isNocturne ? "rgba(244, 241, 234, 0.09)" : "rgba(22, 22, 20, 0.075)",
    glass: isNocturne ? "rgba(12, 14, 18, 0.68)" : "rgba(248, 245, 239, 0.80)",
    glassStrong: isNocturne ? "rgba(13, 15, 20, 0.94)" : "rgba(250, 248, 243, 0.95)",
    glassBorder: isNocturne ? "rgba(255, 255, 255, 0.11)" : "rgba(22, 22, 20, 0.12)",
    rackBg: isNocturne ? "rgba(15, 17, 22, 0.96)" : "rgba(235, 232, 224, 0.96)",
    rackSurface: isNocturne ? "rgba(255, 255, 255, 0.042)" : "rgba(22, 22, 20, 0.048)",
    rackKey: isNocturne ? "#161920" : "#e2ded4",
    rackKeyActive: isNocturne ? "#212630" : "#f8f6f0",
    rackKeyBorder: isNocturne ? "rgba(255, 255, 255, 0.13)" : "rgba(22, 22, 20, 0.17)",
    ink: baseInk,
    inkSecondary: isNocturne ? "#b0ada5" : "#4e4c46",
    inkMuted: isNocturne ? "#747169" : "#807c73",
    hairline: isNocturne ? "rgba(244, 241, 234, 0.10)" : "rgba(22, 22, 20, 0.11)",
    hairlineStrong: isNocturne ? "rgba(244, 241, 234, 0.24)" : "rgba(22, 22, 20, 0.25)",
    ruleHeavy: baseInk,
    ctaBg: baseInk,
    ctaInk: baseBg,
    accent,
    accentSoft: `rgba(${accentRgb[0]}, ${accentRgb[1]}, ${accentRgb[2]}, ${isNocturne ? 0.16 : 0.14})`,
    textOnAccent: resolveTextOnAccent(accent, baseBg, baseInk),
    onAir: isNocturne ? "#ea5444" : "#c73828",
    ambientRgb,
    ambientSecondaryRgb,
  };
}

export function applyStagePaletteToDocument(
  theme: StageThemeId,
  accentMode: StageAccentMode,
  coverPrimaryHex?: string | null,
): StagePaletteTokens {
  const p = resolveStagePalette(theme, accentMode, coverPrimaryHex);
  if (typeof document === "undefined") return p;
  const root = document.documentElement;
  root.setAttribute("data-canto-theme", theme);
  root.setAttribute("data-canto-accent-mode", accentMode);
  if (theme === "nocturne") {
    root.classList.add("dark");
  } else {
    root.classList.remove("dark");
  }
  root.style.setProperty("--canto-bg", p.bg);
  root.style.setProperty("--canto-bg-elevated", p.bgElevated);
  root.style.setProperty("--canto-surface", p.surface);
  root.style.setProperty("--canto-surface-hover", p.surfaceHover);
  root.style.setProperty("--canto-surface-1", p.bgElevated);
  root.style.setProperty("--canto-surface-2", theme === "nocturne" ? "#1c212c" : "#e9e4d8");
  root.style.setProperty("--canto-glass", p.glass);
  root.style.setProperty("--canto-glass-strong", p.glassStrong);
  root.style.setProperty("--canto-glass-border", p.glassBorder);
  root.style.setProperty("--canto-rack-bg", p.rackBg);
  root.style.setProperty("--canto-rack-surface", p.rackSurface);
  root.style.setProperty("--canto-rack-key", p.rackKey);
  root.style.setProperty("--canto-rack-key-active", p.rackKeyActive);
  root.style.setProperty("--canto-rack-key-border", p.rackKeyBorder);
  root.style.setProperty("--canto-ink", p.ink);
  root.style.setProperty("--canto-ink-primary", p.ink);
  root.style.setProperty("--canto-ink-secondary", p.inkSecondary);
  root.style.setProperty("--canto-ink-muted", p.inkMuted);
  root.style.setProperty("--canto-hairline", p.hairline);
  root.style.setProperty("--canto-hairline-strong", p.hairlineStrong);
  root.style.setProperty("--canto-rule-heavy", p.ruleHeavy);
  root.style.setProperty("--canto-cta-bg", p.ctaBg);
  root.style.setProperty("--canto-cta-ink", p.ctaInk);
  root.style.setProperty("--canto-accent", p.accent);
  root.style.setProperty("--canto-accent-soft", p.accentSoft);
  root.style.setProperty("--canto-text-on-accent", p.textOnAccent);
  root.style.setProperty("--canto-on-air", p.onAir);
  root.style.setProperty("--canto-ambient-rgb", p.ambientRgb);
  root.style.setProperty("--canto-ambient-secondary-rgb", p.ambientSecondaryRgb);
  return p;
}

interface StageThemeStore {
  theme: StageThemeId;
  accentMode: StageAccentMode;
  stageView: StageViewMode;
  queueStyle: QueueStyleMode;
  spotlightDim: boolean;
  spotlightStrength: number;
  coverAuraEnabled: boolean;
  setTheme: (next: StageThemeId) => void;
  setAccentMode: (next: StageAccentMode) => void;
  toggleAccentMode: () => void;
  setStageView: (next: StageViewMode) => void;
  toggleStageView: () => void;
  setQueueStyle: (next: QueueStyleMode) => void;
  toggleQueueStyle: () => void;
  setSpotlightDim: (next: boolean) => void;
  setSpotlightStrength: (next: number) => void;
  setCoverAuraEnabled: (next: boolean) => void;
}

const stageThemeMicroStore = createMicroStore<StageThemeStore>({
  theme: readStoredTheme(),
  accentMode: readStoredAccentMode(),
  stageView: readStoredStageView(),
  queueStyle: readStoredQueueStyle(),
  spotlightDim: readStoredBool(SPOTLIGHT_DIM_STORAGE_KEY, true),
  spotlightStrength: readStoredNumber(SPOTLIGHT_STRENGTH_STORAGE_KEY, 0.52, 0.15, 0.85),
  coverAuraEnabled: readStoredBool(COVER_AURA_STORAGE_KEY, true),
  setTheme: (next) => {
    stageThemeMicroStore.setState({ theme: next });
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // ignore
    }
  },
  setAccentMode: (next) => {
    stageThemeMicroStore.setState({ accentMode: next });
    try {
      window.localStorage.setItem(ACCENT_MODE_STORAGE_KEY, next);
    } catch {
      // ignore
    }
  },
  toggleAccentMode: () => {
    const cur = stageThemeMicroStore.getState().accentMode;
    const next: StageAccentMode = cur === "signature" ? "cover" : "signature";
    stageThemeMicroStore.setState({ accentMode: next });
    try {
      window.localStorage.setItem(ACCENT_MODE_STORAGE_KEY, next);
    } catch {
      // ignore
    }
  },
  setStageView: (next) => {
    stageThemeMicroStore.setState({ stageView: next });
    try {
      window.localStorage.setItem(STAGE_VIEW_STORAGE_KEY, next);
    } catch {
      // ignore
    }
  },
  toggleStageView: () => {
    const cur = stageThemeMicroStore.getState().stageView;
    const next: StageViewMode = cur === "cinema" ? "carousel" : "cinema";
    stageThemeMicroStore.setState({ stageView: next });
    try {
      window.localStorage.setItem(STAGE_VIEW_STORAGE_KEY, next);
    } catch {
      // ignore
    }
  },
  setQueueStyle: (next) => {
    stageThemeMicroStore.setState({ queueStyle: next });
    try {
      window.localStorage.setItem(QUEUE_STYLE_STORAGE_KEY, next);
    } catch {
      // ignore
    }
  },
  toggleQueueStyle: () => {
    const cur = stageThemeMicroStore.getState().queueStyle;
    const next: QueueStyleMode = cur === "spines" ? "posters" : "spines";
    stageThemeMicroStore.setState({ queueStyle: next });
    try {
      window.localStorage.setItem(QUEUE_STYLE_STORAGE_KEY, next);
    } catch {
      // ignore
    }
  },
  setSpotlightDim: (next) => {
    stageThemeMicroStore.setState({ spotlightDim: next });
    try {
      window.localStorage.setItem(SPOTLIGHT_DIM_STORAGE_KEY, String(next));
    } catch {
      // ignore
    }
  },
  setSpotlightStrength: (raw) => {
    const next = clamp(raw, 0.15, 0.85);
    stageThemeMicroStore.setState({ spotlightStrength: next });
    try {
      window.localStorage.setItem(SPOTLIGHT_STRENGTH_STORAGE_KEY, String(next));
    } catch {
      // ignore
    }
  },
  setCoverAuraEnabled: (next) => {
    stageThemeMicroStore.setState({ coverAuraEnabled: next });
    try {
      window.localStorage.setItem(COVER_AURA_STORAGE_KEY, String(next));
    } catch {
      // ignore
    }
  },
});

export function useStageThemeStore<S>(selector: (s: StageThemeStore) => S): S {
  return stageThemeMicroStore.useStore(selector);
}
useStageThemeStore.getState = stageThemeMicroStore.getState;

/**
 * M-07: Switch between Nocturne Dark (关灯) and Daylight Paper (开灯) with a radial
 * View-Transition light wave expanding from `(x, y)`.
 */
export function switchThemeWithRipple(
  nextTheme: StageThemeId,
  origin?: { x: number; y: number },
  allowRipple = true,
  coverPrimaryHex?: string | null,
): void {
  const store = useStageThemeStore.getState();
  if (store.theme === nextTheme) return;

  const commit = () => {
    store.setTheme(nextTheme);
    applyStagePaletteToDocument(
      nextTheme,
      useStageThemeStore.getState().accentMode,
      coverPrimaryHex,
    );
  };

  if (typeof document === "undefined" || !allowRipple) {
    commit();
    return;
  }

  const startVT = (
    document as Document & {
      startViewTransition?: (cb: () => void) => { ready: Promise<void>; finished: Promise<void> };
    }
  ).startViewTransition;

  if (typeof startVT !== "function") {
    commit();
    return;
  }

  const x = origin?.x ?? window.innerWidth - 72;
  const y = origin?.y ?? window.innerHeight - 48;
  const endRadius = Math.hypot(
    Math.max(x, window.innerWidth - x),
    Math.max(y, window.innerHeight - y),
  );

  const root = document.documentElement;
  root.setAttribute("data-theme-rippling", "true");
  try {
    const vt = startVT.call(document, commit);
    vt.ready
      .then(() => {
        document.documentElement.animate(
          {
            clipPath: [
              `circle(0px at ${x}px ${y}px)`,
              `circle(${Math.ceil(endRadius)}px at ${x}px ${y}px)`,
            ],
          },
          {
            duration: 580,
            easing: "cubic-bezier(0.22, 1, 0.36, 1)",
            pseudoElement: "::view-transition-new(root)",
          },
        );
      })
      .catch(() => {});
    vt.finished
      .finally(() => {
        root.removeAttribute("data-theme-rippling");
      })
      .catch(() => {});
  } catch {
    root.removeAttribute("data-theme-rippling");
    commit();
  }
}

if (typeof document !== "undefined" && !document.getElementById("remote-root")) {
  applyStagePaletteToDocument(readStoredTheme(), readStoredAccentMode(), null);
}
