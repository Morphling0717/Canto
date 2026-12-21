import React, { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  ArrowUpCircle,
  BookOpen,
  CheckCircle2,
  Command,
  Gamepad2,
  Loader2,
  Lock,
  Minimize2,
  Minus,
  Radio,
  Smartphone,
  Square,
  Unlock,
  X,
} from "lucide-react";
import { isTauriRuntime } from "../../api/bridge";
import { armOriginMorph } from "../../motion/FlightPortal";
import type {
  ConnectionState,
  GlobalHotkeyStatusSnapshot,
  RoomStatusInfo,
  UpdateCheckResult,
} from "../../types";

interface FramelessWindowChromeProps {
  roomState: ConnectionState;
  roomId?: number | null;
  rooms: RoomStatusInfo[];
  lastUpdate?: UpdateCheckResult | null;
  checkingUpdate: boolean;
  remoteOnlineCount?: number;
  commandPaletteShortcut?: string;
  hotkeyLockShortcut?: string;
  hotkeyStatus?: GlobalHotkeyStatusSnapshot | null;
  hasGlobalHotkeys?: boolean;
  onToggleHotkeyLock?: () => void;
  onNavigateRoom: () => void;
  onCheckUpdate: () => void;
  onOpenCommandPalette: () => void;
  onOpenMobileRemote?: () => void;
  onOpenTutorial?: () => void;
  showTutorialDot?: boolean;
}

/**
 * Zero-chrome floating window controls (Folia-grade naked floating corner cluster):
 * - Invisible full-width top drag zone (`data-tauri-drag-region`) so users can drag anywhere at top
 * - Floating ON AIR / STANDBY pill + Cmd/Ctrl+K trigger + update dot + native _ □ × controls
 */
export const FramelessWindowChrome: React.FC<FramelessWindowChromeProps> = ({
  roomState,
  roomId,
  rooms,
  lastUpdate,
  checkingUpdate,
  remoteOnlineCount = 0,
  commandPaletteShortcut = "Ctrl+K",
  hotkeyLockShortcut,
  hotkeyStatus,
  hasGlobalHotkeys = false,
  onToggleHotkeyLock,
  onNavigateRoom,
  onCheckUpdate,
  onOpenCommandPalette,
  onOpenMobileRemote,
  onOpenTutorial,
  showTutorialDot = false,
}) => {
  const [inTauri] = useState(() => isTauriRuntime());
  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    if (!inTauri) return;
    let unlisten: (() => void) | undefined;
    let alive = true;
    const win = getCurrentWindow();
    win
      .isMaximized()
      .then((m) => {
        if (alive) setIsMaximized(m);
      })
      .catch(() => {});
    win
      .onResized(async () => {
        try {
          if (alive) setIsMaximized(await win.isMaximized());
        } catch {
          // ignore
        }
      })
      .then((fn) => {
        if (alive) unlisten = fn;
        else fn();
      })
      .catch(() => {});
    return () => {
      alive = false;
      unlisten?.();
    };
  }, [inTauri]);

  const handleWindowAction = async (action: "minimize" | "toggleMaximize" | "close") => {
    if (!inTauri) return;
    try {
      const win = getCurrentWindow();
      if (action === "minimize") await win.minimize();
      else if (action === "toggleMaximize") {
        await win.toggleMaximize();
        setIsMaximized(await win.isMaximized());
      } else {
        await win.close();
      }
    } catch {
      // ignore
    }
  };

  const connectedRooms = rooms.filter((r) => r.state === "connected");
  const isLive = connectedRooms.length > 0 || roomState === "connected";
  const updateReady = lastUpdate?.stage === "ready";
  const updateDownloading =
    lastUpdate?.stage === "downloading" || lastUpdate?.stage === "verifying";
  const hasUpdate = Boolean(lastUpdate?.has_update);

  return (
    <>
      {/* Invisible Top Window Drag Strip (z-40: strictly below Carousel z-55 controls & Broadcast Rack scrim z-56).
          Do NOT add React `onDoubleClick` here: Tauri v2's built-in `drag.js` already toggles maximize on
          `mousedown(e.detail === 2)` for `data-tauri-drag-region`, so a React `onDoubleClick` cancels it back! */}
      <div
        data-tauri-drag-region
        className="fixed left-14 right-0 top-0 z-40 h-10 cursor-default select-none"
      />

      {/* Top-Right Naked Floating Action & Window Cluster (z-60: always reachable even when Broadcast Rack is open) */}
      <div className="fixed right-3 top-1.5 z-[60] flex items-center gap-1.5 select-none">
        {/* Live Room ON AIR / STANDBY Floating Chip */}
        <button
          type="button"
          onClick={onNavigateRoom}
          title={
            isLive
              ? `直播间已连接${
                  connectedRooms.length > 1
                    ? `（${connectedRooms.length} 房）`
                    : roomId
                    ? `（房间 #${roomId}）`
                    : ""
                }，点击管理连接`
              : "未连接直播间，点击前往连接"
          }
          className="canto-capsule inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[10px] transition-all hover:scale-[1.03]"
        >
          {isLive ? (
            <>
              <span className="canto-on-air-dot h-1.5 w-1.5 rounded-full bg-[var(--canto-on-air)]" />
              <span className="canto-mono font-semibold tracking-[0.14em] text-[var(--canto-on-air)]">
                ON AIR
              </span>
              {connectedRooms.length > 1 ? (
                <span className="canto-mono text-[9px] text-[var(--canto-ink-secondary)]">
                  ×{connectedRooms.length}
                </span>
              ) : roomId ? (
                <span className="canto-mono hidden text-[9px] text-[var(--canto-ink-secondary)] md:inline">
                  #{roomId}
                </span>
              ) : null}
            </>
          ) : (
            <>
              <Radio className="h-3 w-3 text-[var(--canto-ink-muted)]" />
              <span className="canto-mono tracking-[0.14em] text-[var(--canto-ink-muted)]">
                STANDBY
              </span>
            </>
          )}
        </button>

        {/* Mobile Wireless Remote Trigger */}
        {inTauri && onOpenMobileRemote && (
          <button
            type="button"
            onClick={onOpenMobileRemote}
            title={
              remoteOnlineCount > 0
                ? `手机无线遥控（${remoteOnlineCount} 台在线），点击扫码配对或管理设备`
                : "手机无线遥控与提词器（扫码即控）"
            }
            className="canto-capsule inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[10px] text-[var(--canto-ink-secondary)] transition-all hover:scale-[1.03] hover:text-[var(--canto-ink)]"
          >
            {remoteOnlineCount > 0 ? (
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
            ) : (
              <Smartphone className="h-3 w-3 text-[var(--canto-accent)]" />
            )}
            <span className="tracking-[0.04em]">
              {remoteOnlineCount > 0 ? `遥控 ${remoteOnlineCount}` : "遥控"}
            </span>
          </button>
        )}

        {/* Hotkey Lock / Auto Game Avoidance Pill (visible whenever locked or global hotkeys are active) */}
        {onToggleHotkeyLock &&
          (hotkeyStatus?.effective_locked ||
            hotkeyStatus?.manual_locked ||
            (hasGlobalHotkeys && hotkeyStatus?.global_enabled)) && (
            <button
              type="button"
              onClick={onToggleHotkeyLock}
              title={
                hotkeyStatus?.manual_locked
                  ? `快捷键已手动锁定，普通全局热键已归还给游戏（点击或按 ${hotkeyLockShortcut || "快捷键锁"} 解锁）`
                  : hotkeyStatus?.auto_locked_app && !hotkeyStatus?.auto_lock_bypassed
                  ? `已自动避让「${hotkeyStatus.auto_locked_app}」，点击临时放行`
                  : `点击一键锁定快捷键防打游戏误触${hotkeyLockShortcut ? `（${hotkeyLockShortcut}）` : ""}`
              }
              className={`canto-capsule inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[10px] font-medium transition-all hover:scale-[1.03] ${
                hotkeyStatus?.manual_locked
                  ? "border border-amber-400/55 bg-amber-500/20 text-amber-200"
                  : hotkeyStatus?.auto_locked_app && !hotkeyStatus?.auto_lock_bypassed
                  ? "border border-sky-400/50 bg-sky-500/18 text-sky-200"
                  : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
              }`}
            >
              {hotkeyStatus?.manual_locked ? (
                <>
                  <Lock className="h-3 w-3 text-amber-300" />
                  <span>热键已锁</span>
                </>
              ) : hotkeyStatus?.auto_locked_app && !hotkeyStatus?.auto_lock_bypassed ? (
                <>
                  <Gamepad2 className="h-3 w-3 text-sky-300" />
                  <span>游戏避让</span>
                </>
              ) : (
                <>
                  <Unlock className="h-3 w-3 text-emerald-400" />
                  <span>热键</span>
                </>
              )}
            </button>
          )}

        {/* Beginner Tutorial Trigger (`? 教程`) */}
        {onOpenTutorial && (
          <button
            type="button"
            onClick={onOpenTutorial}
            title="打开歌匣新手上手指南（10 课高清动图教程）"
            className="canto-capsule relative inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[10px] text-[var(--canto-ink-secondary)] transition-all hover:scale-[1.03] hover:text-[var(--canto-ink)]"
          >
            <BookOpen className="h-3 w-3 text-[var(--canto-accent)]" />
            <span className="tracking-[0.04em]">教程</span>
            {showTutorialDot && (
              <span
                aria-hidden="true"
                className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-[var(--canto-accent)] shadow-[0_0_8px_var(--canto-accent)]"
              />
            )}
          </button>
        )}

        {/* Command Palette Trigger */}
        <button
          type="button"
          onClick={(e) => {
            armOriginMorph(e.currentTarget);
            onOpenCommandPalette();
          }}
          title={
            commandPaletteShortcut
              ? `全局散景指挥舱 (${commandPaletteShortcut})`
              : "全局散景指挥舱"
          }
          className="canto-capsule inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[10px] text-[var(--canto-ink-secondary)] transition-all hover:scale-[1.03] hover:text-[var(--canto-ink)]"
        >
          <Command className="h-3 w-3 text-[var(--canto-accent)]" />
          <span className="canto-mono tracking-[0.06em]">
            {commandPaletteShortcut ? commandPaletteShortcut.replace(/\+/g, " ") : "命令"}
          </span>
        </button>

        {/* Update Beacon (subtle icon when idle, vivid pill when available/ready) */}
        <button
          type="button"
          onClick={onCheckUpdate}
          disabled={checkingUpdate}
          title={
            updateReady
              ? "新版本已校验就绪，点击安装"
              : updateDownloading
              ? `正在下载更新 (${lastUpdate?.percent ?? 0}%)`
              : hasUpdate
              ? `发现新版本 v${lastUpdate?.latest_version}`
              : "检查更新"
          }
          className={`canto-capsule inline-flex h-7 items-center justify-center rounded-full transition-all hover:scale-[1.05] ${
            updateReady || updateDownloading || hasUpdate ? "gap-1 px-2.5 text-[10px]" : "w-7"
          } ${
            updateReady
              ? "text-emerald-400"
              : hasUpdate || updateDownloading
              ? "text-[var(--canto-accent)]"
              : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
          }`}
        >
          {checkingUpdate || updateDownloading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : updateReady ? (
            <CheckCircle2 className="h-3.5 w-3.5" />
          ) : (
            <ArrowUpCircle className="h-3.5 w-3.5" />
          )}
          {updateReady && <span className="canto-mono font-semibold">可安装</span>}
          {!updateReady && updateDownloading && (
            <span className="canto-mono">{lastUpdate?.percent ?? 0}%</span>
          )}
          {!updateReady && !updateDownloading && hasUpdate && (
            <span className="canto-mono">v{lastUpdate?.latest_version}</span>
          )}
        </button>

        {/* Native Tauri Frameless Window Controls */}
        {inTauri && (
          <div className="canto-capsule ml-1 flex h-7 items-center overflow-hidden rounded-full px-1">
            <button
              type="button"
              onClick={() => handleWindowAction("minimize")}
              title="最小化"
              className="flex h-6 w-7 items-center justify-center rounded-full text-[var(--canto-ink-secondary)] transition-colors hover:bg-[var(--canto-surface-hover)] hover:text-[var(--canto-ink)]"
            >
              <Minus className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => handleWindowAction("toggleMaximize")}
              title={isMaximized ? "还原窗口" : "最大化"}
              className="flex h-6 w-7 items-center justify-center rounded-full text-[var(--canto-ink-secondary)] transition-colors hover:bg-[var(--canto-surface-hover)] hover:text-[var(--canto-ink)]"
            >
              {isMaximized ? (
                <Minimize2 className="h-2.5 w-2.5" />
              ) : (
                <Square className="h-2.5 w-2.5" />
              )}
            </button>
            <button
              type="button"
              onClick={() => handleWindowAction("close")}
              title="关闭（最小化到托盘）"
              className="flex h-6 w-7 items-center justify-center rounded-full text-[var(--canto-ink-secondary)] transition-colors hover:bg-[var(--canto-on-air)] hover:text-white"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        )}
      </div>
    </>
  );
};
