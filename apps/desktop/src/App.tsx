import React, { useCallback, useEffect, useRef, useState } from "react";
import {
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
import { MobileRemoteModal } from "./components/MobileRemoteModal";
import { OverlayStudio } from "./components/OverlayStudio";
import { PlaylistsPanel, type LocateTrackRequest } from "./components/PlaylistsPanel";
import { RoomAccountPanel } from "./components/RoomAccountPanel";
import { RulesPanel } from "./components/RulesPanel";
import { SearchRequestPanel } from "./components/SearchRequestPanel";
import { BreathingStageSpine } from "./components/shell/BreathingStageSpine";
import { CommandPalette } from "./components/shell/CommandPalette";
import { FloatingTransportCapsule } from "./components/shell/FloatingTransportCapsule";
import { FramelessWindowChrome } from "./components/shell/FramelessWindowChrome";
import { StageCurtainSplash } from "./components/shell/StageCurtainSplash";
import { StageUtilityPopover } from "./components/shell/StageUtilityPopover";
import { BroadcastRackDrawer } from "./components/stage/BroadcastRackDrawer";
import { LivingBackdropCanvas } from "./components/stage/LivingBackdropCanvas";
import { StageDashboard } from "./components/StageDashboard";
import { FlightPortal, launchStageViewMorph } from "./motion/FlightPortal";
import { StagePageTransition, type NavTab } from "./motion/StagePageTransition";
import {
  applyStagePaletteToDocument,
  useStageThemeStore,
  type StageViewMode,
} from "./theme/stageTheme";
import { useCoverColors } from "./utils/coverColor";
import { applyEngineEvent } from "./utils/engineEvents";
import { resolveLocalAssetUrl } from "./utils/videoFade";
import {
  extractBilibiliVideoUrl,
  formatTime,
  getAutoPlayMode,
  locateNowPlayingInPlaylists,
  type DesktopLyricsStatus,
  type EngineEvent,
  type StageSnapshot,
  type ToastNotice,
  type UpdateCheckResult,
} from "./types";

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const TAB_BY_DIGIT: Record<string, NavTab> = {
  Digit1: "stage",
  Digit2: "search",
  Digit3: "playlists",
  Digit4: "overlay",
  Digit5: "room",
  Digit6: "rules",
};

export const App: React.FC = () => {
  const [tab, setTab] = useState<NavTab>("stage");
  const [snapshot, setSnapshot] = useState<StageSnapshot | null>(null);
  const [toasts, setToasts] = useState<ToastNotice[]>([]);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [remoteModalOpen, setRemoteModalOpen] = useState(false);
  const [remoteOnlineCount, setRemoteOnlineCount] = useState(0);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [desktopLyrics, setDesktopLyrics] = useState<DesktopLyricsStatus>({
    visible: false,
    click_through: false,
  });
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
  const drawerOpenRef = useRef(false);
  drawerOpenRef.current = drawerOpen;
  const tabRef = useRef<NavTab>("stage");
  tabRef.current = tab;

  const [videoSeekSignal, setVideoSeekSignal] = useState<{
    seq: number;
    trackId: string;
    secs: number;
  } | null>(null);
  const [locateRequest, setLocateRequest] = useState<LocateTrackRequest | null>(null);
  const locateSeqRef = useRef(0);
  const snapshotRef = useRef<StageSnapshot | null>(null);
  snapshotRef.current = snapshot;

  const theme = useStageThemeStore((s) => s.theme);
  const accentMode = useStageThemeStore((s) => s.accentMode);
  const stageView = useStageThemeStore((s) => s.stageView);
  const setStageView = useStageThemeStore((s) => s.setStageView);
  const inTauri = isTauriRuntime();

  const activeCoverUrl = (() => {
    if (!snapshot) return null;
    if (
      snapshot.capture?.active_source &&
      snapshot.capture.active_source !== "internal" &&
      snapshot.stage_output?.cover_url
    ) {
      return (
        resolveLocalAssetUrl(snapshot.stage_output.cover_url) ?? snapshot.stage_output.cover_url
      );
    }
    return snapshot.now_playing?.item.media.cover.url ?? null;
  })();

  const activeTitle = (() => {
    if (!snapshot) return "";
    if (
      snapshot.capture?.active_source &&
      snapshot.capture.active_source !== "internal" &&
      snapshot.stage_output?.title
    ) {
      return snapshot.stage_output.title;
    }
    return snapshot.now_playing?.item.media.title ?? "";
  })();

  const activeCoverRef = useRef<string | null>(null);
  activeCoverRef.current = activeCoverUrl;
  const activeTitleRef = useRef<string>("");
  activeTitleRef.current = activeTitle;

  const coverPalette = useCoverColors(
    activeCoverUrl,
    Boolean(activeCoverUrl),
    snapshot?.config.server_port ?? 29580,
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

  // Subscribe to backend engine snapshot & live events
  useEffect(() => {
    let mounted = true;
    fireflyApi
      .getSnapshot()
      .then((snap) => {
        if (mounted) setSnapshot(snap);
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
        window.setTimeout(() => {
          setToasts((prev) => prev.filter((t) => t.id !== ev.data.id));
        }, 4200);
        return;
      }
      setSnapshot((prev) => applyEngineEvent(prev, ev));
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
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== notice.id));
      }, 4500);
    },
    [],
  );

  const handleOpenRoomAuth = useCallback(() => {
    setTab("room");
  }, []);

  const handleLocateNowPlaying = useCallback(() => {
    const snap = snapshotRef.current;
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
    const snap = snapshotRef.current;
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

  // Global Shortcuts: Ctrl+K Bokeh Commander, Ctrl+B Mosaic Morph, Ctrl+D Backstage Pass, Ctrl+1..6, Space, Alt+Arrows, Alt+L
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.code === "KeyK") {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.code === "KeyB") {
        e.preventDefault();
        setPaletteOpen(false);
        handleToggleStageView();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.code === "KeyD") {
        e.preventDefault();
        setDrawerOpen((prev) => !prev);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && TAB_BY_DIGIT[e.code]) {
        e.preventDefault();
        setPaletteOpen(false);
        setTab(TAB_BY_DIGIT[e.code]);
        return;
      }

      if (e.key === "Escape") {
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

      if (e.repeat) return;
      if (
        paletteOpenRef.current ||
        remoteModalOpenRef.current ||
        updateModalOpenRef.current ||
        document.querySelector('[role="dialog"], [aria-modal="true"]')
      ) {
        return;
      }
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === "textarea" || tag === "select" || target?.isContentEditable) {
        return;
      }
      if (tag === "input") {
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
        if (!nonTextTypes.has(inputType)) return;
        if (e.code === "Space" && inputType !== "range") return;
      }
      if (tag === "button" && e.code === "Space") return;

      const snap = snapshotRef.current;
      if (!snap) return;

      if (e.code === "Space" && !e.altKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        if (snap.now_playing && snap.status !== "error") {
          fireflyApi.togglePause().catch(() => {});
        } else if (getAutoPlayMode(snap.config.diange) !== "manual_all") {
          fireflyApi.playNext().catch(() => {});
        }
      } else if (e.altKey && e.code === "ArrowRight") {
        e.preventDefault();
        fireflyApi.playNext().catch(() => {});
      } else if (e.altKey && e.code === "ArrowUp") {
        e.preventDefault();
        if (snap.now_playing?.effective_mode === "video_stage") {
          const cur = snap.config.video_volume ?? snap.config.volume;
          fireflyApi.setVideoVolume(Math.min(1, cur + 0.05)).catch(() => {});
        } else {
          fireflyApi.setVolume(Math.min(1, snap.config.volume + 0.05)).catch(() => {});
        }
      } else if (e.altKey && e.code === "ArrowDown") {
        e.preventDefault();
        if (snap.now_playing?.effective_mode === "video_stage") {
          const cur = snap.config.video_volume ?? snap.config.volume;
          fireflyApi.setVideoVolume(Math.max(0, cur - 0.05)).catch(() => {});
        } else {
          fireflyApi.setVolume(Math.max(0, snap.config.volume - 0.05)).catch(() => {});
        }
      } else if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === "BracketLeft") {
        e.preventDefault();
        fireflyApi
          .adjustPitch(-1)
          .catch((err) => pushLocalToast("warning", "当前无法降调", String(err)));
      } else if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === "BracketRight") {
        e.preventDefault();
        fireflyApi
          .adjustPitch(1)
          .catch((err) => pushLocalToast("warning", "当前无法升调", String(err)));
      } else if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === "Digit0") {
        e.preventDefault();
        fireflyApi.resetPitch().catch(() => {});
      } else if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === "KeyL") {
        e.preventDefault();
        handleLocateNowPlaying();
      } else if (e.code === "KeyM" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        fireflyApi.setMuted(!snap.config.muted).catch(() => {});
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleToggleStageView, handleSelectStageView, handleLocateNowPlaying, pushLocalToast]);

  const handleCheckUpdate = async () => {
    const currentUpd = snapshotRef.current?.last_update_check;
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
  };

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

  const handleToggleDesktopLyrics = () => {
    fireflyApi
      .toggleDesktopLyrics()
      .then(setDesktopLyrics)
      .catch(() => {});
  };

  const handleToggleClickThrough = () => {
    fireflyApi
      .setDesktopLyricsClickThrough(!desktopLyrics.click_through)
      .then(setDesktopLyrics)
      .catch(() => {});
  };

  const activeUpdate: UpdateCheckResult | null = snapshot?.last_update_check ?? fallbackUpdate;
  const isPlayingLive = snapshot
    ? snapshot.capture?.active_source &&
      snapshot.capture.active_source !== "internal" &&
      snapshot.stage_output
      ? snapshot.stage_output.status === "playing"
      : snapshot.status === "playing"
    : false;

  return (
    <div className="canto-grain relative h-screen w-screen overflow-hidden">
      {/* Full-Bleed 100vw × 100vh Living Cover Atmosphere Backdrop */}
      <LivingBackdropCanvas
        coverUrl={activeCoverUrl}
        serverPort={snapshot?.config.server_port ?? 29580}
        isPlaying={isPlayingLive}
        blurDeep={tab !== "stage" || paletteOpen}
      />

      {/* M-01: Two-Door Theater Launch Curtain */}
      <StageCurtainSplash ready={Boolean(snapshot)} />

      {/* M-02: Shared-Element Cover Flight & Cinema<->Mosaic FLIP Carrier */}
      <FlightPortal />

      {snapshot && (
        <>
          {/* Zero-Chrome Top Drag Strip + Naked Floating Top-Right Window Cluster */}
          <FramelessWindowChrome
            roomState={snapshot.room_state}
            roomId={snapshot.room_id}
            rooms={snapshot.rooms ?? []}
            lastUpdate={snapshot.last_update_check}
            checkingUpdate={checkingUpdate}
            remoteOnlineCount={remoteOnlineCount}
            onNavigateRoom={() => setTab("room")}
            onCheckUpdate={handleCheckUpdate}
            onOpenCommandPalette={() => setPaletteOpen(true)}
            onOpenMobileRemote={() => setRemoteModalOpen(true)}
          />

          {/* Left-Edge Breathing Architectural Spine (`2A`) */}
          <BreathingStageSpine
            active={tab}
            onSelect={setTab}
            queueCount={snapshot.queue.length}
            playlistCount={(snapshot.saved_playlists ?? []).length}
            stageView={stageView}
            onToggleStageView={handleToggleStageView}
          />

          {/* Floating Developer Privilege Disclosure Pill (if unacknowledged) */}
          {!snapshot.config.privilege_notice_acknowledged &&
            (snapshot.config.privileged_uids ?? []).includes("8628183") && (
              <div className="canto-glass-sheet fixed left-16 top-12 z-40 flex max-w-[680px] flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-2 text-xs text-[var(--canto-ink)]">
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
                      fireflyApi
                        .updateConfig({
                          ...snapshot.config,
                          privilege_notice_acknowledged: true,
                        })
                        .catch(() => {})
                    }
                    className="rounded-full bg-[var(--canto-cta-bg)] px-2.5 py-0.5 text-[10px] font-semibold text-[var(--canto-cta-ink)]"
                  >
                    已知晓
                  </button>
                </div>
              </div>
            )}

          {/* FULL-BLEED 100vw × 100vh MAIN THEATER VIEWPORT (no z-index so fixed view toolbars can layer above drag strip) */}
          <main className="relative h-full w-full overflow-hidden">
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
                <StageDashboard
                  snapshot={snapshot}
                  videoSeekSignal={videoSeekSignal}
                  previewVideoRef={previewVideoRef}
                  onSelectStageView={handleSelectStageView}
                  onOpenSearch={() => setTab("search")}
                  onOpenRackDrawer={() => setDrawerOpen(true)}
                  onLocateNowPlaying={handleLocateNowPlaying}
                  onOpenVideoInBrowser={handleOpenCurrentVideoInBrowser}
                />
              </StagePageTransition>
            </div>

            {tab !== "stage" && (
              <div className="relative h-full w-full overflow-hidden">
                <StagePageTransition tab={tab}>
                  {tab === "search" && (
                    <SearchRequestPanel
                      snapshot={snapshot}
                      onOpenPlaylists={() => setTab("playlists")}
                      onNavigateStage={() => setTab("stage")}
                    />
                  )}
                  {tab === "playlists" && (
                    <PlaylistsPanel
                      snapshot={snapshot}
                      onOpenRoomAuth={handleOpenRoomAuth}
                      locateRequest={locateRequest}
                      onLocateNowPlaying={handleLocateNowPlaying}
                    />
                  )}
                  {tab === "overlay" && <OverlayStudio snapshot={snapshot} />}
                  {tab === "room" && (
                    <RoomAccountPanel
                      snapshot={snapshot}
                      remoteOnlineCount={remoteOnlineCount}
                      onOpenMobileRemote={inTauri ? () => setRemoteModalOpen(true) : undefined}
                    />
                  )}
                  {tab === "rules" && (
                    <RulesPanel
                      snapshot={snapshot}
                      onCheckUpdate={handleCheckUpdate}
                      checkingUpdate={checkingUpdate}
                    />
                  )}
                </StagePageTransition>
              </div>
            )}
          </main>

          {/* Bottom-Center Sculptural Floating Optical Transport Capsule */}
          <FloatingTransportCapsule
            snapshot={snapshot}
            activeTab={tab}
            desktopLyrics={desktopLyrics}
            drawerOpen={drawerOpen}
            onNavigateStage={() => setTab("stage")}
            onToggleDesktopLyrics={handleToggleDesktopLyrics}
            onToggleClickThrough={handleToggleClickThrough}
            onSeekVideoPreview={(secs) => {
              if (previewVideoRef.current) {
                try {
                  previewVideoRef.current.currentTime = secs;
                } catch {
                  // ignore
                }
              }
            }}
          />

          {/* Bottom-Right Floating Twin Orbs (Backstage Pass + Stage Utility Popover) */}
          <StageUtilityPopover
            danmakuCount={snapshot.recent_danmaku.length}
            drawerOpen={drawerOpen}
            coverPrimaryHex={coverPalette?.primary ?? null}
            onToggleDrawer={() => setDrawerOpen((v) => !v)}
            onSelectStageView={handleSelectStageView}
          />

          {/* Right-Edge Broadcast Teletype & Hardware Patchbay Rack (`2A`, Ctrl+D) */}
          <BroadcastRackDrawer
            open={drawerOpen}
            snapshot={snapshot}
            onClose={() => setDrawerOpen(false)}
          />

          {/* M-06: Full-Bleed Bokeh Command Stage (`Ctrl+K`) */}
          <CommandPalette
            open={paletteOpen}
            snapshot={snapshot}
            desktopLyrics={desktopLyrics}
            coverPrimaryHex={coverPalette?.primary ?? null}
            onClose={() => setPaletteOpen(false)}
            onNavigate={setTab}
            onToggleStageView={handleToggleStageView}
            onToggleDesktopLyrics={handleToggleDesktopLyrics}
            onToggleClickThrough={handleToggleClickThrough}
            onToggleRackDrawer={() => setDrawerOpen((v) => !v)}
            onOpenMobileRemote={inTauri ? () => setRemoteModalOpen(true) : undefined}
            onCheckUpdate={handleCheckUpdate}
            onLocateNowPlaying={handleLocateNowPlaying}
            onOpenVideoInBrowser={handleOpenCurrentVideoInBrowser}
          />

          {/* Mobile Wireless Remote Pairing & Device Management Modal */}
          <MobileRemoteModal
            open={remoteModalOpen}
            snapshot={snapshot}
            onClose={() => setRemoteModalOpen(false)}
            onOnlineCountChange={setRemoteOnlineCount}
            onToast={pushLocalToast}
          />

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
              onClick={() => setUpdateModalOpen(false)}
            >
              <div
                onClick={(e) => e.stopPropagation()}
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
                        fireflyApi.openExternalUrl(activeUpdate.html_url!).catch(() => {})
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
                            .catch(() => {})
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
