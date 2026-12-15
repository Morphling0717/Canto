import React from "react";
import { CalendarSync, Disc3, Plus, Radio, RefreshCw } from "lucide-react";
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
  onRefreshPlaylist: (pl: SavedPlaylist) => void;
  onSyncDaily: () => void;
  onOpenRoomAuth?: () => void;
  onOpenIntake: () => void;
}

/**
 * Top Horizontal『实体黑胶盒匣陈列架 · 3D Vinyl Box-Set Shelf』
 * - Replaces legacy left admin sidebar + chunky top import forms
 * - Each saved playlist stands as a physical collector's box-set with 3 peeking album sleeves
 * - Supports direct pointer-based drag-and-drop re-filing of tracks from the lower Gatefold Folio
 */
export const VinylBoxShelf: React.FC<VinylBoxShelfProps> = React.memo(({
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
  onRefreshPlaylist,
  onSyncDaily,
  onOpenRoomAuth,
  onOpenIntake,
}) => {
  const hasDailyBox = playlists.some(
    (p) => p.auto_daily_sync || p.id === "netease_daily_recommend",
  );

  return (
    <section className="relative shrink-0 select-none">
      {/* Shelf Rail Header */}
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="canto-mono flex items-center gap-2 text-[10px] tracking-[0.22em] text-[var(--canto-ink-muted)]">
          <span className="canto-led-active h-1.5 w-1.5 rounded-full" />
          <span>03 // VINYL BOX-SET CABINET</span>
          <span className="opacity-35">·</span>
          <span className="text-[var(--canto-ink-secondary)]">
            {String(playlists.length).padStart(2, "0")} 册典藏盒匣
          </span>
        </div>

        <div className="flex items-center gap-2">
          {isDraggingTrack ? (
            <span className="canto-mono animate-pulse rounded-full bg-[var(--canto-cta-bg)] px-3 py-0.5 text-[10px] font-semibold text-[var(--canto-cta-ink)] shadow">
              拖放至上方任意盒匣即可跨歌单装匣归档
            </span>
          ) : (
            <span className="hidden text-[11px] text-[var(--canto-ink-muted)] sm:inline">
              点选盒匣展开下方对开活页册 · 可将单曲直接拖入任意盒匣
            </span>
          )}
        </div>
      </div>

      {/* Horizontal Collector's Shelf Rail */}
      <div className="relative flex items-end gap-3.5 overflow-x-auto pb-2.5 pt-5 [scrollbar-width:thin]">
        {/* Architectural Shelf Floor Hairline */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-1 h-[1px] bg-gradient-to-r from-[var(--canto-hairline-strong)] via-[var(--canto-hairline)] to-transparent"
        />

        {playlists.map((pl, idx) => {
          const isSelected = pl.id === selectedId;
          const isActive = pl.id === activePlaylistId;
          const isDaily = Boolean(pl.auto_daily_sync || pl.id === "netease_daily_recommend");
          const isRefreshing = refreshingId === pl.id;
          const isDropTarget = hoverDropId === pl.id && isDraggingTrack;
          const canAcceptDrop = isDraggingTrack && draggingFromPlaylistId !== pl.id;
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
              onClick={() => onSelect(pl.id)}
              className={`group relative flex w-[228px] shrink-0 cursor-pointer flex-col transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                isDropTarget
                  ? "-translate-y-3 scale-[1.04]"
                  : isSelected
                  ? "-translate-y-1.5"
                  : "hover:-translate-y-1"
              }`}
            >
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
                    {/* Peeking Grooved Vinyl Disc Crescent behind Hero Sleeve when Active or Selected */}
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
                    {/* Center Front Peeking Sleeve */}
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
                  /* Empty Collector's Slipcase Disc Silhouette */
                  <div className="flex h-[46px] w-[46px] items-center justify-center rounded-full border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-muted)] shadow">
                    <Disc3 className="h-5 w-5 opacity-55" />
                  </div>
                )}
              </div>

              {/* LOWER SCULPTED BOX-SET SLIPCASE POCKET */}
              <div
                className={`relative z-20 overflow-hidden rounded-2xl border p-3 pl-4 backdrop-blur-md transition-all duration-200 ${
                  isDropTarget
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

                {/* Drop Overlay Badge */}
                {isDropTarget && (
                  <div className="canto-mono absolute inset-0 z-30 flex items-center justify-center bg-[var(--canto-glass-strong)]/90 px-3 text-center text-[11px] font-semibold text-[var(--canto-accent)] backdrop-blur-sm">
                    + 松手装入「{pl.name}」
                  </div>
                )}

                <div className="flex items-start justify-between gap-2">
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

                  {/* Quick Sync Trigger directly on Slipcase Corner */}
                  {(pl.source_uri || isDaily) && (
                    <button
                      type="button"
                      disabled={isRefreshing}
                      onClick={(e) => {
                        e.stopPropagation();
                        onRefreshPlaylist(pl);
                      }}
                      title="从源同步最新曲目"
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--canto-ink-muted)] transition-colors hover:bg-[var(--canto-surface-hover)] hover:text-[var(--canto-ink)] disabled:opacity-45"
                    >
                      <RefreshCw className={`h-3 w-3 ${isRefreshing ? "animate-spin" : ""}`} />
                    </button>
                  )}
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

        {/* NetEase Daily Recommend Onboarding / Quick-Sync Slipcase (shown if not yet present on shelf) */}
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
    </section>
  );
});

VinylBoxShelf.displayName = "VinylBoxShelf";
