import React from "react";
import { Film, Music2 } from "lucide-react";
import { CoverImage } from "../CoverImage";
import { formatTime, getPriorityBadge, type QueueItem } from "../../types";
import { CantoPlaqueSurface } from "../theme/CantoPlaqueSurface";
import { OverflowAutoScroller } from "../danmaku/platform/primitives/OverflowAutoScroller";
import { BoardFxCanvas } from "./BoardFxCanvas";
import {
  BoardMarqueeStrip,
  BoardQueueScroller,
  getAdaptiveBadgeProps,
  hexToRgba,
  type SongBoardProps,
} from "./boardTypes";

/**
 * BRD-01 · 星轨时间轴 (`board_layout === "orbital_timeline"`)
 * Signature Canto sculptural soundstage board with orbital stardust,
 * crosshair header, star-cursor progress filament (`✦`), and vertical luminous timeline spine (`◉→○`).
 * Fully supports all 14 unified Canto surface themes + decoupled opacity + 6 section font scalers.
 */
export const BoardOrbital: React.FC<SongBoardProps> = ({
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
  demoClockLoop,
  serverPort,
  audioRef,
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
  const padPx = Math.round(18 * resolvedCfg.card_padding);
  const isTrans = tokens.isTransparent;

  const renderTimelineRow = (item: QueueItem, rankIdx: number, keyPrefix: string) => {
    const isNext = rankIdx === 0;
    const prio = getPriorityBadge(item.priority, item.sc_price_cny, item.requester);
    const prioAdaptive = prio ? getAdaptiveBadgeProps(prio.className, tokens, primaryGlow) : null;
    const hasComet = isNext || Boolean(prio);

    return (
      <div
        key={`${keyPrefix}-${item.id}-${rankIdx}`}
        className={`relative flex items-center gap-3 py-1.5 pl-6 pr-2.5 ${
          animOn ? "canto-board-stagger" : ""
        }`}
        style={{
          fontSize: fsQueue(13.5),
          animationDelay: `${Math.min(rankIdx, 6) * 45}ms`,
          borderRadius: "10px",
          background:
            hasComet && !isTrans
              ? `linear-gradient(90deg, ${hexToRgba(
                  prio ? "#f472b6" : primaryGlow,
                  isNext ? 0.16 : 0.12,
                )} 0%, transparent 100%)`
              : undefined,
        }}
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-0 left-[10px] top-0 w-px"
          style={{
            background: `linear-gradient(180deg, ${hexToRgba(primaryGlow, 0.42)}, ${hexToRgba(
              secondaryGlow,
              0.16,
            )})`,
          }}
        />

        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-[5.5px] top-1/2 flex h-[10px] w-[10px] -translate-y-1/2 items-center justify-center rounded-full border"
          style={{
            borderColor: isNext ? primaryGlow : hexToRgba(primaryGlow, 0.48),
            backgroundColor: isNext
              ? hexToRgba(primaryGlow, 0.28)
              : tokens.isLight
                ? "#f6f0e3"
                : "#0a0e1a",
            boxShadow: isNext && !isLiveObs ? `0 0 8px ${primaryGlow}` : undefined,
          }}
        >
          {isNext && (
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{ backgroundColor: tokens.isLight ? primaryGlow : "#ffffff" }}
            />
          )}
        </span>

        <span
          className="canto-mono w-5 shrink-0 font-bold"
          style={{
            color: isNext ? primaryGlow : tokens.textMuted,
            fontSize: fsQueue(11.5),
          }}
        >
          {String(rankIdx + 1).padStart(2, "0")}
        </span>

        {item.playback_mode === "video_stage" && (
          <Film className="h-3.5 w-3.5 shrink-0" style={{ color: secondaryGlow }} />
        )}

        {prio && prioAdaptive && (
          <span
            className={`shrink-0 rounded-full border px-1.5 py-0.5 font-semibold ${prioAdaptive.className}`}
            style={{ fontSize: fsQueue(9.5), ...prioAdaptive.style }}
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
            style={{ fontSize: fsQueue(11.5), color: tokens.textMuted }}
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
        {/* Canvas 2D Real-Time Orbital Stardust & Beat Radial Ripples */}
        {showFxCanvas && !isTrans && (
          <BoardFxCanvas
            mode="orbital"
            primary={primaryGlow}
            secondary={secondaryGlow}
            isPlaying={isPlaying}
            animOn={animOn}
            demoClockLoop={demoClockLoop}
            audioRef={audioRef}
          />
        )}

        {/* Soft Ambient Nebula Wash */}
        {!isTrans && coverAmbientEnabled && coverPalette && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-14 -top-14 h-52 w-52 rounded-full opacity-18 blur-3xl transition-colors duration-700"
            style={{ backgroundColor: coverPalette.secondary }}
          />
        )}

        {/* Broadcast Crosshair Header */}
        {resolvedCfg.show_board_header && boardTitle && (
          <div
            className="relative z-10 mb-3.5 flex items-center justify-between gap-2 border-b pb-2"
            style={{ borderColor: tokens.dividerColor }}
          >
            <div className="flex min-w-0 items-center gap-2">
              <span
                className="canto-mono text-[10px] tracking-[0.2em]"
                style={{ color: tokens.textMuted }}
              >
                + CH-01
              </span>
              <span className="h-3 w-px" style={{ backgroundColor: tokens.dividerColor }} />
              <OverflowAutoScroller
                axis="x"
                disabled={!animOn}
                className="min-w-0 flex-1 font-extrabold tracking-wide"
                style={{
                  color: primaryGlow,
                  fontSize: fsTitle(20),
                  lineHeight: 1.18,
                  textShadow: tokens.isLight
                    ? undefined
                    : `0 0 18px ${hexToRgba(primaryGlow, 0.35)}`,
                }}
              >
                <span>{boardTitle}</span>
              </OverflowAutoScroller>
            </div>
            <span
              className="canto-mono inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] tracking-widest"
              style={{
                borderColor: tokens.innerCardBorder,
                backgroundColor: tokens.badgeNeutralBg,
                color: tokens.badgeNeutralText,
              }}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${isPlaying && animOn ? "animate-pulse" : ""}`}
                style={{
                  backgroundColor: isPlaying ? primaryGlow : tokens.textMuted,
                  boxShadow: isPlaying && !isLiveObs ? `0 0 8px ${primaryGlow}` : undefined,
                }}
              />
              {isPlaying ? "ORBIT LIVE" : "STANDBY"}
            </span>
          </div>
        )}

        {/* Asymmetric Floating Monolith Hero */}
        {resolvedCfg.show_now_playing && (
        <div className="relative z-10">
          {nowPlaying ? (
            <div key={nowPlaying.item.id} className={animOn ? "animate-track-enter" : ""}>
              <div className="flex items-center gap-4">
                {resolvedCfg.show_cover && (
                <div
                  className="relative shrink-0"
                  style={{ width: `${coverSizePx}px`, height: `${coverSizePx}px` }}
                >
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -inset-1.5 border opacity-50"
                    style={{
                      borderRadius: resolveCoverRadius("16px"),
                      borderColor: hexToRgba(primaryGlow, 0.48),
                    }}
                  />
                  <div
                    className="relative h-full w-full overflow-hidden border shadow-lg"
                    style={{
                      borderRadius: resolveCoverRadius("12px"),
                      borderColor: tokens.innerCardBorderStrong,
                      backgroundColor: tokens.isLight ? "rgba(0,0,0,0.06)" : "rgba(15,23,42,0.85)",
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

                {/* High-Tension Sculptural Typography */}
                <div className="min-w-0 flex-1">
                  {resolvedCfg.show_badges && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {badge && providerAdaptive && (
                      <span
                        className={`shrink-0 rounded border px-1.5 py-0.5 font-medium ${providerAdaptive.className}`}
                        style={{ fontSize: fsMeta(10.5), ...providerAdaptive.style }}
                      >
                        {badge.label}
                      </span>
                    )}
                    {nowPlaying.effective_mode === "video_stage" && (
                      <span
                        className="inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 font-medium"
                        style={{
                          fontSize: fsMeta(10.5),
                          borderColor: hexToRgba(secondaryGlow, 0.45),
                          backgroundColor: hexToRgba(secondaryGlow, 0.16),
                          color: tokens.textPrimary,
                        }}
                      >
                        <Film className="h-3 w-3" /> 独立视频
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
                          className={`shrink-0 rounded border px-1.5 py-0.5 ${pa.className}`}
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
                        <span>点播 · {requesterName}</span>
                      </OverflowAutoScroller>
                    )}
                  </div>
                  )}

                  <OverflowAutoScroller
                    axis="x"
                    disabled={!animOn}
                    className="mt-1 w-full tracking-tight"
                    style={{
                      fontSize: fsSong(19.5),
                      lineHeight: resolvedCfg.line_height,
                      fontWeight: Math.min(900, resolvedCfg.font_weight + 100),
                      color: tokens.textPrimary,
                    }}
                  >
                    <span>{nowPlaying.item.media.title}</span>
                  </OverflowAutoScroller>
                  <OverflowAutoScroller
                    axis="x"
                    disabled={!animOn}
                    className="w-full"
                    style={{ fontSize: fsMeta(13.5), color: tokens.textMuted }}
                  >
                    <span>{nowPlaying.item.media.artist || "未知歌手"}</span>
                  </OverflowAutoScroller>

                  {/* Star-Cursor Orbital Progress Filament */}
                  {resolvedCfg.show_progress && (
                  <div className="mt-2.5 flex items-center gap-2">
                    <span
                      className="canto-mono shrink-0"
                      style={{ fontSize: fsMeta(11), color: tokens.textMuted }}
                    >
                      {formatTime(nowPlaying.position_secs)}
                    </span>
                    <div
                      className="relative h-[3px] flex-1 rounded-full"
                      style={{
                        backgroundColor: tokens.isLight
                          ? "rgba(42,33,25,0.14)"
                          : "rgba(255,255,255,0.14)",
                      }}
                    >
                      <div
                        className="relative h-full rounded-full transition-[width] duration-300"
                        style={{
                          width: `${pct}%`,
                          backgroundImage: `linear-gradient(90deg, ${secondaryGlow}, ${primaryGlow})`,
                        }}
                      >
                        <span
                          aria-hidden="true"
                          className="absolute -right-1.5 top-1/2 -translate-y-1/2 text-[10px] leading-none"
                          style={{
                            color: tokens.isLight ? primaryGlow : "#ffffff",
                            textShadow: isLiveObs ? undefined : `0 0 8px ${primaryGlow}`,
                          }}
                        >
                          ✦
                        </span>
                      </div>
                    </div>
                    <span
                      className="canto-mono shrink-0"
                      style={{ fontSize: fsMeta(11), color: tokens.textMuted }}
                    >
                      {formatTime(nowPlaying.duration_secs)}
                    </span>
                  </div>
                  )}
                </div>
              </div>

              {/* Sculptural Embedded Lyrics Block */}
              {hasLyrics && nowPlaying.lyric_now && (
                <div
                  className="mt-3.5 rounded-r-xl border-l-2 px-3.5 py-2"
                  style={{
                    borderLeftColor: primaryGlow,
                    backgroundColor: tokens.innerCardBg,
                  }}
                >
                  <div
                    className="whitespace-normal break-words font-bold tracking-wide"
                    style={{
                      color: tokens.textPrimary,
                      fontSize: fsLyric(16),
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
                        style={{ fontSize: fsLyric(12.5), color: tokens.textSecondary }}
                      >
                        {nowPlaying.lyric_trans.text}
                      </div>
                    )}
                  {nowPlaying.lyric_now.next[0]?.text && (
                    <div
                      className="mt-0.5 whitespace-normal break-words"
                      style={{ fontSize: fsLyric(11.5), color: tokens.textMuted }}
                    >
                      ↳ {nowPlaying.lyric_now.next[0].text}
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-3.5 py-2">
              <div
                className="flex h-16 w-16 items-center justify-center rounded-xl border"
                style={{
                  borderColor: hexToRgba(primaryGlow, 0.35),
                  backgroundColor: tokens.innerCardBg,
                }}
              >
                <Music2 className="h-7 w-7" style={{ color: primaryGlow }} />
              </div>
              <div>
                <div
                  className="font-bold"
                  style={{ fontSize: fsSong(17), color: tokens.textPrimary }}
                >
                  星轨舞台待命中...
                </div>
                <div className="mt-0.5" style={{ fontSize: fsMeta(12.5), color: tokens.textMuted }}>
                  发送「点歌 歌名」或「点视频 BV号」点亮舞台
                </div>
              </div>
            </div>
          )}
        </div>
        )}

        {/* Depth-Cascade Luminous Timeline Queue */}
        {overlay.show_queue && (
          <div
            className="relative z-10 mt-3.5 border-t pt-2.5"
            style={{ borderColor: tokens.dividerColor }}
          >
            <div
              className="canto-mono mb-1.5 flex items-center justify-between"
              style={{ fontSize: fsMeta(11), color: tokens.textMuted }}
            >
              <span>ORBIT QUEUE // 待播星轨</span>
              <span style={{ color: primaryGlow }}>{queue.length} TRACKS</span>
            </div>
            {queue.length === 0 ? (
              <div
                className="py-2 text-center"
                style={{ fontSize: fsQueue(12.5), color: tokens.textMuted }}
              >
                星轨虚位以待 · 发弹幕点一首吧 ✦
              </div>
            ) : (
              <BoardQueueScroller
                queue={queue}
                maxVisible={maxVisible}
                autoScroll={queueAutoScroll}
                estRowPx={estRowPx}
                gapClassName="gap-1"
                renderRow={renderTimelineRow}
              />
            )}
          </div>
        )}

        {/* Starlight Command Marquee */}
        {showMarquee && marqueeText && (
          <BoardMarqueeStrip
            text={marqueeText}
            speedSecs={marqueeSpeed}
            fontSizePx={marqueeFontSize}
            className="relative z-10 mt-3 rounded-lg border px-3 py-1.5"
            style={{
              borderColor: tokens.innerCardBorder,
              backgroundColor: tokens.innerCardBg,
              color: tokens.textSecondary,
            }}
            prefix={
              <span className="shrink-0 text-xs" style={{ color: primaryGlow }}>
                ✦
              </span>
            }
          />
        )}
      </CantoPlaqueSurface>
    </div>
  );
};
