import React from "react";
import { Film, Music2 } from "lucide-react";
import { CoverImage } from "../../../CoverImage";
import { formatTime, getPriorityBadge, type QueueItem } from "../../../../types";
import { AssetSlot } from "../../../danmaku/platform/primitives/AssetSlot";
import {
  BoardMarqueeStrip,
  BoardQueueScroller,
  BoardScrollText,
  BoardSongTitle,
  type SongBoardProps,
} from "../../boardTypes";
import "../coutureBoards.css";

export const PlaybillBoardRenderer: React.FC<SongBoardProps> = ({
  status,
  nowPlaying,
  queue,
  overlay,
  resolvedCfg,
  coutureCssVars,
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
  ambientOn,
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
      20 * resolvedCfg.card_padding,
  );
  const hasLyrics = Boolean(showEmbeddedLyrics && nowPlaying?.lyric_now);
  const bgOp = resolvedCfg.bg_opacity;
  const showFrame = resolvedCfg.show_stage_frame && resolvedCfg.frame_opacity > 0.01;
  const frameOp = showFrame ? resolvedCfg.frame_opacity : 0;
  const showOrnaments = showFrame && resolvedCfg.show_ornaments;
  const hasShellBounds = showFrame || bgOp > 0.01;
  const coverRadius = resolveCoverRadius("6px");

  const renderRow = (item: QueueItem, rankIdx: number, keyPrefix: string) => {
    const isNext = rankIdx === 0;
    const prio = getPriorityBadge(item.priority, item.sc_price_cny, item.requester);
    return (
      <div
        key={`${keyPrefix}-${item.id}-${rankIdx}`}
        className={`cb-playbill-row ${isNext ? "cb-playbill-row-next" : ""}`}
        style={{
          fontSize: fsQueue(13.5),
          ...(resolvedCfg.card_bg_opacity < 0.99
            ? {
                background:
                  resolvedCfg.card_bg_opacity <= 0.02
                    ? "transparent"
                    : `rgba(255, 250, 240, ${(resolvedCfg.card_bg_opacity * (isNext ? 0.97 : 0.92)).toFixed(2)})`,
                borderColor: resolvedCfg.card_bg_opacity <= 0.02 ? "transparent" : undefined,
              }
            : undefined),
        }}
      >
        <span
          style={{
            minWidth: "24px",
            height: "22px",
            padding: "0 5px",
            borderRadius: "3px",
            display: "grid",
            placeItems: "center",
            background: isNext ? "#8f1d32" : "#f6ead2",
            border: `1px solid ${isNext ? "#d4a052" : "#b58334"}`,
            color: isNext ? "#fef3c7" : "#4a2315",
            fontFamily: "Georgia, serif",
            fontWeight: 900,
            fontSize: fsQueue(11),
            flexShrink: 0,
          }}
        >
          {String(rankIdx + 1).padStart(2, "0")}
        </span>
        {item.playback_mode === "video_stage" && (
          <Film className="h-3.5 w-3.5 shrink-0" style={{ color: "#8f1d32" }} />
        )}
        {prio && (
          <span
            style={{
              padding: "1px 6px",
              borderRadius: "3px",
              background: "#8f1d32",
              border: "1px solid #d4a052",
              color: "#fef3c7",
              fontSize: fsQueue(10),
              fontWeight: 800,
              flexShrink: 0,
            }}
          >
            {prio.shortLabel}
          </span>
        )}
        <BoardScrollText
          animOn={animOn}
          className="flex-1"
          style={{
            color: isNext ? "#6b1128" : "#2b1e16",
            fontWeight: isNext ? Math.min(900, resolvedCfg.font_weight + 100) : resolvedCfg.font_weight,
            textShadow: "none",
          }}
        >
          {item.media.title}
        </BoardScrollText>
        {overlay.show_requester && item.requester.name.trim() && (
          <BoardScrollText
            animOn={animOn}
            className="max-w-[140px] shrink-0"
            style={{ fontSize: fsQueue(11.5), color: "#7c5234", fontWeight: 700, textShadow: "none" }}
          >
            ❖ {item.requester.name}
          </BoardScrollText>
        )}
      </div>
    );
  };

  return (
    <div
      className="cb-root"
      data-canto-couture-board="playbill"
      data-canto-ambient={ambientOn ? "on" : "off"}
      data-canto-ornaments={resolvedCfg.show_ornaments ? "on" : "off"}
      data-canto-color-mode={resolvedCfg.color_mode}
      style={{ width: `${cardWidth}px`, ...coutureCssVars, ...boardTextStyle, color: "#2b1e16" }}
    >
      {bgOp > 0.01 && (
        <div className="cb-layer-bg cb-playbill-bg" style={{ opacity: bgOp }} aria-hidden="true" />
      )}
      {showFrame && (
        <>
          <div className="cb-layer-frame cb-playbill-frame" style={{ opacity: frameOp }} aria-hidden="true" />
          <div className="cb-layer-ornaments" style={{ opacity: frameOp }} aria-hidden="true">
            {showOrnaments && (
              <>
                <AssetSlot
                  src="./danmaku-assets/playbill/playbill-quill-crest.png"
                  alt=""
                  width={560}
                  height={177}
                  className="cb-playbill-crest canto-amb-is-crown"
                />
                <AssetSlot
                  src="./danmaku-assets/playbill/playbill-gold-corner.png"
                  alt=""
                  width={280}
                  height={279}
                  className="cb-playbill-corner"
                  style={{ top: "24px", left: "14px" }}
                />
                <AssetSlot
                  src="./danmaku-assets/playbill/playbill-gold-corner.png"
                  alt=""
                  width={280}
                  height={279}
                  className="cb-playbill-corner"
                  style={{ top: "24px", right: "14px", transform: "scaleX(-1)" }}
                />
                <AssetSlot
                  src="./danmaku-assets/playbill/playbill-gold-corner.png"
                  alt=""
                  width={280}
                  height={279}
                  className="cb-playbill-corner"
                  style={{ bottom: "16px", left: "14px", transform: "scaleY(-1)" }}
                />
                <AssetSlot
                  src="./danmaku-assets/playbill/playbill-gold-corner.png"
                  alt=""
                  width={280}
                  height={279}
                  className="cb-playbill-corner"
                  style={{ bottom: "16px", right: "14px", transform: "scale(-1, -1)" }}
                />
                <AssetSlot
                  src="./danmaku-assets/playbill/playbill-tassel-bookmark.png"
                  alt=""
                  width={67}
                  height={260}
                  className="cb-playbill-tassel canto-amb-is-tassel"
                />
                <span className="canto-amb-glint canto-amb-glint-1" style={{ top: "40px", left: "24%" }} />
                <span className="canto-amb-glint canto-amb-glint-2" style={{ top: "40px", right: "24%" }} />
              </>
            )}
            {resolvedCfg.show_board_header && boardTitle && (
              <div
                className="cb-playbill-plaque"
                style={{ fontSize: fsTitle(12.5), fontFamily: boardFontFamily || undefined }}
              >
                <span style={{ color: "#8f1d32" }}>❖</span>
                <span>{boardTitle}</span>
                <span style={{ color: "#8f1d32" }}>❖</span>
              </div>
            )}
          </div>
        </>
      )}

      <div
        className="cb-layer-content"
        style={{
          padding: hasShellBounds
            ? `${Math.round(80 * resolvedCfg.card_padding)}px ${Math.round(36 * resolvedCfg.card_padding)}px ${Math.round(38 * resolvedCfg.card_padding)}px ${Math.round(36 * resolvedCfg.card_padding)}px`
            : `${Math.round(12 * resolvedCfg.card_padding)}px`,
          opacity: resolvedCfg.text_opacity,
        }}
      >
        {resolvedCfg.show_now_playing && (
          <div
            className={`cb-playbill-hero ${animOn ? "animate-track-enter" : ""}`}
            style={
              resolvedCfg.card_bg_opacity < 0.99
                ? {
                    background:
                      resolvedCfg.card_bg_opacity <= 0.02
                        ? "transparent"
                        : `linear-gradient(120deg, rgba(255, 252, 245, ${(0.98 * resolvedCfg.card_bg_opacity).toFixed(2)}) 0%, rgba(248, 236, 212, ${(0.96 * resolvedCfg.card_bg_opacity).toFixed(2)}) 100%)`,
                    borderColor: resolvedCfg.card_bg_opacity <= 0.02 ? "transparent" : undefined,
                    boxShadow: resolvedCfg.card_bg_opacity <= 0.02 ? "none" : undefined,
                  }
                : undefined
            }
          >
            {nowPlaying ? (
              <div className="relative z-10 flex items-center gap-3.5">
                {resolvedCfg.show_cover && (
                  <div
                    className="relative shrink-0 overflow-hidden"
                    style={{
                      width: `${coverSizePx}px`,
                      height: `${coverSizePx}px`,
                      borderRadius: coverRadius,
                      border: "1.6px solid #b58334",
                      boxShadow: "0 3px 8px rgba(72, 40, 14, 0.22)",
                      backgroundColor: "#fbf5e6",
                    }}
                  >
                    <CoverImage
                      src={resolvedCoverUrl}
                      alt={nowPlaying.item.media.title}
                      className="h-full w-full object-cover"
                      serverPort={serverPort}
                      fallback={
                        <div className="flex h-full w-full items-center justify-center text-amber-900">
                          <Music2 className="h-7 w-7" />
                        </div>
                      }
                    />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  {resolvedCfg.show_badges && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        style={{
                          padding: "1px 8px",
                          borderRadius: "3px",
                          background: "#8f1d32",
                          border: "1px solid #ebd08c",
                          color: "#fef3c7",
                          fontSize: fsMeta(10.5),
                          fontWeight: 800,
                        }}
                      >
                        PROGRAM · NOW
                      </span>
                      {badge && (
                        <span
                          style={{
                            padding: "1px 7px",
                            borderRadius: "3px",
                            background: "rgba(181, 131, 52, 0.16)",
                            border: "1px solid rgba(181, 131, 52, 0.52)",
                            color: "#5c2d12",
                            fontSize: fsMeta(10.5),
                            fontWeight: 800,
                          }}
                        >
                          {badge.label}
                        </span>
                      )}
                      {overlay.show_requester && requesterName && (
                        <BoardScrollText
                          animOn={animOn}
                          className="max-w-full"
                          style={{ fontSize: fsMeta(11.5), color: "#8f1d32", fontWeight: 700, textShadow: "none" }}
                        >
                          点曲 · {requesterName}
                        </BoardScrollText>
                      )}
                    </div>
                  )}
                  <BoardSongTitle
                    text={nowPlaying.item.media.title}
                    animOn={animOn}
                    className="mt-1"
                    style={{
                      fontSize: fsSong(18.5),
                      color: "#2b1e16",
                      lineHeight: resolvedCfg.line_height,
                      fontWeight: Math.min(900, resolvedCfg.font_weight + 100),
                      textShadow: "none",
                    }}
                  />
                  <BoardScrollText
                    animOn={animOn}
                    className="w-full"
                    style={{ fontSize: fsMeta(13), color: "#6e503d", fontWeight: 600, textShadow: "none" }}
                  >
                    {nowPlaying.item.media.artist || "未知歌手"}
                  </BoardScrollText>
                  {resolvedCfg.show_progress && (
                    <div className="mt-2 flex items-center gap-2">
                      <span
                        className="canto-mono shrink-0"
                        style={{ fontSize: fsMeta(11), color: "#6e503d", fontWeight: 700, textShadow: "none" }}
                      >
                        {formatTime(nowPlaying.position_secs)}
                      </span>
                      <div className="relative h-[4px] flex-1 rounded-full bg-amber-900/18">
                        <div
                          className="relative h-full rounded-full transition-[width] duration-300"
                          style={{
                            width: `${pct}%`,
                            backgroundImage: "linear-gradient(90deg, #8f1d32, #d4a052)",
                          }}
                        />
                      </div>
                      <span
                        className="canto-mono shrink-0"
                        style={{ fontSize: fsMeta(11), color: "#7c5234", textShadow: "none" }}
                      >
                        {formatTime(nowPlaying.duration_secs)}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="relative z-10 py-2">
                <div className="font-extrabold" style={{ fontSize: fsSong(16.5), color: "#2b1e16", textShadow: "none" }}>
                  鎏金暖笺 · 静候开幕...
                </div>
                <div style={{ fontSize: fsMeta(12), color: "#6e503d", textShadow: "none" }}>
                  发送「点歌 歌名」为今宵演出添写序曲
                </div>
              </div>
            )}

            {hasLyrics && nowPlaying?.lyric_now && (
              <div
                className="relative z-10 mt-2 rounded border-l-2 px-2.5 py-1"
                style={{
                  borderLeftColor: "#8f1d32",
                  background: "rgba(181, 131, 52, 0.1)",
                }}
              >
                <div
                  className="whitespace-normal break-words font-bold"
                  style={{ fontSize: fsLyric(14.5), color: "#2b1e16", textShadow: "none" }}
                >
                  {nowPlaying.lyric_now.now.text || "❖ 幕间演奏 ❖"}
                </div>
                {overlay.show_translation && nowPlaying.lyric_trans?.text && (
                  <div
                    className="whitespace-normal break-words"
                    style={{ fontSize: fsLyric(11.5), color: "#6e503d", textShadow: "none" }}
                  >
                    {nowPlaying.lyric_trans.text}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {overlay.show_queue && (
          <div className="mt-3">
            <div
              className="canto-mono mb-1.5 flex items-center justify-between"
              style={{ fontSize: fsMeta(11), color: "#8f1d32", fontWeight: 800, textShadow: "none" }}
            >
              <span>❖ ENCORE PROGRAM // 剧场待播单</span>
              <span style={{ color: "#4a2315" }}>{queue.length} ACTS</span>
            </div>
            {queue.length === 0 ? (
              <div
                className="py-2 text-center"
                style={{ fontSize: fsQueue(12.5), color: "#6e503d", textShadow: "none" }}
              >
                节目单尚有空席 · 发送弹幕点歌 ❖
              </div>
            ) : (
              <BoardQueueScroller
                queue={queue}
                maxVisible={maxVisible}
                autoScroll={queueAutoScroll}
                estRowPx={estRowPx}
                gapClassName="gap-1.5"
                renderRow={renderRow}
              />
            )}
          </div>
        )}

        {/* Playbill Command Footer (normal flow — scales cleanly up to 36px!) */}
        {showMarquee && (
          <div className="cb-playbill-footer">
            <div className="min-w-0 flex-1 overflow-hidden">
              {marqueeText ? (
                <BoardMarqueeStrip
                  text={marqueeText}
                  speedSecs={marqueeSpeed}
                  fontSizePx={marqueeFontSize}
                  className="w-full"
                  style={{ color: "#fef3c7" }}
                  prefix={<span style={{ color: "#ebd08c" }}>❖</span>}
                />
              ) : (
                <BoardScrollText animOn={animOn} className="w-full text-[10px] font-bold text-amber-100">
                  ❖ GRAND PLAYBILL · {isPlaying ? "ACT IN PROGRESS" : "INTERMISSION"}
                </BoardScrollText>
              )}
            </div>
            <span
              style={{
                fontSize: "10px",
                fontWeight: 800,
                fontFamily: boardFontFamily || "Georgia, Songti SC, serif",
                color: "#ebd08c",
                flexShrink: 0,
              }}
            >
              {isPlaying ? "ON STAGE" : "STANDBY"}
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
