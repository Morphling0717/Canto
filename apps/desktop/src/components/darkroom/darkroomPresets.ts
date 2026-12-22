import type {
  FoliumSettingLocalized,
  NowPlaying,
  QueueItem,
} from "../../types";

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
  { id: "glass", name: "晨雾琉璃", arch: "琉璃", desc: "多层折射光学玻璃 + 扫光水滴进度", accent: "#e2e8f0" },
  { id: "vinyl", name: "黑胶唱盘台", arch: "唱机", desc: "双栏机械唱盘 + 自动落针 S 唱臂", accent: "#fb923c" },
  { id: "bar", name: "演播流光带", arch: "横带", desc: "极薄底栏 + 圆环封面 + 横向队列带", accent: "#34d399" },
  { id: "firefly", name: "星轨声景台", arch: "星轨", desc: "Canvas 星尘鼓点波纹 + 发光时间轴", accent: "#f5b95f" },
  { id: "cyber", name: "赛博战术仪", arch: "机甲", desc: "45° 切角 HUD + 荧光示波器 + LED", accent: "#22d3ee" },
  { id: "sakura", name: "宣纸花笺", arch: "花笺", desc: "左竖排印章 + 月洞窗 + 古典曲目单", accent: "#f472b6" },
] as const;

export const VIDEO_THEMES = [
  { id: "minimal", name: "纯净无框", desc: "无边框满屏视频，零额外装饰", accent: "#38bdf8" },
  { id: "firefly", name: "萤火微光", desc: "暖琥珀微光描边框架", accent: "#f5b95f" },
  { id: "glass", name: "极简毛玻璃", desc: "通透银白细边框", accent: "#e2e8f0" },
  { id: "vinyl", name: "黑胶暖调", desc: "复古暖棕影院边框", accent: "#fb923c" },
  { id: "cyber", name: "赛博霓虹", desc: "青蓝霓虹边框 + 轻扫描线", accent: "#22d3ee" },
  { id: "sakura", name: "樱花和风", desc: "柔粉渐变影院边框", accent: "#f472b6" },
] as const;

export const LYRICS_THEMES = [
  { id: "transparent", name: "纯透明悬浮", desc: "无底板纯文字，百搭任意直播画面", accent: "#f5b95f" },
  { id: "stage_ribbon", name: "银幕流光带", desc: "两侧自然透明渐隐，电影字幕质感", accent: "#dfb05b" },
  { id: "playbill", name: "剧场暖纸", desc: "歌匣暖象牙宣纸双边框，清新奶油风", accent: "#c47d2e" },
  { id: "glass", name: "晨雾琉璃", desc: "折射光学毛玻璃 + 45° 玻璃反光带", accent: "#e2e8f0" },
  { id: "vinyl", name: "黑胶唱盘", desc: "暖胡桃唱片底纹 + 黄铜铆钉质感", accent: "#fb923c" },
  { id: "firefly", name: "星轨暗幕", desc: "深邃星空渐层 + 呼吸微光星轨", accent: "#f5b95f" },
  { id: "sakura", name: "宣纸花笺", desc: "和纸绯云底衬 + 朱印竖线与飘瓣", accent: "#f472b6" },
  { id: "cyber", name: "赛博战术仪", desc: "45° 切角 HUD + 四角定位括弧扫描", accent: "#22d3ee" },
  { id: "pill", name: "柔光胶囊条", desc: "圆润通透雾面胶囊底衬", accent: "#63c7ff" },
  { id: "custom_card", name: "自由调色底板", desc: "底板色、浓度与模糊度全由你定", accent: "#a78bfa" },
] as const;

export const LYRICS_EFFECT_PRESETS = [
  {
    id: "morpho_stage",
    name: "蓝闪舞台",
    desc: "展翅蝶徽 + 四角取景框 + 节拍冲击波与棱镜光刃",
    badge: "蓝闪",
    needsWordTiming: true,
    accent: "#2de2e6",
  },
  {
    id: "morpho_drift",
    name: "蝶影逐字",
    desc: "唱到哪字就放飞折纸光蝶 + 旧句轻烟残影上飘",
    badge: "飞蝶",
    needsWordTiming: true,
    accent: "#38bdf8",
  },
  {
    id: "ktv_duet",
    name: "双行接唱",
    desc: "奇句左上轨 × 偶句右下轨交错对唱 + 流光尾焰",
    badge: "双轨",
    needsWordTiming: true,
    accent: "#f5b95f",
  },
  {
    id: "vertical_scroll",
    name: "竖排诗笺",
    desc: "真古风竖排纵书 + 左侧印章曲标 + 落墨飞花粒子",
    badge: "竖排",
    needsWordTiming: true,
    accent: "#f472b6",
  },
  {
    id: "editorial_split",
    name: "杂志分栏",
    desc: "超大行号左锚主词 | 右栏译文 + 节拍能量光柱",
    badge: "分栏",
    needsWordTiming: false,
    accent: "#a78bfa",
  },
  {
    id: "cinema_scope",
    name: "剧场宽幕",
    desc: "电影宽银幕留白 + 变形镜头横光晕 + 时间码微针",
    badge: "宽幕",
    needsWordTiming: false,
    accent: "#dfb05b",
  },
  {
    id: "waveform_horizon",
    name: "声波地平",
    desc: "主词悬浮于真 FFT 贝塞尔声浪之上 + 下方倒影译文",
    badge: "声波",
    needsWordTiming: true,
    accent: "#34d399",
  },
  {
    id: "depth_cascade",
    name: "景深阶梯",
    desc: "5 行立体纵深透视虚化 + 舞台体积聚光束光尘",
    badge: "景深",
    needsWordTiming: false,
    accent: "#60a5fa",
  },
  {
    id: "kinetic_slant",
    name: "斜切律动",
    desc: "-4° 动感斜切块面 + 超大错位水印 + 斜向速度光刃",
    badge: "斜切",
    needsWordTiming: true,
    accent: "#fb7185",
  },
  {
    id: "vinyl_marquee",
    name: "黑胶唱针",
    desc: "左侧旋转封面唱片 + 360° 声纹光环 + 右侧双轨歌词",
    badge: "黑胶",
    needsWordTiming: true,
    accent: "#fb923c",
  },
] as const;

export const LYRICS_WORD_MOTIONS = [
  {
    id: "sweep",
    name: "流金扫光",
    desc: "主副双色丝滑渐进填色",
    accent: "#f5b95f",
  },
  {
    id: "bounce",
    name: "弹性跃动",
    desc: "唱到哪字轻快起跳微倾",
    accent: "#fb923c",
  },
  {
    id: "float",
    name: "轻盈漂浮",
    desc: "柔和平滑上扬呼吸漂浮",
    accent: "#38bdf8",
  },
  {
    id: "focus",
    name: "追光定焦",
    desc: "由柔焦微雾缓缓清晰锐化",
    accent: "#dfb05b",
  },
  {
    id: "ink",
    name: "落墨晕染",
    desc: "毛笔落纸由浅入深透色",
    accent: "#f472b6",
  },
  {
    id: "neon",
    name: "霓虹点亮",
    desc: "白炽灯芯瞬时点亮霓虹晕",
    accent: "#e879f9",
  },
  {
    id: "flicker",
    name: "赛博频闪",
    desc: "蓝闪蝶同款数字频闪锁频",
    accent: "#2de2e6",
  },
  {
    id: "none",
    name: "纯净直出",
    desc: "零跳动，只做锐利清晰变色",
    accent: "#e2e8f0",
  },
] as const;

export const LYRICS_COLOR_PALETTES: {
  id: string;
  name: string;
  accent_color: string;
  accent_secondary_color: string;
  unfilled_color: string;
  text_color: string;
  roma_color: string;
  stroke_color: string;
}[] = [
  {
    id: "canto_gold",
    name: "歌匣暖金",
    accent_color: "#f5b95f",
    accent_secondary_color: "#fff3d1",
    unfilled_color: "#d6d0c4",
    text_color: "#f4f1ea",
    roma_color: "#f5cf8e",
    stroke_color: "#120f0a",
  },
  {
    id: "cherry_soda",
    name: "樱桃汽水",
    accent_color: "#ff7eb6",
    accent_secondary_color: "#ffd1a9",
    unfilled_color: "#ffe4f0",
    text_color: "#fff5f9",
    roma_color: "#ffb3d4",
    stroke_color: "#4a122e",
  },
  {
    id: "glacier_aurora",
    name: "冰川极光",
    accent_color: "#38bdf8",
    accent_secondary_color: "#c4b5fd",
    unfilled_color: "#d8ecf8",
    text_color: "#f0f9ff",
    roma_color: "#93c5fd",
    stroke_color: "#0b1e38",
  },
  {
    id: "cream_latte",
    name: "奶油拿铁",
    accent_color: "#d99b52",
    accent_secondary_color: "#fff6e5",
    unfilled_color: "#e8dfd2",
    text_color: "#f8f3eb",
    roma_color: "#e6be8a",
    stroke_color: "#3b2414",
  },
  {
    id: "neon_club",
    name: "霓虹夜场",
    accent_color: "#22d3ee",
    accent_secondary_color: "#f472b6",
    unfilled_color: "#cbd5e1",
    text_color: "#f8fafc",
    roma_color: "#67e8f9",
    stroke_color: "#1b0b2e",
  },
  {
    id: "matcha_breeze",
    name: "抹茶清风",
    accent_color: "#34d399",
    accent_secondary_color: "#fef08a",
    unfilled_color: "#dcfce7",
    text_color: "#f0fdf4",
    roma_color: "#86efac",
    stroke_color: "#0f2e1f",
  },
  {
    id: "cinema_white",
    name: "银幕纯白",
    accent_color: "#ffffff",
    accent_secondary_color: "#cbd5e1",
    unfilled_color: "#94a3b8",
    text_color: "#f1f5f9",
    roma_color: "#e2e8f0",
    stroke_color: "#090b0e",
  },
  {
    id: "crimson_opera",
    name: "绯红歌剧",
    accent_color: "#fb7185",
    accent_secondary_color: "#fde047",
    unfilled_color: "#fecdd3",
    text_color: "#fff1f2",
    roma_color: "#fda4af",
    stroke_color: "#3b0a18",
  },
];

export const SPECTRUM_STYLES = [
  { id: "mirror", name: "居中镜面对称", desc: "低频居中向两侧与上下优雅对称扩散", accent: "#e879f9" },
  { id: "bars", name: "经典律动频谱柱", desc: "32 段对数能量柱 + 缓慢下落峰值帽", accent: "#38bdf8" },
  { id: "wave", name: "丝滑能量声波", desc: "双面对称贝塞尔声波丝带，柔和不刺眼", accent: "#34d399" },
  { id: "ring", name: "圆形脉冲星环", desc: "360° 放射光环随重低音呼吸律动", accent: "#fb923c" },
] as const;

export const SPECTRUM_THEMES = [
  { id: "transparent", name: "纯透明悬浮（推荐）", desc: "无背景纯频谱直浮直播画面", accent: "#f5b95f" },
  { id: "firefly", name: "萤火微光底板", desc: "深靛玻璃圆角底框", accent: "#f5b95f" },
  { id: "glass", name: "极简毛玻璃", desc: "通透雾面玻璃卡片", accent: "#e2e8f0" },
  { id: "cyber", name: "赛博霓虹", desc: "电光青冷色扫描底框", accent: "#22d3ee" },
  { id: "sakura", name: "樱夜绯云", desc: "粉紫柔光底框", accent: "#f472b6" },
] as const;

export const EFFECT_VISUALIZER_PRESETS = [
  // Canvas 2D 轻量（4 套）
  { id: "fume", name: "浮名 Fume", code: "F-01", group: "canvas", tier: "Canvas 2D", desc: "杂志排版与渐进运镜，透明叠字极佳", accent: "#f5b95f" },
  { id: "cadenza", name: "心象 Cadenza", code: "F-02", group: "canvas", tier: "Canvas 2D", desc: "逐字碎片浮现与诗意动态编排", accent: "#38bdf8" },
  { id: "pendolo", name: "时计 Pendolo", code: "F-03", group: "canvas", tier: "Canvas·节拍", desc: "钟摆表盘随 Rust 实时鼓点律动旋转", accent: "#fb923c" },
  { id: "monet", name: "莫奈 Monet", code: "F-04", group: "canvas", tier: "Canvas 2D", desc: "印象派柔和竖/横轨与流光氛围", accent: "#60a5fa" },
  // PixiJS 8 华丽文字 PV（4 套）
  { id: "sonnet", name: "商籁 Sonnet", code: "P-01", group: "pixi", tier: "PixiJS 8", desc: "日系 MG 电影感镜头撕裂与节拍运镜", accent: "#f472b6" },
  { id: "tempera", name: "凝彩 Tempera", code: "P-02", group: "pixi", tier: "PixiJS 8", desc: "蛋彩油画块面构图与鼓点墨迹闪烁", accent: "#e879f9" },
  { id: "lumiere", name: "绘光 Lumiere", code: "P-03", group: "pixi", tier: "PixiJS 8", desc: "细腻线稿光影与拖尾流光文字 PV", accent: "#fde047" },
  { id: "hanabi", name: "花火 Hanabi", code: "P-04", group: "pixi", tier: "PixiJS 8", desc: "拼贴绽放与夏日花火鼓点粒子特效", accent: "#fb7185" },
  // WebGL & Three.js 3D（4 套 · 推荐独显）
  { id: "nebbia", name: "雾笺 Nebbia", code: "3D-1", group: "webgl3d", tier: "WebGL 雨窗", desc: "Rust 实时人声与低鼓直驱雨滴水雾", accent: "#22d3ee" },
  { id: "metaphor", name: "隐喻 Metaphor", code: "3D-2", group: "webgl3d", tier: "Three 3D", desc: "3D 空间透视与光影悬浮字幕舞台", accent: "#a78bfa" },
  { id: "machi", name: "町景 Machi", code: "3D-3", group: "webgl3d", tier: "Three 3D", desc: "3D 赛博霓虹街景（便利店/车站/九龙）", accent: "#f43f5e" },
  { id: "diorama", name: "镜台 Diorama", code: "3D-4", group: "webgl3d", tier: "Three 3D", desc: "3D 微缩电影运镜与节拍粒子波纹", accent: "#f59e0b" },
  // DOM 极速（6 套 · 零显存压力）
  { id: "classic", name: "流光 Luminous", code: "D-01", group: "dom", tier: "DOM 极速", desc: "经典逐字流光焦点排版（支持防重叠）", accent: "#34d399" },
  { id: "partita", name: "云阶 Partita", code: "D-02", group: "dom", tier: "DOM 极速", desc: "错落阶梯式节奏文字 PV（支持防重叠）", accent: "#2dd4bf" },
  { id: "tilt", name: "倾诉 Tilt", code: "D-03", group: "dom", tier: "DOM 极速", desc: "戏剧斜切视觉焦点与大字张力", accent: "#818cf8" },
  { id: "claddagh", name: "回环 Claddagh", code: "D-04", group: "dom", tier: "DOM 极速", desc: "环形歌词轨道与低频脉冲柔光", accent: "#c084fc" },
  { id: "cappella", name: "群唱 Cappella", code: "D-05", group: "dom", tier: "DOM 极速", desc: "聊天室气泡互动式逐句歌词", accent: "#4ade80" },
  { id: "still", name: "静止 Still", code: "D-06", group: "dom", tier: "DOM 超轻", desc: "极简静谧排版，零 GPU 负担", accent: "#94a3b8" },
] as const;

export const EFFECT_BG_MODES = [
  { id: "latent", name: "隐现流光", desc: "双层封面流光着色器（推荐）" },
  { id: "common", name: "几何氛围", desc: "音频几何线条与封面渐变" },
  { id: "monet", name: "莫奈油画", desc: "Worker 离屏印象派封面虚化" },
  { id: "nomand", name: "漫游抖动", desc: "复古像素抖动/瓦楞玻璃滤镜" },
  { id: "sora", name: "璀璨星空", desc: "深空星海粒子着色器" },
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
