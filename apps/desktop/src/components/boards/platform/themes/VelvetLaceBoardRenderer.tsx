import React from "react";
import { Film, Music2 } from "lucide-react";
import { CoverImage } from "../../../CoverImage";
import { formatTime, getPriorityBadge, type QueueItem } from "../../../../types";
import { AssetSlot } from "../../../danmaku/platform/primitives/AssetSlot";
import { BoardMarqueeStrip, BoardQueueScroller, BoardScrollText, BoardSongTitle, type SongBoardProps } from "../../boardTypes";
import "../coutureBoards.css";

export const VelvetLaceBoardRenderer: React.FC<SongBoardProps> = ({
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
  const heroTransparent = resolvedCfg.card_bg_opacity <= 0.35;
  const hasLyrics = Boolean(showEmbeddedLyrics && nowPlaying?.lyric_now);
  const bgOp = resolvedCfg.bg_opacity;
  const showFrame = resolvedCfg.show_stage_frame && resolvedCfg.frame_opacity > 0.01;
  const frameOp = showFrame ? resolvedCfg.frame_opacity : 0;
  const showOrnaments = showFrame && resolvedCfg.show_ornaments;
  const hasShellBounds = showFrame || bgOp > 0.01;
  const coverRadius = resolveCoverRadius("10px");

  const renderRow = (item: QueueItem, rankIdx: number, keyPrefix: string) => {
    const isNext = rankIdx === 0;
    const prio = getPriorityBadge(item.priority, item.sc_price_cny, item.requester);
    return (
      <div
        key={`${keyPrefix}-${item.id}-${rankIdx}`}
        className={`cb-velvet-row ${isNext ? "cb-velvet-row-next" : ""}`}
        style={{
          fontSize: fsQueue(13.5),
          ...(resolvedCfg.card_bg_opacity < 0.99
            ? {
                background:
                  resolvedCfg.card_bg_opacity <= 0.02
                    ? "transparent"
                    : `rgba(50, 14, 34, ${(resolvedCfg.card_bg_opacity * (isNext ? 0.92 : 0.85)).toFixed(2)})`,
                borderColor: resolvedCfg.card_bg_opacity <= 0.02 ? "transparent" : undefined,
              }
            : undefined),
        }}
      >
        <span
          style={{
            padding: "1px 8px",
            borderRadius: "999px",
            background: isNext
              ? "linear-gradient(90deg, #be123c, #9d174d)"
              : "rgba(94, 20, 56, 0.94)",
            border: `1px solid ${isNext ? "#fde68a" : "rgba(251, 207, 232, 0.72)"}`,
            color: "#fff5f7",
            fontFamily: "ui-monospace, monospace",
            fontWeight: 800,
            fontSize: fsQueue(11),
            flexShrink: 0,
          }}
        >
          ♡ {String(rankIdx + 1).padStart(2, "0")}
        </span>
        {item.playback_mode === "video_stage" && (
          <Film className="h-3.5 w-3.5 shrink-0" style={{ color: "#fda4af" }} />
        )}
        {prio && (
          <span
            style={{
              padding: "1px 6px",
              borderRadius: "999px",
              background: "#fde68a",
              color: "#4c0519",
              fontSize: fsQueue(10),
              fontWeight: 900,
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
            color: isNext ? "#ffffff" : "#ffe4ec",
            fontWeight: isNext ? Math.min(900, resolvedCfg.font_weight + 100) : resolvedCfg.font_weight,
          }}
        >
          {item.media.title}
        </BoardScrollText>
        {overlay.show_requester && item.requester.name.trim() && (
          <BoardScrollText
            animOn={animOn}
            className="max-w-[140px] shrink-0"
            style={{ fontSize: fsQueue(11.5), color: "#fbcfe8" }}
          >
            {item.requester.name}
          </BoardScrollText>
        )}
      </div>
    );
  };

  return (
    <div
      className="cb-root"
      data-canto-couture-board="velvet_lace"
      data-canto-ambient={ambientOn ? "on" : "off"}
      data-canto-ornaments={resolvedCfg.show_ornaments ? "on" : "off"}
      data-canto-color-mode={resolvedCfg.color_mode}
      style={{ width: `${cardWidth}px`, ...coutureCssVars, ...boardTextStyle, color: "#fff5f7" }}
    >
      {bgOp > 0.01 && (
        <div className="cb-layer-bg cb-velvet-bg" style={{ opacity: bgOp }} aria-hidden="true" />
      )}
      {showFrame && (
        <>
          <div className="cb-layer-frame cb-velvet-frame" style={{ opacity: frameOp }} aria-hidden="true" />
          <div className="cb-velvet-stitch canto-amb-is-lace" style={{ opacity: frameOp }} aria-hidden="true" />
          <div className="cb-layer-ornaments" style={{ opacity: frameOp }} aria-hidden="true">
            {showOrnaments && (
              <>
                <span className="cb-velvet-pearl" style={{ top: "30px", left: "28px" }} />
                <span className="cb-velvet-pearl" style={{ top: "30px", right: "28px" }} />
                <span className="cb-velvet-pearl" style={{ bottom: "32px", left: "28px" }} />
                <span className="cb-velvet-pearl" style={{ bottom: "32px", right: "28px" }} />
                <AssetSlot
                  src="./danmaku-assets/velvet_lace/velvet-bow-hero.png"
                  alt=""
                  width={322}
                  height={340}
                  className="cb-velvet-bow-top canto-amb-is-bow-tr"
                />
                <AssetSlot
                  src="./danmaku-assets/velvet_lace/velvet-bow-hero.png"
                  alt=""
                  width={322}
                  height={340}
                  className="cb-velvet-bow-bot canto-amb-is-bow-bl"
                />
              </>
            )}
            {resolvedCfg.show_board_header && boardTitle && (
              <div
                className="cb-velvet-header"
                style={{ fontSize: fsTitle(13), fontFamily: boardFontFamily || undefined }}
              >
                <span style={{ color: "var(--couture-accent, #fda4af)" }}>··· ♡</span>
                <span>{boardTitle}</span>
                <span style={{ color: "var(--couture-accent, #fda4af)" }}>♡ ···</span>
              </div>
            )}
          </div>
        </>
      )}

      <div
        className="cb-layer-content"
        style={{
          padding: hasShellBounds
            ? `${Math.round(60 * resolvedCfg.card_padding)}px ${Math.round(38 * resolvedCfg.card_padding)}px ${Math.round(40 * resolvedCfg.card_padding)}px ${Math.round(38 * resolvedCfg.card_padding)}px`
            : `${Math.round(12 * resolvedCfg.card_padding)}px`,
          opacity: resolvedCfg.text_opacity,
        }}
      >
        {/* Porcelain-Cream Silk Scalloped-Lace Now-Playing Invitation */}
        {resolvedCfg.show_now_playing && (
        <div
          className={`cb-velvet-silk-hero ${animOn ? "animate-track-enter" : ""}`}
          style={
            resolvedCfg.card_bg_opacity < 0.99
              ? {
                  background:
                    resolvedCfg.card_bg_opacity <= 0.02
                      ? "transparent"
                      : `linear-gradient(122deg, rgba(255, 245, 247, ${(0.98 * resolvedCfg.card_bg_opacity).toFixed(2)}) 0%, rgba(252, 231, 243, ${(0.97 * resolvedCfg.card_bg_opacity).toFixed(2)}) 100%)`,
                  color: resolvedCfg.card_bg_opacity <= 0.35 ? "#fff5f7" : "#4c0519",
                }
              : undefined
          }
        >
          {resolvedCfg.show_ornaments && (
            <AssetSlot
              src="./danmaku-assets/velvet_lace/velvet-rose-brooch.png"
              alt=""
              width={203}
              height={300}
              className="canto-ornament-hue-target"
              style={{
                position: "absolute",
                right: "10px",
                top: "8px",
                width: "28px",
                height: "auto",
                opacity: 0.92,
                pointerEvents: "none",
              }}
            />
          )}
          {nowPlaying ? (
            <div className="flex items-center gap-3.5">
              {resolvedCfg.show_cover && (
                <div
                  className="relative shrink-0 overflow-hidden"
                  style={{
                    width: `${coverSizePx}px`,
                    height: `${coverSizePx}px`,
                    borderRadius: coverRadius,
                    border: "1.6px solid #be123c",
                    boxShadow: "0 3px 8px rgba(76, 5, 25, 0.25)",
                    backgroundColor: "#fce7f3",
                  }}
                >
                  <CoverImage
                    src={resolvedCoverUrl}
                    alt={nowPlaying.item.media.title}
                    className="h-full w-full object-cover"
                    serverPort={serverPort}
                    fallback={
                      <div className="flex h-full w-full items-center justify-center text-rose-800">
                        <Music2 className="h-7 w-7" />
                      </div>
                    }
                  />
                </div>
              )}
              <div className="min-w-0 flex-1">
                {resolvedCfg.show_badges && (
                  <div className="flex flex-wrap items-center gap-1.5 pr-7">
                    <span
                      style={{
                        padding: "1px 8px",
                        borderRadius: "999px",
                        background: "linear-gradient(90deg, #881337, #be123c)",
                        color: "#fff5f7",
                        fontSize: fsMeta(10.5),
                        fontWeight: 800,
                      }}
                    >
                      ♡ 正在演唱
                    </span>
                    {badge && (
                      <span
                        style={{
                          padding: "1px 7px",
                          borderRadius: "999px",
                          background: "rgba(136, 19, 55, 0.12)",
                          border: "1px solid rgba(157, 23, 77, 0.45)",
                          color: "#881337",
                          fontSize: fsMeta(10.5),
                          fontWeight: 800,
                        }}
                      >
                        {badge.label}
                      </span>
                    )}
                    {overlay.show_requester && requesterName && (
                      <BoardScrollText animOn={animOn} className="max-w-full" style={{ fontSize: fsMeta(11.5), color: "#9d174d", fontWeight: 700 }}>
                        点播 · {requesterName}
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
                    color: heroTransparent ? "#fff5f7" : "#4c0519",
                    lineHeight: resolvedCfg.line_height,
                    fontWeight: Math.min(900, resolvedCfg.font_weight + 100),
                    textShadow: heroTransparent ? undefined : "none",
                  }}
                />
                <BoardScrollText
                  animOn={animOn}
                  className="w-full"
                  style={{
                    fontSize: fsMeta(13),
                    color: heroTransparent ? "#fbcfe8" : "#881337",
                    fontWeight: resolvedCfg.font_weight,
                    textShadow: heroTransparent ? undefined : "none",
                  }}
                >
                  {nowPlaying.item.media.artist || "未知歌手"}
                </BoardScrollText>
                {resolvedCfg.show_progress && (
                  <div className="mt-2 flex items-center gap-2">
                    <span className="canto-mono shrink-0" style={{ fontSize: fsMeta(11), color: "#881337", fontWeight: 700, textShadow: "none" }}>
                      {formatTime(nowPlaying.position_secs)}
                    </span>
                    <div className="relative h-[4px] flex-1 rounded-full bg-rose-950/18">
                      <div
                        className="relative h-full rounded-full transition-[width] duration-300"
                        style={{
                          width: `${pct}%`,
                          backgroundImage: "linear-gradient(90deg, #be123c, var(--couture-accent, #f472b6))",
                        }}
                      />
                    </div>
                    <span className="canto-mono shrink-0" style={{ fontSize: fsMeta(11), color: "#9d174d", textShadow: "none" }}>
                      {formatTime(nowPlaying.duration_secs)}
                    </span>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-3 py-2">
              <div>
                <div className="font-extrabold" style={{ fontSize: fsSong(16.5), color: "#4c0519", textShadow: "none" }}>
                  绒缎沙龙等待点播...
                </div>
                <div style={{ fontSize: fsMeta(12), color: "#881337", textShadow: "none" }}>
                  发送「点歌 歌名」系上今日第一枚缎带
                </div>
              </div>
            </div>
          )}

          {hasLyrics && nowPlaying?.lyric_now && (
            <div
              className="mt-2 rounded-md border-l-2 px-2.5 py-1"
              style={{
                borderLeftColor: "#be123c",
                background: "rgba(136, 19, 55, 0.08)",
              }}
            >
              <div className="whitespace-normal break-words font-bold" style={{ fontSize: fsLyric(14.5), color: "#4c0519", textShadow: "none" }}>
                {nowPlaying.lyric_now.now.text || "♡ 间奏中 ♡"}
              </div>
              {overlay.show_translation && nowPlaying.lyric_trans?.text && (
                <div className="whitespace-normal break-words" style={{ fontSize: fsLyric(11.5), color: "#881337", textShadow: "none" }}>
                  {nowPlaying.lyric_trans.text}
                </div>
              )}
            </div>
          )}

          <AssetSlot
            src="./danmaku-assets/velvet_lace/lace-scallop-trim.svg"
            alt=""
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              bottom: "-1px",
              width: "100%",
              height: "11px",
              objectFit: "cover",
              pointerEvents: "none",
            }}
          />
        </div>
        )}

        {/* Atelier Queue */}
        {overlay.show_queue && (
          <div className="mt-3">
            <div
              className="canto-mono mb-1.5 flex items-center justify-between"
              style={{ fontSize: fsMeta(11), color: "#fbcfe8" }}
            >
              <span>♡ ATELIER PLAYLIST // 待播歌单</span>
              <span style={{ color: "#fde68a", fontWeight: 800 }}>{queue.length} TRACKS</span>
            </div>
            {queue.length === 0 ? (
              <div className="py-2 text-center" style={{ fontSize: fsQueue(12.5), color: "#fbcfe8" }}>
                缎带歌单空空如也 · 来点一首吧 ♡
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

        {/* Ribbon Command Marquee (normal flow — scales cleanly up to 36px!) */}
        {showMarquee && (
          <div
            className="cb-velvet-ribbon-bar"
            style={{ marginRight: showOrnaments ? "18px" : undefined }}
          >
            <span style={{ color: "#e11d48", fontSize: "12px", paddingLeft: "4px" }}>♥</span>
            <div
              style={{
                flex: 1,
                minWidth: 0,
                minHeight: "20px",
                borderRadius: "999px",
                background: "linear-gradient(90deg, #581232 0%, #831843 72%, #9d174d 100%)",
                display: "flex",
                alignItems: "center",
                padding: "2px 8px",
                overflow: "hidden",
              }}
            >
              {marqueeText ? (
                <BoardMarqueeStrip
                  text={marqueeText}
                  speedSecs={marqueeSpeed}
                  fontSizePx={marqueeFontSize}
                  className="w-full"
                  style={{ color: "#fff1f5" }}
                />
              ) : (
                <BoardScrollText animOn={animOn} className="w-full text-[10px] font-bold text-rose-50">
                  ♡ VELVET LACE · {isPlaying ? "正在演出" : "待机中"}
                </BoardScrollText>
              )}
            </div>
            <span
              style={{
                fontSize: "10px",
                fontWeight: 900,
                fontFamily: "ui-monospace, monospace",
                color: "#831843",
                flexShrink: 0,
              }}
            >
              {isPlaying ? "LIVE" : "IDLE"}
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
