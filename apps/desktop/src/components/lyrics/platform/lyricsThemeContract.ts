export const COUTURE_SUITE_THEME_IDS = [
  "nocturne",
  "morpho",
  "velvet_lace",
  "astral",
  "sakura",
  "cyber",
  "prism",
  "playbill",
  "pastel",
  "simple",
] as const;

export type CoutureSuiteThemeId = (typeof COUTURE_SUITE_THEME_IDS)[number];
export type CoutureShellThemeId = CoutureSuiteThemeId | "canvas";

export function isCoutureSuiteTheme(theme: string | undefined | null): theme is CoutureSuiteThemeId {
  const norm = (theme ?? "").trim().toLowerCase();
  return (COUTURE_SUITE_THEME_IDS as readonly string[]).includes(norm);
}

export interface CoutureLyricThemeManifest {
  id: CoutureShellThemeId;
  name: string;
  emblemLabel: string;
  polarity: "dark" | "light";
  assets: readonly string[];
}

export interface CoutureLyricShellProps {
  theme: CoutureShellThemeId;
  polarityOverride?: "dark" | "light";
  hideNativeFrameLine?: boolean;
  accentColor: string;
  secondaryColor: string;
  bgColor?: string;
  frameBorderColor?: string;
  colorMode?: "theme_native" | "cover_auto" | "custom" | string;
  coverPalette?: { primary: string; secondary: string } | null;
  bgOpacity: number;
  textOpacity?: number;
  showStageFrame?: boolean;
  frameOpacity?: number;
  showOrnaments?: boolean;
  ornamentScale?: number;
  showStageHeader?: boolean;
  stageTitle?: string;
  ambientMotionEnabled?: boolean;
  ornamentHueSync?: boolean;
  backdropBlur?: number;
  cornerRadius?: number;
  cardPadding: number;
  paddingCss?: string;
  enableAnimations: boolean;
  isLiveObs?: boolean;
  align: "left" | "center" | "right";
  mode?: "lyrics" | "board" | "danmaku_panel";
  orientation?: "portrait" | "handscroll" | "ribbon" | "landscape";
  layoutId?: string;
  stageMaskCssUrl?: string;
  externalSceneLayers?: React.ReactNode;
  className?: string;
  contentClassName?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}
