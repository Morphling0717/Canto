import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Disc3,
  Library,
  Lightbulb,
  LightbulbOff,
  Loader2,
  LogOut,
  Maximize2,
  Moon,
  QrCode,
  Search,
  SlidersHorizontal,
  Sun,
  Wifi,
  WifiOff,
} from "lucide-react";
import { applyStagePaletteToDocument } from "../theme/stageTheme";
import { useRemoteSession } from "../remote/useRemoteSession";
import { ScreenWakeLockController, type WakeLockMode } from "../remote/wakeLock";
import { RemoteStageTab } from "../components/remote/RemoteStageTab";
import { RemoteSearchTab } from "../components/remote/RemoteSearchTab";
import { RemoteArchiveTab } from "../components/remote/RemoteArchiveTab";
import { RemoteDarkroomTab } from "../components/remote/RemoteDarkroomTab";
import { RemoteTeleprompterView } from "../components/remote/RemoteTeleprompterView";

type RemoteTabId = "stage" | "search" | "archive" | "darkroom";
type ThemeMode = "nocturne" | "playbill";

const THEME_STORAGE_KEY = "canto_remote_theme_v1";

function loadInitialTheme(): ThemeMode {
  try {
    return window.localStorage.getItem(THEME_STORAGE_KEY) === "playbill"
      ? "playbill"
      : "nocturne";
  } catch {
    return "nocturne";
  }
}

export const MobileRemoteApp: React.FC = () => {
  const {
    session,
    status,
    snapshot,
    pairError,
    revokedNotice,
    toast,
    rttMs,
    serverClockOffsetMs,
    sendCmd,
    remoteFetch,
    refreshSnapshot,
    patchSnapshot,
    pairWithCode,
    disconnectAndUnpair,
    triggerSyncBurst,
    pushLocalToast,
  } = useRemoteSession();

  const [activeTab, setActiveTab] = useState<RemoteTabId>("stage");
  const [theme, setTheme] = useState<ThemeMode>(loadInitialTheme);
  const [teleprompterOpen, setTeleprompterOpen] = useState(false);
  const [wakeLockMode, setWakeLockMode] = useState<WakeLockMode>("off");
  const [isCompactLandscape, setIsCompactLandscape] = useState(false);
  const [manualCode, setManualCode] = useState("");
  const [manualDeviceName, setManualDeviceName] = useState("");
  const [confirmUnpair, setConfirmUnpair] = useState(false);

  const wakeCtrlRef = useRef<ScreenWakeLockController | null>(null);

  useEffect(() => {
    const ctrl = new ScreenWakeLockController((mode) => setWakeLockMode(mode));
    wakeCtrlRef.current = ctrl;
    return () => {
      ctrl.destroy();
      wakeCtrlRef.current = null;
    };
  }, []);

  useEffect(() => {
    const palette = applyStagePaletteToDocument(theme, "signature");
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute("content", palette.bg);
    }
  }, [theme]);

  useEffect(() => {
    const checkOrientation = () => {
      setIsCompactLandscape(window.innerWidth > window.innerHeight && window.innerHeight <= 520);
    };
    checkOrientation();
    window.addEventListener("resize", checkOrientation);
    window.addEventListener("orientationchange", checkOrientation);
    return () => {
      window.removeEventListener("resize", checkOrientation);
      window.removeEventListener("orientationchange", checkOrientation);
    };
  }, []);

  const toggleWakeLock = useCallback(async () => {
    const ctrl = wakeCtrlRef.current;
    if (!ctrl) return;
    if (ctrl.isDesired()) {
      await ctrl.disable();
      pushLocalToast("info", "已关闭屏幕常亮");
    } else {
      const mode = await ctrl.enable();
      if (mode === "unsupported") {
        pushLocalToast(
          "warning",
          "当前浏览器限制自动常亮",
          "建议在手机设置中适当延长自动息屏时间",
        );
      } else {
        pushLocalToast("success", "屏幕常亮已开启");
      }
    }
  }, [pushLocalToast]);

  const openTeleprompter = useCallback(() => {
    setTeleprompterOpen(true);
    const ctrl = wakeCtrlRef.current;
    if (ctrl && !ctrl.isDesired()) {
      void ctrl.enable();
    }
  }, []);

  const handleManualPair = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualCode.trim()) return;
    const ok = await pairWithCode(manualCode, manualDeviceName);
    if (ok) {
      setManualCode("");
    }
  };

  // Unpaired / Pairing / Revoked Screen
  if (!session || status === "unpaired" || status === "revoked") {
    return (
      <div
        className="canto-deck flex h-[100dvh] flex-col items-center justify-center overflow-y-auto bg-[var(--canto-bg)] px-6 py-8 text-[var(--canto-ink-primary)]"
        style={{
          paddingTop: "max(2rem, env(safe-area-inset-top))",
          paddingBottom: "max(2rem, env(safe-area-inset-bottom))",
        }}
      >
        <div className="w-full max-w-sm rounded-[28px] border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] p-6 shadow-2xl">
          <div className="flex flex-col items-center text-center">
            <img
              src="/canto-mark.svg"
              alt="歌匣 Canto"
              className="h-14 w-14 rounded-2xl shadow-md"
            />
            <h1 className="mt-3 text-[20px] font-bold tracking-tight">歌匣 · Canto 遥控台</h1>
            <p className="mt-1 text-[12px] text-[var(--canto-ink-muted)]">
              局域网无线导播台 &amp; 低延迟无线提词器
            </p>
          </div>

          {revokedNotice && (
            <div className="mt-4 flex items-start gap-2.5 rounded-2xl border border-rose-400/45 bg-rose-500/12 p-3 text-[12px] text-rose-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <div className="leading-relaxed">{revokedNotice}</div>
            </div>
          )}

          {pairError && (
            <div className="mt-4 rounded-2xl border border-amber-400/40 bg-amber-500/12 px-3.5 py-2.5 text-[12px] text-amber-200">
              {pairError}
            </div>
          )}

          {status === "pairing" ? (
            <div className="flex flex-col items-center py-10">
              <Loader2 className="h-7 w-7 animate-spin text-[var(--canto-accent)]" />
              <p className="mt-3 text-[13px] text-[var(--canto-ink-secondary)]">
                正在与桌面端握手验证配对码...
              </p>
            </div>
          ) : (
            <form onSubmit={(e) => void handleManualPair(e)} className="mt-5 flex flex-col gap-3">
              <div>
                <label className="mb-1.5 block text-[11px] font-medium text-[var(--canto-ink-secondary)]">
                  一次性配对码（扫码会自动填充）
                </label>
                <input
                  type="text"
                  value={manualCode}
                  onChange={(e) => setManualCode(e.target.value)}
                  placeholder="输入桌面端配对链接中的 pair 参数"
                  autoCapitalize="none"
                  autoCorrect="off"
                  className="canto-mono h-11 w-full rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] px-3.5 text-[14px] text-[var(--canto-ink-primary)] placeholder:text-[var(--canto-ink-muted)] focus:border-[var(--canto-accent)] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-[11px] font-medium text-[var(--canto-ink-secondary)]">
                  本机显示名称（可选）
                </label>
                <input
                  type="text"
                  value={manualDeviceName}
                  onChange={(e) => setManualDeviceName(e.target.value)}
                  placeholder="例如：主唱 iPhone / 提词 iPad"
                  maxLength={32}
                  className="h-11 w-full rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] px-3.5 text-[13px] text-[var(--canto-ink-primary)] placeholder:text-[var(--canto-ink-muted)] focus:border-[var(--canto-accent)] focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={!manualCode.trim()}
                className="mt-1 flex h-11 items-center justify-center gap-2 rounded-2xl bg-[var(--canto-accent)] text-[14px] font-semibold text-[#090b0e] transition active:scale-[0.98] disabled:opacity-45"
              >
                <QrCode className="h-4 w-4" />
                <span>配对接入剧场</span>
              </button>
            </form>
          )}

          <div className="mt-5 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)]/70 p-3 text-[11px] leading-relaxed text-[var(--canto-ink-muted)]">
            <p className="font-medium text-[var(--canto-ink-secondary)]">如何重新扫码配对？</p>
            <p className="mt-1">
              在电脑端 歌匣 · Canto 右上角点击「遥控」，用手机相机扫描二维码即可一步配对，后续重启自动免扫码重连。
            </p>
          </div>
        </div>
      </div>
    );
  }

  const isConnected = status === "connected";
  const wakeActive = wakeLockMode === "native" || wakeLockMode === "canvas_stream";

  return (
    <div className="canto-deck relative flex h-[100dvh] flex-col overflow-hidden bg-[var(--canto-bg)] text-[var(--canto-ink-primary)]">
      {/* Transient Toast Pill */}
      {toast && (
        <div
          className="pointer-events-none fixed left-1/2 z-40 w-[calc(100%-2rem)] max-w-sm -translate-x-1/2"
          style={{ top: "calc(env(safe-area-inset-top) + 3.6rem)" }}
        >
          <div className="rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)]/95 px-3.5 py-2.5 text-center shadow-xl backdrop-blur-xl">
            <p className="text-[12px] font-semibold text-[var(--canto-ink-primary)]">
              {toast.title}
            </p>
            {toast.detail && (
              <p className="mt-0.5 truncate text-[11px] text-[var(--canto-ink-secondary)]">
                {toast.detail}
              </p>
            )}
          </div>
        </div>
      )}

      {/* Compact Safe-Area Header */}
      <header
        className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--canto-hairline)] bg-[var(--canto-surface-1)]/90 px-4 pb-2.5 backdrop-blur-xl"
        style={{ paddingTop: "max(0.65rem, env(safe-area-inset-top))" }}
      >
        <div className="flex min-w-0 items-center gap-2">
          <img src="/canto-mark.svg" alt="" className="h-7 w-7 shrink-0 rounded-lg" />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-[13px] font-bold tracking-tight">歌匣遥控</span>
              <span
                className={`canto-mono inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[9px] font-medium ${
                  isConnected
                    ? "bg-emerald-500/15 text-emerald-400"
                    : "bg-amber-500/15 text-amber-300"
                }`}
              >
                {isConnected ? (
                  <>
                    <Wifi className="h-2.5 w-2.5" />
                    {rttMs !== null ? `${rttMs}ms` : "在线"}
                  </>
                ) : (
                  <>
                    <WifiOff className="h-2.5 w-2.5" />
                    重连中
                  </>
                )}
              </span>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => void toggleWakeLock()}
            aria-label="切换屏幕常亮"
            title={wakeActive ? "屏幕常亮已开启" : "开启屏幕常亮"}
            className={`flex h-8 w-8 items-center justify-center rounded-xl border transition ${
              wakeActive
                ? "border-amber-400/50 bg-amber-500/15 text-amber-300"
                : "border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] text-[var(--canto-ink-secondary)]"
            }`}
          >
            {wakeActive ? <Lightbulb className="h-4 w-4" /> : <LightbulbOff className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={openTeleprompter}
            aria-label="打开全屏无线提词台"
            title="无线提词台"
            className="flex h-8 items-center gap-1 rounded-xl border border-[var(--canto-accent)]/45 bg-[var(--canto-accent)]/12 px-2.5 text-[11px] font-semibold text-[var(--canto-accent)] transition active:scale-95"
          >
            <Maximize2 className="h-3.5 w-3.5" />
            <span>提词</span>
          </button>

          <button
            type="button"
            onClick={() => setTheme((t) => (t === "nocturne" ? "playbill" : "nocturne"))}
            aria-label="切换明暗主题"
            className="flex h-8 w-8 items-center justify-center rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] text-[var(--canto-ink-secondary)]"
          >
            {theme === "nocturne" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          {confirmUnpair ? (
            <button
              type="button"
              onClick={() => {
                setConfirmUnpair(false);
                void disconnectAndUnpair();
              }}
              className="rounded-xl bg-rose-500 px-2.5 py-1.5 text-[11px] font-semibold text-white"
            >
              确认解绑
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setConfirmUnpair(true);
                window.setTimeout(() => setConfirmUnpair(false), 3500);
              }}
              aria-label="解除配对"
              title="解除本机配对"
              className="flex h-8 w-8 items-center justify-center rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] text-[var(--canto-ink-muted)]"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </header>

      {/* Optional Landscape Teleprompter Quick-Launch Banner */}
      {isCompactLandscape && snapshot && !teleprompterOpen && (
        <button
          type="button"
          onClick={openTeleprompter}
          className="flex shrink-0 items-center justify-center gap-2 border-b border-[var(--canto-accent)]/30 bg-[var(--canto-accent)]/15 px-4 py-2 text-[12px] font-semibold text-[var(--canto-accent)]"
        >
          <Maximize2 className="h-3.5 w-3.5" />
          <span>检测到横屏姿态 · 点击一键展开无线提词台</span>
        </button>
      )}

      {/* Main Scrollable Viewport */}
      <main className="flex-1 overflow-y-auto overscroll-contain">
        {!snapshot ? (
          <div className="flex h-full flex-col items-center justify-center px-6 text-center text-[var(--canto-ink-muted)]">
            <Loader2 className="mb-3 h-7 w-7 animate-spin text-[var(--canto-accent)]" />
            <p className="text-[13px] font-medium text-[var(--canto-ink-secondary)]">
              {isConnected ? "正在同步歌匣舞台快照..." : "正在连接歌匣主机..."}
            </p>
            <p className="mt-1 text-[11px]">请确保手机与电脑处于同一局域网 Wi-Fi</p>
          </div>
        ) : (
          <div className="mx-auto w-full max-w-xl">
            {activeTab === "stage" && (
              <RemoteStageTab
                snapshot={snapshot}
                serverClockOffsetMs={serverClockOffsetMs}
                rttMs={rttMs}
                sendCmd={sendCmd}
                remoteFetch={remoteFetch}
                refreshSnapshot={refreshSnapshot}
                patchSnapshot={patchSnapshot}
                onToast={pushLocalToast}
                onOpenTeleprompter={openTeleprompter}
              />
            )}
            {activeTab === "search" && (
              <RemoteSearchTab
                snapshot={snapshot}
                remoteFetch={remoteFetch}
                refreshSnapshot={refreshSnapshot}
                onToast={pushLocalToast}
              />
            )}
            {activeTab === "archive" && (
              <RemoteArchiveTab
                snapshot={snapshot}
                sendCmd={sendCmd}
                remoteFetch={remoteFetch}
                refreshSnapshot={refreshSnapshot}
                patchSnapshot={patchSnapshot}
                onToast={pushLocalToast}
              />
            )}
            {activeTab === "darkroom" && (
              <RemoteDarkroomTab
                snapshot={snapshot}
                sendCmd={sendCmd}
                remoteFetch={remoteFetch}
                refreshSnapshot={refreshSnapshot}
                patchSnapshot={patchSnapshot}
                onToast={pushLocalToast}
              />
            )}
          </div>
        )}
      </main>

      {/* Safe-Area Bottom Navigation Dock (1:1 aligned with Desktop 01-04) */}
      <nav
        className="grid shrink-0 grid-cols-4 border-t border-[var(--canto-hairline)] bg-[var(--canto-surface-1)]/95 px-2 pt-1.5 backdrop-blur-xl"
        style={{ paddingBottom: "max(0.5rem, env(safe-area-inset-bottom))" }}
      >
        {(
          [
            {
              id: "stage",
              label: "01 台前",
              icon: <Disc3 className="h-5 w-5" />,
              badge: snapshot?.queue.length ?? 0,
            },
            { id: "search", label: "02 点播", icon: <Search className="h-5 w-5" /> },
            { id: "archive", label: "03 曲目册", icon: <Library className="h-5 w-5" /> },
            { id: "darkroom", label: "04 放映室", icon: <SlidersHorizontal className="h-5 w-5" /> },
          ] as { id: RemoteTabId; label: string; icon: React.ReactNode; badge?: number }[]
        ).map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`relative flex flex-col items-center justify-center gap-0.5 rounded-2xl py-1.5 transition ${
                active ? "text-[var(--canto-accent)]" : "text-[var(--canto-ink-muted)]"
              }`}
            >
              <div className="relative">
                {tab.icon}
                {tab.badge && tab.badge > 0 ? (
                  <span className="canto-mono absolute -right-2.5 -top-1 min-w-[16px] rounded-full bg-[var(--canto-accent)] px-1 text-center text-[9px] font-bold text-[#090b0e]">
                    {tab.badge > 99 ? "99+" : tab.badge}
                  </span>
                ) : null}
              </div>
              <span className="text-[10px] font-medium">{tab.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Fullscreen Wireless Teleprompter Overlay */}
      {teleprompterOpen && snapshot && (
        <RemoteTeleprompterView
          snapshot={snapshot}
          serverClockOffsetMs={serverClockOffsetMs}
          rttMs={rttMs}
          wakeLockMode={wakeLockMode}
          onToggleWakeLock={() => void toggleWakeLock()}
          onTriggerSync={triggerSyncBurst}
          sendCmd={sendCmd}
          onClose={() => setTeleprompterOpen(false)}
        />
      )}
    </div>
  );
};
