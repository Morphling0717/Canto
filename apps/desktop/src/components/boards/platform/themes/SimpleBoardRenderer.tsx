import React from "react";
import { Film, Music2 } from "lucide-react";
import { CoverImage } from "../../../CoverImage";
import { formatTime, getPriorityBadge, type QueueItem } from "../../../../types";
import {
  computeRelativeLuminance,
  hexToRgbTuple,
  themeRgba,
} from "../../../theme/cantoThemeSuites";
import { OverflowAutoScroller } from "../../../danmaku/platform/primitives/OverflowAutoScroller";
import {
  BoardMarqueeStrip,
  BoardQueueScroller,
  BoardSongTitle,
  type SongBoardProps,
} from "../../boardTypes";

function safeHex(raw: string | undefined | null, fallback: string): string {
  const t = (raw ?? "").trim();
  return t && hexToRgbTuple(t) ? t : fallback;
}

function contrastRatio(hexA: string, hexB: string): number {
  const a = computeRelativeLuminance(hexA);
  const b = computeRelativeLuminance(hexB);
  const hi = Math.max(a, b);
  const lo = Math.min(a, b);
  return (hi + 0.05) / (lo + 0.05);
}

function resolveContrastSafeHex(
  raw: string | undefined | null,
  surfaceHex: string,
  fallback: string,
  minContrast = 3.2,
): string {
  const candidate = safeHex(raw, "");
  if (!candidate) return fallback;
  return contrastRatio(candidate, surfaceHex) >= minContrast ? candidate : fallback;
}

/**
 * Minimalist Customizable Song Board (`simple` / 极简自定义) for `BRD-01 标准主舞台`.
 * Zero ornaments, crisp rounded geometry, 100% driven by user-picked per-module colors
 * (`bg_color`, `frame_border_color`, `card_bg_color`, `card_border_color`,
 * `accent_color`, `accent_secondary_color`, `text_color`, `muted_text_color`, `stroke_color`)
 * and `corner_radius`. Zero truncation everywhere.
 */
export const SimpleBoardRenderer: React.FC<SongBoardProps> = ({
  status,
  nowPlaying,
  queue,
  overlay,
  resolvedCfg,
  tokens,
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
  serverPort,
}) => {
  const isPlaying = status === "playing";
  const maxVisible = Math.max(1, overlay.max_visible_queue || 5);
  const estRowPx = Math.round(
    14 * fontScale * resolvedCfg.queue_font_scale * Math.max(1.25, resolvedCfg.line_height) +
      22 * resolvedCfg.card_padding,
  );
  const hasLyrics = Boolean(showEmbeddedLyrics && nowPlaying?.lyric_now);

  const bgHex = safeHex(resolvedCfg.bg_color, "#111520");
  const isLight = computeRelativeLuminance(bgHex) > 0.44;
  const accentHex = safeHex(resolvedCfg.accent_color, isLight ? "#2563eb" : "#38bdf8");
  const secondaryHex = safeHex(
    resolvedCfg.accent_secondary_color,
    isLight ? "#7c3aed" : "#a78bfa",
  );
  const frameBorderHex = safeHex(
    resolvedCfg.frame_border_color,
    isLight ? "#cbd5e1" : "#334155",
  );
  const cardBgHex = safeHex(
    resolvedCfg.card_bg_color,
    isLight ? "#f4f6fa" : "#1b2234",
  );
  const cardBorderHex = safeHex(
    resolvedCfg.card_border_color,
    isLight ? "#dde3ee" : "#334155",
  );
  const cardIsLight = computeRelativeLuminance(cardBgHex) > 0.44;
  const textHex = resolveContrastSafeHex(
    resolvedCfg.text_color,
    cardBgHex,
    cardIsLight ? "#1e293b" : "#f8fafc",
    3.5,
  );
  const mutedHex = resolveContrastSafeHex(
    resolvedCfg.muted_text_color,
    cardBgHex,
    cardIsLight ? "#475569" : "#94a3b8",
    3.0,
  );

  const outerRadius = Math.max(0, Math.min(36, resolvedCfg.corner_radius));
  const innerRadius = Math.max(4, Math.min(28, outerRadius - 4));
  const bgOp = resolvedCfg.bg_opacity;
  const showFrame = resolvedCfg.show_stage_frame && resolvedCfg.frame_opacity > 0.01;
  const cardOp = resolvedCfg.card_bg_opacity;
  const padPx = Math.round(16 * resolvedCfg.card_padding);
  const coverRadius = resolveCoverRadius(`${Math.min(14, innerRadius)}px`);
  const accentPillText = computeRelativeLuminance(accentHex) > 0.48 ? "#0f172a" : "#ffffff";

  const renderRow = (item: QueueItem, rankIdx: number, keyPrefix: string) => {
    const isNext = rankIdx === 0;
    const prio = getPriorityBadge(item.priority, item.sc_price_cny, item.requester);
    return (
      <div
        key={`${keyPrefix}-${item.id}-${rankIdx}`}
        data-canto-part="queue-row"
        className="flex items-center gap-2.5 px-3 py-2"
        style={{
          fontSize: fsQueue(13.5),
          borderRadius: `${Math.max(4, innerRadius - 2)}px`,
          backgroundColor:
            cardOp > 0.01
              ? isNext
                ? themeRgba(accentHex, Math.min(0.24, cardOp * 0.28))
                : themeRgba(cardBgHex, cardOp)
              : "transparent",
          border:
            cardOp > 0.01
              ? `1px solid ${
                  isNext
                    ? themeRgba(accentHex, 0.55)
                    : themeRgba(cardBorderHex, Math.max(0.32, cardOp))
                }`
              : "1px solid transparent",
        }}
      >
        <span
          className="shrink-0 font-mono font-bold tabular-nums"
          style={{
            fontSize: fsQueue(11.5),
            color: isNext ? accentHex : mutedHex,
            minWidth: "20px",
          }}
        >
          {String(rankIdx + 1).padStart(2, "0")}
        </span>
        {item.playback_mode === "video_stage" && (
          <Film className="h-3.5 w-3.5 shrink-0" style={{ color: accentHex }} />
        )}
        {prio && (
          <span
            className="shrink-0 rounded-md px-1.5 py-0.5 font-bold"
            style={{
              fontSize: fsQueue(10),
              backgroundColor: themeRgba(accentHex, isLight ? 0.16 : 0.24),
              color: isNext ? accentHex : textHex,
            }}
          >
            {prio.shortLabel}
          </span>
        )}
        <OverflowAutoScroller
          axis="x"
          disabled={!animOn}
          className="min-w-0 flex-1"
        >
          <span
            style={{
              fontWeight: isNext ? Math.min(900, resolvedCfg.font_weight + 100) : resolvedCfg.font_weight,
              color: textHex,
            }}
          >
            {item.media.title}
          </span>
        </OverflowAutoScroller>
        {overlay.show_requester && item.requester.name.trim() && (
          <OverflowAutoScroller
            axis="x"
            disabled={!animOn}
            className="max-w-[34%] shrink-0"
          >
            <span
              style={{
                fontSize: fsQueue(11.5),
                color: mutedHex,
                fontWeight: 600,
              }}
            >
              {item.requester.name}
            </span>
          </OverflowAutoScroller>
        )}
      </div>
    );
  };

  return (
    <div
      data-canto-simple-board="true"
      data-canto-polarity={isLight ? "light" : "dark"}
      style={{
        width: `${cardWidth}px`,
        borderRadius: `${outerRadius}px`,
        backgroundColor: bgOp > 0.01 ? themeRgba(bgHex, bgOp) : "transparent",
        border: showFrame
          ? `1.5px solid ${themeRgba(frameBorderHex, resolvedCfg.frame_opacity)}`
          : "1.5px solid transparent",
        boxShadow:
          bgOp > 0.05
            ? isLight
              ? "0 10px 28px rgba(15, 23, 42, 0.10)"
              : "0 12px 32px rgba(0, 0, 0, 0.36)"
            : "none",
        padding: `${padPx}px`,
        ...boardTextStyle,
        color: textHex,
      }}
    >
      <div style={{ opacity: resolvedCfg.text_opacity }} className="space-y-3">
        {/* Clean Header Row */}
        {resolvedCfg.show_board_header && boardTitle?.trim() && (
          <div
            className="flex items-center justify-between gap-3 pb-2"
            style={{
              borderBottom: `1px solid ${themeRgba(cardBorderHex, 0.55)}`,
            }}
          >
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: accentHex }}
              />
              <OverflowAutoScroller axis="x" disabled={!animOn} className="min-w-0 flex-1">
                <span
                  className="font-bold tracking-tight"
                  style={{ fontSize: fsTitle(15), color: textHex }}
                >
                  {boardTitle}
                </span>
              </OverflowAutoScroller>
            </div>
            {overlay.show_queue && (
              <span
                className="shrink-0 rounded-full px-2 py-0.5 font-mono font-semibold"
                style={{
                  fontSize: fsMeta(10.5),
                  backgroundColor: themeRgba(accentHex, isLight ? 0.14 : 0.2),
                  color: accentHex,
                }}
              >
                {queue.length} 首
              </span>
            )}
          </div>
        )}

        {/* Now Playing Hero Card */}
        {resolvedCfg.show_now_playing && (
          <div
            className={animOn ? "animate-track-enter" : undefined}
            style={{
              borderRadius: `${innerRadius}px`,
              backgroundColor: cardOp > 0.01 ? themeRgba(cardBgHex, cardOp) : "transparent",
              border:
                cardOp > 0.01
                  ? `1px solid ${themeRgba(cardBorderHex, Math.max(0.35, cardOp))}`
                  : "1px solid transparent",
              padding: `${Math.round(12 * resolvedCfg.card_padding)}px`,
            }}
          >
            {nowPlaying ? (
              <div className="space-y-2.5">
                <div className="flex items-center gap-3.5">
                  {resolvedCfg.show_cover && (
                    <div
                      className="shrink-0 overflow-hidden"
                      style={{
                        width: `${coverSizePx}px`,
                        height: `${coverSizePx}px`,
                        borderRadius: coverRadius,
                        border: `1.5px solid ${themeRgba(accentHex, 0.5)}`,
                        backgroundColor: themeRgba(bgHex, 0.6),
                      }}
                    >
                      <CoverImage
                        src={resolvedCoverUrl}
                        alt={nowPlaying.item.media.title}
                        className="h-full w-full object-cover"
                        serverPort={serverPort}
                        fallback={
                          <div className="flex h-full w-full items-center justify-center">
                            <Music2 className="h-6 w-6" style={{ color: mutedHex }} />
                          </div>
                        }
                      />
                    </div>
                  )}

                  <div className="min-w-0 flex-1 space-y-1">
                    {resolvedCfg.show_badges && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className="rounded-md px-1.5 py-0.5 font-bold"
                          style={{
                            fontSize: fsMeta(10),
                            backgroundColor: accentHex,
                            color: accentPillText,
                          }}
                        >
                          {isPlaying ? "正在播放" : "未播放"}
                        </span>
                        {badge && (
                          <span
                            className="rounded-md px-1.5 py-0.5 font-semibold"
                            style={{
                              fontSize: fsMeta(10),
                              backgroundColor: themeRgba(cardBorderHex, isLight ? 0.35 : 0.45),
                              color: textHex,
                            }}
                          >
                            {badge.label}
                          </span>
                        )}
                        {overlay.show_requester && requesterName && (
                          <OverflowAutoScroller
                            axis="x"
                            disabled={!animOn}
                            className="min-w-0 max-w-full"
                          >
                            <span
                              className="font-semibold"
                              style={{ fontSize: fsMeta(11), color: secondaryHex }}
                            >
                              点歌 · {requesterName}
                            </span>
                          </OverflowAutoScroller>
                        )}
                      </div>
                    )}

                    <BoardSongTitle
                      text={nowPlaying.item.media.title}
                      style={{
                        fontSize: fsSong(19),
                        lineHeight: resolvedCfg.line_height,
                        fontWeight: Math.min(900, resolvedCfg.font_weight + 100),
                        color: textHex,
                      }}
                      animOn={animOn}
                    />

                    {nowPlaying.item.media.artist && (
                      <OverflowAutoScroller axis="x" disabled={!animOn}>
                        <span
                          className="font-medium"
                          style={{ fontSize: fsMeta(12.5), color: mutedHex }}
                        >
                          {nowPlaying.item.media.artist}
                        </span>
                      </OverflowAutoScroller>
                    )}

                    {resolvedCfg.show_progress && (
                      <div className="flex items-center gap-2 pt-1">
                        <span
                          className="shrink-0 font-mono tabular-nums"
                          style={{ fontSize: fsMeta(11), color: mutedHex }}
                        >
                          {formatTime(nowPlaying.position_secs)}
                        </span>
                        <div
                          className="h-1.5 flex-1 overflow-hidden rounded-full"
                          style={{
                            backgroundColor: themeRgba(
                              cardBorderHex,
                              isLight ? 0.45 : 0.55,
                            ),
                          }}
                        >
                          <div
                            className="h-full rounded-full transition-[width] duration-300"
                            style={{
                              width: `${pct}%`,
                              background: `linear-gradient(90deg, ${accentHex}, ${secondaryHex})`,
                            }}
                          />
                        </div>
                        <span
                          className="shrink-0 font-mono tabular-nums"
                          style={{ fontSize: fsMeta(11), color: mutedHex }}
                        >
                          {formatTime(nowPlaying.duration_secs)}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {hasLyrics && nowPlaying.lyric_now && (
                  <div
                    className="space-y-0.5 rounded-lg px-3 py-2"
                    style={{
                      backgroundColor: themeRgba(bgHex, isLight ? 0.55 : 0.45),
                      border: `1px solid ${themeRgba(cardBorderHex, 0.45)}`,
                    }}
                  >
                    <div
                      className="whitespace-normal break-words font-semibold leading-snug"
                      style={{ fontSize: fsLyric(13.5), color: textHex }}
                    >
                      {nowPlaying.lyric_now.now.text || "间奏"}
                    </div>
                    {overlay.show_translation && nowPlaying.lyric_trans?.text && (
                      <div
                        className="whitespace-normal break-words leading-snug"
                        style={{ fontSize: fsLyric(12), color: mutedHex }}
                      >
                        {nowPlaying.lyric_trans.text}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="py-3 text-center">
                <div className="font-bold" style={{ fontSize: fsSong(16), color: textHex }}>
                  等待点歌
                </div>
                <div className="mt-0.5" style={{ fontSize: fsMeta(12), color: mutedHex }}>
                  发送「点歌 歌名」即可点歌
                </div>
              </div>
            )}
          </div>
        )}

        {/* Queue Section */}
        {overlay.show_queue && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between px-1">
              <span
                className="font-semibold"
                style={{ fontSize: fsMeta(11.5), color: mutedHex }}
              >
                待播歌单
              </span>
              <span
                className="font-mono font-semibold"
                style={{ fontSize: fsMeta(11), color: mutedHex }}
              >
                {queue.length} 首
              </span>
            </div>
            {queue.length === 0 ? (
              <div
                className="py-2 text-center"
                style={{ fontSize: fsQueue(12.5), color: mutedHex }}
              >
                暂无待播歌曲
              </div>
            ) : (
              <BoardQueueScroller
                queue={queue}
                maxVisible={maxVisible}
                estRowPx={estRowPx}
                autoScroll={queueAutoScroll}
                renderRow={renderRow}
                gapClassName="gap-1.5"
              />
            )}
          </div>
        )}

        {/* Bottom Command Marquee */}
        {showMarquee && marqueeText && (
          <div
            className="pt-2"
            style={{
              borderTop: `1px solid ${themeRgba(cardBorderHex, 0.55)}`,
            }}
          >
            <BoardMarqueeStrip
              text={marqueeText}
              speedSecs={marqueeSpeed}
              fontSizePx={marqueeFontSize}
              className="rounded-lg px-2.5 py-1.5"
              style={{
                backgroundColor: cardOp > 0.01 ? themeRgba(cardBgHex, cardOp * 0.78) : "transparent",
                borderColor: tokens.innerCardBorder,
                color: textHex,
              }}
              prefix={
                <span
                  className="shrink-0 font-bold"
                  style={{ color: accentHex, fontSize: fsMeta(10.5) }}
                >
                  点歌指令
                </span>
              }
            />
          </div>
        )}
      </div>
    </div>
  );
};
