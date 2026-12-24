import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Copy,
  CopyPlus,
  Crosshair,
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
  RotateCcw,
  Rows3,
  Search,
  Shuffle,
  Trash2,
  Unlink,
  X,
} from "lucide-react";
import { fireflyApi } from "../api/bridge";
import { patchDesktopConfig } from "../api/configWriter";
import { getActionShortcutLabel } from "../utils/shortcuts";
import { launchCoverFlight } from "../motion/FlightPortal";
import { useTrackPointerDrag } from "../motion/useTrackPointerDrag";
import { derivePosterGradient, deriveSpineAccentColor } from "../theme/stageTheme";
import {
  formatTime,
  locateNowPlayingInPlaylists,
  providerBadge,
  type MediaInfo,
  type PlayOrderMode,
  type ProviderAuthStatus,
  type QueueItem,
  type SavedPlaylist,
  type StageSnapshot,
} from "../types";
import { useCoverColors } from "../utils/coverColor";
import { CoverImage } from "./CoverImage";
import { ArchiveIntakeModal } from "./archive/ArchiveIntakeModal";
import { VinylBoxShelf } from "./archive/VinylBoxShelf";
import { ConfirmActionButton } from "./ui/ConfirmActionButton";

export interface LocateTrackRequest {
  seq: number;
  playlistId: string;
  itemId: string;
}

interface PlaylistsPanelProps {
  snapshot: StageSnapshot;
  onOpenRoomAuth?: () => void;
  locateRequest?: LocateTrackRequest | null;
  onLocateNowPlaying?: () => void;
  onToggleUseIdlePlaylist?: () => void;
}

type FolioTrackViewMode = "spines" | "grid" | "list";

const SPINE_BASE_H = 46;
const SPINE_GAP = 6;
const SPINE_STRIDE = SPINE_BASE_H + SPINE_GAP; // 52px
const SPINE_EXPANDED_H = 82;
const SPINE_EXTRA = SPINE_EXPANDED_H - SPINE_BASE_H; // 36px
const LIST_ROW_H = 44;
const LIST_GAP = 4;
const LIST_STRIDE = LIST_ROW_H + LIST_GAP; // 48px
const GRID_GAP = 12;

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

interface TrackRowSharedProps {
  playlistId: string;
  item: QueueItem;
  idx: number;
  serverPort: number;
  isLinkedPlaylist: boolean;
  isNowPlaying: boolean;
  isHighlighted: boolean;
  onPointerDownDrag: (
    e: React.PointerEvent,
    payload: { fromPlaylistId: string; media: MediaInfo },
    media: MediaInfo,
  ) => void;
  onPlayTrack: (
    playlistId: string,
    itemId: string,
    media: MediaInfo,
    coverEl?: HTMLElement | null,
  ) => void;
}

interface SpineTrackRowProps extends TrackRowSharedProps {
  rowKey: string;
  topY: number;
  isHovered: boolean;
  onHoverEnter: (rowKey: string) => void;
  onHoverLeave: (rowKey: string) => void;
}

const SpineTrackRow: React.FC<SpineTrackRowProps> = React.memo(
  ({
    playlistId,
    item,
    idx,
    rowKey,
    topY,
    isHovered,
    isLinkedPlaylist,
    isNowPlaying,
    isHighlighted,
    serverPort,
    onHoverEnter,
    onHoverLeave,
    onPointerDownDrag,
    onPlayTrack,
  }) => {
    const badge = providerBadge(item.media.meta.provider);
    const spineColor = deriveSpineAccentColor(`${item.id}-${idx}`);
    const isProtectedManual = isLinkedPlaylist && item.playlist_origin === "manual";

    return (
      <div
        onPointerDown={(e) =>
          onPointerDownDrag(e, { fromPlaylistId: playlistId, media: item.media }, item.media)
        }
        onMouseEnter={() => onHoverEnter(rowKey)}
        onMouseLeave={() => onHoverLeave(rowKey)}
        onDoubleClick={(e) => {
          const coverEl = e.currentTarget.querySelector<HTMLElement>("[data-folio-cover]");
          onPlayTrack(playlistId, item.id, item.media, coverEl);
        }}
        style={{
          position: "absolute",
          top: 0,
          left: 8,
          right: 0,
          height: isHovered ? SPINE_EXPANDED_H : SPINE_BASE_H,
          transform: `translate3d(${isHovered ? -6 : 0}px, ${topY}px, 0)`,
          transition:
            "height 220ms cubic-bezier(0.22,1,0.36,1), transform 220ms cubic-bezier(0.22,1,0.36,1), background-color 180ms ease, border-color 180ms ease, box-shadow 220ms ease",
          willChange: isHovered ? "transform, height" : "transform",
        }}
        className={`group cursor-grab overflow-hidden rounded-xl border select-none active:cursor-grabbing ${
          isHighlighted
            ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] shadow-[0_0_0_2px_var(--canto-accent),0_12px_28px_rgba(0,0,0,0.28)]"
            : isHovered
            ? "border-[var(--canto-accent)]/70 bg-[var(--canto-bg-elevated)] shadow-lg"
            : isNowPlaying
            ? "border-[var(--canto-accent)]/50 bg-[var(--canto-accent-soft)]/40"
            : "border-[var(--canto-hairline)] bg-[var(--canto-surface)]"
        }`}
      >
        {/* Color-Coded Archival Spine Strip */}
        <span
          aria-hidden="true"
          style={{
            backgroundColor:
              isHovered || isNowPlaying || isHighlighted ? "var(--canto-accent)" : spineColor,
          }}
          className="absolute bottom-1.5 left-1 top-1.5 w-[3px] rounded-full"
        />

        {!isHovered ? (
          /* Calm Resting Spine */
          <div className="flex h-full items-center justify-between gap-3 pl-4 pr-2.5">
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <span
                className={`canto-mono w-6 shrink-0 text-[10px] ${
                  isNowPlaying
                    ? "font-bold text-[var(--canto-accent)]"
                    : "text-[var(--canto-ink-muted)]"
                }`}
              >
                {String(idx + 1).padStart(2, "0")}
              </span>
              {isNowPlaying && (
                <span
                  title="正在播放"
                  className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--canto-accent)] shadow-[0_0_8px_var(--canto-accent)]"
                />
              )}
              <span
                className={`truncate text-[13px] font-medium ${
                  isNowPlaying ? "text-[var(--canto-accent)]" : "text-[var(--canto-ink)]"
                }`}
              >
                {item.media.title}
              </span>
              <span className="hidden truncate text-[11px] text-[var(--canto-ink-muted)] sm:inline">
                {item.media.artist}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-2.5">
              {isProtectedManual && (
                <span
                  title="手动加入的曲目 · 刷新同步时永久保留"
                  className="canto-mono shrink-0 rounded border border-emerald-500/40 bg-emerald-500/12 px-1.5 py-0 text-[9px] font-medium text-emerald-400"
                >
                  本地
                </span>
              )}
              {isNowPlaying && (
                <span className="canto-mono hidden rounded-full bg-[var(--canto-accent)]/15 px-1.5 py-0.5 text-[9px] font-semibold text-[var(--canto-accent)] md:inline">
                  正在播放
                </span>
              )}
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
                  serverPort={serverPort}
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
                    eager={true}
                    serverPort={serverPort}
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
                  {isProtectedManual && (
                    <span
                      title="手动加入的曲目 · 刷新同步时永久保留"
                      className="canto-mono shrink-0 rounded border border-emerald-500/40 bg-emerald-500/12 px-1.5 py-0 text-[9px] font-medium text-emerald-400"
                    >
                      本地
                    </span>
                  )}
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
                  onPlayTrack(playlistId, item.id, item.media, coverEl);
                }}
                className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--canto-cta-bg)] px-3 text-[11px] font-semibold text-[var(--canto-cta-ink)] shadow transition-transform hover:scale-105"
              >
                <Play className="h-3 w-3 fill-current" /> 播放
              </button>
              <button
                type="button"
                onClick={() =>
                  void fireflyApi.enqueueMedia(item.media, item.playback_mode, false)
                }
                title="加入待播队列"
                className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--canto-hairline-strong)] text-[var(--canto-ink-secondary)] hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => void fireflyApi.removePlaylistItem(playlistId, item.id)}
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
  },
);
SpineTrackRow.displayName = "SpineTrackRow";

const GridTrackCard: React.FC<TrackRowSharedProps> = React.memo(
  ({
    playlistId,
    item,
    idx,
    serverPort,
    isLinkedPlaylist,
    isNowPlaying,
    isHighlighted,
    onPointerDownDrag,
    onPlayTrack,
  }) => {
    const isProtectedManual = isLinkedPlaylist && item.playlist_origin === "manual";
    return (
      <div
        onPointerDown={(e) =>
          onPointerDownDrag(e, { fromPlaylistId: playlistId, media: item.media }, item.media)
        }
        className={`group flex cursor-grab flex-col overflow-hidden rounded-xl border p-2.5 transition-colors select-none active:cursor-grabbing ${
          isHighlighted
            ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] shadow-[0_0_0_2px_var(--canto-accent)]"
            : isNowPlaying
            ? "border-[var(--canto-accent)]/60 bg-[var(--canto-accent-soft)]/35"
            : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] hover:border-[var(--canto-accent)]/60 hover:bg-[var(--canto-surface-hover)]"
        }`}
      >
        <div
          data-folio-cover
          className="relative aspect-square w-full overflow-hidden rounded-lg border border-[var(--canto-hairline-strong)]"
          style={{ background: derivePosterGradient(item.media.title + idx) }}
        >
          <CoverImage
            src={item.media.cover.url}
            alt={item.media.title}
            serverPort={serverPort}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
            fallback={
              <div className="flex h-full w-full items-center justify-center text-white/60">
                <Disc3 className="h-8 w-8" />
              </div>
            }
          />
          {isNowPlaying && (
            <span className="canto-mono absolute left-1.5 top-1.5 rounded-full bg-black/70 px-1.5 py-0.5 text-[9px] font-semibold text-[var(--canto-accent)]">
              ON AIR
            </span>
          )}
          {isProtectedManual && (
            <span
              title="手动加入的曲目 · 刷新同步时永久保留"
              className="canto-mono absolute right-1.5 top-1.5 rounded-full border border-emerald-400/50 bg-black/70 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-300"
            >
              本地
            </span>
          )}
          <div className="absolute inset-0 flex items-center justify-center gap-1.5 bg-black/45 opacity-0 transition-opacity group-hover:opacity-100">
            <button
              type="button"
              onClick={(e) => {
                const coverEl = e.currentTarget
                  .closest(".group")
                  ?.querySelector<HTMLElement>("[data-folio-cover]");
                onPlayTrack(playlistId, item.id, item.media, coverEl);
              }}
              title="立即播放"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-black shadow-lg transition-transform hover:scale-110"
            >
              <Play className="ml-0.5 h-4 w-4 fill-current" />
            </button>
            <button
              type="button"
              onClick={() =>
                void fireflyApi.enqueueMedia(item.media, item.playback_mode, false)
              }
              title="加入待播队列"
              className="flex h-8 w-8 items-center justify-center rounded-full border border-white/30 bg-black/55 text-white transition-transform hover:scale-110"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void fireflyApi.removePlaylistItem(playlistId, item.id)}
              title="从盒匣移出"
              className="flex h-8 w-8 items-center justify-center rounded-full border border-white/30 bg-black/55 text-rose-300 transition-transform hover:scale-110"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
        <div className="mt-2 min-w-0">
          <div
            className={`truncate text-xs font-semibold ${
              isNowPlaying ? "text-[var(--canto-accent)]" : "text-[var(--canto-ink)]"
            }`}
          >
            {item.media.title}
          </div>
          <div className="mt-0.5 flex items-center justify-between gap-1 text-[10px] text-[var(--canto-ink-muted)]">
            <span className="truncate">{item.media.artist || "未知歌手"}</span>
            {item.media.duration_secs ? (
              <span className="canto-mono shrink-0">{formatTime(item.media.duration_secs)}</span>
            ) : null}
          </div>
        </div>
      </div>
    );
  },
);
GridTrackCard.displayName = "GridTrackCard";

interface CompactTrackRowProps extends TrackRowSharedProps {
  topY: number;
}

const CompactTrackRow: React.FC<CompactTrackRowProps> = React.memo(
  ({
    playlistId,
    item,
    idx,
    topY,
    serverPort,
    isLinkedPlaylist,
    isNowPlaying,
    isHighlighted,
    onPointerDownDrag,
    onPlayTrack,
  }) => {
    const badge = providerBadge(item.media.meta.provider);
    const isProtectedManual = isLinkedPlaylist && item.playlist_origin === "manual";
    return (
      <div
        onPointerDown={(e) =>
          onPointerDownDrag(e, { fromPlaylistId: playlistId, media: item.media }, item.media)
        }
        onDoubleClick={(e) => {
          const coverEl = e.currentTarget.querySelector<HTMLElement>("[data-folio-cover]");
          onPlayTrack(playlistId, item.id, item.media, coverEl);
        }}
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          height: LIST_ROW_H,
          transform: `translate3d(0, ${topY}px, 0)`,
        }}
        className={`group flex cursor-grab items-center gap-3 rounded-lg border px-2.5 transition-colors select-none active:cursor-grabbing ${
          isHighlighted
            ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] shadow-[0_0_0_2px_var(--canto-accent)]"
            : isNowPlaying
            ? "border-[var(--canto-accent)]/45 bg-[var(--canto-accent-soft)]/35"
            : "border-transparent hover:border-[var(--canto-hairline)] hover:bg-[var(--canto-surface)]"
        }`}
      >
        <span
          className={`canto-mono w-6 shrink-0 text-center text-[10px] ${
            isNowPlaying ? "font-bold text-[var(--canto-accent)]" : "text-[var(--canto-ink-muted)]"
          }`}
        >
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
            serverPort={serverPort}
            className="h-full w-full object-cover"
            fallback={null}
          />
        </div>
        <div
          className={`min-w-0 flex-1 truncate text-xs font-medium ${
            isNowPlaying ? "text-[var(--canto-accent)]" : "text-[var(--canto-ink)]"
          }`}
        >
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
        {isProtectedManual && (
          <span
            title="手动加入的曲目 · 刷新同步时永久保留"
            className="canto-mono shrink-0 rounded border border-emerald-500/40 bg-emerald-500/12 px-1.5 py-0 text-[9px] font-medium text-emerald-400"
          >
            本地
          </span>
        )}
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
              onPlayTrack(playlistId, item.id, item.media, coverEl);
            }}
            title="立即播放"
            className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--canto-cta-bg)] text-[var(--canto-cta-ink)]"
          >
            <Play className="ml-0.5 h-3 w-3 fill-current" />
          </button>
          <button
            type="button"
            onClick={() => void fireflyApi.enqueueMedia(item.media, item.playback_mode, false)}
            title="加入队列"
            className="flex h-6 w-6 items-center justify-center rounded-full border border-[var(--canto-hairline)] text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
          >
            <Plus className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => void fireflyApi.removePlaylistItem(playlistId, item.id)}
            title="移出"
            className="flex h-6 w-6 items-center justify-center rounded-full text-[var(--canto-ink-muted)] hover:text-[var(--canto-on-air)]"
          >
            <Trash2 className="h-3 w-3" />
          </button>
        </div>
      </div>
    );
  },
);
CompactTrackRow.displayName = "CompactTrackRow";

/**
 * 『03 曲目册 · 黑胶盒匣陈列柜与对开活页册 (Vinyl Box-Set Cabinet & Open Gatefold Folio)』
 * - Top: Horizontal 3D Vinyl Box-Set Shelf with 3-cover peeking fan + drag-to-file drop targets
 * - Bottom: Full-width Open Gatefold Folio with zero-dependency virtualized 120fps track deck
 *   (Pull-Out Spines / Jacket Wall / Compact Index), scroll-safe spine hover intent,
 *   4Hz progress-tick isolation, and direct locate-now-playing support (`Alt+L`)
 */
const PlaylistsPanelInner: React.FC<PlaylistsPanelProps> = ({
  snapshot,
  onOpenRoomAuth,
  locateRequest = null,
  onLocateNowPlaying,
  onToggleUseIdlePlaylist,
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
  const [busyBoxActionId, setBusyBoxActionId] = useState<string | null>(null);
  const [newPlaylistName, setNewPlaylistName] = useState("");
  const [creating, setCreating] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [trackFilter, setTrackFilter] = useState("");
  const [trackViewMode, setTrackViewMode] = useState<FolioTrackViewMode>("spines");
  const [hoveredSpineKey, setHoveredSpineKey] = useState<string | null>(null);
  const [highlightedItemKey, setHighlightedItemKey] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<{
    tone: "ok" | "err" | "info";
    text: string;
  } | null>(null);
  const [copiedUri, setCopiedUri] = useState(false);

  // Virtual scroller state
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportSize, setViewportSize] = useState<{ width: number; height: number }>({
    width: 780,
    height: 540,
  });
  const scrollRafRef = useRef<number>(0);
  const isScrollingRef = useRef<boolean>(false);
  const scrollIdleTimerRef = useRef<number | null>(null);
  const hoverIntentTimerRef = useRef<number | null>(null);
  const hoveredSpineKeyRef = useRef<string | null>(null);
  hoveredSpineKeyRef.current = hoveredSpineKey;
  const isDraggingRef = useRef<boolean>(false);

  const pendingSelectIdRef = useRef<string | null>(null);
  const pendingScrollTargetRef = useRef<{ playlistId: string; itemId: string } | null>(null);
  const lastLocateSeqRef = useRef<number>(0);
  const highlightTimerRef = useRef<number | null>(null);
  const bannerTimerRef = useRef<number | null>(null);

  const playingLocation = useMemo(
    () => locateNowPlayingInPlaylists(snapshot),
    [snapshot.now_playing?.item, snapshot.saved_playlists, snapshot.active_playlist_id],
  );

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
        playlists.find((p) => p.id === snapshot.active_playlist_id)?.id ?? playlists[0].id;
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
      if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
      if (scrollIdleTimerRef.current) window.clearTimeout(scrollIdleTimerRef.current);
      if (hoverIntentTimerRef.current) window.clearTimeout(hoverIntentTimerRef.current);
      if (scrollRafRef.current) window.cancelAnimationFrame(scrollRafRef.current);
    };
  }, []);

  // Measure virtual scroll viewport cleanly via ResizeObserver
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const sync = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w > 0 && h > 0) {
        setViewportSize((prev) =>
          Math.abs(prev.width - w) > 2 || Math.abs(prev.height - h) > 2
            ? { width: w, height: h }
            : prev,
        );
      }
    };
    sync();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, [selectedId]);

  const neteaseAuth = authStatuses.find((a) => a.provider === "netease");
  const neteaseLoggedIn = Boolean(neteaseAuth?.logged_in);

  const selectedPlaylist: SavedPlaylist | undefined =
    playlists.find((p) => p.id === selectedId) ?? playlists[0];

  const isSelectedLinked = Boolean(
    selectedPlaylist?.source_uri || selectedPlaylist?.auto_daily_sync,
  );

  const manualProtectedCount = useMemo(
    () => (selectedPlaylist?.items ?? []).filter((it) => it.playlist_origin === "manual").length,
    [selectedPlaylist],
  );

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

  // Virtual geometry constants for grid mode
  const gridCols = viewportSize.width >= 840 ? 4 : viewportSize.width >= 540 ? 3 : 2;
  const gridCardWidth = Math.max(120, (viewportSize.width - 8 - GRID_GAP * (gridCols - 1)) / gridCols);
  const gridCardHeight = Math.ceil(gridCardWidth + 46);
  const gridRowStride = gridCardHeight + GRID_GAP;

  const showBanner = useCallback((tone: "ok" | "err" | "info", text: string) => {
    setStatusBanner({ tone, text });
    if (bannerTimerRef.current) window.clearTimeout(bannerTimerRef.current);
    bannerTimerRef.current = window.setTimeout(() => setStatusBanner(null), 4200);
  }, []);
  const copyUriTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyUriTimerRef.current !== null) window.clearTimeout(copyUriTimerRef.current);
    };
  }, []);

  const triggerLocateTo = useCallback(
    (playlistId: string, itemId: string, playlistName?: string) => {
      pendingSelectIdRef.current = null;
      pendingScrollTargetRef.current = { playlistId, itemId };
      setSelectedId(playlistId);
      setTrackFilter("");
      setHoveredSpineKey(null);
      const key = `${playlistId}:${itemId}`;
      setHighlightedItemKey(key);
      if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = window.setTimeout(() => {
        setHighlightedItemKey((cur) => (cur === key ? null : cur));
      }, 2400);
      if (playlistName) {
        showBanner("info", `已定位至盒匣「${playlistName}」正在播放的曲目`);
      }
    },
    [showBanner],
  );

  // Consume external locate requests (from Alt+L, CinemaStageView badge, or CommandPalette)
  useEffect(() => {
    if (!locateRequest || locateRequest.seq === lastLocateSeqRef.current) return;
    lastLocateSeqRef.current = locateRequest.seq;
    const pl = playlists.find((p) => p.id === locateRequest.playlistId);
    triggerLocateTo(locateRequest.playlistId, locateRequest.itemId, pl?.name);
  }, [locateRequest, playlists, triggerLocateTo]);

  // Scroll virtual scroller to center target track once playlist & filteredTracks settle
  useEffect(() => {
    const target = pendingScrollTargetRef.current;
    if (!target || !selectedPlaylist || selectedPlaylist.id !== target.playlistId) return;
    const idx = filteredTracks.findIndex((it) => it.id === target.itemId);
    pendingScrollTargetRef.current = null;
    if (idx < 0) return;

    const el = scrollContainerRef.current;
    if (!el) return;
    const vh = el.clientHeight || viewportSize.height;
    let itemTop = 0;
    let itemH = SPINE_BASE_H;
    if (trackViewMode === "spines") {
      itemTop = idx * SPINE_STRIDE;
      itemH = SPINE_BASE_H;
    } else if (trackViewMode === "grid") {
      itemTop = Math.floor(idx / gridCols) * gridRowStride;
      itemH = gridCardHeight;
    } else {
      itemTop = idx * LIST_STRIDE;
      itemH = LIST_ROW_H;
    }
    const desiredTop = Math.max(0, Math.round(itemTop - (vh - itemH) * 0.45));
    setScrollTop(desiredTop);
    window.requestAnimationFrame(() => {
      el.scrollTo({ top: desiredTop, behavior: "smooth" });
    });
  }, [selectedPlaylist?.id, filteredTracks, trackViewMode, gridCols, gridRowStride, gridCardHeight, viewportSize.height]);

  // Reset scroll to top on manual playlist/filter/view-mode switch (unless locating a track)
  useEffect(() => {
    if (pendingScrollTargetRef.current) return;
    setHoveredSpineKey(null);
    setScrollTop(0);
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
  }, [selectedId, trackViewMode, trackFilter]);

  const handleLocateButtonClick = useCallback(() => {
    if (onLocateNowPlaying) {
      onLocateNowPlaying();
      return;
    }
    if (playingLocation) {
      triggerLocateTo(
        playingLocation.playlistId,
        playingLocation.itemId,
        playingLocation.playlistName,
      );
    } else {
      showBanner("info", "当前播放的曲目不在任何曲目册盒匣中");
    }
  }, [onLocateNowPlaying, playingLocation, triggerLocateTo, showBanner]);

  const selectPlaylistPending = (id: string) => {
    pendingSelectIdRef.current = playlists.some((p) => p.id === id) ? null : id;
    setSelectedId(id);
  };

  const handleImport = async (): Promise<boolean> => {
    const uri = importUri.trim();
    if (!uri) return false;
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
      return true;
    } catch (e) {
      showBanner("err", `灌录失败：${String(e)}`);
      return false;
    } finally {
      setImporting(false);
    }
  };

  const handleSyncNetEaseDaily = useCallback(async () => {
    setSyncingDaily(true);
    try {
      const count = await fireflyApi.syncNetEaseDaily();
      pendingSelectIdRef.current = "netease_daily_recommend";
      setSelectedId("netease_daily_recommend");
      showBanner("ok", `已同步今日「网易云每日推荐」（${count} 首）`);
    } catch (e) {
      showBanner("err", `同步日推失败：${String(e)}`);
    } finally {
      setSyncingDaily(false);
    }
  }, [showBanner]);

  const handleReorderPlaylists = useCallback(
    async (orderedIds: string[]) => {
      try {
        await fireflyApi.reorderPlaylists(orderedIds);
      } catch (e) {
        showBanner("err", `排序保存失败：${String(e)}`);
      }
    },
    [showBanner],
  );

  const handleRefreshPlaylist = useCallback(
    async (pl: SavedPlaylist, overwrite = false) => {
      setRefreshingId(pl.id);
      try {
        const res = await fireflyApi.refreshPlaylist(pl.id, overwrite);
        if (overwrite) {
          showBanner("ok", `盒匣「${pl.name}」已按远端原样重置，共 ${res.total} 首`);
        } else if (res.preserved_manual_count > 0) {
          const addedNote =
            res.added_from_remote > 0 ? `，远端新增 ${res.added_from_remote} 首` : "";
          showBanner(
            "ok",
            `盒匣「${pl.name}」同步完成：共 ${res.total} 首（已保留 ${res.preserved_manual_count} 首手动加歌${addedNote}）`,
          );
        } else {
          const addedNote =
            res.added_from_remote > 0 ? `（新增 ${res.added_from_remote} 首）` : "";
          showBanner("ok", `盒匣「${pl.name}」已重新同步，共 ${res.total} 首${addedNote}`);
        }
      } catch (e) {
        showBanner("err", `刷新同步失败：${String(e)}`);
      } finally {
        setRefreshingId(null);
      }
    },
    [showBanner],
  );

  const handleDuplicateLocal = useCallback(
    async (pl: SavedPlaylist) => {
      setBusyBoxActionId(pl.id);
      try {
        const copy = await fireflyApi.duplicatePlaylistAsLocal(pl.id);
        pendingSelectIdRef.current = copy.id;
        setSelectedId(copy.id);
        showBanner(
          "ok",
          `已另存纯本地副本「${copy.name}」（共 ${copy.items.length} 首，不会受外链同步影响）`,
        );
      } catch (e) {
        showBanner("err", `另存副本失败：${String(e)}`);
      } finally {
        setBusyBoxActionId(null);
      }
    },
    [showBanner],
  );

  const handleDetachSource = useCallback(
    async (pl: SavedPlaylist) => {
      setBusyBoxActionId(pl.id);
      try {
        await fireflyApi.detachPlaylistSource(pl.id);
        showBanner("ok", `已解除「${pl.name}」的外链绑定，已转为纯本地盒匣`);
      } catch (e) {
        showBanner("err", `解绑外链失败：${String(e)}`);
      } finally {
        setBusyBoxActionId(null);
      }
    },
    [showBanner],
  );

  const handleCreatePlaylist = async (sourcePlaylistIds: string[] = []): Promise<boolean> => {
    const name = newPlaylistName.trim();
    if (!name) return false;
    setCreating(true);
    try {
      const pl = await fireflyApi.createPlaylist(name, sourcePlaylistIds);
      setNewPlaylistName("");
      selectPlaylistPending(pl.id);
      if (pl.items.length > 0) {
        showBanner(
          "ok",
          `已新建本地盒匣「${pl.name}」，并从所选盒匣灌入 ${pl.items.length} 首曲目（已自动去重）`,
        );
      } else {
        showBanner("ok", `已新建黑胶盒匣「${pl.name}」`);
      }
      return true;
    } catch (e) {
      showBanner("err", `新建失败：${String(e)}`);
      return false;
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

  const handlePlayTrack = useCallback(
    (playlistId: string, itemId: string, media: MediaInfo, coverEl?: HTMLElement | null) => {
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
    },
    [],
  );

  const handleDropTrackIntoPlaylist = useCallback(
    async (targetPl: SavedPlaylist, media: MediaInfo) => {
      try {
        await fireflyApi.addMediaToPlaylist(targetPl.id, media);
        showBanner("ok", `已将「${media.title}」装入盒匣「${targetPl.name}」`);
      } catch (e) {
        showBanner("err", `跨盒匣装入失败：${String(e)}`);
      }
    },
    [showBanner],
  );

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

  isDraggingRef.current = Boolean(activeTrackDrag);

  // Scroll-safe hover handlers for Mode 1 (`spines`):
  // - Never expands while scrolling or dragging
  // - 90ms stationary hover intent avoids jitter when sweeping cursor vertically
  const handleSpineHoverEnter = useCallback((rowKey: string) => {
    if (isScrollingRef.current || isDraggingRef.current) return;
    if (hoverIntentTimerRef.current) {
      window.clearTimeout(hoverIntentTimerRef.current);
    }
    hoverIntentTimerRef.current = window.setTimeout(() => {
      hoverIntentTimerRef.current = null;
      if (!isScrollingRef.current && !isDraggingRef.current) {
        setHoveredSpineKey(rowKey);
      }
    }, 90);
  }, []);

  const handleSpineHoverLeave = useCallback((rowKey: string) => {
    if (hoverIntentTimerRef.current) {
      window.clearTimeout(hoverIntentTimerRef.current);
      hoverIntentTimerRef.current = null;
    }
    if (!isDraggingRef.current) {
      setHoveredSpineKey((cur) => (cur === rowKey ? null : cur));
    }
  }, []);

  const handleDeckScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const nextTop = e.currentTarget.scrollTop;
    isScrollingRef.current = true;
    if (hoverIntentTimerRef.current) {
      window.clearTimeout(hoverIntentTimerRef.current);
      hoverIntentTimerRef.current = null;
    }
    if (hoveredSpineKeyRef.current !== null) {
      setHoveredSpineKey(null);
    }
    if (scrollIdleTimerRef.current) {
      window.clearTimeout(scrollIdleTimerRef.current);
    }
    scrollIdleTimerRef.current = window.setTimeout(() => {
      scrollIdleTimerRef.current = null;
      isScrollingRef.current = false;
    }, 140);

    if (!scrollRafRef.current) {
      scrollRafRef.current = window.requestAnimationFrame(() => {
        scrollRafRef.current = 0;
        const el = scrollContainerRef.current;
        setScrollTop(el ? el.scrollTop : nextTop);
      });
    }
  }, []);

  const handleShelfSelect = useCallback((id: string) => {
    pendingSelectIdRef.current = null;
    setSelectedId(id);
    setTrackFilter("");
  }, []);

  const handleOpenIntake = useCallback(() => {
    setIntakeOpen(true);
  }, []);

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
      if (copyUriTimerRef.current !== null) window.clearTimeout(copyUriTimerRef.current);
      copyUriTimerRef.current = window.setTimeout(() => {
        copyUriTimerRef.current = null;
        setCopiedUri(false);
      }, 1800);
    }
  };

  const isSelectedActive = selectedPlaylist?.id === snapshot.active_playlist_id;

  // Compute virtual window slice for the active view mode
  const virtualSpines = useMemo(() => {
    if (!selectedPlaylist || trackViewMode !== "spines") return null;
    const count = filteredTracks.length;
    let hoveredIdx = -1;
    if (hoveredSpineKey) {
      for (let i = 0; i < count; i++) {
        if (`${selectedPlaylist.id}-${filteredTracks[i].id}-${i}` === hoveredSpineKey) {
          hoveredIdx = i;
          break;
        }
      }
    }
    const totalHeight =
      count > 0 ? count * SPINE_STRIDE - SPINE_GAP + (hoveredIdx >= 0 ? SPINE_EXTRA : 0) : 0;
    const startIdx = Math.max(0, Math.floor((scrollTop - SPINE_EXTRA) / SPINE_STRIDE) - 6);
    const endIdx = Math.min(
      count,
      Math.ceil((scrollTop + viewportSize.height) / SPINE_STRIDE) + 6,
    );
    const rows: Array<{
      item: QueueItem;
      idx: number;
      rowKey: string;
      topY: number;
      isHovered: boolean;
    }> = [];
    for (let i = startIdx; i < endIdx; i++) {
      const item = filteredTracks[i];
      const topY = i * SPINE_STRIDE + (hoveredIdx >= 0 && i > hoveredIdx ? SPINE_EXTRA : 0);
      rows.push({
        item,
        idx: i,
        rowKey: `${selectedPlaylist.id}-${item.id}-${i}`,
        topY,
        isHovered: i === hoveredIdx,
      });
    }
    return { totalHeight, rows };
  }, [selectedPlaylist, trackViewMode, filteredTracks, hoveredSpineKey, scrollTop, viewportSize.height]);

  const virtualGrid = useMemo(() => {
    if (!selectedPlaylist || trackViewMode !== "grid") return null;
    const count = filteredTracks.length;
    const totalRows = Math.ceil(count / gridCols);
    const totalHeight = totalRows > 0 ? totalRows * gridRowStride - GRID_GAP : 0;
    const startRow = Math.max(0, Math.floor(scrollTop / gridRowStride) - 3);
    const endRow = Math.min(
      totalRows,
      Math.ceil((scrollTop + viewportSize.height) / gridRowStride) + 3,
    );
    const rows: Array<{ rowIdx: number; topY: number; items: Array<{ item: QueueItem; idx: number }> }> =
      [];
    for (let r = startRow; r < endRow; r++) {
      const slice: Array<{ item: QueueItem; idx: number }> = [];
      const base = r * gridCols;
      for (let c = 0; c < gridCols && base + c < count; c++) {
        slice.push({ item: filteredTracks[base + c], idx: base + c });
      }
      rows.push({ rowIdx: r, topY: r * gridRowStride, items: slice });
    }
    return { totalHeight, rows };
  }, [
    selectedPlaylist,
    trackViewMode,
    filteredTracks,
    gridCols,
    gridRowStride,
    scrollTop,
    viewportSize.height,
  ]);

  const virtualList = useMemo(() => {
    if (!selectedPlaylist || trackViewMode !== "list") return null;
    const count = filteredTracks.length;
    const totalHeight = count > 0 ? count * LIST_STRIDE - LIST_GAP : 0;
    const startIdx = Math.max(0, Math.floor(scrollTop / LIST_STRIDE) - 8);
    const endIdx = Math.min(
      count,
      Math.ceil((scrollTop + viewportSize.height) / LIST_STRIDE) + 8,
    );
    const rows: Array<{ item: QueueItem; idx: number; topY: number }> = [];
    for (let i = startIdx; i < endIdx; i++) {
      rows.push({ item: filteredTracks[i], idx: i, topY: i * LIST_STRIDE });
    }
    return { totalHeight, rows };
  }, [selectedPlaylist, trackViewMode, filteredTracks, scrollTop, viewportSize.height]);

  return (
    <div className="relative flex h-full w-full flex-col gap-3.5 overflow-hidden pl-[64px] pr-5 pt-11 pb-[86px] sm:pl-[74px] sm:pr-7">
      <div className="mx-auto flex h-full w-full max-w-[1440px] flex-col gap-3.5">
        {/* TOP HORIZON: 3D VINYL BOX-SET COLLECTOR'S SHELF */}
        <VinylBoxShelf
          playlists={playlists}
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
          onSelect={handleShelfSelect}
          onReorderPlaylists={handleReorderPlaylists}
          onRefreshPlaylist={handleRefreshPlaylist}
          onSyncDaily={handleSyncNetEaseDaily}
          onOpenRoomAuth={onOpenRoomAuth}
          onOpenIntake={handleOpenIntake}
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
                      eager={true}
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
                    {isSelectedLinked && manualProtectedCount > 0 && (
                      <span
                        title="这些是你手动加入此盒匣的曲目，点击刷新同步时会自动保留"
                        className="rounded-full border border-emerald-500/40 bg-emerald-500/12 px-2.5 py-0.5 text-emerald-400"
                      >
                        保留手动加歌 {manualProtectedCount}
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
                  {isSelectedLinked && (
                    <button
                      type="button"
                      disabled={refreshingId === selectedPlaylist.id}
                      onClick={() => void handleRefreshPlaylist(selectedPlaylist, false)}
                      title="增量同步远端歌单，自动保留手动加入的本地曲目"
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
                    <ConfirmActionButton
                      onConfirm={() => handleDeletePlaylist(selectedPlaylist)}
                      confirmLabel="确认删除"
                      title="删除此黑胶盒匣"
                      ariaLabel="删除此黑胶盒匣"
                      className="flex h-8.5 min-w-8.5 shrink-0 items-center justify-center rounded-xl border border-[var(--canto-hairline)] px-2 text-[11px] text-[var(--canto-ink-muted)] transition-colors hover:border-[var(--canto-on-air)]/60 hover:text-[var(--canto-on-air)] whitespace-nowrap"
                      armedClassName="canto-tone-rose border px-2.5 font-semibold"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </ConfirmActionButton>
                  )}
                </div>

                {/* Safe-Sync Protection Controls for Linked / Daily Boxes */}
                {isSelectedLinked && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busyBoxActionId === selectedPlaylist.id}
                      onClick={() => void handleDuplicateLocal(selectedPlaylist)}
                      title="把当前所有曲目复制成独立纯本地盒匣，不受外链刷新影响"
                      className="inline-flex h-7.5 flex-1 items-center justify-center gap-1 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2 text-[11px] text-[var(--canto-ink-secondary)] transition-colors hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)] disabled:opacity-45 whitespace-nowrap"
                    >
                      <CopyPlus className="h-3 w-3 shrink-0 text-[var(--canto-accent)]" />
                      <span>另存副本</span>
                    </button>
                    <ConfirmActionButton
                      onConfirm={() => handleDetachSource(selectedPlaylist)}
                      confirmLabel="确认解绑"
                      title="保留全部曲目，断开来源链接转为纯本地盒匣"
                      ariaLabel="解除外链绑定"
                      disabled={busyBoxActionId === selectedPlaylist.id}
                      className="inline-flex h-7.5 flex-1 items-center justify-center gap-1 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2 text-[11px] text-[var(--canto-ink-secondary)] transition-colors hover:border-amber-400/60 hover:text-[var(--canto-ink)] whitespace-nowrap"
                      armedClassName="border-amber-400/70 bg-amber-500/15 text-amber-300 font-semibold"
                    >
                      <Unlink className="h-3 w-3 shrink-0" />
                      <span>解绑外链</span>
                    </ConfirmActionButton>
                    <ConfirmActionButton
                      onConfirm={() => handleRefreshPlaylist(selectedPlaylist, true)}
                      confirmLabel="覆盖重置"
                      title="丢弃本盒匣中手动加歌，完全按远端歌单重新覆盖"
                      ariaLabel="按远端原样重置"
                      disabled={refreshingId === selectedPlaylist.id}
                      className="inline-flex h-7.5 flex-1 items-center justify-center gap-1 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2 text-[11px] text-[var(--canto-ink-muted)] transition-colors hover:border-[var(--canto-on-air)]/60 hover:text-[var(--canto-on-air)] whitespace-nowrap"
                      armedClassName="canto-tone-rose border font-semibold"
                    >
                      <RotateCcw className="h-3 w-3 shrink-0" />
                      <span>重置原样</span>
                    </ConfirmActionButton>
                  </div>
                )}

                {/* Embedded Liner Playback Policy Deck */}
                <div className="space-y-1.5 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2.5 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-[var(--canto-ink-secondary)]">
                      无人点歌自动轮播
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (onToggleUseIdlePlaylist) {
                          onToggleUseIdlePlaylist();
                        } else {
                          void patchDesktopConfig(
                            (latest) => ({ use_idle_playlist: !latest.use_idle_playlist }),
                            { debounceMs: 0 },
                            snapshot.config,
                          ).catch(() => {});
                        }
                      }}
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

            {/* RIGHT GATEFOLD TRACK GALLERY PAGE (~68% Width, Virtualized Tri-Mode Curated Deck) */}
            <section className="relative z-10 flex min-h-0 flex-col p-4 sm:p-5 lg:col-span-8">
              {/* Search Filter + Locate Now-Playing Button + Tri-Mode View Switcher */}
              <div className="mb-3 flex shrink-0 flex-wrap items-center gap-2">
                <div className="relative min-w-[160px] flex-1">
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

                {/* Locate Currently Playing Track in SongBook */}
                {(() => {
                  const locateShortcut = getActionShortcutLabel(
                    snapshot.config,
                    "locate_now_playing",
                  );
                  return (
                    <button
                      type="button"
                      onClick={handleLocateButtonClick}
                      disabled={!playingLocation}
                      title={
                        playingLocation
                          ? `快速定位到正在播放的歌（${playingLocation.playlistName}${locateShortcut ? ` · ${locateShortcut}` : ""}）`
                          : `当前播放的曲目不在曲目册中${locateShortcut ? `（快捷键 ${locateShortcut}）` : ""}`
                      }
                      className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-[11px] font-medium transition-colors select-none ${
                        playingLocation
                          ? "border-[var(--canto-accent)]/55 bg-[var(--canto-accent-soft)] text-[var(--canto-ink)] hover:border-[var(--canto-accent)]"
                          : "cursor-not-allowed border-[var(--canto-hairline)] bg-[var(--canto-surface)] text-[var(--canto-ink-muted)] opacity-55"
                      }`}
                    >
                      <Crosshair className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
                      <span>定位当前</span>
                      {locateShortcut && (
                        <span className="canto-mono hidden text-[9.5px] opacity-65 sm:inline">
                          {locateShortcut}
                        </span>
                      )}
                    </button>
                  );
                })()}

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

              {/* Scrollable Virtualized Track Deck Body */}
              <div
                ref={scrollContainerRef}
                onScroll={handleDeckScroll}
                style={{ overflowAnchor: "none" }}
                className="min-h-0 flex-1 overflow-y-auto pr-1 [scrollbar-width:thin]"
              >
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
                ) : trackViewMode === "spines" && virtualSpines ? (
                  /* MODE 1: VIRTUALIZED PULL-OUT ARCHIVAL VINYL SPINES */
                  <div
                    className="relative w-full"
                    style={{ height: `${virtualSpines.totalHeight}px` }}
                  >
                    {virtualSpines.rows.map(({ item, idx, rowKey, topY, isHovered }) => {
                      const isNowPlaying =
                        playingLocation?.playlistId === selectedPlaylist.id &&
                        playingLocation?.itemId === item.id;
                      const isHighlighted =
                        highlightedItemKey === `${selectedPlaylist.id}:${item.id}`;
                      return (
                        <SpineTrackRow
                          key={rowKey}
                          playlistId={selectedPlaylist.id}
                          item={item}
                          idx={idx}
                          rowKey={rowKey}
                          topY={topY}
                          isHovered={isHovered}
                          isLinkedPlaylist={isSelectedLinked}
                          isNowPlaying={isNowPlaying}
                          isHighlighted={isHighlighted}
                          serverPort={snapshot.config.server_port}
                          onHoverEnter={handleSpineHoverEnter}
                          onHoverLeave={handleSpineHoverLeave}
                          onPointerDownDrag={startPointerDrag}
                          onPlayTrack={handlePlayTrack}
                        />
                      );
                    })}
                  </div>
                ) : trackViewMode === "grid" && virtualGrid ? (
                  /* MODE 2: VIRTUALIZED CONTACT-SHEET SQUARE VINYL JACKET WALL */
                  <div
                    className="relative w-full"
                    style={{ height: `${virtualGrid.totalHeight}px` }}
                  >
                    {virtualGrid.rows.map(({ rowIdx, topY, items }) => (
                      <div
                        key={`${selectedPlaylist.id}-grow-${rowIdx}`}
                        style={{
                          position: "absolute",
                          top: 0,
                          left: 0,
                          right: 0,
                          height: `${gridCardHeight}px`,
                          transform: `translate3d(0, ${topY}px, 0)`,
                          display: "grid",
                          gridTemplateColumns: `repeat(${gridCols}, minmax(0, 1fr))`,
                          gap: `${GRID_GAP}px`,
                        }}
                      >
                        {items.map(({ item, idx }) => {
                          const isNowPlaying =
                            playingLocation?.playlistId === selectedPlaylist.id &&
                            playingLocation?.itemId === item.id;
                          const isHighlighted =
                            highlightedItemKey === `${selectedPlaylist.id}:${item.id}`;
                          return (
                            <GridTrackCard
                              key={`${selectedPlaylist.id}-grid-${item.id}-${idx}`}
                              playlistId={selectedPlaylist.id}
                              item={item}
                              idx={idx}
                              serverPort={snapshot.config.server_port}
                              isLinkedPlaylist={isSelectedLinked}
                              isNowPlaying={isNowPlaying}
                              isHighlighted={isHighlighted}
                              onPointerDownDrag={startPointerDrag}
                              onPlayTrack={handlePlayTrack}
                            />
                          );
                        })}
                      </div>
                    ))}
                  </div>
                ) : virtualList ? (
                  /* MODE 3: VIRTUALIZED HIGH-DENSITY COMPACT ARCHIVAL INDEX */
                  <div
                    className="relative w-full"
                    style={{ height: `${virtualList.totalHeight}px` }}
                  >
                    {virtualList.rows.map(({ item, idx, topY }) => {
                      const isNowPlaying =
                        playingLocation?.playlistId === selectedPlaylist.id &&
                        playingLocation?.itemId === item.id;
                      const isHighlighted =
                        highlightedItemKey === `${selectedPlaylist.id}:${item.id}`;
                      return (
                        <CompactTrackRow
                          key={`${selectedPlaylist.id}-list-${item.id}-${idx}`}
                          playlistId={selectedPlaylist.id}
                          item={item}
                          idx={idx}
                          topY={topY}
                          serverPort={snapshot.config.server_port}
                          isLinkedPlaylist={isSelectedLinked}
                          isNowPlaying={isNowPlaying}
                          isHighlighted={isHighlighted}
                          onPointerDownDrag={startPointerDrag}
                          onPlayTrack={handlePlayTrack}
                        />
                      );
                    })}
                  </div>
                ) : null}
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

function arePlaylistsPropsEqual(
  prev: PlaylistsPanelProps,
  next: PlaylistsPanelProps,
): boolean {
  if (
    prev.onOpenRoomAuth !== next.onOpenRoomAuth ||
    prev.onLocateNowPlaying !== next.onLocateNowPlaying ||
    prev.onToggleUseIdlePlaylist !== next.onToggleUseIdlePlaylist ||
    prev.locateRequest !== next.locateRequest
  ) {
    return false;
  }
  const ps = prev.snapshot;
  const ns = next.snapshot;
  if (ps === ns) return true;
  return (
    ps.saved_playlists === ns.saved_playlists &&
    ps.active_playlist_id === ns.active_playlist_id &&
    ps.config.server_port === ns.config.server_port &&
    ps.config.play_order_mode === ns.config.play_order_mode &&
    ps.config.use_idle_playlist === ns.config.use_idle_playlist &&
    ps.now_playing?.item === ns.now_playing?.item
  );
}

export const PlaylistsPanel = React.memo(PlaylistsPanelInner, arePlaylistsPropsEqual);
PlaylistsPanel.displayName = "PlaylistsPanel";
