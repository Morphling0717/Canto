import React from "react";
import { Film, Music2 } from "lucide-react";
import { CoverImage } from "../../../CoverImage";
import { formatTime, getPriorityBadge, type QueueItem } from "../../../../types";
import { AssetSlot } from "../../../danmaku/platform/primitives/AssetSlot";
import { BoardMarqueeStrip, BoardQueueScroller, BoardScrollText, BoardSongTitle, type SongBoardProps } from "../../boardTypes";
import "../coutureBoards.css";

export const CyberBoardRenderer: React.FC<SongBoardProps> = ({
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
  const coverRadius = resolveCoverRadius("2px");

  const renderRow = (item: QueueItem, rankIdx: number, keyPrefix: string) => {
    const isNext = rankIdx === 0;
    const prio = getPriorityBadge(item.priority, item.sc_price_cny, item.requester);
    return (
      <div
        key={`${keyPrefix}-${item.id}-${rankIdx}`}
        className={`cb-cyber-row ${isNext ? "cb-cyber-row-next" : ""}`}
        style={{
          fontSize: fsQueue(13.5),
          ...(resolvedCfg.card_bg_opacity < 0.99
            ? {
                background:
                  resolvedCfg.card_bg_opacity <= 0.02
                    ? "transparent"
                    : `rgba(10, 22, 42, ${(resolvedCfg.card_bg_opacity * (isNext ? 0.96 : 0.92)).toFixed(2)})`,
                boxShadow: resolvedCfg.card_bg_opacity <= 0.02 ? "none" : undefined,
                borderLeftColor: resolvedCfg.card_bg_opacity <= 0.02 ? "transparent" : undefined,
              }
            : undefined),
        }}
      >
        <span
          style={{
            padding: "1px 6px",
            background: isNext ? "#f43f5e" : "#22d3ee",
            color: isNext ? "#ffffff" : "#050914",
            fontFamily: "ui-monospace, monospace",
            fontWeight: 900,
            fontSize: fsQueue(10.5),
            flexShrink: 0,
          }}
        >
          {isNext ? "[NEXT]" : `[Q-${String(rankIdx + 1).padStart(2, "0")}]`}
        </span>
        {item.playback_mode === "video_stage" && (
          <Film className="h-3.5 w-3.5 shrink-0" style={{ color: "#22d3ee" }} />
        )}
        {prio && (
          <span
            style={{
              padding: "1px 6px",
              background: "rgba(42, 30, 4, 0.96)",
              border: "1px solid #facc15",
              color: "#fde047",
              fontSize: fsQueue(10),
              fontWeight: 800,
              fontFamily: "ui-monospace, Microsoft YaHei UI, monospace",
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
            color: isNext ? "#ffffff" : "#cffafe",
            fontWeight: isNext ? Math.min(900, resolvedCfg.font_weight + 100) : resolvedCfg.font_weight,
          }}
        >
          {item.media.title}
        </BoardScrollText>
        {overlay.show_requester && item.requester.name.trim() && (
          <BoardScrollText
            animOn={animOn}
            className="max-w-[140px] shrink-0"
            style={{ fontSize: fsQueue(11.5), color: "#67e8f9", fontFamily: "ui-monospace, Microsoft YaHei UI, monospace" }}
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
      data-canto-couture-board="cyber"
      data-canto-ambient={ambientOn ? "on" : "off"}
      data-canto-ornaments={resolvedCfg.show_ornaments ? "on" : "off"}
      data-canto-color-mode={resolvedCfg.color_mode}
      style={{ width: `${cardWidth}px`, ...coutureCssVars, ...boardTextStyle, color: "#ecfeff" }}
    >
      {bgOp > 0.01 && (
        <div className="cb-layer-bg cb-cyber-bg" style={{ opacity: bgOp }} aria-hidden="true" />
      )}
      {showFrame && (
        <>
          {/* Aspect-Ratio-Independent True-45° Chamfered Mecha Alloy Hull (zero bevel distortion) */}
          <div className="cb-layer-frame cb-cyber-frame" style={{ opacity: frameOp }} aria-hidden="true">
            {/* Outer Alloy Perimeter Rails */}
            <div style={{ position: "absolute", top: 0, left: "20px", right: "20px", height: "2px", background: "linear-gradient(90deg, var(--couture-accent, #22d3ee), #38bdf8 34%, transparent 38%, transparent 62%, #38bdf8 66%, var(--couture-accent, #22d3ee))" }} />
            <div style={{ position: "absolute", bottom: 0, left: "20px", right: "20px", height: "2px", background: "linear-gradient(90deg, #f43f5e, #f472b6 50%, #f43f5e)" }} />
            <div style={{ position: "absolute", left: 0, top: "20px", bottom: "20px", width: "2px", background: "linear-gradient(180deg, var(--couture-accent, #22d3ee) 0%, #38bdf8 50%, #f43f5e 100%)" }} />
            <div style={{ position: "absolute", right: 0, top: "20px", bottom: "20px", width: "2px", background: "linear-gradient(180deg, var(--couture-accent, #22d3ee) 0%, #38bdf8 50%, #f43f5e 100%)" }} />
            {/* Inner Technical Hairline Sub-Rails */}
            <div style={{ position: "absolute", top: "7px", left: "24px", right: "24px", height: "1px", background: "rgba(103, 232, 249, 0.3)" }} />
            <div style={{ position: "absolute", bottom: "7px", left: "24px", right: "24px", height: "1px", background: "rgba(244, 114, 182, 0.3)" }} />
            <div style={{ position: "absolute", left: "7px", top: "24px", bottom: "24px", width: "1px", background: "rgba(103, 232, 249, 0.25)" }} />
            <div style={{ position: "absolute", right: "7px", top: "24px", bottom: "24px", width: "1px", background: "rgba(103, 232, 249, 0.25)" }} />
            {/* 4 Fixed-Size Unstretched 45° Corner Armor Brackets (exact 20px chamfer match!) */}
            {(
              [
                { top: "-1px", left: "-1px", color: "#67e8f9", transform: undefined },
                { top: "-1px", right: "-1px", color: "#67e8f9", transform: "scaleX(-1)" },
                { bottom: "-1px", left: "-1px", color: "#f472b6", transform: "scaleY(-1)" },
                { bottom: "-1px", right: "-1px", color: "#f472b6", transform: "scale(-1, -1)" },
              ] as const
            ).map((c, idx) => (
              <svg
                key={idx}
                width="44"
                height="44"
                viewBox="0 0 44 44"
                fill="none"
                style={{
                  position: "absolute",
                  top: "top" in c ? c.top : undefined,
                  bottom: "bottom" in c ? c.bottom : undefined,
                  left: "left" in c ? c.left : undefined,
                  right: "right" in c ? c.right : undefined,
                  transform: c.transform,
                }}
              >
                <path d="M 1.5 42 V 21 L 21 1.5 H 42" stroke={c.color} strokeWidth="3.2" strokeLinecap="square" />
                <path d="M 8 25 L 25 8" stroke={c.color} strokeOpacity="0.4" strokeWidth="1" />
              </svg>
            ))}
            {/* Micro Caution Accent Bars & Side Center Telemetry Ticks */}
            <span style={{ position: "absolute", top: "-2px", left: "66px", width: "22px", height: "3px", background: "var(--couture-accent, #22d3ee)" }} />
            <span style={{ position: "absolute", top: "-2px", right: "66px", width: "22px", height: "3px", background: "var(--couture-accent, #22d3ee)" }} />
            <span style={{ position: "absolute", bottom: "-2px", left: "66px", width: "22px", height: "3px", background: "#f43f5e" }} />
            <span style={{ position: "absolute", bottom: "-2px", right: "66px", width: "22px", height: "3px", background: "#f43f5e" }} />
            <span style={{ position: "absolute", left: 0, top: "50%", transform: "translateY(-50%)", width: "9px", height: "2px", background: "#f43f5e" }} />
            <span style={{ position: "absolute", right: 0, top: "50%", transform: "translateY(-50%)", width: "9px", height: "2px", background: "#f43f5e" }} />
          </div>
          <div className="cb-layer-ornaments" style={{ opacity: frameOp }} aria-hidden="true">
            {showOrnaments && (
              <>
                <AssetSlot
                  src="./danmaku-assets/cyber/cyber-visor-crest.png"
                  alt=""
                  width={560}
                  height={165}
                  className="cb-cyber-visor canto-amb-is-visor"
                />
                <span className="canto-amb-laser" style={{ left: "50%", top: "36px", marginLeft: "-14px" }} />
              </>
            )}
            {resolvedCfg.show_board_header && boardTitle && (
              <div
                className="cb-cyber-header"
                style={{ fontSize: fsTitle(11.5), fontFamily: boardFontFamily || undefined }}
              >
                <span className="canto-amb-is-beacon" style={{ color: "#f43f5e" }}>▸</span>
                <span>{boardTitle}</span>
                <span className="canto-amb-is-beacon" style={{ color: "#f43f5e" }}>◂</span>
              </div>
            )}
          </div>
        </>
      )}

      <div
        className="cb-layer-content"
        style={{
          padding: hasShellBounds
            ? `${Math.round(102 * resolvedCfg.card_padding)}px ${Math.round(36 * resolvedCfg.card_padding)}px ${Math.round(42 * resolvedCfg.card_padding)}px ${Math.round(36 * resolvedCfg.card_padding)}px`
            : `${Math.round(12 * resolvedCfg.card_padding)}px`,
          opacity: resolvedCfg.text_opacity,
        }}
      >
        {/* Hazard-Gold OVERDRIVE Now-Playing Tactical Chassis */}
        {resolvedCfg.show_now_playing && (
        <div
          className={`cb-cyber-hero ${animOn ? "animate-track-enter" : ""}`}
          style={
            resolvedCfg.card_bg_opacity < 0.99
              ? {
                  background:
                    resolvedCfg.card_bg_opacity <= 0.02
                      ? "transparent"
                      : `linear-gradient(112deg, rgba(16, 26, 48, ${(0.97 * resolvedCfg.card_bg_opacity).toFixed(2)}), rgba(6, 12, 24, ${(0.98 * resolvedCfg.card_bg_opacity).toFixed(2)}))`,
                  boxShadow: resolvedCfg.card_bg_opacity <= 0.02 ? "none" : undefined,
                  borderLeftColor: resolvedCfg.card_bg_opacity <= 0.02 ? "transparent" : undefined,
                }
              : undefined
          }
        >
          <AssetSlot
            src="./danmaku-assets/cyber/cyber-grid-overlay.svg"
            alt=""
            style={{
              position: "absolute",
              right: 0,
              top: 0,
              height: "100%",
              width: "190px",
              objectFit: "cover",
              opacity: 0.28,
              pointerEvents: "none",
            }}
          />
          {nowPlaying ? (
            <div className="relative z-10 flex items-center gap-3.5">
              {resolvedCfg.show_cover && (
                <div
                  className="relative shrink-0 overflow-hidden"
                  style={{
                    width: `${coverSizePx}px`,
                    height: `${coverSizePx}px`,
                    borderRadius: coverRadius,
                    border: "1.6px solid var(--couture-accent, #22d3ee)",
                    backgroundColor: "rgba(4, 10, 22, 0.96)",
                  }}
                >
                  <CoverImage
                    src={resolvedCoverUrl}
                    alt={nowPlaying.item.media.title}
                    className="h-full w-full object-cover"
                    serverPort={serverPort}
                    fallback={
                      <div className="flex h-full w-full items-center justify-center text-cyan-300">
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
                        padding: "1px 7px",
                        background: "#facc15",
                        color: "#050914",
                        fontFamily: "ui-monospace, monospace",
                        fontSize: fsMeta(10.5),
                        fontWeight: 900,
                      }}
                    >
                      ⚡ NOW PLAYING
                    </span>
                    {badge && (
                      <span
                        style={{
                          padding: "1px 7px",
                          background: "rgba(6, 18, 36, 0.95)",
                          border: "1px solid rgba(34, 211, 238, 0.7)",
                          color: "#67e8f9",
                          fontSize: fsMeta(10.5),
                          fontWeight: 700,
                        }}
                      >
                        {badge.label}
                      </span>
                    )}
                    {overlay.show_requester && requesterName && (
                      <BoardScrollText
                        animOn={animOn}
                        className="max-w-full"
                        style={{
                          fontSize: fsMeta(11),
                          color: "#fde047",
                          fontFamily: "ui-monospace, Microsoft YaHei UI, monospace",
                        }}
                      >
                        USR:{requesterName}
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
                    color: "#ffffff",
                    lineHeight: resolvedCfg.line_height,
                    fontWeight: Math.min(900, resolvedCfg.font_weight + 100),
                  }}
                />
                <BoardScrollText animOn={animOn} className="w-full" style={{ fontSize: fsMeta(13), color: "#67e8f9" }}>
                  {nowPlaying.item.media.artist || "未知歌手"}
                </BoardScrollText>
                {resolvedCfg.show_progress && (
                  <div className="mt-2 flex items-center gap-2">
                    <span className="canto-mono shrink-0" style={{ fontSize: fsMeta(11), color: "#fde047" }}>
                      {formatTime(nowPlaying.position_secs)}
                    </span>
                    <div className="relative h-[4px] flex-1 bg-cyan-950/80">
                      <div
                        className="relative h-full transition-[width] duration-300"
                        style={{
                          width: `${pct}%`,
                          backgroundImage: "linear-gradient(90deg, var(--couture-accent, #22d3ee), #facc15)",
                        }}
                      />
                    </div>
                    <span className="canto-mono shrink-0" style={{ fontSize: fsMeta(11), color: "#67e8f9" }}>
                      {formatTime(nowPlaying.duration_secs)}
                    </span>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="relative z-10 flex items-center gap-3 py-2">
              <AssetSlot
                src="./danmaku-assets/cyber/cyber-energy-cell.png"
                alt=""
                width={104}
                height={240}
                style={{ width: "26px", height: "48px", objectFit: "contain" }}
              />
              <div>
                <div className="font-bold" style={{ fontSize: fsSong(16.5), color: "#ecfeff" }}>
                  TACTICAL DECK STANDBY...
                </div>
                <div style={{ fontSize: fsMeta(12), color: "#67e8f9" }}>
                  发送「点歌 歌名」注入下一组声波频段
                </div>
              </div>
            </div>
          )}

          {hasLyrics && nowPlaying?.lyric_now && (
            <div
              className="relative z-10 mt-2.5 border-l-2 px-3 py-1.5"
              style={{
                borderLeftColor: "var(--couture-accent, #22d3ee)",
                background: "rgba(4, 10, 22, 0.82)",
              }}
            >
              <div className="whitespace-normal break-words font-bold" style={{ fontSize: fsLyric(15), color: "#ffffff" }}>
                {nowPlaying.lyric_now.now.text || "▸ SIGNAL ACTIVE ◂"}
              </div>
              {overlay.show_translation && nowPlaying.lyric_trans?.text && (
                <div className="whitespace-normal break-words" style={{ fontSize: fsLyric(12), color: "#67e8f9" }}>
                  {nowPlaying.lyric_trans.text}
                </div>
              )}
            </div>
          )}
        </div>
        )}

        {/* Tactical Packet Queue */}
        {overlay.show_queue && (
          <div className="mt-3">
            <div
              className="canto-mono mb-1.5 flex items-center justify-between"
              style={{ fontSize: fsMeta(11), color: "#67e8f9" }}
            >
              <span>▸ TACTICAL QUEUE // 待播数据包</span>
              <span style={{ color: "#fde047", fontWeight: 800 }}>{queue.length} PACKETS</span>
            </div>
            {queue.length === 0 ? (
              <div className="py-2 text-center" style={{ fontSize: fsQueue(12.5), color: "#67e8f9" }}>
                QUEUE EMPTY // 等待弹幕点歌信号 ▸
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

        {/* Tactical Command Marquee (normal flow — scales cleanly up to 36px!) */}
        {showMarquee && (
          <div className="cb-cyber-footer">
            <div className="min-w-0 flex-1 overflow-hidden">
              {marqueeText ? (
                <BoardMarqueeStrip
                  text={marqueeText}
                  speedSecs={marqueeSpeed}
                  fontSizePx={marqueeFontSize}
                  className="w-full"
                  style={{ color: "#cffafe" }}
                  prefix={<span style={{ color: "#facc15" }}>[LIVE]</span>}
                />
              ) : (
                <BoardScrollText animOn={animOn} className="w-full">
                  [LIVE] TACTICAL DECK // {isPlaying ? "AUDIO LOCKED" : "STANDBY"}
                </BoardScrollText>
              )}
            </div>
            <span style={{ color: "var(--couture-accent, #22d3ee)", flexShrink: 0 }}>
              {isPlaying ? "CH-01 // ON" : "CH-01 // OK"}
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
