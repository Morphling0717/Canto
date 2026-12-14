import React, { useMemo, useState } from "react";
import {
  ArrowUpToLine,
  Disc,
  Film,
  ListMusic,
  MessageSquareText,
  Music2,
  Play,
  Radio,
  Trash2,
  Volume2,
} from "lucide-react";
import type { StageSnapshot } from "../../types";
import { formatTime, getGuardBadge, getPriorityBadge, providerBadge } from "../../types";
import { resolveRemoteCoverUrl } from "../../remote/useRemoteSession";

interface RemoteQueueTabProps {
  snapshot: StageSnapshot;
  remoteFetch: <T = unknown>(path: string, init?: RequestInit) => Promise<T>;
  refreshSnapshot: () => Promise<void>;
  patchSnapshot: (updater: (prev: StageSnapshot) => StageSnapshot) => void;
  onToast: (level: "info" | "success" | "warning" | "error", title: string, detail?: string) => void;
}

type QueueSubTab = "queue" | "album" | "danmaku" | "playlists";

function formatClock(tsMs: number): string {
  const d = new Date(tsMs);
  if (Number.isNaN(d.getTime())) return "";
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
}

export const RemoteQueueTab: React.FC<RemoteQueueTabProps> = ({
  snapshot,
  remoteFetch,
  refreshSnapshot,
  patchSnapshot,
  onToast,
}) => {
  const [subTab, setSubTab] = useState<QueueSubTab>("queue");
  const [confirmClearQueue, setConfirmClearQueue] = useState(false);
  const [confirmClearAlbum, setConfirmClearAlbum] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string>(
    snapshot.active_playlist_id || snapshot.saved_playlists[0]?.id || "",
  );

  const albumQueue = snapshot.album_queue ?? [];
  const pausedAlbum = snapshot.paused_album_track ?? null;
  const danmakuNewest = useMemo(
    () => [...snapshot.recent_danmaku].reverse(),
    [snapshot.recent_danmaku],
  );
  const activePlaylist = useMemo(() => {
    return (
      snapshot.saved_playlists.find((p) => p.id === selectedPlaylistId) ??
      snapshot.saved_playlists.find((p) => p.id === snapshot.active_playlist_id) ??
      snapshot.saved_playlists[0] ??
      null
    );
  }, [snapshot.saved_playlists, snapshot.active_playlist_id, selectedPlaylistId]);

  const handleToggleMode = async (id: string) => {
    setBusyId(id);
    try {
      await remoteFetch("/api/queue/toggle_mode", {
        method: "POST",
        body: JSON.stringify({ id }),
      });
      void refreshSnapshot();
    } catch (e) {
      onToast("error", "切换音视频模式失败", e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  };

  const handlePromoteQueue = async (id: string, title: string) => {
    try {
      navigator.vibrate?.(10);
    } catch {
      // ignore unsupported browsers
    }
    patchSnapshot((prev) => {
      const idx = prev.queue.findIndex((q) => q.id === id);
      if (idx <= 0) return prev;
      const nextQueue = [...prev.queue];
      const [picked] = nextQueue.splice(idx, 1);
      nextQueue.unshift({ ...picked, priority: "host" });
      return { ...prev, queue: nextQueue };
    });
    setBusyId(id);
    try {
      await remoteFetch("/api/queue/promote", {
        method: "POST",
        body: JSON.stringify({ id }),
      });
      onToast("success", "已置顶曲目", title);
      void refreshSnapshot();
    } catch (e) {
      void refreshSnapshot();
      onToast("error", "置顶失败", e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  };

  const handleRemoveQueue = async (id: string, title: string) => {
    patchSnapshot((prev) => ({
      ...prev,
      queue: prev.queue.filter((q) => q.id !== id),
    }));
    setBusyId(id);
    try {
      await remoteFetch("/api/queue/remove", {
        method: "POST",
        body: JSON.stringify({ id }),
      });
      onToast("info", "已移出队列", title);
      void refreshSnapshot();
    } catch (e) {
      void refreshSnapshot();
      onToast("error", "移除失败", e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  };

  const handlePlayQueueItem = async (id: string, title: string) => {
    setBusyId(id);
    try {
      await remoteFetch("/api/queue/play_item", {
        method: "POST",
        body: JSON.stringify({ id }),
      });
      onToast("success", "开始播放", title);
      void refreshSnapshot();
    } catch (e) {
      onToast("error", "播放失败", e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  };

  const handleClearQueue = async () => {
    setConfirmClearQueue(false);
    patchSnapshot((prev) => ({ ...prev, queue: [] }));
    try {
      await remoteFetch("/api/queue/clear", { method: "POST" });
      onToast("warning", "已清空待播队列");
      void refreshSnapshot();
    } catch (e) {
      void refreshSnapshot();
      onToast("error", "清空队列失败", e instanceof Error ? e.message : String(e));
    }
  };

  const handleClearAlbumQueue = async () => {
    setConfirmClearAlbum(false);
    patchSnapshot((prev) => ({ ...prev, album_queue: [], paused_album_track: null }));
    try {
      await remoteFetch("/api/album/clear", { method: "POST" });
      onToast("warning", "已清空背景专辑池");
      void refreshSnapshot();
    } catch (e) {
      void refreshSnapshot();
      onToast("error", "清空专辑池失败", e instanceof Error ? e.message : String(e));
    }
  };

  const handlePlayPlaylistItem = async (playlistId: string, itemId: string, title: string) => {
    setBusyId(itemId);
    try {
      await remoteFetch("/api/playlists/play_item", {
        method: "POST",
        body: JSON.stringify({ playlist_id: playlistId, item_id: itemId }),
      });
      onToast("success", "开始播放歌单曲目", title);
    } catch (e) {
      onToast("error", "播放失败", e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  };

  const subTabs: { id: QueueSubTab; label: string; count?: number; icon: React.ReactNode }[] = [
    { id: "queue", label: "待播", count: snapshot.queue.length, icon: <ListMusic className="h-3.5 w-3.5" /> },
    {
      id: "album",
      label: "专辑池",
      count: albumQueue.length + (pausedAlbum ? 1 : 0),
      icon: <Disc className="h-3.5 w-3.5" />,
    },
    { id: "danmaku", label: "弹幕", count: snapshot.recent_danmaku.length, icon: <MessageSquareText className="h-3.5 w-3.5" /> },
    { id: "playlists", label: "歌单", count: snapshot.saved_playlists.length, icon: <Music2 className="h-3.5 w-3.5" /> },
  ];

  return (
    <div className="flex flex-col gap-3 px-4 pb-6 pt-3">
      {/* Sub-navigation pills */}
      <div className="grid grid-cols-4 gap-1 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] p-1">
        {subTabs.map((t) => {
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setSubTab(t.id);
                setConfirmClearQueue(false);
                setConfirmClearAlbum(false);
              }}
              className={`flex flex-col items-center justify-center gap-0.5 rounded-xl py-2 text-[11px] font-medium transition ${
                active
                  ? "bg-[var(--canto-accent)] text-[#090b0e] shadow-sm"
                  : "text-[var(--canto-ink-secondary)]"
              }`}
            >
              <div className="flex items-center gap-1">
                {t.icon}
                <span>{t.label}</span>
              </div>
              <span className={`canto-mono text-[9px] ${active ? "text-[#090b0e]/75" : "text-[var(--canto-ink-muted)]"}`}>
                {t.count ?? 0}
              </span>
            </button>
          );
        })}
      </div>

      {/* 1. Queue */}
      {subTab === "queue" && (
        <div className="flex flex-col gap-2.5">
          {snapshot.queue.length > 0 && (
            <div className="flex items-center justify-between px-1">
              <span className="text-[12px] text-[var(--canto-ink-muted)]">
                共 {snapshot.queue.length} 首观众点播曲目
              </span>
              {confirmClearQueue ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setConfirmClearQueue(false)}
                    className="rounded-lg border border-[var(--canto-hairline)] px-2.5 py-1 text-[11px] text-[var(--canto-ink-secondary)]"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleClearQueue()}
                    className="rounded-lg bg-rose-500 px-2.5 py-1 text-[11px] font-semibold text-white"
                  >
                    确认清空
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClearQueue(true)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] px-2.5 py-1 text-[11px] text-[var(--canto-ink-secondary)]"
                >
                  <Trash2 className="h-3 w-3" />
                  清空队列
                </button>
              )}
            </div>
          )}

          {snapshot.queue.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--canto-hairline)] bg-[var(--canto-surface-1)]/60 py-14 text-center">
              <ListMusic className="mb-2 h-8 w-8 text-[var(--canto-ink-muted)]" />
              <p className="text-[13px] font-medium text-[var(--canto-ink-secondary)]">待播队列为空</p>
              <p className="mt-1 text-[11px] text-[var(--canto-ink-muted)]">
                可切换到「点歌」标签搜索插播，或等待直播间弹幕点播
              </p>
            </div>
          ) : (
            snapshot.queue.map((item, idx) => {
              const pBadge = providerBadge(item.media.meta.provider);
              const prio = getPriorityBadge(item.priority, item.sc_price_cny);
              const cover = resolveRemoteCoverUrl(item.media.cover.url);
              const canVideo =
                item.media.media_kind === "video" ||
                item.media.meta.provider === "bilibili-video";
              return (
                <div
                  key={item.id}
                  className="flex items-center gap-3 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] p-2.5"
                >
                  <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-xl bg-[var(--canto-surface-2)]">
                    {cover ? (
                      <img src={cover} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-[11px] font-semibold text-[var(--canto-ink-muted)]">
                        #{idx + 1}
                      </div>
                    )}
                    <span className="canto-mono absolute left-1 top-1 rounded bg-black/70 px-1 text-[9px] text-white">
                      {idx + 1}
                    </span>
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[13px] font-semibold text-[var(--canto-ink-primary)]">
                        {item.media.title}
                      </span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[11px] text-[var(--canto-ink-muted)]">
                      <span className="truncate max-w-[120px]">{item.media.artist}</span>
                      <span>·</span>
                      <span className={`rounded border px-1 py-0 text-[9px] ${pBadge.color}`}>
                        {pBadge.label}
                      </span>
                      {prio && (
                        <span className={`rounded border px-1 py-0 text-[9px] ${prio.className}`}>
                          {prio.shortLabel}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 truncate text-[10px] text-[var(--canto-ink-muted)]">
                      点歌：{item.requester.name || "主播"}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {canVideo && (
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => void handleToggleMode(item.id)}
                        title={item.playback_mode === "video_stage" ? "切回纯音频" : "放行视频画面"}
                        className={`flex h-9 w-9 items-center justify-center rounded-xl border transition active:scale-95 ${
                          item.playback_mode === "video_stage"
                            ? "border-sky-400/50 bg-sky-500/20 text-sky-300"
                            : "border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] text-[var(--canto-ink-muted)]"
                        }`}
                      >
                        {item.playback_mode === "video_stage" ? (
                          <Film className="h-4 w-4" />
                        ) : (
                          <Volume2 className="h-4 w-4" />
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busyId === item.id}
                      onClick={() => void handlePlayQueueItem(item.id, item.media.title)}
                      aria-label="立即播放"
                      className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--canto-accent)]/15 text-[var(--canto-accent)] transition active:scale-95 disabled:opacity-50"
                    >
                      <Play className="h-4 w-4 fill-current" />
                    </button>
                    {idx > 0 && (
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => void handlePromoteQueue(item.id, item.media.title)}
                        aria-label="置顶"
                        className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] text-[var(--canto-ink-secondary)] transition active:scale-95 disabled:opacity-50"
                      >
                        <ArrowUpToLine className="h-4 w-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busyId === item.id}
                      onClick={() => void handleRemoveQueue(item.id, item.media.title)}
                      aria-label="移除"
                      className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] text-rose-400 transition active:scale-95 disabled:opacity-50"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* 2. Background Album Pool */}
      {subTab === "album" && (
        <div className="flex flex-col gap-2.5">
          {(pausedAlbum || albumQueue.length > 0) && (
            <div className="flex items-center justify-between px-1">
              <span className="text-[12px] text-[var(--canto-ink-muted)]">
                无单曲点播时自动续播专辑背景池
              </span>
              {confirmClearAlbum ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setConfirmClearAlbum(false)}
                    className="rounded-lg border border-[var(--canto-hairline)] px-2.5 py-1 text-[11px]"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleClearAlbumQueue()}
                    className="rounded-lg bg-rose-500 px-2.5 py-1 text-[11px] font-semibold text-white"
                  >
                    确认清空
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClearAlbum(true)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] px-2.5 py-1 text-[11px] text-[var(--canto-ink-secondary)]"
                >
                  <Trash2 className="h-3 w-3" />
                  清空专辑池
                </button>
              )}
            </div>
          )}

          {pausedAlbum && (
            <div className="rounded-2xl border border-amber-400/35 bg-amber-500/10 p-3">
              <div className="mb-1 flex items-center justify-between text-[11px] text-amber-300">
                <span className="font-semibold">已暂存断点 · 等待单曲播完恢复</span>
                <span className="canto-mono">{formatTime(pausedAlbum.position_secs)}</span>
              </div>
              <p className="truncate text-[13px] font-semibold text-[var(--canto-ink-primary)]">
                {pausedAlbum.item.media.title}
              </p>
              <p className="truncate text-[11px] text-[var(--canto-ink-secondary)]">
                {pausedAlbum.item.media.artist}
                {pausedAlbum.item.album_request_title ? ` · 《${pausedAlbum.item.album_request_title}》` : ""}
              </p>
            </div>
          )}

          {albumQueue.length === 0 && !pausedAlbum ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--canto-hairline)] bg-[var(--canto-surface-1)]/60 py-14 text-center">
              <Disc className="mb-2 h-8 w-8 text-[var(--canto-ink-muted)]" />
              <p className="text-[13px] font-medium text-[var(--canto-ink-secondary)]">背景专辑池为空</p>
              <p className="mt-1 text-[11px] text-[var(--canto-ink-muted)]">
                舰长/房管/SC 点播专辑后会在此排队，遇普通点歌自动让路
              </p>
            </div>
          ) : (
            albumQueue.map((item, idx) => (
              <div
                key={item.id}
                className="flex items-center gap-3 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] px-3 py-2.5"
              >
                <span className="canto-mono w-6 text-center text-[11px] text-[var(--canto-ink-muted)]">
                  {idx + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-medium text-[var(--canto-ink-primary)]">
                    {item.media.title}
                  </p>
                  <p className="truncate text-[11px] text-[var(--canto-ink-muted)]">
                    {item.media.artist}
                    {item.album_request_title ? ` · ${item.album_request_title}` : ""}
                  </p>
                </div>
                <span className="shrink-0 text-[10px] text-[var(--canto-ink-muted)]">
                  {item.requester.name}
                </span>
              </div>
            ))
          )}
        </div>
      )}

      {/* 3. Danmaku Teletype */}
      {subTab === "danmaku" && (
        <div className="flex flex-col gap-2">
          {danmakuNewest.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--canto-hairline)] bg-[var(--canto-surface-1)]/60 py-14 text-center">
              <Radio className="mb-2 h-8 w-8 text-[var(--canto-ink-muted)]" />
              <p className="text-[13px] font-medium text-[var(--canto-ink-secondary)]">暂无实时弹幕记录</p>
              <p className="mt-1 text-[11px] text-[var(--canto-ink-muted)]">
                直播间连接后，观众弹幕与 SC 将实时同步至此
              </p>
            </div>
          ) : (
            danmakuNewest.map((msg, i) => {
              const guard = getGuardBadge(msg.user.guard_level);
              const isSc = Boolean(msg.sc_price_cny && msg.sc_price_cny > 0);
              return (
                <div
                  key={`${msg.timestamp_ms}-${msg.user.uid}-${i}`}
                  className={`rounded-2xl border px-3 py-2.5 ${
                    isSc
                      ? "border-amber-400/45 bg-amber-500/12"
                      : "border-[var(--canto-hairline)] bg-[var(--canto-surface-1)]"
                  }`}
                >
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      {guard && (
                        <span className={`shrink-0 rounded border px-1 py-0 text-[9px] ${guard.className}`}>
                          {guard.label}
                        </span>
                      )}
                      {msg.user.is_admin && (
                        <span className="shrink-0 rounded border border-sky-400/40 bg-sky-500/20 px-1 py-0 text-[9px] text-sky-200">
                          房管
                        </span>
                      )}
                      {isSc && (
                        <span className="shrink-0 rounded bg-amber-400 px-1.5 py-0 text-[9px] font-bold text-[#090b0e]">
                          SC ¥{msg.sc_price_cny}
                        </span>
                      )}
                      <span className="truncate text-[12px] font-medium text-[var(--canto-ink-secondary)]">
                        {msg.user.name}
                      </span>
                    </div>
                    <span className="canto-mono shrink-0 text-[10px] text-[var(--canto-ink-muted)]">
                      {formatClock(msg.timestamp_ms)}
                    </span>
                  </div>
                  <p className="break-words text-[13px] leading-snug text-[var(--canto-ink-primary)]">
                    {msg.text}
                  </p>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* 4. Saved Playlists */}
      {subTab === "playlists" && (
        <div className="flex flex-col gap-3">
          {snapshot.saved_playlists.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--canto-hairline)] bg-[var(--canto-surface-1)]/60 py-14 text-center">
              <Music2 className="mb-2 h-8 w-8 text-[var(--canto-ink-muted)]" />
              <p className="text-[13px] font-medium text-[var(--canto-ink-secondary)]">尚未建立闲时歌单</p>
            </div>
          ) : (
            <>
              <div className="flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none]">
                {snapshot.saved_playlists.map((pl) => {
                  const selected = activePlaylist?.id === pl.id;
                  return (
                    <button
                      key={pl.id}
                      type="button"
                      onClick={() => setSelectedPlaylistId(pl.id)}
                      className={`shrink-0 rounded-full border px-3 py-1.5 text-[12px] font-medium transition ${
                        selected
                          ? "border-[var(--canto-accent)] bg-[var(--canto-accent)]/15 text-[var(--canto-accent)]"
                          : "border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] text-[var(--canto-ink-secondary)]"
                      }`}
                    >
                      {pl.name} ({pl.items.length})
                    </button>
                  );
                })}
              </div>

              {activePlaylist && (
                <div className="flex flex-col gap-2">
                  {activePlaylist.items.length === 0 ? (
                    <p className="py-10 text-center text-[12px] text-[var(--canto-ink-muted)]">
                      该歌单暂无曲目
                    </p>
                  ) : (
                    activePlaylist.items.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center gap-3 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] px-3 py-2.5"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[13px] font-medium text-[var(--canto-ink-primary)]">
                            {item.media.title}
                          </p>
                          <p className="truncate text-[11px] text-[var(--canto-ink-muted)]">
                            {item.media.artist}
                            {item.media.duration_secs ? ` · ${formatTime(item.media.duration_secs)}` : ""}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={busyId === item.id}
                          onClick={() =>
                            void handlePlayPlaylistItem(
                              activePlaylist.id,
                              item.id,
                              item.media.title,
                            )
                          }
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--canto-accent)]/15 text-[var(--canto-accent)] transition active:scale-95 disabled:opacity-50"
                          aria-label="播放此曲"
                        >
                          <Play className="h-4 w-4 fill-current" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};
