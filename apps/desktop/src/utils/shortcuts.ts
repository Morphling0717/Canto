import {
  DEFAULT_AUTO_LOCK_EXEMPT_APPS,
  DEFAULT_SHORTCUTS_CONFIG,
  type AppConfig,
  type ShortcutBinding,
  type ShortcutsConfig,
} from "../types";

export type ShortcutCategoryId =
  | "playback"
  | "audio_pitch"
  | "lyrics"
  | "stage_output"
  | "queue_requests"
  | "navigation";

export type ShortcutActionId =
  // 1. Playback & Seek (8)
  | "play_pause"
  | "next_track"
  | "stop_playback"
  | "restart_track"
  | "seek_backward"
  | "seek_forward"
  | "cycle_play_order"
  | "open_video_in_browser"
  // 2. Volume & Pitch (8)
  | "volume_up"
  | "volume_down"
  | "toggle_mute"
  | "video_volume_up"
  | "video_volume_down"
  | "pitch_down"
  | "pitch_up"
  | "pitch_reset"
  // 3. Lyrics & Teleprompter (7)
  | "toggle_stage_lyric_plane"
  | "toggle_desktop_lyrics"
  | "toggle_desktop_lyrics_lock"
  | "toggle_desktop_danmaku"
  | "toggle_desktop_danmaku_lock"
  | "toggle_danmaku_tts"
  | "skip_danmaku_tts"
  | "open_lyric_picker"
  | "lyric_offset_earlier"
  | "lyric_offset_later"
  | "lyric_offset_reset"
  // 4. Stage, Effects & Output (6)
  | "toggle_spout_master"
  | "toggle_global_video"
  | "effect_next_mode"
  | "effect_prev_mode"
  | "toggle_stage_view"
  | "toggle_theme"
  // 5. Queue & Requests (4)
  | "toggle_diange_enabled"
  | "cycle_auto_play_mode"
  | "locate_now_playing"
  | "clear_queue"
  // 6. Navigation, Panels & Hotkey Lock (13)
  | "toggle_hotkey_lock"
  | "open_command_palette"
  | "toggle_rack_drawer"
  | "focus_search"
  | "toggle_main_window"
  | "open_mobile_remote"
  | "open_shortcuts_help"
  | "nav_stage"
  | "nav_search"
  | "nav_playlists"
  | "nav_overlay"
  | "nav_room"
  | "nav_rules";

export interface ShortcutCategoryMeta {
  id: ShortcutCategoryId;
  code: string;
  label: string;
  desc: string;
}

export const SHORTCUT_CATEGORIES: ShortcutCategoryMeta[] = [
  {
    id: "playback",
    code: "01",
    label: "播放控制",
    desc: "播放、暂停、切歌与进度调节",
  },
  {
    id: "audio_pitch",
    code: "02",
    label: "音量与升降调",
    desc: "音量调节、静音与升降调",
  },
  {
    id: "lyrics",
    code: "03",
    label: "歌词控制",
    desc: "桌面歌词、歌词层级、换词与时间微调",
  },
  {
    id: "stage_output",
    code: "04",
    label: "画面与外观",
    desc: "Spout2 输出、视频画面、特效与主题切换",
  },
  {
    id: "queue_requests",
    code: "05",
    label: "点歌与队列",
    desc: "点歌开关、自动播放、歌单定位与清空队列",
  },
  {
    id: "navigation",
    code: "06",
    label: "页面与窗口",
    desc: "页面切换、侧边栏、主窗口显隐与快捷键锁",
  },
];

export interface ShortcutActionDef {
  id: ShortcutActionId;
  category: ShortcutCategoryId;
  label: string;
  desc: string;
  keywords: string;
  defaultApp: string;
  liveGlobalPack?: string;
  /** Runs directly in Rust even when minimized to tray / in background game. */
  backendDirect: boolean;
  /** Allowed to fire when focus is inside a regular text input (only if combo has Ctrl/Alt/Meta). */
  allowInInput?: boolean;
  /** Allowed to repeat while holding the key down. */
  repeatable?: boolean;
  /** Always exempt from manual hotkey lock so the user can never lock themselves out. */
  lockExempt?: boolean;
  /** Highlights high-impact destructive action (unbound by default). */
  danger?: boolean;
  /** Primarily designed for OS-wide global use (e.g. show/hide main window). */
  globalFocused?: boolean;
}

export const SHORTCUT_CATALOG: ShortcutActionDef[] = [
  // ── 1. Playback & Seek (8) ──────────────────────────────────────────────
  {
    id: "play_pause",
    category: "playback",
    label: "播放 / 暂停",
    desc: "播放或暂停当前曲目",
    keywords: "play pause 播放 暂停 开关",
    defaultApp: "Space",
    liveGlobalPack: "Ctrl+Alt+Space",
    backendDirect: true,
  },
  {
    id: "next_track",
    category: "playback",
    label: "下一首",
    desc: "切换到下一首曲目",
    keywords: "next skip 切歌 下一首 跳过",
    defaultApp: "Alt+ArrowRight",
    liveGlobalPack: "Ctrl+Alt+ArrowRight",
    backendDirect: true,
  },
  {
    id: "stop_playback",
    category: "playback",
    label: "停止播放",
    desc: "停止当前播放",
    keywords: "stop 停止 停播",
    defaultApp: "Alt+S",
    backendDirect: true,
  },
  {
    id: "restart_track",
    category: "playback",
    label: "从头播放本首",
    desc: "跳回当前曲目开头重新播放",
    keywords: "restart replay 重播 重唱 从头",
    defaultApp: "Ctrl+Shift+R",
    backendDirect: true,
  },
  {
    id: "seek_backward",
    category: "playback",
    label: "快退 5 秒",
    desc: "当前曲目或视频向后回退 5 秒",
    keywords: "seek back rewind 快退 后退 倒退 进度",
    defaultApp: "Alt+Shift+ArrowLeft",
    backendDirect: true,
    repeatable: true,
  },
  {
    id: "seek_forward",
    category: "playback",
    label: "快进 5 秒",
    desc: "当前曲目或视频向前快进 5 秒",
    keywords: "seek forward 快进 前进 进度",
    defaultApp: "Alt+Shift+ArrowRight",
    backendDirect: true,
    repeatable: true,
  },
  {
    id: "cycle_play_order",
    category: "playback",
    label: "切换播放顺序",
    desc: "在顺序播放、随机播放、单曲循环之间切换",
    keywords: "order shuffle repeat loop 顺序 随机播放 单曲 循环",
    defaultApp: "Alt+O",
    backendDirect: true,
  },
  {
    id: "open_video_in_browser",
    category: "playback",
    label: "在浏览器中续播 B 站视频",
    desc: "从当前进度跳转浏览器继续观看，并暂停内置播放",
    keywords: "browser bilibili bv video 浏览器 续播 跳转 视频",
    defaultApp: "Alt+V",
    backendDirect: false,
  },

  // ── 2. Volume & Pitch (8) ───────────────────────────────────────────────
  {
    id: "volume_up",
    category: "audio_pitch",
    label: "音量加大 (+5%)",
    desc: "调高当前音乐或视频音量",
    keywords: "volume up louder 音量 加大",
    defaultApp: "Alt+ArrowUp",
    liveGlobalPack: "Ctrl+Alt+ArrowUp",
    backendDirect: true,
    repeatable: true,
  },
  {
    id: "volume_down",
    category: "audio_pitch",
    label: "音量减小 (-5%)",
    desc: "调低当前音乐或视频音量",
    keywords: "volume down quieter 音量 减小",
    defaultApp: "Alt+ArrowDown",
    liveGlobalPack: "Ctrl+Alt+ArrowDown",
    backendDirect: true,
    repeatable: true,
  },
  {
    id: "toggle_mute",
    category: "audio_pitch",
    label: "静音 / 取消静音",
    desc: "静音或恢复音量",
    keywords: "mute silent 静音 恢复音量",
    defaultApp: "M",
    liveGlobalPack: "Ctrl+Alt+U",
    backendDirect: true,
  },
  {
    id: "video_volume_up",
    category: "audio_pitch",
    label: "B 站视频音量 +5%",
    desc: "单独调高 B 站视频音量",
    keywords: "video volume up 视频 音量 独立 加大",
    defaultApp: "",
    backendDirect: true,
    repeatable: true,
  },
  {
    id: "video_volume_down",
    category: "audio_pitch",
    label: "B 站视频音量 -5%",
    desc: "单独调低 B 站视频音量",
    keywords: "video volume down 视频 音量 独立 减小",
    defaultApp: "",
    backendDirect: true,
    repeatable: true,
  },
  {
    id: "pitch_down",
    category: "audio_pitch",
    label: "降半音 (-1 Key)",
    desc: "当前曲目降半音，切歌后自动恢复原调",
    keywords: "pitch down key 降调 降半音 音调",
    defaultApp: "Alt+[",
    liveGlobalPack: "Ctrl+Alt+[",
    backendDirect: true,
  },
  {
    id: "pitch_up",
    category: "audio_pitch",
    label: "升半音 (+1 Key)",
    desc: "当前曲目升半音，切歌后自动恢复原调",
    keywords: "pitch up key 升调 升半音 音调",
    defaultApp: "Alt+]",
    liveGlobalPack: "Ctrl+Alt+]",
    backendDirect: true,
  },
  {
    id: "pitch_reset",
    category: "audio_pitch",
    label: "恢复原调 (0 Key)",
    desc: "将当前曲目恢复为原调",
    keywords: "pitch reset 原调 重置 音调",
    defaultApp: "Alt+0",
    liveGlobalPack: "Ctrl+Alt+0",
    backendDirect: true,
  },

  // ── 3. Lyrics (7) ───────────────────────────────────────────────────────
  {
    id: "toggle_stage_lyric_plane",
    category: "lyrics",
    label: "切换歌词前景 / 背景层",
    desc: "将画面歌词切换到模型前景或背景层",
    keywords: "plane vtuber avatar lyrics 前景 背景 图层 歌词",
    defaultApp: "Alt+P",
    liveGlobalPack: "Ctrl+Alt+P",
    backendDirect: true,
  },
  {
    id: "toggle_desktop_lyrics",
    category: "lyrics",
    label: "显示 / 隐藏桌面歌词",
    desc: "打开或隐藏桌面歌词悬浮窗",
    keywords: "desktop lyrics 桌面歌词 歌词 悬浮窗",
    defaultApp: "Alt+T",
    liveGlobalPack: "Ctrl+Alt+K",
    backendDirect: true,
  },
  {
    id: "toggle_desktop_lyrics_lock",
    category: "lyrics",
    label: "锁定 / 解锁桌面歌词",
    desc: "切换桌面歌词鼠标穿透锁定状态",
    keywords: "desktop lyrics lock clickthrough 桌面歌词 锁定 穿透",
    defaultApp: "Alt+Shift+T",
    liveGlobalPack: "Ctrl+Alt+Shift+K",
    backendDirect: true,
  },
  {
    id: "toggle_desktop_danmaku",
    category: "navigation",
    label: "显示 / 隐藏桌面弹幕",
    desc: "打开或隐藏桌面弹幕悬浮窗",
    keywords: "danmaku chat floating window 桌面弹幕 悬浮窗 弹幕",
    defaultApp: "Alt+J",
    backendDirect: true,
  },
  {
    id: "toggle_desktop_danmaku_lock",
    category: "navigation",
    label: "锁定 / 解锁桌面弹幕",
    desc: "切换桌面弹幕鼠标穿透锁定状态",
    keywords: "danmaku lock clickthrough 桌面弹幕 锁定 穿透",
    defaultApp: "Alt+Shift+J",
    backendDirect: true,
  },
  {
    id: "toggle_danmaku_tts",
    category: "navigation",
    label: "静音 / 恢复弹幕语音播报",
    desc: "静音或恢复弹幕语音播报",
    keywords: "danmaku tts voice mute speech 弹幕 语音 播报 朗读 静音",
    defaultApp: "Alt+N",
    backendDirect: false,
  },
  {
    id: "skip_danmaku_tts",
    category: "navigation",
    label: "跳过当前弹幕语音播报",
    desc: "跳过当前正在朗读的弹幕并继续下一条",
    keywords: "danmaku tts skip next voice 跳过 弹幕 播报 朗读",
    defaultApp: "Alt+Shift+N",
    backendDirect: false,
  },
  {
    id: "open_lyric_picker",
    category: "lyrics",
    label: "打开换词搜索",
    desc: "手动搜索并更换当前曲目的歌词",
    keywords: "lyric picker search 换词 搜索 歌词",
    defaultApp: "Alt+Y",
    backendDirect: false,
  },
  {
    id: "lyric_offset_earlier",
    category: "lyrics",
    label: "歌词提前 100ms",
    desc: "将当前曲目歌词时间提前 100 毫秒",
    keywords: "lyric offset earlier sync 歌词 提前 偏移",
    defaultApp: "Alt+=",
    backendDirect: true,
    repeatable: true,
  },
  {
    id: "lyric_offset_later",
    category: "lyrics",
    label: "歌词延后 100ms",
    desc: "将当前曲目歌词时间延后 100 毫秒",
    keywords: "lyric offset later sync 歌词 延后 偏移",
    defaultApp: "Alt+-",
    backendDirect: true,
    repeatable: true,
  },
  {
    id: "lyric_offset_reset",
    category: "lyrics",
    label: "重置歌词偏移",
    desc: "将当前曲目的歌词时间偏移重置为 0",
    keywords: "lyric offset reset 歌词 偏移 归零 重置",
    defaultApp: "Alt+Backspace",
    backendDirect: true,
  },

  // ── 4. Stage, Effects & Output (6) ──────────────────────────────────────
  {
    id: "toggle_spout_master",
    category: "stage_output",
    label: "开关 Spout2 输出",
    desc: "开启或暂停 Spout2 画面输出",
    keywords: "spout shoost vts output 画面 输出 开关",
    defaultApp: "Alt+Shift+S",
    backendDirect: true,
  },
  {
    id: "toggle_global_video",
    category: "stage_output",
    label: "切换视频画面 / 仅音频",
    desc: "开启或关闭 B 站视频画面显示",
    keywords: "video audio only 视频 画面 仅音频 开关",
    defaultApp: "Alt+Shift+V",
    backendDirect: true,
  },
  {
    id: "effect_next_mode",
    category: "stage_output",
    label: "下一个歌词特效",
    desc: "切换到下一个歌词特效样式",
    keywords: "effect next skin 特效 样式 下一个",
    defaultApp: "Alt+.",
    backendDirect: true,
  },
  {
    id: "effect_prev_mode",
    category: "stage_output",
    label: "上一个歌词特效",
    desc: "切换到上一个歌词特效样式",
    keywords: "effect prev skin 特效 样式 上一个",
    defaultApp: "Alt+,",
    backendDirect: true,
  },
  {
    id: "toggle_stage_view",
    category: "stage_output",
    label: "切换播放页视图",
    desc: "切换播放页的展示视图",
    keywords: "carousel stage view 播放页 视图 切换",
    defaultApp: "Ctrl+B",
    backendDirect: false,
    allowInInput: true,
  },
  {
    id: "toggle_theme",
    category: "stage_output",
    label: "浅色 / 深色模式",
    desc: "切换浅色模式与深色模式",
    keywords: "theme dark light 浅色 深色 模式 主题",
    defaultApp: "Alt+Shift+D",
    backendDirect: false,
  },

  // ── 5. Queue & Requests (4) ─────────────────────────────────────────────
  {
    id: "toggle_diange_enabled",
    category: "queue_requests",
    label: "开启 / 暂停点歌",
    desc: "开启或暂停接收观众弹幕点歌",
    keywords: "diange request stop 暂停点歌 点歌 弹幕 开关",
    defaultApp: "Alt+Shift+Q",
    liveGlobalPack: "Ctrl+Alt+Q",
    backendDirect: true,
  },
  {
    id: "cycle_auto_play_mode",
    category: "queue_requests",
    label: "切换自动播放模式",
    desc: "在自动播放、仅音乐自动、手动播放之间切换",
    keywords: "autoplay manual 自动播放 手动 模式",
    defaultApp: "",
    backendDirect: true,
  },
  {
    id: "locate_now_playing",
    category: "queue_requests",
    label: "在歌单中定位当前歌曲",
    desc: "跳转到当前播放歌曲所在的歌单位置",
    keywords: "locate playlist 定位 歌单 当前歌曲",
    defaultApp: "Alt+G",
    backendDirect: false,
  },
  {
    id: "clear_queue",
    category: "queue_requests",
    label: "清空待播队列",
    desc: "清空当前所有待播曲目",
    keywords: "clear queue 清空 队列 待播",
    defaultApp: "",
    backendDirect: true,
    danger: true,
  },

  // ── 6. Navigation, Panels & Hotkey Lock (13) ────────────────────────────
  {
    id: "toggle_hotkey_lock",
    category: "navigation",
    label: "锁定 / 解锁快捷键",
    desc: "锁定或恢复全局快捷键，避免打游戏时误触",
    keywords: "lock game hotkey 快捷键 锁定 游戏 防误触 解锁",
    defaultApp: "Alt+Shift+L",
    liveGlobalPack: "Ctrl+Alt+F10",
    backendDirect: true,
    allowInInput: true,
    lockExempt: true,
  },
  {
    id: "open_command_palette",
    category: "navigation",
    label: "打开命令面板",
    desc: "搜索并执行常用操作与设置",
    keywords: "command palette 命令 面板 搜索",
    defaultApp: "Ctrl+K",
    backendDirect: false,
    allowInInput: true,
    lockExempt: true,
  },
  {
    id: "toggle_rack_drawer",
    category: "navigation",
    label: "打开 / 收起侧边栏",
    desc: "展开或收起右侧边栏",
    keywords: "sidebar drawer danmaku 侧边栏 弹幕 历史",
    defaultApp: "Ctrl+D",
    backendDirect: false,
    allowInInput: true,
  },
  {
    id: "focus_search",
    category: "navigation",
    label: "跳到搜歌页并聚焦搜索框",
    desc: "切换到搜歌页并直接聚焦搜索框",
    keywords: "search find 搜歌 搜索 聚焦 查找",
    defaultApp: "Ctrl+F",
    backendDirect: false,
    allowInInput: true,
  },
  {
    id: "toggle_main_window",
    category: "navigation",
    label: "显示 / 隐藏主窗口",
    desc: "将主窗口显示到前台或隐藏到系统托盘",
    keywords: "window show hide 窗口 显示 隐藏 托盘",
    defaultApp: "",
    liveGlobalPack: "Ctrl+Alt+H",
    backendDirect: true,
    globalFocused: true,
  },
  {
    id: "open_mobile_remote",
    category: "navigation",
    label: "打开手机遥控配对",
    desc: "打开手机或平板扫码遥控窗口",
    keywords: "mobile remote qr 手机 遥控 扫码",
    defaultApp: "Alt+M",
    backendDirect: false,
  },
  {
    id: "open_shortcuts_help",
    category: "navigation",
    label: "打开快捷键列表",
    desc: "查看当前全部生效的快捷键",
    keywords: "shortcuts help 快捷键 列表 帮助",
    defaultApp: "Ctrl+/",
    backendDirect: false,
    allowInInput: true,
    lockExempt: true,
  },
  {
    id: "nav_stage",
    category: "navigation",
    label: "切换到播放页",
    desc: "打开播放与待播队列页面",
    keywords: "stage 播放页 播放 队列",
    defaultApp: "Ctrl+1",
    backendDirect: false,
    allowInInput: true,
  },
  {
    id: "nav_search",
    category: "navigation",
    label: "切换到搜歌页",
    desc: "打开音乐与视频搜索页面",
    keywords: "search 搜歌页 搜歌 搜索",
    defaultApp: "Ctrl+2",
    backendDirect: false,
    allowInInput: true,
  },
  {
    id: "nav_playlists",
    category: "navigation",
    label: "切换到歌单页",
    desc: "打开歌单管理页面",
    keywords: "playlists 歌单页 歌单",
    defaultApp: "Ctrl+3",
    backendDirect: false,
    allowInInput: true,
  },
  {
    id: "nav_overlay",
    category: "navigation",
    label: "切换到画面页",
    desc: "打开直播画面样式与 OBS / Spout2 输出页面",
    keywords: "overlay 画面页 画面 obs spout 特效",
    defaultApp: "Ctrl+4",
    backendDirect: false,
    allowInInput: true,
  },
  {
    id: "nav_room",
    category: "navigation",
    label: "切换到直播间页",
    desc: "打开直播间连接与平台账号登录页面",
    keywords: "room 直播间页 直播间 账号 连接",
    defaultApp: "Ctrl+5",
    backendDirect: false,
    allowInInput: true,
  },
  {
    id: "nav_rules",
    category: "navigation",
    label: "切换到设置页",
    desc: "打开点歌规则、音频与快捷键设置页面",
    keywords: "rules settings 设置页 设置 规则 快捷键",
    defaultApp: "Ctrl+6",
    backendDirect: false,
    allowInInput: true,
  },
];

export const SHORTCUT_ACTION_MAP: Record<ShortcutActionId, ShortcutActionDef> =
  SHORTCUT_CATALOG.reduce(
    (acc, def) => {
      acc[def.id] = def;
      return acc;
    },
    {} as Record<ShortcutActionId, ShortcutActionDef>,
  );

export const LIVE_GLOBAL_PACK_ACTIONS: ShortcutActionDef[] = SHORTCUT_CATALOG.filter(
  (def) => Boolean(def.liveGlobalPack),
);

// ── Global recording suspension flag (prevents accidental triggers while capturing a keybind) ──
let shortcutRecordingDepth = 0;
const recordingListeners = new Set<() => void>();

export function isShortcutRecording(): boolean {
  return shortcutRecordingDepth > 0;
}

export function setShortcutRecordingActive(active: boolean): void {
  const prev = shortcutRecordingDepth > 0;
  shortcutRecordingDepth = Math.max(0, shortcutRecordingDepth + (active ? 1 : -1));
  const next = shortcutRecordingDepth > 0;
  if (prev !== next) {
    recordingListeners.forEach((fn) => fn());
  }
}

export function resetShortcutRecordingState(): void {
  if (shortcutRecordingDepth !== 0) {
    shortcutRecordingDepth = 0;
    recordingListeners.forEach((fn) => fn());
  }
}

export function subscribeShortcutRecording(listener: () => void): () => void {
  recordingListeners.add(listener);
  return () => {
    recordingListeners.delete(listener);
  };
}

// ── Canonical Key Normalization (1:1 parity with Rust `firefly-core/src/config.rs`) ──────────

const CODE_TO_CANONICAL_KEY: Record<string, string> = {
  Space: "Space",
  Enter: "Enter",
  NumpadEnter: "Enter",
  Backspace: "Backspace",
  Tab: "Tab",
  Delete: "Delete",
  Insert: "Insert",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  ArrowUp: "ArrowUp",
  ArrowDown: "ArrowDown",
  ArrowLeft: "ArrowLeft",
  ArrowRight: "ArrowRight",
  BracketLeft: "[",
  BracketRight: "]",
  Minus: "-",
  Equal: "=",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Semicolon: ";",
  Quote: "'",
  Backslash: "\\",
  Backquote: "`",
  ScrollLock: "ScrollLock",
  Pause: "Pause",
  NumpadAdd: "NumpadAdd",
  NumpadSubtract: "NumpadSubtract",
  NumpadMultiply: "NumpadMultiply",
  NumpadDivide: "NumpadDivide",
  NumpadDecimal: "NumpadDecimal",
  MediaPlayPause: "MediaPlayPause",
  MediaTrackNext: "MediaNextTrack",
  MediaNextTrack: "MediaNextTrack",
  MediaTrackPrevious: "MediaPreviousTrack",
  MediaPreviousTrack: "MediaPreviousTrack",
  MediaStop: "MediaStop",
  AudioVolumeMute: "VolumeMute",
  VolumeMute: "VolumeMute",
  AudioVolumeUp: "VolumeUp",
  VolumeUp: "VolumeUp",
  AudioVolumeDown: "VolumeDown",
  VolumeDown: "VolumeDown",
};

const MODIFIER_CODES = new Set([
  "ControlLeft",
  "ControlRight",
  "AltLeft",
  "AltRight",
  "ShiftLeft",
  "ShiftRight",
  "MetaLeft",
  "MetaRight",
  "OSLeft",
  "OSRight",
]);

function codeToCanonicalMainKey(code: string, fallbackKey?: string): string | null {
  if (code && MODIFIER_CODES.has(code)) return null;
  if (code) {
    if (code.startsWith("Key") && code.length === 4) {
      const ch = code[3].toUpperCase();
      if (ch >= "A" && ch <= "Z") return ch;
    }
    if (code.startsWith("Digit") && code.length === 6) {
      const d = code[5];
      if (d >= "0" && d <= "9") return d;
    }
    if (/^F([1-9]|1\d|2[0-4])$/.test(code)) {
      return code;
    }
    if (/^Numpad[0-9]$/.test(code)) {
      return code;
    }
    if (CODE_TO_CANONICAL_KEY[code]) {
      return CODE_TO_CANONICAL_KEY[code];
    }
  }
  // Fallback for media keys or synthetic KeyboardEvents where `code` may be empty
  if (fallbackKey) {
    if (fallbackKey === " " || fallbackKey === "Spacebar" || fallbackKey === "Space") {
      return "Space";
    }
    const f = fallbackKey.trim();
    if (f.length === 1) {
      const upper = f.toUpperCase();
      if ((upper >= "A" && upper <= "Z") || (upper >= "0" && upper <= "9")) return upper;
      if ("[]-=,./;'\\`".includes(f)) return f;
    }
    if (CODE_TO_CANONICAL_KEY[f]) return CODE_TO_CANONICAL_KEY[f];
    if (/^F([1-9]|1\d|2[0-4])$/i.test(f)) return f.toUpperCase();
  }
  return null;
}

/** Convert a live DOM `KeyboardEvent` into a canonical shortcut combo (e.g. `"Ctrl+Alt+P"`). */
export function eventToCanonicalShortcut(e: KeyboardEvent): string | null {
  if (e.isComposing || e.keyCode === 229) return null;
  const mainKey = codeToCanonicalMainKey(e.code, e.key);
  if (!mainKey) return null;
  const parts: string[] = [];
  if (e.ctrlKey) parts.push("Ctrl");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  if (e.metaKey) parts.push("Meta");
  parts.push(mainKey);
  return parts.join("+");
}

/** Validate whether a canonical shortcut combo is safe for OS-wide global hotkeys. */
export function validateGlobalHotkeyCombo(combo: string): { ok: true } | { ok: false; reason: string } {
  if (!combo) return { ok: true };
  const parts = combo.split("+");
  const mainKey = parts[parts.length - 1] ?? "";
  if (mainKey === "F12") {
    return {
      ok: false,
      reason: "Windows 系统将 F12 保留给调试器使用，请改用 F1–F11（如 Ctrl+Alt+F10）",
    };
  }
  const hasPrimaryMod =
    parts.includes("Ctrl") || parts.includes("Alt") || parts.includes("Meta");
  const isFnKey = /^F([1-9]|1[0-1]|1[3-9]|2[0-4])$/.test(mainKey);
  const isSpecial = [
    "ScrollLock",
    "Pause",
    "MediaPlayPause",
    "MediaNextTrack",
    "MediaPreviousTrack",
    "MediaStop",
    "VolumeMute",
    "VolumeUp",
    "VolumeDown",
  ].includes(mainKey);

  if (!hasPrimaryMod && !isFnKey && !isSpecial) {
    return {
      ok: false,
      reason: "为防打字/打游戏误触，全局热键需要包含 Ctrl / Alt / Win，或使用 F1–F11 / 媒体键",
    };
  }
  return { ok: true };
}

const SHORTCUTS_CFG_CACHE = new WeakMap<AppConfig, ShortcutsConfig>();
const SHORTCUTS_INDEX_CACHE = new WeakMap<ShortcutsConfig, ResolvedShortcutsIndex>();
const SHORTCUTS_LABELS_CACHE = new WeakMap<
  ResolvedShortcutsIndex,
  Record<ShortcutActionId, string>
>();
let DEFAULT_SHORTCUTS_CFG_SINGLETON: ShortcutsConfig | null = null;
let DEFAULT_SHORTCUTS_INDEX_SINGLETON: ResolvedShortcutsIndex | null = null;

export function resolveShortcutsConfig(cfg?: AppConfig | null): ShortcutsConfig {
  if (!cfg) {
    if (!DEFAULT_SHORTCUTS_CFG_SINGLETON) {
      DEFAULT_SHORTCUTS_CFG_SINGLETON = {
        global_enabled: DEFAULT_SHORTCUTS_CONFIG.global_enabled,
        lock_in_app_when_locked: DEFAULT_SHORTCUTS_CONFIG.lock_in_app_when_locked,
        auto_lock_fullscreen_game: DEFAULT_SHORTCUTS_CONFIG.auto_lock_fullscreen_game,
        auto_lock_exempt_apps: [...DEFAULT_AUTO_LOCK_EXEMPT_APPS],
        auto_lock_apps: [],
        bindings: {},
      };
    }
    return DEFAULT_SHORTCUTS_CFG_SINGLETON;
  }
  const cached = SHORTCUTS_CFG_CACHE.get(cfg);
  if (cached) return cached;
  const raw = cfg.shortcuts;
  const resolved: ShortcutsConfig = {
    global_enabled: raw?.global_enabled ?? DEFAULT_SHORTCUTS_CONFIG.global_enabled,
    lock_in_app_when_locked:
      raw?.lock_in_app_when_locked ?? DEFAULT_SHORTCUTS_CONFIG.lock_in_app_when_locked,
    auto_lock_fullscreen_game:
      raw?.auto_lock_fullscreen_game ?? DEFAULT_SHORTCUTS_CONFIG.auto_lock_fullscreen_game,
    auto_lock_exempt_apps: Array.isArray(raw?.auto_lock_exempt_apps)
      ? raw.auto_lock_exempt_apps
      : [...DEFAULT_AUTO_LOCK_EXEMPT_APPS],
    auto_lock_apps: Array.isArray(raw?.auto_lock_apps) ? raw.auto_lock_apps : [],
    bindings: raw?.bindings ? { ...raw.bindings } : {},
  };
  SHORTCUTS_CFG_CACHE.set(cfg, resolved);
  return resolved;
}

export interface ResolvedShortcutEntry {
  def: ShortcutActionDef;
  app: string;
  global: string;
  appCustomized: boolean;
  globalCustomized: boolean;
  appConflictsWith: ShortcutActionId[];
  globalConflictsWith: ShortcutActionId[];
}

export interface ResolvedShortcutsIndex {
  config: ShortcutsConfig;
  entries: ResolvedShortcutEntry[];
  byId: Record<ShortcutActionId, ResolvedShortcutEntry>;
  appComboToAction: Map<string, ShortcutActionId>;
  globalCount: number;
  customizedCount: number;
  appConflictCount: number;
  globalConflictCount: number;
}

export function resolveShortcutsIndex(cfg?: AppConfig | null): ResolvedShortcutsIndex {
  if (!cfg && DEFAULT_SHORTCUTS_INDEX_SINGLETON) {
    return DEFAULT_SHORTCUTS_INDEX_SINGLETON;
  }
  const sc = resolveShortcutsConfig(cfg);
  const cached = SHORTCUTS_INDEX_CACHE.get(sc);
  if (cached) return cached;
  const appOwners = new Map<string, ShortcutActionId[]>();
  const globalOwners = new Map<string, ShortcutActionId[]>();

  const draft = SHORTCUT_CATALOG.map((def) => {
    const ov = sc.bindings[def.id];
    const app = ov && ov.app !== undefined ? ov.app : def.defaultApp;
    const global = ov && ov.global !== undefined ? ov.global : "";
    if (app) {
      const list = appOwners.get(app) ?? [];
      list.push(def.id);
      appOwners.set(app, list);
    }
    if (global) {
      const list = globalOwners.get(global) ?? [];
      list.push(def.id);
      globalOwners.set(global, list);
    }
    return {
      def,
      app,
      global,
      appCustomized: app !== def.defaultApp,
      globalCustomized: global !== "",
    };
  });

  const byId = {} as Record<ShortcutActionId, ResolvedShortcutEntry>;
  const appComboToAction = new Map<string, ShortcutActionId>();
  let globalCount = 0;
  let customizedCount = 0;
  let appConflictCount = 0;
  let globalConflictCount = 0;

  const entries: ResolvedShortcutEntry[] = draft.map((row) => {
    const appConflictsWith = row.app
      ? (appOwners.get(row.app) ?? []).filter((id) => id !== row.def.id)
      : [];
    const globalConflictsWith = row.global
      ? (globalOwners.get(row.global) ?? []).filter((id) => id !== row.def.id)
      : [];
    if (row.global) globalCount += 1;
    if (row.appCustomized || row.globalCustomized) customizedCount += 1;
    if (appConflictsWith.length > 0) appConflictCount += 1;
    if (globalConflictsWith.length > 0) globalConflictCount += 1;
    if (row.app && !appComboToAction.has(row.app)) {
      appComboToAction.set(row.app, row.def.id);
    }
    const entry: ResolvedShortcutEntry = {
      ...row,
      appConflictsWith,
      globalConflictsWith,
    };
    byId[row.def.id] = entry;
    return entry;
  });

  const index: ResolvedShortcutsIndex = {
    config: sc,
    entries,
    byId,
    appComboToAction,
    globalCount,
    customizedCount,
    appConflictCount,
    globalConflictCount,
  };
  SHORTCUTS_INDEX_CACHE.set(sc, index);
  if (!cfg) {
    DEFAULT_SHORTCUTS_INDEX_SINGLETON = index;
  }
  return index;
}

/** Produce a clean delta-override `ShortcutsConfig` patch for updating a single action's app or global key. */
export function buildUpdatedShortcutsConfig(
  current: ShortcutsConfig,
  actionId: ShortcutActionId,
  scope: "app" | "global",
  nextCombo: string,
  clearConflictingActionIds: ShortcutActionId[] = [],
): ShortcutsConfig {
  const nextBindings: Record<string, ShortcutBinding> = { ...current.bindings };

  const writeSlot = (id: ShortcutActionId, slotScope: "app" | "global", value: string) => {
    const def = SHORTCUT_ACTION_MAP[id];
    const prev = nextBindings[id] ?? {};
    const nextEntry: ShortcutBinding = { ...prev };

    if (slotScope === "app") {
      if (value === def.defaultApp) {
        delete nextEntry.app;
      } else {
        nextEntry.app = value;
      }
    } else {
      if (!value) {
        delete nextEntry.global;
      } else {
        nextEntry.global = value;
      }
    }

    if (nextEntry.app === undefined && nextEntry.global === undefined) {
      delete nextBindings[id];
    } else {
      nextBindings[id] = nextEntry;
    }
  };

  for (const conflictId of clearConflictingActionIds) {
    if (conflictId !== actionId) {
      writeSlot(conflictId, scope, "");
    }
  }
  writeSlot(actionId, scope, nextCombo);

  return {
    ...current,
    bindings: nextBindings,
  };
}

/** Reset a single action back to its built-in default (clears both app override and global binding). */
export function resetSingleShortcut(
  current: ShortcutsConfig,
  actionId: ShortcutActionId,
): ShortcutsConfig {
  const nextBindings = { ...current.bindings };
  delete nextBindings[actionId];
  return { ...current, bindings: nextBindings };
}

/** Apply the curated 14-hotkey Live Streamer Global Pack while preserving customized in-app shortcuts. */
export function applyLiveGlobalPack(current: ShortcutsConfig): ShortcutsConfig {
  const nextBindings: Record<string, ShortcutBinding> = { ...current.bindings };
  for (const def of LIVE_GLOBAL_PACK_ACTIONS) {
    if (!def.liveGlobalPack) continue;
    const prev = nextBindings[def.id] ?? {};
    nextBindings[def.id] = {
      ...prev,
      global: def.liveGlobalPack,
    };
  }
  return {
    ...current,
    global_enabled: true,
    bindings: nextBindings,
  };
}

/** Clear all OS-wide global hotkeys while keeping customized in-app shortcuts intact. */
export function clearAllGlobalHotkeys(current: ShortcutsConfig): ShortcutsConfig {
  const nextBindings: Record<string, ShortcutBinding> = {};
  for (const [id, binding] of Object.entries(current.bindings)) {
    if (binding.app !== undefined) {
      nextBindings[id] = { app: binding.app };
    }
  }
  return {
    ...current,
    bindings: nextBindings,
  };
}

// ── Human-friendly keycap formatting ─────────────────────────────────────────────────────────

const KEY_DISPLAY_LABELS: Record<string, string> = {
  Ctrl: "Ctrl",
  Alt: "Alt",
  Shift: "Shift",
  Meta: "Win",
  Space: "Space",
  Enter: "Enter",
  Backspace: "⌫",
  Tab: "Tab",
  Delete: "Del",
  Insert: "Ins",
  Home: "Home",
  End: "End",
  PageUp: "PgUp",
  PageDown: "PgDn",
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  ScrollLock: "ScrLk",
  Pause: "Pause",
  NumpadAdd: "Num+",
  NumpadSubtract: "Num-",
  NumpadMultiply: "Num*",
  NumpadDivide: "Num/",
  NumpadDecimal: "Num.",
  MediaPlayPause: "⏯",
  MediaNextTrack: "⏭",
  MediaPreviousTrack: "⏮",
  MediaStop: "⏹",
  VolumeMute: "🔇",
  VolumeUp: "🔊",
  VolumeDown: "🔉",
};

export function formatShortcutParts(combo?: string | null): string[] {
  if (!combo) return [];
  return combo
    .split("+")
    .filter(Boolean)
    .map((p) => {
      if (KEY_DISPLAY_LABELS[p]) return KEY_DISPLAY_LABELS[p];
      if (p.startsWith("Numpad")) return `Num${p.slice(6)}`;
      return p;
    });
}

export function formatShortcutLabel(combo?: string | null): string {
  const parts = formatShortcutParts(combo);
  return parts.join("+");
}

/** O(1) WeakMap-cached helper to read the live formatted in-app shortcut for any action (empty string if unbound). */
export function getActionShortcutLabel(
  cfg: AppConfig | null | undefined,
  actionId: ShortcutActionId,
): string {
  const index = resolveShortcutsIndex(cfg);
  let labels = SHORTCUTS_LABELS_CACHE.get(index);
  if (!labels) {
    labels = {} as Record<ShortcutActionId, string>;
    for (const entry of index.entries) {
      labels[entry.def.id] = formatShortcutLabel(entry.app);
    }
    SHORTCUTS_LABELS_CACHE.set(index, labels);
  }
  return labels[actionId] ?? "";
}
