import {
  resolveDanmakuConfig,
  type BoardCoverShape,
  type BoardLayoutId,
  type BuiltinCantoThemeId,
  type CantoColorMode,
  type CantoThemeId,
  type DanmakuAssistantConfig,
  type DanmakuAvatarMode,
  type DanmakuLayoutId,
  type FxQualityTier,
  type OverlayConfig,
  type ResolvedDanmakuConfig,
  type ResolvedOverlayBoardConfig,
} from "../../types";

export type CantoThemeGroup = "couture";
export type CantoThemePolarity = "dark" | "light";

export type CantoFxMotif =
  | "star_minimal"
  | "cinema_ribbon"
  | "playbill_gold"
  | "crystal_prism"
  | "vinyl_ripple"
  | "firefly_comet"
  | "sakura_petals"
  | "cyber_sparks"
  | "pill_bubbles"
  | "custom_stardust"
  | "nocturne_notes"
  | "astral_eclipse"
  | "morpho_butterflies"
  | "velvet_ribbons"
  | "pastel_macarons";

export interface CantoThemeSuiteMeta {
  id: CantoThemeId;
  code: string;
  name: string;
  shortName: string;
  group: CantoThemeGroup;
  polarity: CantoThemePolarity;
  badge: string;
  desc: string;
  accent: string;
  secondary: string;
  defaultBgHex: string;
  isLightDefault: boolean;
  fxMotif: CantoFxMotif;
  /** Default CSS entrance animation keyframe suffix for Danmaku rows */
  danmakuMotion: string;
  /** Recommended color palette ID for custom grading & one-click suite sync */
  recommendedPaletteId: string;
}

/**
 * 10 Built-in Themes (7 Dark Styled + 2 Light Styled + 1 Minimalist Customizable `simple`),
 * unified across `01 点歌板`, `03 逐字歌词`, `07 弹幕姬`, and `一键套装`.
 */
export const CANTO_THEME_SUITES: readonly CantoThemeSuiteMeta[] = [
  {
    id: "nocturne",
    code: "C-01",
    name: "夜曲乐章",
    shortName: "夜曲乐章",
    group: "couture",
    polarity: "dark",
    badge: "",
    desc: "暗夜歌剧雕框、翼冠与五线谱音符",
    accent: "#d946ef",
    secondary: "#f0abfc",
    defaultBgHex: "#11071e",
    isLightDefault: false,
    fxMotif: "nocturne_notes",
    danmakuMotion: "nocturne-chord",
    recommendedPaletteId: "nocturne_opera",
  },
  {
    id: "morpho",
    code: "C-02",
    name: "星蝶浮光",
    shortName: "星蝶浮光",
    group: "couture",
    polarity: "dark",
    badge: "",
    desc: "暮紫尖拱花窗、蓝闪蝶与星月珠链",
    accent: "#c084fc",
    secondary: "#67e8f9",
    defaultBgHex: "#120f26",
    isLightDefault: false,
    fxMotif: "morpho_butterflies",
    danmakuMotion: "morpho-flutter",
    recommendedPaletteId: "violet_nebula",
  },
  {
    id: "velvet_lace",
    code: "C-03",
    name: "绒缎蕾丝",
    shortName: "绒缎蕾丝",
    group: "couture",
    polarity: "dark",
    badge: "",
    desc: "酒红菱格丝绒、蕾丝花边与缎带蝴蝶结",
    accent: "#fb7185",
    secondary: "#ffe4e6",
    defaultBgHex: "#1e0a14",
    isLightDefault: false,
    fxMotif: "velvet_ribbons",
    danmakuMotion: "ribbon-unroll",
    recommendedPaletteId: "velvet_berry",
  },
  {
    id: "astral",
    code: "C-04",
    name: "月蚀星图",
    shortName: "月蚀星图",
    group: "couture",
    polarity: "dark",
    badge: "",
    desc: "曜石切角星仪、日蚀星盘与月相轨道",
    accent: "#818cf8",
    secondary: "#e2e8f0",
    defaultBgHex: "#0a0d1a",
    isLightDefault: false,
    fxMotif: "astral_eclipse",
    danmakuMotion: "astral-orbit",
    recommendedPaletteId: "astral_silver",
  },
  {
    id: "sakura",
    code: "C-05",
    name: "宣纸花笺",
    shortName: "宣纸花笺",
    group: "couture",
    polarity: "dark",
    badge: "",
    desc: "暗梅描金画轴、工笔垂樱与朱砂印章",
    accent: "#f472b6",
    secondary: "#fde68a",
    defaultBgHex: "#230e19",
    isLightDefault: false,
    fxMotif: "sakura_petals",
    danmakuMotion: "ink-bloom",
    recommendedPaletteId: "sakura_milk",
  },
  {
    id: "cyber",
    code: "C-06",
    name: "赛博战术仪",
    shortName: "赛博战术",
    group: "couture",
    polarity: "dark",
    badge: "",
    desc: "切角战术视窗、扫描光束与霓虹标识",
    accent: "#22d3ee",
    secondary: "#f43f5e",
    defaultBgHex: "#060d1a",
    isLightDefault: false,
    fxMotif: "cyber_sparks",
    danmakuMotion: "cyber-decode",
    recommendedPaletteId: "cyber_neon",
  },
  {
    id: "prism",
    code: "C-07",
    name: "棱镜圣咏",
    shortName: "棱镜圣咏",
    group: "couture",
    polarity: "dark",
    badge: "",
    desc: "镂空几何蕾丝圆窗、晶体星云与缎带玫瑰",
    accent: "#818cf8",
    secondary: "#67e8f9",
    defaultBgHex: "#15163a",
    isLightDefault: false,
    fxMotif: "crystal_prism",
    danmakuMotion: "morpho-flutter",
    recommendedPaletteId: "astral_silver",
  },
  {
    id: "playbill",
    code: "C-08",
    name: "鎏金暖笺",
    shortName: "鎏金暖笺",
    group: "couture",
    polarity: "light",
    badge: "浅色",
    desc: "象牙暖白底板、古铜金角花与剧场流苏",
    accent: "#b8742a",
    secondary: "#8c1d3d",
    defaultBgHex: "#faf3e4",
    isLightDefault: true,
    fxMotif: "playbill_gold",
    danmakuMotion: "paper-unfold",
    recommendedPaletteId: "playbill_ink",
  },
  {
    id: "pastel",
    code: "C-09",
    name: "云朵茶会",
    shortName: "云朵茶会",
    group: "couture",
    polarity: "light",
    badge: "浅色",
    desc: "樱奶瓷白画框、糖霜蕾丝与深梅高对比字",
    accent: "#ec6fa4",
    secondary: "#60a5fa",
    defaultBgHex: "#fff6fa",
    isLightDefault: true,
    fxMotif: "pastel_macarons",
    danmakuMotion: "pill-pop",
    recommendedPaletteId: "pastel_tea",
  },
  {
    id: "simple",
    code: "C-10",
    name: "极简自定义",
    shortName: "极简自定义",
    group: "couture",
    polarity: "dark",
    badge: "可配色",
    desc: "无花哨装饰的极简风，支持自由定制全模块配色与圆角",
    accent: "#38bdf8",
    secondary: "#a78bfa",
    defaultBgHex: "#111520",
    isLightDefault: false,
    fxMotif: "star_minimal",
    danmakuMotion: "paper-unfold",
    recommendedPaletteId: "simple_dark_frost",
  },
] as const;

export interface SimpleThemeStarterPreset {
  id: string;
  name: string;
  polarity: "dark" | "light";
  bg_color: string;
  frame_border_color: string;
  card_bg_color: string;
  card_border_color: string;
  gift_card_bg_color: string;
  accent_color: string;
  accent_secondary_color: string;
  name_color: string;
  text_color: string;
  muted_color: string;
  unfilled_color: string;
  roma_color: string;
  stroke_color: string;
}

export const SIMPLE_THEME_STARTER_PRESETS: readonly SimpleThemeStarterPreset[] = [
  {
    id: "simple_dark_frost",
    name: "暗夜磨砂",
    polarity: "dark",
    bg_color: "#111520",
    frame_border_color: "#334155",
    card_bg_color: "#1b2234",
    card_border_color: "#334155",
    gift_card_bg_color: "#1e293b",
    accent_color: "#38bdf8",
    accent_secondary_color: "#a78bfa",
    name_color: "#93c5fd",
    text_color: "#f8fafc",
    muted_color: "#94a3b8",
    unfilled_color: "#cbd5e1",
    roma_color: "#7dd3fc",
    stroke_color: "#090d16",
  },
  {
    id: "simple_paper_white",
    name: "纯白极简",
    polarity: "light",
    bg_color: "#ffffff",
    frame_border_color: "#cbd5e1",
    card_bg_color: "#f4f6fa",
    card_border_color: "#dde3ee",
    gift_card_bg_color: "#eef4ff",
    accent_color: "#2563eb",
    accent_secondary_color: "#7c3aed",
    name_color: "#1d4ed8",
    text_color: "#1e293b",
    muted_color: "#64748b",
    unfilled_color: "#64748b",
    roma_color: "#2563eb",
    stroke_color: "#ffffff",
  },
  {
    id: "simple_milk_pink",
    name: "奶雾柔粉",
    polarity: "light",
    bg_color: "#fff7fa",
    frame_border_color: "#f9a8d4",
    card_bg_color: "#ffffff",
    card_border_color: "#fbcfe8",
    gift_card_bg_color: "#fdf2f8",
    accent_color: "#db2777",
    accent_secondary_color: "#8b5cf6",
    name_color: "#be185d",
    text_color: "#3b1d2e",
    muted_color: "#865872",
    unfilled_color: "#8b5e76",
    roma_color: "#db2777",
    stroke_color: "#fff7fa",
  },
  {
    id: "simple_void_black",
    name: "深空纯黑",
    polarity: "dark",
    bg_color: "#090b10",
    frame_border_color: "#27272a",
    card_bg_color: "#141824",
    card_border_color: "#2e3446",
    gift_card_bg_color: "#1d1a30",
    accent_color: "#a78bfa",
    accent_secondary_color: "#38bdf8",
    name_color: "#c4b5fd",
    text_color: "#f1f5f9",
    muted_color: "#94a3b8",
    unfilled_color: "#cbd5e1",
    roma_color: "#c4b5fd",
    stroke_color: "#000000",
  },
] as const;

export interface CantoColorPalette {
  id: string;
  name: string;
  accent_color: string;
  accent_secondary_color: string;
  unfilled_color: string;
  text_color: string;
  muted_color: string;
  roma_color: string;
  stroke_color: string;
}

export const CANTO_COLOR_PALETTES: readonly CantoColorPalette[] = [
  {
    id: "nocturne_opera",
    name: "夜曲玫紫",
    accent_color: "#d946ef",
    accent_secondary_color: "#e9d5ff",
    unfilled_color: "#d8c7e8",
    text_color: "#faf5ff",
    muted_color: "#d8b4fe",
    roma_color: "#f0abfc",
    stroke_color: "#15051f",
  },
  {
    id: "violet_nebula",
    name: "星蝶暮紫",
    accent_color: "#c084fc",
    accent_secondary_color: "#67e8f9",
    unfilled_color: "#d4c8ee",
    text_color: "#f5f3ff",
    muted_color: "#c4b5fd",
    roma_color: "#d8b4fe",
    stroke_color: "#120726",
  },
  {
    id: "velvet_berry",
    name: "绯丝暖莓",
    accent_color: "#fb7185",
    accent_secondary_color: "#ffe4e6",
    unfilled_color: "#f3d4dc",
    text_color: "#fff5f7",
    muted_color: "#fda4af",
    roma_color: "#fecdd3",
    stroke_color: "#220812",
  },
  {
    id: "astral_silver",
    name: "月蚀冷银",
    accent_color: "#818cf8",
    accent_secondary_color: "#e2e8f0",
    unfilled_color: "#cbd5e1",
    text_color: "#f8fafc",
    muted_color: "#94a3b8",
    roma_color: "#c7d2fe",
    stroke_color: "#070912",
  },
  {
    id: "sakura_milk",
    name: "樱花糖霜",
    accent_color: "#ff8fb8",
    accent_secondary_color: "#fde68a",
    unfilled_color: "#ebd3dc",
    text_color: "#fff7fa",
    muted_color: "#f9a8d4",
    roma_color: "#ffb8d2",
    stroke_color: "#2a0c1b",
  },
  {
    id: "cyber_neon",
    name: "霓虹电青",
    accent_color: "#22d3ee",
    accent_secondary_color: "#f43f5e",
    unfilled_color: "#b7d3e0",
    text_color: "#ecfeff",
    muted_color: "#67e8f9",
    roma_color: "#67e8f9",
    stroke_color: "#030b14",
  },
  {
    id: "champagne_gold",
    name: "香槟流金",
    accent_color: "#f5b95f",
    accent_secondary_color: "#fff3d1",
    unfilled_color: "#d6d0c4",
    text_color: "#ffffff",
    muted_color: "#cbd5e1",
    roma_color: "#f5cf8e",
    stroke_color: "#000000",
  },
  {
    id: "morpho_ice",
    name: "蓝闪冰晶",
    accent_color: "#57b7ff",
    accent_secondary_color: "#e6f6ff",
    unfilled_color: "#c5d8ec",
    text_color: "#f0f9ff",
    muted_color: "#bae6fd",
    roma_color: "#93d5ff",
    stroke_color: "#041428",
  },
  {
    id: "playbill_ink",
    name: "暖笺鎏金",
    accent_color: "#b8742a",
    accent_secondary_color: "#8c1d3d",
    unfilled_color: "#8a7560",
    text_color: "#231914",
    muted_color: "#6e5a49",
    roma_color: "#9a5d22",
    stroke_color: "#faf3e4",
  },
  {
    id: "pastel_tea",
    name: "云朵莓瓷",
    accent_color: "#ec6fa4",
    accent_secondary_color: "#60a5fa",
    unfilled_color: "#9a7e9e",
    text_color: "#2e1936",
    muted_color: "#6f4e7a",
    roma_color: "#c04b82",
    stroke_color: "#fff6fa",
  },
] as const;

export interface BoardLayoutPresetMeta {
  id: BoardLayoutId;
  code: string;
  name: string;
  badge: string;
  desc: string;
  accent: string;
}

export const BOARD_LAYOUT_PRESETS: readonly BoardLayoutPresetMeta[] = [
  {
    id: "orbital_timeline",
    code: "BRD-01",
    name: "标准主舞台",
    badge: "原厂纵轨",
    desc: "完整主题点歌主舱 + 饰件 + 纵轨待播席",
    accent: "#d946ef",
  },
  {
    id: "card_bento",
    code: "BRD-02",
    name: "经典浮雕卡",
    badge: "卡片",
    desc: "大气顶栏 + 封面焦点卡片 + 层次感待播条，百搭任意直播间",
    accent: "#93c5fd",
  },
  {
    id: "turntable_deck",
    code: "BRD-03",
    name: "双栏黑胶台",
    badge: "机械双栏",
    desc: "左栏 33⅓ 转速唱盘 + 联动 S 型机械唱臂，右栏 A1/A2 唱片套",
    accent: "#fb923c",
  },
  {
    id: "broadcast_bar",
    code: "BRD-04",
    name: "演播底栏带",
    badge: "超窄横条",
    desc: "360° 环形进度封面 + 微型波形 + 横向胶囊队列，游戏不挡屏",
    accent: "#38bdf8",
  },
  {
    id: "tactical_hud",
    code: "BRD-05",
    name: "战术示波仪",
    badge: "机甲仪表",
    desc: "内置实时示波器 + 准星封面 + 24 格 LED 进度矩阵与编号队列",
    accent: "#22d3ee",
  },
  {
    id: "editorial_scroll",
    code: "BRD-06",
    name: "竖印诗笺轴",
    badge: "国风立轴",
    desc: "左栏竖排书法题头 + 朱红印章 + 月洞窗圆封面 + 传统点线节目单",
    accent: "#f472b6",
  },
] as const;

export type DanmakuLayoutOrientation = "portrait" | "handscroll" | "ribbon";

export interface DanmakuLayoutPresetMeta {
  id: import("../../types").CanonicalDanmakuLayoutId;
  code: string;
  name: string;
  badge: string;
  desc: string;
  accent: string;
  orientation: DanmakuLayoutOrientation;
  recommendedSize: { w: number; h: number };
}

export const DANMAKU_LAYOUT_PRESETS: readonly DanmakuLayoutPresetMeta[] = [
  {
    id: "signature",
    code: "DM-01",
    name: "标准剧场",
    badge: "标准",
    desc: "完整呈现主题外框、名牌与礼物/SC/上舰专属卡片",
    accent: "#d946ef",
    orientation: "portrait",
    recommendedSize: { w: 480, h: 720 },
  },
  {
    id: "spotlight_split",
    code: "DM-02",
    name: "荣光双区台",
    badge: "神龛双舱",
    desc: "上舱常驻付费 / SC 荣光焦点展台 + 雕花横梁 + 下舱实时弹幕席",
    accent: "#f5b95f",
    orientation: "portrait",
    recommendedSize: { w: 480, h: 740 },
  },
  {
    id: "duet_dialog",
    code: "DM-03",
    name: "交错对谈台",
    badge: "左右双轨",
    desc: "普通观众左轨外置头像气泡 ↔ 大航海 / 主播 / 回复右轨流光应答",
    accent: "#67e8f9",
    orientation: "portrait",
    recommendedSize: { w: 480, h: 720 },
  },
  {
    id: "depth_cascade",
    code: "DM-04",
    name: "景深追光流",
    badge: "3D景深",
    desc: "底部最新弹幕 1.04× 聚光主焦 + 上方 5 阶 Z 轴透视退远与柔和光束",
    accent: "#c084fc",
    orientation: "portrait",
    recommendedSize: { w: 480, h: 720 },
  },
  {
    id: "vertical_scroll",
    code: "DM-05",
    name: "竖排诗笺卷",
    badge: "真竖排卷",
    desc: "90° 真竖排纵书手卷（从右向左展开）+ 竖向牙牌名签与立式圣旨",
    accent: "#fda4af",
    orientation: "handscroll",
    recommendedSize: { w: 720, h: 460 },
  },
  {
    id: "orbital_compact",
    code: "DM-07",
    name: "星轨战术轴",
    badge: "双倍高密",
    desc: "贯穿发光星轨时间脊（◉→○）+ 单行遥测密排矩阵 + 侧挂告警模块",
    accent: "#34d399",
    orientation: "portrait",
    recommendedSize: { w: 460, h: 720 },
  },
  {
    id: "floating_stream",
    code: "DM-08",
    name: "无框悬浮流",
    badge: "无框",
    desc: "零外框零底盒纯透明空气感 + 轮廓描边与身份徽标",
    accent: "#fb923c",
    orientation: "portrait",
    recommendedSize: { w: 460, h: 720 },
  },
] as const;

export function canonicalizeDanmakuLayoutId(
  raw: string | undefined | null,
): import("../../types").CanonicalDanmakuLayoutId {
  const norm = (raw ?? "").trim().toLowerCase();
  switch (norm) {
    case "spotlight_split":
      return "spotlight_split";
    case "duet_dialog":
    case "bubble":
      return "duet_dialog";
    case "depth_cascade":
      return "depth_cascade";
    case "vertical_scroll":
      return "vertical_scroll";
    case "orbital_compact":
    case "compact":
      return "orbital_compact";
    case "floating_stream":
    case "stream":
      return "floating_stream";
    case "broadcast_ribbon":
    case "signature":
    case "card":
    default:
      return "signature";
  }
}

export function getDanmakuLayoutMeta(
  raw: string | undefined | null,
): DanmakuLayoutPresetMeta {
  const canonical = canonicalizeDanmakuLayoutId(raw);
  return (
    DANMAKU_LAYOUT_PRESETS.find((p) => p.id === canonical) ??
    DANMAKU_LAYOUT_PRESETS[0]
  );
}

const CANONICAL_DANMAKU_SIZES: readonly [number, number][] = [
  [480, 720],
  [420, 640],
  [540, 960],
  [480, 740],
  [720, 460],
  [460, 720],
];

export function isCanonicalDanmakuPresetSize(w: number, h: number): boolean {
  return CANONICAL_DANMAKU_SIZES.some(([pw, ph]) => pw === w && ph === h);
}

export function isExternalCantoThemeId(id: string | undefined | null): id is `ext:${string}` {
  const norm = (id ?? "").trim().toLowerCase();
  return /^ext:[a-z0-9][a-z0-9_-]{1,47}$/.test(norm);
}

export const VALID_CANTO_THEMES = new Set<string>(CANTO_THEME_SUITES.map((t) => t.id));

/**
 * Losslessly migrates retired legacy CSS skin IDs (`transparent`, `stage_ribbon`, `glass`,
 * `vinyl`, `firefly`, `pill`, `custom_card`, `bar`, `vtuber_pastel`) to the 8 High-Couture suites
 * while preserving `ext:<pack_id>` external theme IDs untouched.
 */
export function normalizeCantoThemeId(
  raw?: string | null,
  fallback: BuiltinCantoThemeId = "nocturne",
): CantoThemeId {
  const norm = (raw ?? "").trim().toLowerCase();
  if (norm === "ext:canto-prism-cathedral") return "prism";
  if (VALID_CANTO_THEMES.has(norm)) return norm as BuiltinCantoThemeId;
  if (isExternalCantoThemeId(norm)) return norm;
  switch (norm) {
    case "transparent":
      return "morpho";
    case "pill":
    case "vtuber_pastel":
      return "pastel";
    case "stage_ribbon":
    case "glass":
    case "bar":
      return "astral";
    case "vinyl":
      return "velvet_lace";
    case "firefly":
      return "nocturne";
    case "custom_card":
      return "simple";
    default:
      return fallback;
  }
}

let externalThemeMetaResolver: ((extThemeId: string) => CantoThemeSuiteMeta | undefined) | null =
  null;

export function registerExternalThemeMetaResolver(
  resolver: ((extThemeId: string) => CantoThemeSuiteMeta | undefined) | null,
): void {
  externalThemeMetaResolver = resolver;
}

export function getThemeSuiteMeta(id: string | undefined | null): CantoThemeSuiteMeta {
  const canonical = normalizeCantoThemeId(id, "nocturne");
  if (isExternalCantoThemeId(canonical) && externalThemeMetaResolver) {
    const extMeta = externalThemeMetaResolver(canonical);
    if (extMeta) return extMeta;
  }
  return (
    CANTO_THEME_SUITES.find((t) => t.id === canonical) ??
    CANTO_THEME_SUITES[0]
  );
}

export function hexToRgbTuple(hex: string): [number, number, number] | null {
  const clean = (hex || "").replace("#", "").trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b];
  } else if (clean.length >= 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b];
  }
  return null;
}

export function hexToHueDeg(hex: string): number | null {
  const rgb = hexToRgbTuple(hex);
  if (!rgb) return null;
  const r = rgb[0] / 255;
  const g = rgb[1] / 255;
  const b = rgb[2] / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (delta < 0.001) return 0;
  let h = 0;
  if (max === r) h = ((g - b) / delta) % 6;
  else if (max === g) h = (b - r) / delta + 2;
  else h = (r - g) / delta + 4;
  return ((h * 60) % 360 + 360) % 360;
}

export function themeRgba(hex: string, alpha: number, fallbackRgb = "12, 16, 32"): string {
  const rgb = hexToRgbTuple(hex);
  const clamped = Math.max(0, Math.min(1, Number.isFinite(alpha) ? alpha : 1));
  if (!rgb) return `rgba(${fallbackRgb}, ${clamped.toFixed(3)})`;
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${clamped.toFixed(3)})`;
}

/**
 * WCAG perceptual relative luminance (`0.0` black .. `1.0` white).
 */
export function computeRelativeLuminance(hex: string): number {
  const rgb = hexToRgbTuple(hex);
  if (!rgb) return 0.08;
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(rgb[0]) + 0.7152 * toLinear(rgb[1]) + 0.0722 * toLinear(rgb[2]);
}

export function normalizeCantoColorMode(raw?: string | null): CantoColorMode {
  const norm = (raw ?? "").trim().toLowerCase();
  if (norm === "cover_auto") return "cover_auto";
  if (norm === "custom") return "custom";
  return "theme_native";
}

export interface CoutureColorVarsResult {
  colorMode: CantoColorMode;
  accent: string;
  secondary: string;
  bgTintHex: string;
  ornamentFilter: string;
  cssVars: Record<string, string>;
}

/**
 * 3-Mode Couture Color Engine (`theme_native` | `cover_auto` | `custom`) + optional
 * `ornament_hue_sync` for all 3 live sources (`01 点歌板` · `03 逐字歌词` · `07 弹幕姬`).
 *
 * - `theme_native` (default): 100% pure studio-authored Couture palette & untouched `@2x` illustrations.
 * - `cover_auto`: harmonizes accent & secondary with OKLab cover palette.
 * - `custom`: applies user palette / per-slot colors; optional gentle `hue-rotate()` on ornaments.
 */
export function isSimpleCustomizableTheme(theme: string | undefined | null): boolean {
  return normalizeCantoThemeId(theme, "nocturne") === "simple";
}

export function resolveCoutureColorVars(input: {
  theme: CantoThemeId | string;
  colorMode?: CantoColorMode | string;
  accentColor?: string;
  secondaryColor?: string;
  bgColor?: string;
  coverPalette?: { primary: string; secondary: string } | null;
  ornamentHueSync?: boolean;
}): CoutureColorVarsResult {
  const meta = getThemeSuiteMeta(input.theme);
  const isSimple = meta.id === "simple";
  // Styled themes & external workshop packs strictly render with native palettes;
  // only the minimalist `simple` theme applies user color overrides.
  const mode: CantoColorMode = isSimple ? "custom" : "theme_native";
  let accent = meta.accent;
  let secondary = meta.secondary;
  let bgTintHex = meta.defaultBgHex;

  if (mode === "custom") {
    accent = (input.accentColor || "").trim() || meta.accent;
    secondary = (input.secondaryColor || "").trim() || meta.secondary;
    if ((input.bgColor || "").trim() && hexToRgbTuple(input.bgColor!)) {
      bgTintHex = input.bgColor!.trim();
    }
  }

  const ornamentFilter = "none";

  return {
    colorMode: mode,
    accent,
    secondary,
    bgTintHex,
    ornamentFilter,
    cssVars: {
      "--couture-accent": accent,
      "--couture-secondary": secondary,
      "--couture-accent-24": themeRgba(accent, 0.24),
      "--couture-accent-42": themeRgba(accent, 0.42),
      "--couture-accent-78": themeRgba(accent, 0.78),
      "--couture-secondary-36": themeRgba(secondary, 0.36),
      "--couture-bg-tint": bgTintHex,
      "--couture-bg-tint-94": themeRgba(bgTintHex, 0.94),
      "--couture-ornament-filter": ornamentFilter,
    },
  };
}

/**
 * Determine whether the effective backdrop surface is visually light (requiring dark ink text).
 * - Custom `bgColor` (when `colorMode === "custom"` or explicitly provided) overrides default polarity via luminance.
 */
export function isLightSurface(
  theme: CantoThemeId | string,
  bgColor?: string | null,
  _colorMode?: CantoColorMode | string,
): boolean {
  const raw = (theme ?? "").trim().toLowerCase();
  if (raw === "transparent") return false;
  const meta = getThemeSuiteMeta(theme);
  const trimmedBg = (bgColor ?? "").trim();
  if (meta.id === "simple" && trimmedBg && hexToRgbTuple(trimmedBg)) {
    return computeRelativeLuminance(trimmedBg) > 0.44;
  }
  return meta.isLightDefault;
}

export interface CantoSurfaceTokens {
  theme: CantoThemeId;
  meta: CantoThemeSuiteMeta;
  colorMode: CantoColorMode;
  isLight: boolean;
  isTransparent: boolean;
  accent: string;
  secondary: string;
  bgBaseHex: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  strokeColor: string;
  innerCardBg: string;
  innerCardBgStrong: string;
  innerCardBorder: string;
  innerCardBorderStrong: string;
  dividerColor: string;
  pillBg: string;
  pillText: string;
  badgeNeutralBg: string;
  badgeNeutralText: string;
  textShadowCss: string;
  textStrokeCss: string | undefined;
}

export interface ResolveSurfaceTokensInput {
  theme: CantoThemeId | string;
  accentColor?: string;
  secondaryColor?: string;
  textColor?: string;
  mutedColor?: string;
  strokeColor?: string;
  bgColor?: string;
  frameBorderColor?: string;
  cardBgColor?: string;
  cardBorderColor?: string;
  bgOpacity?: number;
  cardBgOpacity?: number;
  strokeWidth?: number;
  textShadowStrength?: number;
  /** Optional cover-extracted palette when `color_mode === "cover_auto"` */
  coverPalette?: { primary: string; secondary: string } | null;
  colorMode?: CantoColorMode | string;
}

export function buildTextShadowCss(
  strokeWidth: number,
  strokeColor: string,
  shadowStrength: number,
  isLight: boolean,
  transparentSurface: boolean,
): string {
  const parts: string[] = [];
  const sw = Math.max(0, Math.min(4, Number.isFinite(strokeWidth) ? strokeWidth : 0));

  if (sw > 0.05) {
    const sc = strokeColor || (isLight ? "#faf3e4" : "#000000");
    const r = Math.min(4.0, sw);
    const d = Math.max(0.7, r * 0.78);
    parts.push(
      `0 ${r.toFixed(1)}px 0 ${sc}`,
      `0 -${r.toFixed(1)}px 0 ${sc}`,
      `${r.toFixed(1)}px 0 0 ${sc}`,
      `-${r.toFixed(1)}px 0 0 ${sc}`,
      `${d.toFixed(1)}px ${d.toFixed(1)}px 0 ${sc}`,
      `-${d.toFixed(1)}px ${d.toFixed(1)}px 0 ${sc}`,
      `${d.toFixed(1)}px -${d.toFixed(1)}px 0 ${sc}`,
      `-${d.toFixed(1)}px -${d.toFixed(1)}px 0 ${sc}`,
    );
  }

  const strength = Math.max(0, Math.min(1.5, Number.isFinite(shadowStrength) ? shadowStrength : 0.5));
  if (strength > 0.02) {
    if (isLight && !transparentSurface) {
      parts.push(`0 1px 0 rgba(255, 255, 255, ${(0.55 * Math.min(1, strength)).toFixed(2)})`);
      if (strength > 0.5) {
        parts.push(
          `0 2px ${Math.round(4 + 5 * strength)}px rgba(20, 14, 10, ${(0.18 * (strength - 0.35)).toFixed(2)})`,
        );
      }
    } else {
      const a1 = Math.min(0.95, (transparentSurface ? 0.88 : 0.62) * strength);
      const a2 = Math.min(0.85, (transparentSurface ? 0.68 : 0.38) * strength);
      parts.push(
        `0 1px 2px rgba(0, 0, 0, ${a1.toFixed(2)})`,
        `0 2px ${Math.round(6 + 7 * strength)}px rgba(0, 0, 0, ${a2.toFixed(2)})`,
      );
    }
  }
  return parts.length > 0 ? parts.join(", ") : "none";
}

export function resolveCantoSurfaceTokens(input: ResolveSurfaceTokensInput): CantoSurfaceTokens {
  const meta = getThemeSuiteMeta(input.theme);
  const bgOpacity = typeof input.bgOpacity === "number" && Number.isFinite(input.bgOpacity) ? input.bgOpacity : 0.85;
  const isTransparent = (input.theme ?? "").trim().toLowerCase() === "transparent" || bgOpacity <= 0.03;
  const colorVars = resolveCoutureColorVars({
    theme: input.theme,
    colorMode: input.colorMode,
    accentColor: input.accentColor,
    secondaryColor: input.secondaryColor,
    bgColor: input.bgColor,
    coverPalette: input.coverPalette,
  });
  const isLight = isTransparent
    ? false
    : isLightSurface(input.theme, input.bgColor, colorVars.colorMode);

  const accent = colorVars.accent;
  const secondary = colorVars.secondary;
  const bgBaseHex = colorVars.bgTintHex;

  // Respect explicit user text_color in `custom` mode unless unreadable on active surface
  const rawText = colorVars.colorMode === "custom" ? (input.textColor || "").trim() : "";
  const rawTextLum = rawText && hexToRgbTuple(rawText) ? computeRelativeLuminance(rawText) : null;
  const isRawTextUnreadable =
    rawTextLum !== null && ((!isLight && rawTextLum < 0.24) || (isLight && rawTextLum > 0.68));
  const textPrimary =
    rawText && !isRawTextUnreadable
      ? rawText
      : isLight
        ? meta.id === "pastel"
          ? "#2e1936"
          : "#231914"
        : meta.id === "sakura"
          ? "#fdf2f5"
          : meta.id === "velvet_lace"
            ? "#fff5f7"
            : "#f8fafc";

  const textSecondary = isLight
    ? meta.id === "pastel"
      ? "rgba(58, 34, 68, 0.88)"
      : "rgba(44, 32, 24, 0.88)"
    : isTransparent
      ? "#f1f5f9"
      : "rgba(241, 245, 249, 0.90)";

  const rawMuted = colorVars.colorMode === "custom" ? (input.mutedColor || "").trim() : "";
  const rawMutedLum =
    rawMuted && hexToRgbTuple(rawMuted) ? computeRelativeLuminance(rawMuted) : null;
  const isRawMutedUnreadable =
    rawMutedLum !== null && ((!isLight && rawMutedLum < 0.16) || (isLight && rawMutedLum > 0.72));
  const textMuted =
    rawMuted && !isRawMutedUnreadable
      ? rawMuted
      : isLight
        ? meta.id === "pastel"
          ? "rgba(104, 66, 118, 0.88)"
          : "rgba(88, 66, 48, 0.88)"
        : isTransparent
          ? "#e2e8f0"
          : "rgba(210, 220, 234, 0.84)";

  const strokeColor =
    (input.strokeColor || "").trim() || (isLight ? (meta.id === "pastel" ? "#fff6fa" : "#faf3e4") : "#000000");

  const innerScale = isTransparent ? 0 : Math.max(0.18, Math.min(1, bgOpacity));
  const hasExplicitCardAlpha =
    typeof input.cardBgOpacity === "number" && Number.isFinite(input.cardBgOpacity);
  const cardAlpha = hasExplicitCardAlpha
    ? Math.max(0, Math.min(1, input.cardBgOpacity!))
    : innerScale;
  const cardTransparent = cardAlpha <= 0.01;
  const customCardBg =
    colorVars.colorMode === "custom" && (input.cardBgColor || "").trim() && hexToRgbTuple(input.cardBgColor!)
      ? cardTransparent
        ? "transparent"
        : themeRgba(input.cardBgColor!.trim(), cardAlpha)
      : null;
  const customCardBorder =
    colorVars.colorMode === "custom" &&
    (input.cardBorderColor || "").trim() &&
    hexToRgbTuple(input.cardBorderColor!)
      ? cardTransparent
        ? "transparent"
        : themeRgba(input.cardBorderColor!.trim(), Math.max(0.18, cardAlpha))
      : null;
  const innerCardBg = customCardBg
    ? customCardBg
    : cardTransparent
      ? "transparent"
      : isLight
        ? `rgba(255, 255, 255, ${(0.82 * cardAlpha).toFixed(3)})`
        : `rgba(18, 22, 38, ${(0.62 * cardAlpha).toFixed(3)})`;
  const innerCardBgStrong = cardTransparent
    ? "transparent"
    : customCardBg
      ? themeRgba(accent, 0.22 * cardAlpha)
      : themeRgba(accent, (isLight ? 0.2 : 0.24) * cardAlpha);

  const innerCardBorder = customCardBorder
    ? customCardBorder
    : cardTransparent
      ? "transparent"
      : isLight
        ? `rgba(42, 33, 25, ${(0.22 * cardAlpha).toFixed(3)})`
        : `rgba(255, 255, 255, ${(0.2 * cardAlpha).toFixed(3)})`;
  const innerCardBorderStrong = cardTransparent
    ? themeRgba(accent, 0.32)
    : themeRgba(accent, (isLight ? 0.56 : 0.52) * Math.max(0.25, cardAlpha));

  const dividerColor = isTransparent
    ? themeRgba(accent, 0.34)
    : isLight
      ? "rgba(42, 33, 25, 0.16)"
      : "rgba(255, 255, 255, 0.14)";

  const accentLum = computeRelativeLuminance(accent);
  const pillBg = accent;
  const pillText = accentLum > 0.48 ? "#14110f" : "#ffffff";

  const badgeNeutralBg = isTransparent
    ? "rgba(8, 10, 18, 0.58)"
    : isLight
      ? "rgba(42, 33, 25, 0.08)"
      : "rgba(255, 255, 255, 0.09)";
  const badgeNeutralText = isLight ? "#3a2e23" : "rgba(241, 245, 249, 0.9)";

  const sw = Math.max(0, Math.min(4, input.strokeWidth ?? 0));
  const textShadowCss = buildTextShadowCss(
    sw,
    strokeColor,
    input.textShadowStrength ?? 0.5,
    isLight,
    isTransparent,
  );
  const textStrokeCss = sw > 0.05 ? `${(sw * 0.9).toFixed(2)}px ${strokeColor}` : undefined;

  return {
    theme: meta.id,
    meta,
    colorMode: colorVars.colorMode,
    isLight,
    isTransparent,
    accent,
    secondary,
    bgBaseHex,
    textPrimary,
    textSecondary,
    textMuted,
    strokeColor,
    innerCardBg,
    innerCardBgStrong,
    innerCardBorder,
    innerCardBorderStrong,
    dividerColor,
    pillBg,
    pillText,
    badgeNeutralBg,
    badgeNeutralText,
    textShadowCss,
    textStrokeCss,
  };
}

/**
 * Computes an exact aspect-ratio-aware inscribed rotation + scale CSS transform so a tilted
 * stage (whether portrait 480×720, handscroll 720×460, or ultra-wide ribbon 960×240) NEVER clips
 * any corner ornament against its `overflow: hidden` canvas. Returns `undefined` at 0° for crisp
 * pixel-aligned rendering without subpixel resampling.
 */
export function computeSafeTiltTransform(
  tiltDeg: number,
  width: number,
  height: number,
): string | undefined {
  if (!Number.isFinite(tiltDeg) || Math.abs(tiltDeg) < 0.05) return undefined;
  const deg = Math.max(-6, Math.min(6, Math.round(tiltDeg * 100) / 100));
  const w = Math.max(160, Number.isFinite(width) ? width : 480);
  const h = Math.max(160, Number.isFinite(height) ? height : 720);
  const rad = (Math.abs(deg) * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const scaleX = (w - 4) / (w * c + h * s);
  const scaleY = (h - 4) / (w * s + h * c);
  const fitScale = Math.max(0.68, Math.min(1, scaleX, scaleY));
  return `rotate(${deg.toFixed(2)}deg) scale(${fitScale.toFixed(4)})`;
}

export function normalizeFxQuality(raw?: string | null): FxQualityTier {
  const norm = (raw ?? "").trim().toLowerCase();
  if (norm === "reduced" || norm === "minimal" || norm === "full") return norm;
  return "full";
}

function normalizeBoardCoverShape(raw?: string | null): BoardCoverShape {
  const norm = (raw ?? "").trim().toLowerCase();
  if (norm === "disc" || norm === "rounded" || norm === "chamfer") return norm;
  return "theme";
}

function normalizeDanmakuAvatarMode(
  rawMode?: string | null,
  showAvatar?: boolean,
): DanmakuAvatarMode {
  const norm = (rawMode ?? "").trim().toLowerCase();
  if (norm === "theme" || norm === "always" || norm === "hidden") return norm;
  return showAvatar === false ? "hidden" : "theme";
}

/**
 * Explicit lossless legacy migration & bounds normalization for Song Board (`01 点歌板`).
 * Kept in `cantoThemeSuites.ts` (outside `types.ts`) so `remote.html` stays strictly <= 380 KB.
 */
export function resolveOverlayBoardConfig(
  overlay: Partial<OverlayConfig> | null | undefined,
): ResolvedOverlayBoardConfig {
  const rawTheme = (overlay?.theme ?? "").trim().toLowerCase();
  const rawLayout = (overlay?.board_layout ?? "").trim().toLowerCase();
  const wasTransparent = rawTheme === "transparent";
  const wasCustomCard = rawTheme === "custom_card";

  let board_layout: BoardLayoutId = "orbital_timeline";
  if (!rawLayout) {
    switch (rawTheme) {
      case "glass":
        board_layout = "card_bento";
        break;
      case "vinyl":
        board_layout = "turntable_deck";
        break;
      case "bar":
        board_layout = "broadcast_bar";
        break;
      case "cyber":
        board_layout = "tactical_hud";
        break;
      case "sakura":
        board_layout = "editorial_scroll";
        break;
      default:
        board_layout = "orbital_timeline";
        break;
    }
  } else {
    switch (rawLayout) {
      case "card_bento":
      case "orbital_timeline":
      case "turntable_deck":
      case "broadcast_bar":
      case "tactical_hud":
      case "editorial_scroll":
        board_layout = rawLayout;
        break;
      default:
        board_layout = "orbital_timeline";
        break;
    }
  }

  const theme = normalizeCantoThemeId(rawTheme, "nocturne");
  const legacyOpacity =
    typeof overlay?.opacity === "number" && Number.isFinite(overlay.opacity)
      ? overlay.opacity
      : 0.92;
  const bgOpacity = wasTransparent
    ? 0
    : typeof overlay?.bg_opacity === "number" && Number.isFinite(overlay.bg_opacity)
      ? Math.max(0, Math.min(1, overlay.bg_opacity))
      : Math.max(0, Math.min(1, legacyOpacity));
  const showStageFrame =
    typeof overlay?.show_stage_frame === "boolean"
      ? overlay.show_stage_frame
      : !wasTransparent;
  const textOpacity =
    typeof overlay?.text_opacity === "number" && Number.isFinite(overlay.text_opacity)
      ? Math.max(0.2, Math.min(1, overlay.text_opacity))
      : 1.0;

  return {
    board_layout,
    theme,
    color_mode: theme === "simple" || wasCustomCard ? "custom" : "theme_native",
    accent_color: overlay?.accent_color || "#38bdf8",
    accent_secondary_color: overlay?.accent_secondary_color || "",
    text_color: overlay?.text_color || "",
    muted_text_color: overlay?.muted_text_color || "",
    stroke_color: overlay?.stroke_color || "#000000",
    bg_color: overlay?.bg_color || "",
    frame_border_color: overlay?.frame_border_color || "",
    card_bg_color: overlay?.card_bg_color || "",
    card_border_color: overlay?.card_border_color || "",
    text_opacity: textOpacity,
    bg_opacity: bgOpacity,
    show_stage_frame: showStageFrame,
    frame_opacity:
      typeof overlay?.frame_opacity === "number" && Number.isFinite(overlay.frame_opacity)
        ? Math.max(0, Math.min(1, overlay.frame_opacity))
        : 0.96,
    card_bg_opacity:
      typeof overlay?.card_bg_opacity === "number" && Number.isFinite(overlay.card_bg_opacity)
        ? Math.max(0, Math.min(1, overlay.card_bg_opacity))
        : 0.86,
    show_ornaments: overlay?.show_ornaments ?? true,
    ornament_scale:
      typeof overlay?.ornament_scale === "number" && Number.isFinite(overlay.ornament_scale)
        ? Math.max(0.6, Math.min(1.4, overlay.ornament_scale))
        : 1.0,
    ambient_motion_enabled: overlay?.ambient_motion_enabled ?? true,
    ornament_hue_sync: Boolean(overlay?.ornament_hue_sync ?? false),
    show_board_header: overlay?.show_board_header ?? true,
    show_now_playing: overlay?.show_now_playing ?? true,
    show_cover: overlay?.show_cover ?? true,
    cover_scale:
      typeof overlay?.cover_scale === "number" && Number.isFinite(overlay.cover_scale)
        ? Math.max(0.6, Math.min(1.5, overlay.cover_scale))
        : 1.0,
    cover_shape: normalizeBoardCoverShape(overlay?.cover_shape),
    show_badges: overlay?.show_badges ?? true,
    show_progress: overlay?.show_progress ?? true,
    backdrop_blur:
      typeof overlay?.backdrop_blur === "number"
        ? Math.max(0, Math.min(24, overlay.backdrop_blur))
        : 0,
    card_padding:
      typeof overlay?.card_padding === "number"
        ? Math.max(0.6, Math.min(1.5, overlay.card_padding))
        : 1.0,
    fx_intensity:
      typeof overlay?.fx_intensity === "number"
        ? Math.max(0, Math.min(1.5, overlay.fx_intensity))
        : 1.0,
    fx_quality: normalizeFxQuality(overlay?.fx_quality),
    font_scale:
      typeof overlay?.font_scale === "number"
        ? Math.max(0.7, Math.min(2.0, overlay.font_scale))
        : 1.15,
    font_weight:
      typeof overlay?.font_weight === "number"
        ? Math.max(300, Math.min(900, overlay.font_weight))
        : 600,
    title_font_scale:
      typeof overlay?.title_font_scale === "number"
        ? Math.max(0.7, Math.min(2.2, overlay.title_font_scale))
        : 1.35,
    song_title_font_scale:
      typeof overlay?.song_title_font_scale === "number"
        ? Math.max(0.7, Math.min(2.2, overlay.song_title_font_scale))
        : 1.0,
    meta_font_scale:
      typeof overlay?.meta_font_scale === "number"
        ? Math.max(0.65, Math.min(1.8, overlay.meta_font_scale))
        : 1.0,
    queue_font_scale:
      typeof overlay?.queue_font_scale === "number"
        ? Math.max(0.65, Math.min(1.8, overlay.queue_font_scale))
        : 1.0,
    lyric_font_scale:
      typeof overlay?.lyric_font_scale === "number"
        ? Math.max(0.65, Math.min(1.8, overlay.lyric_font_scale))
        : 1.0,
    letter_spacing:
      typeof overlay?.letter_spacing === "number"
        ? Math.max(-1, Math.min(8, overlay.letter_spacing))
        : 0,
    line_height:
      typeof overlay?.line_height === "number"
        ? Math.max(1.05, Math.min(1.9, overlay.line_height))
        : 1.35,
    stroke_width:
      typeof overlay?.stroke_width === "number"
        ? Math.max(0, Math.min(4, overlay.stroke_width))
        : 0,
    text_shadow_strength:
      typeof overlay?.text_shadow_strength === "number"
        ? Math.max(0, Math.min(1.5, overlay.text_shadow_strength))
        : 0.5,
    corner_radius:
      typeof overlay?.corner_radius === "number"
        ? Math.max(0, Math.min(40, overlay.corner_radius))
        : 20,
    card_width:
      typeof overlay?.card_width === "number"
        ? Math.max(360, Math.min(960, overlay.card_width))
        : 540,
    scale:
      typeof overlay?.scale === "number" ? Math.max(0.5, Math.min(2.0, overlay.scale)) : 1.0,
  };
}

/**
 * Explicit lossless legacy migration & Couture visual config resolver for Danmaku (`07 弹幕姬`).
 */
export function resolveDanmakuVisualConfig(
  raw?: Partial<DanmakuAssistantConfig> | null,
): ResolvedDanmakuConfig {
  const base = resolveDanmakuConfig(raw);
  const rawLayout = (raw?.overlay_layout ?? "").trim().toLowerCase();
  const rawTheme = (raw?.theme ?? "").trim().toLowerCase();
  const rawSkin = (base.skin ?? "theater").trim().toLowerCase();

  let overlay_layout: DanmakuLayoutId = "signature";
  let theme: CantoThemeId = "nocturne";
  let wasTransparent = rawTheme === "transparent";
  const wasCustomCard = rawTheme === "custom_card";

  if (!rawLayout && !rawTheme) {
    switch (rawSkin) {
      case "bubble":
        overlay_layout = "duet_dialog";
        theme = "morpho";
        break;
      case "minimal":
        overlay_layout = "floating_stream";
        theme = "morpho";
        wasTransparent = true;
        break;
      case "vtuber_pastel":
        overlay_layout = "signature";
        theme = "pastel";
        break;
      case "compact_ticker":
        overlay_layout = "orbital_compact";
        theme = "astral";
        break;
      default:
        overlay_layout = "signature";
        theme = "nocturne";
        break;
    }
  } else {
    overlay_layout = canonicalizeDanmakuLayoutId(rawLayout);
    theme = normalizeCantoThemeId(rawTheme, "nocturne");
  }

  const legacyOverlayOpacity =
    typeof base.overlay_opacity === "number" && Number.isFinite(base.overlay_opacity)
      ? Math.max(0, Math.min(1, base.overlay_opacity))
      : 0.78;
  const cardBgOpacity =
    typeof raw?.card_bg_opacity === "number" && Number.isFinite(raw.card_bg_opacity)
      ? Math.max(0, Math.min(1, raw.card_bg_opacity))
      : legacyOverlayOpacity;
  const avatarMode = normalizeDanmakuAvatarMode(raw?.avatar_mode, base.show_avatar);

  return {
    ...base,
    overlay_layout,
    theme,
    theme_variant:
      typeof raw?.theme_variant === "string"
        ? raw.theme_variant.trim().toLowerCase().slice(0, 32)
        : "",
    bubble_width_mode:
      raw?.bubble_width_mode === "fit" || raw?.bubble_width_mode === "custom"
        ? raw.bubble_width_mode
        : "fill",
    bubble_width_pct:
      typeof raw?.bubble_width_pct === "number" && Number.isFinite(raw.bubble_width_pct)
        ? Math.max(50, Math.min(100, Math.round(raw.bubble_width_pct)))
        : 86,
    message_align:
      raw?.message_align === "center" || raw?.message_align === "right"
        ? raw.message_align
        : "left",
    color_mode: theme === "simple" || wasCustomCard ? "custom" : "theme_native",
    accent_color: (raw?.accent_color || "").trim() || "#38bdf8",
    accent_secondary_color: raw?.accent_secondary_color ?? "",
    name_color: raw?.name_color ?? "",
    respect_user_name_color: raw?.respect_user_name_color ?? true,
    text_color: raw?.text_color ?? "",
    meta_color: raw?.meta_color ?? "",
    stroke_color: raw?.stroke_color ?? "#000000",
    bg_color: raw?.bg_color ?? "",
    frame_border_color: raw?.frame_border_color ?? "",
    card_bg_color: raw?.card_bg_color ?? "",
    card_border_color: raw?.card_border_color ?? "",
    gift_card_bg_color: raw?.gift_card_bg_color ?? "",
    text_opacity:
      typeof raw?.text_opacity === "number" && Number.isFinite(raw.text_opacity)
        ? Math.max(0.2, Math.min(1, raw.text_opacity))
        : 1.0,
    card_bg_opacity: cardBgOpacity,
    panel_bg_opacity: wasTransparent
      ? 0.0
      : typeof raw?.panel_bg_opacity === "number" && Number.isFinite(raw.panel_bg_opacity)
        ? Math.max(0, Math.min(1, raw.panel_bg_opacity))
        : 0.36,
    show_stage_frame: wasTransparent ? false : (raw?.show_stage_frame ?? true),
    frame_opacity:
      typeof raw?.frame_opacity === "number" && Number.isFinite(raw.frame_opacity)
        ? Math.max(0, Math.min(1, raw.frame_opacity))
        : 0.95,
    show_ornaments: raw?.show_ornaments ?? true,
    ornament_scale:
      typeof raw?.ornament_scale === "number" && Number.isFinite(raw.ornament_scale)
        ? Math.max(0.6, Math.min(1.4, raw.ornament_scale))
        : 1.0,
    ambient_motion_enabled: raw?.ambient_motion_enabled ?? true,
    ornament_hue_sync: Boolean(raw?.ornament_hue_sync ?? false),
    show_stage_header: raw?.show_stage_header ?? true,
    stage_title: typeof raw?.stage_title === "string" ? raw.stage_title.trim().slice(0, 40) : "",
    enable_stage_tilt: raw?.enable_stage_tilt ?? false,
    stage_tilt_deg:
      typeof raw?.stage_tilt_deg === "number" && Number.isFinite(raw.stage_tilt_deg)
        ? Math.abs(raw.stage_tilt_deg) < 0.05
          ? 0
          : Math.max(-6, Math.min(6, Math.round(raw.stage_tilt_deg * 100) / 100))
        : 0,
    highlight_latest: raw?.highlight_latest ?? true,
    backdrop_blur:
      typeof raw?.backdrop_blur === "number" ? Math.max(0, Math.min(20, raw.backdrop_blur)) : 0,
    corner_radius:
      typeof raw?.corner_radius === "number" ? Math.max(0, Math.min(32, raw.corner_radius)) : 14,
    card_padding:
      typeof raw?.card_padding === "number" ? Math.max(0.6, Math.min(1.5, raw.card_padding)) : 1.0,
    stage_padding_scale:
      typeof raw?.stage_padding_scale === "number" && Number.isFinite(raw.stage_padding_scale)
        ? Math.max(0.65, Math.min(1.65, Math.round(raw.stage_padding_scale * 100) / 100))
        : 1.0,
    item_gap: typeof raw?.item_gap === "number" ? Math.max(2, Math.min(18, raw.item_gap)) : 6,
    font_family: raw?.font_family ?? "",
    font_weight:
      typeof raw?.font_weight === "number" ? Math.max(300, Math.min(900, raw.font_weight)) : 500,
    name_font_scale:
      typeof raw?.name_font_scale === "number"
        ? Math.max(0.7, Math.min(1.6, raw.name_font_scale))
        : 1.0,
    body_font_scale:
      typeof raw?.body_font_scale === "number"
        ? Math.max(0.7, Math.min(1.8, raw.body_font_scale))
        : 1.0,
    gift_font_scale:
      typeof raw?.gift_font_scale === "number"
        ? Math.max(0.7, Math.min(1.6, raw.gift_font_scale))
        : 1.0,
    meta_font_scale:
      typeof raw?.meta_font_scale === "number"
        ? Math.max(0.65, Math.min(1.5, raw.meta_font_scale))
        : 1.0,
    status_font_scale:
      typeof raw?.status_font_scale === "number"
        ? Math.max(0.75, Math.min(1.65, raw.status_font_scale))
        : 1.0,
    avatar_size:
      typeof raw?.avatar_size === "number" ? Math.max(18, Math.min(36, raw.avatar_size)) : 24,
    letter_spacing:
      typeof raw?.letter_spacing === "number"
        ? Math.max(-1, Math.min(6, raw.letter_spacing))
        : 0,
    line_height:
      typeof raw?.line_height === "number"
        ? Math.max(1.1, Math.min(1.8, raw.line_height))
        : 1.38,
    stroke_width:
      typeof raw?.stroke_width === "number" ? Math.max(0, Math.min(4, raw.stroke_width)) : 0,
    text_shadow_strength:
      typeof raw?.text_shadow_strength === "number"
        ? Math.max(0, Math.min(1.5, raw.text_shadow_strength))
        : 0.55,
    enable_animations: raw?.enable_animations ?? true,
    gift_fx_enabled: raw?.gift_fx_enabled ?? true,
    ceremony_fx_mode:
      raw?.ceremony_fx_mode === "off" ||
      raw?.ceremony_fx_mode === "guard_only" ||
      raw?.ceremony_fx_mode === "all_paid"
        ? raw.ceremony_fx_mode
        : "high_value",
    official_fx_style:
      raw?.official_fx_style === "theme_custom" ||
      raw?.official_fx_style === "canto_spotlight" ||
      raw?.official_fx_style === "off"
        ? raw.official_fx_style
        : "bilibili_official",
    official_fx_target:
      raw?.official_fx_target === "standalone_only"
        ? "standalone_only"
        : "danmaku_and_standalone",
    official_fx_scale:
      typeof raw?.official_fx_scale === "number"
        ? Math.max(0.5, Math.min(1.35, raw.official_fx_scale))
        : 0.92,
    animate_bilibili_emots: raw?.animate_bilibili_emots ?? true,
    spout_freeze_stickers: raw?.spout_freeze_stickers ?? false,
    fx_intensity:
      typeof raw?.fx_intensity === "number" ? Math.max(0, Math.min(1.5, raw.fx_intensity)) : 1.0,
    fx_quality: normalizeFxQuality(raw?.fx_quality),
    tier_styling_enabled: raw?.tier_styling_enabled ?? true,
    fan_medal_current_room_only: raw?.fan_medal_current_room_only ?? true,
    avatar_mode: avatarMode,
    show_avatar: avatarMode !== "hidden",
    show_online_count: raw?.show_online_count ?? true,
  };
}
