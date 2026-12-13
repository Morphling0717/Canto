import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Copy,
  Disc3,
  Edit3,
  FolderInput,
  GripVertical,
  LayoutGrid,
  List,
  Music2,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  Repeat1,
  Rows3,
  Search,
  Shuffle,
  Trash2,
  X,
} from "lucide-react";
import { fireflyApi } from "../api/bridge";
import { launchCoverFlight } from "../motion/FlightPortal";
import { useTrackPointerDrag } from "../motion/useTrackPointerDrag";
import { derivePosterGradient, deriveSpineAccentColor } from "../theme/stageTheme";
import {
  formatTime,
  providerBadge,
  type MediaInfo,
  type PlayOrderMode,
  type ProviderAuthStatus,
  type SavedPlaylist,
  type StageSnapshot,
} from "../types";
import { useCoverColors } from "../utils/coverColor";
import { CoverImage } from "./CoverImage";
import { ArchiveIntakeModal } from "./archive/ArchiveIntakeModal";
import { VinylBoxShelf } from "./archive/VinylBoxShelf";

interface PlaylistsPanelProps {
  snapshot: StageSnapshot;
  onOpenRoomAuth?: () => void;
}

type FolioTrackViewMode = "spines" | "grid" | "list";

function formatTotalRuntime(totalSecs: number): string {
  if (!Number.isFinite(totalSecs) || totalSecs <= 0) return "00:00";
  const s = Math.floor(totalSecs);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) {
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

/**
 * 『03 曲目册 · 黑胶盒匣陈列柜与对开活页册 (Vinyl Box-Set Cabinet & Open Gatefold Folio)』
 * - Top: Horizontal 3D Vinyl Box-Set Shelf with 3-cover peeking fan + drag-to-file drop targets
 * - Bottom: Full-width Open Gatefold Folio (Left pinned 3-sleeve Liner Notes with live OKLab halo
 *   & inline controls; Right Tri-Mode Track Gallery: Pull-Out Spines / Jacket Wall / Compact Index)
 * - Off-stage play actions fly covers cleanly in a parabolic arc into bottom FloatingTransportCapsule
 */
export const PlaylistsPanel: React.FC<PlaylistsPanelProps> = ({
  snapshot,
  onOpenRoomAuth,
}) => {
  const playlists = snapshot.saved_playlists ?? [];
  const [selectedId, setSelectedId] = useState<string>(
    snapshot.active_playlist_id || playlists[0]?.id || "default",
  );
  const [authStatuses, setAuthStatuses] = useState<ProviderAuthStatus[]>([]);
  const [intakeOpen, setIntakeOpen] = useState(false);
  const [importUri, setImportUri] = useState("");
  const [importTarget, setImportTarget] = useState<string>("__new__");
  const [importing, setImporting] = useState(false);
  const [syncingDaily, setSyncingDaily] = useState(false);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);
  const [newPlaylistName, setNewPlaylistName] = useState("");
  const [creating, setCreating] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [trackFilter, setTrackFilter] = useState("");
  const [trackViewMode, setTrackViewMode] = useState<FolioTrackViewMode>("spines");
  const [hoveredSpineKey, setHoveredSpineKey] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<{
    tone: "ok" | "err" | "info";
    text: string;
  } | null>(null);
  const [copiedUri, setCopiedUri] = useState(false);
  const pendingSelectIdRef = useRef<string | null>(null);
  const bannerTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (playlists.length === 0) return;
    if (pendingSelectIdRef.current) {
      if (playlists.some((p) => p.id === pendingSelectIdRef.current)) {
        setSelectedId(pendingSelectIdRef.current);
        pendingSelectIdRef.current = null;
        return;
      }
      return;
    }
    if (!playlists.some((p) => p.id === selectedId)) {
      const fallback =
        playlists.find((p) => p.id === snapshot.active_playlist_id)?.id ??
        playlists[0].id;
      setSelectedId(fallback);
    }
  }, [playlists, selectedId, snapshot.active_playlist_id]);

  useEffect(() => {
    if (importTarget !== "__new__" && !playlists.some((p) => p.id === importTarget)) {
      setImportTarget("__new__");
    }
  }, [playlists, importTarget]);

  useEffect(() => {
    fireflyApi
      .getAuthStatuses()
      .then((list) => setAuthStatuses(list))
      .catch(() => {});
    return () => {
      if (bannerTimerRef.current) window.clearTimeout(bannerTimerRef.current);
    };
  }, []);

  const neteaseAuth = authStatuses.find((a) => a.provider === "netease");
  const neteaseLoggedIn = Boolean(neteaseAuth?.logged_in);

  const orderedPlaylists = useMemo(() => {
    const list = [...playlists];
    list.sort((a, b) => {
      if (a.id === snapshot.active_playlist_id && b.id !== snapshot.active_playlist_id) return -1;
      if (b.id === snapshot.active_playlist_id && a.id !== snapshot.active_playlist_id) return 1;
      if (a.auto_daily_sync && !b.auto_daily_sync) return -1;
      if (b.auto_daily_sync && !a.auto_daily_sync) return 1;
      return 0;
    });
    return list;
  }, [playlists, snapshot.active_playlist_id]);

  const selectedPlaylist: SavedPlaylist | undefined =
    playlists.find((p) => p.id === selectedId) ?? playlists[0];

  const filteredTracks = useMemo(() => {
    const items = selectedPlaylist?.items ?? [];
    const q = trackFilter.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.media.title.toLowerCase().includes(q) ||
        item.media.artist.toLowerCase().includes(q) ||
        item.media.album.toLowerCase().includes(q),
    );
  }, [selectedPlaylist, trackFilter]);

  const totalRuntimeSecs = useMemo(() => {
    return (selectedPlaylist?.items ?? []).reduce(
      (acc, it) => acc + Math.max(0, it.media.duration_secs ?? 0),
      0,
    );
  }, [selectedPlaylist]);

  const linerCovers = useMemo(() => {
    const out: string[] = [];
    for (const item of selectedPlaylist?.items ?? []) {
      const url = item.media.cover.url?.trim();
      if (url && !out.includes(url)) {
        out.push(url);
        if (out.length >= 3) break;
      }
    }
    return out;
  }, [selectedPlaylist]);

  const folioPalette = useCoverColors(
    linerCovers[0],
    Boolean(linerCovers[0]),
    snapshot.config.server_port,
  );

  const showBanner = (tone: "ok" | "err" | "info", text: string) => {
    setStatusBanner({ tone, text });
    if (bannerTimerRef.current) window.clearTimeout(bannerTimerRef.current);
    bannerTimerRef.current = window.setTimeout(() => setStatusBanner(null), 4200);
  };

  const selectPlaylistPending = (id: string) => {
    pendingSelectIdRef.current = playlists.some((p) => p.id === id) ? null : id;
    setSelectedId(id);
  };

  const handleImport = async () => {
    const uri = importUri.trim();
    if (!uri) return;
    setImporting(true);
    try {
      const target = importTarget === "__new__" ? null : importTarget;
      const beforeIds = new Set(playlists.map((p) => p.id));
      const count = await fireflyApi.importPlaylistTo(target, uri);
      setImportUri("");
      showBanner("ok", `已灌录归档 ${count} 首曲目至黑胶盒匣`);
      const fresh = await fireflyApi.getSnapshot();
      const created = fresh.saved_playlists.find((p) => !beforeIds.has(p.id));
      if (created) {
        selectPlaylistPending(created.id);
      } else if (uri.includes("discover/recommend/taste")) {
        selectPlaylistPending("netease_daily_recommend");
      } else if (target) {
        selectPlaylistPending(target);
      }
    } catch (e) {
      showBanner("err", `灌录失败：${String(e)}`);
    } finally {
      setImporting(false);
    }
  };

  const handleSyncNetEaseDaily = async () => {
    setSyncingDaily(true);
    try {
      const count = await fireflyApi.syncNetEaseDaily();
      selectPlaylistPending("netease_daily_recommend");
      showBanner("ok", `已同步今日「网易云每日推荐」（${count} 首）`);
    } catch (e) {
      showBanner("err", `同步日推失败：${String(e)}`);
    } finally {
      setSyncingDaily(false);
    }
  };

  const handleRefreshPlaylist = async (pl: SavedPlaylist) => {
    setRefreshingId(pl.id);
    try {
      const count = await fireflyApi.refreshPlaylist(pl.id);
      showBanner("ok", `盒匣「${pl.name}」已重新同步，共 ${count} 首`);
    } catch (e) {
      showBanner("err", `刷新同步失败：${String(e)}`);
    } finally {
      setRefreshingId(null);
    }
  };

  const handleCreatePlaylist = async () => {
    const name = newPlaylistName.trim();
    if (!name) return;
    setCreating(true);
    try {
      const pl = await fireflyApi.createPlaylist(name);
      setNewPlaylistName("");
      selectPlaylistPending(pl.id);
      showBanner("ok", `已新建黑胶盒匣「${pl.name}」`);
    } catch (e) {
      showBanner("err", `新建失败：${String(e)}`);
    } finally {
      setCreating(false);
    }
  };

  const handleCommitRename = async (plId: string) => {
    const trimmed = renameDraft.trim();
    setRenamingId(null);
    if (!trimmed) return;
    try {
      await fireflyApi.renamePlaylist(plId, trimmed);
      showBanner("ok", `已重命名为「${trimmed}」`);
    } catch (e) {
      showBanner("err", `重命名失败：${String(e)}`);
    }
  };

  const handleDeletePlaylist = async (pl: SavedPlaylist) => {
    if (playlists.length <= 1) return;
    try {
      await fireflyApi.deletePlaylist(pl.id);
      showBanner("info", `已移除盒匣「${pl.name}」`);
    } catch (e) {
      showBanner("err", `移除失败：${String(e)}`);
    }
  };

  const handlePlayPlaylistFromStart = async (pl: SavedPlaylist) => {
    try {
      await fireflyApi.setActivePlaylist(pl.id);
      if (pl.items.length > 0) {
        const idx =
          snapshot.config.play_order_mode === "shuffle"
            ? Math.floor(Math.random() * pl.items.length)
            : 0;
        await fireflyApi.playPlaylistItem(pl.id, pl.items[idx].id);
        showBanner("ok", `已切换并开播「${pl.name}」`);
      } else {
        showBanner("info", `已将「${pl.name}」设为轮播盒匣（暂无曲目）`);
      }
    } catch (e) {
      showBanner("err", `切换播放失败：${String(e)}`);
    }
  };

  const handlePlayTrack = (
    playlistId: string,
    itemId: string,
    media: MediaInfo,
    coverEl?: HTMLElement | null,
  ) => {
    if (media.cover.url && coverEl) {
      launchCoverFlight({
        src: media.cover.url,
        title: media.title,
        fromElement: coverEl,
        targetSelector: '[data-stage-flight-target="transport-cover"]',
        targetBorderRadius: "9999px",
      });
    }
    void fireflyApi.playPlaylistItem(playlistId, itemId);
  };

  const handleDropTrackIntoPlaylist = async (targetPl: SavedPlaylist, media: MediaInfo) => {
    try {
      await fireflyApi.addMediaToPlaylist(targetPl.id, media);
      showBanner("ok", `已将「${media.title}」装入盒匣「${targetPl.name}」`);
    } catch (e) {
      showBanner("err", `跨盒匣装入失败：${String(e)}`);
    }
  };

  const {
    activeDrag: activeTrackDrag,
    startPointerDrag,
    ghostPortal: trackDragGhost,
  } = useTrackPointerDrag<{ fromPlaylistId: string; media: MediaInfo }>({
    serverPort: snapshot.config.server_port,
    dropSelector: "[data-box-drop-id]",
    idleHint: "拖至上方任意盒匣松手归档",
    getTargetId: (el) => el.getAttribute("data-box-drop-id"),
    resolveTargetLabel: (targetId, payload) => {
      if (targetId === payload.fromPlaylistId) return null;
      const targetPl = playlists.find((p) => p.id === targetId);
      return targetPl ? `+ 装入「${targetPl.name}」` : null;
    },
    onDrop: (targetId, payload) => {
      const targetPl = playlists.find((p) => p.id === targetId);
      if (targetPl) {
        void handleDropTrackIntoPlaylist(targetPl, payload.media);
      }
    },
  });

  const copySourceUri = async (uri: string) => {
    let ok = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(uri);
        ok = true;
      }
    } catch {
      // Fallback below
    }
    if (!ok) {
      try {
        const ta = document.createElement("textarea");
        ta.value = uri;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        ta.style.left = "-9999px";
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        ok = document.execCommand("copy");
        document.body.removeChild(ta);
      } catch {
        ok = false;
      }
    }
    if (ok) {
      setCopiedUri(true);
      window.setTimeout(() => setCopiedUri(false), 1800);
    }
  };

  const isSelectedActive = selectedPlaylist?.id === snapshot.active_playlist_id;

  return (
    <div className="relative flex h-full w-full flex-col gap-3.5 overflow-hidden pl-[64px] pr-5 pt-11 pb-[86px] sm:pl-[74px] sm:pr-7">
      <div className="mx-auto flex h-full w-full max-w-[1440px] flex-col gap-3.5">
        {/* TOP HORIZON: 3D VINYL BOX-SET COLLECTOR'S SHELF */}
        <VinylBoxShelf
          playlists={orderedPlaylists}
          selectedId={selectedPlaylist?.id ?? ""}
          activePlaylistId={snapshot.active_playlist_id}
          serverPort={snapshot.config.server_port}
          refreshingId={refreshingId}
          neteaseLoggedIn={neteaseLoggedIn}
          neteaseNickname={neteaseAuth?.nickname}
          syncingDaily={syncingDaily}
          isDraggingTrack={Boolean(activeTrackDrag)}
          draggingFromPlaylistId={activeTrackDrag?.payload.fromPlaylistId ?? null}
          hoverDropId={activeTrackDrag?.hoverTargetId ?? null}
          onSelect={(id) => {
            pendingSelectIdRef.current = null;
            setSelectedId(id);
            setTrackFilter("");
          }}
          onRefreshPlaylist={(pl) => void handleRefreshPlaylist(pl)}
          onSyncDaily={() => void handleSyncNetEaseDaily()}
          onOpenRoomAuth={onOpenRoomAuth}
          onOpenIntake={() => setIntakeOpen(true)}
        />

        {/* Transient Floating Status Ribbon */}
        {statusBanner && (
          <div
            className={`canto-glass-sheet animate-toast-in flex shrink-0 items-center justify-between gap-2 rounded-xl border-l-[3px] px-4 py-2 text-xs text-[var(--canto-ink)] ${
              statusBanner.tone === "err"
                ? "border-l-[var(--canto-on-air)]"
                : statusBanner.tone === "ok"
                ? "border-l-emerald-500"
                : "border-l-[var(--canto-accent)]"
            }`}
          >
            <span>{statusBanner.text}</span>
            <button
              type="button"
              onClick={() => setStatusBanner(null)}
              className="rounded p-0.5 text-[var(--canto-ink-muted)] hover:text-[var(--canto-ink)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* LOWER FULL-WIDTH STAGE: OPEN GATEFOLD VINYL FOLIO DOUBLE-SPREAD */}
        {selectedPlaylist ? (
          <div className="canto-glass-sheet relative grid min-h-0 flex-1 grid-cols-1 overflow-hidden rounded-2xl lg:grid-cols-12">
            {/* Live OKLab Ambient Halo across the Open Gatefold */}
            <div
              aria-hidden="true"
              style={{
                background: folioPalette?.primary
                  ? `radial-gradient(60% 75% at 16% 24%, ${folioPalette.primary}30 0%, ${
                      folioPalette.secondary || folioPalette.primary
                    }10 46%, transparent 74%)`
                  : "radial-gradient(55% 70% at 16% 24%, var(--canto-accent-soft) 0%, transparent 72%)",
              }}
              className="pointer-events-none absolute inset-0 transition-all duration-500"
            />

            {/* LEFT GATEFOLD LINER-NOTES PAGE (~32% Width, Pinned Collector Editorial) */}
            <aside className="relative z-10 flex min-h-0 flex-col justify-between gap-3 overflow-y-auto border-b border-[var(--canto-hairline)] p-4 [scrollbar-width:thin] lg:col-span-4 lg:border-b-0 lg:border-r lg:px-5 lg:py-4 select-none">
              <div className="flex flex-col items-center text-center">
                {/* 3-Sleeve Sculptural Fanned Collector Artwork + Peeking Grooved Vinyl */}
                <div className="relative my-1 flex h-[138px] w-full shrink-0 items-center justify-center">
                  {linerCovers[1] && (
                    <div
                      style={{ transform: "translate3d(-48px, 6px, 0) rotate(-11deg)" }}
                      className="pointer-events-none absolute h-[100px] w-[100px] overflow-hidden rounded-xl border border-white/15 shadow-lg"
                    >
                      <CoverImage
                        src={linerCovers[1]}
                        alt=""
                        serverPort={snapshot.config.server_port}
                        className="h-full w-full object-cover opacity-75"
                        fallback={null}
                      />
                    </div>
                  )}
                  {linerCovers[2] && (
                    <div
                      style={{ transform: "translate3d(50px, 8px, 0) rotate(10deg)" }}
                      className="pointer-events-none absolute h-[98px] w-[98px] overflow-hidden rounded-xl border border-white/15 shadow-lg"
                    >
                      <CoverImage
                        src={linerCovers[2]}
                        alt=""
                        serverPort={snapshot.config.server_port}
                        className="h-full w-full object-cover opacity-70"
                        fallback={null}
                      />
                    </div>
                  )}
                  {/* Spinning Grooved Vinyl peeking out right behind Hero Sleeve */}
                  <div
                    aria-hidden="true"
                    style={{
                      transform: "translate3d(38px, 0, 0)",
                      backgroundImage:
                        "repeating-radial-gradient(circle at center, rgba(255,255,255,0.085) 0px, rgba(255,255,255,0.085) 1px, transparent 1.6px, transparent 4.5px)",
                    }}
                    className="pointer-events-none absolute h-[118px] w-[118px] rounded-full border border-white/15 bg-[#0f1116] shadow-2xl"
                  />
                  {/* Front Hero Folio Jacket */}
                  <div
                    key={selectedPlaylist.id}
                    className="canto-platter-swap relative z-10 h-[126px] w-[126px] overflow-hidden rounded-xl border border-white/25 shadow-[0_22px_48px_rgba(0,0,0,0.46)]"
                    style={{ background: derivePosterGradient(selectedPlaylist.name) }}
                  >
                    <CoverImage
                      src={linerCovers[0]}
                      alt={selectedPlaylist.name}
                      serverPort={snapshot.config.server_port}
                      className="h-full w-full object-cover"
                      fallback={
                        <div className="flex h-full w-full items-center justify-center text-white/65">
                          <Disc3 className="h-10 w-10" />
                        </div>
                      }
                    />
                    <span className="canto-mono pointer-events-none absolute left-2 top-1.5 text-[9px] text-white/65">
                      +
                    </span>
                    <span className="canto-mono pointer-events-none absolute bottom-1.5 right-2 text-[9px] text-white/65">
                      +
                    </span>
                  </div>
                </div>

                {/* Click-to-Rename Editorial Serif Title */}
                <div className="mt-1.5 w-full">
                  {renamingId === selectedPlaylist.id ? (
                    <div className="flex items-center justify-center gap-1.5">
                      <input
                        autoFocus
                        value={renameDraft}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") void handleCommitRename(selectedPlaylist.id);
                          if (e.key === "Escape") setRenamingId(null);
                        }}
                        className="h-8 w-44 rounded-lg border border-[var(--canto-accent)] bg-[var(--canto-bg-elevated)] px-2.5 text-center text-sm font-semibold text-[var(--canto-ink)] outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => void handleCommitRename(selectedPlaylist.id)}
                        className="rounded-full bg-[var(--canto-cta-bg)] px-3 py-1 text-xs font-semibold text-[var(--canto-cta-ink)]"
                      >
                        存
                      </button>
                      <button
                        type="button"
                        onClick={() => setRenamingId(null)}
                        className="rounded-full border border-[var(--canto-hairline)] px-2 py-1 text-xs text-[var(--canto-ink-secondary)]"
                      >
                        ×
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setRenamingId(selectedPlaylist.id);
                        setRenameDraft(selectedPlaylist.name);
                      }}
                      title="点击直接重命名盒匣"
                      className="group inline-flex max-w-full items-center justify-center gap-1.5 rounded-lg px-2 py-0.5 transition-colors hover:bg-[var(--canto-surface-hover)]"
                    >
                      <h2 className="canto-serif truncate text-xl font-semibold text-[var(--canto-ink)]">
                        {selectedPlaylist.name}
                      </h2>
                      <Edit3 className="h-3.5 w-3.5 shrink-0 text-[var(--canto-ink-muted)] opacity-55 transition-opacity group-hover:opacity-100" />
                    </button>
                  )}

                  {/* Archival Telemetry Chips */}
                  <div className="canto-mono mt-1.5 flex flex-wrap items-center justify-center gap-1.5 text-[10px] text-[var(--canto-ink-secondary)]">
                    <span className="rounded-full border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2.5 py-0.5">
                      {String(selectedPlaylist.items.length).padStart(2, "0")} TRACKS
                    </span>
                    <span className="rounded-full border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2.5 py-0.5">
                      总时长 {formatTotalRuntime(totalRuntimeSecs)}
                    </span>
                    {isSelectedActive && (
                      <span className="rounded-full border border-emerald-500/45 bg-emerald-500/15 px-2.5 py-0.5 font-semibold text-emerald-400">
                        ON AIR 轮播中
                      </span>
                    )}
                  </div>

                  {selectedPlaylist.source_uri && (
                    <div className="mt-1.5 flex justify-center">
                      <button
                        type="button"
                        onClick={() => void copySourceUri(selectedPlaylist.source_uri!)}
                        title={`点击复制来源链接：${selectedPlaylist.source_uri}`}
                        className="inline-flex max-w-[260px] items-center gap-1.5 rounded-full border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2.5 py-0.5 text-[10px] text-[var(--canto-ink-secondary)] transition-colors hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
                      >
                        {copiedUri ? (
                          <Check className="h-3 w-3 shrink-0 text-emerald-400" />
                        ) : (
                          <Copy className="h-3 w-3 shrink-0 text-[var(--canto-accent)]" />
                        )}
                        <span className="canto-mono truncate">{selectedPlaylist.source_uri}</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Primary Folio Actions + Embedded Playback Policy Switches */}
              <div className="shrink-0 space-y-2 border-t border-[var(--canto-hairline)] pt-3">
                <button
                  type="button"
                  onClick={() => void handlePlayPlaylistFromStart(selectedPlaylist)}
                  className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[var(--canto-cta-bg)] px-4 text-xs font-semibold text-[var(--canto-cta-ink)] shadow-lg transition-transform hover:scale-[1.015] active:scale-[0.985]"
                >
                  <Play className="h-3.5 w-3.5 fill-current" />
                  <span>切换并开播此盒匣</span>
                </button>

                <div className="flex items-center gap-2">
                  {!isSelectedActive && (
                    <button
                      type="button"
                      onClick={() => void fireflyApi.setActivePlaylist(selectedPlaylist.id)}
                      className="inline-flex h-8.5 flex-1 items-center justify-center gap-1.5 rounded-xl border border-[var(--canto-accent)]/55 bg-[var(--canto-accent-soft)] px-3 text-xs font-medium text-[var(--canto-ink)] transition-colors hover:border-[var(--canto-accent)]"
                    >
                      <Check className="h-3.5 w-3.5 text-[var(--canto-accent)]" /> 设为垫场轮播
                    </button>
                  )}
                  {(selectedPlaylist.source_uri || selectedPlaylist.auto_daily_sync) && (
                    <button
                      type="button"
                      disabled={refreshingId === selectedPlaylist.id}
                      onClick={() => void handleRefreshPlaylist(selectedPlaylist)}
                      className="inline-flex h-8.5 flex-1 items-center justify-center gap-1.5 rounded-xl border border-[var(--canto-hairline-strong)] bg-[var(--canto-surface)] px-3 text-xs text-[var(--canto-ink)] transition-colors hover:border-[var(--canto-accent)] disabled:opacity-45"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 text-[var(--canto-accent)] ${
                          refreshingId === selectedPlaylist.id ? "animate-spin" : ""
                        }`}
                      />
                      <span>刷新同步</span>
                    </button>
                  )}
                  {playlists.length > 1 && (
                    <button
                      type="button"
                      onClick={() => void handleDeletePlaylist(selectedPlaylist)}
                      title="删除此黑胶盒匣"
                      className="flex h-8.5 w-8.5 shrink-0 items-center justify-center rounded-xl border border-[var(--canto-hairline)] text-[var(--canto-ink-muted)] transition-colors hover:border-[var(--canto-on-air)]/60 hover:text-[var(--canto-on-air)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                {/* Embedded Liner Playback Policy Deck */}
                <div className="space-y-1.5 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2.5 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-[var(--canto-ink-secondary)]">
                      无人点歌自动轮播
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        void fireflyApi.updateConfig({
                          ...snapshot.config,
                          use_idle_playlist: !snapshot.config.use_idle_playlist,
                        })
                      }
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-medium transition-all ${
                        snapshot.config.use_idle_playlist
                          ? "border-[var(--canto-accent)]/60 bg-[var(--canto-accent-soft)] text-[var(--canto-ink)]"
                          : "border-[var(--canto-hairline)] text-[var(--canto-ink-muted)]"
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          snapshot.config.use_idle_playlist
                            ? "canto-led-active"
                            : "bg-[var(--canto-hairline-strong)]"
                        }`}
                      />
                      <span>{snapshot.config.use_idle_playlist ? "ON" : "OFF"}</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-3 gap-1 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] p-0.5 text-[10px]">
                    {(
                      [
                        { id: "sequential" as PlayOrderMode, label: "顺序", icon: Repeat },
                        { id: "shuffle" as PlayOrderMode, label: "随机", icon: Shuffle },
                        { id: "repeat_one" as PlayOrderMode, label: "单曲", icon: Repeat1 },
                      ] as const
                    ).map((opt) => {
                      const Icon = opt.icon;
                      const active = snapshot.config.play_order_mode === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => void fireflyApi.setPlayOrderMode(opt.id)}
                          className={`inline-flex items-center justify-center gap-1 rounded-md py-1 transition-all ${
                            active
                              ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                              : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                          }`}
                        >
                          <Icon className="h-3 w-3" /> {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </aside>

            {/* RIGHT GATEFOLD TRACK GALLERY PAGE (~68% Width, Tri-Mode Curated Deck) */}
            <section className="relative z-10 flex min-h-0 flex-col p-4 sm:p-5 lg:col-span-8">
              {/* Minimal Search Filter + Tri-Mode View Switcher (`侧脊 / 封套 / 清单`) */}
              <div className="mb-3 flex shrink-0 flex-wrap items-center gap-2.5">
                <div className="relative min-w-[180px] flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--canto-ink-muted)]" />
                  <input
                    value={trackFilter}
                    onChange={(e) => setTrackFilter(e.target.value)}
                    placeholder={`在「${selectedPlaylist.name}」中筛选歌名 / 歌手 / 专辑...`}
                    className="h-9 w-full rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] pl-9 pr-8 text-xs text-[var(--canto-ink)] placeholder:text-[var(--canto-ink-muted)] outline-none focus:border-[var(--canto-accent)]"
                  />
                  {trackFilter && (
                    <button
                      type="button"
                      onClick={() => setTrackFilter("")}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-[var(--canto-ink-muted)] hover:text-[var(--canto-ink)]"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>

                {/* Tri-Mode Switcher */}
                <div className="inline-flex h-9 shrink-0 items-center rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-0.5 text-[11px] select-none">
                  {(
                    [
                      { id: "spines" as const, label: "侧脊", icon: Rows3 },
                      { id: "grid" as const, label: "封套", icon: LayoutGrid },
                      { id: "list" as const, label: "清单", icon: List },
                    ] as const
                  ).map((m) => {
                    const Icon = m.icon;
                    const active = trackViewMode === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setTrackViewMode(m.id)}
                        className={`inline-flex h-full items-center gap-1 rounded-lg px-2.5 transition-all ${
                          active
                            ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                            : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                        }`}
                      >
                        <Icon className="h-3 w-3" /> {m.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Scrollable Track Deck Body */}
              <div className="min-h-0 flex-1 overflow-y-auto pr-1">
                {filteredTracks.length === 0 ? (
                  <div className="flex h-full min-h-[240px] flex-col items-center justify-center gap-2 text-center text-xs text-[var(--canto-ink-muted)]">
                    <Music2 className="h-9 w-9 opacity-35" />
                    {selectedPlaylist.items.length === 0 ? (
                      <>
                        <p className="text-sm font-medium text-[var(--canto-ink-secondary)]">
                          这册黑胶盒匣暂时是空的
                        </p>
                        <p>可点击右上「新建 / 灌录盒匣」导入链接，或从其他盒匣直接拖曲目进来</p>
                        <button
                          type="button"
                          onClick={() => setIntakeOpen(true)}
                          className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-[var(--canto-accent)]/55 bg-[var(--canto-accent-soft)] px-4 py-1.5 text-xs font-medium text-[var(--canto-ink)] hover:border-[var(--canto-accent)]"
                        >
                          <FolderInput className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
                          <span>立即灌录歌单链接</span>
                        </button>
                      </>
                    ) : (
                      "没有匹配当前关键词的曲目"
                    )}
                  </div>
                ) : trackViewMode === "spines" ? (
                  /* MODE 1: PULL-OUT ARCHIVAL VINYL SPINES (Signature Canto Tactile Drawer Pull) */
                  <div className="space-y-1.5 pl-2">
                    {filteredTracks.map((item, idx) => {
                      const rowKey = `${selectedPlaylist.id}-${item.id}-${idx}`;
                      const isHovered = hoveredSpineKey === rowKey;
                      const badge = providerBadge(item.media.meta.provider);
                      const spineColor = deriveSpineAccentColor(`${item.id}-${idx}`);

                      return (
                        <div
                          key={rowKey}
                          onPointerDown={(e) =>
                            startPointerDrag(
                              e,
                              { fromPlaylistId: selectedPlaylist.id, media: item.media },
                              item.media,
                            )
                          }
                          onMouseEnter={() => {
                            if (!activeTrackDrag) setHoveredSpineKey(rowKey);
                          }}
                          onMouseLeave={() => {
                            if (!activeTrackDrag) {
                              setHoveredSpineKey((cur) => (cur === rowKey ? null : cur));
                            }
                          }}
                          onDoubleClick={(e) => {
                            const coverEl =
                              e.currentTarget.querySelector<HTMLElement>("[data-folio-cover]");
                            handlePlayTrack(selectedPlaylist.id, item.id, item.media, coverEl);
                          }}
                          style={{
                            transition:
                              "height 260ms cubic-bezier(0.22,1,0.36,1), transform 260ms cubic-bezier(0.22,1,0.36,1), background-color 200ms ease, border-color 200ms ease",
                          }}
                          className={`group relative cursor-grab overflow-hidden rounded-xl border select-none active:cursor-grabbing ${
                            isHovered
                              ? "h-[82px] -translate-x-1.5 border-[var(--canto-accent)]/70 bg-[var(--canto-bg-elevated)] shadow-lg"
                              : "h-[46px] border-[var(--canto-hairline)] bg-[var(--canto-surface)]"
                          }`}
                        >
                          {/* Color-Coded Archival Spine Strip */}
                          <span
                            aria-hidden="true"
                            style={{ backgroundColor: isHovered ? "var(--canto-accent)" : spineColor }}
                            className="absolute bottom-1.5 left-1 top-1.5 w-[3px] rounded-full"
                          />

                          {!isHovered ? (
                            /* Calm Resting Spine */
                            <div className="flex h-full items-center justify-between gap-3 pl-4 pr-2.5">
                              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                                <span className="canto-mono w-6 shrink-0 text-[10px] text-[var(--canto-ink-muted)]">
                                  {String(idx + 1).padStart(2, "0")}
                                </span>
                                <span className="truncate text-[13px] font-medium text-[var(--canto-ink)]">
                                  {item.media.title}
                                </span>
                                <span className="hidden truncate text-[11px] text-[var(--canto-ink-muted)] sm:inline">
                                  {item.media.artist}
                                </span>
                              </div>
                              <div className="flex shrink-0 items-center gap-2.5">
                                {item.media.duration_secs ? (
                                  <span className="canto-mono text-[10px] text-[var(--canto-ink-muted)]">
                                    {formatTime(item.media.duration_secs)}
                                  </span>
                                ) : null}
                                {/* Vertical Jacket Sliver peeking at far right */}
                                <div
                                  className="h-[32px] w-7 shrink-0 overflow-hidden rounded border border-white/10"
                                  style={{ background: derivePosterGradient(item.media.title + idx) }}
                                >
                                  <CoverImage
                                    src={item.media.cover.url}
                                    alt=""
                                    serverPort={snapshot.config.server_port}
                                    className="h-full w-full object-cover opacity-85"
                                    fallback={null}
                                  />
                                </div>
                              </div>
                            </div>
                          ) : (
                            /* Pulled-Out Vinyl Sleeve Drawer State */
                            <div className="flex h-full items-center justify-between gap-3 pl-3.5 pr-3">
                              <div className="flex min-w-0 flex-1 items-center gap-3.5">
                                <GripVertical className="h-3.5 w-3.5 shrink-0 cursor-grab text-[var(--canto-ink-muted)] opacity-60" />

                                {/* Square Cover + Peeking Grooved Vinyl */}
                                <div className="relative flex shrink-0 items-center pr-3">
                                  <div
                                    aria-hidden="true"
                                    className="pointer-events-none absolute right-0 top-1/2 h-[54px] w-[54px] -translate-y-1/2 rounded-full border border-white/15 bg-[#101217]"
                                    style={{
                                      backgroundImage:
                                        "repeating-radial-gradient(circle at center, rgba(255,255,255,0.09) 0px, rgba(255,255,255,0.09) 1px, transparent 1.5px, transparent 4px)",
                                    }}
                                  />
                                  <div
                                    data-folio-cover
                                    className="relative z-10 h-[62px] w-[62px] overflow-hidden rounded-lg border border-white/20 shadow-md"
                                    style={{ background: derivePosterGradient(item.media.title + idx) }}
                                  >
                                    <CoverImage
                                      src={item.media.cover.url}
                                      alt={item.media.title}
                                      serverPort={snapshot.config.server_port}
                                      className="h-full w-full object-cover"
                                      fallback={null}
                                    />
                                  </div>
                                </div>

                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-2">
                                    <span className="canto-mono text-[10px] font-bold text-[var(--canto-accent)]">
                                      {String(idx + 1).padStart(2, "0")}
                                    </span>
                                    <span className="truncate text-[14px] font-semibold text-[var(--canto-ink)]">
                                      {item.media.title}
                                    </span>
                                    <span
                                      className={`canto-mono shrink-0 rounded border px-1.5 py-0 text-[9px] ${badge.color}`}
                                    >
                                      {badge.label}
                                    </span>
                                  </div>
                                  <div className="mt-0.5 flex items-center gap-2 text-xs text-[var(--canto-ink-secondary)]">
                                    <span className="truncate">{item.media.artist || "未知歌手"}</span>
                                    {item.media.album && (
                                      <>
                                        <span className="opacity-35">·</span>
                                        <span className="truncate text-[var(--canto-ink-muted)]">
                                          {item.media.album}
                                        </span>
                                      </>
                                    )}
                                    {item.media.duration_secs ? (
                                      <span className="canto-mono text-[10px] text-[var(--canto-ink-muted)]">
                                        · {formatTime(item.media.duration_secs)}
                                      </span>
                                    ) : null}
                                  </div>
                                </div>
                              </div>

                              {/* Surgical Pulled-Out Controls */}
                              <div className="flex shrink-0 items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    const coverEl = e.currentTarget
                                      .closest(".group")
                                      ?.querySelector<HTMLElement>("[data-folio-cover]");
                                    handlePlayTrack(selectedPlaylist.id, item.id, item.media, coverEl);
                                  }}
                                  className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--canto-cta-bg)] px-3 text-[11px] font-semibold text-[var(--canto-cta-ink)] shadow transition-transform hover:scale-105"
                                >
                                  <Play className="h-3 w-3 fill-current" /> 播放
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void fireflyApi.enqueueMedia(
                                      item.media,
                                      item.playback_mode,
                                      false,
                                    )
                                  }
                                  title="加入待播队列"
                                  className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--canto-hairline-strong)] text-[var(--canto-ink-secondary)] hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
                                >
                                  <Plus className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void fireflyApi.removePlaylistItem(selectedPlaylist.id, item.id)
                                  }
                                  title="从本盒匣移出"
                                  className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--canto-ink-muted)] hover:bg-[var(--canto-on-air)]/15 hover:text-[var(--canto-on-air)]"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : trackViewMode === "grid" ? (
                  /* MODE 2: CONTACT-SHEET SQUARE VINYL JACKET WALL */
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
                    {filteredTracks.map((item, idx) => (
                      <div
                        key={`${selectedPlaylist.id}-grid-${item.id}-${idx}`}
                        onPointerDown={(e) =>
                          startPointerDrag(
                            e,
                            { fromPlaylistId: selectedPlaylist.id, media: item.media },
                            item.media,
                          )
                        }
                        className="group flex cursor-grab flex-col overflow-hidden rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-2.5 transition-all select-none hover:border-[var(--canto-accent)]/60 hover:bg-[var(--canto-surface-hover)] active:cursor-grabbing"
                      >
                        <div
                          data-folio-cover
                          className="relative aspect-square w-full overflow-hidden rounded-lg border border-[var(--canto-hairline-strong)]"
                          style={{ background: derivePosterGradient(item.media.title + idx) }}
                        >
                          <CoverImage
                            src={item.media.cover.url}
                            alt={item.media.title}
                            serverPort={snapshot.config.server_port}
                            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                            fallback={
                              <div className="flex h-full w-full items-center justify-center text-white/60">
                                <Disc3 className="h-8 w-8" />
                              </div>
                            }
                          />
                          <div className="absolute inset-0 flex items-center justify-center gap-1.5 bg-black/45 opacity-0 backdrop-blur-[2px] transition-opacity group-hover:opacity-100">
                            <button
                              type="button"
                              onClick={(e) => {
                                const coverEl = e.currentTarget
                                  .closest(".group")
                                  ?.querySelector<HTMLElement>("[data-folio-cover]");
                                handlePlayTrack(selectedPlaylist.id, item.id, item.media, coverEl);
                              }}
                              title="立即播放"
                              className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-black shadow-lg transition-transform hover:scale-110"
                            >
                              <Play className="ml-0.5 h-4 w-4 fill-current" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void fireflyApi.enqueueMedia(
                                  item.media,
                                  item.playback_mode,
                                  false,
                                )
                              }
                              title="加入待播队列"
                              className="flex h-8 w-8 items-center justify-center rounded-full border border-white/30 bg-black/55 text-white transition-transform hover:scale-110"
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void fireflyApi.removePlaylistItem(selectedPlaylist.id, item.id)
                              }
                              title="从盒匣移出"
                              className="flex h-8 w-8 items-center justify-center rounded-full border border-white/30 bg-black/55 text-rose-300 transition-transform hover:scale-110"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                        <div className="mt-2 min-w-0">
                          <div className="truncate text-xs font-semibold text-[var(--canto-ink)]">
                            {item.media.title}
                          </div>
                          <div className="mt-0.5 flex items-center justify-between gap-1 text-[10px] text-[var(--canto-ink-muted)]">
                            <span className="truncate">{item.media.artist || "未知歌手"}</span>
                            {item.media.duration_secs ? (
                              <span className="canto-mono shrink-0">
                                {formatTime(item.media.duration_secs)}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  /* MODE 3: HIGH-DENSITY COMPACT ARCHIVAL INDEX */
                  <div className="space-y-1">
                    {filteredTracks.map((item, idx) => {
                      const badge = providerBadge(item.media.meta.provider);
                      return (
                        <div
                          key={`${selectedPlaylist.id}-list-${item.id}-${idx}`}
                          onPointerDown={(e) =>
                            startPointerDrag(
                              e,
                              { fromPlaylistId: selectedPlaylist.id, media: item.media },
                              item.media,
                            )
                          }
                          onDoubleClick={(e) => {
                            const coverEl =
                              e.currentTarget.querySelector<HTMLElement>("[data-folio-cover]");
                            handlePlayTrack(selectedPlaylist.id, item.id, item.media, coverEl);
                          }}
                          className="group flex cursor-grab items-center gap-3 rounded-lg border border-transparent px-2.5 py-1.5 transition-colors select-none hover:border-[var(--canto-hairline)] hover:bg-[var(--canto-surface)] active:cursor-grabbing"
                        >
                          <span className="canto-mono w-6 shrink-0 text-center text-[10px] text-[var(--canto-ink-muted)]">
                            {String(idx + 1).padStart(2, "0")}
                          </span>
                          <div
                            data-folio-cover
                            className="h-8 w-8 shrink-0 overflow-hidden rounded-md border border-[var(--canto-hairline)]"
                            style={{ background: derivePosterGradient(item.media.title + idx) }}
                          >
                            <CoverImage
                              src={item.media.cover.url}
                              alt={item.media.title}
                              serverPort={snapshot.config.server_port}
                              className="h-full w-full object-cover"
                              fallback={null}
                            />
                          </div>
                          <div className="min-w-0 flex-1 truncate text-xs font-medium text-[var(--canto-ink)]">
                            {item.media.title}
                          </div>
                          <div className="hidden w-32 shrink-0 truncate text-[11px] text-[var(--canto-ink-secondary)] sm:block">
                            {item.media.artist || "未知"}
                          </div>
                          <div className="hidden w-32 shrink-0 truncate text-[11px] text-[var(--canto-ink-muted)] xl:block">
                            {item.media.album || "—"}
                          </div>
                          <span
                            className={`canto-mono hidden shrink-0 rounded border px-1.5 py-0 text-[9px] md:inline ${badge.color}`}
                          >
                            {badge.label}
                          </span>
                          <span className="canto-mono w-10 shrink-0 text-right text-[10px] text-[var(--canto-ink-muted)]">
                            {item.media.duration_secs ? formatTime(item.media.duration_secs) : "--:--"}
                          </span>
                          <div className="flex shrink-0 items-center gap-1 opacity-75 transition-opacity group-hover:opacity-100">
                            <button
                              type="button"
                              onClick={(e) => {
                                const coverEl = e.currentTarget
                                  .closest(".group")
                                  ?.querySelector<HTMLElement>("[data-folio-cover]");
                                handlePlayTrack(selectedPlaylist.id, item.id, item.media, coverEl);
                              }}
                              title="立即播放"
                              className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--canto-cta-bg)] text-[var(--canto-cta-ink)]"
                            >
                              <Play className="ml-0.5 h-3 w-3 fill-current" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void fireflyApi.enqueueMedia(
                                  item.media,
                                  item.playback_mode,
                                  false,
                                )
                              }
                              title="加入队列"
                              className="flex h-6 w-6 items-center justify-center rounded-full border border-[var(--canto-hairline)] text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                            >
                              <Plus className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void fireflyApi.removePlaylistItem(selectedPlaylist.id, item.id)
                              }
                              title="移出"
                              className="flex h-6 w-6 items-center justify-center rounded-full text-[var(--canto-ink-muted)] hover:text-[var(--canto-on-air)]"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>
          </div>
        ) : (
          <div className="canto-glass-sheet flex flex-1 items-center justify-center rounded-2xl text-sm text-[var(--canto-ink-muted)]">
            请在上方黑胶陈列架点选任意盒匣展开活页册
          </div>
        )}
      </div>

      {/* Expandable Dual-Mode Collector's Intake Modal */}
      <ArchiveIntakeModal
        open={intakeOpen}
        playlists={playlists}
        importUri={importUri}
        importTarget={importTarget}
        importing={importing}
        newPlaylistName={newPlaylistName}
        creating={creating}
        onChangeImportUri={setImportUri}
        onChangeImportTarget={setImportTarget}
        onImport={handleImport}
        onChangeNewName={setNewPlaylistName}
        onCreate={handleCreatePlaylist}
        onClose={() => setIntakeOpen(false)}
      />

      {trackDragGhost}
    </div>
  );
};
