import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Disc3,
  Leaf,
  Library,
  Lightbulb,
  LightbulbOff,
  Loader2,
  LogOut,
  Maximize2,
  Moon,
  Pause,
  Play,
  QrCode,
  Search,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Wifi,
  WifiOff,
} from "lucide-react";
import { applyStagePaletteToDocument } from "../theme/stageTheme";
import { extractCoverPalette } from "../utils/coverColor";
import { resolveRemoteCoverUrl, useRemoteSession } from "../remote/useRemoteSession";
import { useRemoteSpectrum } from "../remote/useRemoteSpectrum";
import { hapticTick, runInkWaveTransition } from "../remote/remotePhysics";
import { ScreenWakeLockController, type WakeLockMode } from "../remote/wakeLock";
import { RemoteLivingBackdrop } from "../components/remote/RemoteLivingBackdrop";
import {
  RemoteFlightOverlay,
  type CoverFlightRequest,
} from "../components/remote/RemoteFlightOverlay";
import { RemoteStageTab } from "../components/remote/RemoteStageTab";
import { RemoteSearchTab } from "../components/remote/RemoteSearchTab";
import { RemoteArchiveTab } from "../components/remote/RemoteArchiveTab";
import { RemoteDarkroomTab } from "../components/remote/RemoteDarkroomTab";
import { RemoteTeleprompterView } from "../components/remote/RemoteTeleprompterView";

type RemoteTabId = "stage" | "search" | "archive" | "darkroom";
type ThemeMode = "nocturne" | "playbill";

const THEME_STORAGE_KEY = "canto_remote_theme_v1";
const ECO_STORAGE_KEY = "canto_remote_eco_mode_v1";
const TAB_ORDER: RemoteTabId[] = ["stage", "search", "archive", "darkroom"];

function loadInitialTheme(): ThemeMode {
  try {
    return window.localStorage.getItem(THEME_STORAGE_KEY) === "playbill"
      ? "playbill"
      : "nocturne";
  } catch {
    return "nocturne";
  }
}

function loadInitialEcoMode(): boolean {
  try {
    return window.localStorage.getItem(ECO_STORAGE_KEY) === "1";
  } catch {
    return false;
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
  const [tabDirection, setTabDirection] = useState<1 | -1>(1);
  const [theme, setTheme] = useState<ThemeMode>(loadInitialTheme);
  const [ecoMode, setEcoMode] = useState<boolean>(loadInitialEcoMode);
  const [coverPrimaryHex, setCoverPrimaryHex] = useState<string | null>(null);
  const [teleprompterOpen, setTeleprompterOpen] = useState(false);
  const [wakeLockMode, setWakeLockMode] = useState<WakeLockMode>("off");
  const [isCompactLandscape, setIsCompactLandscape] = useState(false);
  const [manualCode, setManualCode] = useState("");
  const [manualDeviceName, setManualDeviceName] = useState("");
  const [confirmUnpair, setConfirmUnpair] = useState(false);
  const [flights, setFlights] = useState<CoverFlightRequest[]>([]);
  const [dockRecoilKey, setDockRecoilKey] = useState(0);
  const flightSeqRef = useRef(1);

  const wakeCtrlRef = useRef<ScreenWakeLockController | null>(null);
  const isConnected = status === "connected";

  // Foreground-only 24fps Rust `/ws/spectrum` feed (0 React re-renders, off in Eco mode)
  const spectrumFeed = useRemoteSpectrum(!ecoMode && isConnected);

  // Resolve currently playing stage metadata for living OKLab lighting & mini tape strip
  const stageOut = snapshot?.stage_output ?? null;
  const np = snapshot?.now_playing ?? null;
  const isExternalActive = Boolean(stageOut && stageOut.source !== "internal");
  const activeCoverRaw = isExternalActive ? stageOut?.cover_url : np?.item.media.cover.url;
  const activeCoverUrl = resolveRemoteCoverUrl(activeCoverRaw);
  const activePlaying = isExternalActive
    ? stageOut?.status === "playing"
    : snapshot?.status === "playing";
  const activeTitle = isExternalActive
    ? stageOut?.title || ""
    : np?.item.media.title || "";
  const activeLyricSnippet = isExternalActive
    ? stageOut?.lyric_now?.now?.text || ""
    : np?.lyric_now?.now?.text || "";

  useEffect(() => {
    const ctrl = new ScreenWakeLockController((mode) => setWakeLockMode(mode));
    wakeCtrlRef.current = ctrl;
    return () => {
      ctrl.destroy();
      wakeCtrlRef.current = null;
    };
  }, []);

  // Extract live OKLab chroma from album artwork whenever track changes (skipped in Eco mode)
  useEffect(() => {
    if (ecoMode || !activeCoverRaw) {
      setCoverPrimaryHex(null);
      return;
    }
    let cancelled = false;
    void extractCoverPalette(activeCoverRaw).then((pal) => {
      if (!cancelled) {
        setCoverPrimaryHex(pal?.primary ?? null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeCoverRaw, ecoMode]);

  // Apply unified Canto Nocturne / Playbill + OKLab Cover palette to document root
  useEffect(() => {
    document.documentElement.dataset.cantoEco = ecoMode ? "true" : "false";
    const accentMode = !ecoMode && coverPrimaryHex ? "cover" : "signature";
    const palette = applyStagePaletteToDocument(
      theme,
      accentMode,
      !ecoMode ? coverPrimaryHex : null,
    );
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
      window.localStorage.setItem(ECO_STORAGE_KEY, ecoMode ? "1" : "0");
    } catch {
      // ignore
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute("content", palette.bg);
    }
  }, [theme, ecoMode, coverPrimaryHex]);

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

  const switchTab = useCallback(
    (next: RemoteTabId) => {
      if (next === activeTab) return;
      hapticTick();
      const prevIdx = TAB_ORDER.indexOf(activeTab);
      const nextIdx = TAB_ORDER.indexOf(next);
      setTabDirection(nextIdx >= prevIdx ? 1 : -1);
      setActiveTab(next);
    },
    [activeTab],
  );

  const toggleEcoMode = useCallback(() => {
    hapticTick();
    setEcoMode((prev) => {
      const next = !prev;
      pushLocalToast(
        "info",
        next ? "省电静默档已开启" : "完整动态与实时频谱已开启",
        next ? "已关闭背景光晕并断开实时频谱流" : "恢复 OKLab 活体光晕与 24fps 立体声 VU 频谱",
      );
      return next;
    });
  }, [pushLocalToast]);

  const handleToggleTheme = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      hapticTick();
      const next: ThemeMode = theme === "nocturne" ? "playbill" : "nocturne";
      runInkWaveTransition(e.clientX, e.clientY, ecoMode, () => {
        setTheme(next);
      });
    },
    [theme, ecoMode],
  );

  const toggleWakeLock = useCallback(async () => {
    const ctrl = wakeCtrlRef.current;
    if (!ctrl) return;
    hapticTick();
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

  const launchCoverFlight = useCallback(
    (
      originEl: HTMLElement | null,
      coverUrl: string | null,
      title: string,
      kind: "queue" | "play",
    ) => {
      if (ecoMode) {
        setDockRecoilKey((k) => k + 1);
        return;
      }
      const rect = originEl?.getBoundingClientRect();
      const startX = rect ? rect.left + rect.width / 2 : window.innerWidth * 0.72;
      const startY = rect ? rect.top + rect.height / 2 : window.innerHeight * 0.48;
      const id = flightSeqRef.current++;
      setFlights((prev) => [...prev.slice(-4), { id, coverUrl, title, startX, startY, kind }]);
    },
    [ecoMode],
  );

  const handleFlightComplete = useCallback((id: number) => {
    setFlights((prev) => prev.filter((f) => f.id !== id));
    setDockRecoilKey((k) => k + 1);
  }, []);

  const handleManualPair = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualCode.trim()) return;
    const ok = await pairWithCode(manualCode, manualDeviceName);
    if (ok) {
      setManualCode("");
    }
  };

  const activeTabIndex = useMemo(() => Math.max(0, TAB_ORDER.indexOf(activeTab)), [activeTab]);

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
              局域网无线导播仪 &amp; 低延迟无线提词器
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
                className="mt-1 flex h-11 items-center justify-center gap-2 rounded-2xl bg-[var(--canto-accent)] text-[14px] font-semibold text-[var(--canto-text-on-accent)] transition active:scale-[0.98] disabled:opacity-45"
              >
                <QrCode className="h-4 w-4" />
                <span>配对接入剧场</span>
              </button>
            </form>
          )}

          <div className="mt-5 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)]/70 p-3 text-[11px] leading-relaxed text-[var(--canto-ink-muted)]">
            <p className="font-medium text-[var(--canto-ink-secondary)]">如何重新扫码配对？</p>
            <p className="mt-1">
              在电脑端 歌匣 · Canto 右上角点击「遥控」打开二维码，使用手机相机或浏览器扫码即可免输密码自动配对。
            </p>
          </div>
        </div>
      </div>
    );
  }

  const wakeActive = wakeLockMode === "native" || wakeLockMode === "canvas_stream";
  const showMiniTapeStrip = Boolean(snapshot && activeTab !== "stage" && activeTitle);

  return (
    <div
      className={`canto-deck relative flex h-[100dvh] flex-col overflow-hidden bg-[var(--canto-bg)] text-[var(--canto-ink-primary)] ${
        ecoMode ? "" : "canto-grain"
      }`}
    >
      {/* Living OKLab + Rust Bass-Reactive Stage Backdrop */}
      <RemoteLivingBackdrop
        coverUrl={activeCoverUrl}
        theme={theme}
        isPlaying={Boolean(activePlaying)}
        ecoMode={ecoMode}
        spectrumFeed={spectrumFeed}
      />

      {/* Top Toast Banner */}
      {toast && (
        <div
          className="pointer-events-none fixed left-1/2 top-16 z-40 w-[min(92vw,360px)] -translate-x-1/2 animate-toast-in"
          role="status"
        >
          <div className="rounded-2xl border border-[var(--canto-hairline-strong)] bg-[var(--canto-surface-1)]/92 px-3.5 py-2.5 text-center shadow-2xl backdrop-blur-2xl">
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

      {/* Compact Safe-Area Translucent Header */}
      <header
        className="relative z-20 flex shrink-0 items-center justify-between gap-2 border-b border-[var(--canto-hairline)] bg-[var(--canto-surface-1)]/80 px-3.5 pb-2.5 backdrop-blur-2xl"
        style={{ paddingTop: "max(0.65rem, env(safe-area-inset-top))" }}
      >
        <div className="flex min-w-0 items-center gap-2">
          <img src="/canto-mark.svg" alt="" className="h-7 w-7 shrink-0 rounded-lg shadow-sm" />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-[13px] font-bold tracking-tight">歌匣遥控</span>
              <span
                className={`canto-mono inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[9px] font-medium ${
                  isConnected
                    ? "bg-emerald-500/15 text-emerald-500"
                    : "bg-amber-500/15 text-amber-400"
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

        <div className="flex shrink-0 items-center gap-1">
          {/* Eco / Full Kinetic Mode Toggle */}
          <button
            type="button"
            onClick={toggleEcoMode}
            aria-label={ecoMode ? "关闭省电静默档" : "开启省电静默档"}
            title={ecoMode ? "省电静默档（已关光晕与频谱）" : "完整动态与实时频谱"}
            className={`flex h-8 w-8 items-center justify-center rounded-xl border transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--canto-accent)]/55 active:scale-90 ${
              ecoMode
                ? "border-emerald-400/50 bg-emerald-500/15 text-emerald-400"
                : "border-[var(--canto-hairline)] bg-[var(--canto-surface-2)]/85 text-[var(--canto-accent)]"
            }`}
          >
            {ecoMode ? <Leaf className="h-3.5 w-3.5" /> : <Sparkles className="h-3.5 w-3.5" />}
          </button>

          {/* Screen WakeLock Toggle */}
          <button
            type="button"
            onClick={() => void toggleWakeLock()}
            aria-label="切换屏幕常亮"
            title={wakeActive ? "屏幕常亮已开启" : "开启屏幕常亮"}
            className={`flex h-8 w-8 items-center justify-center rounded-xl border transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--canto-accent)]/55 active:scale-90 ${
              wakeActive
                ? "border-amber-400/50 bg-amber-500/15 text-amber-400"
                : "border-[var(--canto-hairline)] bg-[var(--canto-surface-2)]/85 text-[var(--canto-ink-secondary)]"
            }`}
          >
            {wakeActive ? <Lightbulb className="h-3.5 w-3.5" /> : <LightbulbOff className="h-3.5 w-3.5" />}
          </button>

          {/* Fullscreen Wireless Teleprompter Pill */}
          <button
            type="button"
            onClick={openTeleprompter}
            aria-label="打开全屏无线提词台"
            title="无线提词台"
            className="flex h-8 items-center gap-1 rounded-xl border border-[var(--canto-accent)]/45 bg-[var(--canto-accent)]/14 px-2.5 text-[11px] font-semibold text-[var(--canto-accent)] transition active:scale-95"
          >
            <Maximize2 className="h-3.5 w-3.5" />
            <span>提词</span>
          </button>

          {/* Radial Ink-Wave Light/Dark Theme Toggle */}
          <button
            type="button"
            onClick={handleToggleTheme}
            aria-label="切换明暗主题"
            className="flex h-8 w-8 items-center justify-center rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)]/85 text-[var(--canto-ink-secondary)] transition active:scale-90"
          >
            {theme === "nocturne" ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </button>

          {/* Unpair */}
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
              className="flex h-8 w-8 items-center justify-center rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)]/85 text-[var(--canto-ink-muted)] transition active:scale-90"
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
          className="relative z-20 flex shrink-0 items-center justify-center gap-2 border-b border-[var(--canto-accent)]/30 bg-[var(--canto-accent)]/15 px-4 py-2 text-[12px] font-semibold text-[var(--canto-accent)]"
        >
          <Maximize2 className="h-3.5 w-3.5" />
          <span>检测到横屏姿态 · 点击一键展开无线提词台</span>
        </button>
      )}

      {/* Main Scrollable Viewport */}
      <main className="relative z-10 flex-1 overflow-y-auto overscroll-contain">
        {!snapshot ? (
          <div className="flex h-full flex-col items-center justify-center px-6 text-center text-[var(--canto-ink-muted)]">
            <Loader2 className="mb-3 h-7 w-7 animate-spin text-[var(--canto-accent)]" />
            <p className="text-[13px] font-medium text-[var(--canto-ink-secondary)]">
              {isConnected ? "正在同步歌匣舞台快照..." : "正在连接歌匣主机..."}
            </p>
            <p className="mt-1 text-[11px]">请确保手机与电脑处于同一局域网 Wi-Fi</p>
          </div>
        ) : (
          <div
            key={activeTab}
            className={`mx-auto w-full max-w-xl ${
              activeTab === "stage" ? "" : showMiniTapeStrip ? "pb-40" : "pb-28"
            } ${
              ecoMode
                ? ""
                : tabDirection > 0
                  ? "canto-tab-enter-right"
                  : "canto-tab-enter-left"
            }`}
          >
            {activeTab === "stage" && (
              <RemoteStageTab
                snapshot={snapshot}
                serverClockOffsetMs={serverClockOffsetMs}
                rttMs={rttMs}
                spectrumFeed={spectrumFeed}
                ecoMode={ecoMode}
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
                ecoMode={ecoMode}
                remoteFetch={remoteFetch}
                refreshSnapshot={refreshSnapshot}
                onLaunchFlight={launchCoverFlight}
                onToast={pushLocalToast}
              />
            )}
            {activeTab === "archive" && (
              <RemoteArchiveTab
                snapshot={snapshot}
                ecoMode={ecoMode}
                sendCmd={sendCmd}
                remoteFetch={remoteFetch}
                refreshSnapshot={refreshSnapshot}
                patchSnapshot={patchSnapshot}
                onLaunchFlight={launchCoverFlight}
                onToast={pushLocalToast}
              />
            )}
            {activeTab === "darkroom" && (
              <RemoteDarkroomTab
                snapshot={snapshot}
                spectrumFeed={spectrumFeed}
                ecoMode={ecoMode}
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

      {/* Floating Frosted Glass Instrument Dock + Global Mini Tape Strip */}
      <div
        className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex flex-col items-center gap-2 px-3"
        style={{ paddingBottom: "max(0.65rem, env(safe-area-inset-bottom))" }}
      >
        {/* Global Persistent Mini Now-Playing Tape Strip (visible on 02 / 03 / 04) */}
        {showMiniTapeStrip && (
          <div className="pointer-events-auto flex w-full max-w-xl items-center gap-2.5 rounded-2xl border border-[var(--canto-hairline-strong)] bg-[var(--canto-surface-1)]/88 px-2.5 py-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.34)] backdrop-blur-2xl">
            <button
              type="button"
              onClick={() => switchTab("stage")}
              className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
            >
              <div className="relative h-8 w-8 shrink-0 overflow-hidden rounded-full border border-[var(--canto-accent)]/60 bg-[var(--canto-surface-2)]">
                {activeCoverUrl ? (
                  <img
                    src={activeCoverUrl}
                    alt=""
                    className={`h-full w-full object-cover ${
                      activePlaying && !ecoMode ? "canto-turntable-spin" : ""
                    }`}
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-[var(--canto-accent)]">
                    <Disc3 className={`h-4 w-4 ${activePlaying && !ecoMode ? "canto-turntable-spin" : ""}`} />
                  </div>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[12px] font-semibold leading-tight text-[var(--canto-ink-primary)]">
                  {activeTitle}
                </p>
                <p className="truncate text-[10px] text-[var(--canto-ink-muted)]">
                  {activeLyricSnippet || (activePlaying ? "演出进行中 · 轻点回到台前" : "已暂停")}
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                hapticTick();
                sendCmd({ cmd: "toggle_pause" });
              }}
              aria-label={snapshot?.status === "playing" ? "暂停" : "播放"}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--canto-accent)] text-[var(--canto-text-on-accent)] transition focus:outline-none active:scale-90"
            >
              {snapshot?.status === "playing" ? (
                <Pause className="h-3.5 w-3.5 fill-current" />
              ) : (
                <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />
              )}
            </button>
            <button
              type="button"
              onClick={openTeleprompter}
              aria-label="展开提词台"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] text-[var(--canto-accent)] transition active:scale-90"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Floating Frosted Glass 4-Tab Instrument Dock with Elastic Brass Pill Indicator */}
        <nav className="pointer-events-auto relative grid w-full max-w-xl grid-cols-4 rounded-[24px] border border-[var(--canto-hairline-strong)] bg-[var(--canto-surface-1)]/88 p-1.5 shadow-[0_18px_46px_rgba(0,0,0,0.40)] backdrop-blur-2xl">
          {/* Elastic Sliding Brass Indicator Pill */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute bottom-1.5 left-1.5 top-1.5 w-[calc((100%-0.75rem)/4)] rounded-[18px] border border-[var(--canto-accent)]/35 bg-[var(--canto-accent)]/14 shadow-inner"
            style={{
              transform: `translate3d(${activeTabIndex * 100}%, 0, 0)`,
              transition: ecoMode
                ? "none"
                : "transform 340ms cubic-bezier(0.22, 1.18, 0.36, 1)",
            }}
          />

          {(
            [
              {
                id: "stage",
                label: "01 台前",
                icon: <Disc3 className="h-4.5 w-4.5" />,
                badge: snapshot?.queue.length ?? 0,
              },
              { id: "search", label: "02 点播", icon: <Search className="h-4.5 w-4.5" /> },
              { id: "archive", label: "03 曲目册", icon: <Library className="h-4.5 w-4.5" /> },
              { id: "darkroom", label: "04 放映室", icon: <SlidersHorizontal className="h-4.5 w-4.5" /> },
            ] as { id: RemoteTabId; label: string; icon: React.ReactNode; badge?: number }[]
          ).map((tab) => {
            const active = activeTab === tab.id;
            const isStageTarget = tab.id === "stage";
            return (
              <button
                key={tab.id}
                type="button"
                data-remote-dock-target={isStageTarget ? "stage" : undefined}
                onClick={() => switchTab(tab.id)}
                className={`relative z-10 flex flex-col items-center justify-center gap-0.5 rounded-[18px] py-1.5 transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--canto-accent)]/55 active:scale-95 ${
                  active
                    ? "text-[var(--canto-accent)]"
                    : "text-[var(--canto-ink-muted)]"
                }`}
              >
                <div
                  key={isStageTarget && dockRecoilKey > 0 ? `recoil-${dockRecoilKey}` : tab.id}
                  className={`relative ${
                    isStageTarget && dockRecoilKey > 0 && !ecoMode ? "canto-dock-recoil" : ""
                  }`}
                >
                  {isStageTarget && dockRecoilKey > 0 && !ecoMode && (
                    <span
                      aria-hidden="true"
                      className="canto-dock-ripple pointer-events-none absolute -inset-2 rounded-full border border-[var(--canto-accent)]"
                    />
                  )}
                  {tab.icon}
                  {tab.badge && tab.badge > 0 ? (
                    <span className="canto-mono absolute -right-2.5 -top-1 min-w-[16px] rounded-full bg-[var(--canto-accent)] px-1 text-center text-[9px] font-bold text-[var(--canto-text-on-accent)]">
                      {tab.badge > 99 ? "99+" : tab.badge}
                    </span>
                  ) : null}
                </div>
                <span className="text-[10px] font-semibold tracking-tight">{tab.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Global Cover-to-Dock Parabolic Flight Layer ("抛碟入匣") */}
      <RemoteFlightOverlay
        flights={flights}
        ecoMode={ecoMode}
        onFlightComplete={handleFlightComplete}
      />

      {/* Fullscreen Wireless Teleprompter Overlay */}
      {teleprompterOpen && snapshot && (
        <RemoteTeleprompterView
          snapshot={snapshot}
          serverClockOffsetMs={serverClockOffsetMs}
          rttMs={rttMs}
          wakeLockMode={wakeLockMode}
          spectrumFeed={spectrumFeed}
          ecoMode={ecoMode}
          onToggleWakeLock={() => void toggleWakeLock()}
          onTriggerSync={triggerSyncBurst}
          sendCmd={sendCmd}
          onClose={() => setTeleprompterOpen(false)}
        />
      )}
    </div>
  );
};
