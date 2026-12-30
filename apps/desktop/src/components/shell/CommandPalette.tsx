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
  type DesktopLyricsStatus,
  type GlobalHotkeyStatusSnapshot,
  type StageSnapshot,
} from "../../types";

interface CommandItem {
  id: string;
  group: string;
  label: string;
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
 * Quick Command Palette (`Ctrl+K`):
 * - Quick-action capsule row at top
 * - Searchable list of clean plain-language actions + shortcut keys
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
        group: "视图与外观",
        label: stageView === "carousel" ? "切换到标准视图" : "切换到封面轮播",
        shortcut: sc("toggle_stage_view"),
        keywords: "view carousel 视图 标准 封面 轮播",
        icon: <GalleryHorizontalEnd className="h-4 w-4 text-[var(--canto-accent)]" />,
        run: () => {
          onNavigate("stage");
          onToggleStageView();
        },
      },
      {
        id: "toggle-rack-drawer",
        group: "视图与外观",
        label: "打开 / 收起侧边栏",
        shortcut: sc("toggle_rack_drawer"),
        keywords: "sidebar danmaku 侧边栏 弹幕 测试 历史 音频",
        icon: <Radio className="h-4 w-4 text-[var(--canto-accent)]" />,
        run: onToggleRackDrawer,
      },
      {
        id: "toggle-queue-style",
        group: "视图与外观",
        label: queueStyle === "spines" ? "队列样式切换为卡片" : "队列样式切换为列表",
        keywords: "queue list card 列表 卡片 队列",
        icon: <Rows3 className="h-4 w-4" />,
        run: () => toggleQueueStyle(),
      },
      {
        id: "theme-toggle",
        group: "视图与外观",
        label: theme === "nocturne" ? "切换到浅色模式" : "切换到深色模式",
        shortcut: sc("toggle_theme"),
        keywords: "theme dark light 深色 浅色 夜间 白天 主题",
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
        group: "视图与外观",
        label: accentMode === "cover" ? "关闭主题色跟随封面" : "开启主题色跟随封面",
        keywords: "accent color cover 封面 主题色 配色",
        icon: <Palette className="h-4 w-4" />,
        run: () => toggleAccentMode(),
      },
      {
        id: "spotlight-toggle",
        group: "视图与外观",
        label: spotlightDim ? "关闭背景暗化" : "开启背景暗化",
        keywords: "spotlight dim 背景 暗化",
        icon: <Eye className="h-4 w-4" />,
        run: () => setSpotlightDim(!spotlightDim),
      },
      {
        id: "motion-cycle",
        group: "视图与外观",
        label: `切换动画效果（当前：${
          motionLevel === "full" ? "完整" : motionLevel === "reduced" ? "精简" : "关闭"
        }）`,
        keywords: "motion animation 动画 效果 性能",
        icon: <Sparkles className="h-4 w-4" />,
        run: () => {
          const order: UiMotionLevel[] = ["full", "reduced", "off"];
          setMotionLevel(order[(order.indexOf(motionLevel) + 1) % order.length]);
        },
      },
      {
        id: "nav-stage",
        group: "页面跳转",
        label: "前往「播放」",
        shortcut: sc("nav_stage"),
        keywords: "stage play 播放 主页",
        icon: <Disc3 className="h-4 w-4" />,
        run: () => onNavigate("stage"),
      },
      {
        id: "nav-search",
        group: "页面跳转",
        label: "前往「搜歌」",
        shortcut: sc("nav_search"),
        keywords: "search 搜歌 搜索 点歌 bv",
        icon: <Search className="h-4 w-4" />,
        run: () => onNavigate("search"),
      },
      {
        id: "nav-playlists",
        group: "页面跳转",
        label: "前往「歌单」",
        shortcut: sc("nav_playlists"),
        keywords: "playlists 歌单 导入",
        icon: <ArrowRight className="h-4 w-4" />,
        run: () => onNavigate("playlists"),
      },
      {
        id: "nav-overlay",
        group: "页面跳转",
        label: "前往「画面」",
        shortcut: sc("nav_overlay"),
        keywords: "overlay obs spout 画面 歌词 特效 弹幕 点歌板",
        icon: <Sparkles className="h-4 w-4" />,
        run: () => onNavigate("overlay"),
      },
      {
        id: "nav-room",
        group: "页面跳转",
        label: "前往「直播间」",
        shortcut: sc("nav_room"),
        keywords: "room 直播间 连接 账号 登录",
        icon: <ArrowRight className="h-4 w-4" />,
        run: () => onNavigate("room"),
      },
      {
        id: "nav-rules",
        group: "页面跳转",
        label: "前往「设置」",
        shortcut: sc("nav_rules"),
        keywords: "rules settings 设置 规则",
        icon: <ArrowRight className="h-4 w-4" />,
        run: () => onNavigate("rules"),
      },
      {
        id: "play-pause",
        group: "播放控制",
        label: isPlaying ? "暂停播放" : snapshot.now_playing ? "继续播放" : "开始播放",
        shortcut: sc("play_pause"),
        keywords: "play pause 播放 暂停",
        icon: isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />,
        run: () => (snapshot.now_playing ? fireflyApi.togglePause() : fireflyApi.playNext()),
      },
      {
        id: "skip-next",
        group: "播放控制",
        label: "下一首",
        shortcut: sc("next_track"),
        keywords: "skip next 切歌 下一首",
        icon: <SkipForward className="h-4 w-4" />,
        run: () => fireflyApi.playNext(),
      },
      {
        id: "stop-play",
        group: "播放控制",
        label: "停止播放",
        shortcut: sc("stop_playback"),
        keywords: "stop 停止",
        icon: <Square className="h-4 w-4" />,
        run: () => fireflyApi.stopPlayback(),
      },
      ...(onLocateNowPlaying
        ? [
            {
              id: "locate-now-playing",
              group: "播放控制",
              label: "在歌单中定位当前歌曲",
              shortcut: sc("locate_now_playing"),
              keywords: "locate playlist 定位 歌单 当前",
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
              group: "播放控制",
              label: "在浏览器中打开当前视频",
              shortcut: sc("open_video_in_browser"),
              keywords: "browser video bilibili bv 浏览器 视频",
              icon: <ExternalLink className="h-4 w-4 text-sky-400" />,
              run: onOpenVideoInBrowser,
            },
          ]
        : []),
      {
        id: "toggle-bv-global",
        group: "播放控制",
        label: snapshot.config.global_video_enabled
          ? "关闭视频画面（仅播音频）"
          : "开启视频画面",
        shortcut: sc("toggle_global_video"),
        keywords: "bv video 视频 画面 仅音频",
        icon: <Eye className="h-4 w-4" />,
        run: () => fireflyApi.setGlobalVideoEnabled(!snapshot.config.global_video_enabled),
      },
      ...(onOpenTutorial
        ? [
            {
              id: "open-beginner-tutorial",
              group: "工具",
              label: "使用教程",
              keywords: "tutorial guide help 新手 教程 帮助",
              icon: <BookOpen className="h-4 w-4 text-[var(--canto-accent)]" />,
              run: onOpenTutorial,
            },
          ]
        : []),
      ...(onOpenShortcutsSettings
        ? [
            {
              id: "open-shortcuts-settings",
              group: "工具",
              label: "快捷键设置",
              keywords: "shortcut hotkey keybind 快捷键 改键 全局",
              icon: <Keyboard className="h-4 w-4 text-[var(--canto-accent)]" />,
              run: onOpenShortcutsSettings,
            },
          ]
        : []),
      ...(onOpenShortcutsHelp
        ? [
            {
              id: "open-shortcuts-help",
              group: "工具",
              label: "快捷键列表",
              shortcut: sc("open_shortcuts_help"),
              keywords: "shortcut help 快捷键 列表 速查",
              icon: <Keyboard className="h-4 w-4" />,
              run: onOpenShortcutsHelp,
            },
          ]
        : []),
      ...(onToggleHotkeyLock
        ? [
            {
              id: "toggle-hotkey-lock",
              group: "工具",
              label: hotkeyStatus?.effective_locked ? "解锁快捷键" : "锁定快捷键",
              shortcut: sc("toggle_hotkey_lock"),
              keywords: "lock unlock game hotkey 快捷键 锁定 解锁",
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
        id: "check-update",
        group: "工具",
        label: "检查更新",
        keywords: "update 更新 版本",
        icon: <RefreshCw className="h-4 w-4" />,
        run: onCheckUpdate,
      },
    ];

    if (inTauri) {
      if (onOpenMobileRemote) {
        items.push({
          id: "open-mobile-remote",
          group: "工具",
          label: "手机遥控",
          shortcut: sc("open_mobile_remote"),
          keywords: "remote mobile phone qr 手机 遥控 扫码",
          icon: <Smartphone className="h-4 w-4 text-[var(--canto-accent)]" />,
          run: onOpenMobileRemote,
        });
      }
      items.push({
        id: "toggle-teleprompter",
        group: "工具",
        label: desktopLyrics.visible ? "关闭桌面歌词" : "打开桌面歌词",
        shortcut: sc("toggle_desktop_lyrics"),
        keywords: "lyrics 桌面歌词",
        icon: <span className="text-xs font-bold">词</span>,
        run: onToggleDesktopLyrics,
      });
      if (desktopLyrics.visible) {
        items.push({
          id: "toggle-teleprompter-lock",
          group: "工具",
          label: desktopLyrics.click_through ? "解锁桌面歌词" : "锁定桌面歌词",
          shortcut: sc("toggle_desktop_lyrics_lock"),
          keywords: "lock clickthrough 锁定 桌面歌词",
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
        c.group.toLowerCase().includes(q) ||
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
      aria-label="快捷命令"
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
          <span>{isPlaying ? "暂停播放" : snapshot.now_playing ? "继续播放" : "开始播放"}</span>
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
          <span>下一首</span>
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
          <span>{stageView === "carousel" ? "标准视图" : "封面轮播"}</span>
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
          <span>{theme === "nocturne" ? "浅色模式" : "深色模式"}</span>
        </button>
      </div>

      {/* Frosted Command Deck with Bottom-Anchored Input */}
      <div
        ref={panelRef}
        onMouseDown={(e) => e.stopPropagation()}
        className="canto-glass-sheet relative z-10 flex w-full max-w-[540px] flex-col overflow-hidden rounded-2xl text-[var(--canto-ink)]"
      >
        {/* Scrollable Command Ledger */}
        <div className="max-h-[420px] overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <div className="py-12 text-center text-xs text-[var(--canto-ink-muted)]">
              未找到匹配的功能或命令
            </div>
          ) : (
            filtered.map((item, idx) => {
              const active = idx === selectedIdx;
              const showGroupHeader = idx === 0 || filtered[idx - 1].group !== item.group;
              return (
                <React.Fragment key={item.id}>
                  {showGroupHeader && (
                    <div className="px-3.5 pb-1 pt-2 text-[10px] font-medium text-[var(--canto-ink-muted)]">
                      {item.group}
                    </div>
                  )}
                  <button
                    ref={(el) => {
                      itemRefs.current[idx] = el;
                    }}
                    type="button"
                    onMouseEnter={() => setSelectedIdx(idx)}
                    onClick={() => {
                      onClose();
                      void item.run();
                    }}
                    className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-2 text-left transition-all ${
                      active
                        ? "bg-[var(--canto-surface-hover)] text-[var(--canto-ink)] shadow-sm"
                        : "text-[var(--canto-ink-secondary)] hover:bg-[var(--canto-surface)]"
                    }`}
                  >
                    <span
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border ${
                        active
                          ? "border-[var(--canto-accent)]/60 bg-[var(--canto-accent-soft)] text-[var(--canto-accent)]"
                          : "border-[var(--canto-hairline)] bg-[var(--canto-surface)]"
                      }`}
                    >
                      {item.icon}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-[var(--canto-ink)]">
                      {item.label}
                    </span>
                    {item.shortcut ? (
                      <span className="canto-mono shrink-0 rounded-md border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2 py-0.5 text-[10px] text-[var(--canto-ink-muted)]">
                        {item.shortcut}
                      </span>
                    ) : active ? (
                      <span className="canto-mono shrink-0 text-[10px] text-[var(--canto-accent)]">
                        ↵
                      </span>
                    ) : null}
                  </button>
                </React.Fragment>
              );
            })
          )}
        </div>

        {/* Bottom-Anchored Search Bar */}
        <div className="flex items-center gap-3 border-t border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-[var(--canto-accent)]" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索功能或命令..."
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
