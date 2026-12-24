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
  { id: "quickstart", label: "新手 3 分钟开播", desc: "连房间、接 OBS 或 Shoost，立刻开唱" },
  { id: "daily", label: "日常点歌与唱见", desc: "弹幕点歌、歌单、升降调与 B 站视频" },
  { id: "stage_pro", label: "舞台美化与进阶", desc: "逐字歌词、18 套文字 PV、手机遥控与游戏锁" },
];

export const TUTORIAL_CHAPTERS: TutorialChapter[] = [
  {
    id: "01-connect-room",
    num: "01",
    group: "quickstart",
    title: "连上直播间 & 按需登录曲库",
    shortTitle: "连直播间与曲库",
    summary: "填个房间号点一下就能收弹幕点歌，不登录也能先播本地歌试手。",
    audiences: ["obs", "vtuber", "singer"],
    mediaFile: "01-connect-room.webp",
    steps: [
      {
        title: "点左侧导航「05 连接」",
        detail: "进入直播间接收与音源登录中心，上方管直播间、下方管各音乐平台账号。",
      },
      {
        title: "填入 B 站或抖音房间号并点接入（支持双平台同播）",
        detail: "B 站直接填房间号（或粘 live.bilibili.com/... 网址）；抖音切到「抖音直播（内置静音）」填房间号或直播间链接即可静音采集，B 站与抖音可同时挂接，所有弹幕与点歌统一汇入点歌台与弹幕姬。",
      },
      {
        title: "按需扫码登录曲库（不是强制）",
        detail: "想要无损音质、1080P B 站视频或实名防脱敏弹幕，在下方点对应平台扫码登录即可；平时只放本地音乐完全可以不登录。",
      },
    ],
    tips: [
      "没登 B 站账号时，B 站会给观众昵称打码（如「某***」），登一下 B 站扫码就能恢复完整昵称与粉丝牌。",
      "支持同时挂多个直播间，联动歌回时多个房间的弹幕会自动汇进同一个点歌队列。",
    ],
    deepLink: { label: "带我去「05 连接」连房间", action: { kind: "room" } },
  },
  {
    id: "02-obs-connect",
    num: "02",
    group: "quickstart",
    title: "把透明画面接到 OBS / B 站直播姬",
    shortTitle: "接到 OBS / 直播姬",
    summary: "OBS 打一个勾即可一键自动建好所有透明源，直播姬也能一键复制链接粘贴。",
    audiences: ["obs", "singer"],
    mediaFile: "02-obs-connect.webp",
    extraDiagramFile: "ext-obs-websocket.webp",
    extraDiagramLabel: "OBS 实机设置动图",
    steps: [
      {
        title: "先在 OBS 里打开 WebSocket 开关（只需做一次）",
        detail: "打开 OBS Studio 顶部菜单「工具 → WebSocket 服务器设置」，勾选「开启 WebSocket 服务器」，端口默认 4455 不用改（可切到上方「OBS 实机设置动图」看完整操作）。",
      },
      {
        title: "进歌匣「04 放映室」点右上角「接到 OBS」",
        detail: "有密码就填密码、没密码留空，点检测连上 OBS，再选你想注入的场景。",
      },
      {
        title: "勾好想要的部件，点「一键加入 OBS」",
        detail: "点歌板、逐字歌词、特效 PV、频谱和视频源会自动建进 OBS，背景天然全透明、不用抠图。",
      },
      {
        title: "用 B 站直播姬 / 抖音直播伴侣？直接复制链接",
        detail: "在弹窗右侧点「复制链接」，回到直播姬添加「浏览器 / 网页源」粘贴进去，按卡片上写的宽高填好就行。",
      },
    ],
    tips: [
      "所有画面地址都走你本机回环，不耗上传带宽，只要开着歌匣画面就一直实时刷新。",
      "如果放 B 站视频想在 OBS 混音器里单独调音量，在 OBS 浏览器源属性里勾选「通过 OBS 控制音频」。",
    ],
    deepLink: {
      label: "带我打开「OBS 接线台」",
      action: { kind: "overlay", channel: "board", outputModal: "obs" },
    },
  },
  {
    id: "03-spout2-vtuber",
    num: "03",
    group: "quickstart",
    title: "虚拟主播 Spout2 直连 & 皮套双层夹心",
    shortTitle: "VTuber 皮套夹心",
    summary: "免录屏、免绿幕，只用 2 个透明源就把皮套稳稳夹在背景光与歌词之间。",
    audiences: ["vtuber"],
    mediaFile: "03-spout2-vtuber.webp",
    extraDiagramFile: "ext-shoost-layers.webp",
    extraDiagramLabel: "Shoost 实机夹心动图",
    steps: [
      {
        title: "在「04 放映室」点右上角「画面直连」",
        detail: "打开 Spout2 输出台，直接点选「VTuber 两源夹心」玩法，自动为你开启总开关并切出前景与背景两路透明画面。",
      },
      {
        title: "在 Shoost 里勾选 Spout 捕获并按 3 层叠放（看上方实机动图）",
        detail: "先点 Shoost 右上「设置 → Spout设置」勾选「Spout捕获」（只需开一次）；回到「图层」，最上层（图层 3）选 Canto - Stage（皮套前），中间层（图层 2）放你的 VTube Studio / Live2D 皮套，最底层（图层 1）选 Canto - Stage BG（皮套后）。",
      },
      {
        title: "去「06 全包舞台」拖拽布局 & 选组件前后层",
        detail: "每个组件（点歌板、歌词、频谱、特效大字、舞台光）都可以自由拖拽大小位置，并单独决定放「皮套前」还是「皮套后」。",
      },
      {
        title: "唱歌在前、放歌在后：随时一键瞬切",
        detail: "平时放歌让歌词退到皮套后面不挡脸；开唱时按 Alt+P 或点底栏「词·前 / 词·后」，歌词立刻瞬移到皮套前面。",
        shortcut: "Alt+P",
      },
    ],
    tips: [
      "双显卡笔记本如果 Shoost 里看到源名却黑屏，99% 是歌匣和 Shoost 跑在了不同显卡上：在「画面直连 → 疑难排查」点一键打开 Windows 显卡设置，把两个软件都设为高性能独显后重启即可。",
      "相比传统 7 路全开，「VTuber 两源夹心」显存占用减半，边开皮套边打游戏更丝滑。",
    ],
    deepLink: {
      label: "打开「画面直连（Spout2）」",
      action: { kind: "overlay", channel: "composite", outputModal: "spout" },
    },
    secondaryLink: {
      label: "去「06 全包舞台」调布局",
      action: { kind: "overlay", channel: "composite" },
    },
  },
  {
    id: "04-request-and-queue",
    num: "04",
    group: "daily",
    title: "观众弹幕点歌、SC 插队与开播前演练",
    shortTitle: "弹幕点歌与 SC 插队",
    summary: "观众发「点歌 歌名」自动排队，舰长和 SC 自动插队；开播前可先用导播舱演练。",
    audiences: ["obs", "vtuber", "singer"],
    mediaFile: "04-request-and-queue.webp",
    steps: [
      {
        title: "自己点歌：去「02 点播」聚合搜 9 大曲库",
        detail: "输歌名、歌手或直接粘 B 站 BV 号，点一下立即播放或加入待播队列。",
      },
      {
        title: "开播前演练：点右下角「导播舱」",
        detail: "切到「02 注入」，点按键矩阵就能模拟普通观众、粉丝牌、舰长甚至 SC ¥50 醒目留言，提前检查插队顺序与透明画面效果。",
        shortcut: "Ctrl+D",
      },
      {
        title: "管队列与设门槛：不让黑粉刷歌",
        detail: "在台前右侧队列可随时拖动换序、置顶或切歌；去「06 规则」可以设置每人限点几首、冷却秒数、仅限粉丝牌/舰长点歌与黑名单。",
      },
    ],
    tips: [
      "支持 8 级精细优先级（SC 按金额排序、总督/提督/舰长、房管、粉丝牌、普通观众），全部可在「06 规则」里按习惯开关。",
      "如果不希望观众点完立刻自动开播（例如唱见要先清嗓子），可在规则里把自动接播改为「纯手动开播」。",
    ],
    deepLink: { label: "打开右侧「导播舱」试演练", action: { kind: "stage_rack" } },
    secondaryLink: { label: "去「06 规则」设点歌门槛", action: { kind: "rules_requests" } },
  },
  {
    id: "05-playlists-and-locate",
    num: "05",
    group: "daily",
    title: "整理闲时暖场歌单 & 一键定位当前曲目",
    shortTitle: "闲时歌单与一键定位",
    summary: "没人点歌时自动循环你的专属歌单；听到想删改的歌按 Alt+G 一秒找到它。",
    audiences: ["obs", "vtuber", "singer"],
    mediaFile: "05-playlists-and-locate.webp",
    steps: [
      {
        title: "进「03 曲目册」新建或导入歌单",
        detail: "点「新建 / 灌录盒匣」，直接粘贴网易云、QQ 音乐、酷狗、B 站收藏夹链接，或者把电脑本地音乐文件夹拖进来。",
      },
      {
        title: "拖拽排盒匣顺序 & 链接歌单无损安全同步",
        detail: "上方所有盒匣可直接按住拖拽自由排序；对链接灌入的外链歌单点「刷新同步」时，歌匣会自动保留你手动新增与调整的歌曲，也支持在新建空册时一键把其他盒匣的歌曲灌进来。",
      },
      {
        title: "丝滑「侧脊」视图整理歌单",
        detail: "鼠标滑过每首歌像抽黑胶唱片一样展开封面，长按拖拽就能流畅调顺序；支持建多套歌单（夜播暖场、燃曲歌回、纯音乐等）随时切换。",
      },
      {
        title: "随时一键定位正在放的闲时歌",
        detail: "闲时放歌突然发现某首歌音质不好或不想留？在任意页面按 Alt+G（或点顶栏定位胶囊），一秒跳进对应歌单并高亮框出这首歌。",
        shortcut: "Alt+G",
      },
    ],
    tips: [
      "登录网易云后，曲目册顶部还能一键同步「网易云每日推荐」，每天开播都有新鲜暖场歌。",
      "底栏循环按钮支持「顺序播放 → 随机漫游 → 单曲循环」一键切换。",
    ],
    deepLink: { label: "带我去「03 曲目册」", action: { kind: "playlists" } },
  },
  {
    id: "06-singer-pitch-lyrics",
    num: "06",
    group: "daily",
    title: "唱见神器：实时升降调、换词与提词器",
    shortTitle: "升降调、换词与提词",
    summary: "不用另找伴奏实时升降 ±6 Key，一键跨平台换逐字词，还能呼出防误触桌面提词窗。",
    audiences: ["singer", "vtuber"],
    mediaFile: "06-singer-pitch-lyrics.webp",
    steps: [
      {
        title: "底栏直接实时升降调（不改速度）",
        detail: "点底栏「- / 原调 / +」立即升降半音（快捷键 Alt+[ 和 Alt+]），悬停可勾选「人声共振峰保护」防止声音变花栗鼠。",
        shortcut: "Alt+[ / Alt+]",
      },
      {
        title: "歌词少逐字或慢半拍？点「换词」",
        detail: "点底栏「换词」可以跨 QQ / 网易云 / 酷狗等平台挑最好的一版逐字词并锁定本首，也能用 ±0.5s 按钮临时把歌词往前或往后挪一点。",
        shortcut: "Alt+K",
      },
      {
        title: "呼出置顶桌面提词窗 + 鼠标穿透",
        detail: "点底栏「词」弹出透明悬浮提词窗（Alt+L）；再点旁边小锁开启鼠标穿透（Alt+Shift+L），怎么点别处都不会误拖歌词窗。",
        shortcut: "Alt+L",
      },
    ],
    tips: [
      "升降调只对「当前这一首」生效，切下一首或停止播放会自动回原调，绝不会害你下一首歌跑调！",
      "如果你习惯用全民 K 歌或网易云 / QQ 音乐客户端唱歌，歌匣会自动感应接管它们的进度和歌词，舞台透明歌词无缝同步。",
    ],
    deepLink: { label: "立刻打开桌面提词窗试试", action: { kind: "stage_teleprompter" } },
  },
  {
    id: "07-bilibili-video",
    num: "07",
    group: "daily",
    title: "放 B 站视频、独立音量与浏览器续播",
    shortTitle: "B 站视频与独立音量",
    summary: "看视频音量和放歌音量完全分开调、不再炸耳，还能一键跳浏览器从当前秒数续看。",
    audiences: ["obs", "vtuber"],
    mediaFile: "07-bilibili-video.webp",
    steps: [
      {
        title: "观众发「点视频 BV号」自动切出视频画面",
        detail: "台前会出现 16:9 后台审片窗，遇到不合适的内容点「仅播音频」或「紧急切掉」秒处理，防止直播间违规。",
      },
      {
        title: "放歌音量与视频音量完全独立",
        detail: "把鼠标移到底栏喇叭图标上，就能看到「音乐音量」与「视频音量」两条独立滑块；看小声视频拉满音量，切回放歌依然保持舒服的听歌音量。",
      },
      {
        title: "指哪拖哪的进度条 + 倍速画质切换",
        detail: "底栏进度条支持直接拖拽或点击跳转（松手不回弹），审片窗下方可一键切 0.5x~2x 倍速和 360P~1080P 画质。",
      },
      {
        title: "一键「浏览器续播」，自动防双重回音",
        detail: "想切回网页全屏细看或发评论？点「浏览器续播」（快捷键 Alt+V），会自动从当前已播秒数打开 B 站并暂停歌匣，绝不会两个地方同时出声。",
        shortcut: "Alt+V",
      },
    ],
    tips: [
      "用 Alt+↑ / Alt+↓ 调音量时，歌匣会智能判断当前在放歌还是看视频，自动调对应的那条通道。",
      "如果你只想听 BV 视频里的音乐不想出画面，在「06 规则」里关掉全局视频画面即可切回纯音频。",
    ],
    deepLink: { label: "去「06 规则」调视频与音频偏好", action: { kind: "rules_requests" } },
  },
  {
    id: "08-stage-skins-effects",
    num: "08",
    group: "stage_pro",
    title: "三源主题套装、弹幕姬与 18 套文字 PV",
    shortTitle: "主题套装、弹幕姬与 PV",
    summary: "10 套内置主题（含极简自定义）与第三方主题工坊包一键同步三源，自带 B 站官方礼物特效与 18 套文字 PV。",
    audiences: ["obs", "vtuber", "singer"],
    mediaFile: "08-stage-skins-effects.webp",
    steps: [
      {
        title: "进「04 放映室」自由混搭点歌板、逐字歌词与弹幕姬",
        detail: "点歌板 6 套排版、逐字歌词 10 套排版、弹幕姬 7 套空间排版，全部可与 10 套内置主题及「主题工坊」导入的第三方主题包自由混搭，并支持「一键套装」三源同步。",
      },
      {
        title: "独立调字号、双透明度与官方礼物 / 上舰特效",
        detail: "字体透明度与底板透明度完全分离（支持 0% 底透只留精致外框），弹幕姬按普通/粉丝团/舰长/提督/总督与抖音 V 会员分级展示，并默认直出高清礼物与大航海特效动画。",
      },
      {
        title: "切「05 特效 PV」体验 18 套文字 PV",
        detail: "涵盖 Canvas 2D、PixiJS、3D 空间与超轻量 DOM 四大档位，跟着音乐真实鼓点律动，还支持导入社区 Folium 模组。",
      },
      {
        title: "开播前用 4 种底布检查清晰度",
        detail: "监视器右上角可一键切「透明棋盘 / 暗场夜播 / 亮场游戏 / 剧场暖幕」，提前确认在浅色或暗色画面上字够不够清楚。",
      },
    ],
    tips: [
      "如果你边打大型 3A 游戏边直播，特效 PV 优先选「DOM 极速」或「Canvas 2D」分组，几乎不吃显卡。",
      "所有皮肤和配色改动都是所见即所得，调完即刻自动同步到 OBS 与 Spout2，无需重启。",
    ],
    deepLink: {
      label: "去「03 逐字歌词」换皮肤",
      action: { kind: "overlay", channel: "lyrics" },
    },
    secondaryLink: {
      label: "去「05 特效 PV」逛 18 套特效",
      action: { kind: "overlay", channel: "effect" },
    },
  },
  {
    id: "09-mobile-remote",
    num: "09",
    group: "stage_pro",
    title: "手机 / iPad 扫码无线遥控 & 横屏提词器",
    shortTitle: "手机遥控与无线提词",
    summary: "免装 App、同 Wi-Fi 扫码即连，手离开键盘也能切歌升降调，手机横屏就是提词器。",
    audiences: ["singer", "vtuber", "obs"],
    mediaFile: "09-mobile-remote.webp",
    steps: [
      {
        title: "点窗口右上角「遥控」弹出扫码窗",
        detail: "歌匣会自动识别并优先选择你的物理 Wi-Fi / 网线 IP，自动绕开 Clash、Tailscale、WSL 等虚拟代理网卡。",
      },
      {
        title: "手机连同一路由 Wi-Fi，相机直接扫码",
        detail: "免下载安装，浏览器打开立刻变身无线控制台：点歌、切歌、升降调、换皮肤、切皮套前后层全都能遥控。",
      },
      {
        title: "把手机或 iPad 横过来：秒变无线提词器",
        detail: "点手机端歌词条或横屏旋转设备，自动切换全屏大字提词模式，架在麦克风旁唱歌超顺手。",
      },
      {
        title: "安全配对与一键踢出",
        detail: "二维码每 5 分钟自动换新，配对一次后本机记住加密令牌（下次开播不用重扫）；右侧随时能查看在线设备或一键踢出。",
      },
    ],
    tips: [
      "苹果手机扫码后点 Safari 底部「分享 → 添加到主屏幕」，就能像原生 App 一样全屏无地址栏使用。",
      "如果扫码一直转圈连不上，点弹窗左下角「一键放行 Windows 防火墙」，并确认手机和电脑连的是同一个路由器。",
    ],
    deepLink: { label: "打开「手机无线遥控」扫码窗", action: { kind: "mobile_remote" } },
  },
  {
    id: "10-shortcuts-game-lock",
    num: "10",
    group: "stage_pro",
    title: "自定义快捷键、全局热键与打游戏防误触锁",
    shortTitle: "快捷键与游戏防误触锁",
    summary: "50 项操作全可改键；最小化也能后台控场；打游戏一键上锁或自动避让，绝不吞游戏键。",
    audiences: ["obs", "vtuber", "singer"],
    mediaFile: "10-shortcuts-game-lock.webp",
    steps: [
      {
        title: "按 Ctrl + / 随时翻看快捷键速查表",
        detail: "忘记键位随时按 Ctrl+/ 一屏查看全部生效按键，点左下角就能直接进入自定义面板。",
        shortcut: "Ctrl+/",
      },
      {
        title: "点击任意键帽直接录制改键",
        detail: "在「06 规则 → 05 快捷键与全局热键」里，50 项操作都能改：点键帽按新键即可录制，遇到撞键会自动提示一键替换。",
      },
      {
        title: "按需开启「14 项主播全局热键包」",
        detail: "为防止打扰，歌匣默认不占用任何系统键位；需要后台切歌/调音/升降调时，点一下「一键启用主播全局热键包」立即全绿生效。",
      },
      {
        title: "打游戏防误触：三层锁真正把按键还给游戏",
        detail: "① 进全屏游戏自动毫秒级向系统注销热键；② 点「锁定快捷键」手动一键上锁；③ 习惯窗口化打游戏？展开避让名单点「从运行窗口选」勾选游戏进程就行。",
        shortcut: "Ctrl+Alt+F10",
      },
    ],
    tips: [
      "全局热键使用 Windows 原生机制，不挂底层键盘钩子、不读游戏内存，绝不触发任何游戏反作弊误报。",
      "OBS、VTube Studio、Shoost 默认已在全屏免锁白名单里，切过去全屏投影时你的歌匣热键照样好用。",
    ],
    deepLink: {
      label: "带我去「快捷键与全局热键」配置",
      action: { kind: "rules_shortcuts" },
    },
  },
];
