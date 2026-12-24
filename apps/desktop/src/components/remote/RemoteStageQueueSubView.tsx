import React, { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpToLine,
  Ban,
  Disc,
  Film,
  History,
  ListMusic,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  Volume2,
  Zap,
} from "lucide-react";
import type { QueueItem, StageSnapshot } from "../../types";
import { formatTime, getPriorityBadge, providerBadge } from "../../types";
import { resolveRemoteCoverUrl } from "../../remote/useRemoteSession";
import { SwipeableTrackRow, type SwipeAction } from "./SwipeableTrackRow";

interface RemoteStageQueueSubViewProps {
  snapshot: StageSnapshot;
  ecoMode: boolean;
  remoteFetch: <T = unknown>(path: string, init?: RequestInit) => Promise<T>;
  refreshSnapshot: (force?: boolean) => Promise<void>;
  patchSnapshot: (updater: (prev: StageSnapshot) => StageSnapshot) => void;
  onToast: (level: "info" | "success" | "warning" | "error", title: string, detail?: string) => void;
}

type QueueSection = "queue" | "album" | "history";

export const RemoteStageQueueSubView: React.FC<RemoteStageQueueSubViewProps> = React.memo(({
  snapshot,
  ecoMode,
  remoteFetch,
  refreshSnapshot,
  patchSnapshot,
  onToast,
}) => {
  const [section, setSection] = useState<QueueSection>("queue");
  const [confirmClearQueue, setConfirmClearQueue] = useState(false);
  const [confirmClearAlbum, setConfirmClearAlbum] = useState(false);
  const [blacklistTarget, setBlacklistTarget] = useState<QueueItem | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [historyItems, setHistoryItems] = useState<QueueItem[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const albumQueue = snapshot.album_queue ?? [];
  const pausedAlbum = snapshot.paused_album_track ?? null;
  const nowTrackId = snapshot.now_playing?.item.id ?? "";

  const loadHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const list = await remoteFetch<QueueItem[]>("/api/history");
      setHistoryItems(Array.isArray(list) ? list : []);
    } catch (e) {
      onToast("error", "拉取已唱历史失败", e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingHistory(false);
    }
  }, [remoteFetch, onToast]);

  useEffect(() => {
    if (section === "history") {
      void loadHistory();
    }
  }, [section, nowTrackId, loadHistory]);

  const handleToggleMode = async (id: string) => {
    setBusyId(id);
    try {
      await remoteFetch("/api/queue/toggle_mode", {
        method: "POST",
        body: JSON.stringify({ id }),
      });
    } catch (e) {
      void refreshSnapshot(true);
      onToast("error", "切换音视频模式失败", e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  };

  const handlePromoteQueue = async (id: string, title: string) => {
    try {
      navigator.vibrate?.(10);
    } catch {
      // ignore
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
    } catch (e) {
      void refreshSnapshot(true);
      onToast("error", "置顶失败", e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  };

  const handleReorder = async (from: number, to: number) => {
    if (busyId !== null) return;
    if (to < 0 || to >= snapshot.queue.length || from === to) return;
    const itemId = snapshot.queue[from]?.id;
    patchSnapshot((prev) => {
      if (from < 0 || to < 0 || from >= prev.queue.length || to >= prev.queue.length) return prev;
      const next = [...prev.queue];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return { ...prev, queue: next };
    });
    setBusyId(itemId ?? "reorder");
    try {
      await remoteFetch("/api/queue/reorder", {
        method: "POST",
        body: JSON.stringify({ from, to }),
      });
    } catch (e) {
      void refreshSnapshot(true);
      onToast("error", "调整顺序失败", e instanceof Error ? e.message : String(e));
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
    } catch (e) {
      void refreshSnapshot(true);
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
    } catch (e) {
      void refreshSnapshot(true);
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
    } catch (e) {
      void refreshSnapshot(true);
      onToast("error", "清空队列失败", e instanceof Error ? e.message : String(e));
    }
  };

  const handleClearAlbumQueue = async () => {
    setConfirmClearAlbum(false);
    patchSnapshot((prev) => ({ ...prev, album_queue: [], paused_album_track: null }));
    try {
      await remoteFetch("/api/album/clear", { method: "POST" });
      onToast("warning", "已清空背景专辑池");
    } catch (e) {
      void refreshSnapshot(true);
      onToast("error", "清空专辑池失败", e instanceof Error ? e.message : String(e));
    }
  };

  const handleBlacklistItem = async (item: QueueItem, kind: "title" | "user_uid") => {
    const value = kind === "user_uid" ? item.requester.uid : item.media.title;
    if (!value || value === "host" || value === "stage") {
      onToast("warning", "无法拉黑系统曲目/主播");
      setBlacklistTarget(null);
      return;
    }
    setBusyId(item.id);
    try {
      await remoteFetch("/api/blacklist/add", {
        method: "POST",
        body: JSON.stringify({
          kind,
          value,
          exact: kind === "user_uid",
          reason: "手机遥控台快捷拉黑",
        }),
      });
      await remoteFetch("/api/queue/remove", {
        method: "POST",
        body: JSON.stringify({ id: item.id }),
      });
      onToast(
        "warning",
        kind === "user_uid" ? "已拉黑点歌观众并移出队列" : "已拉黑曲目并移出队列",
        kind === "user_uid" ? item.requester.name : item.media.title,
      );
      setBlacklistTarget(null);
    } catch (e) {
      void refreshSnapshot(true);
      onToast("error", "拉黑失败", e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  };

  const handleRequeueHistory = async (item: QueueItem, playNow: boolean) => {
    setBusyId(`${item.id}:${playNow ? "now" : "q"}`);
    try {
      const mode =
        item.media.media_kind === "video" && snapshot.config.global_video_enabled
          ? "video_stage"
          : "audio_only";
      await remoteFetch("/api/queue/enqueue", {
        method: "POST",
        body: JSON.stringify({
          media: item.media,
          mode,
          play_now: playNow,
        }),
      });
      onToast("success", playNow ? "已再次插播" : "已重新加入待播队列", item.media.title);
    } catch (e) {
      onToast("error", "点歌失败", e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      {/* Sub-section bar */}
      <div className="grid grid-cols-3 gap-1 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] p-1">
        {(
          [
            { id: "queue", label: `待播 (${snapshot.queue.length})`, icon: <ListMusic className="h-3.5 w-3.5" /> },
            {
              id: "album",
              label: `专辑池 (${albumQueue.length + (pausedAlbum ? 1 : 0)})`,
              icon: <Disc className="h-3.5 w-3.5" />,
            },
            { id: "history", label: "已唱历史", icon: <History className="h-3.5 w-3.5" /> },
          ] as { id: QueueSection; label: string; icon: React.ReactNode }[]
        ).map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => {
              setSection(s.id);
              setBlacklistTarget(null);
            }}
            className={`flex items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] font-medium transition ${
              section === s.id
                ? "bg-[var(--canto-surface-2)] text-[var(--canto-ink-primary)] shadow-sm"
                : "text-[var(--canto-ink-muted)]"
            }`}
          >
            {s.icon}
            <span>{s.label}</span>
          </button>
        ))}
      </div>

      {/* Blacklist Confirmation Sheet portaled to document.body to escape `.canto-tab-enter-*` transform containing block */}
      {blacklistTarget &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            style={{ bottom: "calc(6.5rem + env(safe-area-inset-bottom, 0px))" }}
            className="fixed inset-x-3 z-[80] mx-auto max-w-xl rounded-2xl border border-rose-400/55 bg-[var(--canto-surface-1)]/96 p-3.5 text-[12px] shadow-2xl backdrop-blur-xl"
          >
            <p className="font-semibold text-rose-400">
              快捷屏蔽：「{blacklistTarget.media.title}」
            </p>
            <div className="mt-2.5 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busyId !== null}
                onClick={() => void handleBlacklistItem(blacklistTarget, "title")}
                className="min-h-[40px] rounded-xl bg-rose-500 px-3.5 py-1.5 text-[12px] font-semibold text-white active:scale-95 disabled:opacity-50"
              >
                拉黑该曲名
              </button>
              {blacklistTarget.requester.uid &&
                blacklistTarget.requester.uid !== "host" &&
                blacklistTarget.requester.uid !== "stage" && (
                  <button
                    type="button"
                    disabled={busyId !== null}
                    onClick={() => void handleBlacklistItem(blacklistTarget, "user_uid")}
                    className="min-h-[40px] rounded-xl border border-rose-400/50 bg-rose-500/20 px-3.5 py-1.5 text-[12px] font-semibold text-rose-100 active:scale-95 disabled:opacity-50"
                  >
                    拉黑观众 ({blacklistTarget.requester.name})
                  </button>
                )}
              <button
                type="button"
                disabled={busyId !== null}
                onClick={() => setBlacklistTarget(null)}
                className="min-h-[40px] rounded-xl border border-[var(--canto-hairline)] px-3.5 py-1.5 text-[12px] text-[var(--canto-ink-secondary)]"
              >
                取消
              </button>
            </div>
          </div>,
          document.body,
        )}

      {/* 1. Pending Queue */}
      {section === "queue" && (
        <div className="flex flex-col gap-2">
          {snapshot.queue.length > 0 && (
            <div className="flex items-center justify-between px-1">
              <span className="text-[11px] text-[var(--canto-ink-muted)]">
                共 {snapshot.queue.length} 首待播 · 右滑置顶 / 左滑拉黑移除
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
                  清空
                </button>
              )}
            </div>
          )}

          {snapshot.queue.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--canto-hairline)] bg-[var(--canto-surface-1)]/60 py-12 text-center">
              <ListMusic className="mb-2 h-7 w-7 text-[var(--canto-ink-muted)]" />
              <p className="text-[13px] font-medium text-[var(--canto-ink-secondary)]">待播队列为空</p>
              <p className="mt-1 text-[11px] text-[var(--canto-ink-muted)]">
                可切到「02 点播」搜歌插播，或静候直播间弹幕点播
              </p>
            </div>
          ) : (
            snapshot.queue.map((item, idx) => {
              const pBadge = providerBadge(item.media.meta.provider);
              const prio = getPriorityBadge(item.priority, item.sc_price_cny, item.requester);
              const cover = resolveRemoteCoverUrl(item.media.cover.url, 200);
              const canVideo =
                item.media.media_kind === "video" ||
                item.media.meta.provider === "bilibili-video";

              const leftActions: SwipeAction[] = [
                ...(canVideo
                  ? [
                      {
                        id: "mode",
                        label: item.playback_mode === "video_stage" ? "切纯音" : "切视频",
                        icon:
                          item.playback_mode === "video_stage" ? (
                            <Volume2 className="h-4 w-4" />
                          ) : (
                            <Film className="h-4 w-4" />
                          ),
                        tone: "sky" as const,
                        onClick: () => void handleToggleMode(item.id),
                      },
                    ]
                  : []),
                {
                  id: "ban",
                  label: "拉黑",
                  icon: <Ban className="h-4 w-4" />,
                  tone: "default",
                  onClick: () => setBlacklistTarget(item),
                },
                {
                  id: "remove",
                  label: "移除",
                  icon: <Trash2 className="h-4 w-4" />,
                  tone: "danger",
                  onClick: () => void handleRemoveQueue(item.id, item.media.title),
                },
              ];

              return (
                <SwipeableTrackRow
                  key={item.id}
                  ecoMode={ecoMode}
                  disabled={busyId !== null}
                  rightAction={
                    idx > 0
                      ? {
                          label: "置顶",
                          icon: <ArrowUpToLine className="h-4 w-4" />,
                          onTrigger: () => void handlePromoteQueue(item.id, item.media.title),
                        }
                      : {
                          label: "立即播",
                          icon: <Play className="h-4 w-4 fill-current" />,
                          onTrigger: () => void handlePlayQueueItem(item.id, item.media.title),
                        }
                  }
                  leftActions={leftActions}
                >
                  <div className="flex items-center gap-2.5 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)]/92 p-2.5 backdrop-blur-md">
                    <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-xl bg-[var(--canto-surface-2)]">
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
                        <div className="flex h-full w-full items-center justify-center text-[11px] font-semibold text-[var(--canto-ink-muted)]">
                          #{idx + 1}
                        </div>
                      )}
                      <span className="canto-mono absolute left-1 top-1 rounded bg-black/75 px-1 text-[9px] text-white">
                        {idx + 1}
                      </span>
                    </div>

                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-semibold text-[var(--canto-ink-primary)]">
                        {item.media.title}
                      </p>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[10.5px] text-[var(--canto-ink-muted)]">
                        <span className="max-w-[100px] truncate">{item.media.artist}</span>
                        <span className={`rounded border px-1 py-0 text-[9px] ${pBadge.color}`}>
                          {pBadge.label}
                        </span>
                        {prio && (
                          <span className={`rounded border px-1 py-0 text-[9px] ${prio.className}`}>
                            {prio.shortLabel}
                          </span>
                        )}
                        {canVideo && (
                          <span
                            className={`rounded border px-1 py-0 text-[9px] ${
                              item.playback_mode === "video_stage"
                                ? "border-sky-400/45 bg-sky-500/15 text-sky-300"
                                : "border-[var(--canto-hairline)] text-[var(--canto-ink-muted)]"
                            }`}
                          >
                            {item.playback_mode === "video_stage" ? "影" : "音"}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 truncate text-[10px] text-[var(--canto-ink-muted)]">
                        点歌：{item.requester.name || "主播"}
                        {item.media.duration_secs ? ` · ${formatTime(item.media.duration_secs)}` : ""}
                      </p>
                    </div>

                    {/* Streamlined 1-Tap Quick Controls (swipe left/right for full power actions) */}
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busyId !== null}
                        onClick={() => void handlePlayQueueItem(item.id, item.media.title)}
                        aria-label="立即播放"
                        title="立即播放"
                        className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--canto-accent)]/18 text-[var(--canto-accent)] transition active:scale-90 disabled:opacity-50"
                      >
                        <Play className="h-3.5 w-3.5 fill-current" />
                      </button>
                      {idx > 0 && (
                        <button
                          type="button"
                          disabled={busyId !== null}
                          onClick={() => void handlePromoteQueue(item.id, item.media.title)}
                          aria-label="置顶"
                          title="置顶"
                          className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] text-[var(--canto-ink-primary)] transition active:scale-90 disabled:opacity-50"
                        >
                          <ArrowUpToLine className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {idx > 0 && (
                        <button
                          type="button"
                          disabled={busyId !== null}
                          onClick={() => void handleReorder(idx, idx - 1)}
                          aria-label="上移一位"
                          className="flex h-9 w-8 items-center justify-center rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] text-[var(--canto-ink-secondary)] transition active:scale-90 disabled:opacity-50"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {idx < snapshot.queue.length - 1 && (
                        <button
                          type="button"
                          disabled={busyId !== null}
                          onClick={() => void handleReorder(idx, idx + 1)}
                          aria-label="下移一位"
                          className="flex h-9 w-8 items-center justify-center rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] text-[var(--canto-ink-secondary)] transition active:scale-90 disabled:opacity-50"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </SwipeableTrackRow>
              );
            })
          )}
        </div>
      )}

      {/* 2. Background Album Pool */}
      {section === "album" && (
        <div className="flex flex-col gap-2">
          {(pausedAlbum || albumQueue.length > 0) && (
            <div className="flex items-center justify-between px-1">
              <span className="text-[11px] text-[var(--canto-ink-muted)]">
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
                <span className="font-semibold">已暂存断点 · 单曲播完恢复</span>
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
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--canto-hairline)] bg-[var(--canto-surface-1)]/60 py-12 text-center">
              <Disc className="mb-2 h-7 w-7 text-[var(--canto-ink-muted)]" />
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

      {/* 3. Played History (On-demand GET /api/history) */}
      {section === "history" && (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between px-1">
            <span className="text-[11px] text-[var(--canto-ink-muted)]">
              最近已唱留声档案（{historyItems.length} 首）
            </span>
            <button
              type="button"
              onClick={() => void loadHistory()}
              disabled={loadingHistory}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] px-2.5 py-1 text-[11px] text-[var(--canto-ink-secondary)]"
            >
              <RefreshCw className={`h-3 w-3 ${loadingHistory ? "animate-spin" : ""}`} />
              刷新
            </button>
          </div>

          {loadingHistory && historyItems.length === 0 ? (
            <div className="flex items-center justify-center py-12 text-[var(--canto-ink-muted)]">
              <Loader2 className="h-5 w-5 animate-spin text-[var(--canto-accent)]" />
            </div>
          ) : historyItems.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--canto-hairline)] bg-[var(--canto-surface-1)]/60 py-12 text-center">
              <History className="mb-2 h-7 w-7 text-[var(--canto-ink-muted)]" />
              <p className="text-[13px] font-medium text-[var(--canto-ink-secondary)]">暂无已唱记录</p>
            </div>
          ) : (
            historyItems.map((item, idx) => {
              const pBadge = providerBadge(item.media.meta.provider);
              return (
                <SwipeableTrackRow
                  key={`${item.id}-${idx}`}
                  ecoMode={ecoMode}
                  rightAction={{
                    label: "再唱",
                    icon: <Zap className="h-4 w-4 fill-current" />,
                    onTrigger: () => void handleRequeueHistory(item, true),
                  }}
                >
                  <div
                    className={`flex items-center gap-2.5 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)]/92 px-3 py-2.5 backdrop-blur-md ${
                      !ecoMode && idx < 10 ? "canto-stagger-row" : ""
                    }`}
                    style={!ecoMode && idx < 10 ? ({ "--canto-delay": `${idx * 24}ms` } as React.CSSProperties) : undefined}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-semibold text-[var(--canto-ink-primary)]">
                        {item.media.title}
                      </p>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[var(--canto-ink-muted)]">
                        <span className="truncate">{item.media.artist}</span>
                        <span className={`shrink-0 rounded border px-1 py-0 text-[9px] ${pBadge.color}`}>
                          {pBadge.label}
                        </span>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        disabled={busyId !== null}
                        onClick={() => void handleRequeueHistory(item, false)}
                        className="inline-flex h-8 items-center gap-1 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] px-2 text-[11px] text-[var(--canto-ink-primary)] transition active:scale-95 disabled:opacity-50"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>队列</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyId !== null}
                        onClick={() => void handleRequeueHistory(item, true)}
                        className="inline-flex h-8 items-center gap-1 rounded-xl bg-[var(--canto-accent)] px-2 text-[11px] font-semibold text-[var(--canto-text-on-accent)] transition active:scale-95 disabled:opacity-50"
                      >
                        <Zap className="h-3.5 w-3.5 fill-current" />
                        <span>再唱</span>
                      </button>
                    </div>
                  </div>
                </SwipeableTrackRow>
              );
            })
          )}
        </div>
      )}
    </div>
  );
});
RemoteStageQueueSubView.displayName = "RemoteStageQueueSubView";
