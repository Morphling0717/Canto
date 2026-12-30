import type { DarkroomChannel } from "../components/darkroom/darkroomPresets";
import type { StageOutputTab } from "../components/darkroom/StageOutputModal";

export const TUTORIAL_STORAGE_SEEN_KEY = "canto.tutorial.v1.seen";
export const TUTORIAL_STORAGE_DONE_KEY = "canto.tutorial.v1.completed";

export const TUTORIAL_MEDIA_ENDPOINTS = {
  dev: "/__tutorial_media",
  hk: "https://firefly.uliuli.cn/updates/tutorial",
  jsdelivr: "https://cdn.jsdelivr.net/gh/Morphling0717/Canto@main/docs/tutorial/media",
  githubRaw: "https://raw.githubusercontent.com/Morphling0717/Canto/main/docs/tutorial/media",
} as const;

export type TutorialAudience = "vtuber" | "singer" | "obs";
export type TutorialGroupId = "quickstart" | "daily" | "stage_pro";

export type TutorialDeepLinkAction =
  | { kind: "room" }
  | { kind: "search" }
  | { kind: "playlists" }
  | { kind: "overlay"; channel?: DarkroomChannel; outputModal?: StageOutputTab }
  | { kind: "stage_rack" }
  | { kind: "stage_teleprompter" }
  | { kind: "mobile_remote" }
  | { kind: "rules_requests" }
  | { kind: "rules_shortcuts" };

export interface TutorialStepItem {
  title: string;
  detail: string;
  shortcut?: string;
}

export interface TutorialChapter {
  id: string;
  num: string;
  group: TutorialGroupId;
  title: string;
  shortTitle: string;
  summary: string;
  audiences: TutorialAudience[];
  mediaFile: string;
  extraDiagramFile?: string;
  extraDiagramLabel?: string;
  steps: TutorialStepItem[];
  tips: string[];
  deepLink: {
    label: string;
    action: TutorialDeepLinkAction;
  };
  secondaryLink?: {
    label: string;
    action: TutorialDeepLinkAction;
  };
}

export const TUTORIAL_GROUPS: Array<{ id: TutorialGroupId; label: string; desc: string }> = [
  { id: "quickstart", label: "快速开始", desc: "连接直播间与配置 OBS / Spout2 画面" },
  { id: "daily", label: "点歌与播放", desc: "弹幕点歌、歌单管理、升降调与视频播放" },
  { id: "stage_pro", label: "画面与控制", desc: "画面主题、歌词特效、手机遥控与快捷键" },
];

export const TUTORIAL_CHAPTERS: TutorialChapter[] = [
  {
    id: "01-connect-room",
    num: "01",
    group: "quickstart",
    title: "连接直播间与按需登录音乐平台",
    shortTitle: "连接直播间与账号",
    summary: "填入房间号即可接收弹幕点歌，不登录也可直接播放本地音乐。",
    audiences: ["obs", "vtuber", "singer"],
    mediaFile: "01-connect-room.webp",
    steps: [
      {
        title: "打开左侧导航「直播间」",
        detail: "上方用于连接直播间弹幕，下方用于登录各音乐平台账号。",
      },
      {
        title: "输入 B 站或抖音房间号并连接",
        detail: "B 站可直接填房间号或粘贴直播间网址；抖音切换到抖音标签页填入房间号或直播间链接即可连接。B 站与抖音支持同时连接，弹幕与点歌会自动合并到同一列表。",
      },
      {
        title: "按需扫码登录音乐平台（非必填）",
        detail: "如需高音质音源、1080P B 站视频或显示完整 B 站观众昵称，可在下方扫码登录对应平台；平时只播放本地音乐无需登录。",
      },
    ],
    tips: [
      "未登录 B 站账号时，B 站会对观众昵称做打码处理（如「某***」），扫码登录 B 站即可显示完整昵称与粉丝牌。",
      "支持同时连接多个直播间，多个房间的弹幕点歌会自动汇总到同一个待播队列。",
    ],
    deepLink: { label: "前往「直播间」连接房间", action: { kind: "room" } },
  },
  {
    id: "02-obs-connect",
    num: "02",
    group: "quickstart",
    title: "将透明画面接入 OBS / B 站直播姬",
    shortTitle: "接入 OBS / 直播姬",
    summary: "支持在 OBS 中一键自动创建所有透明浏览器源，也可复制链接粘贴到直播姬与直播伴侣。",
    audiences: ["obs", "singer"],
    mediaFile: "02-obs-connect.webp",
    extraDiagramFile: "ext-obs-websocket.webp",
    extraDiagramLabel: "OBS 设置演示",
    steps: [
      {
        title: "在 OBS 中开启 WebSocket 服务（仅首次）",
        detail: "打开 OBS Studio 顶部菜单「工具 → WebSocket 服务器设置」，勾选「开启 WebSocket 服务器」，端口保持默认 4455。",
      },
      {
        title: "在「画面」页点击右上角「接入 OBS」",
        detail: "有密码则填写密码、无密码留空，点击连接 OBS 后选择要添加画面的目标场景。",
      },
      {
        title: "勾选需要的组件，点击「一键加入 OBS」",
        detail: "点歌板、歌词、歌词特效、频谱和视频源会自动添加到 OBS，背景自带透明，无需抠图。",
      },
      {
        title: "使用 B 站直播姬 / 抖音直播伴侣时直接复制链接",
        detail: "在弹窗右侧点击「复制链接」，到直播软件中添加「浏览器 / 网页源」粘贴地址，并按提示填好宽高即可。",
      },
    ],
    tips: [
      "所有画面地址均通过本机传输，不消耗上传带宽。",
      "如需在 OBS 混音器中单独调节 B 站视频音量，可在 OBS 浏览器源属性中勾选「通过 OBS 控制音频」。",
    ],
    deepLink: {
      label: "打开 OBS 输出设置",
      action: { kind: "overlay", channel: "board", outputModal: "obs" },
    },
  },
  {
    id: "03-spout2-vtuber",
    num: "03",
    group: "quickstart",
    title: "虚拟主播 Spout2 输出与前后景分层",
    shortTitle: "Spout2 前后景分层",
    summary: "无需窗口采集或绿幕，通过前景与背景两路透明源即可把虚拟形象夹在背景特效与歌词之间。",
    audiences: ["vtuber"],
    mediaFile: "03-spout2-vtuber.webp",
    extraDiagramFile: "ext-shoost-layers.webp",
    extraDiagramLabel: "Shoost 图层演示",
    steps: [
      {
        title: "在「画面」页点击右上角「Spout2 输出」",
        detail: "打开 Spout2 输出设置，选择虚拟主播双层模式，开启前景与背景两路透明画面输出。",
      },
      {
        title: "在 Shoost 中开启 Spout 捕获并按三层叠放",
        detail: "在 Shoost 右上角「设置 → Spout设置」中勾选「Spout捕获」；回到图层列表，顶层（图层 3）选 Canto - Stage（前景），中间层（图层 2）放 VTube Studio / Live2D 模型，底层（图层 1）选 Canto - Stage BG（背景）。",
      },
      {
        title: "在「组合画面」中拖拽布局并选择前后层",
        detail: "点歌板、歌词、频谱、歌词特效等组件均可自由调整位置与大小，并单独指定放在前景或背景。",
      },
      {
        title: "随时一键切换歌词前后层",
        detail: "平时放歌可让歌词放在模型后方不遮挡画面；唱歌时按 Alt+P 或点击底栏歌词层级按钮，即可将歌词切换到模型前方。",
        shortcut: "Alt+P",
      },
    ],
    tips: [
      "双显卡笔记本若在 Shoost 中看到源名称但画面黑屏，通常是两个软件运行在不同显卡上：在 Windows 图形设置中将两个软件都设为高性能独立显卡并重启即可。",
      "双层合并输出相比开启多路独立源更节省显存。",
    ],
    deepLink: {
      label: "打开「Spout2 输出」设置",
      action: { kind: "overlay", channel: "composite", outputModal: "spout" },
    },
    secondaryLink: {
      label: "前往「组合画面」调整布局",
      action: { kind: "overlay", channel: "composite" },
    },
  },
  {
    id: "04-request-and-queue",
    num: "04",
    group: "daily",
    title: "观众弹幕点歌、优先级与开播前测试",
    shortTitle: "弹幕点歌与队列管理",
    summary: "观众发送「点歌 歌名」自动排队，舰长与 SC 按优先级插队；开播前可在侧边栏发送测试弹幕。",
    audiences: ["obs", "vtuber", "singer"],
    mediaFile: "04-request-and-queue.webp",
    steps: [
      {
        title: "手动点歌：前往「搜歌」页搜索曲库",
        detail: "输入歌名、歌手或直接粘贴 B 站 BV 号，点击即可立即播放或加入待播队列。",
      },
      {
        title: "开播前测试：打开右侧「侧边栏」",
        detail: "切换到「测试」标签页，点击预设按钮即可模拟普通观众、粉丝牌、舰长或 SC 点歌，提前检查插队顺序与画面效果。",
        shortcut: "Ctrl+D",
      },
      {
        title: "管理队列与设置点歌门槛",
        detail: "在「播放」页右侧队列可随时拖动排序、置顶或切歌；在「设置」页可配置每人限点数量、冷却秒数、仅粉丝牌/舰长点歌与屏蔽名单。",
      },
    ],
    tips: [
      "点歌优先级（SC 金额、总督/提督/舰长、房管、粉丝牌、普通观众）均可在「设置」页按习惯开启或关闭。",
      "如不希望观众点歌后立即自动播放，可在「设置」页将自动播放模式改为手动播放。",
    ],
    deepLink: { label: "打开右侧「侧边栏」测试", action: { kind: "stage_rack" } },
    secondaryLink: { label: "前往「设置」调整点歌规则", action: { kind: "rules_requests" } },
  },
  {
    id: "05-playlists-and-locate",
    num: "05",
    group: "daily",
    title: "空闲歌单管理与一键定位当前歌曲",
    shortTitle: "空闲歌单与定位歌曲",
    summary: "无人点歌时自动循环播放你的空闲歌单；按 Alt+G 可随时在歌单中定位当前歌曲。",
    audiences: ["obs", "vtuber", "singer"],
    mediaFile: "05-playlists-and-locate.webp",
    steps: [
      {
        title: "在「歌单」页新建歌单或导入外链",
        detail: "点击「新建歌单」或「导入」，可直接粘贴网易云、QQ 音乐、酷狗、B 站收藏夹链接，或将本地音乐文件夹拖入窗口。",
      },
      {
        title: "拖拽调整歌单顺序与同步外链歌单",
        detail: "上方歌单标签可直接按住拖拽排序；对链接导入的歌单点击「刷新同步」时，会自动保留你手动添加或调整的歌曲，新建歌单时也支持从其他歌单复制曲目。",
      },
      {
        title: "卡片视图整理曲目",
        detail: "长按拖拽歌曲卡片即可调整播放顺序；支持创建多套歌单（如日常暖场、歌回曲库、纯音乐）并随时切换。",
      },
      {
        title: "一键定位正在播放的空闲歌单曲目",
        detail: "播放空闲歌单时想删除或调整当前这首歌？在任意页面按 Alt+G，即可直接跳转到对应歌单并高亮该歌曲。",
        shortcut: "Alt+G",
      },
    ],
    tips: [
      "登录网易云账号后，可在「歌单」页顶部一键同步「网易云每日推荐」。",
      "底栏循环按钮支持在「顺序播放 → 随机播放 → 单曲循环」之间切换。",
    ],
    deepLink: { label: "前往「歌单」页面", action: { kind: "playlists" } },
  },
  {
    id: "06-singer-pitch-lyrics",
    num: "06",
    group: "daily",
    title: "实时升降调、手动换词与桌面歌词",
    shortTitle: "升降调、换词与桌面歌词",
    summary: "支持 ±6 Key 实时升降调、跨平台搜索更换逐字歌词，以及带鼠标穿透的桌面歌词窗口。",
    audiences: ["singer", "vtuber"],
    mediaFile: "06-singer-pitch-lyrics.webp",
    steps: [
      {
        title: "底栏直接实时升降调（不改变速度）",
        detail: "点击底栏「- / 原调 / +」立即升降半音（快捷键 Alt+[ 与 Alt+]），悬停可开启人声共振峰保护。",
        shortcut: "Alt+[ / Alt+]",
      },
      {
        title: "歌词不准或缺少逐字时点击「换词」",
        detail: "点击底栏「换词」可跨 QQ / 网易云 / 酷狗等平台挑选逐字歌词并锁定本首，也可微调歌词时间提前或延后。",
        shortcut: "Alt+Y",
      },
      {
        title: "打开置顶桌面歌词与鼠标穿透",
        detail: "点击底栏「词」打开桌面歌词悬浮窗（Alt+T）；再点锁图标开启鼠标穿透（Alt+Shift+T），防止直播或游戏时误点拖动。",
        shortcut: "Alt+T",
      },
    ],
    tips: [
      "升降调仅对当前曲目生效，切换下一首或停止播放后会自动恢复原调。",
      "若使用全民 K 歌、网易云或 QQ 音乐客户端放歌，可在「设置」页开启外部播放器同步，自动同步播放进度与歌词。",
    ],
    deepLink: { label: "打开桌面歌词试试", action: { kind: "stage_teleprompter" } },
  },
  {
    id: "07-bilibili-video",
    num: "07",
    group: "daily",
    title: "播放 B 站视频、独立音量与浏览器续播",
    shortTitle: "B 站视频与独立音量",
    summary: "视频音量与音乐音量分开调节，互不干扰，支持一键跳浏览器从当前进度继续观看。",
    audiences: ["obs", "vtuber"],
    mediaFile: "07-bilibili-video.webp",
    steps: [
      {
        title: "观众发送「点视频 BV号」播放视频画面",
        detail: "「播放」页会显示 16:9 视频预览，遇到不合适的内容可点击「仅播音频」或直接切歌。",
      },
      {
        title: "音乐音量与视频音量完全独立",
        detail: "将鼠标移到底栏音量图标上，即可分别调节「音乐音量」与「视频音量」两条独立滑块。",
      },
      {
        title: "拖动进度条跳转与倍速、画质切换",
        detail: "底栏进度条支持直接拖拽或点击跳转，视频预览下方可切换 0.5x~2x 倍速与 360P~1080P 画质。",
      },
      {
        title: "一键「浏览器续播」，避免双重声音",
        detail: "点击「浏览器续播」（快捷键 Alt+V），会自动从当前已播秒数在浏览器中打开 B 站并暂停内置播放。",
        shortcut: "Alt+V",
      },
    ],
    tips: [
      "使用 Alt+↑ / Alt+↓ 调节音量时，会自动根据当前播放内容调节对应的音乐或视频音量。",
      "若只希望播放 BV 视频中的音频而不显示画面，可在「设置」页关闭全局视频画面。",
    ],
    deepLink: { label: "前往「设置」调整视频与音频", action: { kind: "rules_requests" } },
  },
  {
    id: "08-stage-skins-effects",
    num: "08",
    group: "stage_pro",
    title: "画面主题套装、弹幕样式与歌词特效",
    shortTitle: "画面主题与歌词特效",
    summary: "内置多套主题与自定义主题包，可一键统一应用到点歌板、歌词与弹幕，并提供多种歌词特效。",
    audiences: ["obs", "vtuber", "singer"],
    mediaFile: "08-stage-skins-effects.webp",
    steps: [
      {
        title: "在「画面」页搭配点歌板、歌词与弹幕排版",
        detail: "点歌板、歌词与弹幕组件均提供多种排版样式，可与内置主题及导入的第三方主题包自由搭配，支持一键统一应用。",
      },
      {
        title: "独立调节字号、文字与底板透明度",
        detail: "文字透明度与底板透明度分开控制，弹幕组件支持按粉丝牌、大航海等级与抖音会员分级展示及礼物提示。",
      },
      {
        title: "切换到「歌词特效」挑选动态样式",
        detail: "提供 Canvas 2D、PixiJS、3D 与轻量 DOM 等多种歌词特效，可根据音乐鼓点实时律动。",
      },
      {
        title: "使用多种预览底色检查可读性",
        detail: "预览窗右上角可切换透明棋盘、深色或浅色预览底色，提前确认文字在不同直播背景下的清晰度。",
      },
    ],
    tips: [
      "边运行大型 3D 游戏边直播时，歌词特效建议优先选择轻量 DOM 或 Canvas 2D 样式以节省显卡开销。",
      "所有排版与配色修改保存后会自动同步到 OBS 与 Spout2 输出画面，无需重启。",
    ],
    deepLink: {
      label: "前往「画面」调整歌词样式",
      action: { kind: "overlay", channel: "lyrics" },
    },
    secondaryLink: {
      label: "查看歌词特效样式",
      action: { kind: "overlay", channel: "effect" },
    },
  },
  {
    id: "09-mobile-remote",
    num: "09",
    group: "stage_pro",
    title: "手机 / 平板扫码遥控与横屏歌词",
    shortTitle: "手机遥控与横屏歌词",
    summary: "无需安装 App，同一 Wi-Fi 下扫码即连，支持手机远程切歌、升降调与横屏大字看词。",
    audiences: ["singer", "vtuber", "obs"],
    mediaFile: "09-mobile-remote.webp",
    steps: [
      {
        title: "点击窗口右上角「遥控」打开二维码",
        detail: "软件会自动优先识别本机物理 Wi-Fi 或有线局域网 IP，避开常见虚拟代理网卡。",
      },
      {
        title: "手机连接同一路由器 Wi-Fi 后直接扫码",
        detail: "浏览器打开后即可远程点歌、切歌、升降调、切换画面样式与管理队列。",
      },
      {
        title: "将手机或平板横屏旋转切换全屏歌词",
        detail: "点击手机端歌词栏或横屏旋转设备，即可切换为全屏大字歌词模式。",
      },
      {
        title: "设备授权管理",
        detail: "扫码配对一次后本机会记住登录状态，下次开播无需重扫；弹窗右侧可随时查看在线设备或移除授权。",
      },
    ],
    tips: [
      "iPhone 扫码打开后点击 Safari 底部「分享 → 添加到主屏幕」，即可像独立应用一样全屏使用。",
      "若扫码后一直无法打开页面，可点击弹窗左下角「放行 Windows 防火墙」，并确认手机与电脑连接在同一个路由器下。",
    ],
    deepLink: { label: "打开手机遥控二维码", action: { kind: "mobile_remote" } },
  },
  {
    id: "10-shortcuts-game-lock",
    num: "10",
    group: "stage_pro",
    title: "自定义快捷键、全局快捷键与游戏防误触",
    shortTitle: "快捷键与游戏防误触",
    summary: "所有操作均可自定义按键；支持后台全局快捷键，打游戏时可一键锁定或自动暂停，不抢游戏按键。",
    audiences: ["obs", "vtuber", "singer"],
    mediaFile: "10-shortcuts-game-lock.webp",
    steps: [
      {
        title: "按 Ctrl + / 查看快捷键列表",
        detail: "随时按 Ctrl+/ 查看当前所有生效按键，并可直接跳转到快捷键设置。",
        shortcut: "Ctrl+/",
      },
      {
        title: "点击按键直接录入新组合键",
        detail: "在「设置 → 快捷键」中点击任意按键即可录入新键位，遇到冲突会提示一键替换。",
      },
      {
        title: "按需开启常用全局快捷键",
        detail: "默认不注册任何全局快捷键以避免占用其他软件键位；需要后台切歌或升降调时，点击「启用常用全局快捷键」即可开启。",
      },
      {
        title: "打游戏防误触保护",
        detail: "支持进入全屏游戏时自动暂停全局快捷键、点击「锁定快捷键」手动锁定，或将窗口化游戏进程加入自动暂停名单。",
        shortcut: "Ctrl+Alt+F10",
      },
    ],
    tips: [
      "锁定或游戏自动暂停期间，全局快捷键会向系统释放，不会拦截游戏按键。",
      "OBS、VTube Studio、Shoost 默认在全屏白名单内，全屏投影时全局快捷键依然可用。",
    ],
    deepLink: {
      label: "前往「快捷键」设置",
      action: { kind: "rules_shortcuts" },
    },
  },
];
