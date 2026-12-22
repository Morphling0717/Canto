import React, { useEffect, useMemo, useState } from "react";
import {
  Check,
  Disc3,
  Edit3,
  FolderInput,
  Loader2,
  Music2,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  Repeat1,
  Search,
  Shuffle,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import type { PlayOrderMode, QueueItem, SavedPlaylist, StageSnapshot } from "../../types";
import { formatTime, providerBadge } from "../../types";
import { resolveRemoteCoverUrl } from "../../remote/useRemoteSession";
import { hapticCommit, hapticTick } from "../../remote/remotePhysics";
import { RemoteCrateShelf } from "./RemoteCrateShelf";
import { SwipeableTrackRow } from "./SwipeableTrackRow";

interface RemoteArchiveTabProps {
  snapshot: StageSnapshot;
  ecoMode: boolean;
  sendCmd: (payload: Record<string, unknown>) => boolean;
  remoteFetch: <T = unknown>(path: string, init?: RequestInit) => Promise<T>;
  refreshSnapshot: (force?: boolean) => Promise<void>;
  patchSnapshot: (updater: (prev: StageSnapshot) => StageSnapshot) => void;
  onLaunchFlight: (
    originEl: HTMLElement | null,
    coverUrl: string | null,
    title: string,
    kind: "queue" | "play",
  ) => void;
  onToast: (level: "info" | "success" | "warning" | "error", title: string, detail?: string) => void;
}

function formatTotalRuntime(totalSecs: number): string {
  if (!Number.isFinite(totalSecs) || totalSecs <= 0) return "00:00";
  const s = Math.floor(totalSecs);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) {
    return `${h}h ${String(m).padStart(2, "0")}m`;
  }
  return `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

export const RemoteArchiveTab: React.FC<RemoteArchiveTabProps> = React.memo(({
  snapshot,
  ecoMode,
  sendCmd,
  remoteFetch,
  refreshSnapshot,
  patchSnapshot,
  onLaunchFlight,
  onToast,
}) => {
  const playlists = snapshot.saved_playlists ?? [];
  const [selectedId, setSelectedId] = useState<string>(
    snapshot.active_playlist_id || playlists[0]?.id || "default",
  );
  const [trackFilter, setTrackFilter] = useState("");
  const [visibleLimit, setVisibleLimit] = useState(60);
  const [creatingOpen, setCreatingOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importUri, setImportUri] = useState("");
  const [importToNew, setImportToNew] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [togglingIdle, setTogglingIdle] = useState(false);

  useEffect(() => {
    setVisibleLimit(60);
    setConfirmDelete(false);
  }, [selectedId, trackFilter]);

  useEffect(() => {
    if (!confirmDelete) return;
    const t = window.setTimeout(() => setConfirmDelete(false), 4500);
    return () => window.clearTimeout(t);
  }, [confirmDelete]);

  useEffect(() => {
    if (playlists.length > 0 && !playlists.some((p) => p.id === selectedId)) {
      setSelectedId(snapshot.active_playlist_id || playlists[0].id);
    }
  }, [playlists, selectedId, snapshot.active_playlist_id]);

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

  const activePlaylist: SavedPlaylist | null =
    playlists.find((p) => p.id === selectedId) ?? playlists[0] ?? null;

  const filteredTracks = useMemo(() => {
    const items = activePlaylist?.items ?? [];
    const q = trackFilter.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (it) =>
        it.media.title.toLowerCase().includes(q) ||
        it.media.artist.toLowerCase().includes(q) ||
        it.media.album.toLowerCase().includes(q),
    );
  }, [activePlaylist, trackFilter]);

  const totalSecs = useMemo(
    () =>
      (activePlaylist?.items ?? []).reduce(
        (acc, it) => acc + Math.max(0, it.media.duration_secs ?? 0),
        0,
      ),
    [activePlaylist],
  );

  const handleCreatePlaylist = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newName.trim();
    if (!name) return;
    setBusyAction("create");
    try {
      const created = await remoteFetch<SavedPlaylist>("/api/playlists/create", {
        method: "POST",
        body: JSON.stringify({ name }),
      });
      setNewName("");
      setCreatingOpen(false);
      if (created?.id) {
        patchSnapshot((prev) => {
          const list = prev.saved_playlists ?? [];
          if (list.some((p) => p.id === created.id)) return prev;
          return { ...prev, saved_playlists: [...list, created] };
        });
        setSelectedId(created.id);
      }
      onToast("success", "已新建黑胶盒匣", created?.name || name);
    } catch (err) {
      onToast("error", "新建失败", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleActivate = async (pl: SavedPlaylist) => {
    setBusyAction("activate");
    try {
      await remoteFetch("/api/playlists/activate", {
        method: "POST",
        body: JSON.stringify({ id: pl.id }),
      });
      onToast("success", "已设为当前闲时主槽", pl.name);
    } catch (err) {
      onToast("error", "切换主槽失败", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleCommitRename = async () => {
    if (!activePlaylist) return;
    const next = renameDraft.trim();
    if (!next || next === activePlaylist.name) {
      setRenaming(false);
      return;
    }
    setBusyAction("rename");
    try {
      await remoteFetch("/api/playlists/rename", {
        method: "POST",
        body: JSON.stringify({ id: activePlaylist.id, name: next }),
      });
      setRenaming(false);
      onToast("success", "盒匣已重命名", next);
    } catch (err) {
      onToast("error", "重命名失败", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeletePlaylist = async () => {
    if (!activePlaylist || busyAction === "delete") return;
    setBusyAction("delete");
    try {
      await remoteFetch("/api/playlists/delete", {
        method: "POST",
        body: JSON.stringify({ id: activePlaylist.id }),
      });
      setConfirmDelete(false);
      onToast("warning", "已删除盒匣", activePlaylist.name);
    } catch (err) {
      onToast("error", "删除失败", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleRefreshExternal = async (pl: SavedPlaylist) => {
    setBusyAction("refresh");
    try {
      const res = await remoteFetch<{ count?: number }>("/api/playlists/refresh", {
        method: "POST",
        body: JSON.stringify({ id: pl.id }),
      });
      onToast("success", `盒匣「${pl.name}」已刷新同步`, `共 ${res?.count ?? pl.items.length} 首`);
    } catch (err) {
      onToast("error", "刷新同步失败", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleSyncNetEaseDaily = async () => {
    setBusyAction("daily");
    try {
      const res = await remoteFetch<{ count?: number }>("/api/playlists/sync_netease_daily", {
        method: "POST",
      });
      const count = res?.count ?? 0;
      if (count <= 0) {
        onToast("warning", "未获取到日推曲目", "请先在桌面端登录网易云音乐账号后再试");
      } else {
        setSelectedId("netease_daily_recommend");
        onToast("success", "网易云每日推荐已同步", `共 ${count} 首`);
      }
    } catch (err) {
      onToast("error", "同步日推失败（请确认桌面端已登录网易云）", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleImportUri = async (e: React.FormEvent) => {
    e.preventDefault();
    const uri = importUri.trim();
    if (!uri) return;
    setBusyAction("import");
    try {
      const res = await remoteFetch<{ count?: number }>("/api/playlists/import", {
        method: "POST",
        body: JSON.stringify({
          playlist_id: importToNew ? null : activePlaylist?.id ?? null,
          uri,
        }),
      });
      setImportUri("");
      setImportOpen(false);
      onToast("success", `已成功导入 ${res?.count ?? 0} 首曲目`);
    } catch (err) {
      onToast("error", "导入歌单失败", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleIdleAutoPlay = async () => {
    if (togglingIdle) return;
    setTogglingIdle(true);
    const nextVal = !snapshot.config.use_idle_playlist;
    patchSnapshot((prev) => ({
      ...prev,
      config: { ...prev.config, use_idle_playlist: nextVal },
    }));
    try {
      await remoteFetch("/api/config", {
        method: "POST",
        body: JSON.stringify({
          ...snapshot.config,
          use_idle_playlist: nextVal,
        }),
      });
      onToast("info", nextVal ? "已开启无人点歌自动轮播" : "已关闭无人点歌自动轮播");
    } catch (err) {
      void refreshSnapshot(true);
      onToast("error", "更新轮播开关失败", err instanceof Error ? err.message : String(err));
    } finally {
      setTogglingIdle(false);
    }
  };

  const handlePlayItem = async (
    plId: string,
    item: QueueItem,
    originEl?: HTMLElement | null,
  ) => {
    setBusyAction(`play:${item.id}`);
    hapticCommit();
    onLaunchFlight(
      originEl ?? null,
      resolveRemoteCoverUrl(item.media.cover.url, 200) || null,
      item.media.title,
      "play",
    );
    try {
      await remoteFetch("/api/playlists/play_item", {
        method: "POST",
        body: JSON.stringify({ playlist_id: plId, item_id: item.id }),
      });
      onToast("success", "开始播放盒匣曲目", item.media.title);
    } catch (err) {
      onToast("error", "播放失败", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleEnqueueItem = async (item: QueueItem, originEl?: HTMLElement | null) => {
    setBusyAction(`enq:${item.id}`);
    hapticCommit();
    onLaunchFlight(
      originEl ?? null,
      resolveRemoteCoverUrl(item.media.cover.url, 200) || null,
      item.media.title,
      "queue",
    );
    try {
      const mode =
        item.media.media_kind === "video" && snapshot.config.global_video_enabled
          ? "video_stage"
          : "audio_only";
      await remoteFetch("/api/queue/enqueue", {
        method: "POST",
        body: JSON.stringify({ media: item.media, mode, play_now: false }),
      });
      onToast("success", "已加入待播队列", item.media.title);
    } catch (err) {
      onToast("error", "入队失败", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleRemoveItem = async (plId: string, item: QueueItem) => {
    patchSnapshot((prev) => ({
      ...prev,
      saved_playlists: prev.saved_playlists.map((p) =>
        p.id === plId ? { ...p, items: p.items.filter((x) => x.id !== item.id) } : p,
      ),
    }));
    try {
      await remoteFetch("/api/playlists/remove_item", {
        method: "POST",
        body: JSON.stringify({ playlist_id: plId, item_id: item.id }),
      });
      onToast("info", "已从盒匣移出", item.media.title);
    } catch (err) {
      void refreshSnapshot(true);
      onToast("error", "移出失败", err instanceof Error ? err.message : String(err));
    }
  };

  const orderModes: { id: PlayOrderMode; label: string; icon: React.ReactNode }[] = [
    { id: "sequential", label: "顺序", icon: <Repeat className="h-3 w-3" /> },
    { id: "shuffle", label: "随机", icon: <Shuffle className="h-3 w-3" /> },
    { id: "repeat_one", label: "单曲", icon: <Repeat1 className="h-3 w-3" /> },
  ];

  return (
    <div className="flex flex-col gap-3 px-4 pb-6 pt-3">
      {/* Top Idle Playback Bar */}
      <section className="rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[12px] font-medium text-[var(--canto-ink-secondary)]">
            无人点歌自动轮播
          </span>
          <button
            type="button"
            onClick={() => void handleToggleIdleAutoPlay()}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold transition ${
              snapshot.config.use_idle_playlist
                ? "border-[var(--canto-accent)]/55 bg-[var(--canto-accent)]/15 text-[var(--canto-accent)]"
                : "border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] text-[var(--canto-ink-muted)]"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                snapshot.config.use_idle_playlist ? "bg-[var(--canto-accent)]" : "bg-current opacity-40"
              }`}
            />
            {snapshot.config.use_idle_playlist ? "ON" : "OFF"}
          </button>
        </div>

        <div className="mt-2.5 grid grid-cols-3 gap-1 rounded-xl bg-[var(--canto-surface-2)] p-1">
          {orderModes.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => sendCmd({ cmd: "set_order_mode", mode: m.id })}
              className={`flex items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] font-medium transition ${
                snapshot.config.play_order_mode === m.id
                  ? "bg-[var(--canto-surface-1)] text-[var(--canto-ink-primary)] shadow-sm"
                  : "text-[var(--canto-ink-muted)]"
              }`}
            >
              {m.icon}
              <span>{m.label}</span>
            </button>
          ))}
        </div>
      </section>

      {/* 3D Perspective Vinyl Box-Set Crate Shelf */}
      <RemoteCrateShelf
        playlists={orderedPlaylists}
        selectedId={activePlaylist?.id ?? ""}
        activeMainId={snapshot.active_playlist_id}
        ecoMode={ecoMode}
        onSelect={(id) => {
          setSelectedId(id);
          setRenaming(false);
          setConfirmDelete(false);
        }}
        onToggleCreate={() => setCreatingOpen((v) => !v)}
      />

      {/* Create Box-Set Form */}
      {creatingOpen && (
        <form
          onSubmit={(e) => void handleCreatePlaylist(e)}
          className="flex items-center gap-2 rounded-2xl border border-[var(--canto-accent)]/40 bg-[var(--canto-surface-1)] p-2.5"
        >
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="输入新黑胶盒匣名称..."
            maxLength={36}
            className="h-10 min-w-0 flex-1 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] px-3 text-[16px] text-[var(--canto-ink-primary)] outline-none focus:border-[var(--canto-accent)]"
          />
          <button
            type="submit"
            disabled={busyAction === "create" || !newName.trim()}
            className="h-10 rounded-xl bg-[var(--canto-accent)] px-3.5 text-[12px] font-semibold text-[var(--canto-text-on-accent)] disabled:opacity-45"
          >
            创建
          </button>
          <button
            type="button"
            onClick={() => setCreatingOpen(false)}
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--canto-hairline)] text-[var(--canto-ink-muted)]"
          >
            <X className="h-4 w-4" />
          </button>
        </form>
      )}

      {/* Selected Playlist Header & Tools */}
      {activePlaylist && (
        <section className="flex flex-col gap-2.5 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] p-3.5">
          <div className="flex items-start justify-between gap-2">
            {renaming ? (
              <div className="flex flex-1 items-center gap-1.5">
                <input
                  type="text"
                  value={renameDraft}
                  onChange={(e) => setRenameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void handleCommitRename();
                  }}
                  className="h-10 min-w-0 flex-1 rounded-lg border border-[var(--canto-accent)] bg-[var(--canto-surface-2)] px-2.5 text-[16px] text-[var(--canto-ink-primary)] outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleCommitRename()}
                  className="flex h-10 w-10 items-center justify-center rounded-lg bg-[var(--canto-accent)] text-[var(--canto-text-on-accent)]"
                >
                  <Check className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setRenaming(false)}
                  className="flex h-10 w-10 items-center justify-center rounded-lg border border-[var(--canto-hairline)] text-[var(--canto-ink-muted)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <h2 className="truncate text-[15px] font-bold text-[var(--canto-ink-primary)]">
                    {activePlaylist.name}
                  </h2>
                  {activePlaylist.id === snapshot.active_playlist_id && (
                    <span className="shrink-0 rounded-full bg-[var(--canto-accent)]/15 px-2 py-0.5 text-[10px] font-semibold text-[var(--canto-accent)]">
                      当前主槽
                    </span>
                  )}
                </div>
                <p className="canto-mono mt-0.5 text-[11px] text-[var(--canto-ink-muted)]">
                  {activePlaylist.items.length} 首 · 总时长 {formatTotalRuntime(totalSecs)}
                </p>
              </div>
            )}

            {!renaming && (
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setRenameDraft(activePlaylist.name);
                    setRenaming(true);
                  }}
                  aria-label="重命名盒匣"
                  className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] text-[var(--canto-ink-secondary)]"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                </button>
                {playlists.length > 1 &&
                  (confirmDelete ? (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={busyAction === "delete"}
                        onClick={() => setConfirmDelete(false)}
                        className="h-10 rounded-xl border border-[var(--canto-hairline)] px-2.5 text-[11px] text-[var(--canto-ink-secondary)]"
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        disabled={busyAction === "delete"}
                        onClick={() => void handleDeletePlaylist()}
                        className="h-10 rounded-xl bg-rose-500 px-3 text-[11px] font-semibold text-white disabled:opacity-50"
                      >
                        确认删
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(true)}
                      aria-label="删除盒匣"
                      className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  ))}
              </div>
            )}
          </div>

          {/* Quick Operations Row */}
          <div className="flex flex-wrap gap-1.5">
            {activePlaylist.id !== snapshot.active_playlist_id && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleActivate(activePlaylist)}
                className="inline-flex items-center gap-1 rounded-xl bg-[var(--canto-accent)] px-3 py-1.5 text-[11px] font-semibold text-[var(--canto-text-on-accent)] active:scale-95 disabled:opacity-50"
              >
                <Disc3 className="h-3.5 w-3.5" />
                <span>设为主垫场槽</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setImportOpen((v) => !v)}
              className="inline-flex items-center gap-1 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--canto-ink-primary)]"
            >
              <FolderInput className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
              <span>导入链接</span>
            </button>
            {activePlaylist.source_uri && (
              <button
                type="button"
                disabled={busyAction === "refresh"}
                onClick={() => void handleRefreshExternal(activePlaylist)}
                className="inline-flex items-center gap-1 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--canto-ink-secondary)]"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${busyAction === "refresh" ? "animate-spin" : ""}`} />
                <span>刷新同步</span>
              </button>
            )}
            <button
              type="button"
              disabled={busyAction === "daily"}
              onClick={() => {
                hapticTick();
                void handleSyncNetEaseDaily();
              }}
              className="inline-flex items-center gap-1 rounded-xl border border-rose-400/40 bg-rose-500/12 px-2.5 py-1.5 text-[11px] font-medium text-rose-400 active:scale-95"
            >
              {busyAction === "daily" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              <span>同步网易云日推</span>
            </button>
          </div>

          {/* Collapsible External Playlist Import */}
          {importOpen && (
            <form
              onSubmit={(e) => void handleImportUri(e)}
              className="flex flex-col gap-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] p-2.5"
            >
              <input
                type="text"
                value={importUri}
                onChange={(e) => setImportUri(e.target.value)}
                placeholder="粘贴网易云 / QQ / 酷狗 / 酷我 / B站分享文案或链接..."
                className="h-10 w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] px-2.5 text-[16px] text-[var(--canto-ink-primary)] outline-none focus:border-[var(--canto-accent)]"
              />
              <div className="flex items-center justify-between gap-2">
                <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--canto-ink-secondary)]">
                  <input
                    type="checkbox"
                    checked={importToNew}
                    onChange={(e) => setImportToNew(e.target.checked)}
                    className="accent-[var(--canto-accent)]"
                  />
                  导入为独立新盒匣
                </label>
                <button
                  type="submit"
                  disabled={busyAction === "import" || !importUri.trim()}
                  className="inline-flex h-8 items-center gap-1 rounded-lg bg-[var(--canto-accent)] px-3 text-[11px] font-semibold text-[var(--canto-text-on-accent)] disabled:opacity-45"
                >
                  {busyAction === "import" ? <Loader2 className="h-3 w-3 animate-spin" /> : "开始导入"}
                </button>
              </div>
            </form>
          )}
        </section>
      )}

      {/* Track Search Filter inside Active Box-Set */}
      {activePlaylist && activePlaylist.items.length > 0 && (
        <div className="relative flex items-center">
          <Search className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-[var(--canto-ink-muted)]" />
          <input
            type="text"
            enterKeyHint="search"
            value={trackFilter}
            onChange={(e) => setTrackFilter(e.target.value)}
            placeholder={`在「${activePlaylist.name}」内筛选曲目...`}
            className="h-10 w-full rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] pl-9 pr-10 text-[16px] text-[var(--canto-ink-primary)] placeholder:text-[var(--canto-ink-muted)] focus:border-[var(--canto-accent)] focus:outline-none"
          />
          {trackFilter && (
            <button
              type="button"
              onClick={() => setTrackFilter("")}
              aria-label="清除筛选"
              className="absolute right-1.5 flex h-8 w-8 items-center justify-center rounded-full text-[var(--canto-ink-muted)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Track List */}
      {!activePlaylist || filteredTracks.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--canto-hairline)] bg-[var(--canto-surface-1)]/60 py-12 text-center">
          <Music2 className="mb-2 h-7 w-7 text-[var(--canto-ink-muted)]" />
          <p className="text-[13px] font-medium text-[var(--canto-ink-secondary)]">
            {trackFilter ? "盒内未匹配到相关曲目" : "当前盒匣暂无曲目"}
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <p className="px-1 text-[10.5px] text-[var(--canto-ink-muted)]">
            右滑曲目立即播 · 左滑可安全移出盒匣
          </p>
          {filteredTracks.slice(0, visibleLimit).map((item, idx) => {
            const cover = resolveRemoteCoverUrl(item.media.cover.url, 200);
            const pBadge = providerBadge(item.media.meta.provider);
            return (
              <SwipeableTrackRow
                key={item.id}
                ecoMode={ecoMode}
                disabled={busyAction !== null}
                rightAction={{
                  label: "立即播",
                  icon: <Play className="h-4 w-4 fill-current" />,
                  onTrigger: () => void handlePlayItem(activePlaylist.id, item),
                }}
                leftActions={[
                  {
                    id: "remove",
                    label: "移出",
                    icon: <Trash2 className="h-4 w-4" />,
                    tone: "danger",
                    onClick: () => void handleRemoveItem(activePlaylist.id, item),
                  },
                ]}
              >
                <div
                  className={`flex items-center gap-2.5 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)]/92 p-2.5 backdrop-blur-md ${
                    !ecoMode && idx < 10 ? "canto-stagger-row" : ""
                  }`}
                  style={!ecoMode && idx < 10 ? ({ "--canto-delay": `${idx * 22}ms` } as React.CSSProperties) : undefined}
                >
                  <div className="h-10 w-10 shrink-0 overflow-hidden rounded-xl border border-[var(--canto-hairline)]/60 bg-[var(--canto-surface-2)]">
                    {cover ? (
                      <img
                        src={cover}
                        alt=""
                        crossOrigin="anonymous"
                        loading="lazy"
                        fetchPriority="low"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-[var(--canto-ink-muted)]">
                        <Music2 className="h-4 w-4" />
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-semibold text-[var(--canto-ink-primary)]">
                      {item.media.title}
                    </p>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[var(--canto-ink-muted)]">
                      <span className="truncate">{item.media.artist}</span>
                      <span className={`shrink-0 rounded border px-1 py-0 text-[9px] ${pBadge.color}`}>
                        {pBadge.label}
                      </span>
                      {item.media.duration_secs ? (
                        <span className="canto-mono shrink-0 text-[10px]">
                          {formatTime(item.media.duration_secs)}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={(e) => void handlePlayItem(activePlaylist.id, item, e.currentTarget)}
                      aria-label="立即播放"
                      className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--canto-accent)]/18 text-[var(--canto-accent)] transition active:scale-90 disabled:opacity-50"
                    >
                      <Play className="h-3.5 w-3.5 fill-current" />
                    </button>
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={(e) => void handleEnqueueItem(item, e.currentTarget)}
                      aria-label="加入待播队列"
                      className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] text-[var(--canto-ink-primary)] transition active:scale-90 disabled:opacity-50"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </SwipeableTrackRow>
            );
          })}
          {filteredTracks.length > visibleLimit && (
            <button
              type="button"
              onClick={() => setVisibleLimit((n) => n + 60)}
              className="mt-1 flex h-11 w-full items-center justify-center rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] text-[12px] font-semibold text-[var(--canto-accent)] active:scale-[0.99]"
            >
              展开更多曲目（剩余 {filteredTracks.length - visibleLimit} 首）
            </button>
          )}
        </div>
      )}
    </div>
  );
});
RemoteArchiveTab.displayName = "RemoteArchiveTab";
