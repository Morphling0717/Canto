import React from "react";
import { Disc3, Film } from "lucide-react";
import { CoverImage } from "../CoverImage";
import { MiniSpectrumBars } from "../SpectrumStage";
import { formatTime, getPriorityBadge, type QueueItem } from "../../types";
import { CantoPlaqueSurface } from "../theme/CantoPlaqueSurface";
import { OverflowAutoScroller } from "../danmaku/platform/primitives/OverflowAutoScroller";
import {
  BoardMarqueeStrip,
  BoardQueueScroller,
  BoardSongTitle,
  formatVinylSideTrack,
  getAdaptiveBadgeProps,
  hexToRgba,
  type SongBoardProps,
} from "./boardTypes";

/**
 * BRD-03 · 双栏黑胶台 (`board_layout === "turntable_deck"`)
 * Asymmetrical dual-column Hi-Fi mechanical turntable console (148px spinning LP +
 * stationary specular cone + articulated S-curved metallic tonearm + A1/A2 sleeve rack).
 * Fully supports all 14 unified Canto surface themes, decoupled opacity, and 6 font scalers.
 */
export const BoardTurntable: React.FC<SongBoardProps> = ({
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
  cardWidth,
  fontScale,
  resolveCoverRadius,
  pct,
  fsTitle,
  fsSong,
  fsMeta,
  fsQueue,
  fsLyric,
  boardTextStyle,
  isLiveObs,
  serverPort,
  stageSource,
}) => {
  const isPlaying = status === "playing";
  const deckWidth = Math.max(cardWidth, 480);
  const brass = tokens.accent;
  const secondary = tokens.secondary;
  const glowColor = coverAmbientEnabled && coverPalette ? coverPalette.primary : brass;
  const hasLyrics = Boolean(showEmbeddedLyrics && nowPlaying?.lyric_now);
  const maxVisible = Math.max(1, overlay.max_visible_queue || 5);
  const estRowPx = Math.round(
    13.5 * fontScale * resolvedCfg.queue_font_scale * Math.max(1.25, resolvedCfg.line_height) +
      20 * resolvedCfg.card_padding,
  );
  const isTrans = tokens.isTransparent;
  const rightPad = Math.round(16 * resolvedCfg.card_padding);
  const lpDiscPx = Math.round(124 * resolvedCfg.cover_scale);
  const lpLabelPx = Math.round(lpDiscPx * 0.46);
  const lpColPx = Math.max(156, Math.round(lpDiscPx + 62));
  const lpLabelRadius = resolveCoverRadius("50%");

  const renderSleeveRow = (item: QueueItem, rankIdx: number, keyPrefix: string) => {
    const isNext = rankIdx === 0;
    const prio = getPriorityBadge(item.priority, item.sc_price_cny, item.requester);
    const pa = prio ? getAdaptiveBadgeProps(prio.className, tokens, brass) : null;
    return (
      <div
        key={`${keyPrefix}-${item.id}-${rankIdx}`}
        className="flex items-center gap-2 rounded-lg border px-2.5 py-1.5"
        style={{
          fontSize: fsQueue(13),
          backgroundColor: isNext ? tokens.innerCardBgStrong : tokens.innerCardBg,
          borderColor: isNext ? tokens.innerCardBorderStrong : tokens.innerCardBorder,
        }}
      >
        <span
          className="canto-mono shrink-0 rounded px-1 py-0.5 text-[10px] font-bold"
          style={{
            backgroundColor: isNext ? tokens.pillBg : tokens.badgeNeutralBg,
            color: isNext ? tokens.pillText : tokens.badgeNeutralText,
          }}
        >
          {formatVinylSideTrack(rankIdx)}
        </span>
        {item.playback_mode === "video_stage" && (
          <Film className="h-3.5 w-3.5 shrink-0" style={{ color: brass }} />
        )}
        {prio && pa && (
          <span
            className={`shrink-0 rounded border px-1 py-[1px] font-medium ${pa.className}`}
            style={{ fontSize: fsQueue(9.5), ...pa.style }}
          >
            {prio.shortLabel}
          </span>
        )}
        <OverflowAutoScroller
          axis="x"
          disabled={!animOn}
          className="min-w-0 flex-1"
          style={{
            color: isNext ? tokens.textPrimary : tokens.textSecondary,
            fontWeight: isNext ? Math.min(900, resolvedCfg.font_weight + 100) : undefined,
          }}
        >
          <span>{item.media.title}</span>
        </OverflowAutoScroller>
        {overlay.show_requester && item.requester.name.trim() && (
          <OverflowAutoScroller
            axis="x"
            disabled={!animOn}
            className="ml-auto max-w-[34%] shrink-0"
            style={{ fontSize: fsQueue(11), color: tokens.textMuted }}
          >
            <span>{item.requester.name}</span>
          </OverflowAutoScroller>
        )}
      </div>
    );
  };

  const providerAdaptive = badge ? getAdaptiveBadgeProps(badge.color, tokens, brass) : null;

  return (
    <div
      className="relative select-none"
      style={{
        width: `${deckWidth}px`,
        ...boardTextStyle,
      }}
    >
      <CantoPlaqueSurface
        mode="board"
        layoutId={resolvedCfg.board_layout}
        orientation="landscape"
        theme={resolvedCfg.theme}
        accentColor={brass}
        secondaryColor={secondary}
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
        paddingCss="0px"
        enableAnimations={animOn}
        isLiveObs={isLiveObs}
      >
        {!isTrans && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -left-16 -top-16 h-56 w-56 rounded-full opacity-18 blur-3xl transition-colors duration-700"
            style={{ backgroundColor: glowColor }}
          />
        )}

        {/* Main Asymmetrical Two-Column Turntable Console */}
        <div className="relative flex items-stretch">
          {/* LEFT COLUMN: Precision Mechanical Platter & Articulated S-Tonearm */}
          {resolvedCfg.show_cover && (
          <div
            className="relative flex shrink-0 flex-col items-center justify-between border-r px-3 py-3.5"
            style={{
              width: `${lpColPx}px`,
              borderColor: tokens.dividerColor,
              backgroundColor: isTrans
                ? "transparent"
                : tokens.isLight
                  ? `rgba(42, 33, 25, ${(0.05 * resolvedCfg.bg_opacity).toFixed(3)})`
                  : `rgba(0, 0, 0, ${(0.24 * resolvedCfg.bg_opacity).toFixed(3)})`,
            }}
          >
            {/* Stroboscope Speed & On-Air Telemetry */}
            <div className="flex w-full items-center justify-between text-[10px]">
              <span
                className="canto-mono inline-flex items-center gap-1.5 tracking-widest"
                style={{ color: tokens.textMuted }}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${isPlaying && animOn ? "animate-pulse" : ""}`}
                  style={{
                    backgroundColor: isPlaying ? brass : tokens.textMuted,
                    boxShadow: isPlaying && !isLiveObs ? `0 0 8px ${brass}` : undefined,
                  }}
                />
                33⅓ RPM
              </span>
              <span
                className="canto-mono rounded border px-1.5 py-[1px] text-[9px] font-semibold tracking-wider"
                style={{
                  borderColor: hexToRgba(brass, isPlaying ? 0.5 : 0.22),
                  color: isPlaying ? brass : tokens.textMuted,
                  backgroundColor: isPlaying ? hexToRgba(brass, 0.12) : "transparent",
                }}
              >
                {isPlaying ? "ON AIR" : "PARKED"}
              </span>
            </div>

            {/* Scaled Grooved LP Disc + Stationary Light Reflection + S-Tonearm */}
            <div
              className="relative my-2.5 flex items-center justify-start pl-1"
              style={{ width: `${lpDiscPx + 24}px`, height: `${lpDiscPx + 8}px` }}
            >
              <div
                className="relative rounded-full p-[3px]"
                style={{
                  width: `${lpDiscPx}px`,
                  height: `${lpDiscPx}px`,
                  background: `linear-gradient(145deg, ${hexToRgba(secondary, 0.32)}, rgba(20,14,10,0.95) 55%, ${hexToRgba(brass, 0.24)})`,
                  boxShadow: isLiveObs ? undefined : "0 6px 20px rgba(0,0,0,0.55)",
                }}
              >
                <div
                  className="canto-turntable-spin relative h-full w-full overflow-hidden rounded-full bg-[#0d0b0a]"
                  style={{
                    animationPlayState: isPlaying && animOn ? "running" : "paused",
                  }}
                >
                  <svg
                    viewBox="0 0 160 160"
                    className="pointer-events-none absolute inset-0 h-full w-full opacity-55"
                    aria-hidden="true"
                  >
                    {[72, 67, 62, 57, 52, 47, 42, 37].map((r) => (
                      <circle
                        key={r}
                        cx="80"
                        cy="80"
                        r={r}
                        fill="none"
                        stroke="rgba(255, 232, 204, 0.2)"
                        strokeWidth={r === 57 ? 0.9 : 0.5}
                      />
                    ))}
                  </svg>

                  <div
                    className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 overflow-hidden border-2 border-[#f5d6b2]/35 bg-[#1a1310]"
                    style={{
                      width: `${lpLabelPx}px`,
                      height: `${lpLabelPx}px`,
                      borderRadius: lpLabelRadius,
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
                          style={{ color: brass }}
                        >
                          <Disc3 className="h-8 w-8" />
                        </div>
                      }
                    />
                  </div>
                </div>

                {/* Stationary Diagonal Vinyl Specular Reflection Cone */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-[3px] rounded-full"
                  style={{
                    background:
                      "conic-gradient(from 32deg, rgba(255,244,230,0.22) 0deg, transparent 36deg, transparent 178deg, rgba(255,244,230,0.16) 208deg, transparent 248deg)",
                  }}
                />

                {/* Machined Center Spindle Pin */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute left-1/2 top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-[#140e0b] shadow"
                  style={{
                    backgroundImage: `linear-gradient(135deg, ${secondary}, ${brass})`,
                  }}
                />
              </div>

              {/* Articulated Metallic S-Curved Tonearm */}
              <svg
                viewBox="0 0 64 140"
                className="pointer-events-none absolute -right-1 -top-1 h-[142px] w-[62px] overflow-visible transition-transform duration-700 ease-out"
                style={{
                  transformOrigin: "44px 20px",
                  transform: isPlaying ? "rotate(22deg)" : "rotate(-3deg)",
                }}
                aria-hidden="true"
              >
                <circle
                  cx="44"
                  cy="20"
                  r="11"
                  fill={tokens.isLight ? "#44362a" : "#261d18"}
                  stroke={hexToRgba(secondary, 0.55)}
                  strokeWidth="1.4"
                />
                <circle cx="44" cy="20" r="5" fill={brass} opacity="0.9" />
                <rect x="40" y="3" width="8" height="10" rx="2" fill="#9a826c" />
                <path
                  d="M44 20 C 44 58, 38 78, 31 98 C 28 106, 25 112, 22 118"
                  fill="none"
                  stroke={tokens.isLight ? "#6b5a4a" : "#e7d6c4"}
                  strokeWidth="3.2"
                  strokeLinecap="round"
                />
                <rect
                  x="15"
                  y="114"
                  width="12"
                  height="18"
                  rx="2.5"
                  transform="rotate(24 21 123)"
                  fill="#2d231d"
                  stroke={brass}
                  strokeWidth="1.2"
                />
                <circle cx="19" cy="127" r="2.2" fill={isPlaying ? brass : "#78716c"} />
              </svg>
            </div>

            {/* Platter Progress Strip & Timecode */}
            {resolvedCfg.show_progress && (
              <div className="w-full">
                <div
                  className="relative h-[4px] w-full overflow-hidden rounded-full"
                  style={{
                    backgroundColor: tokens.isLight
                      ? "rgba(42,33,25,0.14)"
                      : "rgba(245,214,178,0.16)",
                  }}
                >
                  <div
                    className="h-full rounded-full transition-[width] duration-300"
                    style={{
                      width: `${pct}%`,
                      backgroundImage: `linear-gradient(90deg, ${hexToRgba(brass, 0.78)}, ${secondary})`,
                    }}
                  />
                </div>
                <div
                  className="canto-mono mt-1.5 flex justify-between"
                  style={{ fontSize: fsMeta(10.5), color: tokens.textMuted }}
                >
                  <span>{nowPlaying ? formatTime(nowPlaying.position_secs) : "00:00"}</span>
                  <span>{nowPlaying ? formatTime(nowPlaying.duration_secs) : "--:--"}</span>
                </div>
              </div>
            )}
          </div>
          )}

          {/* RIGHT COLUMN: Header + Track Plaque + Optional Lyrics + Sleeve Rack */}
          <div
            className="relative flex min-w-0 flex-1 flex-col justify-between gap-2.5"
            style={{
              padding: `${
                resolvedCfg.show_stage_frame && resolvedCfg.show_ornaments
                  ? rightPad + 8
                  : rightPad
              }px ${rightPad}px ${rightPad}px ${rightPad}px`,
            }}
          >
            <div>
              {resolvedCfg.show_board_header && boardTitle && (
                <div
                  className="mb-2 flex items-center justify-between gap-2 border-b pb-1.5"
                  style={{ borderColor: tokens.dividerColor }}
                >
                  <OverflowAutoScroller
                    axis="x"
                    disabled={!animOn}
                    className="canto-serif min-w-0 flex-1 font-bold tracking-wider"
                    style={{
                      color: brass,
                      fontSize: fsTitle(17),
                      lineHeight: 1.2,
                    }}
                  >
                    <span>{boardTitle}</span>
                  </OverflowAutoScroller>
                  {isPlaying && animOn && (
                    <MiniSpectrumBars
                      accent={brass}
                      isPlaying={isPlaying}
                      isLiveObs={isLiveObs}
                      serverPort={serverPort}
                      stageSource={stageSource}
                    />
                  )}
                </div>
              )}

              {resolvedCfg.show_now_playing && (nowPlaying ? (
                <div key={nowPlaying.item.id} className={animOn ? "animate-track-enter" : ""}>
                  {resolvedCfg.show_badges && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {badge && providerAdaptive && (
                        <span
                          className={`shrink-0 rounded border px-1.5 py-[1px] font-medium ${providerAdaptive.className}`}
                          style={{ fontSize: fsMeta(10), ...providerAdaptive.style }}
                        >
                          {badge.label}
                        </span>
                      )}
                      {(() => {
                        const prio = getPriorityBadge(
                          nowPlaying.item.priority,
                          nowPlaying.item.sc_price_cny,
                          nowPlaying.item.requester,
                        );
                        if (!prio) return null;
                        const pa = getAdaptiveBadgeProps(prio.className, tokens, brass);
                        return (
                          <span
                            className={`shrink-0 rounded border px-1.5 py-[1px] ${pa.className}`}
                            style={{ fontSize: fsMeta(10), ...pa.style }}
                          >
                            {prio.label}
                          </span>
                        );
                      })()}
                      {overlay.show_requester && requesterName && (
                        <OverflowAutoScroller
                          axis="x"
                          disabled={!animOn}
                          className="min-w-0 max-w-full"
                          style={{ fontSize: fsMeta(11.5), color: tokens.textMuted }}
                        >
                          <span>点播：{requesterName}</span>
                        </OverflowAutoScroller>
                      )}
                    </div>
                  )}
                  <BoardSongTitle
                    text={nowPlaying.item.media.title}
                    animOn={animOn}
                    className="canto-serif mt-1"
                    style={{
                      fontSize: fsSong(18.5),
                      lineHeight: resolvedCfg.line_height,
                      fontWeight: Math.min(900, resolvedCfg.font_weight + 100),
                      color: tokens.textPrimary,
                    }}
                  />
                  <OverflowAutoScroller
                    axis="x"
                    disabled={!animOn}
                    className="w-full"
                    style={{ fontSize: fsMeta(13), color: tokens.textMuted }}
                  >
                    <span>{nowPlaying.item.media.artist || "未知歌手"}</span>
                  </OverflowAutoScroller>
                </div>
              ) : (
                <div className="py-1">
                  <div
                    className="canto-serif font-bold"
                    style={{ fontSize: fsSong(17), color: tokens.textPrimary }}
                  >
                    唱针待命 · 等待点播入盘
                  </div>
                  <div className="mt-0.5" style={{ fontSize: fsMeta(12), color: tokens.textMuted }}>
                    发弹幕「点歌 歌名」即可放入黑胶唱机
                  </div>
                </div>
              ))}

              {hasLyrics && nowPlaying?.lyric_now && (
                <div
                  className="mt-2.5 rounded-lg border px-3 py-1.5"
                  style={{
                    borderColor: tokens.innerCardBorderStrong,
                    backgroundColor: tokens.innerCardBg,
                  }}
                >
                  <div
                    className="whitespace-normal break-words font-semibold"
                    style={{ color: tokens.isLight ? brass : secondary, fontSize: fsLyric(14) }}
                  >
                    ♪ {nowPlaying.lyric_now.now.text || "间奏中"}
                  </div>
                  {overlay.show_translation &&
                    nowPlaying.lyric_now.now.text.trim() &&
                    nowPlaying.lyric_trans?.text && (
                      <div
                        className="mt-0.5 whitespace-normal break-words"
                        style={{ fontSize: fsLyric(12), color: tokens.textMuted }}
                      >
                        {nowPlaying.lyric_trans.text}
                      </div>
                    )}
                </div>
              )}
            </div>

            {overlay.show_queue && (
              <div
                className="flex flex-1 flex-col justify-end border-t pt-2"
                style={{ borderColor: tokens.dividerColor }}
              >
                <div
                  className="canto-mono mb-1.5 flex items-center justify-between"
                  style={{ fontSize: fsMeta(11), color: tokens.textMuted }}
                >
                  <span>SIDE B · 待播唱片架</span>
                  <span>{queue.length} TRACKS</span>
                </div>
                {queue.length === 0 ? (
                  <div
                    className="py-2 text-center"
                    style={{ fontSize: fsQueue(12), color: tokens.textMuted }}
                  >
                    唱片架空置中 · 欢迎点播
                  </div>
                ) : (
                  <BoardQueueScroller
                    queue={queue}
                    maxVisible={maxVisible}
                    autoScroll={queueAutoScroll}
                    estRowPx={estRowPx}
                    gapClassName="gap-1"
                    renderRow={renderSleeveRow}
                  />
                )}
              </div>
            )}
          </div>
        </div>

        {/* Full-Width VFD Command Strip */}
        {showMarquee && marqueeText && (
          <BoardMarqueeStrip
            text={marqueeText}
            speedSecs={marqueeSpeed}
            fontSizePx={marqueeFontSize}
            className="border-t px-3.5 py-1.5"
            style={{
              borderColor: tokens.dividerColor,
              backgroundColor: isTrans
                ? "transparent"
                : tokens.isLight
                  ? `rgba(42,33,25,${(0.06 * resolvedCfg.bg_opacity).toFixed(3)})`
                  : `rgba(0,0,0,${(0.32 * resolvedCfg.bg_opacity).toFixed(3)})`,
              color: tokens.textSecondary,
            }}
            prefix={
              <span
                className="canto-mono shrink-0 rounded border px-1.5 py-0.5 text-[9.5px] font-bold tracking-widest"
                style={{
                  borderColor: hexToRgba(brass, 0.45),
                  color: brass,
                  backgroundColor: hexToRgba(brass, 0.12),
                }}
              >
                VFD
              </span>
            }
          />
        )}
      </CantoPlaqueSurface>
    </div>
  );
};
