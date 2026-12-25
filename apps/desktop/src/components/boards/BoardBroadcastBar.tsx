import React from "react";
import { Film, Music2 } from "lucide-react";
import { CoverImage } from "../CoverImage";
import { formatTime, getPriorityBadge, type QueueItem } from "../../types";
import { OverflowAutoScroller } from "../danmaku/platform/primitives/OverflowAutoScroller";
import { CantoPlaqueSurface } from "../theme/CantoPlaqueSurface";
import { BoardFxCanvas } from "./BoardFxCanvas";
import {
  BoardMarqueeStrip,
  BoardSongTitle,
  getAdaptiveBadgeProps,
  hexToRgba,
  type SongBoardProps,
} from "./boardTypes";

const CONVEYOR_EDGE_MASK =
  "linear-gradient(90deg, transparent 0%, #000 14px, #000 calc(100% - 14px), transparent 100%)";

/**
 * BRD-04 · 演播底栏带 (`board_layout === "broadcast_bar"`)
 * Ultra-slim horizontal broadcast/gaming lower-third dock — 100% ZERO TRUNCATION:
 * - Left 360° SVG circular progress ring hugging album cover
 * - Center clean multi-lane readout: compact badge/title meta lane, full-width auto-scrolling
 *   song+artist lane, auto-scrolling embedded lyric+translation lane
 * - Full-text horizontal queue conveyor (zero `max-w` / `truncate` on queue pills!)
 * - Right Canvas 2D micro-waveform + timecode + bottom progress lip
 */
export const BoardBroadcastBar: React.FC<SongBoardProps> = ({
  status,
  nowPlaying,
  queue,
  overlay,
  resolvedCfg,
  tokens,
  coverPalette,
  coverAmbientEnabled,
  resolvedCoverUrl,
  badge,
  requesterName,
  boardTitle,
  marqueeText,
  showMarquee,
  marqueeSpeed,
  marqueeFontSize,
  showEmbeddedLyrics,
  queueAutoScroll,
  animOn,
  showFxCanvas,
  cardWidth,
  resolveCoverRadius,
  pct,
  fsTitle,
  fsSong,
  fsMeta,
  fsQueue,
  fsLyric,
  boardTextStyle,
  isLiveObs,
  demoClockLoop,
  serverPort,
  audioRef,
}) => {
  const isPlaying = status === "playing";
  const barWidth = Math.max(cardWidth, 480);
  const primaryGlow = tokens.accent;
  const secondaryGlow = tokens.secondary;

  const hasLyrics = Boolean(showEmbeddedLyrics && nowPlaying?.lyric_now?.now.text);
  const maxVisible = Math.max(1, overlay.max_visible_queue || 5);
  const showQueueStrip = overlay.show_queue && queue.length > 0;
  const shouldScrollHorizontal = animOn && queueAutoScroll && queue.length > 1;
  const conveyorItems = shouldScrollHorizontal ? queue : queue.slice(0, maxVisible);
  const conveyorDuration = Math.max(14, queue.length * 5.2);
  const isTrans = tokens.isTransparent;
  const padX = Math.round(16 * resolvedCfg.card_padding);
  const padY = Math.round(11 * resolvedCfg.card_padding);

  const barRingPx = Math.round(60 * resolvedCfg.cover_scale);
  const barCoverPx = Math.round(48 * resolvedCfg.cover_scale);
  const barCoverRadius = resolveCoverRadius("50%");
  const ringR = 27;
  const ringC = 2 * Math.PI * ringR;
  const ringOffset = ringC * (1 - Math.max(0, Math.min(100, pct)) / 100);

  const renderQueuePill = (item: QueueItem, idx: number, keyPrefix: string) => {
    const isNext = idx === 0;
    const prio = getPriorityBadge(item.priority, item.sc_price_cny, item.requester);
    const pa = prio ? getAdaptiveBadgeProps(prio.className, tokens, primaryGlow) : null;
    return (
      <span
        key={`${keyPrefix}-${item.id}-${idx}`}
        className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5"
        style={{
          fontSize: fsQueue(11.5),
          borderColor: isNext ? tokens.innerCardBorderStrong : tokens.innerCardBorder,
          backgroundColor: isNext ? tokens.innerCardBgStrong : tokens.innerCardBg,
        }}
      >
        <span
          className="canto-mono shrink-0 font-bold"
          style={{ color: isNext ? primaryGlow : tokens.textMuted, fontSize: fsQueue(10.5) }}
        >
          {String(idx + 1).padStart(2, "0")}
        </span>
        {item.playback_mode === "video_stage" && (
          <Film className="h-3 w-3 shrink-0" style={{ color: secondaryGlow }} />
        )}
        {prio && pa && (
          <span
            className={`shrink-0 rounded-full border px-1.5 py-0 text-[10.5px] font-bold ${pa.className}`}
            style={pa.style}
          >
            {prio.shortLabel}
          </span>
        )}
        <span
          className="shrink-0"
          style={{
            color: tokens.textPrimary,
            fontWeight: isNext ? Math.min(900, resolvedCfg.font_weight + 100) : resolvedCfg.font_weight,
          }}
        >
          {item.media.title}
        </span>
        {overlay.show_requester && item.requester.name.trim() && (
          <span
            className="shrink-0"
            style={{ fontSize: fsQueue(10.5), color: tokens.textMuted }}
          >
            · {item.requester.name}
          </span>
        )}
      </span>
    );
  };

  const renderConveyorRow = (compactInline: boolean) => (
    <div
      className={`flex items-center gap-2 overflow-hidden ${
        compactInline ? "mt-1.5" : "mt-2 border-t pt-1.5"
      }`}
      style={!compactInline ? { borderColor: tokens.dividerColor } : undefined}
    >
      <span
        className="canto-mono shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-bold tracking-wider"
        style={{
          borderColor: hexToRgba(primaryGlow, 0.42),
          backgroundColor: hexToRgba(primaryGlow, 0.14),
          color: primaryGlow,
        }}
      >
        NEXT {queue.length}
      </span>
      <div
        className="min-w-0 flex-1 overflow-hidden"
        style={
          shouldScrollHorizontal
            ? {
                maskImage: CONVEYOR_EDGE_MASK,
                WebkitMaskImage: CONVEYOR_EDGE_MASK,
              }
            : undefined
        }
      >
        {shouldScrollHorizontal ? (
          <div
            className="firefly-marquee-track gap-2"
            style={{ animationDuration: `${conveyorDuration}s` }}
          >
            <div className="flex shrink-0 items-center gap-2 pr-4">
              {conveyorItems.map((item, idx) => renderQueuePill(item, idx, "a"))}
            </div>
            <div className="flex shrink-0 items-center gap-2 pr-4" aria-hidden="true">
              {conveyorItems.map((item, idx) => renderQueuePill(item, idx, "b"))}
            </div>
          </div>
        ) : (
          <OverflowAutoScroller axis="x" disabled={!animOn} className="w-full">
            <div className="flex items-center gap-1.5">
              {conveyorItems.map((item, idx) => renderQueuePill(item, idx, "s"))}
            </div>
          </OverflowAutoScroller>
        )}
      </div>
    </div>
  );

  const providerAdaptive = badge ? getAdaptiveBadgeProps(badge.color, tokens, primaryGlow) : null;
  const hasTopMetaLane =
    (resolvedCfg.show_board_header && Boolean(boardTitle)) ||
    (resolvedCfg.show_badges && Boolean(badge && providerAdaptive)) ||
    (resolvedCfg.show_badges && overlay.show_requester && Boolean(nowPlaying && requesterName));
  const fullTrackHeading = nowPlaying
    ? nowPlaying.item.media.artist
      ? `${nowPlaying.item.media.title}  ·  ${nowPlaying.item.media.artist}`
      : nowPlaying.item.media.title
    : "等待弹幕点歌中...";

  return (
    <div
      className="relative select-none"
      style={{
        width: `${barWidth}px`,
        ...boardTextStyle,
      }}
    >
      <CantoPlaqueSurface
        mode="board"
        layoutId={resolvedCfg.board_layout}
        orientation="ribbon"
        theme={resolvedCfg.theme}
        accentColor={primaryGlow}
        secondaryColor={secondaryGlow}
        bgColor={resolvedCfg.bg_color}
        frameBorderColor={resolvedCfg.frame_border_color}
        cornerRadius={resolvedCfg.corner_radius}
        colorMode={resolvedCfg.color_mode}
        coverPalette={coverPalette}
        bgOpacity={resolvedCfg.bg_opacity}
        textOpacity={resolvedCfg.text_opacity}
        showStageFrame={resolvedCfg.show_stage_frame}
        frameOpacity={resolvedCfg.frame_opacity}
        showOrnaments={resolvedCfg.show_ornaments}
        ornamentScale={resolvedCfg.ornament_scale}
        ambientMotionEnabled={resolvedCfg.ambient_motion_enabled}
        ornamentHueSync={resolvedCfg.ornament_hue_sync}
        cardPadding={resolvedCfg.card_padding}
        paddingCss={`${padY}px ${padX}px ${padY + 2}px`}
        enableAnimations={animOn}
        isLiveObs={isLiveObs}
      >
        {!isTrans && coverAmbientEnabled && coverPalette && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -left-8 top-0 h-28 w-44 rounded-full opacity-22 blur-3xl transition-colors duration-700"
            style={{ backgroundColor: coverPalette.primary }}
          />
        )}

        {/* Primary Horizontal Row */}
        <div
          key={nowPlaying?.item.id ?? "idle"}
          className={`relative flex items-center gap-3.5 ${animOn ? "animate-track-enter" : ""}`}
        >
          {/* Circular Cover Wrapped in 360° SVG Progress Ring */}
          {resolvedCfg.show_cover && (
            <div
              className="relative flex shrink-0 items-center justify-center"
              style={{ width: `${barRingPx}px`, height: `${barRingPx}px` }}
            >
              <svg
                viewBox="0 0 60 60"
                className="pointer-events-none absolute inset-0 h-full w-full -rotate-90"
                aria-hidden="true"
              >
                <circle
                  cx="30"
                  cy="30"
                  r={ringR}
                  fill="none"
                  stroke={tokens.isLight ? "rgba(42,33,25,0.16)" : "rgba(255,255,255,0.16)"}
                  strokeWidth="2.5"
                />
                {nowPlaying && (
                  <circle
                    cx="30"
                    cy="30"
                    r={ringR}
                    fill="none"
                    stroke={primaryGlow}
                    strokeWidth="2.6"
                    strokeLinecap="round"
                    strokeDasharray={ringC}
                    strokeDashoffset={ringOffset}
                    className="transition-[stroke-dashoffset] duration-300"
                  />
                )}
              </svg>
              <div
                className="overflow-hidden border"
                style={{
                  width: `${barCoverPx}px`,
                  height: `${barCoverPx}px`,
                  borderRadius: barCoverRadius,
                  borderColor: tokens.innerCardBorderStrong,
                  backgroundColor: tokens.isLight ? "rgba(0,0,0,0.06)" : "rgba(15,23,42,0.85)",
                }}
              >
                <CoverImage
                  src={resolvedCoverUrl}
                  alt={nowPlaying?.item.media.title || ""}
                  className="h-full w-full object-cover"
                  serverPort={serverPort}
                  fallback={
                    <div
                      className="flex h-full w-full items-center justify-center"
                      style={{ color: tokens.textMuted }}
                    >
                      <Music2 className="h-5 w-5" />
                    </div>
                  }
                />
              </div>
              <span
                className={`absolute bottom-0.5 right-0.5 h-2.5 w-2.5 rounded-full border ${
                  isPlaying && animOn ? "animate-pulse" : ""
                }`}
                style={{
                  borderColor: tokens.isLight ? "#f6f0e3" : "#0a0e18",
                  backgroundColor: isPlaying ? primaryGlow : tokens.textMuted,
                  boxShadow: isPlaying && !isLiveObs ? `0 0 8px ${primaryGlow}` : undefined,
                }}
              />
            </div>
          )}

          {/* Center Multi-Lane Zero-Truncation Readout */}
          <div className="min-w-0 flex-1 overflow-hidden">
            {resolvedCfg.show_now_playing && hasTopMetaLane && (
              <OverflowAutoScroller axis="x" disabled={!animOn} className="mb-1 w-full">
                <div className="inline-flex items-center gap-1.5">
                  {resolvedCfg.show_board_header && boardTitle && (
                    <span
                      className="shrink-0 whitespace-nowrap rounded-md border px-2 py-0.5 font-bold tracking-wide"
                      style={{
                        borderColor: hexToRgba(primaryGlow, 0.38),
                        backgroundColor: hexToRgba(primaryGlow, 0.14),
                        color: primaryGlow,
                        fontSize: fsTitle(10.5),
                      }}
                    >
                      {boardTitle}
                    </span>
                  )}
                  {resolvedCfg.show_badges && badge && providerAdaptive && (
                    <span
                      className={`shrink-0 whitespace-nowrap rounded border px-1.5 py-0.5 font-medium ${providerAdaptive.className}`}
                      style={{ fontSize: fsMeta(10.5), ...providerAdaptive.style }}
                    >
                      {badge.label}
                    </span>
                  )}
                  {resolvedCfg.show_badges &&
                    overlay.show_requester &&
                    nowPlaying &&
                    requesterName && (
                      <span
                        className="shrink-0 whitespace-nowrap rounded-full px-2 py-0.5"
                        style={{
                          fontSize: fsMeta(10.5),
                          backgroundColor: tokens.badgeNeutralBg,
                          color: tokens.badgeNeutralText,
                        }}
                      >
                        点播 · {requesterName}
                      </span>
                    )}
                </div>
              </OverflowAutoScroller>
            )}

            {resolvedCfg.show_now_playing && (
              <BoardSongTitle
                text={fullTrackHeading}
                animOn={animOn}
                style={{
                  fontSize: fsSong(16.5),
                  lineHeight: resolvedCfg.line_height,
                  fontWeight: Math.min(900, resolvedCfg.font_weight + 100),
                  color: tokens.textPrimary,
                }}
              />
            )}

            {hasLyrics && nowPlaying?.lyric_now ? (
              <OverflowAutoScroller
                axis="x"
                disabled={!animOn}
                className="mt-1 w-full"
                style={{ fontSize: fsLyric(13.5) }}
              >
                <span
                  className="font-semibold"
                  style={{
                    color: primaryGlow,
                    textShadow: tokens.isLight
                      ? undefined
                      : `0 0 10px ${hexToRgba(primaryGlow, 0.45)}`,
                  }}
                >
                  ♪ {nowPlaying.lyric_now.now.text}
                </span>
                {overlay.show_translation && nowPlaying.lyric_trans?.text && (
                  <span
                    className="ml-2.5"
                    style={{ fontSize: fsLyric(12), color: tokens.textMuted }}
                  >
                    · {nowPlaying.lyric_trans.text}
                  </span>
                )}
              </OverflowAutoScroller>
            ) : showQueueStrip ? (
              renderConveyorRow(true)
            ) : (
              <OverflowAutoScroller
                axis="x"
                disabled={!animOn}
                className="mt-1 w-full"
                style={{ fontSize: fsMeta(12), color: tokens.textMuted }}
              >
                <span>
                  {overlay.show_queue
                    ? "待播队列空置 · 发送「点歌 歌名」即刻加入"
                    : nowPlaying?.item.media.album || "歌匣 · 演播底栏带"}
                </span>
              </OverflowAutoScroller>
            )}
          </div>

          {/* Right: Live Canvas 2D Micro-Waveform + Timecode */}
          <div className="flex shrink-0 flex-col items-end gap-1">
            {showFxCanvas && (
              <div className="relative h-[22px] w-[76px] overflow-hidden">
                <BoardFxCanvas
                  mode="bar_wave"
                  primary={primaryGlow}
                  secondary={secondaryGlow}
                  isPlaying={isPlaying}
                  animOn={animOn}
                  demoClockLoop={demoClockLoop}
                  audioRef={audioRef}
                />
              </div>
            )}
            {nowPlaying && (
              <div
                className="canto-mono whitespace-nowrap"
                style={{ fontSize: fsMeta(11.5), color: tokens.textSecondary }}
              >
                {formatTime(nowPlaying.position_secs)} / {formatTime(nowPlaying.duration_secs)}
              </div>
            )}
          </div>
        </div>

        {/* Dedicated Slim Conveyor Strip when BOTH Lyrics AND Queue are active */}
        {hasLyrics && showQueueStrip && renderConveyorRow(false)}

        {/* Slim Command Ticker */}
        {showMarquee && marqueeText && (
          <BoardMarqueeStrip
            text={marqueeText}
            speedSecs={marqueeSpeed}
            fontSizePx={marqueeFontSize}
            className="mt-2 border-t pt-1.5"
            style={{ borderColor: tokens.dividerColor, color: tokens.textSecondary }}
            prefix={
              <span
                className="canto-mono shrink-0 text-[10px] font-bold tracking-widest"
                style={{ color: primaryGlow }}
              >
                LIVE ▸
              </span>
            }
          />
        )}

        {/* Bottom Razor-Sharp Progress Lip */}
        {resolvedCfg.show_progress && nowPlaying && (
          <div
            className="mt-2 h-[2.5px] w-full overflow-hidden rounded-full"
            style={{
              backgroundColor: tokens.isLight
                ? "rgba(42,33,25,0.12)"
                : "rgba(255,255,255,0.12)",
            }}
          >
            <div
              className="relative h-full transition-[width] duration-300"
              style={{
                width: `${pct}%`,
                backgroundImage: `linear-gradient(90deg, ${hexToRgba(primaryGlow, 0.6)}, ${primaryGlow}, ${secondaryGlow})`,
              }}
            />
          </div>
        )}
      </CantoPlaqueSurface>
    </div>
  );
};
