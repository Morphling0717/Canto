import React from "react";
import { Film, Music2, Sparkles } from "lucide-react";
import { CoverImage } from "../CoverImage";
import { MiniSpectrumBars } from "../SpectrumStage";
import { formatTime, getPriorityBadge, type QueueItem } from "../../types";
import { CantoPlaqueSurface } from "../theme/CantoPlaqueSurface";
import { OverflowAutoScroller } from "../danmaku/platform/primitives/OverflowAutoScroller";
import {
  BoardMarqueeStrip,
  BoardQueueScroller,
  BoardSongTitle,
  getAdaptiveBadgeProps,
  hexToRgba,
  type SongBoardProps,
} from "./boardTypes";

/**
 * BRD-02 · 经典浮雕卡 (`board_layout === "card_bento"`)
 * Clean bento hero card + floating depth-stepped queue slats + command marquee.
 * Compatible with all 14 unified Canto surface themes, decoupled bg/text opacity,
 * and 6 independent section font scalers.
 */
export const BoardGlass: React.FC<SongBoardProps> = ({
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
  coverSizePx,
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
  const primaryGlow = tokens.accent;
  const secondaryGlow = tokens.secondary;
  const hasLyrics = Boolean(showEmbeddedLyrics && nowPlaying?.lyric_now);
  const maxVisible = Math.max(1, overlay.max_visible_queue || 5);
  const estRowPx = Math.round(
    14 * fontScale * resolvedCfg.queue_font_scale * Math.max(1.25, resolvedCfg.line_height) +
      24 * resolvedCfg.card_padding,
  );
  const padPx = Math.round(16 * resolvedCfg.card_padding);
  const isTrans = tokens.isTransparent;

  const renderQueueRow = (item: QueueItem, rankIdx: number, keyPrefix: string) => {
    const isNext = rankIdx === 0;
    const prio = getPriorityBadge(item.priority, item.sc_price_cny, item.requester);
    const prioAdaptive = prio ? getAdaptiveBadgeProps(prio.className, tokens, primaryGlow) : null;
    return (
      <div
        key={`${keyPrefix}-${item.id}-${rankIdx}`}
        className={`relative flex items-center gap-2.5 overflow-hidden rounded-xl border px-3 py-2 transition-colors ${
          animOn ? "canto-board-stagger" : ""
        }`}
        style={{
          fontSize: fsQueue(13.5),
          animationDelay: `${Math.min(rankIdx, 6) * 45}ms`,
          backgroundColor: isNext ? tokens.innerCardBgStrong : tokens.innerCardBg,
          borderColor: isNext ? tokens.innerCardBorderStrong : tokens.innerCardBorder,
        }}
      >
        {isNext && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-1.5 left-1 w-[3px] rounded-full"
            style={{
              backgroundColor: primaryGlow,
              boxShadow: isLiveObs ? undefined : `0 0 8px ${hexToRgba(primaryGlow, 0.75)}`,
            }}
          />
        )}
        <span
          className={`shrink-0 font-mono font-bold tabular-nums ${isNext ? "pl-1.5" : ""}`}
          style={{
            color: isNext ? primaryGlow : tokens.textMuted,
            fontSize: fsQueue(12),
            minWidth: "24px",
          }}
        >
          {String(rankIdx + 1).padStart(2, "0")}
        </span>
        {item.playback_mode === "video_stage" && (
          <Film className="h-3.5 w-3.5 shrink-0" style={{ color: secondaryGlow }} />
        )}
        {prio && prioAdaptive && (
          <span
            className={`shrink-0 rounded-full border px-1.5 py-0.5 font-bold ${prioAdaptive.className}`}
            style={{ fontSize: fsQueue(11), ...prioAdaptive.style }}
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
            className="ml-auto max-w-[34%] shrink-0 rounded-full px-2 py-0.5"
            style={{
              fontSize: fsQueue(11),
              backgroundColor: tokens.badgeNeutralBg,
              color: tokens.badgeNeutralText,
            }}
          >
            <span>{item.requester.name}</span>
          </OverflowAutoScroller>
        )}
      </div>
    );
  };

  const providerAdaptive = badge ? getAdaptiveBadgeProps(badge.color, tokens, primaryGlow) : null;

  return (
    <div
      className="relative select-none"
      style={{
        width: `${cardWidth}px`,
        ...boardTextStyle,
      }}
    >
      <CantoPlaqueSurface
        mode="board"
        layoutId={resolvedCfg.board_layout}
        orientation="landscape"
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
        paddingCss={`${padPx}px`}
        enableAnimations={animOn}
        isLiveObs={isLiveObs}
      >
        {/* Optional ambient cover bloom inside surface (suppressed when bgOpacity is 0) */}
        {!isTrans && coverAmbientEnabled && coverPalette && (
          <>
            <div
              className="pointer-events-none absolute -left-16 -top-16 h-52 w-52 rounded-full opacity-22 blur-3xl transition-colors duration-700"
              style={{ backgroundColor: coverPalette.primary }}
            />
            <div
              className="pointer-events-none absolute -bottom-16 -right-14 h-48 w-48 rounded-full opacity-16 blur-3xl transition-colors duration-700"
              style={{ backgroundColor: coverPalette.secondary }}
            />
          </>
        )}

        {/* Header Strip */}
        {resolvedCfg.show_board_header && boardTitle && (
          <div
            className="relative mb-3 flex items-center justify-between gap-3 border-b pb-2.5"
            style={{ borderColor: tokens.dividerColor }}
          >
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <Sparkles className="h-4 w-4 shrink-0" style={{ color: primaryGlow }} />
              <OverflowAutoScroller
                axis="x"
                disabled={!animOn}
                className="min-w-0 flex-1 font-bold tracking-wide"
                style={{
                  color: tokens.textPrimary,
                  fontSize: fsTitle(20),
                  lineHeight: 1.2,
                  textShadow: tokens.isLight
                    ? undefined
                    : `0 1px 12px ${hexToRgba(primaryGlow, 0.35)}`,
                }}
              >
                <span>{boardTitle}</span>
              </OverflowAutoScroller>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {isPlaying && animOn && (
                <div
                  className="rounded-full border px-2 py-1"
                  style={{
                    borderColor: tokens.innerCardBorder,
                    backgroundColor: tokens.innerCardBg,
                  }}
                >
                  <MiniSpectrumBars
                    accent={primaryGlow}
                    isPlaying={isPlaying}
                    isLiveObs={isLiveObs}
                    serverPort={serverPort}
                    stageSource={stageSource}
                  />
                </div>
              )}
              {overlay.show_queue && (
                <span
                  className="canto-mono rounded-full border px-2.5 py-0.5 font-semibold"
                  style={{
                    fontSize: fsMeta(11),
                    borderColor: tokens.innerCardBorder,
                    backgroundColor: tokens.badgeNeutralBg,
                    color: tokens.badgeNeutralText,
                  }}
                >
                  {queue.length} 首
                </span>
              )}
            </div>
          </div>
        )}

        {/* Inner Bento Hero Card */}
        {resolvedCfg.show_now_playing && (
        <div
          className="relative overflow-hidden rounded-2xl border p-3.5"
          style={{
            backgroundColor: resolvedCfg.card_bg_opacity <= 0.02 ? "transparent" : tokens.innerCardBg,
            borderColor: resolvedCfg.card_bg_opacity <= 0.02 ? "transparent" : tokens.innerCardBorder,
          }}
        >
          {nowPlaying ? (
            <div key={nowPlaying.item.id} className={animOn ? "animate-track-enter" : ""}>
              <div className="flex items-center gap-3.5">
                {resolvedCfg.show_cover && (
                  <div className="relative shrink-0" style={{ width: `${coverSizePx}px`, height: `${coverSizePx}px` }}>
                    {animOn && isPlaying && !isLiveObs && (
                      <div
                        aria-hidden="true"
                        className="animate-stage-breathe pointer-events-none absolute -inset-1 opacity-50 blur-md"
                        style={{
                          borderRadius: resolveCoverRadius("16px"),
                          background: `linear-gradient(135deg, ${primaryGlow}, ${secondaryGlow})`,
                        }}
                      />
                    )}
                    <div
                      className="relative h-full w-full overflow-hidden border shadow-inner"
                      style={{
                        borderRadius: resolveCoverRadius("16px"),
                        borderColor: tokens.innerCardBorderStrong,
                        backgroundColor: tokens.isLight ? "rgba(0,0,0,0.06)" : "rgba(15,23,42,0.8)",
                      }}
                    >
                      <CoverImage
                        src={resolvedCoverUrl}
                        alt={nowPlaying.item.media.title}
                        className="h-full w-full object-cover"
                        serverPort={serverPort}
                        fallback={
                          <div
                            className="flex h-full w-full items-center justify-center"
                            style={{ color: tokens.textMuted }}
                          >
                            <Music2 className="h-8 w-8" />
                          </div>
                        }
                      />
                    </div>
                  </div>
                )}

                {/* Metadata Stack */}
                <div className="min-w-0 flex-1">
                  {resolvedCfg.show_badges && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {badge && providerAdaptive && (
                        <span
                          className={`shrink-0 rounded-full border px-2 py-0.5 font-medium ${providerAdaptive.className}`}
                          style={{ fontSize: fsMeta(10.5), ...providerAdaptive.style }}
                        >
                          {badge.label}
                        </span>
                      )}
                      {nowPlaying.effective_mode === "video_stage" && (
                        <span
                          className="inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 font-medium"
                          style={{
                            fontSize: fsMeta(10.5),
                            borderColor: hexToRgba(secondaryGlow, 0.45),
                            backgroundColor: hexToRgba(secondaryGlow, 0.16),
                            color: tokens.textPrimary,
                          }}
                        >
                          <Film className="h-3 w-3" /> 视频源
                        </span>
                      )}
                      {(() => {
                        const prio = getPriorityBadge(
                          nowPlaying.item.priority,
                          nowPlaying.item.sc_price_cny,
                          nowPlaying.item.requester,
                        );
                        if (!prio) return null;
                        const pa = getAdaptiveBadgeProps(prio.className, tokens, primaryGlow);
                        return (
                          <span
                            className={`shrink-0 rounded-full border px-2 py-0.5 ${pa.className}`}
                            style={{ fontSize: fsMeta(10.5), ...pa.style }}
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
                          <span>· {requesterName}</span>
                        </OverflowAutoScroller>
                      )}
                    </div>
                  )}
                  <BoardSongTitle
                    text={nowPlaying.item.media.title}
                    animOn={animOn}
                    className="mt-1 tracking-tight"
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
              </div>

              {/* Liquid Progress Track */}
              {resolvedCfg.show_progress && (
                <div className="mt-3 flex items-center gap-2.5">
                  <span
                    className="canto-mono shrink-0"
                    style={{ fontSize: fsMeta(11.5), color: tokens.textMuted }}
                  >
                    {formatTime(nowPlaying.position_secs)}
                  </span>
                  <div
                    className="relative h-[6px] flex-1 rounded-full"
                    style={{
                      backgroundColor: tokens.isLight
                        ? "rgba(42,33,25,0.14)"
                        : "rgba(255,255,255,0.16)",
                    }}
                  >
                    <div
                      className="relative h-full rounded-full transition-[width] duration-300"
                      style={{
                        width: `${pct}%`,
                        backgroundImage: `linear-gradient(90deg, ${hexToRgba(primaryGlow, 0.85)}, ${secondaryGlow})`,
                      }}
                    >
                      <span
                        className="absolute -right-1 top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full"
                        style={{
                          backgroundColor: tokens.isLight ? primaryGlow : "#ffffff",
                          boxShadow: isLiveObs ? undefined : `0 0 8px ${primaryGlow}`,
                        }}
                      />
                    </div>
                  </div>
                  <span
                    className="canto-mono shrink-0"
                    style={{ fontSize: fsMeta(11.5), color: tokens.textMuted }}
                  >
                    {formatTime(nowPlaying.duration_secs)}
                  </span>
                </div>
              )}

              {/* Embedded Lyric Pill */}
              {hasLyrics && nowPlaying.lyric_now && (
                <div
                  className="mt-3 rounded-xl border px-3.5 py-2 text-center"
                  style={{
                    borderColor: tokens.innerCardBorder,
                    backgroundColor: isTrans
                      ? "transparent"
                      : tokens.isLight
                        ? "rgba(42,33,25,0.06)"
                        : "rgba(0,0,0,0.22)",
                  }}
                >
                  <div
                    className="whitespace-normal break-words font-semibold tracking-wide"
                    style={{
                      fontSize: fsLyric(15.5),
                      color: tokens.textPrimary,
                      textShadow: tokens.isLight
                        ? undefined
                        : `0 0 14px ${hexToRgba(primaryGlow, 0.55)}`,
                    }}
                  >
                    {nowPlaying.lyric_now.now.text || "♪ 间奏中 ♪"}
                  </div>
                  {overlay.show_translation &&
                    nowPlaying.lyric_now.now.text.trim() &&
                    nowPlaying.lyric_trans?.text && (
                      <div
                        className="mt-0.5 whitespace-normal break-words"
                        style={{ fontSize: fsLyric(12.5), color: tokens.textMuted }}
                      >
                        {nowPlaying.lyric_trans.text}
                      </div>
                    )}
                </div>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-3.5 py-1.5">
              <div
                className="flex h-14 w-14 items-center justify-center rounded-2xl border"
                style={{
                  borderColor: tokens.innerCardBorder,
                  backgroundColor: tokens.innerCardBgStrong,
                }}
              >
                <Music2 className="h-6 w-6" style={{ color: primaryGlow }} />
              </div>
              <div className="min-w-0">
                <div
                  className="font-semibold"
                  style={{ fontSize: fsSong(16.5), color: tokens.textPrimary }}
                >
                  等待弹幕点歌中...
                </div>
                <div className="mt-0.5" style={{ fontSize: fsMeta(12.5), color: tokens.textMuted }}>
                  发送「点歌 歌名」或「点视频 BV号」即刻上屏
                </div>
              </div>
            </div>
          )}
        </div>
        )}

        {/* Queue Slats */}
        {overlay.show_queue && (
          <div className="relative mt-3">
            <div
              className="mb-1.5 flex items-center justify-between px-0.5"
              style={{ fontSize: fsMeta(12), color: tokens.textMuted }}
            >
              <span className="font-medium tracking-wide">
                UP NEXT · 待播序列
                {queueAutoScroll && queue.length > maxVisible ? " · 巡航" : ""}
              </span>
              <span className="canto-mono opacity-85">{queue.length} 项</span>
            </div>
            {queue.length === 0 ? (
              <div
                className="rounded-xl border border-dashed py-2.5 text-center"
                style={{
                  fontSize: fsQueue(12.5),
                  borderColor: tokens.innerCardBorder,
                  color: tokens.textMuted,
                }}
              >
                队列空空如也，发弹幕点一首吧 ♪
              </div>
            ) : (
              <BoardQueueScroller
                queue={queue}
                maxVisible={maxVisible}
                autoScroll={queueAutoScroll}
                estRowPx={estRowPx}
                renderRow={renderQueueRow}
              />
            )}
          </div>
        )}

        {/* Bottom Command Marquee */}
        {showMarquee && marqueeText && (
          <BoardMarqueeStrip
            text={marqueeText}
            speedSecs={marqueeSpeed}
            fontSizePx={marqueeFontSize}
            className="mt-3 rounded-xl border px-3 py-1.5"
            style={{
              borderColor: tokens.innerCardBorder,
              backgroundColor: tokens.innerCardBg,
              color: tokens.textSecondary,
            }}
            prefix={
              <span
                className="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-bold tracking-wider"
                style={{ backgroundColor: tokens.pillBg, color: tokens.pillText }}
              >
                CMD
              </span>
            }
          />
        )}
      </CantoPlaqueSurface>
    </div>
  );
};
