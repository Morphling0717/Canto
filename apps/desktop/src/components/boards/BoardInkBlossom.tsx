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
  BoardSongTitle,
  formatClassicalRank,
  getAdaptiveBadgeProps,
  hexToRgba,
  type SongBoardProps,
} from "./boardTypes";

/**
 * BRD-06 · 竖印诗笺轴 (`board_layout === "editorial_scroll"`)
 * East-Asian editorial scroll & poetry playbill architecture:
 * - Left vertical-rl serif calligraphy masthead column + handcrafted vermilion seal stamp
 * - Right Moon-Gate (`月洞窗`) circular cover + brushed progress line + `「 ... 」` couplet lyrics
 * - Classical Chinese numeral (`壹 贰 叁`) dotted-leader songbill (`曲名 ······ 点歌人`)
 * Compatible with all 14 unified Canto surface themes + decoupled opacity + 6 section font scalers.
 */
export const BoardInkBlossom: React.FC<SongBoardProps> = ({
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
  boardFontFamily,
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
  const blossom = tokens.accent;
  const gold = tokens.secondary;
  const sealRed = "#d9465f";
  const washGlow = coverAmbientEnabled && coverPalette ? coverPalette.primary : blossom;
  const hasLyrics = Boolean(showEmbeddedLyrics && nowPlaying?.lyric_now);
  const maxVisible = Math.max(1, overlay.max_visible_queue || 5);
  const estRowPx = Math.round(
    13.5 * fontScale * resolvedCfg.queue_font_scale * Math.max(1.25, resolvedCfg.line_height) +
      18 * resolvedCfg.card_padding,
  );
  const serifStack = boardFontFamily || "var(--canto-font-serif)";
  const isTrans = tokens.isTransparent;
  const rightPad = Math.round(16 * resolvedCfg.card_padding);

  const renderPlaybillRow = (item: QueueItem, rankIdx: number, keyPrefix: string) => {
    const isNext = rankIdx === 0;
    const prio = getPriorityBadge(item.priority, item.sc_price_cny, item.requester);
    return (
      <div
        key={`${keyPrefix}-${item.id}-${rankIdx}`}
        className="flex items-center gap-1.5 rounded-lg px-2 py-1"
        style={{
          fontSize: fsQueue(13.5),
          backgroundColor: isNext ? tokens.innerCardBgStrong : "transparent",
        }}
      >
        <span
          className="shrink-0 font-semibold"
          style={{
            fontFamily: serifStack,
            color: isNext ? blossom : tokens.textMuted,
            fontSize: fsQueue(12),
          }}
        >
          〔{formatClassicalRank(rankIdx)}〕
        </span>

        {item.playback_mode === "video_stage" && (
          <Film className="h-3.5 w-3.5 shrink-0" style={{ color: blossom }} />
        )}

        {prio && (
          <span
            className="shrink-0 rounded-sm border px-1.5 py-0 text-[10.5px] font-bold text-[#fff5f6]"
            style={{
              borderColor: hexToRgba(gold, 0.55),
              backgroundColor: hexToRgba(sealRed, 0.82),
            }}
          >
            {prio.shortLabel}
          </span>
        )}

        <OverflowAutoScroller
          axis="x"
          disabled={!animOn}
          className="min-w-0 max-w-[58%] shrink"
          style={{
            fontFamily: serifStack,
            color: isNext ? tokens.textPrimary : tokens.textSecondary,
            fontWeight: isNext ? Math.min(900, resolvedCfg.font_weight + 100) : undefined,
          }}
        >
          <span>{item.media.title}</span>
        </OverflowAutoScroller>

        <span
          aria-hidden="true"
          className="mx-1.5 min-w-[16px] flex-1 translate-y-[1px] border-b border-dotted"
          style={{ borderColor: tokens.dividerColor }}
        />

        {overlay.show_requester && item.requester.name.trim() && (
          <OverflowAutoScroller
            axis="x"
            disabled={!animOn}
            className="max-w-[32%] shrink-0"
            style={{ fontSize: fsQueue(11.5), color: tokens.textMuted }}
          >
            <span>{item.requester.name}</span>
          </OverflowAutoScroller>
        )}
      </div>
    );
  };

  const providerAdaptive = badge ? getAdaptiveBadgeProps(badge.color, tokens, blossom) : null;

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
        accentColor={blossom}
        secondaryColor={gold}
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
          <>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -right-12 -top-12 h-48 w-48 rounded-full opacity-18 blur-3xl transition-colors duration-700"
              style={{ backgroundColor: washGlow }}
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -bottom-16 left-12 h-44 w-44 rounded-full opacity-14 blur-3xl"
              style={{ backgroundColor: gold }}
            />
          </>
        )}

        {/* Canvas 2D 3D-Tumbling Sakura Petals & Warm Gold Ink Flecks */}
        {showFxCanvas && !isTrans && (
          <BoardFxCanvas
            mode="sakura_petals"
            primary={blossom}
            secondary={gold}
            isPlaying={isPlaying}
            animOn={animOn}
            demoClockLoop={demoClockLoop}
            audioRef={audioRef}
          />
        )}

        {/* Two-Zone Asymmetric Editorial Composition */}
        <div className="relative z-10 flex items-stretch">
          {/* LEFT VERTICAL SPINE */}
          {resolvedCfg.show_board_header && (
          <div
            className="relative flex w-[54px] shrink-0 flex-col items-center justify-between px-2 py-4"
            style={{
              backgroundColor: isTrans
                ? "transparent"
                : tokens.isLight
                  ? `rgba(42,33,25,${(0.045 * resolvedCfg.bg_opacity).toFixed(3)})`
                  : `rgba(0,0,0,${(0.22 * resolvedCfg.bg_opacity).toFixed(3)})`,
            }}
          >
            <div
              className="flex h-8 w-8 shrink-0 flex-col items-center justify-center rounded-[5px] border text-[10px] font-bold leading-none shadow-sm"
              style={{
                backgroundColor: sealRed,
                borderColor: hexToRgba(gold, 0.65),
                color: "#fff7ed",
                fontFamily: serifStack,
              }}
              aria-hidden="true"
            >
              <span>歌</span>
              <span>匣</span>
            </div>

            <OverflowAutoScroller
              axis="y"
              disabled={!animOn}
              className="my-2 w-full"
              style={{ maxHeight: "230px" }}
            >
              <div
                className="mx-auto text-center font-bold tracking-[0.22em]"
                style={{
                  writingMode: "vertical-rl",
                  fontFamily: serifStack,
                  fontSize: fsTitle(13),
                  color: boardTitle ? tokens.textPrimary : tokens.textMuted,
                  textShadow: tokens.isLight
                    ? undefined
                    : `0 0 12px ${hexToRgba(blossom, 0.35)}`,
                }}
              >
                {boardTitle || "曲目花笺"}
              </div>
            </OverflowAutoScroller>

            <div className="flex flex-col items-center gap-1">
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{
                  backgroundColor: isPlaying ? blossom : tokens.textMuted,
                  boxShadow: isPlaying && !isLiveObs ? `0 0 8px ${blossom}` : undefined,
                }}
              />
              {overlay.show_queue && (
                <span
                  className="canto-mono text-[9.5px] font-semibold"
                  style={{ color: tokens.isLight ? blossom : gold }}
                >
                  {String(queue.length).padStart(2, "0")}
                </span>
              )}
            </div>

            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-3 right-0 w-px"
              style={{
                background: `linear-gradient(180deg, transparent, ${hexToRgba(
                  gold,
                  0.48,
                )} 25%, ${hexToRgba(blossom, 0.4)} 75%, transparent)`,
              }}
            />
          </div>
          )}

          {/* RIGHT POETRY & SONGBILL STAGE */}
          <div
            className="flex min-w-0 flex-1 flex-col justify-between"
            style={{
              padding: `${
                resolvedCfg.show_stage_frame && resolvedCfg.show_ornaments
                  ? rightPad + 8
                  : rightPad
              }px ${rightPad}px ${rightPad}px ${rightPad}px`,
            }}
          >
            {resolvedCfg.show_now_playing && (nowPlaying ? (
              <div key={nowPlaying.item.id} className={animOn ? "animate-track-enter" : ""}>
                <div className="flex items-center gap-3.5">
                  {/* Moon-Gate (`月洞窗`) Circular Cover */}
                  {resolvedCfg.show_cover && (
                  <div
                    className="relative shrink-0 p-[2.5px]"
                    style={{
                      width: `${coverSizePx}px`,
                      height: `${coverSizePx}px`,
                      borderRadius: resolveCoverRadius("50%"),
                      background: `conic-gradient(from 40deg, ${gold}, ${blossom}, ${hexToRgba(
                        gold,
                        0.4,
                      )}, ${blossom}, ${gold})`,
                    }}
                  >
                    <div
                      className="h-full w-full overflow-hidden border-2"
                      style={{
                        borderRadius: resolveCoverRadius("50%"),
                        borderColor: tokens.isLight ? "#f6f0e3" : "#1b111b",
                        backgroundColor: tokens.isLight ? "rgba(0,0,0,0.06)" : "#170e18",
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
                            style={{ color: blossom }}
                          >
                            <Music2 className="h-7 w-7" />
                          </div>
                        }
                      />
                    </div>
                  </div>
                  )}

                  {/* Editorial Serif Track Details */}
                  <div className={`min-w-0 flex-1 ${resolvedCfg.show_stage_frame && resolvedCfg.show_ornaments ? "pr-9" : ""}`}>
                    {resolvedCfg.show_badges && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {badge && providerAdaptive && (
                        <span
                          className={`shrink-0 rounded-full border px-2 py-[1px] font-medium ${providerAdaptive.className}`}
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
                        return (
                          <span
                            className="shrink-0 rounded-sm border px-1.5 py-[1px] font-semibold text-[#fff5f6]"
                            style={{
                              borderColor: hexToRgba(gold, 0.55),
                              backgroundColor: hexToRgba(sealRed, 0.82),
                              fontSize: fsMeta(10),
                            }}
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
                          <span>点赠 · {requesterName}</span>
                        </OverflowAutoScroller>
                      )}
                    </div>
                    )}

                    <BoardSongTitle
                      text={nowPlaying.item.media.title}
                      animOn={animOn}
                      className="mt-1 tracking-wide"
                      style={{
                        fontFamily: serifStack,
                        fontSize: fsSong(19),
                        lineHeight: resolvedCfg.line_height,
                        fontWeight: Math.min(900, resolvedCfg.font_weight + 100),
                        color: tokens.textPrimary,
                      }}
                    />
                    <OverflowAutoScroller
                      axis="x"
                      disabled={!animOn}
                      className="w-full"
                      style={{
                        fontFamily: serifStack,
                        fontSize: fsMeta(13),
                        color: tokens.textMuted,
                      }}
                    >
                      <span>{nowPlaying.item.media.artist || "佚名"}</span>
                    </OverflowAutoScroller>

                    {resolvedCfg.show_progress && (
                    <div className="mt-2.5 flex items-center gap-2">
                      <span
                        className="canto-mono shrink-0"
                        style={{ fontSize: fsMeta(10.5), color: tokens.textMuted }}
                      >
                        {formatTime(nowPlaying.position_secs)}
                      </span>
                      <div
                        className="relative h-[2.5px] flex-1 rounded-full"
                        style={{
                          backgroundColor: tokens.isLight
                            ? "rgba(42,33,25,0.14)"
                            : "rgba(255,228,236,0.16)",
                        }}
                      >
                        <div
                          className="relative h-full rounded-full transition-[width] duration-300"
                          style={{
                            width: `${pct}%`,
                            backgroundImage: `linear-gradient(90deg, ${blossom}, ${gold})`,
                          }}
                        >
                          <span
                            aria-hidden="true"
                            className="absolute -right-1 top-1/2 h-2 w-2 -translate-y-1/2 rounded-full"
                            style={{
                              backgroundColor: tokens.isLight ? blossom : gold,
                              boxShadow: isLiveObs ? undefined : `0 0 8px ${gold}`,
                            }}
                          />
                        </div>
                      </div>
                      <span
                        className="canto-mono shrink-0"
                        style={{ fontSize: fsMeta(10.5), color: tokens.textMuted }}
                      >
                        {formatTime(nowPlaying.duration_secs)}
                      </span>
                    </div>
                    )}
                  </div>
                </div>

                {/* Poem-Couplet Embedded Lyrics */}
                {hasLyrics && nowPlaying.lyric_now && (
                  <div
                    className="mt-3 rounded-xl border px-3.5 py-2 text-center"
                    style={{
                      borderColor: tokens.innerCardBorder,
                      backgroundColor: tokens.innerCardBg,
                    }}
                  >
                    <div
                      className="whitespace-normal break-words font-semibold tracking-wider"
                      style={{
                        fontFamily: serifStack,
                        color: tokens.textPrimary,
                        fontSize: fsLyric(15.5),
                        textShadow: tokens.isLight
                          ? undefined
                          : `0 0 12px ${hexToRgba(blossom, 0.45)}`,
                      }}
                    >
                      「 {nowPlaying.lyric_now.now.text || "间奏余韵"} 」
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
            ) : (
              <div className="flex items-center gap-3.5 py-2">
                <div
                  className="flex h-16 w-16 items-center justify-center rounded-full border"
                  style={{
                    borderColor: hexToRgba(gold, 0.4),
                    backgroundColor: tokens.innerCardBg,
                  }}
                >
                  <Music2 className="h-6 w-6" style={{ color: blossom }} />
                </div>
                <div>
                  <div
                    className="font-bold"
                    style={{
                      fontFamily: serifStack,
                      fontSize: fsSong(17),
                      color: tokens.textPrimary,
                    }}
                  >
                    花笺候音 · 静待点歌
                  </div>
                  <div
                    className="mt-0.5"
                    style={{ fontSize: fsMeta(12), color: tokens.textMuted }}
                  >
                    发送「点歌 歌名」即可落笔入单
                  </div>
                </div>
              </div>
            ))}

            {/* Classical Dotted-Leader Program Bill */}
            {overlay.show_queue && (
              <div
                className="mt-3 border-t pt-2.5"
                style={{ borderColor: tokens.dividerColor }}
              >
                <div
                  className="mb-1.5 flex items-center justify-between px-1"
                  style={{
                    fontFamily: serifStack,
                    fontSize: fsMeta(12),
                    color: tokens.textMuted,
                  }}
                >
                  <span>曲目单 · 即将演艺</span>
                  <span style={{ color: tokens.isLight ? blossom : gold }}>
                    待演 {queue.length} 曲
                  </span>
                </div>
                {queue.length === 0 ? (
                  <div
                    className="py-2 text-center"
                    style={{
                      fontFamily: serifStack,
                      fontSize: fsQueue(12.5),
                      color: tokens.textMuted,
                    }}
                  >
                    曲单尚虚 · 敬请弹幕落笔 ✿
                  </div>
                ) : (
                  <BoardQueueScroller
                    queue={queue}
                    maxVisible={maxVisible}
                    autoScroll={queueAutoScroll}
                    estRowPx={estRowPx}
                    gapClassName="gap-0.5"
                    renderRow={renderPlaybillRow}
                  />
                )}
              </div>
            )}

            {/* Poetry Command Marquee */}
            {showMarquee && marqueeText && (
              <BoardMarqueeStrip
                text={marqueeText}
                speedSecs={marqueeSpeed}
                fontSizePx={marqueeFontSize}
                className="mt-2.5 rounded-lg border px-2.5 py-1.5"
                style={{
                  borderColor: tokens.innerCardBorder,
                  backgroundColor: tokens.innerCardBg,
                  color: tokens.textSecondary,
                }}
                prefix={
                  <span
                    className="shrink-0 text-[10.5px] font-semibold"
                    style={{
                      fontFamily: serifStack,
                      color: tokens.isLight ? blossom : gold,
                    }}
                  >
                    花笺 ▸
                  </span>
                }
              />
            )}
          </div>
        </div>
      </CantoPlaqueSurface>
    </div>
  );
};
