import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  Crosshair,
  Disc3,
  ExternalLink,
  Eye,
  GalleryHorizontalEnd,
  Keyboard,
  Lock,
  Moon,
  Palette,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Rows3,
  Search,
  SkipForward,
  Smartphone,
  Sparkles,
  Square,
  Sun,
  Unlock,
  X,
} from "lucide-react";
import { fireflyApi, isTauriRuntime } from "../../api/bridge";
import { getActionShortcutLabel } from "../../utils/shortcuts";
import { consumeOriginMorph } from "../../motion/FlightPortal";
import { SPRING_SNAPPY } from "../../motion/springLinear";
import {
  resolveEffectiveMotionLevel,
  useUiMotionStore,
  type UiMotionLevel,
} from "../../motion/useUiMotionStore";
import { switchThemeWithRipple, useStageThemeStore } from "../../theme/stageTheme";
import type { NavTab } from "../../motion/StagePageTransition";
import {
  extractBilibiliVideoUrl,
  formatTime,
  locateNowPlayingInPlaylists,
  type DesktopLyricsStatus,
  type GlobalHotkeyStatusSnapshot,
  type StageSnapshot,
} from "../../types";

interface CommandItem {
  id: string;
  group: string;
  label: string;
  englishTag: string;
  subtitle?: string;
  shortcut?: string;
  keywords: string;
  icon: React.ReactNode;
  run: () => void | Promise<void>;
}

interface CommandPaletteProps {
  open: boolean;
  snapshot: StageSnapshot;
  desktopLyrics: DesktopLyricsStatus;
  coverPrimaryHex: string | null;
  onClose: () => void;
  onNavigate: (tab: NavTab) => void;
  onToggleStageView: () => void;
  onToggleDesktopLyrics: () => void;
  onToggleClickThrough: () => void;
  onToggleRackDrawer: () => void;
  onOpenMobileRemote?: () => void;
  onCheckUpdate: () => void;
  onLocateNowPlaying?: () => void;
  onOpenVideoInBrowser?: () => void;
  hotkeyStatus?: GlobalHotkeyStatusSnapshot | null;
  onToggleHotkeyLock?: () => void;
  onOpenShortcutsSettings?: () => void;
  onOpenShortcutsHelp?: () => void;
  onOpenTutorial?: () => void;
}

const BOKEH_MOTES = [
  { left: "14%", top: "24%", size: 4, dur: "8s", delay: "0s" },
  { left: "28%", top: "72%", size: 6, dur: "11s", delay: "1.5s" },
  { left: "46%", top: "18%", size: 3, dur: "7.5s", delay: "0.7s" },
  { left: "68%", top: "78%", size: 5, dur: "10s", delay: "2.1s" },
  { left: "82%", top: "30%", size: 4, dur: "9s", delay: "0.4s" },
  { left: "90%", top: "64%", size: 6, dur: "12s", delay: "1.2s" },
  { left: "22%", top: "48%", size: 3, dur: "8.5s", delay: "2.8s" },
  { left: "60%", top: "14%", size: 5, dur: "9.5s", delay: "1.9s" },
];

/**
 * M-06: Full-Bleed Bokeh Command Stage (Folia-grade atmospheric `Ctrl+K`):
 * - Dissolves the living soundstage behind rich deep painterly bokeh + floating dust motes
 * - Top floating quick-action capsules (`播/停`, `下一首`, `拼贴墙`, `演出票夹`, `开/关灯`)
 * - Sculpted frosted deck with ergonomic bottom-anchored command input + instant keyboard nav
 */
export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  snapshot,
  desktopLyrics,
  coverPrimaryHex,
  onClose,
  onNavigate,
  onToggleStageView,
  onToggleDesktopLyrics,
  onToggleClickThrough,
  onToggleRackDrawer,
  onOpenMobileRemote,
  onCheckUpdate,
  onLocateNowPlaying,
  onOpenVideoInBrowser,
  hotkeyStatus,
  onToggleHotkeyLock,
  onOpenShortcutsSettings,
  onOpenShortcutsHelp,
  onOpenTutorial,
}) => {
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const theme = useStageThemeStore((s) => s.theme);
  const accentMode = useStageThemeStore((s) => s.accentMode);
  const toggleAccentMode = useStageThemeStore((s) => s.toggleAccentMode);
  const stageView = useStageThemeStore((s) => s.stageView);
  const queueStyle = useStageThemeStore((s) => s.queueStyle);
  const toggleQueueStyle = useStageThemeStore((s) => s.toggleQueueStyle);
  const spotlightDim = useStageThemeStore((s) => s.spotlightDim);
  const setSpotlightDim = useStageThemeStore((s) => s.setSpotlightDim);
  const motionLevel = useUiMotionStore((s) => s.level);
  const setMotionLevel = useUiMotionStore((s) => s.setLevel);
  const effectiveMotion = useUiMotionStore(resolveEffectiveMotionLevel);
  const inTauri = isTauriRuntime();

  const isPlaying = snapshot.status === "playing";

  const commands = useMemo<CommandItem[]>(() => {
    const sc = (id: Parameters<typeof getActionShortcutLabel>[1]) =>
      getActionShortcutLabel(snapshot.config, id) || undefined;

    const items: CommandItem[] = [
      {
        id: "stage-toggle-view",
        group: "舞台形态与光影",
        label:
          stageView === "carousel"
            ? "切回「剧场主景」Cinema Stage"
            : "掀开 3D「声匣弧轨」Canto Carousel",
        englishTag: "3d carousel",
        subtitle: "3D 歌匣剧场主景 ↔ 立体黑胶唱片时间轴弧轨",
        shortcut: sc("toggle_stage_view"),
        keywords: "carousel arc 弧轨 唱片 3d 主景 stage",
        icon: <GalleryHorizontalEnd className="h-4 w-4 text-[var(--canto-accent)]" />,
        run: () => {
          onNavigate("stage");
          onToggleStageView();
        },
      },
      {
        id: "toggle-rack-drawer",
        group: "舞台形态与光影",
        label: "打开 / 收起右侧「导播机柜」",
        englishTag: "broadcast rack",
        subtitle: "齿孔电传弹幕、9 身份矩阵注入、已唱磁带卷与声卡跳线盘",
        shortcut: sc("toggle_rack_drawer"),
        keywords: "danmaku rack drawer 弹幕 模拟 导播 声卡 机柜",
        icon: <Radio className="h-4 w-4 text-[var(--canto-accent)]" />,
        run: onToggleRackDrawer,
      },
      {
        id: "toggle-queue-style",
        group: "舞台形态与光影",
        label:
          queueStyle === "spines"
            ? "主景队列切至「封面卡片流」"
            : "主景队列切至「抽匣唱片侧脊架」",
        englishTag: "queue style",
        subtitle: "实时对照两种主景右侧排期视觉风格",
        keywords: "queue spine poster 侧脊 卡片 队列",
        icon: <Rows3 className="h-4 w-4" />,
        run: () => toggleQueueStyle(),
      },
      {
        id: "theme-toggle",
        group: "舞台形态与光影",
        label: theme === "nocturne" ? "开灯 · 切换至「宣纸明场」" : "关灯 · 切换至「暗夜剧场」",
        englishTag: "switch lighting",
        subtitle: "径向光波转场切换剧院明暗照明",
        shortcut: sc("toggle_theme"),
        keywords: "theme dark light 开灯 关灯 宣纸 暗夜 主题",
        icon: theme === "nocturne" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />,
        run: () =>
          switchThemeWithRipple(
            theme === "nocturne" ? "playbill" : "nocturne",
            { x: window.innerWidth / 2, y: window.innerHeight / 2 },
            effectiveMotion !== "off",
            coverPrimaryHex,
          ),
      },
      {
        id: "accent-toggle",
        group: "舞台形态与光影",
        label: accentMode === "cover" ? "切回经典古铜金点缀" : "启用 OKLab 封面取色",
        englishTag: "cover accent",
        subtitle: "实时根据正在播放的专辑封面校准色彩并保证对比度",
        keywords: "accent color cover 封面 取色 配色 oklab",
        icon: <Palette className="h-4 w-4" />,
        run: () => toggleAccentMode(),
      },
      {
        id: "spotlight-toggle",
        group: "舞台形态与光影",
        label: spotlightDim ? "关闭海报聚焦叠色" : "开启海报聚焦叠色",
        englishTag: "spotlight dim",
        subtitle: "非聚焦海报柔和沉暗，鼠标移入瞬间聚光点亮",
        keywords: "spotlight dim focus 聚焦 叠色 暗角",
        icon: <Eye className="h-4 w-4" />,
        run: () => setSpotlightDim(!spotlightDim),
      },
      {
        id: "nav-stage",
        group: "空间航道",
        label: "前往「01 台前」声场主舞台",
        englishTag: "soundstage",
        subtitle: "剧场主景、3D 实体歌匣与全屏节目拼贴墙",
        shortcut: sc("nav_stage"),
        keywords: "stage 台前 主页 舞台",
        icon: <Disc3 className="h-4 w-4" />,
        run: () => onNavigate("stage"),
      },
      {
        id: "nav-search",
        group: "空间航道",
        label: "前往「02 点播」九源检索",
        englishTag: "search request",
        subtitle: "全 9 音源聚合搜歌、歌单链接与 B 站 BV 直达",
        shortcut: sc("nav_search"),
        keywords: "search 点播 搜歌 bv",
        icon: <Search className="h-4 w-4" />,
        run: () => onNavigate("search"),
      },
      {
        id: "nav-playlists",
        group: "空间航道",
        label: "前往「03 曲目册」多歌单库",
        englishTag: "playlists",
        subtitle: "空闲歌单管理、多平台导入与网易云每日推荐",
        shortcut: sc("nav_playlists"),
        keywords: "playlists 歌单 曲目册",
        icon: <ArrowRight className="h-4 w-4" />,
        run: () => onNavigate("playlists"),
      },
      {
        id: "nav-overlay",
        group: "空间航道",
        label: "前往「04 放映室」OBS 暗房工坊",
        englishTag: "obs studio",
        subtitle: "五路 OBS 透明源、18 套 Folia 特效与 1:1 真实预览",
        shortcut: sc("nav_overlay"),
        keywords: "overlay obs 放映室 特效 字幕",
        icon: <Sparkles className="h-4 w-4" />,
        run: () => onNavigate("overlay"),
      },
      {
        id: "nav-room",
        group: "空间航道",
        label: "前往「05 连接」直播间与账号",
        englishTag: "broadcast room",
        subtitle: "多房弹幕直连、OpenBLive 与多平台扫码登录",
        shortcut: sc("nav_room"),
        keywords: "room 直播间 连接 账号 登录",
        icon: <ArrowRight className="h-4 w-4" />,
        run: () => onNavigate("room"),
      },
      {
        id: "nav-rules",
        group: "空间航道",
        label: "前往「06 规则」点歌规则与引擎",
        englishTag: "rules engine",
        subtitle: "8 级优先权、SC 插队、R128 响度、快捷键与配置备份",
        shortcut: sc("nav_rules"),
        keywords: "rules 规则 设置",
        icon: <ArrowRight className="h-4 w-4" />,
        run: () => onNavigate("rules"),
      },
      ...(onOpenTutorial
        ? [
            {
              id: "open-beginner-tutorial",
              group: "快捷键与防误触",
              label: "打开「新手上手指南」（10 课高清动图教程）",
              englishTag: "beginner guide",
              subtitle: "3 分钟学会连房间、接 OBS/Shoost 皮套夹心、升降调与游戏锁",
              keywords: "tutorial guide help newbie beginner 新手 教程 指南 入门 帮助 动图",
              icon: <BookOpen className="h-4 w-4 text-[var(--canto-accent)]" />,
              run: onOpenTutorial,
            },
          ]
        : []),
      ...(onOpenShortcutsSettings
        ? [
            {
              id: "open-shortcuts-settings",
              group: "快捷键与防误触",
              label: "自定义快捷键与系统全局热键",
              englishTag: "shortcuts",
              subtitle: "46 项动作自由改键、14 项直播全局包、打游戏自动避让名单",
              keywords: "shortcut hotkey keybind 快捷键 热键 改键 全局 游戏 锁",
              icon: <Keyboard className="h-4 w-4 text-[var(--canto-accent)]" />,
              run: onOpenShortcutsSettings,
            },
          ]
        : []),
      ...(onOpenShortcutsHelp
        ? [
            {
              id: "open-shortcuts-help",
              group: "快捷键与防误触",
              label: "查看快捷键速查表",
              englishTag: "cheatsheet",
              subtitle: "一屏查看所有当前生效的应用内与后台全局按键",
              shortcut: sc("open_shortcuts_help"),
              keywords: "shortcut help cheatsheet 快捷键 速查 帮助",
              icon: <Keyboard className="h-4 w-4" />,
              run: onOpenShortcutsHelp,
            },
          ]
        : []),
      ...(onToggleHotkeyLock
        ? [
            {
              id: "toggle-hotkey-lock",
              group: "快捷键与防误触",
              label: hotkeyStatus?.effective_locked
                ? "解锁快捷键（恢复全部热键）"
                : "锁定快捷键（打游戏防误触）",
              englishTag: "hotkey lock",
              subtitle: hotkeyStatus?.effective_locked
                ? "立即恢复普通全局热键与应用内快捷操作"
                : "向系统注销普通全局热键归还给游戏，绝不吞键",
              shortcut: sc("toggle_hotkey_lock"),
              keywords: "lock unlock game hotkey 快捷键锁 锁定 解锁 游戏 防误触",
              icon: hotkeyStatus?.effective_locked ? (
                <Unlock className="h-4 w-4 text-amber-400" />
              ) : (
                <Lock className="h-4 w-4 text-[var(--canto-accent)]" />
              ),
              run: onToggleHotkeyLock,
            },
          ]
        : []),
      {
        id: "play-pause",
        group: "演播控制",
        label: isPlaying ? "暂停当前播放" : snapshot.now_playing ? "恢复当前播放" : "开始播放下一首",
        englishTag: "toggle play",
        shortcut: sc("play_pause"),
        keywords: "play pause 播放 暂停",
        icon: isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />,
        run: () => (snapshot.now_playing ? fireflyApi.togglePause() : fireflyApi.playNext()),
      },
      {
        id: "skip-next",
        group: "演播控制",
        label: "切下一首",
        englishTag: "next track",
        shortcut: sc("next_track"),
        keywords: "skip next 切歌 下一首",
        icon: <SkipForward className="h-4 w-4" />,
        run: () => fireflyApi.playNext(),
      },
      {
        id: "stop-play",
        group: "演播控制",
        label: "停止播放",
        englishTag: "stop",
        shortcut: sc("stop_playback"),
        keywords: "stop 停止",
        icon: <Square className="h-4 w-4" />,
        run: () => fireflyApi.stopPlayback(),
      },
      ...(onLocateNowPlaying
        ? [
            {
              id: "locate-now-playing",
              group: "演播控制",
              label: "在曲目册中定位当前歌曲",
              englishTag: "locate in songbook",
              subtitle: (() => {
                const loc = locateNowPlayingInPlaylists(snapshot);
                return loc
                  ? `跳转至「${loc.playlistName}」并高亮正在播放的曲目`
                  : "快速跳转到正在播放的空闲歌单曲目位置";
              })(),
              shortcut: sc("locate_now_playing"),
              keywords: "locate playlist songbook 定位 曲目册 歌单 空闲",
              icon: <Crosshair className="h-4 w-4 text-[var(--canto-accent)]" />,
              run: onLocateNowPlaying,
            },
          ]
        : []),
      ...(onOpenVideoInBrowser &&
      snapshot.now_playing &&
      extractBilibiliVideoUrl(snapshot.now_playing.item)
        ? [
            {
              id: "open-video-browser-resume",
              group: "演播控制",
              label: "浏览器续播当前 B 站视频",
              englishTag: "open in browser",
              subtitle: `从 ${formatTime(snapshot.now_playing.position_secs)} 继续播放，并自动暂停歌匣防止回音`,
              shortcut: sc("open_video_in_browser"),
              keywords: "browser video bilibili bv 浏览器 续播 跳转 视频",
              icon: <ExternalLink className="h-4 w-4 text-sky-400" />,
              run: onOpenVideoInBrowser,
            },
          ]
        : []),
      {
        id: "toggle-bv-global",
        group: "演播控制",
        label: snapshot.config.global_video_enabled
          ? "全局关闭 B 站视频画面（切纯音频）"
          : "全局开启 B 站视频画面输出",
        englishTag: "toggle video",
        shortcut: sc("toggle_global_video"),
        keywords: "bv video 视频 画面 纯音频",
        icon: <Eye className="h-4 w-4" />,
        run: () => fireflyApi.setGlobalVideoEnabled(!snapshot.config.global_video_enabled),
      },
      {
        id: "motion-cycle",
        group: "演播控制",
        label: `切换动效档位（当前：${
          motionLevel === "full" ? "完整" : motionLevel === "reduced" ? "精简" : "关闭"
        }）`,
        englishTag: "motion level",
        keywords: "motion animation 动效 动画 性能",
        icon: <Sparkles className="h-4 w-4" />,
        run: () => {
          const order: UiMotionLevel[] = ["full", "reduced", "off"];
          setMotionLevel(order[(order.indexOf(motionLevel) + 1) % order.length]);
        },
      },
      {
        id: "check-update",
        group: "演播控制",
        label: "检查歌匣版本更新",
        englishTag: "check updates",
        subtitle: "中国高速签名镜像 + GitHub Release 双源校验",
        keywords: "update 更新 版本",
        icon: <RefreshCw className="h-4 w-4" />,
        run: onCheckUpdate,
      },
    ];

    if (inTauri) {
      if (onOpenMobileRemote) {
        items.push({
          id: "open-mobile-remote",
          group: "演播控制",
          label: "打开「手机无线遥控与提词台」配对",
          englishTag: "mobile remote",
          subtitle: "扫码配对手机/平板遥控歌匣，横屏即变低延迟提词器",
          shortcut: sc("open_mobile_remote"),
          keywords: "remote mobile phone qr 手机 遥控 扫码 无线 提词器 pwa",
          icon: <Smartphone className="h-4 w-4 text-[var(--canto-accent)]" />,
          run: onOpenMobileRemote,
        });
      }
      items.push({
        id: "toggle-teleprompter",
        group: "演播控制",
        label: desktopLyrics.visible ? "关闭桌面提词器" : "打开桌面提词器",
        englishTag: "teleprompter",
        subtitle: "独立 4-Line 主播提词浮窗",
        shortcut: sc("toggle_desktop_lyrics"),
        keywords: "lyrics teleprompter 提词器 桌面歌词",
        icon: <span className="text-xs font-bold">词</span>,
        run: onToggleDesktopLyrics,
      });
      if (desktopLyrics.visible) {
        items.push({
          id: "toggle-teleprompter-lock",
          group: "演播控制",
          label: desktopLyrics.click_through ? "解锁提词器拖拽" : "锁定提词器防误触",
          englishTag: "lock teleprompter",
          shortcut: sc("toggle_desktop_lyrics_lock"),
          keywords: "lock clickthrough 锁定 穿透",
          icon: <span className="text-xs font-bold">锁</span>,
          run: onToggleClickThrough,
        });
      }
    }
    return items;
  }, [
    snapshot,
    isPlaying,
    theme,
    accentMode,
    stageView,
    queueStyle,
    spotlightDim,
    motionLevel,
    effectiveMotion,
    coverPrimaryHex,
    desktopLyrics,
    inTauri,
    onNavigate,
    onToggleStageView,
    onToggleDesktopLyrics,
    onToggleClickThrough,
    onToggleRackDrawer,
    onOpenMobileRemote,
    onCheckUpdate,
    onLocateNowPlaying,
    onOpenVideoInBrowser,
    hotkeyStatus,
    onToggleHotkeyLock,
    onOpenShortcutsSettings,
    onOpenShortcutsHelp,
    onOpenTutorial,
    toggleAccentMode,
    toggleQueueStyle,
    setSpotlightDim,
    setMotionLevel,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter(
      (c) =>
        c.label.toLowerCase().includes(q) ||
        c.englishTag.toLowerCase().includes(q) ||
        (c.subtitle && c.subtitle.toLowerCase().includes(q)) ||
        c.keywords.toLowerCase().includes(q),
    );
  }, [commands, query]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query, open]);

  useEffect(() => {
    if (!open) return;
    itemRefs.current[selectedIdx]?.scrollIntoView({ block: "nearest" });
  }, [open, selectedIdx, filtered.length]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    const id = window.setTimeout(() => inputRef.current?.focus(), 24);
    return () => window.clearTimeout(id);
  }, [open]);

  // M-06 Origin-Morph spring open
  useLayoutEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    const origin = consumeOriginMorph();
    if (!panel || effectiveMotion === "off") return;

    if (origin && effectiveMotion === "full") {
      const target = panel.getBoundingClientRect();
      const dx = origin.left + origin.width / 2 - (target.left + target.width / 2);
      const dy = origin.top + origin.height / 2 - (target.top + target.height / 2);
      panel.animate(
        [
          { opacity: 0, transform: `translate3d(${dx * 0.45}px, ${dy * 0.45}px, 0) scale(0.9)` },
          { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" },
        ],
        {
          duration: Math.min(360, SPRING_SNAPPY.durationMs),
          easing: SPRING_SNAPPY.easing,
        },
      );
    } else {
      panel.animate(
        [
          { opacity: 0, transform: "translate3d(0, 12px, 0) scale(0.97)" },
          { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" },
        ],
        { duration: 180, easing: "ease-out" },
      );
    }
  }, [open, effectiveMotion]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIdx((i) => (filtered.length > 0 ? (i + 1) % filtered.length : 0));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIdx((i) =>
          filtered.length > 0 ? (i - 1 + filtered.length) % filtered.length : 0,
        );
      } else if (e.key === "Enter" && filtered[selectedIdx]) {
        e.preventDefault();
        const item = filtered[selectedIdx];
        onClose();
        void item.run();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, filtered, selectedIdx, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="歌匣散景指挥舱"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[90] flex flex-col items-center justify-center bg-black/52 p-4 backdrop-blur-2xl select-none"
    >
      {/* Floating Bokeh Light Motes */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
        {BOKEH_MOTES.map((m, idx) => (
          <span
            key={idx}
            className="canto-mote absolute rounded-full bg-[var(--canto-accent)]/55 blur-[1px]"
            style={{
              left: m.left,
              top: m.top,
              width: m.size,
              height: m.size,
              ["--mote-dur" as string]: m.dur,
              ["--mote-delay" as string]: m.delay,
            }}
          />
        ))}
      </div>

      {/* Floating Quick-Action Capsule Row ABOVE the Command Deck */}
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className="relative z-10 mb-3 flex flex-wrap items-center justify-center gap-2"
      >
        <button
          type="button"
          onClick={() => {
            onClose();
            if (snapshot.now_playing) {
              void fireflyApi.togglePause();
            } else {
              void fireflyApi.playNext();
            }
          }}
          className="canto-capsule inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-xs text-[var(--canto-ink)] transition-transform hover:scale-[1.04]"
        >
          {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          <span>{isPlaying ? "暂停演出" : snapshot.now_playing ? "恢复播放" : "开始播放"}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            onClose();
            fireflyApi.playNext();
          }}
          className="canto-capsule inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-xs text-[var(--canto-ink)] transition-transform hover:scale-[1.04]"
        >
          <SkipForward className="h-3.5 w-3.5" />
          <span>切下一首</span>
        </button>

        <button
          type="button"
          onClick={() => {
            onClose();
            onNavigate("stage");
            onToggleStageView();
          }}
          className="canto-capsule inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-xs text-[var(--canto-ink)] transition-transform hover:scale-[1.04]"
        >
          <GalleryHorizontalEnd className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
          <span>{stageView === "carousel" ? "剧场主景" : "声匣弧轨"}</span>
        </button>

        <button
          type="button"
          onClick={(e) => {
            onClose();
            switchThemeWithRipple(
              theme === "nocturne" ? "playbill" : "nocturne",
              { x: e.clientX, y: e.clientY },
              effectiveMotion !== "off",
              coverPrimaryHex,
            );
          }}
          className="canto-capsule inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-xs text-[var(--canto-ink)] transition-transform hover:scale-[1.04]"
        >
          {theme === "nocturne" ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          <span>{theme === "nocturne" ? "开灯明场" : "关灯暗场"}</span>
        </button>
      </div>

      {/* Sculpted Frosted Command Deck with Bottom-Anchored Input */}
      <div
        ref={panelRef}
        onMouseDown={(e) => e.stopPropagation()}
        className="canto-glass-sheet relative z-10 flex w-full max-w-[600px] flex-col overflow-hidden rounded-2xl text-[var(--canto-ink)]"
      >
        {/* Scrollable Command Ledger */}
        <div className="max-h-[420px] overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <div className="py-12 text-center text-xs text-[var(--canto-ink-muted)]">
              未匹配到相关舞台指令
            </div>
          ) : (
            filtered.map((item, idx) => {
              const active = idx === selectedIdx;
              return (
                <button
                  key={item.id}
                  ref={(el) => {
                    itemRefs.current[idx] = el;
                  }}
                  type="button"
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={() => {
                    onClose();
                    void item.run();
                  }}
                  className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-left transition-all ${
                    active
                      ? "bg-[var(--canto-surface-hover)] text-[var(--canto-ink)] shadow-sm"
                      : "text-[var(--canto-ink-secondary)] hover:bg-[var(--canto-surface)]"
                  }`}
                >
                  <span
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
                      active
                        ? "border-[var(--canto-accent)]/60 bg-[var(--canto-accent-soft)] text-[var(--canto-accent)]"
                        : "border-[var(--canto-hairline)] bg-[var(--canto-surface)]"
                    }`}
                  >
                    {item.icon}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-[13px] font-medium text-[var(--canto-ink)]">
                        {item.label}
                      </span>
                      <span className="canto-mono hidden rounded bg-[var(--canto-surface)] px-1.5 py-0.5 text-[9px] text-[var(--canto-ink-muted)] sm:inline">
                        {item.englishTag}
                      </span>
                    </div>
                    {item.subtitle && (
                      <div className="mt-0.5 truncate text-[11px] text-[var(--canto-ink-muted)]">
                        {item.subtitle}
                      </div>
                    )}
                  </div>
                  {item.shortcut ? (
                    <span className="canto-mono shrink-0 rounded-md border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2 py-0.5 text-[10px] text-[var(--canto-ink-muted)]">
                      {item.shortcut}
                    </span>
                  ) : active ? (
                    <span className="canto-mono shrink-0 text-[10px] text-[var(--canto-accent)]">
                      ↵ 执行
                    </span>
                  ) : null}
                </button>
              );
            })
          )}
        </div>

        {/* Ergonomic Bottom-Anchored Search Bar */}
        <div className="flex items-center gap-3 border-t border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-[var(--canto-accent)]" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="不知道从哪里开始？直接输入你想做的事、切页或光影控制..."
            className="flex-1 bg-transparent text-[13px] text-[var(--canto-ink)] outline-none placeholder:text-[var(--canto-ink-muted)]"
          />
          <button
            type="button"
            onClick={onClose}
            className="flex h-6 w-6 items-center justify-center rounded-full text-[var(--canto-ink-muted)] hover:bg-[var(--canto-surface-hover)] hover:text-[var(--canto-ink)]"
            title="收起 (Esc)"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
