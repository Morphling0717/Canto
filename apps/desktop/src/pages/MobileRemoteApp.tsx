import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Disc3,
  Leaf,
  Library,
  Lightbulb,
  LightbulbOff,
  Loader2,
  LogOut,
  Maximize2,
  MessageSquareText,
  Moon,
  Pause,
  Play,
  QrCode,
  Search,
  Send,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { applyStagePaletteToDocument } from "../theme/stageTheme";
import { extractCoverPalette } from "../utils/coverColor";
import {
  resolveRemoteCoverUrl,
  useRemoteSession,
  type RemoteClockFeed,
  type RemoteDiagSnapshot,
} from "../remote/useRemoteSession";
import { useRemoteSpectrum } from "../remote/useRemoteSpectrum";
import { hapticTick, runInkWaveTransition } from "../remote/remotePhysics";
import { ScreenWakeLockController, type WakeLockMode } from "../remote/wakeLock";
import { RemoteLivingBackdrop } from "../components/remote/RemoteLivingBackdrop";
import type { CoverFlightRequest } from "../components/remote/RemoteFlightOverlay";
import { RemoteFlightOverlay } from "../components/remote/RemoteFlightOverlay";

const RemoteStageTab = React.lazy(() =>
  import("../components/remote/RemoteStageTab").then((m) => ({ default: m.RemoteStageTab })),
);

const RemoteSearchTab = React.lazy(() =>
  import("../components/remote/RemoteSearchTab").then((m) => ({ default: m.RemoteSearchTab })),
);
const RemoteArchiveTab = React.lazy(() =>
  import("../components/remote/RemoteArchiveTab").then((m) => ({ default: m.RemoteArchiveTab })),
);
const RemoteDarkroomTab = React.lazy(() =>
  import("../components/remote/RemoteDarkroomTab").then((m) => ({ default: m.RemoteDarkroomTab })),
);
const RemoteDanmakuTab = React.lazy(() =>
  import("../components/remote/RemoteDanmakuTab").then((m) => ({ default: m.RemoteDanmakuTab })),
);
const RemoteTeleprompterView = React.lazy(() =>
  import("../components/remote/RemoteTeleprompterView").then((m) => ({
    default: m.RemoteTeleprompterView,
  })),
);

type RemoteTabId = "stage" | "search" | "archive" | "danmaku" | "darkroom";
type ThemeMode = "nocturne" | "playbill";

const THEME_STORAGE_KEY = "canto_remote_theme_v1";
const ECO_STORAGE_KEY = "canto_remote_eco_mode_v1";
const TAB_ORDER: RemoteTabId[] = ["stage", "search", "archive", "danmaku", "darkroom"];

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

function loadInitialDiagOpen(): boolean {
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get("diag") === "1";
  } catch {
    return false;
  }
}

interface MiniTapeStripProps {
  title: string;
  initialLyricSnippet: string;
  coverUrl: string;
  isPlaying: boolean;
  isLoading: boolean;
  isExternal: boolean;
  ecoMode: boolean;
  clockFeed: RemoteClockFeed;
  onJumpStage: () => void;
  onTogglePause: () => void;
  onOpenTeleprompter: () => void;
}

/**
 * Isolated persistent Mini Tape Strip shown on tabs 02/03/04.
 * Subscribes to `clockFeed` locally so lyric ticker updates never re-render the root MobileRemoteApp.
 */
const MiniTapeStrip: React.FC<MiniTapeStripProps> = React.memo(
  ({
    title,
    initialLyricSnippet,
    coverUrl,
    isPlaying,
    isLoading,
    isExternal,
    ecoMode,
    clockFeed,
    onJumpStage,
    onTogglePause,
    onOpenTeleprompter,
  }) => {
    const [liveLyric, setLiveLyric] = useState(initialLyricSnippet);
    const [imgFailed, setImgFailed] = useState(false);

    useEffect(() => {
      setLiveLyric(initialLyricSnippet);
    }, [initialLyricSnippet]);

    useEffect(() => {
      setImgFailed(false);
    }, [coverUrl]);

    useEffect(() => {
      return clockFeed.subscribe((tick) => {
        const text = tick.lyricNow?.now?.text?.trim() || "";
        setLiveLyric((prev) => (prev === text ? prev : text));
      });
    }, [clockFeed]);

    const showCover = Boolean(coverUrl && !imgFailed);

    return (
      <div className="pointer-events-auto flex w-full max-w-xl items-center gap-2.5 rounded-2xl border border-[var(--canto-hairline-strong)] bg-[var(--canto-surface-1)]/90 px-2.5 py-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.34)] backdrop-blur-2xl">
        <button
          type="button"
          onClick={onJumpStage}
          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
        >
          <div className="relative h-8 w-8 shrink-0 overflow-hidden rounded-full border border-[var(--canto-accent)]/60 bg-[var(--canto-surface-2)]">
            {showCover ? (
              <img
                src={coverUrl}
                alt=""
                crossOrigin="anonymous"
                referrerPolicy="no-referrer"
                decoding="async"
                onError={() => setImgFailed(true)}
                className={`h-full w-full object-cover ${!ecoMode ? "canto-turntable-spin" : ""}`}
                style={{
                  animationPlayState: isPlaying && !ecoMode ? "running" : "paused",
                }}
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-[var(--canto-accent)]">
                <Disc3
                  className={`h-4 w-4 ${!ecoMode ? "canto-turntable-spin" : ""}`}
                  style={{
                    animationPlayState: isPlaying && !ecoMode ? "running" : "paused",
                  }}
                />
              </div>
            )}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[12px] font-semibold leading-tight text-[var(--canto-ink-primary)]">
              {title}
            </p>
            <p className="truncate text-[10px] text-[var(--canto-ink-muted)]">
              {liveLyric ||
                (isLoading
                  ? "装碟缓冲中..."
                  : isExternal
                    ? "外源接管中 · 轻点回到台前"
                    : isPlaying
                      ? "演出进行中 · 轻点回到台前"
                      : "已暂停")}
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={onTogglePause}
          aria-label={isLoading ? "加载中" : isPlaying ? "暂停" : "播放"}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--canto-accent)] text-[var(--canto-text-on-accent)] transition focus:outline-none active:scale-90"
        >
          {isLoading ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : isPlaying ? (
            <Pause className="h-4 w-4 fill-current" />
          ) : (
            <Play className="ml-0.5 h-4 w-4 fill-current" />
          )}
        </button>
        <button
          type="button"
          onClick={onOpenTeleprompter}
          aria-label="展开提词台"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] text-[var(--canto-accent)] transition active:scale-90"
        >
          <Maximize2 className="h-4 w-4" />
        </button>
      </div>
    );
  },
);
MiniTapeStrip.displayName = "MiniTapeStrip";

export const MobileRemoteApp: React.FC = () => {
  const {
    session,
    status,
    snapshot,
    clockFeed,
    pairError,
    revokedNotice,
    toast,
    rttMs,
    serverClockOffsetMs,
    isWsOpen,
    sendCmd,
    remoteFetch,
    refreshSnapshot,
    patchSnapshot,
    pairWithCode,
    disconnectAndUnpair,
    triggerSyncBurst,
    pushLocalToast,
    logDiag,
    getDiagnostics,
    uploadDiagnostics,
  } = useRemoteSession();

  const [activeTab, setActiveTab] = useState<RemoteTabId>("stage");
  const [mountedTabs, setMountedTabs] = useState<Set<RemoteTabId>>(() => new Set(["stage"]));
  const [tabDirection, setTabDirection] = useState<1 | -1>(1);
  const [theme, setTheme] = useState<ThemeMode>(loadInitialTheme);
  const [ecoMode, setEcoMode] = useState<boolean>(loadInitialEcoMode);
  const [coverPrimaryHex, setCoverPrimaryHex] = useState<string | null>(null);
  const [teleprompterOpen, setTeleprompterOpen] = useState(false);
  const [wakeLockMode, setWakeLockMode] = useState<WakeLockMode>("off");
  const [isCompactLandscape, setIsCompactLandscape] = useState(false);
  const [isKeyboardOpen, setIsKeyboardOpen] = useState(false);
  const [manualCode, setManualCode] = useState("");
  const [manualDeviceName, setManualDeviceName] = useState("");
  const [confirmUnpair, setConfirmUnpair] = useState(false);
  const [flights, setFlights] = useState<CoverFlightRequest[]>([]);
  const [dockRecoiling, setDockRecoiling] = useState(false);

  // Opt-in real-device diagnostic overlay (`?diag=1` or 5-tap title)
  const [diagOpen, setDiagOpen] = useState<boolean>(loadInitialDiagOpen);
  const [diagSnap, setDiagSnap] = useState<RemoteDiagSnapshot | null>(null);
  const [uploadingDiag, setUploadingDiag] = useState(false);

  const flightSeqRef = useRef(1);
  const dockRecoilTimerRef = useRef<number | null>(null);
  const unpairTimerRef = useRef<number | null>(null);
  const mainScrollRef = useRef<HTMLElement | null>(null);
  const tabScrollMapRef = useRef<Map<RemoteTabId, number>>(new Map());
  const wakeCtrlRef = useRef<ScreenWakeLockController | null>(null);
  const autoWakeByTeleprompterRef = useRef(false);
  const diagTapCountRef = useRef(0);
  const diagTapResetRef = useRef<number | null>(null);

  const isConnected = status === "connected";

  // Resolve currently playing stage metadata for living OKLab lighting & mini tape strip
  const stageOut = snapshot?.stage_output ?? null;
  const np = snapshot?.now_playing ?? null;
  const isExternalActive = Boolean(stageOut && stageOut.source !== "internal");
  const activeCoverRaw = isExternalActive ? stageOut?.cover_url : np?.item.media.cover.url;
  const activeCoverUrl = resolveRemoteCoverUrl(activeCoverRaw, 500);
  const activeMiniCoverUrl = resolveRemoteCoverUrl(activeCoverRaw, 200);
  const activePlaying = isExternalActive
    ? stageOut?.status === "playing"
    : snapshot?.status === "playing";
  const activeLoading = !isExternalActive && snapshot?.status === "loading";
  const activeTitle = isExternalActive
    ? stageOut?.title || ""
    : np?.item.media.title || "";
  const activeLyricSnippet = isExternalActive
    ? stageOut?.lyric_now?.now?.text || ""
    : np?.lyric_now?.now?.text || "";

  // On-demand 24fps Rust `/ws/spectrum` feed: ONLY open when actively playing on a spectrum-visual screen!
  const spectrumNeeded =
    !ecoMode &&
    isConnected &&
    Boolean(activePlaying) &&
    (activeTab === "stage" || activeTab === "darkroom" || teleprompterOpen);
  const spectrumFeed = useRemoteSpectrum(spectrumNeeded);

  useEffect(() => {
    const ctrl = new ScreenWakeLockController((mode) => setWakeLockMode(mode));
    wakeCtrlRef.current = ctrl;
    return () => {
      ctrl.destroy();
      wakeCtrlRef.current = null;
      if (dockRecoilTimerRef.current !== null) window.clearTimeout(dockRecoilTimerRef.current);
      if (unpairTimerRef.current !== null) window.clearTimeout(unpairTimerRef.current);
      if (diagTapResetRef.current !== null) window.clearTimeout(diagTapResetRef.current);
    };
  }, []);

  // Extract live OKLab chroma from album artwork with 1-shot 900ms retry & AbortController
  useEffect(() => {
    if (ecoMode || !activeCoverRaw) {
      setCoverPrimaryHex(null);
      return;
    }
    const ctrl = new AbortController();
    let retryTimer: number | null = null;

    const runExtract = async (attempt: number) => {
      const pal = await extractCoverPalette(activeCoverRaw, undefined, ctrl.signal);
      if (ctrl.signal.aborted) return;
      if (pal?.primary) {
        setCoverPrimaryHex(pal.primary);
        logDiag("oklab", `picked ${pal.primary} (try=${attempt})`);
        return;
      }
      if (attempt === 1) {
        logDiag("oklab", "miss try=1, retrying in 900ms");
        retryTimer = window.setTimeout(() => {
          retryTimer = null;
          void runExtract(2);
        }, 900);
      } else {
        setCoverPrimaryHex(null);
        logDiag("oklab", "fallback signature after retry");
      }
    };

    void runExtract(1);
    return () => {
      ctrl.abort();
      if (retryTimer !== null) window.clearTimeout(retryTimer);
    };
  }, [activeCoverRaw, ecoMode, logDiag]);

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

  // True landscape & soft-keyboard viewport detection (prevents false landscape banner while typing!)
  useEffect(() => {
    const landscapeMql =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(orientation: landscape)")
        : null;

    const evaluateViewport = () => {
      const vv = window.visualViewport;
      const layoutH = window.innerHeight;
      const layoutW = window.innerWidth;
      const vvH = vv?.height ?? layoutH;
      const activeTag = document.activeElement?.tagName;
      const inputFocused =
        activeTag === "INPUT" || activeTag === "TEXTAREA" || activeTag === "SELECT";
      const shrunkByKeyboard = vv ? layoutH - vvH > 120 && vvH < layoutH * 0.82 : false;
      const keyboardVisible = shrunkByKeyboard && inputFocused;
      setIsKeyboardOpen(keyboardVisible);

      const orientedLandscape = landscapeMql
        ? landscapeMql.matches
        : layoutW > layoutH;
      setIsCompactLandscape(
        orientedLandscape && layoutW > layoutH && layoutH <= 520 && !keyboardVisible,
      );
    };

    evaluateViewport();
    window.addEventListener("resize", evaluateViewport);
    window.addEventListener("orientationchange", evaluateViewport);
    window.addEventListener("focusin", evaluateViewport);
    window.addEventListener("focusout", evaluateViewport);
    window.visualViewport?.addEventListener("resize", evaluateViewport);
    return () => {
      window.removeEventListener("resize", evaluateViewport);
      window.removeEventListener("orientationchange", evaluateViewport);
      window.removeEventListener("focusin", evaluateViewport);
      window.removeEventListener("focusout", evaluateViewport);
      window.visualViewport?.removeEventListener("resize", evaluateViewport);
    };
  }, []);

  // Poll diagnostic ring buffer while diagnostic panel is open
  useEffect(() => {
    if (!diagOpen) return;
    const refresh = () => setDiagSnap(getDiagnostics());
    refresh();
    const timer = window.setInterval(refresh, 600);
    return () => window.clearInterval(timer);
  }, [diagOpen, getDiagnostics]);

  const triggerDockRecoil = useCallback(() => {
    if (ecoMode) return;
    setDockRecoiling(false);
    if (dockRecoilTimerRef.current !== null) {
      window.clearTimeout(dockRecoilTimerRef.current);
    }
    window.requestAnimationFrame(() => {
      setDockRecoiling(true);
      dockRecoilTimerRef.current = window.setTimeout(() => {
        setDockRecoiling(false);
        dockRecoilTimerRef.current = null;
      }, 480);
    });
  }, [ecoMode]);

  const switchTab = useCallback(
    (next: RemoteTabId) => {
      if (next === activeTab) return;
      hapticTick();
      // Preserve current tab's scroll offset
      if (mainScrollRef.current) {
        tabScrollMapRef.current.set(activeTab, mainScrollRef.current.scrollTop);
      }
      const prevIdx = TAB_ORDER.indexOf(activeTab);
      const nextIdx = TAB_ORDER.indexOf(next);
      setTabDirection(nextIdx >= prevIdx ? 1 : -1);
      setMountedTabs((prev) => {
        if (prev.has(next)) return prev;
        const copy = new Set(prev);
        copy.add(next);
        return copy;
      });
      setActiveTab(next);
      window.requestAnimationFrame(() => {
        if (mainScrollRef.current) {
          mainScrollRef.current.scrollTop = tabScrollMapRef.current.get(next) ?? 0;
        }
      });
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
        // Apply CSS root tokens synchronously inside flushSync so View Transition snapshots the new palette!
        applyStagePaletteToDocument(
          next,
          !ecoMode && coverPrimaryHex ? "cover" : "signature",
          !ecoMode ? coverPrimaryHex : null,
        );
        setTheme(next);
      });
    },
    [theme, ecoMode, coverPrimaryHex],
  );

  const toggleWakeLock = useCallback(async () => {
    const ctrl = wakeCtrlRef.current;
    if (!ctrl) return;
    hapticTick();
    autoWakeByTeleprompterRef.current = false;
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
      autoWakeByTeleprompterRef.current = true;
      void ctrl.enable();
    }
  }, []);

  const closeTeleprompter = useCallback(() => {
    setTeleprompterOpen(false);
    if (autoWakeByTeleprompterRef.current) {
      autoWakeByTeleprompterRef.current = false;
      void wakeCtrlRef.current?.disable();
    }
  }, []);

  const handleMiniTogglePause = useCallback(() => {
    hapticTick();
    if (isExternalActive) {
      pushLocalToast("info", "当前由外部播放器接管", "请在原播放器中暂停或恢复播放");
      return;
    }
    if (!sendCmd({ cmd: "toggle_pause" })) {
      pushLocalToast("warning", "控制通道正在重连，请稍后再试");
    }
  }, [isExternalActive, sendCmd, pushLocalToast]);

  const handleHeaderTitleTap = useCallback(() => {
    diagTapCountRef.current += 1;
    if (diagTapResetRef.current !== null) {
      window.clearTimeout(diagTapResetRef.current);
    }
    if (diagTapCountRef.current >= 5) {
      diagTapCountRef.current = 0;
      hapticTick();
      setDiagOpen((v) => !v);
      return;
    }
    diagTapResetRef.current = window.setTimeout(() => {
      diagTapCountRef.current = 0;
      diagTapResetRef.current = null;
    }, 2400);
  }, []);

  const handleUploadDiagnostics = useCallback(async () => {
    if (uploadingDiag) return;
    hapticTick();
    setUploadingDiag(true);
    try {
      const ok = await uploadDiagnostics({
        okLabHex: coverPrimaryHex,
        activeTab,
        ecoMode,
        wakeLockMode,
        isWsOpen: isWsOpen(),
        viewport: `${window.innerWidth}x${window.innerHeight}`,
        ua: navigator.userAgent,
      });
      if (ok) {
        pushLocalToast("success", "诊断包已回传到电脑端日志");
      } else {
        pushLocalToast("warning", "诊断包回传失败", "请确认与电脑端网络连接正常");
      }
    } finally {
      setUploadingDiag(false);
    }
  }, [
    uploadingDiag,
    uploadDiagnostics,
    coverPrimaryHex,
    activeTab,
    ecoMode,
    wakeLockMode,
    isWsOpen,
    pushLocalToast,
  ]);

  const launchCoverFlight = useCallback(
    (
      originEl: HTMLElement | null,
      coverUrl: string | null,
      title: string,
      kind: "queue" | "play",
    ) => {
      if (ecoMode) {
        triggerDockRecoil();
        return;
      }
      const rect = originEl?.getBoundingClientRect();
      const startX = rect ? rect.left + rect.width / 2 : window.innerWidth * 0.72;
      const startY = rect ? rect.top + rect.height / 2 : window.innerHeight * 0.48;
      const id = flightSeqRef.current++;
      setFlights((prev) => [...prev.slice(-4), { id, coverUrl, title, startX, startY, kind }]);
    },
    [ecoMode, triggerDockRecoil],
  );

  const handleFlightComplete = useCallback(
    (id: number) => {
      setFlights((prev) => prev.filter((f) => f.id !== id));
      triggerDockRecoil();
    },
    [triggerDockRecoil],
  );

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
        className="canto-deck h-[100dvh] overflow-y-auto bg-[var(--canto-bg)] text-[var(--canto-ink-primary)]"
        style={{
          paddingTop: "max(1.5rem, env(safe-area-inset-top))",
          paddingBottom: "max(1.5rem, env(safe-area-inset-bottom))",
          paddingLeft: "max(1.5rem, env(safe-area-inset-left))",
          paddingRight: "max(1.5rem, env(safe-area-inset-right))",
        }}
      >
        <div className="flex min-h-full w-full items-center justify-center">
          <div className="my-auto w-full max-w-sm rounded-[28px] border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] p-6 shadow-2xl">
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
                    placeholder="粘贴配对码或扫码链接中的 pair 码"
                    autoCapitalize="none"
                    autoCorrect="off"
                    className="canto-mono h-11 w-full rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] px-3.5 text-[16px] text-[var(--canto-ink-primary)] placeholder:text-[13px] placeholder:text-[var(--canto-ink-muted)] focus:border-[var(--canto-accent)] focus:outline-none"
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
                    className="h-11 w-full rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] px-3.5 text-[16px] text-[var(--canto-ink-primary)] placeholder:text-[var(--canto-ink-muted)] focus:border-[var(--canto-accent)] focus:outline-none"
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
      {/* Living OKLab + Rust Bass-Reactive Stage Backdrop (suspended under fullscreen teleprompter) */}
      <RemoteLivingBackdrop
        coverUrl={activeCoverUrl}
        theme={theme}
        isPlaying={Boolean(activePlaying)}
        ecoMode={ecoMode}
        suspended={teleprompterOpen}
        spectrumFeed={spectrumFeed}
      />

      {/* Top Toast Banner (Notch / Dynamic Island safe) */}
      {toast && (
        <div
          className="pointer-events-none fixed left-1/2 z-40 w-[min(92vw,360px)] -translate-x-1/2 animate-toast-in"
          style={{ top: "calc(3.8rem + env(safe-area-inset-top))" }}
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
        className="relative z-20 flex shrink-0 items-center justify-between gap-1.5 border-b border-[var(--canto-hairline)] bg-[var(--canto-surface-1)]/80 pb-2.5 backdrop-blur-2xl"
        style={{
          paddingTop: "max(0.65rem, env(safe-area-inset-top))",
          paddingLeft: "max(0.75rem, env(safe-area-inset-left))",
          paddingRight: "max(0.75rem, env(safe-area-inset-right))",
        }}
      >
        <button
          type="button"
          onClick={handleHeaderTitleTap}
          className="flex min-w-0 items-center gap-1.5 text-left focus:outline-none"
        >
          <img src="/canto-mark.svg" alt="" className="h-7 w-7 shrink-0 rounded-lg shadow-sm" />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="shrink-0 text-[13px] font-bold tracking-tight">
                歌匣<span className="hidden min-[400px]:inline">遥控</span>
              </span>
              <span
                className={`canto-mono inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[9px] font-medium ${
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
        </button>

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
            className="flex h-8 items-center gap-1 rounded-xl border border-[var(--canto-accent)]/45 bg-[var(--canto-accent)]/14 px-2 text-[11px] font-semibold text-[var(--canto-accent)] transition active:scale-95"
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
                if (unpairTimerRef.current !== null) {
                  window.clearTimeout(unpairTimerRef.current);
                  unpairTimerRef.current = null;
                }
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
                if (unpairTimerRef.current !== null) {
                  window.clearTimeout(unpairTimerRef.current);
                }
                unpairTimerRef.current = window.setTimeout(() => {
                  setConfirmUnpair(false);
                  unpairTimerRef.current = null;
                }, 3500);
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

      {/* Optional True Landscape Teleprompter Quick-Launch Banner */}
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

      {/* Main Scrollable Viewport (with Tab Keep-Alive & safe-area horizontal padding) */}
      <main
        ref={mainScrollRef}
        className="relative z-10 flex-1 overflow-y-auto overscroll-contain"
        style={{
          paddingLeft: "env(safe-area-inset-left)",
          paddingRight: "env(safe-area-inset-right)",
        }}
      >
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
            className={`mx-auto w-full max-w-xl ${
              activeTab === "stage"
                ? ""
                : isKeyboardOpen
                  ? "pb-8"
                  : showMiniTapeStrip
                    ? "pb-40"
                    : "pb-28"
            }`}
          >
            {mountedTabs.has("stage") && (
              <div
                className={
                  activeTab === "stage"
                    ? ecoMode
                      ? ""
                      : tabDirection > 0
                        ? "canto-tab-enter-right"
                        : "canto-tab-enter-left"
                    : "hidden"
                }
              >
                <Suspense fallback={null}>
                  <RemoteStageTab
                    snapshot={snapshot}
                    clockFeed={clockFeed}
                    serverClockOffsetMs={serverClockOffsetMs}
                    rttMs={rttMs}
                    spectrumFeed={spectrumFeed}
                    ecoMode={ecoMode}
                    isActive={activeTab === "stage" && !teleprompterOpen}
                    suspended={teleprompterOpen}
                    sendCmd={sendCmd}
                    remoteFetch={remoteFetch}
                    refreshSnapshot={refreshSnapshot}
                    patchSnapshot={patchSnapshot}
                    onToast={pushLocalToast}
                    onOpenTeleprompter={openTeleprompter}
                  />
                </Suspense>
              </div>
            )}
            {mountedTabs.has("search") && (
              <div
                className={
                  activeTab === "search"
                    ? ecoMode
                      ? ""
                      : tabDirection > 0
                        ? "canto-tab-enter-right"
                        : "canto-tab-enter-left"
                    : "hidden"
                }
              >
                <Suspense fallback={null}>
                  <RemoteSearchTab
                    snapshot={snapshot}
                    ecoMode={ecoMode}
                    remoteFetch={remoteFetch}
                    refreshSnapshot={refreshSnapshot}
                    onLaunchFlight={launchCoverFlight}
                    onToast={pushLocalToast}
                  />
                </Suspense>
              </div>
            )}
            {mountedTabs.has("archive") && (
              <div
                className={
                  activeTab === "archive"
                    ? ecoMode
                      ? ""
                      : tabDirection > 0
                        ? "canto-tab-enter-right"
                        : "canto-tab-enter-left"
                    : "hidden"
                }
              >
                <Suspense fallback={null}>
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
                </Suspense>
              </div>
            )}
            {mountedTabs.has("danmaku") && (
              <div
                className={
                  activeTab === "danmaku"
                    ? ecoMode
                      ? ""
                      : tabDirection > 0
                        ? "canto-tab-enter-right"
                        : "canto-tab-enter-left"
                    : "hidden"
                }
              >
                <Suspense fallback={null}>
                  <RemoteDanmakuTab
                    snapshot={snapshot}
                    isActive={activeTab === "danmaku" && !teleprompterOpen}
                    remoteFetch={remoteFetch}
                    onToast={pushLocalToast}
                  />
                </Suspense>
              </div>
            )}
            {mountedTabs.has("darkroom") && (
              <div
                className={
                  activeTab === "darkroom"
                    ? ecoMode
                      ? ""
                      : tabDirection > 0
                        ? "canto-tab-enter-right"
                        : "canto-tab-enter-left"
                    : "hidden"
                }
              >
                <Suspense fallback={null}>
                  <RemoteDarkroomTab
                    snapshot={snapshot}
                    spectrumFeed={spectrumFeed}
                    ecoMode={ecoMode}
                    isActive={activeTab === "darkroom" && !teleprompterOpen}
                    sendCmd={sendCmd}
                    remoteFetch={remoteFetch}
                    refreshSnapshot={refreshSnapshot}
                    patchSnapshot={patchSnapshot}
                    onToast={pushLocalToast}
                  />
                </Suspense>
              </div>
            )}
          </div>
        )}
      </main>

      {/* Floating Frosted Glass Instrument Dock + Global Mini Tape Strip (hidden while virtual keyboard is open) */}
      {!isKeyboardOpen && (
        <div
          className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex flex-col items-center gap-2"
          style={{
            paddingBottom: "max(0.65rem, env(safe-area-inset-bottom))",
            paddingLeft: "max(0.75rem, env(safe-area-inset-left))",
            paddingRight: "max(0.75rem, env(safe-area-inset-right))",
          }}
        >
          {/* Global Persistent Mini Now-Playing Tape Strip (visible on 02 / 03 / 04) */}
          {showMiniTapeStrip && (
            <MiniTapeStrip
              title={activeTitle}
              initialLyricSnippet={activeLyricSnippet}
              coverUrl={activeMiniCoverUrl}
              isPlaying={Boolean(activePlaying)}
              isLoading={activeLoading}
              isExternal={isExternalActive}
              ecoMode={ecoMode}
              clockFeed={clockFeed}
              onJumpStage={() => switchTab("stage")}
              onTogglePause={handleMiniTogglePause}
              onOpenTeleprompter={openTeleprompter}
            />
          )}

          {/* Floating Frosted Glass 5-Tab Instrument Dock with Elastic Brass Pill Indicator */}
          <nav className="pointer-events-auto relative grid w-full max-w-xl grid-cols-5 rounded-[24px] border border-[var(--canto-hairline-strong)] bg-[var(--canto-surface-1)]/88 p-1.5 shadow-[0_18px_46px_rgba(0,0,0,0.40)] backdrop-blur-2xl">
            {/* Elastic Sliding Brass Indicator Pill */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute bottom-1.5 left-1.5 top-1.5 w-[calc((100%-0.75rem)/5)] rounded-[18px] border border-[var(--canto-accent)]/35 bg-[var(--canto-accent)]/14 shadow-inner"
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
                { id: "danmaku", label: "04 弹幕", icon: <MessageSquareText className="h-4.5 w-4.5" /> },
                { id: "darkroom", label: "05 放映室", icon: <SlidersHorizontal className="h-4.5 w-4.5" /> },
              ] as { id: RemoteTabId; label: string; icon: React.ReactNode; badge?: number }[]
            ).map((tab) => {
              const active = activeTab === tab.id;
              const isStageTarget = tab.id === "stage";
              const recoilActive = isStageTarget && dockRecoiling && !ecoMode;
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
                  <div className={`relative ${recoilActive ? "canto-dock-recoil" : ""}`}>
                    {recoilActive && (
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
      )}

      {/* Opt-In Real-Phone Diagnostics Drawer (`?diag=1` or 5-tap header title) */}
      {diagOpen && (
        <div
          data-canto-keep-dark="true"
          className="fixed inset-x-3 z-50 mx-auto max-w-md rounded-2xl border border-amber-400/35 bg-[#0b0e14]/95 p-3 text-[11px] text-[#e5e7eb] shadow-2xl backdrop-blur-xl"
          style={{ top: "calc(3.6rem + env(safe-area-inset-top))" }}
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-semibold text-amber-300">
              <Activity className="h-3.5 w-3.5" />
              <span>PWA 实时诊断面板</span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={uploadingDiag}
                onClick={() => void handleUploadDiagnostics()}
                className="inline-flex items-center gap-1 rounded-lg border border-amber-400/45 bg-amber-500/15 px-2 py-1 text-[10.5px] font-medium text-amber-200 active:scale-95 disabled:opacity-50"
              >
                {uploadingDiag ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Send className="h-3 w-3" />
                )}
                <span>回传电脑</span>
              </button>
              <button
                type="button"
                onClick={() => setDiagOpen(false)}
                aria-label="关闭诊断面板"
                className="flex h-6 w-6 items-center justify-center rounded-lg border border-white/15 bg-white/10 text-white/80"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="canto-mono grid grid-cols-2 gap-x-3 gap-y-1 rounded-xl border border-white/10 bg-black/45 p-2 text-[10px]">
            <div>WS: {diagSnap?.wsStatus ?? status} ({isWsOpen() ? "open" : "closed"})</div>
            <div>RTT: {diagSnap?.rttMs ?? rttMs ?? "-"} ms</div>
            <div>Offset: {diagSnap?.clockOffsetMs ?? serverClockOffsetMs} ms</div>
            <div>Seq: #{diagSnap?.wsSeq ?? 0}</div>
            <div>Enqueue: {diagSnap?.lastEnqueueMs ?? "-"} ms</div>
            <div className="flex items-center gap-1">
              <span>OKLab:</span>
              {coverPrimaryHex ? (
                <>
                  <span
                    className="inline-block h-2.5 w-2.5 rounded-full border border-white/30"
                    style={{ background: coverPrimaryHex }}
                  />
                  <span>{coverPrimaryHex}</span>
                </>
              ) : (
                <span>signature</span>
              )}
            </div>
          </div>

          <div className="canto-mono mt-2 max-h-36 space-y-0.5 overflow-y-auto rounded-xl border border-white/10 bg-black/55 p-2 text-[9.5px] leading-relaxed text-white/75">
            {(diagSnap?.entries ?? []).slice(-12).map((e, i) => (
              <div key={`${e.t}-${i}`} className="truncate">
                <span className="text-amber-300/85">[{e.tag}]</span> {e.msg}
              </div>
            ))}
            {(!diagSnap || diagSnap.entries.length === 0) && (
              <div className="text-white/40">暂无诊断事件</div>
            )}
          </div>
        </div>
      )}

      {/* Global Cover-to-Dock Parabolic Flight Layer ("抛碟入匣") */}
      <RemoteFlightOverlay
        flights={flights}
        ecoMode={ecoMode}
        onFlightComplete={handleFlightComplete}
      />

      {/* Fullscreen Wireless Teleprompter Overlay */}
      {teleprompterOpen && snapshot && (
        <Suspense fallback={null}>
          <RemoteTeleprompterView
            snapshot={snapshot}
            clockFeed={clockFeed}
            serverClockOffsetMs={serverClockOffsetMs}
            rttMs={rttMs}
            wakeLockMode={wakeLockMode}
            spectrumFeed={spectrumFeed}
            ecoMode={ecoMode}
            onToggleWakeLock={() => void toggleWakeLock()}
            onTriggerSync={triggerSyncBurst}
            sendCmd={sendCmd}
            onToast={pushLocalToast}
            onClose={closeTeleprompter}
          />
        </Suspense>
      )}
    </div>
  );
};
