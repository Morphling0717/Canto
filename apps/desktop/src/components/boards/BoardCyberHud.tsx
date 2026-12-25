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
  hexToRgba,
  type SongBoardProps,
} from "./boardTypes";

const LED_CELLS = 24;

/**
 * BRD-05 · 战术示波仪 (`board_layout === "tactical_hud"`)
 * Mecha telemetry HUD terminal with live 32-band oscilloscope, 4-bracket targeting reticle cover,
 * 24-cell segmented LED progress matrix, and hex-indexed data-matrix queue.
 * Compatible with all 14 unified Canto surface themes + decoupled opacity + 6 section font scalers.
 */
export const BoardCyberHud: React.FC<SongBoardProps> = ({
  status,
  nowPlaying,
  queue,
  overlay,
  resolvedCfg,
  tokens,
  coverPalette,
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
  const cyan = tokens.accent;
  const magenta = tokens.secondary;
  const hasLyrics = Boolean(showEmbeddedLyrics && nowPlaying?.lyric_now);
  const maxVisible = Math.max(1, overlay.max_visible_queue || 5);
  const estRowPx = Math.round(
    13.5 * fontScale * resolvedCfg.queue_font_scale * Math.max(1.25, resolvedCfg.line_height) +
      22 * resolvedCfg.card_padding,
  );
  const litCells = Math.round((Math.max(0, Math.min(100, pct)) / 100) * LED_CELLS);
  const padPx = Math.round(16 * resolvedCfg.card_padding);
  const isTrans = tokens.isTransparent;

  const renderMatrixRow = (item: QueueItem, rankIdx: number, keyPrefix: string) => {
    const isNext = rankIdx === 0;
    const prio = getPriorityBadge(item.priority, item.sc_price_cny, item.requester);
    const hazardStyle =
      prio && !isTrans
        ? {
            backgroundImage: `repeating-linear-gradient(-45deg, ${hexToRgba(
              magenta,
              0.16,
            )} 0px, ${hexToRgba(magenta, 0.16)} 6px, transparent 6px, transparent 12px)`,
          }
        : undefined;

    return (
      <div
        key={`${keyPrefix}-${item.id}-${rankIdx}`}
        className="relative flex items-center gap-2 border px-2.5 py-1.5"
        style={{
          fontSize: fsQueue(13),
          borderColor: prio
            ? hexToRgba(magenta, 0.45)
            : isNext
              ? tokens.innerCardBorderStrong
              : tokens.innerCardBorder,
          backgroundColor: isNext ? tokens.innerCardBgStrong : tokens.innerCardBg,
          ...hazardStyle,
        }}
      >
        <span
          aria-hidden="true"
          className="h-3.5 w-[2.5px] shrink-0"
          style={{
            backgroundColor: prio ? magenta : isNext ? cyan : hexToRgba(cyan, 0.35),
          }}
        />
        <span
          className="canto-mono shrink-0 font-bold"
          style={{
            color: isNext ? cyan : tokens.textMuted,
            fontSize: fsQueue(11),
          }}
        >
          [{String(rankIdx + 1).padStart(2, "0")}]
        </span>
        {item.playback_mode === "video_stage" && (
          <Film className="h-3.5 w-3.5 shrink-0" style={{ color: cyan }} />
        )}
        {prio && (
          <span
            className="canto-mono shrink-0 border px-1.5 py-0.5 text-[11px] font-bold uppercase"
            style={{
              borderColor: hexToRgba(magenta, 0.65),
              backgroundColor: hexToRgba(magenta, 0.2),
              color: tokens.textPrimary,
            }}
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
            className="canto-mono ml-auto max-w-[34%] shrink-0"
            style={{ fontSize: fsQueue(11), color: tokens.textMuted }}
          >
            <span>@{item.requester.name}</span>
          </OverflowAutoScroller>
        )}
      </div>
    );
  };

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
        accentColor={cyan}
        secondaryColor={magenta}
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
        {/* Top Tactical Telemetry Header + Live Canvas 2D Oscilloscope */}
        {resolvedCfg.show_board_header && (
        <div
          className="relative z-10 mb-3 flex items-center justify-between gap-2.5 border-b pb-2"
          style={{ borderColor: tokens.dividerColor }}
        >
          <div className="flex min-w-0 items-center gap-2">
            <span
              className="canto-mono shrink-0 border px-1.5 py-0.5 text-[11px] font-bold tracking-widest"
              style={{
                borderColor: hexToRgba(cyan, 0.55),
                backgroundColor: hexToRgba(cyan, 0.14),
                color: cyan,
              }}
            >
              SYS.CANTO
            </span>
            {boardTitle && (
              <OverflowAutoScroller
                axis="x"
                disabled={!animOn}
                className="min-w-0 flex-1 font-extrabold tracking-wider"
                style={{
                  color: tokens.textPrimary,
                  fontSize: fsTitle(17.5),
                  lineHeight: 1.15,
                  textShadow: tokens.isLight
                    ? undefined
                    : `0 0 12px ${hexToRgba(cyan, 0.45)}`,
                }}
              >
                <span>{boardTitle}</span>
              </OverflowAutoScroller>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {showFxCanvas && (
              <div
                className="relative h-[26px] w-[104px] overflow-hidden border"
                style={{
                  borderColor: hexToRgba(cyan, 0.34),
                  backgroundColor: isTrans
                    ? "rgba(0,0,0,0.3)"
                    : tokens.isLight
                      ? "rgba(42,33,25,0.08)"
                      : "rgba(0,0,0,0.45)",
                }}
              >
                <BoardFxCanvas
                  mode="cyber_scope"
                  primary={cyan}
                  secondary={magenta}
                  isPlaying={isPlaying}
                  animOn={animOn}
                  demoClockLoop={demoClockLoop}
                  audioRef={audioRef}
                />
              </div>
            )}
            {overlay.show_queue && (
              <span
                className="canto-mono border px-1.5 py-0.5 font-bold"
                style={{
                  borderColor: hexToRgba(magenta, 0.45),
                  color: magenta,
                  fontSize: fsMeta(10.5),
                }}
              >
                Q:{String(queue.length).padStart(2, "0")}
              </span>
            )}
          </div>
        </div>
        )}

        {/* Scanner Reticle Hero */}
        {resolvedCfg.show_now_playing && (
        <div className="relative z-10">
          {nowPlaying ? (
            <div key={nowPlaying.item.id} className={animOn ? "canto-cyber-glitch-in" : ""}>
              <div className="flex items-center gap-3.5">
                {resolvedCfg.show_cover && (
                <div className="relative shrink-0 p-1" style={{ width: `${coverSizePx + 4}px`, height: `${coverSizePx + 4}px` }}>
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute left-0 top-0 h-2.5 w-2.5 border-l-2 border-t-2"
                    style={{ borderColor: cyan }}
                  />
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute right-0 top-0 h-2.5 w-2.5 border-r-2 border-t-2"
                    style={{ borderColor: cyan }}
                  />
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute bottom-0 left-0 h-2.5 w-2.5 border-b-2 border-l-2"
                    style={{ borderColor: magenta }}
                  />
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute bottom-0 right-0 h-2.5 w-2.5 border-b-2 border-r-2"
                    style={{ borderColor: magenta }}
                  />

                  <div
                    className="relative h-full w-full overflow-hidden border"
                    style={{
                      borderRadius: resolveCoverRadius("2px"),
                      borderColor: hexToRgba(cyan, 0.35),
                      backgroundColor: tokens.isLight ? "rgba(0,0,0,0.06)" : "rgba(2,6,23,0.9)",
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
                          style={{ color: cyan }}
                        >
                          <Music2 className="h-7 w-7" />
                        </div>
                      }
                    />
                    {animOn && isPlaying && (
                      <div
                        aria-hidden="true"
                        className="canto-cyber-scan pointer-events-none absolute inset-x-0 h-[2px]"
                        style={{
                          background: `linear-gradient(90deg, transparent, ${cyan}, #ffffff, ${cyan}, transparent)`,
                          boxShadow: isLiveObs ? undefined : `0 0 8px ${cyan}`,
                        }}
                      />
                    )}
                  </div>
                </div>
                )}

                <div className="min-w-0 flex-1">
                  {resolvedCfg.show_badges && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {badge && (
                      <span
                        className="canto-mono shrink-0 border px-1.5 py-[1px] font-semibold"
                        style={{
                          borderColor: hexToRgba(cyan, 0.45),
                          backgroundColor: hexToRgba(cyan, 0.14),
                          color: tokens.textPrimary,
                          fontSize: fsMeta(10),
                        }}
                      >
                        {badge.label}
                      </span>
                    )}
                    {nowPlaying.effective_mode === "video_stage" && (
                      <span
                        className="canto-mono inline-flex shrink-0 items-center gap-1 border px-1.5 py-[1px]"
                        style={{
                          borderColor: hexToRgba(magenta, 0.5),
                          backgroundColor: hexToRgba(magenta, 0.16),
                          color: tokens.textPrimary,
                          fontSize: fsMeta(10),
                        }}
                      >
                        <Film className="h-3 w-3" /> VIDEO_CH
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
                          className="canto-mono shrink-0 border px-1.5 py-[1px] font-bold"
                          style={{
                            borderColor: hexToRgba(magenta, 0.65),
                            backgroundColor: hexToRgba(magenta, 0.2),
                            color: tokens.textPrimary,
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
                        className="canto-mono min-w-0 max-w-full"
                        style={{ fontSize: fsMeta(11), color: tokens.textMuted }}
                      >
                        <span>REQ://{requesterName}</span>
                      </OverflowAutoScroller>
                    )}
                  </div>
                  )}

                  <BoardSongTitle
                    text={nowPlaying.item.media.title}
                    animOn={animOn}
                    className="mt-1 tracking-wide"
                    style={{
                      color: tokens.textPrimary,
                      fontSize: fsSong(18.5),
                      lineHeight: resolvedCfg.line_height,
                      fontWeight: Math.min(900, resolvedCfg.font_weight + 100),
                      textShadow: tokens.isLight
                        ? undefined
                        : `0 0 10px ${hexToRgba(cyan, 0.3)}`,
                    }}
                  />
                  <OverflowAutoScroller
                    axis="x"
                    disabled={!animOn}
                    className="canto-mono w-full"
                    style={{ fontSize: fsMeta(12.5), color: tokens.textMuted }}
                  >
                    <span>ARTIST // {nowPlaying.item.media.artist || "UNKNOWN"}</span>
                  </OverflowAutoScroller>

                  {/* 24-Cell Segmented LED Progress Matrix */}
                  {resolvedCfg.show_progress && (
                  <div className="mt-2.5 flex items-center gap-2">
                    <div
                      className="grid flex-1 gap-[2px]"
                      style={{ gridTemplateColumns: "repeat(24, minmax(0, 1fr))" }}
                    >
                      {Array.from({ length: LED_CELLS }, (_, idx) => {
                        const lit = idx < litCells;
                        const isHead = idx === Math.max(0, litCells - 1) && litCells > 0;
                        return (
                          <span
                            key={idx}
                            className="h-[6px] transition-colors duration-150"
                            style={{
                              backgroundColor: isHead
                                ? tokens.isLight
                                  ? tokens.textPrimary
                                  : "#ffffff"
                                : lit
                                  ? idx > LED_CELLS * 0.72
                                    ? magenta
                                    : cyan
                                  : tokens.isLight
                                    ? "rgba(42,33,25,0.14)"
                                    : "rgba(148,163,184,0.18)",
                              boxShadow:
                                !isLiveObs && isHead
                                  ? `0 0 8px ${cyan}`
                                  : !isLiveObs && lit
                                    ? `0 0 4px ${hexToRgba(cyan, 0.45)}`
                                    : undefined,
                            }}
                          />
                        );
                      })}
                    </div>
                    <span
                      className="canto-mono shrink-0"
                      style={{ fontSize: fsMeta(11), color: tokens.textSecondary }}
                    >
                      {formatTime(nowPlaying.position_secs)}/{formatTime(nowPlaying.duration_secs)}
                    </span>
                  </div>
                  )}
                </div>
              </div>

              {hasLyrics && nowPlaying.lyric_now && (
                <div
                  className="mt-3 border px-3 py-1.5"
                  style={{
                    borderColor: tokens.innerCardBorderStrong,
                    backgroundColor: tokens.innerCardBg,
                  }}
                >
                  <div className="flex items-start gap-2">
                    <span
                      className="canto-mono mt-0.5 shrink-0 text-[10px] font-bold"
                      style={{ color: magenta }}
                    >
                      LYRIC›
                    </span>
                    <span
                      className="min-w-0 flex-1 whitespace-normal break-words font-bold"
                      style={{
                        color: tokens.textPrimary,
                        fontSize: fsLyric(15),
                        textShadow: tokens.isLight
                          ? undefined
                          : `0 0 10px ${hexToRgba(cyan, 0.48)}`,
                      }}
                    >
                      {nowPlaying.lyric_now.now.text || "[ INSTRUMENTAL ]"}
                    </span>
                  </div>
                  {overlay.show_translation &&
                    nowPlaying.lyric_now.now.text.trim() &&
                    nowPlaying.lyric_trans?.text && (
                      <div
                        className="mt-0.5 whitespace-normal break-words pl-12"
                        style={{ fontSize: fsLyric(12), color: tokens.textMuted }}
                      >
                        {nowPlaying.lyric_trans.text}
                      </div>
                    )}
                </div>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-3 py-2">
              <div
                className="flex h-14 w-14 items-center justify-center border"
                style={{
                  borderColor: hexToRgba(cyan, 0.4),
                  backgroundColor: tokens.innerCardBg,
                }}
              >
                <Music2 className="h-6 w-6" style={{ color: cyan }} />
              </div>
              <div>
                <div
                  className="canto-mono font-bold"
                  style={{ fontSize: fsSong(16), color: tokens.textPrimary }}
                >
                  SIGNAL_IDLE // 等待指令接入
                </div>
                <div
                  className="canto-mono mt-0.5"
                  style={{ fontSize: fsMeta(12), color: tokens.textMuted }}
                >
                  INPUT: 点歌 &lt;歌名&gt; | 点视频 &lt;BV号&gt;
                </div>
              </div>
            </div>
          )}
        </div>
        )}

        {/* Hex-Indexed Data-Matrix Queue */}
        {overlay.show_queue && (
          <div
            className="relative z-10 mt-3 border-t pt-2.5"
            style={{ borderColor: tokens.dividerColor }}
          >
            <div
              className="canto-mono mb-1.5 flex items-center justify-between"
              style={{ fontSize: fsMeta(10.5), color: tokens.textMuted }}
            >
              <span>QUEUE_MATRIX // 待播数据栈</span>
              <span>{queue.length} ENTRIES</span>
            </div>
            {queue.length === 0 ? (
              <div
                className="canto-mono border border-dashed py-2 text-center"
                style={{
                  fontSize: fsQueue(11.5),
                  borderColor: tokens.innerCardBorder,
                  color: tokens.textMuted,
                }}
              >
                [ BUFFER EMPTY · 等待弹幕写入 ]
              </div>
            ) : (
              <BoardQueueScroller
                queue={queue}
                maxVisible={maxVisible}
                autoScroll={queueAutoScroll}
                estRowPx={estRowPx}
                gapClassName="gap-1"
                renderRow={renderMatrixRow}
              />
            )}
          </div>
        )}

        {/* Terminal Prompt Command Marquee */}
        {showMarquee && marqueeText && (
          <BoardMarqueeStrip
            text={marqueeText}
            speedSecs={marqueeSpeed}
            fontSizePx={marqueeFontSize}
            className="canto-mono relative z-10 mt-3 border px-2.5 py-1.5"
            style={{
              borderColor: tokens.innerCardBorder,
              backgroundColor: tokens.innerCardBg,
              color: tokens.textSecondary,
            }}
            prefix={
              <span className="inline-flex shrink-0 items-center gap-1 text-[10.5px] font-bold">
                <span style={{ color: cyan }}>&gt;</span>
                <span
                  className="canto-cursor-blink inline-block h-3 w-1.5"
                  style={{ backgroundColor: magenta }}
                />
              </span>
            }
          />
        )}
      </CantoPlaqueSurface>
    </div>
  );
};
