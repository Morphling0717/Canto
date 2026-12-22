import React, { useRef } from "react";
import {
  ArrowUpRight,
  BookmarkPlus,
  Check,
  Disc3,
  Film,
  ListPlus,
  Music2,
  Play,
  Radio,
} from "lucide-react";
import { derivePosterGradient } from "../../theme/stageTheme";
import {
  formatTime,
  providerBadge,
  type MediaInfo,
  type PlaybackMode,
  type SavedPlaylist,
} from "../../types";
import { useCoverColors } from "../../utils/coverColor";
import { CoverImage } from "../CoverImage";

interface AuditionPlatterDeckProps {
  media: MediaInfo | null;
  index: number;
  total: number;
  serverPort: number;
  queueLength: number;
  globalVideoEnabled: boolean;
  playlists: SavedPlaylist[];
  archivePlaylistId: string;
  onChangeArchivePlaylistId: (id: string) => void;
  draggingMedia: MediaInfo | null;
  hoverDropZone?: "play" | "queue" | "archive" | null;
  lastActionNotice: { kind: "play" | "queue" | "archive"; text: string } | null;
  onLaunchOnAir: (item: MediaInfo, mode: PlaybackMode, coverEl?: HTMLElement | null) => void;
  onInsertQueue: (item: MediaInfo) => void;
  onArchiveToFolio: (item: MediaInfo) => void;
  onNavigateStage?: () => void;
}

/**
 * Right-Wing『实时黑胶试听唱盘 & 播控投送控制台 · Live Audition Platter Deck』
 * - Extracts live OKLab cover ambient halo behind the turntable
 * - Audio renders a physical square vinyl jacket + spinning grooved vinyl disc + tonearm silhouette
 * - Bilibili BV video morphs into a 16:9 Cinema Film-Frame monitor with sprocket perforations
 * - Hosts 3 sculptural broadcast launch controls that also act as direct drag-and-drop targets
 */
export const AuditionPlatterDeck: React.FC<AuditionPlatterDeckProps> = ({
  media,
  index,
  total,
  serverPort,
  queueLength,
  playlists,
  archivePlaylistId,
  onChangeArchivePlaylistId,
  draggingMedia,
  hoverDropZone = null,
  lastActionNotice,
  onLaunchOnAir,
  onInsertQueue,
  onArchiveToFolio,
  onNavigateStage,
}) => {
  const coverRef = useRef<HTMLDivElement | null>(null);
  const dropTarget = draggingMedia ? hoverDropZone : null;
  const palette = useCoverColors(media?.cover.url, Boolean(media?.cover.url), serverPort);

  const itemKey = media ? `${media.meta.provider}-${media.meta.identifier}` : "empty";
  const isVideo = media?.media_kind === "video";
  const badge = media ? providerBadge(media.meta.provider) : null;
  const nextQueuePos = String(queueLength + 1).padStart(2, "0");

  if (!media) {
    return (
      <div className="canto-glass-sheet flex h-full min-h-[440px] flex-col items-center justify-center rounded-2xl p-8 text-center">
        <div className="flex h-16 w-16 items-center justify-center rounded-full border border-[var(--canto-hairline-strong)] bg-[var(--canto-surface)] text-[var(--canto-ink-muted)]">
          <Disc3 className="h-7 w-7 opacity-60" />
        </div>
        <div className="canto-serif mt-4 text-lg font-medium text-[var(--canto-ink)]">
          试听唱盘待命中
        </div>
        <p className="mt-1 text-xs text-[var(--canto-ink-muted)]">
          在左侧翻阅任意唱片或按 ↑ ↓ 方向键，即可放上唱盘端详与投送
        </p>
      </div>
    );
  }

  return (
    <div className="canto-glass-sheet relative flex h-full min-h-0 flex-col justify-between overflow-y-auto rounded-2xl p-4 sm:p-5 [@media(max-height:740px)]:p-3.5 select-none">
      {/* Live Dynamic OKLab Cover Ambient Spotlight behind the Turntable */}
      <div
        aria-hidden="true"
        style={{
          background: palette?.primary
            ? `radial-gradient(75% 65% at 48% 30%, ${palette.primary}38 0%, ${
                palette.secondary || palette.primary
              }14 48%, transparent 76%)`
            : "radial-gradient(70% 60% at 48% 30%, var(--canto-accent-soft) 0%, transparent 72%)",
        }}
        className="pointer-events-none absolute inset-0 transition-all duration-500"
      />

      {/* Top Precision Telemetry Bar */}
      <div className="relative z-10 flex items-center justify-between gap-2">
        <div className="canto-mono flex items-center gap-2 text-[10px] tracking-[0.18em] text-[var(--canto-ink-muted)]">
          <span className="canto-led-active h-1.5 w-1.5 rounded-full" />
          <span>{isVideo ? "SCREENING FRAME" : "AUDITION PLATTER"}</span>
          <span className="opacity-45">·</span>
          <span className="text-[var(--canto-ink-secondary)]">
            {String(index + 1).padStart(2, "0")} / {String(total).padStart(2, "0")}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {badge && (
            <span
              className={`canto-mono rounded border px-1.5 py-0.5 text-[9px] font-semibold ${badge.color}`}
            >
              {badge.label}
            </span>
          )}
          {media.duration_secs ? (
            <span className="canto-mono text-[11px] text-[var(--canto-ink-secondary)]">
              {formatTime(media.duration_secs)}
            </span>
          ) : null}
        </div>
      </div>

      {/* CENTER HERO: Physical Vinyl Turntable OR 16:9 Cinema Film-Frame (also Drop-to-Play Zone) */}
      <div
        data-platter-drop-zone="play"
        className={`relative z-10 my-2 flex min-h-0 flex-1 flex-col items-center justify-center rounded-2xl border border-transparent px-2 py-2 transition-all duration-200 lg:my-4 lg:py-4 ${
          dropTarget === "play"
            ? "canto-drop-zone-active border-dashed"
            : draggingMedia
            ? "border-dashed border-[var(--canto-hairline-strong)] bg-[var(--canto-surface)]"
            : ""
        }`}
      >
        {draggingMedia && (
          <div className="canto-mono mb-3 rounded-full bg-[var(--canto-cta-bg)] px-3 py-1 text-[10px] font-semibold tracking-[0.12em] text-[var(--canto-cta-ink)] shadow-md">
            {dropTarget === "play" ? "松手立即推上主舞台播控" : "拖放至唱盘：立即插播"}
          </div>
        )}

        {isVideo ? (
          /* Bilibili BV 16:9 Cinema Film-Frame Monitor */
          <div
            key={itemKey}
            className="canto-platter-swap relative w-full max-w-[330px] overflow-hidden rounded-xl border border-white/20 bg-[#080a0d] shadow-[0_24px_56px_rgba(0,0,0,0.48)]"
          >
            {/* Top Film Sprocket Strip */}
            <div className="flex h-5 items-center justify-between border-b border-white/10 bg-[#0c0e13] px-2.5">
              <div className="canto-film-sprockets-x h-3 w-24 opacity-80" />
              <span className="canto-mono text-[8px] font-semibold tracking-[0.2em] text-[var(--canto-accent)]">
                16:9 BV FILM
              </span>
              <div className="canto-film-sprockets-x h-3 w-24 opacity-80" />
            </div>

            <div
              ref={coverRef}
              className="relative aspect-video w-full overflow-hidden"
              style={{ background: derivePosterGradient(media.title) }}
            >
              <CoverImage
                src={media.cover.url}
                alt={media.title}
                serverPort={serverPort}
                className="h-full w-full object-cover"
                fallback={
                  <div className="flex h-full w-full items-center justify-center text-white/60">
                    <Film className="h-10 w-10" />
                  </div>
                }
              />
              {/* Lens Viewfinder Corner Ticks */}
              <span className="pointer-events-none absolute left-2.5 top-2.5 h-3 w-3 border-l border-t border-white/60" />
              <span className="pointer-events-none absolute right-2.5 top-2.5 h-3 w-3 border-r border-t border-white/60" />
              <span className="pointer-events-none absolute bottom-2.5 left-2.5 h-3 w-3 border-b border-l border-white/60" />
              <span className="pointer-events-none absolute bottom-2.5 right-2.5 h-3 w-3 border-b border-r border-white/60" />
            </div>

            {/* Bottom Film Sprocket Strip */}
            <div className="flex h-4 items-center justify-center border-t border-white/10 bg-[#0c0e13] px-3">
              <div className="canto-film-sprockets-x h-2.5 w-full opacity-55" />
            </div>
          </div>
        ) : (
          /* Physical Square Vinyl Jacket + Peeking Spinning Grooved Vinyl Disc + Precision Tonearm */
          <div key={itemKey} className="relative flex items-center justify-center py-1 pr-14 sm:pr-16">
            {/* Spinning Grooved Vinyl Disc emerging from right of jacket */}
            <div
              aria-hidden="true"
              className="canto-disc-slide pointer-events-none absolute right-0 top-1/2 h-[142px] w-[142px] rounded-full border border-white/15 bg-[#0e1014] shadow-[0_18px_40px_rgba(0,0,0,0.52)] [@media(min-height:760px)]:h-[176px] [@media(min-height:760px)]:w-[176px] sm:[@media(min-height:820px)]:h-[192px] sm:[@media(min-height:820px)]:w-[192px]"
            >
              <div
                className="canto-vinyl-spin relative h-full w-full rounded-full"
                style={{
                  backgroundImage:
                    "repeating-radial-gradient(circle at center, rgba(255,255,255,0.085) 0px, rgba(255,255,255,0.085) 1px, transparent 1.6px, transparent 4.5px), conic-gradient(from 30deg, rgba(255,255,255,0.12) 0deg, transparent 45deg, transparent 170deg, rgba(255,255,255,0.1) 210deg, transparent 260deg)",
                }}
              >
                {/* Center Record Label mirroring the album cover */}
                <div className="absolute left-1/2 top-1/2 h-[62px] w-[62px] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-full border-2 border-white/25 bg-[var(--canto-bg-elevated)] shadow-inner">
                  <CoverImage
                    src={media.cover.url}
                    alt=""
                    serverPort={serverPort}
                    className="h-full w-full object-cover"
                    fallback={null}
                  />
                  <span className="absolute left-1/2 top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/50 bg-[#090b0e]" />
                </div>
              </div>
            </div>

            {/* Subtle Metallic Precision Tonearm Silhouette */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -right-2 -top-1 z-20 flex flex-col items-center opacity-60"
            >
              <span className="h-3.5 w-3.5 rounded-full border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] shadow" />
              <span
                style={{ transform: "rotate(22deg)", transformOrigin: "top center" }}
                className="-mt-1 h-20 w-[2px] rounded-full bg-gradient-to-b from-[var(--canto-ink-secondary)] to-transparent"
              />
            </div>

            {/* Monumental Square Album Jacket */}
            <div
              ref={coverRef}
              className="canto-platter-swap relative z-10 h-[152px] w-[152px] overflow-hidden rounded-xl border border-white/20 shadow-[0_24px_54px_rgba(0,0,0,0.46)] [@media(min-height:760px)]:h-[188px] [@media(min-height:760px)]:w-[188px] sm:[@media(min-height:820px)]:h-[206px] sm:[@media(min-height:820px)]:w-[206px]"
              style={{ background: derivePosterGradient(media.title + index) }}
            >
              <CoverImage
                src={media.cover.url}
                alt={media.title}
                serverPort={serverPort}
                className="h-full w-full object-cover"
                fallback={
                  <div className="flex h-full w-full items-center justify-center text-white/60">
                    <Music2 className="h-12 w-12" />
                  </div>
                }
              />
              {/* Acrylic Specular Edge Reflection */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-gradient-to-br from-white/18 via-transparent to-black/25"
              />
              <span className="canto-mono pointer-events-none absolute left-2 top-1.5 text-[9px] text-white/65">
                +
              </span>
              <span className="canto-mono pointer-events-none absolute bottom-1.5 right-2 text-[9px] text-white/65">
                +
              </span>
            </div>
          </div>
        )}

        {/* Editorial Track Title & Artist */}
        <div className="mt-3 w-full max-w-[360px] text-center [@media(min-height:760px)]:mt-5">
          <h2 className="canto-serif line-clamp-2 text-xl font-semibold leading-snug text-[var(--canto-ink)] sm:text-2xl">
            {media.title}
          </h2>
          <div className="mt-1.5 flex flex-wrap items-center justify-center gap-1.5 text-xs text-[var(--canto-ink-secondary)]">
            <span className="truncate font-medium">{media.artist || "未知歌手"}</span>
            {media.album && (
              <>
                <span className="opacity-35">·</span>
                <span className="max-w-[180px] truncate text-[var(--canto-ink-muted)]">
                  {media.album}
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* BOTTOM: 3 Sculptural Broadcast Launchers + Direct Drag Targets */}
      <div className="relative z-10 shrink-0 space-y-2 border-t border-[var(--canto-hairline)] pt-3 [@media(min-height:760px)]:space-y-2.5 [@media(min-height:760px)]:pt-4">
        {/* Action Feedback Banner */}
        {lastActionNotice && (
          <div className="animate-toast-in flex items-center justify-between gap-2 rounded-xl border border-[var(--canto-accent)]/45 bg-[var(--canto-accent-soft)] px-3 py-1.5 text-[11px] font-medium text-[var(--canto-ink)]">
            <span className="inline-flex items-center gap-1.5 truncate">
              <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              <span className="truncate">{lastActionNotice.text}</span>
            </span>
            {lastActionNotice.kind === "play" && onNavigateStage && (
              <button
                type="button"
                onClick={onNavigateStage}
                className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-[var(--canto-cta-bg)] px-2.5 py-0.5 text-[10px] font-semibold text-[var(--canto-cta-ink)]"
              >
                去台前 <ArrowUpRight className="h-2.5 w-2.5" />
              </button>
            )}
          </div>
        )}

        {/* Primary Launch Row: On-Air Play (splits for BV video) */}
        {isVideo ? (
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onLaunchOnAir(media, "video_stage", coverRef.current)}
              className="inline-flex h-11 items-center justify-center gap-1.5 rounded-xl bg-[var(--canto-cta-bg)] px-3 text-xs font-semibold text-[var(--canto-cta-ink)] shadow-lg transition-transform hover:scale-[1.02] active:scale-[0.98]"
            >
              <Film className="h-4 w-4" />
              <span>推上 16:9 银幕</span>
            </button>
            <button
              type="button"
              onClick={() => onLaunchOnAir(media, "audio_only", coverRef.current)}
              className="inline-flex h-11 items-center justify-center gap-1.5 rounded-xl border border-[var(--canto-accent)]/60 bg-[var(--canto-accent-soft)] px-3 text-xs font-semibold text-[var(--canto-ink)] transition-all hover:border-[var(--canto-accent)] active:scale-[0.98]"
            >
              <Play className="h-3.5 w-3.5 fill-current text-[var(--canto-accent)]" />
              <span>仅推纯音频轨</span>
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => onLaunchOnAir(media, "audio_only", coverRef.current)}
            className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[var(--canto-cta-bg)] px-4 text-xs font-semibold text-[var(--canto-cta-ink)] shadow-lg transition-transform hover:scale-[1.015] active:scale-[0.985]"
          >
            <Radio className="h-4 w-4" />
            <span>推上主舞台 · 立即插播</span>
            <span className="canto-mono rounded bg-black/15 px-1.5 py-0.5 text-[9px] opacity-75">
              SHIFT+↵
            </span>
          </button>
        )}

        {/* Secondary Hardware Split: Queue Insert Drop-Zone + Archive-to-Any-Folio Drop-Zone */}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <button
            type="button"
            data-platter-drop-zone="queue"
            onClick={() => onInsertQueue(media)}
            className={`inline-flex h-10 items-center justify-between gap-2 rounded-xl border border-[var(--canto-hairline-strong)] bg-[var(--canto-surface)] px-3.5 text-xs font-medium text-[var(--canto-ink)] transition-all hover:border-[var(--canto-accent)] ${
              dropTarget === "queue" ? "canto-drop-zone-active" : ""
            }`}
          >
            <span className="inline-flex items-center gap-1.5">
              <ListPlus className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
              <span>{dropTarget === "queue" ? "松手入队" : "滑入待播匣"}</span>
            </span>
            <span className="canto-mono text-[10px] text-[var(--canto-ink-muted)]">
              #{nextQueuePos} · Q
            </span>
          </button>

          <div
            data-platter-drop-zone="archive"
            className={`flex h-10 items-center overflow-hidden rounded-xl border border-[var(--canto-hairline-strong)] bg-[var(--canto-surface)] transition-all hover:border-[var(--canto-accent)] ${
              dropTarget === "archive" ? "canto-drop-zone-active" : ""
            }`}
          >
            <button
              type="button"
              onClick={() => onArchiveToFolio(media)}
              title="收藏到右侧选定的曲目册 (快捷键 S)"
              className="inline-flex h-full shrink-0 items-center gap-1.5 px-3 text-xs font-medium text-[var(--canto-ink)] transition-colors hover:bg-[var(--canto-surface-hover)]"
            >
              <BookmarkPlus className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
              <span>{dropTarget === "archive" ? "松手归档" : "收藏"}</span>
            </button>
            <span className="h-4 w-[1px] bg-[var(--canto-hairline)]" />
            <select
              value={archivePlaylistId}
              onChange={(e) => onChangeArchivePlaylistId(e.target.value)}
              aria-label="选择收藏目标曲目册"
              className="h-full min-w-0 flex-1 truncate bg-transparent px-2 text-[11px] text-[var(--canto-ink-secondary)] outline-none"
            >
              {playlists.map((pl) => (
                <option
                  key={pl.id}
                  value={pl.id}
                  className="bg-[var(--canto-bg-elevated)] text-[var(--canto-ink)]"
                >
                  {pl.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* DJ Keyboard Shortcuts Telemetry Footer */}
        <div className="canto-mono flex flex-wrap items-center justify-between gap-2 pt-1 text-[9px] tracking-[0.12em] text-[var(--canto-ink-muted)]">
          <span>↑↓ 翻匣 · 双击/拖拽投送唱盘</span>
          <span>/ 聚焦检索 · Q 入队 · S 归档</span>
        </div>
      </div>
    </div>
  );
};
