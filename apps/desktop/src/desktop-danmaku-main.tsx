import React, { useEffect, useRef, useState } from "react";
import ReactDOM from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  GripHorizontal,
  Lock,
  Minus,
  Plus,
  Radio,
  Trash2,
  X,
} from "lucide-react";
import { desktopDanmakuApi } from "./api/desktopDanmakuBridge";
import { isTauriRuntime } from "./utils/runtimeEnv";
import { useChatFeedStream } from "./components/danmaku/chatFeedStore";
import { SuperChatTickerBar } from "./components/danmaku/SuperChatTickerBar";
import {
  DanmakuFeedList,
  type DanmakuFilterTab,
} from "./components/danmaku/DanmakuFeedList";
import { formatMilliCny } from "./components/danmaku/formatMoney";
import type { DesktopDanmakuStatus } from "./types";
import "./index.css";

interface FloatingPrefs {
  opacity: number;
  fontScale: number;
  filter: DanmakuFilterTab;
}

const PREFS_KEY = "canto.desktop_danmaku.prefs.v1";

function loadPrefs(): FloatingPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<FloatingPrefs>;
      return {
        opacity:
          typeof p.opacity === "number" && Number.isFinite(p.opacity)
            ? Math.max(0.15, Math.min(1.0, p.opacity))
            : 0.88,
        fontScale:
          typeof p.fontScale === "number" && Number.isFinite(p.fontScale)
            ? Math.max(0.8, Math.min(1.5, p.fontScale))
            : 1.0,
        filter:
          p.filter === "chat" || p.filter === "paid" || p.filter === "all" ? p.filter : "all",
      };
    }
  } catch {
    // ignore
  }
  return { opacity: 0.84, fontScale: 1.0, filter: "all" };
}

function savePrefs(p: FloatingPrefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(p));
  } catch {
    // ignore
  }
}

class DanmakuWindowErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: string | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(err: unknown) {
    return { error: String(err) };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="flex h-screen w-screen flex-col items-center justify-center rounded-2xl border border-rose-400/50 bg-[#0b0d13]/95 p-4 text-center text-xs text-rose-200">
          <div className="font-semibold">歌匣 · 桌面弹幕窗渲染异常</div>
          <div className="mt-1 max-w-full whitespace-normal break-words text-[11px] text-rose-300/80">
            {this.state.error}
          </div>
          <button
            type="button"
            onClick={() => desktopDanmakuApi.toggleDesktopDanmaku().catch(() => {})}
            className="mt-2 rounded-lg border border-white/20 bg-white/10 px-3 py-1 text-white hover:bg-white/20"
          >
            关闭弹幕窗
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const DesktopDanmakuApp: React.FC = () => {
  const [serverPort, setServerPort] = useState<number>(29580);
  const [winState, setWinState] = useState<DesktopDanmakuStatus>({
    visible: true,
    click_through: false,
  });
  const [prefs, setPrefs] = useState<FloatingPrefs>(loadPrefs);
  const inTauri = isTauriRuntime();
  const lastSyncedBackendOpacityRef = useRef<number | null>(null);
  const persistOpacityTimerRef = useRef<number | null>(null);

  const updatePrefs = (patch: Partial<FloatingPrefs>, syncBackendOpacity = false) => {
    let nextOpacityToPersist: number | null = null;
    setPrefs((prev) => {
      const nextOpacity =
        patch.opacity !== undefined
          ? Math.max(0.15, Math.min(1.0, Math.round(patch.opacity * 100) / 100))
          : prev.opacity;
      if (syncBackendOpacity && patch.opacity !== undefined) {
        nextOpacityToPersist = nextOpacity;
      }
      const next: FloatingPrefs = {
        ...prev,
        ...patch,
        opacity: nextOpacity,
        fontScale:
          patch.fontScale !== undefined
            ? Math.max(0.8, Math.min(1.5, Math.round(patch.fontScale * 100) / 100))
            : prev.fontScale,
      };
      savePrefs(next);
      return next;
    });
    if (nextOpacityToPersist !== null) {
      const val = nextOpacityToPersist;
      lastSyncedBackendOpacityRef.current = val;
      if (persistOpacityTimerRef.current !== null) {
        window.clearTimeout(persistOpacityTimerRef.current);
      }
      persistOpacityTimerRef.current = window.setTimeout(() => {
        persistOpacityTimerRef.current = null;
        desktopDanmakuApi.updateDesktopOpacity(val).catch(() => {});
      }, 180);
    }
  };

  useEffect(() => {
    return () => {
      if (persistOpacityTimerRef.current !== null) {
        window.clearTimeout(persistOpacityTimerRef.current);
      }
    };
  }, []);

  // Hold WebLock ONLY while visible so Windows WebView2 never throttles an unfocused/click-through
  // floating danmaku window, and immediately release when hidden so CPU/RAM return to idle.
  useEffect(() => {
    if (!winState.visible) return;
    let released = false;
    let releaseLock: (() => void) | null = null;
    try {
      const locks = (
        navigator as Navigator & {
          locks?: { request: (name: string, cb: () => Promise<void>) => Promise<void> };
        }
      ).locks;
      if (locks && typeof locks.request === "function") {
        locks
          .request(
            "firefly-desktop-danmaku-keepalive",
            () =>
              new Promise<void>((resolve) => {
                if (released) resolve();
                else releaseLock = resolve;
              }),
          )
          .catch(() => {});
      }
    } catch {
      // ignore
    }
    return () => {
      released = true;
      if (releaseLock) {
        releaseLock();
        releaseLock = null;
      }
    };
  }, [winState.visible]);

  useEffect(() => {
    let alive = true;
    desktopDanmakuApi
      .resolveServerPort()
      .then((p) => {
        if (alive) setServerPort(p);
      })
      .catch(() => {});
    desktopDanmakuApi
      .getDesktopDanmakuState()
      .then((st) => {
        if (alive) setWinState(st);
      })
      .catch(() => {});
    const unsub = desktopDanmakuApi.subscribeDesktopDanmakuState((st) => {
      if (alive) setWinState(st);
    });
    return () => {
      alive = false;
      unsub();
    };
  }, []);

  // Automatically disconnect `/ws/chat` whenever the floating window is hidden!
  const { state: feed, wsStatus } = useChatFeedStream(winState.visible, serverPort);

  // Sync floating window backdrop opacity when user edits `desktop_opacity` in the main console
  useEffect(() => {
    const raw = feed.config?.desktop_opacity;
    if (typeof raw !== "number" || !Number.isFinite(raw)) return;
    const clamped = Math.max(0.15, Math.min(1.0, Math.round(raw * 100) / 100));
    if (lastSyncedBackendOpacityRef.current === clamped) return;
    lastSyncedBackendOpacityRef.current = clamped;
    setPrefs((prev) => {
      if (Math.abs(prev.opacity - clamped) < 0.005) return prev;
      const next = { ...prev, opacity: clamped };
      savePrefs(next);
      return next;
    });
  }, [feed.config?.desktop_opacity]);

  const handleDragStart = (e: React.MouseEvent) => {
    if (!inTauri || winState.click_through) return;
    if (e.button !== 0) return;
    getCurrentWindow()
      .startDragging()
      .catch(() => {});
  };

  const { sessionStats, roomState, config } = feed;
  const customFontStack =
    config.font_family && config.font_family.trim()
      ? `"${config.font_family.trim().replace(/"/g, '\\"')}", "PingFang SC", "Microsoft YaHei UI", system-ui, sans-serif`
      : undefined;
  const subtleAccent =
    config.accent_color && /^#[0-9a-fA-F]{6}$/.test(config.accent_color.trim())
      ? config.accent_color.trim()
      : undefined;
  const confirmedText =
    sessionStats.confirmed_spend_milli_cny > 0
      ? formatMilliCny(sessionStats.confirmed_spend_milli_cny)
      : null;
  const estText =
    (sessionStats.douyin_diamonds_total ?? 0) > 0
      ? `${(sessionStats.douyin_diamonds_total ?? 0).toLocaleString()} 钻 · 约 ${formatMilliCny(sessionStats.estimated_spend_milli_cny)}`
      : sessionStats.estimated_spend_milli_cny > 0
        ? `约 ${formatMilliCny(sessionStats.estimated_spend_milli_cny)}`
        : null;
  const onlineBadgeText =
    roomState.bilibili_online != null && roomState.douyin_online != null
      ? `B站 ${roomState.bilibili_online} · 抖音 ${roomState.douyin_online}`
      : roomState.online_rank_count != null
        ? `${roomState.online_rank_count}`
        : null;

  return (
    <div
      className="h-screen w-screen overflow-hidden p-1.5 select-none"
      style={{ fontFamily: customFontStack }}
    >
      <div
        style={{
          backgroundColor: `rgba(11, 13, 19, ${prefs.opacity})`,
          borderColor: !winState.click_through && subtleAccent ? `${subtleAccent}55` : undefined,
        }}
        className={`flex h-full w-full flex-col overflow-hidden rounded-2xl border text-white shadow-[0_14px_38px_rgba(0,0,0,0.45)] backdrop-blur-md transition-colors ${
          winState.click_through ? "border-white/10" : "border-white/18"
        }`}
      >
        {/* Top Interactive Control Strip (collapses to ultra-slim status pill when click-through locked!) */}
        {!winState.click_through ? (
          <div className="shrink-0 border-b border-white/10 bg-black/30 px-2.5 py-1.5">
            <div className="flex items-center justify-between gap-1.5">
              {/* Drag Grip & Live Room Badge */}
              <div
                onMouseDown={handleDragStart}
                title="按住拖动悬浮弹幕窗位置"
                className="flex min-w-0 flex-1 cursor-grab items-center gap-1.5 active:cursor-grabbing"
              >
                <GripHorizontal className="h-3.5 w-3.5 shrink-0 text-white/45" />
                <span
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                    wsStatus === "connected"
                      ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]"
                      : "bg-amber-400"
                  }`}
                />
                <span className="shrink-0 whitespace-nowrap text-[11px] font-semibold tracking-wide text-white/90">
                  歌匣弹幕姬
                </span>
                {onlineBadgeText && (
                  <span
                    title={
                      roomState.bilibili_online != null && roomState.douyin_online != null
                        ? "双平台各平台在线人数（未跨平台去重）"
                        : undefined
                    }
                    className="shrink-0 rounded bg-white/10 px-1.5 py-0.5 font-mono text-[9px] text-white/70"
                  >
                    <Radio className="mr-0.5 inline h-2.5 w-2.5 text-emerald-300" />
                    {onlineBadgeText}
                  </span>
                )}
              </div>

              {/* Compact Window Controls */}
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => updatePrefs({ fontScale: prefs.fontScale - 0.1 })}
                  title="缩小字号"
                  className="rounded p-1 text-white/65 hover:bg-white/12 hover:text-white"
                >
                  <Minus className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => updatePrefs({ fontScale: prefs.fontScale + 0.1 })}
                  title="放大字号"
                  className="rounded p-1 text-white/65 hover:bg-white/12 hover:text-white"
                >
                  <Plus className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => desktopDanmakuApi.clearChatFeed().catch(() => {})}
                  title="清空当前显示弹幕"
                  className="rounded p-1 text-white/65 hover:bg-white/12 hover:text-white"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
                {inTauri && (
                  <button
                    type="button"
                    onClick={() =>
                      desktopDanmakuApi
                        .setDesktopDanmakuClickThrough(true)
                        .then((st) => setWinState(st))
                        .catch(() => {})
                    }
                    title="开启鼠标穿透锁定（按 Alt+Shift+J 或右键系统托盘可随时解锁）"
                    className="inline-flex items-center gap-0.5 rounded bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200 hover:bg-amber-400/35"
                  >
                    <Lock className="h-2.5 w-2.5" /> 穿透
                  </button>
                )}
                {inTauri && (
                  <button
                    type="button"
                    onClick={() =>
                      desktopDanmakuApi
                        .toggleDesktopDanmaku()
                        .then((st) => setWinState(st))
                        .catch(() => {})
                    }
                    title="隐藏悬浮弹幕窗（隐藏时自动断开连接不占资源）"
                    className="rounded p-1 text-white/65 hover:bg-rose-500/30 hover:text-rose-200"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Second Mini Bar: Filter Pills + Opacity Slider + Live Spend Summary */}
            <div className="mt-1.5 flex items-center justify-between gap-2 text-[10px]">
              <div className="flex items-center gap-1">
                {(
                  [
                    { id: "all", label: "全部" },
                    { id: "chat", label: "纯弹幕" },
                    { id: "paid", label: "礼金/SC" },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => updatePrefs({ filter: t.id })}
                    className={`rounded px-1.5 py-0.5 font-medium transition-colors ${
                      prefs.filter === t.id
                        ? "bg-amber-400 text-black"
                        : "bg-white/8 text-white/70 hover:bg-white/15 hover:text-white"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5">
                <span className="text-[9px] text-white/50">底透</span>
                <input
                  type="range"
                  min={0.15}
                  max={1}
                  step={0.01}
                  value={prefs.opacity}
                  onChange={(e) => updatePrefs({ opacity: Number(e.target.value) }, true)}
                  className="h-1 w-16 accent-amber-400"
                  title={`背景不透明度 ${Math.round(prefs.opacity * 100)}%`}
                />
              </div>
            </div>
          </div>
        ) : (
          <div className="flex shrink-0 items-center justify-between border-b border-white/8 bg-black/20 px-2.5 py-0.5 text-[9px] text-white/50">
            <span className="inline-flex items-center gap-1">
              <Lock className="h-2.5 w-2.5 text-amber-300" />
              鼠标穿透已锁定 · 右键托盘或按 Alt+Shift+J 解锁
            </span>
            {onlineBadgeText && (
              <span className="font-mono">
                {roomState.bilibili_online != null && roomState.douyin_online != null
                  ? onlineBadgeText
                  : `${onlineBadgeText} 人在线`}
              </span>
            )}
          </div>
        )}

        {/* Pinned Active SuperChat Countdown Ticker */}
        <SuperChatTickerBar
          activeSuperChats={feed.activeSuperChats}
          serverPort={serverPort}
          compact
        />

        {/* Scrollable Danmaku Feed with Auto-Pause on Scroll Up */}
        <DanmakuFeedList
          items={feed.items}
          latestTicker={feed.latestTicker}
          serverPort={serverPort}
          filter={prefs.filter}
          showAvatar={config.show_avatar}
          showMedal={config.show_medal}
          showTimestamp={config.show_timestamp}
          animateEmots={config.animate_bilibili_emots}
          fontScale={prefs.fontScale}
          variant="floating"
        />

        {/* Subtle Audience-Side Session Counter Strip (Strictly separates Confirmed vs Estimated) */}
        {(confirmedText || estText || sessionStats.danmaku_count > 0) && (
          <div className="flex shrink-0 items-center justify-between border-t border-white/10 bg-black/30 px-2.5 py-1 font-mono text-[10px] text-white/60">
            <span>弹幕 {sessionStats.danmaku_count}</span>
            <div className="flex items-center gap-2">
              {confirmedText && (
                <span className="text-amber-300" title="已核验观众侧支出（非主播分成收入）">
                  实付 {confirmedText}
                </span>
              )}
              {estText && (
                <span className="text-sky-300" title="未核验/标价估算金额（与实付严格分离）">
                  {estText}
                </span>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

ReactDOM.createRoot(document.getElementById("desktop-danmaku-root")!).render(
  <React.StrictMode>
    <DanmakuWindowErrorBoundary>
      <DesktopDanmakuApp />
    </DanmakuWindowErrorBoundary>
  </React.StrictMode>,
);
