import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CalendarSync, Disc3, GripVertical, Plus, Radio, RefreshCw } from "lucide-react";
import { derivePosterGradient, deriveSpineAccentColor } from "../../theme/stageTheme";
import type { SavedPlaylist } from "../../types";
import { CoverImage } from "../CoverImage";

interface VinylBoxShelfProps {
  playlists: SavedPlaylist[];
  selectedId: string;
  activePlaylistId: string;
  serverPort: number;
  refreshingId: string | null;
  neteaseLoggedIn: boolean;
  neteaseNickname?: string | null;
  syncingDaily: boolean;
  isDraggingTrack: boolean;
  draggingFromPlaylistId: string | null;
  hoverDropId: string | null;
  onSelect: (id: string) => void;
  onReorderPlaylists: (orderedIds: string[]) => void;
  onRefreshPlaylist: (pl: SavedPlaylist) => void;
  onSyncDaily: () => void;
  onOpenRoomAuth?: () => void;
  onOpenIntake: () => void;
}

interface ActiveBoxDrag {
  playlist: SavedPlaylist;
  fromIndex: number;
  insertIndex: number;
  x: number;
  y: number;
  coverUrl?: string;
}

/**
 * Top Horizontal『实体黑胶盒匣陈列架 · 3D Vinyl Box-Set Shelf』
 * - Each saved playlist stands as a physical collector's box-set with 3 peeking album sleeves
 * - Supports 120fps WebView2-safe Pointer Drag-to-Reorder (persisted to SQLite `saved_playlists.pos`)
 * - Supports direct pointer-based drag-and-drop re-filing of tracks from the lower Gatefold Folio
 */
export const VinylBoxShelf: React.FC<VinylBoxShelfProps> = React.memo(
  ({
    playlists,
    selectedId,
    activePlaylistId,
    serverPort,
    refreshingId,
    neteaseLoggedIn,
    neteaseNickname,
    syncingDaily,
    isDraggingTrack,
    draggingFromPlaylistId,
    hoverDropId,
    onSelect,
    onReorderPlaylists,
    onRefreshPlaylist,
    onSyncDaily,
    onOpenRoomAuth,
    onOpenIntake,
  }) => {
    const railRef = useRef<HTMLDivElement | null>(null);
    const ghostElRef = useRef<HTMLDivElement | null>(null);
    const cleanupDragRef = useRef<(() => void) | null>(null);
    const onReorderRef = useRef(onReorderPlaylists);
    onReorderRef.current = onReorderPlaylists;

    const [activeBoxDrag, setActiveBoxDrag] = useState<ActiveBoxDrag | null>(null);
    const [optimisticOrder, setOptimisticOrder] = useState<string[] | null>(null);
    const optimisticTimerRef = useRef<number | null>(null);

    // Clear optimistic order once authoritative backend snapshot reflects the same order (or changes box set)
    const playlistIdsSig = playlists.map((p) => p.id).join("|");
    useEffect(() => {
      if (!optimisticOrder) return;
      if (optimisticOrder.join("|") === playlistIdsSig || optimisticOrder.length !== playlists.length) {
        setOptimisticOrder(null);
      }
    }, [playlistIdsSig, playlists.length, optimisticOrder]);

    useEffect(() => {
      return () => {
        cleanupDragRef.current?.();
        cleanupDragRef.current = null;
        if (optimisticTimerRef.current !== null) {
          window.clearTimeout(optimisticTimerRef.current);
        }
      };
    }, []);

    const displayPlaylists = useMemo(() => {
      if (!optimisticOrder || optimisticOrder.length !== playlists.length) {
        return playlists;
      }
      const byId = new Map(playlists.map((p) => [p.id, p]));
      const ordered: SavedPlaylist[] = [];
      for (const id of optimisticOrder) {
        const hit = byId.get(id);
        if (hit) {
          ordered.push(hit);
          byId.delete(id);
        }
      }
      for (const rem of byId.values()) ordered.push(rem);
      return ordered;
    }, [playlists, optimisticOrder]);

    const displayPlaylistsRef = useRef(displayPlaylists);
    displayPlaylistsRef.current = displayPlaylists;

    const hasDailyBox = displayPlaylists.some(
      (p) => p.auto_daily_sync || p.id === "netease_daily_recommend",
    );

    const handleBoxPointerDown = (
      e: React.PointerEvent<HTMLDivElement>,
      pl: SavedPlaylist,
      fromIndex: number,
      heroCoverUrl?: string,
    ) => {
      if (isDraggingTrack || displayPlaylistsRef.current.length <= 1 || e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("button, a, input, select, textarea, [data-no-box-drag]")) {
        return;
      }

      cleanupDragRef.current?.();

      const startX = e.clientX;
      const startY = e.clientY;
      let curX = startX;
      let curY = startY;
      let lastX = startX;
      let targetTilt = 0;
      let displayTilt = 0;
      let activated = false;
      let rafId = 0;
      let currentInsertIndex = fromIndex;
      let prevUserSelect = "";
      let prevCursor = "";

      const computeInsertIndex = (clientX: number): number => {
        const rail = railRef.current;
        if (!rail) return fromIndex;
        const nodes = rail.querySelectorAll<HTMLElement>("[data-box-drop-id]");
        let idx = nodes.length;
        for (let i = 0; i < nodes.length; i++) {
          const rect = nodes[i].getBoundingClientRect();
          const midX = rect.left + rect.width * 0.5;
          if (clientX < midX) {
            idx = i;
            break;
          }
        }
        return idx;
      };

      const paintFrame = () => {
        if (!activated) {
          rafId = 0;
          return;
        }
        displayTilt += (targetTilt - displayTilt) * 0.28;
        targetTilt *= 0.78;
        if (Math.abs(targetTilt) < 0.05) targetTilt = 0;

        const ghost = ghostElRef.current;
        if (ghost) {
          ghost.style.transform = `translate3d(${(curX - 114).toFixed(1)}px, ${(curY - 44).toFixed(1)}px, 0) rotate(${displayTilt.toFixed(1)}deg)`;
        }

        // Auto-scroll horizontal shelf when dragging near left/right edge
        const rail = railRef.current;
        if (rail && rail.scrollWidth > rail.clientWidth + 4) {
          const rr = rail.getBoundingClientRect();
          const edge = 64;
          if (curX < rr.left + edge) {
            const ratio = Math.max(0, Math.min(1, (rr.left + edge - curX) / edge));
            rail.scrollLeft -= Math.ceil(4 + ratio * 14);
            const nextIdx = computeInsertIndex(curX);
            if (nextIdx !== currentInsertIndex) {
              currentInsertIndex = nextIdx;
              setActiveBoxDrag((prev) => (prev ? { ...prev, insertIndex: nextIdx } : null));
            }
          } else if (curX > rr.right - edge) {
            const ratio = Math.max(0, Math.min(1, (curX - (rr.right - edge)) / edge));
            rail.scrollLeft += Math.ceil(4 + ratio * 14);
            const nextIdx = computeInsertIndex(curX);
            if (nextIdx !== currentInsertIndex) {
              currentInsertIndex = nextIdx;
              setActiveBoxDrag((prev) => (prev ? { ...prev, insertIndex: nextIdx } : null));
            }
          }
        }

        rafId = window.requestAnimationFrame(paintFrame);
      };

      const finish = () => {
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
        window.removeEventListener("pointermove", onMove, true);
        window.removeEventListener("pointerup", onUp, true);
        window.removeEventListener("pointercancel", onCancel, true);
        window.removeEventListener("keydown", onKeyDown, true);
        if (activated) {
          document.body.style.userSelect = prevUserSelect;
          document.body.style.cursor = prevCursor;
        }
        cleanupDragRef.current = null;
      };

      const suppressNextClick = () => {
        const blocker = (clickEv: MouseEvent) => {
          clickEv.preventDefault();
          clickEv.stopPropagation();
        };
        window.addEventListener("click", blocker, true);
        window.setTimeout(() => window.removeEventListener("click", blocker, true), 140);
      };

      const onMove = (ev: PointerEvent) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (!activated) {
          if (Math.hypot(dx, dy) < 8) return;
          activated = true;
          curX = ev.clientX;
          curY = ev.clientY;
          lastX = curX;
          prevUserSelect = document.body.style.userSelect;
          prevCursor = document.body.style.cursor;
          document.body.style.userSelect = "none";
          document.body.style.cursor = "grabbing";
          window.getSelection()?.removeAllRanges();
          currentInsertIndex = computeInsertIndex(curX);
          setActiveBoxDrag({
            playlist: pl,
            fromIndex,
            insertIndex: currentInsertIndex,
            x: curX,
            y: curY,
            coverUrl: heroCoverUrl,
          });
          rafId = window.requestAnimationFrame(paintFrame);
          return;
        }

        ev.preventDefault();
        curX = ev.clientX;
        curY = ev.clientY;
        const vx = curX - lastX;
        lastX = curX;
        targetTilt = Math.max(-7, Math.min(7, vx * 0.45));

        const nextIdx = computeInsertIndex(curX);
        if (nextIdx !== currentInsertIndex) {
          currentInsertIndex = nextIdx;
          setActiveBoxDrag((prev) => (prev ? { ...prev, insertIndex: nextIdx } : null));
        }
      };

      const onUp = (ev: PointerEvent) => {
        const wasActivated = activated;
        const finalInsert = wasActivated ? computeInsertIndex(ev.clientX) : fromIndex;
        finish();
        setActiveBoxDrag(null);
        if (!wasActivated) return;

        suppressNextClick();
        const list = displayPlaylistsRef.current;
        const targetIdx = finalInsert > fromIndex ? finalInsert - 1 : finalInsert;
        if (targetIdx === fromIndex || targetIdx < 0 || targetIdx >= list.length) {
          return;
        }
        const nextIds = list.map((p) => p.id);
        const [moved] = nextIds.splice(fromIndex, 1);
        nextIds.splice(targetIdx, 0, moved);

        setOptimisticOrder(nextIds);
        if (optimisticTimerRef.current !== null) {
          window.clearTimeout(optimisticTimerRef.current);
        }
        optimisticTimerRef.current = window.setTimeout(() => {
          optimisticTimerRef.current = null;
          setOptimisticOrder(null);
        }, 1800);
        onReorderRef.current(nextIds);
      };

      const onCancel = () => {
        finish();
        setActiveBoxDrag(null);
      };

      const onKeyDown = (ev: KeyboardEvent) => {
        if (ev.key === "Escape") {
          finish();
          setActiveBoxDrag(null);
        }
      };

      window.addEventListener("pointermove", onMove, true);
      window.addEventListener("pointerup", onUp, true);
      window.addEventListener("pointercancel", onCancel, true);
      window.addEventListener("keydown", onKeyDown, true);
      cleanupDragRef.current = finish;
    };

    const isBoxReordering = Boolean(activeBoxDrag);
    const activeInsertIdx =
      activeBoxDrag &&
      activeBoxDrag.insertIndex !== activeBoxDrag.fromIndex &&
      activeBoxDrag.insertIndex !== activeBoxDrag.fromIndex + 1
        ? activeBoxDrag.insertIndex
        : null;

    return (
      <section className="relative shrink-0 select-none">
        {/* Shelf Rail Header */}
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1">
          <div className="canto-mono flex items-center gap-2 text-[10px] tracking-[0.22em] text-[var(--canto-ink-muted)]">
            <span className="canto-led-active h-1.5 w-1.5 rounded-full" />
            <span>03 // VINYL BOX-SET CABINET</span>
            <span className="opacity-35">·</span>
            <span className="text-[var(--canto-ink-secondary)]">
              {String(displayPlaylists.length).padStart(2, "0")} 册典藏盒匣
            </span>
          </div>

          <div className="flex items-center gap-2">
            {isDraggingTrack ? (
              <span className="canto-mono animate-pulse rounded-full bg-[var(--canto-cta-bg)] px-3 py-0.5 text-[10px] font-semibold text-[var(--canto-cta-ink)] shadow">
                拖放至上方任意盒匣即可跨歌单装匣归档
              </span>
            ) : isBoxReordering ? (
              <span className="canto-mono animate-pulse rounded-full bg-[var(--canto-cta-bg)] px-3 py-0.5 text-[10px] font-semibold text-[var(--canto-cta-ink)] shadow">
                左右拖动调整盒匣顺序 · 松手即持久保存（Esc 取消）
              </span>
            ) : (
              <span className="hidden text-[11px] text-[var(--canto-ink-muted)] sm:inline">
                {displayPlaylists.length > 1
                  ? "按住拖拽盒匣可自由排序 · 点选展开下方活页册 · 也可将单曲拖入任意盒匣"
                  : "点选盒匣展开下方对开活页册 · 可将单曲直接拖入任意盒匣"}
              </span>
            )}
          </div>
        </div>

        {/* Horizontal Collector's Shelf Rail */}
        <div
          ref={railRef}
          className="relative flex items-end gap-3.5 overflow-x-auto pb-2.5 pt-5 [scrollbar-width:thin]"
        >
          {/* Architectural Shelf Floor Hairline */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-1 h-[1px] bg-gradient-to-r from-[var(--canto-hairline-strong)] via-[var(--canto-hairline)] to-transparent"
          />

          {displayPlaylists.map((pl, idx) => {
            const isSelected = pl.id === selectedId;
            const isActive = pl.id === activePlaylistId;
            const isDaily = Boolean(pl.auto_daily_sync || pl.id === "netease_daily_recommend");
            const isRefreshing = refreshingId === pl.id;
            const isDropTarget = hoverDropId === pl.id && isDraggingTrack;
            const canAcceptDrop = isDraggingTrack && draggingFromPlaylistId !== pl.id;
            const isBeingDragged = activeBoxDrag?.playlist.id === pl.id;
            const showLeftBar = activeInsertIdx === idx;
            const showRightBar =
              idx === displayPlaylists.length - 1 && activeInsertIdx === displayPlaylists.length;
            const spineColor = deriveSpineAccentColor(`${pl.id}-${pl.name}-${idx}`);

            // Extract up to 3 distinct cover thumbnails for the peeking vinyl fan
            const covers: string[] = [];
            for (const item of pl.items) {
              const url = item.media.cover.url?.trim();
              if (url && !covers.includes(url)) {
                covers.push(url);
                if (covers.length >= 3) break;
              }
            }

            return (
              <div
                key={pl.id}
                data-box-drop-id={pl.id}
                data-box-index={idx}
                onPointerDown={(e) => handleBoxPointerDown(e, pl, idx, covers[0])}
                onClick={() => onSelect(pl.id)}
                className={`group relative flex w-[228px] shrink-0 flex-col transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  displayPlaylists.length > 1 && !isDraggingTrack
                    ? "cursor-grab active:cursor-grabbing"
                    : "cursor-pointer"
                } ${
                  isBeingDragged
                    ? "opacity-30 scale-[0.97]"
                    : isDropTarget
                    ? "-translate-y-3 scale-[1.04]"
                    : isSelected
                    ? "-translate-y-1.5"
                    : "hover:-translate-y-1"
                }`}
              >
                {/* Luminous Insertion Indicator Bars during Box Drag-Reorder */}
                {showLeftBar && (
                  <span
                    aria-hidden="true"
                    data-box-insert-bar="left"
                    className="pointer-events-none absolute -left-[9px] bottom-0 top-6 z-40 w-[3.5px] rounded-full bg-[var(--canto-accent)] shadow-[0_0_14px_var(--canto-accent)]"
                  />
                )}
                {showRightBar && (
                  <span
                    aria-hidden="true"
                    data-box-insert-bar="right"
                    className="pointer-events-none absolute -right-[9px] bottom-0 top-6 z-40 w-[3.5px] rounded-full bg-[var(--canto-accent)] shadow-[0_0_14px_var(--canto-accent)]"
                  />
                )}

                {/* UPPER PEEKING 3-SLEEVE RECORD FAN */}
                <div className="pointer-events-none relative mx-auto -mb-3 flex h-[48px] w-[166px] items-end justify-center">
                  {covers.length > 0 ? (
                    <>
                      {covers[1] && (
                        <div
                          style={{ transform: "translate3d(-34px, 6px, 0) rotate(-10deg)" }}
                          className="absolute bottom-0 h-[52px] w-[52px] overflow-hidden rounded-md border border-white/20 shadow-md transition-transform duration-300 group-hover:translate-y-[-3px]"
                        >
                          <CoverImage
                            src={covers[1]}
                            alt=""
                            serverPort={serverPort}
                            className="h-full w-full object-cover opacity-85"
                            fallback={null}
                          />
                        </div>
                      )}
                      {covers[2] && (
                        <div
                          style={{ transform: "translate3d(34px, 6px, 0) rotate(10deg)" }}
                          className="absolute bottom-0 h-[52px] w-[52px] overflow-hidden rounded-md border border-white/20 shadow-md transition-transform duration-300 group-hover:translate-y-[-3px]"
                        >
                          <CoverImage
                            src={covers[2]}
                            alt=""
                            serverPort={serverPort}
                            className="h-full w-full object-cover opacity-85"
                            fallback={null}
                          />
                        </div>
                      )}
                      {(isSelected || isActive) && (
                        <div
                          className="absolute bottom-2 h-[54px] w-[54px] rounded-full border border-white/15 bg-[#101216] transition-transform duration-300 group-hover:-translate-y-1.5"
                          style={{
                            transform: "translate3d(18px, -4px, 0)",
                            backgroundImage:
                              "repeating-radial-gradient(circle at center, rgba(255,255,255,0.09) 0px, rgba(255,255,255,0.09) 1px, transparent 1.5px, transparent 4px)",
                          }}
                        />
                      )}
                      <div
                        className="relative z-10 h-[58px] w-[58px] overflow-hidden rounded-lg border border-white/25 shadow-[0_10px_24px_rgba(0,0,0,0.42)] transition-transform duration-300 group-hover:-translate-y-1"
                        style={{ background: derivePosterGradient(pl.name + idx) }}
                      >
                        <CoverImage
                          src={covers[0]}
                          alt={pl.name}
                          serverPort={serverPort}
                          className="h-full w-full object-cover"
                          fallback={null}
                        />
                      </div>
                    </>
                  ) : (
                    <div className="flex h-[46px] w-[46px] items-center justify-center rounded-full border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-muted)] shadow">
                      <Disc3 className="h-5 w-5 opacity-55" />
                    </div>
                  )}
                </div>

                {/* LOWER SCULPTED BOX-SET SLIPCASE POCKET */}
                <div
                  className={`relative z-20 overflow-hidden rounded-2xl border p-3 pl-4 backdrop-blur-md transition-all duration-200 ${
                    isBeingDragged
                      ? "border-dashed border-[var(--canto-accent)]/70 bg-[var(--canto-surface)]"
                      : isDropTarget
                      ? "canto-drop-zone-active border-dashed"
                      : isSelected
                      ? "border-[var(--canto-accent)] bg-[var(--canto-glass-strong)] shadow-[0_16px_38px_rgba(0,0,0,0.34)]"
                      : canAcceptDrop
                      ? "border-dashed border-[var(--canto-hairline-strong)] bg-[var(--canto-glass)]"
                      : "border-[var(--canto-hairline)] bg-[var(--canto-glass)] hover:border-[var(--canto-hairline-strong)]"
                  }`}
                >
                  {/* Left Archival Spine Color Bar */}
                  <span
                    aria-hidden="true"
                    style={{ backgroundColor: isActive ? "#34d399" : spineColor }}
                    className="absolute bottom-2.5 left-1.5 top-2.5 w-[3px] rounded-full"
                  />

                  {/* Drop Overlay Badge (when dragging a track into this box) */}
                  {isDropTarget && (
                    <div className="canto-mono absolute inset-0 z-30 flex items-center justify-center bg-[var(--canto-glass-strong)]/90 px-3 text-center text-[11px] font-semibold text-[var(--canto-accent)] backdrop-blur-sm">
                      + 松手装入「{pl.name}」
                    </div>
                  )}

                  <div className="flex items-start justify-between gap-1.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        {isActive && (
                          <span
                            title="当前空闲轮播中"
                            className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]"
                          />
                        )}
                        <h3 className="truncate text-[13px] font-semibold text-[var(--canto-ink)]">
                          {pl.name}
                        </h3>
                      </div>

                      <div className="mt-1 flex items-center gap-1.5 text-[10px] text-[var(--canto-ink-muted)]">
                        <span className="canto-mono font-semibold text-[var(--canto-ink-secondary)]">
                          {String(pl.items.length).padStart(2, "0")} TRK
                        </span>
                        {isActive && (
                          <span className="rounded-full bg-emerald-500/15 px-1.5 py-0 text-[9px] font-medium text-emerald-400">
                            ON AIR
                          </span>
                        )}
                        {isDaily && (
                          <span className="canto-mono rounded-full bg-[var(--canto-accent-soft)] px-1.5 py-0 text-[9px] font-semibold text-[var(--canto-accent)]">
                            DAILY
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-0.5">
                      {(pl.source_uri || isDaily) && (
                        <button
                          type="button"
                          disabled={isRefreshing}
                          onClick={(e) => {
                            e.stopPropagation();
                            onRefreshPlaylist(pl);
                          }}
                          title="增量刷新同步最新曲目（自动保留你手动加入的歌）"
                          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--canto-ink-muted)] transition-colors hover:bg-[var(--canto-surface-hover)] hover:text-[var(--canto-ink)] disabled:opacity-45"
                        >
                          <RefreshCw className={`h-3 w-3 ${isRefreshing ? "animate-spin" : ""}`} />
                        </button>
                      )}
                      {displayPlaylists.length > 1 && (
                        <span
                          aria-hidden="true"
                          title="按住拖动排序"
                          className="flex h-6 w-4 items-center justify-center text-[var(--canto-ink-muted)] opacity-35 transition-opacity group-hover:opacity-85"
                        >
                          <GripVertical className="h-3.5 w-3.5" />
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Selected Bottom Luminous Rail */}
                  {isSelected && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-4 bottom-0 h-[2px] rounded-full bg-[var(--canto-accent)] shadow-[0_0_10px_var(--canto-accent)]"
                    />
                  )}
                </div>
              </div>
            );
          })}

          {/* NetEase Daily Recommend Onboarding / Quick-Sync Slipcase */}
          {!hasDailyBox && (
            <button
              type="button"
              onClick={neteaseLoggedIn ? onSyncDaily : onOpenRoomAuth}
              disabled={syncingDaily}
              className="group relative flex h-[82px] w-[204px] shrink-0 flex-col justify-between overflow-hidden rounded-2xl border border-dashed border-[var(--canto-accent)]/50 bg-[var(--canto-accent-soft)] p-3 text-left transition-all hover:-translate-y-1 hover:border-[var(--canto-accent)]"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--canto-ink)]">
                  <CalendarSync
                    className={`h-3.5 w-3.5 text-[var(--canto-accent)] ${
                      syncingDaily ? "animate-spin" : ""
                    }`}
                  />
                  网易云每日推荐
                </span>
                <span className="canto-mono text-[9px] text-[var(--canto-accent)]">AUTO</span>
              </div>
              <div className="flex items-center gap-1 text-[10px] text-[var(--canto-ink-secondary)]">
                {neteaseLoggedIn ? (
                  <span>
                    {neteaseNickname ? `${neteaseNickname} · ` : ""}点击立建今日日推盒匣
                  </span>
                ) : (
                  <>
                    <Radio className="h-3 w-3 text-[var(--canto-accent)]" />
                    <span>前往 05 连接登录解锁</span>
                  </>
                )}
              </div>
            </button>
          )}

          {/* Rightmost Slot: Architectural "+ 装入新盒匣" Slipcase Trigger */}
          <button
            type="button"
            onClick={onOpenIntake}
            className="group flex h-[82px] w-[166px] shrink-0 flex-col items-center justify-center gap-1.5 rounded-2xl border border-dashed border-[var(--canto-hairline-strong)] bg-[var(--canto-surface)] px-3 text-center transition-all hover:-translate-y-1 hover:border-[var(--canto-accent)] hover:bg-[var(--canto-surface-hover)]"
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-full border border-[var(--canto-hairline-strong)] bg-[var(--canto-glass)] text-[var(--canto-accent)] transition-transform group-hover:scale-110">
              <Plus className="h-4 w-4" />
            </span>
            <span className="text-[11px] font-medium text-[var(--canto-ink)]">新建 / 灌录盒匣</span>
          </button>
        </div>

        {/* 120fps Floating Box-Set Ghost Portal during Drag-Reorder */}
        {activeBoxDrag &&
          typeof document !== "undefined" &&
          createPortal(
            <div
              ref={ghostElRef}
              aria-hidden="true"
              style={{
                transform: `translate3d(${activeBoxDrag.x - 114}px, ${activeBoxDrag.y - 44}px, 0)`,
              }}
              className="pointer-events-none fixed left-0 top-0 z-[9995] w-[228px] will-change-transform"
            >
              <div className="flex items-center gap-2.5 rounded-2xl border border-[var(--canto-accent)] bg-[var(--canto-bg-elevated)]/95 p-3 shadow-[0_24px_54px_rgba(0,0,0,0.52)] ring-2 ring-[var(--canto-accent)]/35 backdrop-blur-md">
                <div
                  className="h-11 w-11 shrink-0 overflow-hidden rounded-lg border border-white/25 shadow"
                  style={{ background: derivePosterGradient(activeBoxDrag.playlist.name) }}
                >
                  <CoverImage
                    src={activeBoxDrag.coverUrl}
                    alt=""
                    eager={true}
                    serverPort={serverPort}
                    className="h-full w-full object-cover"
                    fallback={
                      <div className="flex h-full w-full items-center justify-center text-white/75">
                        <Disc3 className="h-5 w-5" />
                      </div>
                    }
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-semibold text-[var(--canto-ink)]">
                    {activeBoxDrag.playlist.name}
                  </div>
                  <div className="canto-mono mt-0.5 text-[10px] text-[var(--canto-accent)]">
                    {String(activeBoxDrag.playlist.items.length).padStart(2, "0")} TRK · 拖动排序中
                  </div>
                </div>
              </div>
            </div>,
            document.body,
          )}
      </section>
    );
  },
);

VinylBoxShelf.displayName = "VinylBoxShelf";
