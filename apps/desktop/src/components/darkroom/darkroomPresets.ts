import type {
  FoliumSettingLocalized,
  NowPlaying,
  QueueItem,
} from "../../types";
import {
  BOARD_LAYOUT_PRESETS,
  CANTO_COLOR_PALETTES,
  CANTO_THEME_SUITES,
  DANMAKU_LAYOUT_PRESETS,
} from "../theme/cantoThemeSuites";

export {
  BOARD_LAYOUT_PRESETS,
  CANTO_COLOR_PALETTES,
  CANTO_THEME_SUITES,
  DANMAKU_LAYOUT_PRESETS,
};

export type DarkroomChannel =
  | "board"
  | "video"
  | "lyrics"
  | "spectrum"
  | "effect"
  | "composite"
  | "danmaku";
export type DarkroomBackdrop = "checker" | "dark" | "light" | "stage";

export function resolveLocalizedSettingText(
  value: FoliumSettingLocalized | undefined | null,
  fallback: string,
): string {
  if (!value) return fallback;
  if (typeof value === "string") return value.trim() || fallback;
  const hit =
    value["zh-CN"] ?? value["zh"] ?? value["zh-Hans"] ?? value["en"] ?? Object.values(value)[0];
  return typeof hit === "string" && hit.trim() ? hit.trim() : fallback;
}

export const BOARD_THEMES = [
  { id: "glass", name: "毛玻璃", arch: "", desc: "", accent: "#e2e8f0" },
  { id: "vinyl", name: "黑胶双栏", arch: "", desc: "", accent: "#fb923c" },
  { id: "bar", name: "紧凑横条", arch: "", desc: "", accent: "#34d399" },
  { id: "firefly", name: "暗色微光", arch: "", desc: "", accent: "#f5b95f" },
  { id: "cyber", name: "赛博战术仪", arch: "", desc: "", accent: "#22d3ee" },
  { id: "sakura", name: "宣纸花笺", arch: "", desc: "", accent: "#f472b6" },
] as const;

export const VIDEO_THEMES = [
  { id: "minimal", name: "无边框", desc: "", accent: "#38bdf8" },
  { id: "firefly", name: "暖金细框", desc: "", accent: "#f5b95f" },
  { id: "glass", name: "毛玻璃框", desc: "", accent: "#e2e8f0" },
  { id: "vinyl", name: "复古暖棕", desc: "", accent: "#fb923c" },
  { id: "cyber", name: "霓虹蓝框", desc: "", accent: "#22d3ee" },
  { id: "sakura", name: "柔粉边框", desc: "", accent: "#f472b6" },
] as const;

export const LYRICS_THEMES = CANTO_THEME_SUITES;

export const LYRICS_EFFECT_PRESETS = [
  {
    id: "morpho_stage",
    name: "取景框",
    desc: "",
    badge: "",
    needsWordTiming: true,
    accent: "#2de2e6",
  },
  {
    id: "morpho_drift",
    name: "蝴蝶逐字",
    desc: "",
    badge: "",
    needsWordTiming: true,
    accent: "#38bdf8",
  },
  {
    id: "ktv_duet",
    name: "KTV 双行",
    desc: "",
    badge: "",
    needsWordTiming: true,
    accent: "#f5b95f",
  },
  {
    id: "vertical_scroll",
    name: "古风竖排",
    desc: "",
    badge: "",
    needsWordTiming: true,
    accent: "#f472b6",
  },
  {
    id: "editorial_split",
    name: "左右分栏",
    desc: "",
    badge: "",
    needsWordTiming: false,
    accent: "#a78bfa",
  },
  {
    id: "cinema_scope",
    name: "宽屏字幕",
    desc: "",
    badge: "",
    needsWordTiming: false,
    accent: "#dfb05b",
  },
  {
    id: "waveform_horizon",
    name: "声波底线",
    desc: "",
    badge: "",
    needsWordTiming: true,
    accent: "#34d399",
  },
  {
    id: "depth_cascade",
    name: "多行滚动",
    desc: "",
    badge: "",
    needsWordTiming: false,
    accent: "#60a5fa",
  },
  {
    id: "kinetic_slant",
    name: "倾斜大字",
    desc: "",
    badge: "",
    needsWordTiming: true,
    accent: "#fb7185",
  },
  {
    id: "vinyl_marquee",
    name: "黑胶唱片",
    desc: "",
    badge: "",
    needsWordTiming: true,
    accent: "#fb923c",
  },
] as const;

export const LYRICS_WORD_MOTIONS = [
  {
    id: "sweep",
    name: "平滑填色",
    desc: "",
    accent: "#f5b95f",
  },
  {
    id: "bounce",
    name: "逐字跳动",
    desc: "",
    accent: "#fb923c",
  },
  {
    id: "float",
    name: "轻微上浮",
    desc: "",
    accent: "#38bdf8",
  },
  {
    id: "focus",
    name: "模糊变清",
    desc: "",
    accent: "#dfb05b",
  },
  {
    id: "ink",
    name: "水墨渐显",
    desc: "",
    accent: "#f472b6",
  },
  {
    id: "neon",
    name: "霓虹发光",
    desc: "",
    accent: "#e879f9",
  },
  {
    id: "flicker",
    name: "闪烁高亮",
    desc: "",
    accent: "#2de2e6",
  },
  {
    id: "none",
    name: "直接变色",
    desc: "",
    accent: "#e2e8f0",
  },
] as const;

export const LYRICS_COLOR_PALETTES = CANTO_COLOR_PALETTES;

export const SPECTRUM_STYLES = [
  { id: "mirror", name: "居中对称", desc: "", accent: "#e879f9" },
  { id: "bars", name: "经典柱状", desc: "", accent: "#38bdf8" },
  { id: "wave", name: "平滑波形", desc: "", accent: "#34d399" },
  { id: "ring", name: "圆形频谱", desc: "", accent: "#fb923c" },
] as const;

export const SPECTRUM_THEMES = [
  { id: "transparent", name: "透明无底", desc: "", accent: "#f5b95f" },
  { id: "firefly", name: "深色底框", desc: "", accent: "#f5b95f" },
  { id: "glass", name: "毛玻璃", desc: "", accent: "#e2e8f0" },
  { id: "cyber", name: "霓虹边框", desc: "", accent: "#22d3ee" },
  { id: "sakura", name: "柔粉底框", desc: "", accent: "#f472b6" },
] as const;

export const EFFECT_VISUALIZER_PRESETS = [
  // 标准（4 套）
  { id: "fume", name: "浮名 Fume", code: "F-01", group: "canvas", tier: "标准", desc: "杂志排版与平滑镜头移动", accent: "#f5b95f" },
  { id: "cadenza", name: "心象 Cadenza", code: "F-02", group: "canvas", tier: "标准", desc: "逐字浮现动态排版", accent: "#38bdf8" },
  { id: "pendolo", name: "时计 Pendolo", code: "F-03", group: "canvas", tier: "标准", desc: "钟摆表盘随节拍旋转", accent: "#fb923c" },
  { id: "monet", name: "莫奈 Monet", code: "F-04", group: "canvas", tier: "标准", desc: "柔和横竖排版与流光氛围", accent: "#60a5fa" },
  // 华丽（4 套）
  { id: "sonnet", name: "商籁 Sonnet", code: "P-01", group: "pixi", tier: "华丽", desc: "动态分屏与节拍镜头切换", accent: "#f472b6" },
  { id: "tempera", name: "凝彩 Tempera", code: "P-02", group: "pixi", tier: "华丽", desc: "油画色块构图与节拍闪烁", accent: "#e879f9" },
  { id: "lumiere", name: "绘光 Lumiere", code: "P-03", group: "pixi", tier: "华丽", desc: "线稿光影与拖尾流光", accent: "#fde047" },
  { id: "hanabi", name: "花火 Hanabi", code: "P-04", group: "pixi", tier: "华丽", desc: "拼贴绽放与烟花粒子", accent: "#fb7185" },
  // 3D（4 套）
  { id: "nebbia", name: "雾笺 Nebbia", code: "3D-1", group: "webgl3d", tier: "3D", desc: "雨窗水雾与人声联动", accent: "#22d3ee" },
  { id: "metaphor", name: "隐喻 Metaphor", code: "3D-2", group: "webgl3d", tier: "3D", desc: "3D 空间透视悬浮字幕", accent: "#a78bfa" },
  { id: "machi", name: "町景 Machi", code: "3D-3", group: "webgl3d", tier: "3D", desc: "3D 街景与天气灯光氛围", accent: "#f43f5e" },
  { id: "diorama", name: "镜台 Diorama", code: "3D-4", group: "webgl3d", tier: "3D", desc: "3D 微缩场景与节拍波纹", accent: "#f59e0b" },
  // 轻量（6 套）
  { id: "classic", name: "流光 Luminous", code: "D-01", group: "dom", tier: "轻量", desc: "经典逐字高亮排版", accent: "#34d399" },
  { id: "partita", name: "云阶 Partita", code: "D-02", group: "dom", tier: "轻量", desc: "阶梯错落节奏排版", accent: "#2dd4bf" },
  { id: "tilt", name: "倾诉 Tilt", code: "D-03", group: "dom", tier: "轻量", desc: "倾斜大字焦点排版", accent: "#818cf8" },
  { id: "claddagh", name: "回环 Claddagh", code: "D-04", group: "dom", tier: "轻量", desc: "环形歌词与低音脉动", accent: "#c084fc" },
  { id: "cappella", name: "群唱 Cappella", code: "D-05", group: "dom", tier: "轻量", desc: "对话气泡逐句歌词", accent: "#4ade80" },
  { id: "still", name: "静止 Still", code: "D-06", group: "dom", tier: "轻量", desc: "简洁静态歌词排版", accent: "#94a3b8" },
] as const;

export const EFFECT_BG_MODES = [
  { id: "latent", name: "流光渐变", desc: "" },
  { id: "common", name: "几何线条", desc: "" },
  { id: "monet", name: "油画模糊", desc: "" },
  { id: "nomand", name: "复古像素", desc: "" },
  { id: "sora", name: "星空粒子", desc: "" },
] as const;

export const ACCENT_PRESETS = [
  "#f5b95f",
  "#38bdf8",
  "#f472b6",
  "#34d399",
  "#a78bfa",
  "#fb7185",
  "#ffffff",
];

export const CANVAS_ASPECT_PRESETS = [
  { label: "16:9 1080p", w: 1920, h: 1080 },
  { label: "16:9 720p", w: 1280, h: 720 },
  { label: "16:10 2.5K", w: 2560, h: 1600 },
  { label: "16:10", w: 1920, h: 1200 },
  { label: "21:9 带鱼屏", w: 3440, h: 1440 },
  { label: "32:9 超宽", w: 5120, h: 1440 },
  { label: "4:3", w: 1440, h: 1080 },
  { label: "1:1 方形", w: 1080, h: 1080 },
  { label: "9:16 竖屏", w: 1080, h: 1920 },
  { label: "9:16 2K竖屏", w: 1440, h: 2560 },
] as const;

export const DEMO_AUDIO_NOW_PLAYING: NowPlaying = {
  item: {
    id: "demo-audio",
    media: {
      title: "夜に駆ける (Into The Night)",
      artist: "YOASOBI",
      artists: ["YOASOBI"],
      album: "THE BOOK",
      cover: { url: "" },
      duration_secs: 261,
      media_kind: "audio",
      meta: { provider: "qq", identifier: "000akynZ2Rbro5" },
    },
    requester: { uid: "1", name: "歌匣舰长", is_admin: false, guard_level: 3 },
    playback_mode: "audio_only",
    priority: "captain",
    requested_at_ms: 0,
    is_idle: false,
  },
  effective_mode: "audio_only",
  duration_secs: 261,
  position_secs: 94.0,
  lyrics: [],
  lyric_now: {
    now: {
      time: 94.0,
      end_time: 97.6,
      text: "騒がしい日々に笑えない君に",
      words: [
        { start: 94.0, duration: 0.35, text: "騒" },
        { start: 94.35, duration: 0.25, text: "が" },
        { start: 94.6, duration: 0.25, text: "し" },
        { start: 94.85, duration: 0.22, text: "い" },
        { start: 95.07, duration: 0.28, text: "日" },
        { start: 95.35, duration: 0.28, text: "々" },
        { start: 95.63, duration: 0.22, text: "に" },
        { start: 95.85, duration: 0.35, text: "笑" },
        { start: 96.2, duration: 0.25, text: "え" },
        { start: 96.45, duration: 0.25, text: "な" },
        { start: 96.7, duration: 0.25, text: "い" },
        { start: 96.95, duration: 0.38, text: "君" },
        { start: 97.33, duration: 0.27, text: "に" },
      ],
      roma_words: [
        { start: 94.0, duration: 0.35, text: "sawa" },
        { start: 94.35, duration: 0.25, text: "ga" },
        { start: 94.6, duration: 0.25, text: "shi" },
        { start: 94.85, duration: 0.22, text: "i " },
        { start: 95.07, duration: 0.28, text: "hi" },
        { start: 95.35, duration: 0.28, text: "bi " },
        { start: 95.63, duration: 0.22, text: "ni " },
        { start: 95.85, duration: 0.35, text: "wara" },
        { start: 96.2, duration: 0.25, text: "e" },
        { start: 96.45, duration: 0.25, text: "na" },
        { start: 96.7, duration: 0.25, text: "i " },
        { start: 96.95, duration: 0.38, text: "kimi " },
        { start: 97.33, duration: 0.27, text: "ni" },
      ],
      furigana: [
        { text: "騒", ruby: "さわ" },
        { text: "がしい" },
        { text: "日々", ruby: "ひび" },
        { text: "に" },
        { text: "笑", ruby: "わら" },
        { text: "えない" },
        { text: "君", ruby: "きみ" },
        { text: "に" },
      ],
    },
    index: 12,
    total: 40,
    prev: [
      { time: 86, text: "二人だけの空が広がる夜に" },
      { time: 90, text: "沈むように溶けてゆくように" },
    ],
    next: [
      { time: 98, text: "思い付く限り眩しい明日を" },
      { time: 102, text: "明けない夜に落ちてゆく前に" },
    ],
  },
  lyric_trans: { time: 94.0, text: "向着喧嚣日常里无法展露笑颜的你" },
  lyric_roma: {
    time: 94.0,
    end_time: 97.6,
    text: "sawagashii hibi ni waraenai kimi ni",
    words: [
      { start: 94.0, duration: 0.35, text: "sawa" },
      { start: 94.35, duration: 0.25, text: "ga" },
      { start: 94.6, duration: 0.25, text: "shi" },
      { start: 94.85, duration: 0.22, text: "i " },
      { start: 95.07, duration: 0.28, text: "hi" },
      { start: 95.35, duration: 0.28, text: "bi " },
      { start: 95.63, duration: 0.22, text: "ni " },
      { start: 95.85, duration: 0.35, text: "wara" },
      { start: 96.2, duration: 0.25, text: "e" },
      { start: 96.45, duration: 0.25, text: "na" },
      { start: 96.7, duration: 0.25, text: "i " },
      { start: 96.95, duration: 0.38, text: "kimi " },
      { start: 97.33, duration: 0.27, text: "ni" },
    ],
  },
};

export const DEMO_VIDEO_NOW_PLAYING: NowPlaying = {
  item: {
    id: "demo-video",
    media: {
      title: "【4K60FPS】周杰伦 - 晴天 Live 现场版",
      artist: "Bilibili Music",
      artists: ["Bilibili Music"],
      album: "Bilibili",
      cover: { url: "" },
      duration_secs: 270,
      media_kind: "video",
      meta: { provider: "bilibili-video", identifier: "BV1GJ411x7h7" },
    },
    requester: { uid: "2", name: "熬夜观众A", is_admin: false, guard_level: 3 },
    playback_mode: "video_stage",
    priority: "captain",
    requested_at_ms: 0,
    is_idle: false,
  },
  effective_mode: "video_stage",
  proxy_url: null,
  duration_secs: 270,
  position_secs: 76,
  lyrics: [],
};

export const DEMO_QUEUE: QueueItem[] = [
  {
    id: "q1",
    media: {
      title: "【4K60FPS】周杰伦 - 晴天 Live 现场版",
      artist: "Bilibili Music",
      artists: ["Bilibili Music"],
      album: "Bilibili",
      cover: { url: "" },
      duration_secs: 270,
      media_kind: "video",
      meta: { provider: "bilibili-video", identifier: "BV1GJ411x7h7" },
    },
    requester: { uid: "2", name: "熬夜观众A", is_admin: false, guard_level: 0 },
    playback_mode: "video_stage",
    priority: "gift",
    sc_price_cny: 50,
    requested_at_ms: 0,
    is_idle: false,
  },
  {
    id: "q2",
    media: {
      title: "打上花火",
      artist: "DAOKO / 米津玄師",
      artists: ["DAOKO", "米津玄師"],
      album: "打上花火",
      cover: { url: "" },
      duration_secs: 289,
      media_kind: "audio",
      meta: { provider: "qq", identifier: "001" },
    },
    requester: { uid: "3", name: "路过听歌酱", is_admin: false, guard_level: 3 },
    playback_mode: "audio_only",
    priority: "captain",
    requested_at_ms: 0,
    is_idle: false,
  },
  {
    id: "q3",
    media: {
      title: "晴天",
      artist: "周杰伦",
      artists: ["周杰伦"],
      album: "叶惠美",
      cover: { url: "" },
      duration_secs: 269,
      media_kind: "audio",
      meta: { provider: "netease", identifier: "186016" },
    },
    requester: { uid: "4", name: "奶茶不加糖", is_admin: false, guard_level: 0 },
    playback_mode: "audio_only",
    priority: "normal",
    requested_at_ms: 0,
    is_idle: false,
  },
  {
    id: "q4",
    media: {
      title: "富士山下",
      artist: "陈奕迅",
      artists: ["陈奕迅"],
      album: "What's Going On...?",
      cover: { url: "" },
      duration_secs: 259,
      media_kind: "audio",
      meta: { provider: "kuwo", identifier: "004" },
    },
    requester: { uid: "5", name: "深夜单曲循环", is_admin: false, guard_level: 0 },
    playback_mode: "audio_only",
    priority: "normal",
    requested_at_ms: 0,
    is_idle: false,
  },
  {
    id: "q5",
    media: {
      title: "Lemon",
      artist: "米津玄師",
      artists: ["米津玄師"],
      album: "Lemon",
      cover: { url: "" },
      duration_secs: 255,
      media_kind: "audio",
      meta: { provider: "netease", identifier: "536622304" },
    },
    requester: { uid: "6", name: "摸鱼听歌人", is_admin: false, guard_level: 0 },
    playback_mode: "audio_only",
    priority: "normal",
    requested_at_ms: 0,
    is_idle: false,
  },
  {
    id: "q6",
    media: {
      title: "起风了",
      artist: "买辣椒也用券",
      artists: ["买辣椒也用券"],
      album: "起风了",
      cover: { url: "" },
      duration_secs: 325,
      media_kind: "audio",
      meta: { provider: "kugou", identifier: "006" },
    },
    requester: { uid: "7", name: "第6位排队的观众", is_admin: false, guard_level: 0 },
    playback_mode: "audio_only",
    priority: "normal",
    requested_at_ms: 0,
    is_idle: false,
  },
];
