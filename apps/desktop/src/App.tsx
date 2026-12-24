import React, { Suspense, useCallback, useEffect, useRef, useState } from "react";
import {
  BookOpen,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { fireflyApi, isTauriRuntime } from "./api/bridge";
import { patchDesktopConfig } from "./api/configWriter";
import {
  applyStageEngineEvent,
  getStageSnapshot,
  hydrateStageSnapshot,
  useShallowStageStore,
  useStageDanmakuCount,
  useStageSnapshot,
  useStageStableSnapshot,
} from "./store/stageStore";
import type { OverlayFocusRequest } from "./components/OverlayStudio";
import type { LocateTrackRequest } from "./components/PlaylistsPanel";
import type { RulesBankId } from "./components/RulesPanel";
import type { TutorialDeepLinkAction } from "./data/tutorialChapters";
import { BreathingStageSpine } from "./components/shell/BreathingStageSpine";
import { AppErrorBoundary } from "./components/shell/ErrorBoundaries";
import { FloatingTransportCapsule } from "./components/shell/FloatingTransportCapsule";
import { FramelessWindowChrome } from "./components/shell/FramelessWindowChrome";
import { StageCurtainSplash } from "./components/shell/StageCurtainSplash";
import { StageUtilityPopover } from "./components/shell/StageUtilityPopover";
import { LivingBackdropCanvas } from "./components/stage/LivingBackdropCanvas";
import { StageDashboard } from "./components/StageDashboard";
import { FlightPortal, launchStageViewMorph } from "./motion/FlightPortal";
import { StagePageTransition, type NavTab } from "./motion/StagePageTransition";
import { resolveEffectiveMotionLevel, useUiMotionStore } from "./motion/useUiMotionStore";

const TUTORIAL_STORAGE_SEEN_KEY = "canto.tutorial.v1.seen";

// Lazy-load non-default tabs and modal/drawer overlays so `index.html` initial preload stays lean.
const OverlayStudio = React.lazy(() =>
  import("./components/OverlayStudio").then((m) => ({ default: m.OverlayStudio })),
);
const PlaylistsPanel = React.lazy(() =>
  import("./components/PlaylistsPanel").then((m) => ({ default: m.PlaylistsPanel })),
);
const RoomAccountPanel = React.lazy(() =>
  import("./components/RoomAccountPanel").then((m) => ({ default: m.RoomAccountPanel })),
);
const RulesPanel = React.lazy(() =>
  import("./components/RulesPanel").then((m) => ({ default: m.RulesPanel })),
);
const SearchRequestPanel = React.lazy(() =>
  import("./components/SearchRequestPanel").then((m) => ({ default: m.SearchRequestPanel })),
);
const MobileRemoteModal = React.lazy(() =>
  import("./components/MobileRemoteModal").then((m) => ({ default: m.MobileRemoteModal })),
);
const BeginnerGuideModal = React.lazy(() =>
  import("./components/tutorial/BeginnerGuideModal").then((m) => ({
    default: m.BeginnerGuideModal,
  })),
);
const CommandPalette = React.lazy(() =>
  import("./components/shell/CommandPalette").then((m) => ({ default: m.CommandPalette })),
);
const ShortcutsCheatsheetModal = React.lazy(() =>
  import("./components/shell/ShortcutsCheatsheetModal").then((m) => ({
    default: m.ShortcutsCheatsheetModal,
  })),
);
const BroadcastRackDrawer = React.lazy(() =>
  import("./components/stage/BroadcastRackDrawer").then((m) => ({
    default: m.BroadcastRackDrawer,
  })),
);

const LazyTabFallback: React.FC = () => (
  <div className="flex h-full w-full items-center justify-center">
    <div className="canto-glass-sheet flex items-center gap-2 rounded-full px-4 py-2 text-xs text-[var(--canto-ink-secondary)]">
      <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--canto-accent)]" />
      <span>正在载入控制台...</span>
    </div>
  </div>
);
import {
  applyStagePaletteToDocument,
  switchThemeWithRipple,
  useStageThemeStore,
  type StageViewMode,
} from "./theme/stageTheme";
import { useCoverColors } from "./utils/coverColor";
import { registerActionErrorReporter, reportActionError } from "./utils/actionErrors";
import {
  SHORTCUT_ACTION_MAP,
  eventToCanonicalShortcut,
  getActionShortcutLabel,
  isShortcutRecording,
  resolveShortcutsIndex,
  type ShortcutActionId,
} from "./utils/shortcuts";
import { resolveLocalAssetUrl } from "./utils/videoFade";
import {
  extractBilibiliVideoUrl,
  formatTime,
  getAutoPlayMode,
  locateNowPlayingInPlaylists,
  type AutoPlayMode,
  type DesktopDanmakuStatus,
  type DesktopLyricsStatus,
  type EngineEvent,
  type GlobalHotkeyStatusSnapshot,
  type PlayOrderMode,
  type ToastNotice,
  type UpdateCheckResult,
} from "./types";

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const DEFAULT_HOTKEY_STATUS: GlobalHotkeyStatusSnapshot = {
  supported: false,
  global_enabled: true,
  suspended: false,
  manual_locked: false,
  auto_locked_app: null,
  auto_lock_bypassed: false,
  effective_locked: false,
  registered_count: 0,
  conflict_count: 0,
  entries: [],
};

// ── Isolated Slice-Connected Shell Slots (0Hz re-renders on 4Hz progress ticks & danmaku) ──

const FramelessChromeSlot = React.memo(
  ({
    checkingUpdate,
    remoteOnlineCount,
    hotkeyStatus,
    onToggleHotkeyLock,
    onNavigateRoom,
    onCheckUpdate,
    onOpenCommandPalette,
    onOpenMobileRemote,
    onOpenTutorial,
    showTutorialDot,
  }: {
    checkingUpdate: boolean;
    remoteOnlineCount: number;
    hotkeyStatus: GlobalHotkeyStatusSnapshot;
    onToggleHotkeyLock: () => void;
    onNavigateRoom: () => void;
    onCheckUpdate: () => void;
    onOpenCommandPalette: () => void;
    onOpenMobileRemote: () => void;
    onOpenTutorial: () => void;
    showTutorialDot: boolean;
  }) => {
    const snap = useStageStableSnapshot();
    if (!snap) return null;
    const shortcutsIdx = resolveShortcutsIndex(snap.config);
    return (
      <FramelessWindowChrome
        roomState={snap.room_state}
        roomId={snap.room_id}
        rooms={snap.rooms ?? []}
        lastUpdate={snap.last_update_check}
        checkingUpdate={checkingUpdate}
        remoteOnlineCount={remoteOnlineCount}
        commandPaletteShortcut={getActionShortcutLabel(snap.config, "open_command_palette")}
        hotkeyLockShortcut={getActionShortcutLabel(snap.config, "toggle_hotkey_lock")}
        hotkeyStatus={hotkeyStatus}
        hasGlobalHotkeys={shortcutsIdx.globalCount > 0}
        onToggleHotkeyLock={onToggleHotkeyLock}
        onNavigateRoom={onNavigateRoom}
        onCheckUpdate={onCheckUpdate}
        onOpenCommandPalette={onOpenCommandPalette}
        onOpenMobileRemote={onOpenMobileRemote}
        onOpenTutorial={onOpenTutorial}
        showTutorialDot={showTutorialDot}
      />
    );
  },
);
FramelessChromeSlot.displayName = "FramelessChromeSlot";

const BreathingSpineSlot = React.memo(
  ({
    active,
    onSelect,
    stageView,
    onToggleStageView,
    pinned,
    onTogglePinned,
  }: {
    active: NavTab;
    onSelect: (t: NavTab) => void;
    stageView: StageViewMode;
    onToggleStageView: () => void;
    pinned: boolean;
    onTogglePinned: () => void;
  }) => {
    const snap = useStageStableSnapshot();
    if (!snap) return null;
    return (
      <BreathingStageSpine
        active={active}
        onSelect={onSelect}
        queueCount={snap.queue.length}
        playlistCount={(snap.saved_playlists ?? []).length}
        stageView={stageView}
        onToggleStageView={onToggleStageView}
        stageViewShortcut={getActionShortcutLabel(snap.config, "toggle_stage_view")}
        pinned={pinned}
        onTogglePinned={onTogglePinned}
      />
    );
  },
);
BreathingSpineSlot.displayName = "BreathingSpineSlot";

const StageDashboardSlot = React.memo(
  ({
    videoSeekSignal,
    previewVideoRef,
    onSelectStageView,
    onOpenSearch,
    onOpenRackDrawer,
    onLocateNowPlaying,
    onOpenVideoInBrowser,
    onOpenTutorial,
  }: {
    videoSeekSignal: { seq: number; trackId: string; secs: number } | null;
    previewVideoRef: React.RefObject<HTMLVideoElement | null>;
    onSelectStageView: (next: StageViewMode) => void;
    onOpenSearch: () => void;
    onOpenRackDrawer: () => void;
    onLocateNowPlaying: () => void;
    onOpenVideoInBrowser: () => void;
    onOpenTutorial: () => void;
  }) => {
    const snap = useStageSnapshot();
    if (!snap) return null;
    return (
      <StageDashboard
        snapshot={snap}
        videoSeekSignal={videoSeekSignal}
        previewVideoRef={previewVideoRef}
        onSelectStageView={onSelectStageView}
        onOpenSearch={onOpenSearch}
        onOpenRackDrawer={onOpenRackDrawer}
        onLocateNowPlaying={onLocateNowPlaying}
        onOpenVideoInBrowser={onOpenVideoInBrowser}
        onOpenTutorial={onOpenTutorial}
      />
    );
  },
);
StageDashboardSlot.displayName = "StageDashboardSlot";

const LiveOverlayTabSlot = React.memo(
  ({ focusRequest }: { focusRequest: OverlayFocusRequest | null }) => {
    const snap = useStageSnapshot();
    if (!snap) return null;
    return <OverlayStudio snapshot={snap} focusRequest={focusRequest} />;
  },
);
LiveOverlayTabSlot.displayName = "LiveOverlayTabSlot";

const NonStageTabSlot = React.memo(
  ({
    tab,
    focusSearchNonce,
    locateRequest,
    overlayFocusRequest,
    remoteOnlineCount,
    inTauri,
    hotkeyStatus,
    rulesBankRequest,
    checkingUpdate,
    onOpenPlaylists,
    onNavigateStage,
    onOpenRoomAuth,
    onLocateNowPlaying,
    onToggleUseIdlePlaylist,
    onOpenMobileRemote,
    onToggleHotkeyLock,
    onCheckUpdate,
  }: {
    tab: NavTab;
    focusSearchNonce: number;
    locateRequest: LocateTrackRequest | null;
    overlayFocusRequest: OverlayFocusRequest | null;
    remoteOnlineCount: number;
    inTauri: boolean;
    hotkeyStatus: GlobalHotkeyStatusSnapshot;
    rulesBankRequest: { bank: RulesBankId; seq: number } | null;
    checkingUpdate: boolean;
    onOpenPlaylists: () => void;
    onNavigateStage: () => void;
    onOpenRoomAuth: () => void;
    onLocateNowPlaying: () => void;
    onToggleUseIdlePlaylist: () => void;
    onOpenMobileRemote: () => void;
    onToggleHotkeyLock: () => void;
    onCheckUpdate: () => void;
  }) => {
    const stableSnap = useStageStableSnapshot();
    if (!stableSnap) return null;
    if (tab === "overlay") {
      return <LiveOverlayTabSlot focusRequest={overlayFocusRequest} />;
    }
    if (tab === "search") {
      return (
        <SearchRequestPanel
          snapshot={stableSnap}
          focusSearchNonce={focusSearchNonce}
          onOpenPlaylists={onOpenPlaylists}
          onNavigateStage={onNavigateStage}
        />
      );
    }
    if (tab === "playlists") {
      return (
        <PlaylistsPanel
          snapshot={stableSnap}
          onOpenRoomAuth={onOpenRoomAuth}
          locateRequest={locateRequest}
          onLocateNowPlaying={onLocateNowPlaying}
          onToggleUseIdlePlaylist={onToggleUseIdlePlaylist}
        />
      );
    }
    if (tab === "room") {
      return (
        <RoomAccountPanel
          snapshot={stableSnap}
          remoteOnlineCount={remoteOnlineCount}
          onOpenMobileRemote={inTauri ? onOpenMobileRemote : undefined}
        />
      );
    }
    if (tab === "rules") {
      return (
        <RulesPanel
          snapshot={stableSnap}
          hotkeyStatus={hotkeyStatus}
          onToggleHotkeyLock={onToggleHotkeyLock}
          focusBankRequest={rulesBankRequest}
          onCheckUpdate={onCheckUpdate}
          checkingUpdate={checkingUpdate}
        />
      );
    }
    return null;
  },
);
NonStageTabSlot.displayName = "NonStageTabSlot";

const FloatingTransportSlot = React.memo(
  ({
    activeTab,
    desktopLyrics,
    drawerOpen,
    lyricPickerOpenNonce,
    onNavigateStage,
    onToggleDesktopLyrics,
    onToggleClickThrough,
    onSeekVideoPreview,
  }: {
    activeTab: NavTab;
    desktopLyrics: DesktopLyricsStatus;
    drawerOpen: boolean;
    lyricPickerOpenNonce: number;
    onNavigateStage: () => void;
    onToggleDesktopLyrics: () => void;
    onToggleClickThrough: () => void;
    onSeekVideoPreview: (secs: number) => void;
  }) => {
    const snap = useStageStableSnapshot();
    if (!snap) return null;
    return (
      <FloatingTransportCapsule
        snapshot={snap}
        activeTab={activeTab}
        desktopLyrics={desktopLyrics}
        drawerOpen={drawerOpen}
        lyricPickerOpenNonce={lyricPickerOpenNonce}
        onNavigateStage={onNavigateStage}
        onToggleDesktopLyrics={onToggleDesktopLyrics}
        onToggleClickThrough={onToggleClickThrough}
        onSeekVideoPreview={onSeekVideoPreview}
      />
    );
  },
);
FloatingTransportSlot.displayName = "FloatingTransportSlot";

const StageUtilitySlot = React.memo(
  ({
    drawerOpen,
    coverPrimaryHex,
    onToggleDrawer,
    onSelectStageView,
  }: {
    drawerOpen: boolean;
    coverPrimaryHex: string | null;
    onToggleDrawer: () => void;
    onSelectStageView: (next: StageViewMode) => void;
  }) => {
    const danmakuCount = useStageDanmakuCount();
    return (
      <StageUtilityPopover
        danmakuCount={danmakuCount}
        drawerOpen={drawerOpen}
        coverPrimaryHex={coverPrimaryHex}
        onToggleDrawer={onToggleDrawer}
        onSelectStageView={onSelectStageView}
      />
    );
  },
);
StageUtilitySlot.displayName = "StageUtilitySlot";

const DanmakuTtsRuntimeSlot = React.memo(() => {
  const stableSnap = useStageStableSnapshot();
  const danmaku = stableSnap?.config.danmaku;
  const serverPort = stableSnap?.config.server_port ?? 29580;
  const loadedRef = useRef(false);

  useEffect(() => {
    const enabled = Boolean(danmaku?.tts_enabled);
    if (!enabled && !loadedRef.current) return;
    let cancelled = false;
    import("./components/danmaku/danmakuTts")
      .then((mod) => {
        if (cancelled) return;
        loadedRef.current = true;
        mod.danmakuTtsController.syncConfig(danmaku, serverPort);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [danmaku, serverPort]);

  return null;
});
DanmakuTtsRuntimeSlot.displayName = "DanmakuTtsRuntimeSlot";

const BroadcastRackDrawerSlot = React.memo(
  ({
    onClose,
    desktopDanmaku,
    inTauri,
    onToggleDesktopDanmaku,
    onToggleDanmakuClickThrough,
    onOpenDanmakuRules,
  }: {
    onClose: () => void;
    desktopDanmaku: DesktopDanmakuStatus;
    inTauri: boolean;
    onToggleDesktopDanmaku: () => void;
    onToggleDanmakuClickThrough: () => void;
    onOpenDanmakuRules: () => void;
  }) => {
    const snap = useStageSnapshot();
    if (!snap) return null;
    return (
      <Suspense fallback={null}>
        <BroadcastRackDrawer
          open
          snapshot={snap}
          onClose={onClose}
          desktopDanmaku={desktopDanmaku}
          inTauri={inTauri}
          onToggleDesktopDanmaku={onToggleDesktopDanmaku}
          onToggleDanmakuClickThrough={onToggleDanmakuClickThrough}
          onOpenDanmakuRules={onOpenDanmakuRules}
        />
      </Suspense>
    );
  },
);
BroadcastRackDrawerSlot.displayName = "BroadcastRackDrawerSlot";

const CommandPaletteSlot = React.memo(
  ({
    desktopLyrics,
    coverPrimaryHex,
    inTauri,
    hotkeyStatus,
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
    onToggleHotkeyLock,
    onOpenShortcutsSettings,
    onOpenShortcutsHelp,
    onOpenTutorial,
  }: {
    desktopLyrics: DesktopLyricsStatus;
    coverPrimaryHex: string | null;
    inTauri: boolean;
    hotkeyStatus: GlobalHotkeyStatusSnapshot;
    onClose: () => void;
    onNavigate: (tab: NavTab) => void;
    onToggleStageView: () => void;
    onToggleDesktopLyrics: () => void;
    onToggleClickThrough: () => void;
    onToggleRackDrawer: () => void;
    onOpenMobileRemote: () => void;
    onCheckUpdate: () => void;
    onLocateNowPlaying: () => void;
    onOpenVideoInBrowser: () => void;
    onToggleHotkeyLock: () => void;
    onOpenShortcutsSettings: () => void;
    onOpenShortcutsHelp: () => void;
    onOpenTutorial: () => void;
  }) => {
    const snap = useStageStableSnapshot();
    if (!snap) return null;
    return (
      <Suspense fallback={null}>
        <CommandPalette
          open
          snapshot={snap}
          desktopLyrics={desktopLyrics}
          coverPrimaryHex={coverPrimaryHex}
          onClose={onClose}
          onNavigate={onNavigate}
          onToggleStageView={onToggleStageView}
          onToggleDesktopLyrics={onToggleDesktopLyrics}
          onToggleClickThrough={onToggleClickThrough}
          onToggleRackDrawer={onToggleRackDrawer}
          onOpenMobileRemote={inTauri ? onOpenMobileRemote : undefined}
          onCheckUpdate={onCheckUpdate}
          onLocateNowPlaying={onLocateNowPlaying}
          onOpenVideoInBrowser={onOpenVideoInBrowser}
          hotkeyStatus={hotkeyStatus}
          onToggleHotkeyLock={onToggleHotkeyLock}
          onOpenShortcutsSettings={onOpenShortcutsSettings}
          onOpenShortcutsHelp={onOpenShortcutsHelp}
          onOpenTutorial={onOpenTutorial}
        />
      </Suspense>
    );
  },
);
CommandPaletteSlot.displayName = "CommandPaletteSlot";

const ShortcutsCheatsheetSlot = React.memo(
  ({
    hotkeyStatus,
    onClose,
    onOpenCustomize,
    onToggleHotkeyLock,
  }: {
    hotkeyStatus: GlobalHotkeyStatusSnapshot;
    onClose: () => void;
    onOpenCustomize: () => void;
    onToggleHotkeyLock: () => void;
  }) => {
    const snap = useStageStableSnapshot();
    if (!snap) return null;
    return (
      <Suspense fallback={null}>
        <ShortcutsCheatsheetModal
          open
          config={snap.config}
          hotkeyStatus={hotkeyStatus}
          onClose={onClose}
          onOpenCustomize={onOpenCustomize}
          onToggleHotkeyLock={onToggleHotkeyLock}
        />
      </Suspense>
    );
  },
);
ShortcutsCheatsheetSlot.displayName = "ShortcutsCheatsheetSlot";

const MobileRemoteModalSlot = React.memo(
  ({
    onClose,
    onOnlineCountChange,
    onToast,
  }: {
    onClose: () => void;
    onOnlineCountChange: (count: number) => void;
    onToast: (level: ToastNotice["level"], title: string, detail?: string) => void;
  }) => {
    const snap = useStageStableSnapshot();
    if (!snap) return null;
    return (
      <Suspense fallback={null}>
        <MobileRemoteModal
          open
          snapshot={snap}
          onClose={onClose}
          onOnlineCountChange={onOnlineCountChange}
          onToast={onToast}
        />
      </Suspense>
    );
  },
);
MobileRemoteModalSlot.displayName = "MobileRemoteModalSlot";

export const App: React.FC = () => {
  const [tab, setTab] = useState<NavTab>("stage");
  const [spinePinned, setSpinePinned] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("canto.spine.pinned") === "1";
    } catch {
      return false;
    }
  });
  const handleToggleSpinePinned = useCallback(() => {
    setSpinePinned((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("canto.spine.pinned", next ? "1" : "0");
      } catch {
        // ignore
      }
      return next;
    });
  }, []);
  // Subscribe ONLY to coarse shell-level slices so App.tsx does 0 re-renders on 4Hz ticks/danmaku!
  const shellMeta = useShallowStageStore((s) => {
    const snap = s.stableSnapshot;
    if (!snap) {
      return {
        ready: false,
        activeCoverUrl: null as string | null,
        activeTitle: "",
        serverPort: 29580,
        isPlayingLive: false,
        lastUpdateCheck: null as UpdateCheckResult | null,
        showPrivilegeBanner: false,
        isBrandNewUser: false,
      };
    }
    const isExt =
      Boolean(snap.capture?.active_source) &&
      snap.capture?.active_source !== "internal" &&
      Boolean(snap.stage_output);
    const cover =
      isExt && snap.stage_output?.cover_url
        ? resolveLocalAssetUrl(snap.stage_output.cover_url) ?? snap.stage_output.cover_url
        : snap.now_playing?.item.media.cover.url ?? null;
    const title =
      isExt && snap.stage_output?.title
        ? snap.stage_output.title
        : snap.now_playing?.item.media.title ?? "";
    const playing = isExt ? snap.stage_output?.status === "playing" : snap.status === "playing";
    return {
      ready: true,
      activeCoverUrl: cover,
      activeTitle: title,
      serverPort: snap.config.server_port ?? 29580,
      isPlayingLive: playing,
      lastUpdateCheck: snap.last_update_check ?? null,
      showPrivilegeBanner:
        !snap.config.privilege_notice_acknowledged &&
        (snap.config.privileged_uids ?? []).includes("8628183"),
      isBrandNewUser: (snap.rooms?.length ?? 0) === 0 && (snap.history?.length ?? 0) === 0,
    };
  });
  const [toasts, setToasts] = useState<ToastNotice[]>([]);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [remoteModalOpen, setRemoteModalOpen] = useState(false);
  const [remoteOnlineCount, setRemoteOnlineCount] = useState(0);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [cheatsheetOpen, setCheatsheetOpen] = useState(false);
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const [tutorialInitialChapter, setTutorialInitialChapter] = useState<string | null>(null);
  const [tutorialSeen, setTutorialSeen] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(TUTORIAL_STORAGE_SEEN_KEY) === "1";
    } catch {
      return true;
    }
  });
  const [welcomeDismissed, setWelcomeDismissed] = useState(false);
  const [overlayFocusRequest, setOverlayFocusRequest] = useState<OverlayFocusRequest | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [desktopLyrics, setDesktopLyrics] = useState<DesktopLyricsStatus>({
    visible: false,
    click_through: false,
  });
  const [desktopDanmaku, setDesktopDanmaku] = useState<DesktopDanmakuStatus>({
    visible: false,
    click_through: false,
  });
  const [hotkeyStatus, setHotkeyStatus] = useState<GlobalHotkeyStatusSnapshot>(
    DEFAULT_HOTKEY_STATUS,
  );
  const [rulesBankRequest, setRulesBankRequest] = useState<{
    bank: RulesBankId;
    seq: number;
  } | null>(null);
  const [focusSearchNonce, setFocusSearchNonce] = useState(0);
  const [lyricPickerOpenNonce, setLyricPickerOpenNonce] = useState(0);
  const [fallbackUpdate, setFallbackUpdate] = useState<UpdateCheckResult | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [downloadingUpdate, setDownloadingUpdate] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);

  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const updateModalOpenRef = useRef(false);
  updateModalOpenRef.current = updateModalOpen;
  const remoteModalOpenRef = useRef(false);
  remoteModalOpenRef.current = remoteModalOpen;
  const paletteOpenRef = useRef(false);
  paletteOpenRef.current = paletteOpen;
  const cheatsheetOpenRef = useRef(false);
  cheatsheetOpenRef.current = cheatsheetOpen;
  const tutorialOpenRef = useRef(false);
  tutorialOpenRef.current = tutorialOpen;
  const drawerOpenRef = useRef(false);
  drawerOpenRef.current = drawerOpen;
  const desktopLyricsRef = useRef(desktopLyrics);
  desktopLyricsRef.current = desktopLyrics;
  const desktopDanmakuRef = useRef(desktopDanmaku);
  desktopDanmakuRef.current = desktopDanmaku;
  const hotkeyStatusRef = useRef(hotkeyStatus);
  hotkeyStatusRef.current = hotkeyStatus;
  const lastLockHintToastRef = useRef(0);
  const tabRef = useRef<NavTab>("stage");
  tabRef.current = tab;

  const [videoSeekSignal, setVideoSeekSignal] = useState<{
    seq: number;
    trackId: string;
    secs: number;
  } | null>(null);
  const [locateRequest, setLocateRequest] = useState<LocateTrackRequest | null>(null);
  const locateSeqRef = useRef(0);
  const toastTimersRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    return () => {
      toastTimersRef.current.forEach((id) => window.clearTimeout(id));
      toastTimersRef.current.clear();
    };
  }, []);

  const theme = useStageThemeStore((s) => s.theme);
  const accentMode = useStageThemeStore((s) => s.accentMode);
  const stageView = useStageThemeStore((s) => s.stageView);
  const setStageView = useStageThemeStore((s) => s.setStageView);
  const inTauri = isTauriRuntime();

  const handleToggleUseIdlePlaylist = useCallback(() => {
    const latest = getStageSnapshot()?.config;
    if (!latest) return;
    void patchDesktopConfig(
      (cfg) => ({ use_idle_playlist: !cfg.use_idle_playlist }),
      { debounceMs: 0 },
      latest,
    ).catch(() => {});
  }, []);

  const activeCoverUrl = shellMeta.activeCoverUrl;
  const activeTitle = shellMeta.activeTitle;

  const activeCoverRef = useRef<string | null>(null);
  activeCoverRef.current = activeCoverUrl;
  const activeTitleRef = useRef<string>("");
  activeTitleRef.current = activeTitle;

  const coverPalette = useCoverColors(
    activeCoverUrl,
    Boolean(activeCoverUrl),
    shellMeta.serverPort,
  );

  // Sync OKLab palette tokens & ambient aura RGB to CSS custom properties
  useEffect(() => {
    applyStagePaletteToDocument(theme, accentMode, coverPalette?.primary ?? null);
  }, [theme, accentMode, coverPalette?.primary]);

  // FLIP-morph smoothly between Cinema Stage and Playbill Mosaic
  const handleSelectStageView = useCallback(
    (next: StageViewMode) => {
      const cur = useStageThemeStore.getState().stageView;
      if (tabRef.current !== "stage") {
        setTab("stage");
      }
      if (cur === next) return;
      if (activeCoverRef.current) {
        launchStageViewMorph({
          src: activeCoverRef.current,
          title: activeTitleRef.current,
        });
      }
      setStageView(next);
    },
    [setStageView],
  );

  const handleToggleStageView = useCallback(() => {
    const cur = useStageThemeStore.getState().stageView;
    handleSelectStageView(cur === "cinema" ? "carousel" : "cinema");
  }, [handleSelectStageView]);

  // Subscribe to backend engine snapshot & live events into slice-based `stageStore`
  useEffect(() => {
    let mounted = true;
    fireflyApi
      .getSnapshot()
      .then((snap) => {
        if (mounted) hydrateStageSnapshot(snap);
      })
      .catch(() => {});

    const unsub = fireflyApi.subscribeEvents((ev: EngineEvent) => {
      if (!mounted) return;
      if (ev.event === "video_seek") {
        setVideoSeekSignal((prev) => ({
          seq: (prev?.seq ?? 0) + 1,
          trackId: ev.data.track_id,
          secs: ev.data.position_secs,
        }));
      } else if (ev.event === "toast") {
        setToasts((prev) => [...prev.slice(-3), ev.data]);
        const tid = window.setTimeout(() => {
          toastTimersRef.current.delete(tid);
          setToasts((prev) => prev.filter((t) => t.id !== ev.data.id));
        }, 4200);
        toastTimersRef.current.add(tid);
        return;
      }
      applyStageEngineEvent(ev);
    });

    return () => {
      mounted = false;
      unsub();
    };
  }, []);

  // Subscribe to independent Desktop Teleprompter state in Tauri
  useEffect(() => {
    if (!inTauri) return;
    fireflyApi
      .getDesktopLyricsState()
      .then(setDesktopLyrics)
      .catch(() => {});
    return fireflyApi.subscribeDesktopLyricsState(setDesktopLyrics);
  }, [inTauri]);

  // Subscribe to independent Desktop Floating Danmaku window state in Tauri
  useEffect(() => {
    if (!inTauri) return;
    fireflyApi
      .getDesktopDanmakuState()
      .then(setDesktopDanmaku)
      .catch(() => {});
    return fireflyApi.subscribeDesktopDanmakuState(setDesktopDanmaku);
  }, [inTauri]);

  // Subscribe to Windows native OS Global Hotkeys status & lock state
  useEffect(() => {
    if (!inTauri) return;
    fireflyApi
      .getGlobalHotkeyStatus()
      .then(setHotkeyStatus)
      .catch(() => {});
    return fireflyApi.subscribeGlobalHotkeyStatus(setHotkeyStatus);
  }, [inTauri]);

  // Light background poll for online mobile remote devices so top bar badge stays fresh
  useEffect(() => {
    if (!inTauri) return;
    let alive = true;
    const poll = () => {
      fireflyApi
        .getRemotePairingInfo()
        .then((res) => {
          if (alive) setRemoteOnlineCount(res.devices.filter((d) => d.online).length);
        })
        .catch(() => {});
    };
    poll();
    const id = window.setInterval(poll, 12000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [inTauri]);

  const pushLocalToast = useCallback(
    (level: ToastNotice["level"], title: string, detail = "") => {
      const notice: ToastNotice = {
        id: `upd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        level,
        title,
        detail,
        timestamp_ms: Date.now(),
      };
      setToasts((prev) => [...prev.slice(-3), notice]);
      const tid = window.setTimeout(() => {
        toastTimersRef.current.delete(tid);
        setToasts((prev) => prev.filter((t) => t.id !== notice.id));
      }, 4500);
      toastTimersRef.current.add(tid);
    },
    [],
  );

  useEffect(() => {
    registerActionErrorReporter((title, detail) => pushLocalToast("error", title, detail));
    return () => registerActionErrorReporter(null);
  }, [pushLocalToast]);

  const handleOpenRoomAuth = useCallback(() => {
    setTab("room");
  }, []);

  const handleLocateNowPlaying = useCallback(() => {
    const snap = getStageSnapshot();
    const loc = locateNowPlayingInPlaylists(snap);
    if (!loc) {
      pushLocalToast(
        "info",
        "当前歌曲不在曲目册中",
        snap?.now_playing
          ? `《${snap.now_playing.item.media.title}》来自观众点播或临时曲目`
          : "目前没有正在播放的歌曲",
      );
      return;
    }
    locateSeqRef.current += 1;
    setLocateRequest({
      seq: locateSeqRef.current,
      playlistId: loc.playlistId,
      itemId: loc.itemId,
    });
    setTab("playlists");
  }, [pushLocalToast]);

  const handleOpenCurrentVideoInBrowser = useCallback(async () => {
    const snap = getStageSnapshot();
    const np = snap?.now_playing;
    if (!snap || !np) return;
    const videoEl = previewVideoRef.current;
    const liveSecs =
      np.effective_mode === "video_stage" &&
      videoEl &&
      Number.isFinite(videoEl.currentTime) &&
      videoEl.currentTime > 0
        ? videoEl.currentTime
        : np.position_secs ?? 0;
    const url = extractBilibiliVideoUrl(np.item, liveSecs);
    if (!url) {
      pushLocalToast("warning", "当前曲目不是 B 站视频", "无法生成浏览器跳转链接");
      return;
    }
    // Auto-pause Canto playback before handing off to browser so there is zero double-audio echo
    const pausedCanto = snap.status === "playing";
    if (pausedCanto) {
      await fireflyApi.togglePause().catch(() => {});
    }
    try {
      await fireflyApi.openExternalUrl(url);
      const stamp = liveSecs >= 1 ? `从 ${formatTime(liveSecs)} 续播` : "从头播放";
      pushLocalToast(
        "success",
        "已在浏览器打开 B 站视频",
        pausedCanto ? `${stamp}，已自动暂停歌匣防止回音` : stamp,
      );
    } catch (e) {
      pushLocalToast("error", "打开浏览器失败", String(e));
    }
  }, [pushLocalToast]);

  const handleOpenShortcutsSettings = useCallback(() => {
    setPaletteOpen(false);
    setCheatsheetOpen(false);
    setTab("rules");
    setRulesBankRequest((prev) => ({ bank: "shortcuts", seq: (prev?.seq ?? 0) + 1 }));
  }, []);

  const handleOpenDanmakuRules = useCallback(() => {
    setDrawerOpen(false);
    setPaletteOpen(false);
    setCheatsheetOpen(false);
    setTab("rules");
    setRulesBankRequest((prev) => ({ bank: "danmaku", seq: (prev?.seq ?? 0) + 1 }));
  }, []);

  const handleToggleHotkeyLock = useCallback(() => {
    if (inTauri) {
      fireflyApi
        .toggleHotkeyLock()
        .then((next) => {
          setHotkeyStatus(next);
          if (next.manual_locked) {
            const scLock = getActionShortcutLabel(
              getStageSnapshot()?.config,
              "toggle_hotkey_lock",
            );
            pushLocalToast(
              "warning",
              "快捷键已锁定（打游戏防误触）",
              scLock
                ? `普通全局热键已归还给游戏，按 ${scLock} 或点顶栏小锁随时解锁`
                : "普通全局热键已归还给游戏，右键系统托盘或点顶栏小锁随时解锁",
            );
          } else if (next.auto_locked_app && next.auto_lock_bypassed) {
            pushLocalToast(
              "info",
              `已为「${next.auto_locked_app}」临时放行热键`,
              "切出当前窗口后自动恢复防误触保护",
            );
          } else {
            pushLocalToast("success", "快捷键已解锁", "所有全局热键与窗口快捷键均已恢复");
          }
        })
        .catch(() => {});
    } else {
      setHotkeyStatus((prev) => {
        const nextLocked = !prev.manual_locked;
        pushLocalToast(
          nextLocked ? "warning" : "success",
          nextLocked ? "应用内快捷键已锁定" : "应用内快捷键已解锁",
        );
        return {
          ...prev,
          manual_locked: nextLocked,
          effective_locked: nextLocked,
        };
      });
    }
  }, [inTauri, pushLocalToast]);

  const handleToggleDesktopLyrics = useCallback(() => {
    fireflyApi
      .toggleDesktopLyrics()
      .then(setDesktopLyrics)
      .catch((err) => reportActionError("切换桌面提词器", err));
  }, []);

  const handleToggleClickThrough = useCallback(() => {
    fireflyApi
      .setDesktopLyricsClickThrough(!desktopLyricsRef.current.click_through)
      .then(setDesktopLyrics)
      .catch((err) => reportActionError("切换提词器穿透锁", err));
  }, []);

  const handleToggleDesktopDanmaku = useCallback(() => {
    fireflyApi
      .toggleDesktopDanmaku()
      .then(setDesktopDanmaku)
      .catch((err) => reportActionError("切换桌面弹幕姬", err));
  }, []);

  const handleToggleDanmakuClickThrough = useCallback(() => {
    fireflyApi
      .setDesktopDanmakuClickThrough(!desktopDanmakuRef.current.click_through)
      .then(setDesktopDanmaku)
      .catch((err) => reportActionError("切换弹幕窗穿透锁", err));
  }, []);

  const syncLocalVideoPreviewSeek = useCallback((targetSecs: number) => {
    const snap = getStageSnapshot();
    if (previewVideoRef.current) {
      try {
        previewVideoRef.current.currentTime = targetSecs;
      } catch {
        // ignore
      }
    }
    if (snap?.now_playing?.effective_mode === "video_stage") {
      setVideoSeekSignal((prev) => ({
        seq: (prev?.seq ?? 0) + 1,
        trackId: snap.now_playing!.item.id,
        secs: targetSecs,
      }));
    }
  }, []);

  const executeShortcutAction = useCallback(
    (actionId: ShortcutActionId) => {
      const snap = getStageSnapshot();
      if (!snap) return;

      switch (actionId) {
        case "open_command_palette":
          setCheatsheetOpen(false);
          setPaletteOpen((prev) => !prev);
          return;
        case "open_shortcuts_help":
          setPaletteOpen(false);
          setCheatsheetOpen((prev) => !prev);
          return;
        case "toggle_hotkey_lock":
          handleToggleHotkeyLock();
          return;
        case "toggle_stage_view":
          setPaletteOpen(false);
          handleToggleStageView();
          return;
        case "toggle_rack_drawer":
          setDrawerOpen((prev) => !prev);
          return;
        case "focus_search":
          setPaletteOpen(false);
          setCheatsheetOpen(false);
          setTab("search");
          setFocusSearchNonce((n) => n + 1);
          return;
        case "open_mobile_remote":
          if (inTauri) setRemoteModalOpen((v) => !v);
          return;
        case "nav_stage":
          setPaletteOpen(false);
          setTab("stage");
          return;
        case "nav_search":
          setPaletteOpen(false);
          setTab("search");
          return;
        case "nav_playlists":
          setPaletteOpen(false);
          setTab("playlists");
          return;
        case "nav_overlay":
          setPaletteOpen(false);
          setTab("overlay");
          return;
        case "nav_room":
          setPaletteOpen(false);
          setTab("room");
          return;
        case "nav_rules":
          setPaletteOpen(false);
          setTab("rules");
          return;
        case "play_pause":
          if (snap.now_playing && snap.status !== "error") {
            fireflyApi.togglePause().catch((err) => reportActionError("切换播放/暂停", err));
          } else if (getAutoPlayMode(snap.config.diange) !== "manual_all") {
            fireflyApi.playNext().catch((err) => reportActionError("播放下一首", err));
          }
          return;
        case "next_track":
          fireflyApi.playNext().catch((err) => reportActionError("切换下一首", err));
          return;
        case "stop_playback":
          fireflyApi.stopPlayback().catch((err) => reportActionError("停止播放", err));
          return;
        case "restart_track": {
          if (!snap.now_playing) return;
          fireflyApi.seekPlayback(0).catch((err) => reportActionError("从头重播", err));
          syncLocalVideoPreviewSeek(0);
          pushLocalToast("info", "已从头重播本首", snap.now_playing.item.media.title);
          return;
        }
        case "seek_backward":
        case "seek_forward": {
          const np = snap.now_playing;
          if (!np) return;
          const dur = Math.max(np.duration_secs || 0, np.item.media.duration_secs || 0);
          const cur =
            np.effective_mode === "video_stage" && previewVideoRef.current
              ? previewVideoRef.current.currentTime
              : np.position_secs || 0;
          const delta = actionId === "seek_forward" ? 5 : -5;
          const target = dur > 0 ? Math.max(0, Math.min(dur, cur + delta)) : Math.max(0, cur + delta);
          fireflyApi.seekPlayback(target).catch((err) => reportActionError("调整播放进度", err));
          syncLocalVideoPreviewSeek(target);
          return;
        }
        case "cycle_play_order": {
          const order: PlayOrderMode[] = ["sequential", "shuffle", "repeat_one"];
          const curIdx = Math.max(0, order.indexOf(snap.config.play_order_mode));
          const next = order[(curIdx + 1) % order.length];
          fireflyApi
            .setPlayOrderMode(next)
            .catch((err) => reportActionError("切换播放顺序", err));
          const labels: Record<PlayOrderMode, string> = {
            sequential: "顺序播放",
            shuffle: "随机漫游",
            repeat_one: "单曲循环",
          };
          pushLocalToast("info", `播放顺序：${labels[next]}`);
          return;
        }
        case "open_video_in_browser":
          void handleOpenCurrentVideoInBrowser();
          return;
        case "volume_up":
        case "volume_down": {
          const delta = actionId === "volume_up" ? 0.05 : -0.05;
          if (snap.now_playing?.effective_mode === "video_stage") {
            const cur = snap.config.video_volume ?? snap.config.volume;
            fireflyApi
              .setVideoVolume(Math.max(0, Math.min(1, cur + delta)))
              .catch((err) => reportActionError("调整视频音量", err));
          } else {
            fireflyApi
              .setVolume(Math.max(0, Math.min(1, snap.config.volume + delta)))
              .catch((err) => reportActionError("调整音量", err));
          }
          return;
        }
        case "video_volume_up":
        case "video_volume_down": {
          const delta = actionId === "video_volume_up" ? 0.05 : -0.05;
          const cur = snap.config.video_volume ?? snap.config.volume;
          fireflyApi
            .setVideoVolume(Math.max(0, Math.min(1, cur + delta)))
            .catch((err) => reportActionError("调整视频音量", err));
          return;
        }
        case "toggle_mute":
          fireflyApi
            .setMuted(!snap.config.muted)
            .catch((err) => reportActionError("切换静音状态", err));
          return;
        case "pitch_down":
          fireflyApi
            .adjustPitch(-1)
            .catch((err) => pushLocalToast("warning", "当前无法降调", String(err)));
          return;
        case "pitch_up":
          fireflyApi
            .adjustPitch(1)
            .catch((err) => pushLocalToast("warning", "当前无法升调", String(err)));
          return;
        case "pitch_reset":
          fireflyApi.resetPitch().catch((err) => reportActionError("恢复原调", err));
          return;
        case "toggle_stage_lyric_plane": {
          const sp = snap.config.spout;
          if (sp?.stage_composite?.enabled && sp.composite_options?.effect_layer_mode === "fg_only") {
            fireflyApi
              .toggleStageLyricPlane()
              .then((res) => {
                pushLocalToast(
                  "info",
                  res.effective_plane === "front"
                    ? "舞台歌词已置前（皮套前）"
                    : "舞台歌词已置后（皮套后）",
                  res.overridden ? "已为当前歌曲临时覆盖自动规则" : "已实时无闪烁切换",
                );
              })
              .catch((err) => reportActionError("切换歌词前后层", err));
          }
          return;
        }
        case "toggle_desktop_lyrics":
          if (inTauri) handleToggleDesktopLyrics();
          return;
        case "toggle_desktop_lyrics_lock":
          if (inTauri) handleToggleClickThrough();
          return;
        case "toggle_desktop_danmaku":
          if (inTauri) handleToggleDesktopDanmaku();
          return;
        case "toggle_desktop_danmaku_lock":
          if (inTauri) handleToggleDanmakuClickThrough();
          return;
        case "toggle_danmaku_tts": {
          import("./components/danmaku/danmakuTts")
            .then(({ danmakuTtsController }) => {
              if (!snap.config.danmaku?.tts_enabled) {
                pushLocalToast(
                  "info",
                  "离线弹幕播报尚未开启",
                  "可在「06 规则 → 06 弹幕姬 · TTS · 屏蔽」中一键启用",
                );
                return;
              }
              const muted = danmakuTtsController.toggleSessionMuted();
              pushLocalToast(
                muted ? "warning" : "success",
                muted ? "弹幕离线播报已静音" : "弹幕离线播报已恢复",
                muted ? "已立即清空播报队列，再按快捷键即可恢复" : "新弹幕与高优 SC / 上舰将自动朗读",
              );
            })
            .catch(() => {});
          return;
        }
        case "skip_danmaku_tts": {
          import("./components/danmaku/danmakuTts")
            .then(({ danmakuTtsController }) => {
              const skipped = danmakuTtsController.skipCurrent();
              if (skipped) {
                pushLocalToast("info", "已跳过当前朗读弹幕");
              }
            })
            .catch(() => {});
          return;
        }
        case "open_lyric_picker":
          setLyricPickerOpenNonce((n) => n + 1);
          return;
        case "lyric_offset_earlier":
        case "lyric_offset_later":
        case "lyric_offset_reset": {
          const isExt =
            snap.capture?.active_source &&
            snap.capture.active_source !== "internal" &&
            snap.stage_output?.title;
          const curOffset = isExt
            ? snap.stage_output?.track_lyric_offset_ms ?? 0
            : snap.now_playing?.track_lyric_offset_ms ?? 0;
          const nextOffset =
            actionId === "lyric_offset_earlier"
              ? curOffset + 100
              : actionId === "lyric_offset_later"
              ? curOffset - 100
              : 0;
          fireflyApi
            .setTrackLyricOffsetMs(nextOffset)
            .then((applied) => {
              const txt =
                applied === 0
                  ? "0ms（已归零）"
                  : applied > 0
                  ? `提前 +${applied}ms`
                  : `延后 ${applied}ms`;
              pushLocalToast("info", `本首歌词偏移：${txt}`);
            })
            .catch((err) => reportActionError("调整歌词偏移", err));
          return;
        }
        case "toggle_spout_master": {
          if (!snap.config.spout) return;
          const nextSpout = {
            ...snap.config.spout,
            master_enabled: !snap.config.spout.master_enabled,
          };
          const req = inTauri
            ? fireflyApi.applySpoutConfig(nextSpout)
            : patchDesktopConfig({ spout: nextSpout }, { debounceMs: 0 }, snap.config);
          req
            .then(() => {
              pushLocalToast(
                "info",
                nextSpout.master_enabled ? "Spout2 画面直连已开启" : "Spout2 画面直连已暂停",
              );
            })
            .catch((err) => pushLocalToast("error", "切换 Spout2 失败", String(err)));
          return;
        }
        case "toggle_global_video": {
          const next = !snap.config.global_video_enabled;
          // Rust `set_global_video_enabled` already emits the official ToastNotice
          fireflyApi
            .setGlobalVideoEnabled(next)
            .catch((err) => reportActionError("切换视频播放开关", err));
          return;
        }
        case "effect_next_mode":
        case "effect_prev_mode": {
          const curMode = snap.config.overlay.effect?.mode || "fume";
          const dir = actionId === "effect_next_mode" ? 1 : -1;
          void import("./components/darkroom/darkroomPresets")
            .then(({ EFFECT_VISUALIZER_PRESETS }) => {
              const latest = getStageSnapshot();
              if (!latest?.config.overlay.effect) return;
              const builtIns = EFFECT_VISUALIZER_PRESETS.map((p) => ({ id: p.id, name: p.name }));
              const idx = builtIns.findIndex((p) => p.id === curMode);
              const nextIdx =
                dir > 0
                  ? (idx + 1 + builtIns.length) % builtIns.length
                  : idx <= 0
                  ? builtIns.length - 1
                  : idx - 1;
              const chosen = builtIns[nextIdx];
              if (!chosen) return;
              patchDesktopConfig(
                (cfg) => ({
                  overlay: {
                    ...cfg.overlay,
                    effect: { ...(cfg.overlay.effect ?? latest.config.overlay.effect!), mode: chosen.id },
                  },
                }),
                { debounceMs: 0 },
                latest.config,
              )
                .then(() => {
                  pushLocalToast("info", `特效 PV 皮肤：${chosen.name}`);
                })
                .catch((err) => reportActionError("切换特效 PV 皮肤", err));
            })
            .catch((err) => reportActionError("载入特效预设列表", err));
          return;
        }
        case "toggle_theme": {
          const curTheme = useStageThemeStore.getState().theme;
          const effMotion = resolveEffectiveMotionLevel(useUiMotionStore.getState());
          switchThemeWithRipple(
            curTheme === "nocturne" ? "playbill" : "nocturne",
            { x: window.innerWidth / 2, y: window.innerHeight / 2 },
            effMotion !== "off",
            coverPalette?.primary ?? null,
          );
          return;
        }
        case "toggle_diange_enabled": {
          const nextEnabled = !snap.config.diange.enabled;
          patchDesktopConfig(
            (cfg) => ({ diange: { ...cfg.diange, enabled: nextEnabled } }),
            { debounceMs: 0 },
            snap.config,
          )
            .then(() => {
              pushLocalToast(
                nextEnabled ? "success" : "warning",
                nextEnabled ? "已恢复观众弹幕点歌" : "已截单 · 暂停观众弹幕点歌",
              );
            })
            .catch((err) => reportActionError("切换观众点歌开关", err));
          return;
        }
        case "cycle_auto_play_mode": {
          const modes: AutoPlayMode[] = ["auto_all", "audio_only_auto", "manual_all"];
          const cur = getAutoPlayMode(snap.config.diange);
          const next = modes[(modes.indexOf(cur) + 1) % modes.length];
          fireflyApi
            .setAutoPlayMode(next)
            .catch((err) => reportActionError("切换接播策略", err));
          const labels: Record<AutoPlayMode, string> = {
            auto_all: "全自动接播（歌+视频）",
            audio_only_auto: "仅歌自动 · 视频待点击",
            manual_all: "纯手动点单",
          };
          pushLocalToast("info", `接播策略：${labels[next]}`);
          return;
        }
        case "locate_now_playing":
          handleLocateNowPlaying();
          return;
        case "clear_queue":
          fireflyApi
            .clearQueue()
            .then(() => pushLocalToast("warning", "已清空观众待播队列"))
            .catch((err) => reportActionError("清空待播队列", err));
          return;
        case "toggle_main_window":
          return;
      }
    },
    [
      inTauri,
      coverPalette?.primary,
      handleLocateNowPlaying,
      handleOpenCurrentVideoInBrowser,
      handleToggleClickThrough,
      handleToggleDesktopLyrics,
      handleToggleHotkeyLock,
      handleToggleStageView,
      pushLocalToast,
      syncLocalVideoPreviewSeek,
    ],
  );

  // Listen to UI-bound actions forwarded from native Windows Global Hotkeys
  useEffect(() => {
    if (!inTauri) return;
    return fireflyApi.subscribeGlobalHotkeyTriggered((payload) => {
      if (payload.action_id === "sync_video_seek_0") {
        syncLocalVideoPreviewSeek(0);
        return;
      }
      if (payload.action_id.startsWith("sync_video_seek:")) {
        const secs = Number(payload.action_id.slice("sync_video_seek:".length));
        if (Number.isFinite(secs)) syncLocalVideoPreviewSeek(secs);
        return;
      }
      if (payload.action_id in SHORTCUT_ACTION_MAP) {
        executeShortcutAction(payload.action_id as ShortcutActionId);
      }
    });
  }, [inTauri, executeShortcutAction, syncLocalVideoPreviewSeek]);

  // Unified App-Level Shortcut Dispatcher (Single Source of Truth: `utils/shortcuts.ts`)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // Never intercept while user is recording a new keybind
      if (isShortcutRecording()) return;

      if (e.key === "Escape") {
        if (tutorialOpenRef.current) return; // BeginnerGuideModal handles Escape itself
        if (cheatsheetOpenRef.current) return; // ShortcutsCheatsheetModal handles Escape itself
        if (paletteOpenRef.current) return; // CommandPalette handles Escape itself
        if (remoteModalOpenRef.current) return; // MobileRemoteModal handles Escape itself
        if (updateModalOpenRef.current) {
          setUpdateModalOpen(false);
          return;
        }
        if (drawerOpenRef.current) {
          setDrawerOpen(false);
          return;
        }
        if (tabRef.current === "stage" && useStageThemeStore.getState().stageView === "carousel") {
          handleSelectStageView("cinema");
          return;
        }
      }

      const snap = getStageSnapshot();
      if (!snap) return;

      const combo = eventToCanonicalShortcut(e);
      if (!combo) return;

      const idx = resolveShortcutsIndex(snap.config);
      const actionId = idx.appComboToAction.get(combo);
      if (!actionId) return;

      const def = SHORTCUT_ACTION_MAP[actionId];
      if (!def) return;

      if (e.repeat && !def.repeatable) return;

      const hasModalOpen = Boolean(
        paletteOpenRef.current ||
          cheatsheetOpenRef.current ||
          tutorialOpenRef.current ||
          remoteModalOpenRef.current ||
          updateModalOpenRef.current ||
          document.querySelector('[role="dialog"], [aria-modal="true"]'),
      );
      if (
        hasModalOpen &&
        actionId !== "open_command_palette" &&
        actionId !== "open_shortcuts_help" &&
        actionId !== "toggle_hotkey_lock"
      ) {
        return;
      }

      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      let inTextInput =
        tag === "textarea" || tag === "select" || Boolean(target?.isContentEditable);
      if (!inTextInput && tag === "input") {
        const inputType = ((target as HTMLInputElement).type || "text").toLowerCase();
        const nonTextTypes = new Set([
          "range",
          "checkbox",
          "radio",
          "button",
          "submit",
          "reset",
          "color",
        ]);
        if (!nonTextTypes.has(inputType)) {
          inTextInput = true;
        } else if (e.code === "Space" && inputType !== "range") {
          return;
        }
      }
      if (tag === "button" && e.code === "Space" && !e.ctrlKey && !e.altKey && !e.metaKey) {
        return;
      }

      if (inTextInput) {
        const hasChordMod = e.ctrlKey || e.altKey || e.metaKey;
        if (!def.allowInInput || !hasChordMod) {
          return;
        }
      }

      // Enforce manual hotkey lock on regular in-app shortcuts when configured
      if (
        hotkeyStatusRef.current.manual_locked &&
        idx.config.lock_in_app_when_locked &&
        !def.lockExempt
      ) {
        e.preventDefault();
        const now = Date.now();
        if (now - lastLockHintToastRef.current > 4000) {
          lastLockHintToastRef.current = now;
          const unlockHint = getActionShortcutLabel(snap.config, "toggle_hotkey_lock");
          pushLocalToast(
            "warning",
            "快捷键当前已锁定",
            unlockHint ? `按 ${unlockHint} 或点顶栏小锁即可解锁` : "点击顶栏小锁即可解锁",
          );
        }
        return;
      }

      e.preventDefault();
      executeShortcutAction(actionId);
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [executeShortcutAction, handleSelectStageView, pushLocalToast]);

  const handleOpenTutorial = useCallback((chapterId?: string | null) => {
    setTutorialInitialChapter(chapterId ?? null);
    setTutorialOpen(true);
    setTutorialSeen(true);
    setWelcomeDismissed(true);
    try {
      window.localStorage.setItem(TUTORIAL_STORAGE_SEEN_KEY, "1");
    } catch {
      // ignore
    }
  }, []);

  const handleDismissWelcome = useCallback(() => {
    setWelcomeDismissed(true);
    setTutorialSeen(true);
    try {
      window.localStorage.setItem(TUTORIAL_STORAGE_SEEN_KEY, "1");
    } catch {
      // ignore
    }
  }, []);

  const handleTutorialDeepLink = useCallback(
    (action: TutorialDeepLinkAction) => {
      switch (action.kind) {
        case "room":
          setTab("room");
          return;
        case "search":
          setTab("search");
          setFocusSearchNonce((n) => n + 1);
          return;
        case "playlists":
          setTab("playlists");
          return;
        case "overlay":
          setOverlayFocusRequest((prev) => ({
            channel: action.channel,
            outputModal: action.outputModal ?? null,
            seq: (prev?.seq ?? 0) + 1,
          }));
          setTab("overlay");
          return;
        case "stage_rack":
          setTab("stage");
          setDrawerOpen(true);
          return;
        case "stage_teleprompter":
          setTab("stage");
          if (inTauri && !desktopLyricsRef.current.visible) {
            void handleToggleDesktopLyrics();
          } else if (!inTauri) {
            pushLocalToast("info", "桌面提词窗需在桌面端使用", "可在歌匣客户端底栏点「词」呼出");
          }
          return;
        case "mobile_remote":
          if (inTauri) {
            setRemoteModalOpen(true);
          } else {
            setTab("room");
          }
          return;
        case "rules_requests":
          setRulesBankRequest((prev) => ({ bank: "requests", seq: (prev?.seq ?? 0) + 1 }));
          setTab("rules");
          return;
        case "rules_shortcuts":
          setRulesBankRequest((prev) => ({ bank: "shortcuts", seq: (prev?.seq ?? 0) + 1 }));
          setTab("rules");
          return;
      }
    },
    [inTauri, handleToggleDesktopLyrics, pushLocalToast],
  );

  const handleCheckUpdate = useCallback(async () => {
    const currentUpd = getStageSnapshot()?.last_update_check;
    if (
      currentUpd &&
      (currentUpd.stage === "downloading" ||
        currentUpd.stage === "verifying" ||
        currentUpd.stage === "ready")
    ) {
      setUpdateModalOpen(true);
      return;
    }
    setCheckingUpdate(true);
    try {
      const res = await fireflyApi.checkForUpdates();
      setFallbackUpdate(res);
      setUpdateModalOpen(true);
    } catch (e) {
      pushLocalToast("error", "检查更新失败", String(e));
    } finally {
      setCheckingUpdate(false);
    }
  }, [pushLocalToast]);

  const handleNavigateStage = useCallback(() => setTab("stage"), []);
  const handleNavigateRoom = useCallback(() => setTab("room"), []);
  const handleNavigateSearch = useCallback(() => setTab("search"), []);
  const handleNavigatePlaylists = useCallback(() => setTab("playlists"), []);
  const handleOpenCommandPalette = useCallback(() => setPaletteOpen(true), []);
  const handleCloseCommandPalette = useCallback(() => setPaletteOpen(false), []);
  const handleOpenMobileRemote = useCallback(() => setRemoteModalOpen(true), []);
  const handleCloseMobileRemote = useCallback(() => setRemoteModalOpen(false), []);
  const handleOpenRackDrawer = useCallback(() => setDrawerOpen(true), []);
  const handleCloseRackDrawer = useCallback(() => setDrawerOpen(false), []);
  const handleToggleRackDrawer = useCallback(() => setDrawerOpen((v) => !v), []);
  const handleOpenCheatsheet = useCallback(() => setCheatsheetOpen(true), []);
  const handleCloseCheatsheet = useCallback(() => setCheatsheetOpen(false), []);
  const handleOpenTutorialDefault = useCallback(() => handleOpenTutorial(), [handleOpenTutorial]);
  const handleSeekVideoPreview = useCallback((secs: number) => {
    if (previewVideoRef.current) {
      try {
        previewVideoRef.current.currentTime = secs;
      } catch {
        // ignore
      }
    }
  }, []);

  const handleDownloadUpdate = async () => {
    if (downloadingUpdate) return;
    setDownloadingUpdate(true);
    try {
      const res = await fireflyApi.downloadUpdate();
      setFallbackUpdate(res);
    } catch (e) {
      pushLocalToast("error", "下载更新失败", String(e));
    } finally {
      setDownloadingUpdate(false);
    }
  };

  const handleCancelUpdateDownload = async () => {
    try {
      await fireflyApi.cancelUpdateDownload();
    } catch {
      // ignore
    }
  };

  const handleInstallUpdate = async () => {
    if (installingUpdate) return;
    setInstallingUpdate(true);
    try {
      await fireflyApi.installDownloadedUpdate();
    } catch (e) {
      setInstallingUpdate(false);
      pushLocalToast("error", "启动安装程序失败", String(e));
    }
  };

  const activeUpdate: UpdateCheckResult | null = shellMeta.lastUpdateCheck ?? fallbackUpdate;
  const isPlayingLive = shellMeta.isPlayingLive;

  return (
    <div
      className="canto-grain relative h-screen w-screen overflow-hidden"
      style={
        {
          "--canto-spine-edge": spinePinned ? "176px" : "56px",
        } as React.CSSProperties
      }
    >
      {/* Full-Bleed 100vw × 100vh Living Cover Atmosphere Backdrop */}
      <LivingBackdropCanvas
        coverUrl={activeCoverUrl}
        serverPort={shellMeta.serverPort}
        isPlaying={isPlayingLive}
        blurDeep={tab !== "stage" || paletteOpen}
      />

      {/* M-01: Two-Door Theater Launch Curtain */}
      <StageCurtainSplash ready={shellMeta.ready} />

      {/* M-02: Shared-Element Cover Flight & Cinema<->Mosaic FLIP Carrier */}
      <FlightPortal />

      {shellMeta.ready && (
        <>
          {/* Zero-Chrome Top Drag Strip + Naked Floating Top-Right Window Cluster */}
          <FramelessChromeSlot
            checkingUpdate={checkingUpdate}
            remoteOnlineCount={remoteOnlineCount}
            hotkeyStatus={hotkeyStatus}
            onToggleHotkeyLock={handleToggleHotkeyLock}
            onNavigateRoom={handleNavigateRoom}
            onCheckUpdate={handleCheckUpdate}
            onOpenCommandPalette={handleOpenCommandPalette}
            onOpenMobileRemote={handleOpenMobileRemote}
            onOpenTutorial={handleOpenTutorialDefault}
            showTutorialDot={!tutorialSeen}
          />

          {/* Left-Edge Breathing Architectural Spine (`2A`) */}
          <BreathingSpineSlot
            active={tab}
            onSelect={setTab}
            stageView={stageView}
            onToggleStageView={handleToggleStageView}
            pinned={spinePinned}
            onTogglePinned={handleToggleSpinePinned}
          />

          {/* Floating Developer Privilege Disclosure Pill (if unacknowledged) */}
          {shellMeta.showPrivilegeBanner && (
            <div
              className="canto-glass-sheet fixed top-12 z-40 flex max-w-[680px] flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-2 text-xs text-[var(--canto-ink)] transition-[left] duration-300 ease-out"
              style={{ left: "var(--canto-spine-edge, 64px)" }}
            >
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <ShieldAlert className="h-4 w-4 shrink-0 text-[var(--canto-accent)]" />
                <span className="truncate">
                  默认开发者联调账号 <strong className="canto-mono">UID: 8628183</strong>{" "}
                  已启用，可在「06 规则」随时一键关闭。
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setTab("rules")}
                  className="rounded-full border border-[var(--canto-hairline-strong)] px-2.5 py-0.5 text-[10px] hover:border-[var(--canto-accent)]"
                >
                  查看
                </button>
                <button
                  type="button"
                  onClick={() =>
                    patchDesktopConfig(
                      { privilege_notice_acknowledged: true },
                      { debounceMs: 0 },
                      getStageSnapshot()?.config,
                    ).catch((err) => reportActionError("保存提示确认状态", err))
                  }
                  className="rounded-full bg-[var(--canto-cta-bg)] px-2.5 py-0.5 text-[10px] font-semibold text-[var(--canto-cta-ink)]"
                >
                  已知晓
                </button>
              </div>
            </div>
          )}

          {/* FULL-BLEED 100vw × 100vh MAIN THEATER VIEWPORT (shifts cleanly when left spine is pinned) */}
          <main
            className={`relative h-full w-full overflow-hidden transition-[padding-left] duration-300 ease-out ${
              spinePinned ? "pl-[118px]" : "pl-0"
            }`}
          >
            {/* Keep StageDashboard mounted underneath so backstage BV <video> never stops across transitions */}
            <div
              className={
                tab === "stage"
                  ? "h-full w-full"
                  : "pointer-events-none invisible absolute inset-0 opacity-0"
              }
              aria-hidden={tab !== "stage"}
            >
              <StagePageTransition tab="stage" active={tab === "stage"}>
                <AppErrorBoundary scopeLabel="直播舞台控制台">
                  <StageDashboardSlot
                    videoSeekSignal={videoSeekSignal}
                    previewVideoRef={previewVideoRef}
                    onSelectStageView={handleSelectStageView}
                    onOpenSearch={handleNavigateSearch}
                    onOpenRackDrawer={handleOpenRackDrawer}
                    onLocateNowPlaying={handleLocateNowPlaying}
                    onOpenVideoInBrowser={handleOpenCurrentVideoInBrowser}
                    onOpenTutorial={handleOpenTutorialDefault}
                  />
                </AppErrorBoundary>
              </StagePageTransition>
            </div>

            {tab !== "stage" && (
              <div className="relative h-full w-full overflow-hidden">
                <StagePageTransition tab={tab}>
                  <AppErrorBoundary
                    scopeLabel="工作台页面"
                    resetKey={tab}
                    onReturnHome={handleNavigateStage}
                  >
                    <Suspense fallback={<LazyTabFallback />}>
                      <NonStageTabSlot
                        tab={tab}
                        focusSearchNonce={focusSearchNonce}
                        locateRequest={locateRequest}
                        overlayFocusRequest={overlayFocusRequest}
                        remoteOnlineCount={remoteOnlineCount}
                        inTauri={inTauri}
                        hotkeyStatus={hotkeyStatus}
                        rulesBankRequest={rulesBankRequest}
                        checkingUpdate={checkingUpdate}
                        onOpenPlaylists={handleNavigatePlaylists}
                        onNavigateStage={handleNavigateStage}
                        onOpenRoomAuth={handleOpenRoomAuth}
                        onLocateNowPlaying={handleLocateNowPlaying}
                        onToggleUseIdlePlaylist={handleToggleUseIdlePlaylist}
                        onOpenMobileRemote={handleOpenMobileRemote}
                        onToggleHotkeyLock={handleToggleHotkeyLock}
                        onCheckUpdate={handleCheckUpdate}
                      />
                    </Suspense>
                  </AppErrorBoundary>
                </StagePageTransition>
              </div>
            )}
          </main>

          {/* Bottom-Center Sculptural Floating Optical Transport Capsule */}
          <FloatingTransportSlot
            activeTab={tab}
            desktopLyrics={desktopLyrics}
            drawerOpen={drawerOpen}
            lyricPickerOpenNonce={lyricPickerOpenNonce}
            onNavigateStage={handleNavigateStage}
            onToggleDesktopLyrics={handleToggleDesktopLyrics}
            onToggleClickThrough={handleToggleClickThrough}
            onSeekVideoPreview={handleSeekVideoPreview}
          />

          {/* Bottom-Right Floating Twin Orbs (Backstage Pass + Stage Utility Popover) */}
          <StageUtilitySlot
            drawerOpen={drawerOpen}
            coverPrimaryHex={coverPalette?.primary ?? null}
            onToggleDrawer={handleToggleRackDrawer}
            onSelectStageView={handleSelectStageView}
          />

          {/* Single-Owner Headless Offline TTS Runtime (lazy-loaded only when tts_enabled === true) */}
          <DanmakuTtsRuntimeSlot />

          {/* Right-Edge Broadcast Teletype & Hardware Patchbay Rack (`2A`, Ctrl+D) */}
          {drawerOpen && (
        <BroadcastRackDrawerSlot
          onClose={handleCloseRackDrawer}
          desktopDanmaku={desktopDanmaku}
          inTauri={inTauri}
          onToggleDesktopDanmaku={handleToggleDesktopDanmaku}
          onToggleDanmakuClickThrough={handleToggleDanmakuClickThrough}
          onOpenDanmakuRules={handleOpenDanmakuRules}
        />
      )}

          {/* M-06: Full-Bleed Bokeh Command Stage (`Ctrl+K`) */}
          {paletteOpen && (
            <CommandPaletteSlot
              desktopLyrics={desktopLyrics}
              coverPrimaryHex={coverPalette?.primary ?? null}
              inTauri={inTauri}
              hotkeyStatus={hotkeyStatus}
              onClose={handleCloseCommandPalette}
              onNavigate={setTab}
              onToggleStageView={handleToggleStageView}
              onToggleDesktopLyrics={handleToggleDesktopLyrics}
              onToggleClickThrough={handleToggleClickThrough}
              onToggleRackDrawer={handleToggleRackDrawer}
              onOpenMobileRemote={handleOpenMobileRemote}
              onCheckUpdate={handleCheckUpdate}
              onLocateNowPlaying={handleLocateNowPlaying}
              onOpenVideoInBrowser={handleOpenCurrentVideoInBrowser}
              onToggleHotkeyLock={handleToggleHotkeyLock}
              onOpenShortcutsSettings={handleOpenShortcutsSettings}
              onOpenShortcutsHelp={handleOpenCheatsheet}
              onOpenTutorial={handleOpenTutorialDefault}
            />
          )}

          {/* Beginner Illustrated & Animated Tutorial Guide */}
          {tutorialOpen && (
            <Suspense fallback={null}>
              <BeginnerGuideModal
                open={tutorialOpen}
                initialChapterId={tutorialInitialChapter}
                onClose={() => setTutorialOpen(false)}
                onExecuteDeepLink={handleTutorialDeepLink}
              />
            </Suspense>
          )}

          {/* Gentle Non-Intrusive First-Run Welcome Card (only for brand-new users) */}
          {!tutorialSeen && !welcomeDismissed && !tutorialOpen && shellMeta.isBrandNewUser && (
            <div className="canto-glass-sheet animate-toast-in fixed bottom-[86px] left-[66px] z-40 w-[320px] max-w-[calc(100vw-88px)] rounded-2xl border border-[var(--canto-accent)]/45 p-4 text-[var(--canto-ink)] shadow-[0_18px_48px_rgba(0,0,0,0.45)]">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--canto-accent-soft)] text-[var(--canto-accent)]">
                    <BookOpen className="h-3.5 w-3.5" />
                  </span>
                  <div>
                    <div className="text-xs font-semibold">第一次用歌匣？</div>
                    <div className="text-[10.5px] text-[var(--canto-ink-secondary)]">
                      3 分钟动图教程，手把手连房间与接画面
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleDismissWelcome}
                  aria-label="忽略新手欢迎提示"
                  className="rounded-full p-1 text-[var(--canto-ink-muted)] hover:bg-[var(--canto-surface-hover)] hover:text-[var(--canto-ink)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="mt-3 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleOpenTutorial("01-connect-room")}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full bg-[var(--canto-cta-bg)] px-3 py-1.5 text-[11.5px] font-semibold text-[var(--canto-cta-ink)] shadow-sm transition-transform hover:scale-[1.02]"
                >
                  看动图新手教程 →
                </button>
                <button
                  type="button"
                  onClick={handleDismissWelcome}
                  className="rounded-full border border-[var(--canto-hairline)] px-3 py-1.5 text-[11px] text-[var(--canto-ink-secondary)] hover:border-[var(--canto-hairline-strong)] hover:text-[var(--canto-ink)]"
                >
                  先自己逛逛
                </button>
              </div>
            </div>
          )}

          {/* Instant Shortcut Cheatsheet Overlay (`Ctrl+/`) */}
          {cheatsheetOpen && (
            <ShortcutsCheatsheetSlot
              hotkeyStatus={hotkeyStatus}
              onClose={handleCloseCheatsheet}
              onOpenCustomize={handleOpenShortcutsSettings}
              onToggleHotkeyLock={handleToggleHotkeyLock}
            />
          )}

          {/* Mobile Wireless Remote Pairing & Device Management Modal */}
          {remoteModalOpen && (
            <MobileRemoteModalSlot
              onClose={handleCloseMobileRemote}
              onOnlineCountChange={setRemoteOnlineCount}
              onToast={pushLocalToast}
            />
          )}

          {/* Floating Frosted Toast Stack (above modals, shifts left when Backstage Pass Drawer is open) */}
          {toasts.length > 0 && (
            <div
              className={`pointer-events-none fixed bottom-20 z-[110] flex w-80 max-w-[calc(100vw-2.5rem)] flex-col gap-2 transition-[right] duration-300 ease-out ${
                drawerOpen ? "right-[426px]" : "right-5"
              }`}
            >
              {toasts.map((t) => {
                const borderAccent =
                  t.level === "error"
                    ? "border-l-[var(--canto-on-air)]"
                    : t.level === "warning"
                    ? "border-l-[var(--canto-accent)]"
                    : t.level === "success"
                    ? "border-l-emerald-500"
                    : "border-l-[var(--canto-ink)]";
                return (
                  <div
                    key={t.id}
                    className={`canto-glass-sheet animate-toast-in rounded-xl border-l-[3px] px-3.5 py-2.5 text-[var(--canto-ink)] ${borderAccent}`}
                  >
                    <div className="text-xs font-semibold">{t.title}</div>
                    {t.detail && (
                      <div className="mt-0.5 truncate text-[11px] text-[var(--canto-ink-secondary)]">
                        {t.detail}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Signed China-Mirror & GitHub Update Frosted Sheet */}
          {updateModalOpen && activeUpdate && (
            <div
              role="dialog"
              aria-modal="true"
              className="fixed inset-0 z-[95] flex items-center justify-center bg-black/60 p-4 backdrop-blur-xl"
              onMouseDown={(e) => {
                if (e.target === e.currentTarget) setUpdateModalOpen(false);
              }}
            >
              <div
                onMouseDown={(e) => e.stopPropagation()}
                className="canto-glass-sheet animate-toast-in w-full max-w-lg rounded-2xl p-6 text-[var(--canto-ink)]"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--canto-accent)]/60 bg-[var(--canto-accent-soft)] text-[var(--canto-accent)]">
                      {activeUpdate.stage === "ready" ? (
                        <CheckCircle2 className="h-4 w-4" />
                      ) : (
                        <Sparkles className="h-4 w-4" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="canto-serif text-base font-semibold">
                          {activeUpdate.has_update
                            ? activeUpdate.release_name ||
                              `发现新版本 v${activeUpdate.latest_version}`
                            : "版本更新检查"}
                        </h3>
                        {activeUpdate.verified && activeUpdate.source === "china_mirror" && (
                          <span className="canto-mono inline-flex items-center gap-1 rounded-full border border-emerald-500/45 px-2 py-0.5 text-[9px] text-emerald-400">
                            <ShieldCheck className="h-3 w-3" /> 中国高速镜像 · Ed25519
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-[var(--canto-ink-secondary)]">
                        {activeUpdate.status_message}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setUpdateModalOpen(false)}
                    className="rounded-full p-1 text-[var(--canto-ink-muted)] hover:bg-[var(--canto-surface-hover)] hover:text-[var(--canto-ink)]"
                    title="关闭弹窗"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                {activeUpdate.release_notes && (
                  <div className="mt-4 max-h-52 overflow-y-auto rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3 text-xs leading-relaxed whitespace-pre-wrap text-[var(--canto-ink-secondary)]">
                    {activeUpdate.release_notes}
                  </div>
                )}

                {(activeUpdate.stage === "downloading" || activeUpdate.stage === "verifying") && (
                  <div className="mt-4 rounded-xl border border-[var(--canto-hairline-strong)] bg-[var(--canto-surface)] p-3.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--canto-accent)]" />
                        {activeUpdate.stage === "verifying"
                          ? "正在校验 SHA-256 完整性..."
                          : `正在高速下载 ${activeUpdate.installer_file_name ?? ""}`}
                      </span>
                      <span className="canto-mono text-[var(--canto-accent)]">
                        {activeUpdate.stage === "verifying"
                          ? "100%"
                          : `${activeUpdate.percent ?? 0}%`}
                      </span>
                    </div>
                    <div className="mt-2.5 h-[2px] w-full rounded-full bg-[var(--canto-hairline)]">
                      <div
                        className="h-full rounded-full bg-[var(--canto-accent)] transition-all duration-200"
                        style={{
                          width: `${
                            activeUpdate.stage === "verifying"
                              ? 100
                              : Math.max(2, activeUpdate.percent ?? 0)
                          }%`,
                        }}
                      />
                    </div>
                    <div className="canto-mono mt-2 flex items-center justify-between text-[10px] text-[var(--canto-ink-muted)]">
                      <span>
                        {formatBytes(activeUpdate.downloaded_bytes)} /{" "}
                        {formatBytes(activeUpdate.total_bytes || activeUpdate.installer_size)}
                      </span>
                      {activeUpdate.stage === "downloading" &&
                        (activeUpdate.speed_bytes_per_sec ?? 0) > 0 && (
                          <span className="text-[var(--canto-accent)]">
                            {formatBytes(activeUpdate.speed_bytes_per_sec)}/s
                          </span>
                        )}
                    </div>
                  </div>
                )}

                {activeUpdate.stage === "ready" && (
                  <div className="mt-4 rounded-xl border-l-2 border-emerald-500 bg-[var(--canto-surface)] p-3 text-xs leading-relaxed">
                    <div className="font-semibold">
                      安装包已通过 SHA-256 校验（{formatBytes(activeUpdate.installer_size)}）
                    </div>
                    <div className="mt-0.5 text-[11px] text-[var(--canto-ink-secondary)]">
                      直播中请勿立即重启，可先关闭弹窗，下播后再点右上更新按钮一键安装；歌单、规则与登录态全部无损保留。
                    </div>
                  </div>
                )}

                {activeUpdate.stage === "error" && activeUpdate.error && (
                  <div className="mt-4 rounded-xl border-l-2 border-[var(--canto-on-air)] bg-[var(--canto-surface)] p-3 text-xs text-[var(--canto-on-air)]">
                    {activeUpdate.error}
                  </div>
                )}

                <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
                  {activeUpdate.html_url && (
                    <button
                      type="button"
                      onClick={() =>
                        fireflyApi
                          .openExternalUrl(activeUpdate.html_url!)
                          .catch((err) => reportActionError("打开 Release 页面", err))
                      }
                      className="inline-flex items-center gap-1.5 rounded-full border border-[var(--canto-hairline)] px-3 py-1.5 text-xs text-[var(--canto-ink-secondary)] hover:border-[var(--canto-hairline-strong)] hover:text-[var(--canto-ink)]"
                    >
                      <ExternalLink className="h-3.5 w-3.5" /> Release 页面
                    </button>
                  )}

                  {activeUpdate.has_update &&
                    activeUpdate.asset_download_url &&
                    activeUpdate.stage !== "downloading" &&
                    activeUpdate.stage !== "verifying" &&
                    activeUpdate.stage !== "ready" && (
                      <button
                        type="button"
                        onClick={() =>
                          fireflyApi
                            .openExternalUrl(activeUpdate.asset_download_url!)
                            .catch((err) => reportActionError("打开浏览器下载链接", err))
                        }
                        className="inline-flex items-center gap-1.5 rounded-full border border-[var(--canto-hairline)] px-3 py-1.5 text-xs text-[var(--canto-ink-secondary)] hover:border-[var(--canto-hairline-strong)] hover:text-[var(--canto-ink)]"
                      >
                        <Download className="h-3.5 w-3.5" /> 浏览器下载
                      </button>
                    )}

                  {activeUpdate.stage === "downloading" && (
                    <button
                      type="button"
                      onClick={handleCancelUpdateDownload}
                      className="rounded-full border border-[var(--canto-on-air)] px-3.5 py-1.5 text-xs text-[var(--canto-on-air)] hover:bg-[var(--canto-on-air)] hover:text-white"
                    >
                      取消下载
                    </button>
                  )}

                  {activeUpdate.has_update &&
                    activeUpdate.can_download &&
                    (activeUpdate.stage === "available" || activeUpdate.stage === "error") && (
                      <button
                        type="button"
                        onClick={handleDownloadUpdate}
                        disabled={downloadingUpdate}
                        className="inline-flex items-center gap-1.5 rounded-full bg-[var(--canto-cta-bg)] px-4 py-1.5 text-xs font-semibold text-[var(--canto-cta-ink)] hover:opacity-90 disabled:opacity-60"
                      >
                        {downloadingUpdate ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Download className="h-3.5 w-3.5" />
                        )}
                        {downloadingUpdate
                          ? "正在启动下载..."
                          : activeUpdate.stage === "error"
                          ? "重试高速下载"
                          : `应用内高速下载${
                              activeUpdate.installer_size
                                ? ` (${formatBytes(activeUpdate.installer_size)})`
                                : ""
                            }`}
                      </button>
                    )}

                  {activeUpdate.stage === "ready" && inTauri && (
                    <button
                      type="button"
                      onClick={handleInstallUpdate}
                      disabled={installingUpdate}
                      className="inline-flex items-center gap-1.5 rounded-full bg-[var(--canto-cta-bg)] px-4 py-1.5 text-xs font-semibold text-[var(--canto-cta-ink)] hover:opacity-90 disabled:opacity-60"
                    >
                      {installingUpdate ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" />
                      )}
                      {installingUpdate ? "正在启动安装程序..." : "立即安装并退出"}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setUpdateModalOpen(false)}
                    className="rounded-full border border-[var(--canto-hairline)] px-3.5 py-1.5 text-xs text-[var(--canto-ink-secondary)] hover:border-[var(--canto-hairline-strong)] hover:text-[var(--canto-ink)]"
                  >
                    {activeUpdate.stage === "downloading" ? "后台下载" : "关闭"}
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};

export default App;
