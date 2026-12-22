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
    label: "播放与进度控制",
    desc: "播停、切歌、重唱、快进快退与 B 站视频续播",
  },
  {
    id: "audio_pitch",
    code: "02",
    label: "音量与升降调",
    desc: "智能/独立音量控制、静音与唱见实时升降 Key",
  },
  {
    id: "lyrics",
    code: "03",
    label: "歌词与桌面提词器",
    desc: "皮套前后层瞬移、提词窗显隐穿透、换词与对轴微调",
  },
  {
    id: "stage_output",
    code: "04",
    label: "舞台、特效与输出",
    desc: "Spout2 画面直连、视频纯音频切换与特效 PV 切皮肤",
  },
  {
    id: "queue_requests",
    code: "05",
    label: "点歌收单与队列",
    desc: "一键截单、自动接播策略、曲目册定位与清空待播",
  },
  {
    id: "navigation",
    code: "06",
    label: "导航、面板与快捷键锁",
    desc: "打游戏防误触锁、老板键呼出、命令面板与空间切换",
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
    desc: "有曲目时播/停；空闲且非纯手动模式时自动开播下一首",
    keywords: "play pause 播放 暂停 开关",
    defaultApp: "Space",
    liveGlobalPack: "Ctrl+Alt+Space",
    backendDirect: true,
  },
  {
    id: "next_track",
    category: "playback",
    label: "切下一首",
    desc: "立即切歌并进入下一首待播或空闲歌单曲目",
    keywords: "next skip 切歌 下一首 跳过",
    defaultApp: "Alt+ArrowRight",
    liveGlobalPack: "Ctrl+Alt+ArrowRight",
    backendDirect: true,
  },
  {
    id: "stop_playback",
    category: "playback",
    label: "停止播放",
    desc: "彻底停止当前播放并清空正在演奏状态",
    keywords: "stop 停止 停播",
    defaultApp: "Alt+S",
    backendDirect: true,
  },
  {
    id: "restart_track",
    category: "playback",
    label: "从头重播本首",
    desc: "唱错词或想重来时一键跳回 00:00（同时同步 B 站视频进度）",
    keywords: "restart replay 重播 重唱 从头 00:00",
    defaultApp: "Ctrl+Shift+R",
    backendDirect: true,
  },
  {
    id: "seek_backward",
    category: "playback",
    label: "快退 5 秒",
    desc: "当前曲目或视频向后回退 5 秒（支持长按连续步进）",
    keywords: "seek back rewind 快退 后退 倒退 进度",
    defaultApp: "Alt+Shift+ArrowLeft",
    backendDirect: true,
    repeatable: true,
  },
  {
    id: "seek_forward",
    category: "playback",
    label: "快进 5 秒",
    desc: "当前曲目或视频向前快进 5 秒（支持长按连续步进）",
    keywords: "seek forward 快进 前进 进度",
    defaultApp: "Alt+Shift+ArrowRight",
    backendDirect: true,
    repeatable: true,
  },
  {
    id: "cycle_play_order",
    category: "playback",
    label: "切换播放顺序",
    desc: "在「顺序播放 → 随机漫游 → 单曲循环」之间循环切换",
    keywords: "order shuffle repeat loop 顺序 随机 单曲 循环",
    defaultApp: "Alt+O",
    backendDirect: true,
  },
  {
    id: "open_video_in_browser",
    category: "playback",
    label: "浏览器续播当前 B 站视频",
    desc: "从已播秒数直接跳浏览器继续观看，并自动暂停歌匣防回音",
    keywords: "browser bilibili bv video 浏览器 续播 跳转 视频",
    defaultApp: "Alt+V",
    backendDirect: false,
  },

  // ── 2. Volume & Pitch (8) ───────────────────────────────────────────────
  {
    id: "volume_up",
    category: "audio_pitch",
    label: "音量加大 (+5%)",
    desc: "智能跟随当前曲目类型调节放歌音量或 B 站视频音量",
    keywords: "volume up louder 音量 加大 大声",
    defaultApp: "Alt+ArrowUp",
    liveGlobalPack: "Ctrl+Alt+ArrowUp",
    backendDirect: true,
    repeatable: true,
  },
  {
    id: "volume_down",
    category: "audio_pitch",
    label: "音量减小 (-5%)",
    desc: "智能跟随当前曲目类型调节放歌音量或 B 站视频音量",
    keywords: "volume down quieter 音量 减小 小声",
    defaultApp: "Alt+ArrowDown",
    liveGlobalPack: "Ctrl+Alt+ArrowDown",
    backendDirect: true,
    repeatable: true,
  },
  {
    id: "toggle_mute",
    category: "audio_pitch",
    label: "静音 / 取消静音",
    desc: "一键静音或恢复先前音量",
    keywords: "mute silent 静音 闭麦 恢复音量",
    defaultApp: "M",
    liveGlobalPack: "Ctrl+Alt+U",
    backendDirect: true,
  },
  {
    id: "video_volume_up",
    category: "audio_pitch",
    label: "B 站视频音量 +5%",
    desc: "独立调大 B 站视频播放音量，不影响听歌音量",
    keywords: "video volume up 视频 音量 独立 加大",
    defaultApp: "",
    backendDirect: true,
    repeatable: true,
  },
  {
    id: "video_volume_down",
    category: "audio_pitch",
    label: "B 站视频音量 -5%",
    desc: "独立调小 B 站视频播放音量，不影响听歌音量",
    keywords: "video volume down 视频 音量 独立 减小",
    defaultApp: "",
    backendDirect: true,
    repeatable: true,
  },
  {
    id: "pitch_down",
    category: "audio_pitch",
    label: "降半音 (-1 Key)",
    desc: "本首实时降调，切歌后自动恢复原调不继承",
    keywords: "pitch down key 降调 降半音 音调 唱歌",
    defaultApp: "Alt+[",
    liveGlobalPack: "Ctrl+Alt+[",
    backendDirect: true,
  },
  {
    id: "pitch_up",
    category: "audio_pitch",
    label: "升半音 (+1 Key)",
    desc: "本首实时升调，切歌后自动恢复原调不继承",
    keywords: "pitch up key 升调 升半音 音调 唱歌",
    defaultApp: "Alt+]",
    liveGlobalPack: "Ctrl+Alt+]",
    backendDirect: true,
  },
  {
    id: "pitch_reset",
    category: "audio_pitch",
    label: "恢复原调 (0 Key)",
    desc: "本首音调一键归零回到原调",
    keywords: "pitch reset 原调 重置 音调",
    defaultApp: "Alt+0",
    liveGlobalPack: "Ctrl+Alt+0",
    backendDirect: true,
  },

  // ── 3. Lyrics & Teleprompter (7) ────────────────────────────────────────
  {
    id: "toggle_stage_lyric_plane",
    category: "lyrics",
    label: "舞台歌词穿越皮套（前 / 后）",
    desc: "VTuber 双层夹心下零闪烁瞬移特效/逐字歌词到皮套前或皮套后",
    keywords: "plane vtuber avatar lyrics 皮套 前景 后景 穿越 歌词 夹心",
    defaultApp: "Alt+P",
    liveGlobalPack: "Ctrl+Alt+P",
    backendDirect: true,
  },
  {
    id: "toggle_desktop_lyrics",
    category: "lyrics",
    label: "显示 / 隐藏桌面提词器",
    desc: "一键呼出或隐藏独立 4 行主播悬浮提词窗",
    keywords: "teleprompter desktop lyrics 提词器 桌面歌词 浮窗",
    defaultApp: "Alt+T",
    liveGlobalPack: "Ctrl+Alt+K",
    backendDirect: true,
  },
  {
    id: "toggle_desktop_lyrics_lock",
    category: "lyrics",
    label: "锁定 / 解锁提词器防误触",
    desc: "切换桌面提词器鼠标穿透状态，打游戏不误点、需移动时一键解锁",
    keywords: "teleprompter lock clickthrough 提词器 锁定 穿透 防误触",
    defaultApp: "Alt+Shift+T",
    liveGlobalPack: "Ctrl+Alt+Shift+K",
    backendDirect: true,
  },
  {
    id: "toggle_desktop_danmaku",
    category: "navigation",
    label: "显示 / 隐藏桌面弹幕姬",
    desc: "一键呼出或隐藏独立透明悬浮弹幕窗（隐藏时自动断开连接不占资源）",
    keywords: "danmaku chat floating window 弹幕姬 悬浮窗 弹幕",
    defaultApp: "Alt+J",
    backendDirect: true,
  },
  {
    id: "toggle_desktop_danmaku_lock",
    category: "navigation",
    label: "锁定 / 解锁弹幕窗防误触",
    desc: "切换桌面悬浮弹幕窗鼠标穿透状态，打游戏不误点、右键托盘随时解锁",
    keywords: "danmaku lock clickthrough 弹幕窗 锁定 穿透 防误触",
    defaultApp: "Alt+Shift+J",
    backendDirect: true,
  },
  {
    id: "toggle_danmaku_tts",
    category: "navigation",
    label: "静音 / 恢复弹幕离线语音播报",
    desc: "一键静音（立即打断并清空队列）或恢复本地离线 TTS 语音播报",
    keywords: "danmaku tts voice mute speech 弹幕 语音 播报 朗读 静音",
    defaultApp: "Alt+N",
    backendDirect: false,
  },
  {
    id: "skip_danmaku_tts",
    category: "navigation",
    label: "跳过当前弹幕语音播报",
    desc: "立刻打断正在朗读的弹幕并继续播报队列中的下一条高优消息",
    keywords: "danmaku tts skip next voice 跳过 弹幕 播报 朗读",
    defaultApp: "Alt+Shift+N",
    backendDirect: false,
  },
  {
    id: "open_lyric_picker",
    category: "lyrics",
    label: "打开「换词」搜索框",
    desc: "立即展开底部跨 5 平台手动换词浮窗，找更准的逐字词",
    keywords: "lyric picker search 换词 找词 歌词匹配",
    defaultApp: "Alt+Y",
    backendDirect: false,
  },
  {
    id: "lyric_offset_earlier",
    category: "lyrics",
    label: "本首歌词提前 100ms",
    desc: "歌词慢半拍时现场微调提前（兼容内置与外部采集播放器，切歌自动归零）",
    keywords: "lyric offset earlier sync 歌词 提前 偏移 对轴 快一点",
    defaultApp: "Alt+=",
    backendDirect: true,
    repeatable: true,
  },
  {
    id: "lyric_offset_later",
    category: "lyrics",
    label: "本首歌词延后 100ms",
    desc: "歌词快半拍时现场微调延后（仅本首生效，切歌自动归零）",
    keywords: "lyric offset later sync 歌词 延后 偏移 对轴 慢一点",
    defaultApp: "Alt+-",
    backendDirect: true,
    repeatable: true,
  },
  {
    id: "lyric_offset_reset",
    category: "lyrics",
    label: "本首歌词偏移归零",
    desc: "将当前曲目的临时歌词时间偏移重置为 0ms",
    keywords: "lyric offset reset 歌词 偏移 归零 重置",
    defaultApp: "Alt+Backspace",
    backendDirect: true,
  },

  // ── 4. Stage, Effects & Output (6) ──────────────────────────────────────
  {
    id: "toggle_spout_master",
    category: "stage_output",
    label: "Spout2 画面直连总开关",
    desc: "一键暂停或恢复全部 Spout2 画面直连推送（省显卡/紧急切源）",
    keywords: "spout shoost vts output 直连 画面 推流 开关",
    defaultApp: "Alt+Shift+S",
    backendDirect: true,
  },
  {
    id: "toggle_global_video",
    category: "stage_output",
    label: "切换 B 站视频画面 / 纯音频",
    desc: "全局开关 B 站视频舞台画面，紧急一键切纯音频防画面事故",
    keywords: "video audio only 视频 画面 纯音频 开关",
    defaultApp: "Alt+Shift+V",
    backendDirect: true,
  },
  {
    id: "effect_next_mode",
    category: "stage_output",
    label: "切换下一套特效 PV 皮肤",
    desc: "直播中顺手切到下一套特效 PV 视觉皮肤（含已启用的模组皮肤）",
    keywords: "effect next skin pv 特效 皮肤 下一套 氛围",
    defaultApp: "Alt+.",
    backendDirect: true,
  },
  {
    id: "effect_prev_mode",
    category: "stage_output",
    label: "切换上一套特效 PV 皮肤",
    desc: "切回上一套特效 PV 视觉皮肤",
    keywords: "effect prev skin pv 特效 皮肤 上一套 氛围",
    defaultApp: "Alt+,",
    backendDirect: true,
  },
  {
    id: "toggle_stage_view",
    category: "stage_output",
    label: "切换「剧场主景 ↔ 3D 声匣弧轨」",
    desc: "台前舞台双视觉形态无缝变形切换",
    keywords: "carousel stage view 3d 弧轨 剧场 主景",
    defaultApp: "Ctrl+B",
    backendDirect: false,
    allowInInput: true,
  },
  {
    id: "toggle_theme",
    category: "stage_output",
    label: "开灯 / 关灯（明暗主题）",
    desc: "在「暗夜剧场」与「宣纸明场」之间径向波纹切换",
    keywords: "theme dark light 开灯 关灯 主题 暗夜 宣纸",
    defaultApp: "Alt+Shift+D",
    backendDirect: false,
  },

  // ── 5. Queue & Requests (4) ─────────────────────────────────────────────
  {
    id: "toggle_diange_enabled",
    category: "queue_requests",
    label: "开启 / 暂停观众点歌（截单）",
    desc: "快下播或专注打游戏时一键「截单」暂停弹幕点歌，或随时恢复收单",
    keywords: "diange request stop 截单 点歌 弹幕 收单 暂停",
    defaultApp: "Alt+Shift+Q",
    liveGlobalPack: "Ctrl+Alt+Q",
    backendDirect: true,
  },
  {
    id: "cycle_auto_play_mode",
    category: "queue_requests",
    label: "切换自动接播策略",
    desc: "在「全自动接播 → 仅歌自动(视频待点击) → 纯手动点单」间切换",
    keywords: "autoplay manual 自动 接播 手动 点单 模式",
    defaultApp: "",
    backendDirect: true,
  },
  {
    id: "locate_now_playing",
    category: "queue_requests",
    label: "在曲目册中定位当前歌曲",
    desc: "空闲歌单播放时一键跳转到该歌单里的当前曲目位置",
    keywords: "locate playlist songbook 定位 曲目册 歌单 当前",
    defaultApp: "Alt+G",
    backendDirect: false,
  },
  {
    id: "clear_queue",
    category: "queue_requests",
    label: "清空观众待播队列",
    desc: "清空当前所有观众待播曲目（高危操作默认留空，按需自定）",
    keywords: "clear queue 清空 队列 待播",
    defaultApp: "",
    backendDirect: true,
    danger: true,
  },

  // ── 6. Navigation, Panels & Hotkey Lock (13) ────────────────────────────
  {
    id: "toggle_hotkey_lock",
    category: "navigation",
    label: "快捷键锁（打游戏防误触）",
    desc: "一键向系统注销全部普通全局热键（绝不吞游戏键）；避让中按下可临时放行当前窗口",
    keywords: "lock game hotkey 快捷键锁 游戏 锁定 防误触 解锁",
    defaultApp: "Alt+Shift+L",
    liveGlobalPack: "Ctrl+Alt+F10",
    backendDirect: true,
    allowInInput: true,
    lockExempt: true,
  },
  {
    id: "open_command_palette",
    category: "navigation",
    label: "打开全局命令面板",
    desc: "随时键盘搜索并执行任意歌匣指令与设置",
    keywords: "command palette 命令 面板 搜索 指挥",
    defaultApp: "Ctrl+K",
    backendDirect: false,
    allowInInput: true,
    lockExempt: true,
  },
  {
    id: "toggle_rack_drawer",
    category: "navigation",
    label: "打开 / 收起「导播机柜」",
    desc: "右侧弹幕模拟、已唱磁带卷与声卡硬件跳线盘",
    keywords: "rack drawer danmaku 导播 机柜 弹幕 抽屉",
    defaultApp: "Ctrl+D",
    backendDirect: false,
    allowInInput: true,
  },
  {
    id: "focus_search",
    category: "navigation",
    label: "跳到点播页并聚焦搜歌框",
    desc: "无论当前在哪个页面，按下即可直接打字搜歌点播",
    keywords: "search find 搜歌 点播 聚焦 查找",
    defaultApp: "Ctrl+F",
    backendDirect: false,
    allowInInput: true,
  },
  {
    id: "toggle_main_window",
    category: "navigation",
    label: "显示 / 隐藏歌匣主窗口（老板键）",
    desc: "最小化到托盘或后台打游戏时，一键把歌匣呼到前台或收进托盘",
    keywords: "window show hide boss 窗口 显示 隐藏 托盘 呼出 老板键",
    defaultApp: "",
    liveGlobalPack: "Ctrl+Alt+H",
    backendDirect: true,
    globalFocused: true,
  },
  {
    id: "open_mobile_remote",
    category: "navigation",
    label: "打开手机无线遥控配对",
    desc: "快速呼出手机/平板扫码遥控与横屏提词器配对弹窗",
    keywords: "mobile remote qr 手机 遥控 扫码 无线",
    defaultApp: "Alt+M",
    backendDirect: false,
  },
  {
    id: "open_shortcuts_help",
    category: "navigation",
    label: "打开快捷键速查表",
    desc: "随时查看全部生效键位，并可一键跳转至自定义设置",
    keywords: "shortcuts help cheatsheet 快捷键 速查 帮助 改键",
    defaultApp: "Ctrl+/",
    backendDirect: false,
    allowInInput: true,
    lockExempt: true,
  },
  {
    id: "nav_stage",
    category: "navigation",
    label: "前往「01 台前」主舞台",
    desc: "切换至声场主舞台与待播队列",
    keywords: "stage 01 台前 主页 舞台",
    defaultApp: "Ctrl+1",
    backendDirect: false,
    allowInInput: true,
  },
  {
    id: "nav_search",
    category: "navigation",
    label: "前往「02 点播」九源检索",
    desc: "切换至九音源搜歌与 B 站视频直达",
    keywords: "search 02 点播 搜歌",
    defaultApp: "Ctrl+2",
    backendDirect: false,
    allowInInput: true,
  },
  {
    id: "nav_playlists",
    category: "navigation",
    label: "前往「03 曲目册」多歌单库",
    desc: "切换至空闲歌单与平台同步曲库",
    keywords: "playlists 03 曲目册 歌单",
    defaultApp: "Ctrl+3",
    backendDirect: false,
    allowInInput: true,
  },
  {
    id: "nav_overlay",
    category: "navigation",
    label: "前往「04 放映室」舞台与输出",
    desc: "切换至特效 PV、全包舞台排版与 Spout2/OBS 输出",
    keywords: "overlay 04 放映室 obs spout 特效",
    defaultApp: "Ctrl+4",
    backendDirect: false,
    allowInInput: true,
  },
  {
    id: "nav_room",
    category: "navigation",
    label: "前往「05 连接」直播间与账号",
    desc: "切换至多房弹幕直连与平台扫码登录",
    keywords: "room 05 连接 直播间 账号",
    defaultApp: "Ctrl+5",
    backendDirect: false,
    allowInInput: true,
  },
  {
    id: "nav_rules",
    category: "navigation",
    label: "前往「06 规则」引擎与快捷键",
    desc: "切换至点歌规则、声卡响度、外源采集与快捷键自定义",
    keywords: "rules settings 06 规则 设置 引擎 快捷键",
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

/** Validate whether a canonical shortcut combo is safe for Windows OS-wide `RegisterHotKey`. */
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
