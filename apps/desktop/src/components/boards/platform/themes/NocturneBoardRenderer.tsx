import React from "react";
import { Film, Music2 } from "lucide-react";
import { CoverImage } from "../../../CoverImage";
import { formatTime, getPriorityBadge, type QueueItem } from "../../../../types";
import { AssetSlot } from "../../../danmaku/platform/primitives/AssetSlot";
import { BoardMarqueeStrip, BoardQueueScroller, BoardScrollText, BoardSongTitle, type SongBoardProps } from "../../boardTypes";
import "../coutureBoards.css";

export const NocturneBoardRenderer: React.FC<SongBoardProps> = ({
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
  const cardBgStyle: React.CSSProperties =
    resolvedCfg.card_bg_opacity <= 0.02
      ? { background: "transparent", boxShadow: "none" }
      : { opacity: 1 };
  const coverRadius = resolveCoverRadius("10px");

  const renderRow = (item: QueueItem, rankIdx: number, keyPrefix: string) => {
    const isNext = rankIdx === 0;
    const prio = getPriorityBadge(item.priority, item.sc_price_cny, item.requester);
    return (
      <div
        key={`${keyPrefix}-${item.id}-${rankIdx}`}
        className={`cb-nocturne-row ${isNext ? "cb-nocturne-row-next" : ""}`}
        style={{
          fontSize: fsQueue(13.5),
          ...(resolvedCfg.card_bg_opacity < 0.99
            ? {
                background:
                  resolvedCfg.card_bg_opacity <= 0.02
                    ? "transparent"
                    : `rgba(24, 12, 46, ${(resolvedCfg.card_bg_opacity * (isNext ? 0.92 : 0.84)).toFixed(2)})`,
                boxShadow: resolvedCfg.card_bg_opacity <= 0.02 ? "none" : undefined,
              }
            : undefined),
        }}
      >
        <span
          style={{
            padding: "1px 8px",
            borderRadius: "999px",
            background: isNext
              ? "linear-gradient(90deg, #d946ef, #a855f7)"
              : "rgba(59, 20, 92, 0.92)",
            border: `1px solid ${isNext ? "#f5d0fe" : "rgba(217, 70, 239, 0.5)"}`,
            color: "#ffffff",
            fontFamily: "ui-monospace, monospace",
            fontWeight: 900,
            fontSize: fsQueue(11),
            flexShrink: 0,
          }}
        >
          {String(rankIdx + 1).padStart(2, "0")}
        </span>
        {item.playback_mode === "video_stage" && (
          <Film className="h-3.5 w-3.5 shrink-0" style={{ color: "#e879f9" }} />
        )}
        {prio && (
          <span
            style={{
              padding: "1px 6px",
              borderRadius: "999px",
              background: "rgba(159, 18, 57, 0.92)",
              border: "1px solid #fde68a",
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
            color: isNext ? "#ffffff" : "#e9d5ff",
            fontWeight: isNext ? Math.min(900, resolvedCfg.font_weight + 100) : resolvedCfg.font_weight,
          }}
        >
          {item.media.title}
        </BoardScrollText>
        {overlay.show_requester && item.requester.name.trim() && (
          <BoardScrollText
            animOn={animOn}
            className="max-w-[140px] shrink-0"
            style={{ fontSize: fsQueue(11.5), color: "#d8b4fe" }}
          >
            ♪ {item.requester.name}
          </BoardScrollText>
        )}
      </div>
    );
  };

  return (
    <div
      className="cb-root"
      data-canto-couture-board="nocturne"
      data-canto-ambient={ambientOn ? "on" : "off"}
      data-canto-ornaments={resolvedCfg.show_ornaments ? "on" : "off"}
      data-canto-color-mode={resolvedCfg.color_mode}
      style={{ width: `${cardWidth}px`, ...coutureCssVars, ...boardTextStyle, color: "#faf5ff" }}
    >
      {bgOp > 0.01 && (
        <div className="cb-layer-bg cb-nocturne-bg" style={{ opacity: bgOp }} aria-hidden="true" />
      )}
      {showFrame && (
        <div className="cb-layer-frame cb-nocturne-frame" style={{ opacity: frameOp }} aria-hidden="true" />
      )}
      {showOrnaments && (
        <div className="cb-layer-ornaments" style={{ opacity: frameOp }} aria-hidden="true">
          <AssetSlot
            src="./danmaku-assets/nocturne/opera-crown.png"
            alt=""
            width={560}
            height={222}
            className="cb-nocturne-crown canto-amb-is-crown"
          />
          <AssetSlot
            src="./danmaku-assets/nocturne/corner-filigree.png"
            alt=""
            width={280}
            height={278}
            className="cb-nocturne-corner"
            style={{ top: "22px", left: "10px" }}
          />
          <AssetSlot
            src="./danmaku-assets/nocturne/corner-filigree.png"
            alt=""
            width={280}
            height={278}
            className="cb-nocturne-corner"
            style={{ top: "22px", right: "10px", transform: "scaleX(-1)" }}
          />
          <AssetSlot
            src="./danmaku-assets/nocturne/corner-filigree.png"
            alt=""
            width={280}
            height={278}
            className="cb-nocturne-corner"
            style={{ bottom: "12px", left: "10px", transform: "scaleY(-1)" }}
          />
          <AssetSlot
            src="./danmaku-assets/nocturne/corner-filigree.png"
            alt=""
            width={280}
            height={278}
            className="cb-nocturne-corner"
            style={{ bottom: "12px", right: "10px", transform: "scale(-1, -1)" }}
          />
          <AssetSlot
            src="./danmaku-assets/nocturne/treble-clef-staff.svg"
            alt=""
            className="cb-nocturne-staff canto-ornament-hue-target"
          />
          <span className="canto-amb-note canto-amb-note-1" style={{ left: "26%", bottom: "26px" }}>♪</span>
          <span className="canto-amb-note canto-amb-note-2" style={{ left: "54%", bottom: "28px" }}>♫</span>
          <span className="canto-amb-note canto-amb-note-3" style={{ left: "78%", bottom: "24px" }}>♩</span>
        </div>
      )}

      <div
        className="cb-layer-content"
        style={{
          padding: hasShellBounds
            ? `${Math.round(64 * resolvedCfg.card_padding)}px ${Math.round(36 * resolvedCfg.card_padding)}px ${Math.round(46 * resolvedCfg.card_padding)}px ${Math.round(36 * resolvedCfg.card_padding)}px`
            : `${Math.round(12 * resolvedCfg.card_padding)}px`,
          opacity: resolvedCfg.text_opacity,
        }}
      >
        {/* Opera Header */}
        {resolvedCfg.show_board_header && boardTitle && (
          <div className="mb-3 flex items-center justify-between gap-2 pl-2">
            <div className="flex min-w-0 items-center gap-2">
              <span style={{ color: "var(--couture-accent, #e879f9)", fontSize: "13px" }}>♪</span>
              <BoardScrollText
                animOn={animOn}
                className="flex-1 font-extrabold tracking-wide"
                style={{
                  fontFamily: boardFontFamily || "Georgia, Songti SC, serif",
                  fontSize: fsTitle(16.5),
                  color: "#fdf4ff",
                  textShadow: "0 0 12px rgba(217, 70, 239, 0.45)",
                }}
              >
                {boardTitle}
              </BoardScrollText>
            </div>
            <span
              style={{
                padding: "2px 10px",
                borderRadius: "999px",
                background: "rgba(38, 12, 62, 0.94)",
                border: "1px solid var(--couture-accent, rgba(232, 121, 249, 0.7))",
                color: "#f5d0fe",
                fontFamily: "ui-monospace, monospace",
                fontSize: "10.5px",
                fontWeight: 800,
                flexShrink: 0,
              }}
            >
              {isPlaying ? "♪ ON STAGE" : "STANDBY"}
            </span>
          </div>
        )}

        {/* Now Playing Opera Medallion */}
        {resolvedCfg.show_now_playing && (
        <div className="relative">
          {resolvedCfg.show_ornaments && (
            <AssetSlot
              src="./danmaku-assets/nocturne/satin-bow.png"
              alt=""
              width={202}
              height={219}
              className="canto-ornament-hue-target"
              style={{
                position: "absolute",
                top: "-10px",
                right: "-6px",
                width: "34px",
                height: "auto",
                zIndex: 30,
                pointerEvents: "none",
                filter: "drop-shadow(0 2px 4px rgba(8,3,18,0.7)) var(--couture-ornament-filter, none)",
              }}
            />
          )}
          <div
            className={`cb-nocturne-hero ${animOn ? "animate-track-enter" : ""}`}
            style={
              resolvedCfg.card_bg_opacity < 0.99
                ? {
                    ...cardBgStyle,
                    background:
                      resolvedCfg.card_bg_opacity <= 0.02
                        ? "transparent"
                        : `linear-gradient(125deg, rgba(36, 16, 62, ${(0.94 * resolvedCfg.card_bg_opacity).toFixed(2)}), rgba(17, 10, 34, ${(0.96 * resolvedCfg.card_bg_opacity).toFixed(2)}))`,
                  }
                : undefined
            }
          >
            {nowPlaying ? (
              <div className="flex items-center gap-3.5">
                {resolvedCfg.show_cover && (
                  <div
                    className="relative shrink-0 overflow-hidden"
                    style={{
                      width: `${coverSizePx}px`,
                      height: `${coverSizePx}px`,
                      borderRadius: coverRadius,
                      border: "1.5px solid rgba(245, 208, 254, 0.78)",
                      backgroundColor: "rgba(18, 10, 36, 0.92)",
                    }}
                  >
                    <CoverImage
                      src={resolvedCoverUrl}
                      alt={nowPlaying.item.media.title}
                      className="h-full w-full object-cover"
                      serverPort={serverPort}
                      fallback={
                        <div className="flex h-full w-full items-center justify-center text-fuchsia-300">
                          <Music2 className="h-8 w-8" />
                        </div>
                      }
                    />
                  </div>
                )}
                <div className="min-w-0 flex-1 pr-4">
                  {resolvedCfg.show_badges && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        style={{
                          padding: "1px 8px",
                          borderRadius: "999px",
                          background: "linear-gradient(90deg, var(--couture-accent, #d946ef), var(--couture-secondary, #9333ea))",
                          color: "#ffffff",
                          fontSize: fsMeta(10.5),
                          fontWeight: 800,
                        }}
                      >
                        正在演出
                      </span>
                      {badge && (
                        <span
                          style={{
                            padding: "1px 7px",
                            borderRadius: "999px",
                            background: "rgba(32, 16, 56, 0.92)",
                            border: "1px solid rgba(217, 70, 239, 0.55)",
                            color: "#f5d0fe",
                            fontSize: fsMeta(10.5),
                            fontWeight: 700,
                          }}
                        >
                          {badge.label}
                        </span>
                      )}
                      {overlay.show_requester && requesterName && (
                        <BoardScrollText animOn={animOn} className="max-w-full" style={{ fontSize: fsMeta(11.5), color: "#e9d5ff" }}>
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
                      fontSize: fsSong(19),
                      color: "#ffffff",
                      lineHeight: resolvedCfg.line_height,
                      fontWeight: Math.min(900, resolvedCfg.font_weight + 100),
                    }}
                  />
                  <BoardScrollText animOn={animOn} className="w-full" style={{ fontSize: fsMeta(13), color: "#d8b4fe" }}>
                    {nowPlaying.item.media.artist || "未知歌手"}
                  </BoardScrollText>
                  {resolvedCfg.show_progress && (
                    <div className="mt-2 flex items-center gap-2">
                      <span className="canto-mono shrink-0" style={{ fontSize: fsMeta(11), color: "#e9d5ff" }}>
                        {formatTime(nowPlaying.position_secs)}
                      </span>
                      <div className="relative h-[4px] flex-1 rounded-full bg-white/15">
                        <div
                          className="relative h-full rounded-full transition-[width] duration-300"
                          style={{
                            width: `${pct}%`,
                            backgroundImage: "linear-gradient(90deg, var(--couture-accent, #a855f7), var(--couture-secondary, #f472b6), #fde68a)",
                          }}
                        >
                          <span
                            aria-hidden="true"
                            className="absolute -right-1.5 top-1/2 -translate-y-1/2 text-[10px] leading-none text-amber-200"
                          >
                            ✦
                          </span>
                        </div>
                      </div>
                      <span className="canto-mono shrink-0" style={{ fontSize: fsMeta(11), color: "#d8b4fe" }}>
                        {formatTime(nowPlaying.duration_secs)}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-3 py-2">
                <AssetSlot
                  src="./danmaku-assets/nocturne/wax-seal.png"
                  alt=""
                  width={220}
                  height={220}
                  style={{ width: "48px", height: "48px", objectFit: "contain" }}
                />
                <div>
                  <div className="font-bold" style={{ fontSize: fsSong(16.5), color: "#fdf4ff" }}>
                    夜曲歌剧院待幕中...
                  </div>
                  <div style={{ fontSize: fsMeta(12), color: "#d8b4fe" }}>
                    发送「点歌 歌名」开启下一段乐章
                  </div>
                </div>
              </div>
            )}

            {hasLyrics && nowPlaying?.lyric_now && (
              <div
                className="mt-2.5 rounded-lg border-l-2 px-3 py-1.5"
                style={{
                  borderLeftColor: "var(--couture-accent, #e879f9)",
                  background: "rgba(12, 6, 26, 0.72)",
                }}
              >
                <div className="whitespace-normal break-words font-bold" style={{ fontSize: fsLyric(15), color: "#ffffff" }}>
                  {nowPlaying.lyric_now.now.text || "♪ 间奏中 ♪"}
                </div>
                {overlay.show_translation && nowPlaying.lyric_trans?.text && (
                  <div className="whitespace-normal break-words" style={{ fontSize: fsLyric(12), color: "#e9d5ff" }}>
                    {nowPlaying.lyric_trans.text}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
        )}

        {/* Program Queue */}
        {overlay.show_queue && (
          <div className="mt-3">
            <div
              className="canto-mono mb-1.5 flex items-center justify-between"
              style={{ fontSize: fsMeta(11), color: "#d8b4fe" }}
            >
              <span>♪ NOCTURNE PROGRAM // 待播曲目</span>
              <span style={{ color: "#f5d0fe", fontWeight: 800 }}>{queue.length} TRACKS</span>
            </div>
            {queue.length === 0 ? (
              <div className="py-2 text-center" style={{ fontSize: fsQueue(12.5), color: "#d8b4fe" }}>
                幕间虚位以待 · 发弹幕点歌开场 ♪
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

        {/* Opera Marquee */}
        {showMarquee && marqueeText && (
          <BoardMarqueeStrip
            text={marqueeText}
            speedSecs={marqueeSpeed}
            fontSizePx={marqueeFontSize}
            className="mt-3 rounded-full border px-3 py-1"
            style={{
              borderColor: "rgba(232, 121, 249, 0.55)",
              background: "rgba(22, 10, 42, 0.92)",
              color: "#f5d0fe",
            }}
            prefix={<span style={{ color: "#e879f9" }}>♪</span>}
          />
        )}
      </div>
    </div>
  );
};
