import React from "react";
import { Film, Music2 } from "lucide-react";
import { CoverImage } from "../../../CoverImage";
import { formatTime, getPriorityBadge, type QueueItem } from "../../../../types";
import {
  getActiveExternalThemePack,
  hasCustomPackTopCrest,
  isExternalVariantFrameless,
  packReplacesNativeFrameBox,
  resolveThemePackAssetUrl,
} from "../../../theme/externalThemePacks";
import {
  BoardMarqueeStrip,
  BoardQueueScroller,
  BoardScrollText,
  BoardSongTitle,
  type SongBoardProps,
} from "../../boardTypes";
import "./canvasBoard.css";

export const CanvasBoardRenderer: React.FC<SongBoardProps> = ({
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
  const extPack = getActiveExternalThemePack(resolvedCfg.theme);
  const isFrameless = isExternalVariantFrameless(extPack);
  const isPlaying = status === "playing";
  const maxVisible = Math.max(1, overlay.max_visible_queue || 5);
  const estRowPx = Math.round(
    14 * fontScale * resolvedCfg.queue_font_scale * Math.max(1.25, resolvedCfg.line_height) +
      20 * resolvedCfg.card_padding,
  );
  const cardOpPct = Math.round(Math.max(0, Math.min(1, resolvedCfg.card_bg_opacity)) * 100);
  const hasLyrics = Boolean(showEmbeddedLyrics && nowPlaying?.lyric_now);
  const bgOp = isFrameless ? 0 : resolvedCfg.bg_opacity;
  const showFrame =
    !isFrameless && resolvedCfg.show_stage_frame && resolvedCfg.frame_opacity > 0.01;
  const frameOp = showFrame ? resolvedCfg.frame_opacity : 0;
  const hasShellBounds = showFrame || bgOp > 0.01;
  const coverRadius = resolveCoverRadius("12px");
  const polarity = extPack?.polarity === "light" ? "light" : "dark";
  const packSuppliesFrame = packReplacesNativeFrameBox(extPack, {
    target: "board",
    orientation: "landscape",
    layoutId: "orbital_timeline",
  });

  const heroOrnamentUrl = resolveThemePackAssetUrl(
    extPack?.components?.board_hero_ornament || extPack?.components?.card_ornament,
    serverPort,
  );
  const vinylCenterUrl = resolveThemePackAssetUrl(
    extPack?.components?.vinyl_center_label,
    serverPort,
  );
  const packHasTopCrest = hasCustomPackTopCrest(extPack, "board");
  const stageMaskUrl = resolveThemePackAssetUrl(
    extPack?.stage_mask?.landscape,
    serverPort,
  );
  const effectiveHeader =
    boardTitle?.trim() || extPack?.emblem_label?.trim() || extPack?.name || "";

  const renderRow = (item: QueueItem, rankIdx: number, keyPrefix: string) => {
    const isNext = rankIdx === 0;
    const prio = getPriorityBadge(item.priority, item.sc_price_cny, item.requester);
    return (
      <div
        key={`${keyPrefix}-${item.id}-${rankIdx}`}
        className="canto-canvas-board-queue-row"
        data-canto-part="queue-row"
        data-canto-queue-next={isNext ? "true" : undefined}
        style={{
          fontSize: fsQueue(13.5),
          ...(cardOpPct <= 2
            ? { background: "transparent", borderColor: "transparent" }
            : cardOpPct < 99
              ? {
                  background: `color-mix(in srgb, ${
                    isNext
                      ? "var(--canto-pack-monument-bg, var(--canto-pack-card-bg, rgba(24, 18, 48, 0.92)))"
                      : "var(--canto-pack-card-bg, rgba(20, 16, 40, 0.84))"
                  } ${cardOpPct}%, transparent)`,
                }
              : undefined),
        }}
      >
        <span
          className="canto-canvas-board-rank"
          data-canto-part="queue-rank"
          style={{ fontSize: fsQueue(11) }}
        >
          {String(rankIdx + 1).padStart(2, "0")}
        </span>
        {item.playback_mode === "video_stage" && (
          <Film
            className="h-3.5 w-3.5 shrink-0"
            style={{ color: "var(--canto-pack-accent, #c084fc)" }}
          />
        )}
        {prio && (
          <span
            className="canto-canvas-board-badge shrink-0"
            data-canto-part="priority-badge"
            style={{ fontSize: fsQueue(10) }}
          >
            {prio.shortLabel}
          </span>
        )}
        <BoardScrollText
          animOn={animOn}
          className="flex-1"
          style={{
            fontWeight: isNext ? Math.min(900, resolvedCfg.font_weight + 100) : resolvedCfg.font_weight,
          }}
        >
          <span data-canto-part="queue-title">{item.media.title}</span>
        </BoardScrollText>
        {overlay.show_requester && item.requester.name.trim() && (
          <BoardScrollText
            animOn={animOn}
            className="max-w-[140px] shrink-0"
            style={{
              fontSize: fsQueue(11.5),
              color: "var(--canto-pack-muted, #94a3b8)",
              fontWeight: 700,
            }}
          >
            <span data-canto-part="queue-requester">✦ {item.requester.name}</span>
          </BoardScrollText>
        )}
      </div>
    );
  };

  return (
    <div
      className="canto-canvas-board"
      data-canto-couture-board="canvas"
      data-canto-polarity={polarity}
      data-canto-playing={isPlaying ? "true" : "false"}
      data-canto-ambient={ambientOn ? "on" : "off"}
      data-canto-hollow={bgOp <= 0.01 ? "true" : "false"}
      style={{
        width: `${cardWidth}px`,
        ...coutureCssVars,
        ...boardTextStyle,
        color: "var(--canto-pack-text)",
      }}
    >
      {bgOp > 0.01 && (
        <div
          className="canto-canvas-board-bg"
          data-canto-part="board-backdrop"
          style={{ opacity: bgOp }}
          aria-hidden="true"
        />
      )}

      {showFrame && !packSuppliesFrame && (
        <div
          className="canto-canvas-board-frame"
          data-canto-part="board-frame"
          style={{ opacity: frameOp }}
          aria-hidden="true"
        />
      )}

      {showFrame && !packHasTopCrest && resolvedCfg.show_board_header && effectiveHeader && (
        <div
          className="canto-canvas-board-header"
          data-canto-part="board-header"
          style={{ fontSize: fsTitle(11.5), opacity: frameOp }}
        >
          <span>✦</span>
          <span>{effectiveHeader}</span>
          <span>✦</span>
        </div>
      )}

      <div
        className="canto-canvas-board-content"
        data-canto-part="board-viewport"
        style={{
          padding: hasShellBounds
            ? `${Math.round(48 * resolvedCfg.card_padding)}px ${Math.round(30 * resolvedCfg.card_padding)}px ${Math.round(28 * resolvedCfg.card_padding)}px ${Math.round(30 * resolvedCfg.card_padding)}px`
            : `${Math.round(12 * resolvedCfg.card_padding)}px`,
          opacity: resolvedCfg.text_opacity,
          ...(showFrame && stageMaskUrl
            ? {
                WebkitMaskImage: `url("${stageMaskUrl}")`,
                maskImage: `url("${stageMaskUrl}")`,
                WebkitMaskSize: "100% 100%",
                maskSize: "100% 100%",
                WebkitMaskRepeat: "no-repeat",
                maskRepeat: "no-repeat",
              }
            : {}),
        }}
      >
        {resolvedCfg.show_now_playing && (
          <div
            className={`canto-canvas-board-hero ${animOn ? "animate-track-enter" : ""}`}
            data-canto-part="hero-card"
            style={
              cardOpPct <= 2
                ? { background: "transparent", borderColor: "transparent" }
                : cardOpPct < 99
                  ? {
                      background: `color-mix(in srgb, var(--canto-pack-monument-bg, var(--canto-pack-card-bg, rgba(24, 18, 48, 0.92))) ${cardOpPct}%, transparent)`,
                    }
                  : undefined
            }
          >
            {heroOrnamentUrl && (
              <img
                src={heroOrnamentUrl}
                alt=""
                aria-hidden="true"
                className="canto-canvas-board-hero-ornament"
                data-canto-part="hero-ornament"
              />
            )}

            {nowPlaying ? (
              <div className="relative z-10 flex items-center gap-3.5">
                {resolvedCfg.show_cover && (
                  <div
                    className="canto-canvas-board-cover"
                    data-canto-part="cover-frame"
                    style={{
                      width: `${coverSizePx}px`,
                      height: `${coverSizePx}px`,
                      borderRadius: coverRadius,
                    }}
                  >
                    <CoverImage
                      src={resolvedCoverUrl}
                      alt={nowPlaying.item.media.title}
                      className="h-full w-full object-cover"
                      serverPort={serverPort}
                      fallback={
                        <div className="flex h-full w-full items-center justify-center">
                          <Music2 className="h-7 w-7 opacity-75" />
                        </div>
                      }
                    />
                    {vinylCenterUrl && coverRadius === "50%" && (
                      <img
                        src={vinylCenterUrl}
                        alt=""
                        aria-hidden="true"
                        className="canto-canvas-vinyl-center"
                        data-canto-part="vinyl-center"
                      />
                    )}
                  </div>
                )}

                <div className="min-w-0 flex-1">
                  {resolvedCfg.show_badges && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className="canto-canvas-board-badge"
                        data-canto-part="now-badge"
                        style={{ fontSize: fsMeta(10.5) }}
                      >
                        {isPlaying ? "✦ LIVE" : "✦ STANDBY"}
                      </span>
                      {badge && (
                        <span
                          className="canto-canvas-board-badge-sub"
                          data-canto-part="source-badge"
                          style={{ fontSize: fsMeta(10.5) }}
                        >
                          {badge.label}
                        </span>
                      )}
                      {overlay.show_requester && requesterName && (
                        <BoardScrollText
                          animOn={animOn}
                          className="max-w-full font-bold"
                          style={{
                            fontSize: fsMeta(11.5),
                            color: "var(--canto-pack-secondary)",
                          }}
                        >
                          <span data-canto-part="requester-badge">点播 · {requesterName}</span>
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
                      lineHeight: resolvedCfg.line_height,
                      fontWeight: Math.min(900, resolvedCfg.font_weight + 100),
                      fontFamily: boardFontFamily || "var(--canto-font-display, inherit)",
                    }}
                  />
                  <BoardScrollText
                    animOn={animOn}
                    className="w-full font-semibold"
                    style={{
                      fontSize: fsMeta(13),
                      color: "var(--canto-pack-muted)",
                    }}
                  >
                    <span data-canto-part="song-artist">{nowPlaying.item.media.artist || "未知歌手"}</span>
                  </BoardScrollText>

                  {resolvedCfg.show_progress && (
                    <div className="mt-2 flex items-center gap-2" data-canto-part="progress-row">
                      <span
                        className="canto-mono shrink-0 font-bold"
                        style={{ fontSize: fsMeta(11), color: "var(--canto-pack-muted)" }}
                      >
                        {formatTime(nowPlaying.position_secs)}
                      </span>
                      <div
                        className="canto-canvas-board-progress-track"
                        data-canto-part="progress-track"
                      >
                        <div
                          className="canto-canvas-board-progress-fill"
                          data-canto-part="progress-fill"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span
                        className="canto-mono shrink-0"
                        style={{ fontSize: fsMeta(11), color: "var(--canto-pack-muted)" }}
                      >
                        {formatTime(nowPlaying.duration_secs)}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="relative z-10 py-2">
                <div className="font-extrabold" style={{ fontSize: fsSong(16.5) }}>
                  {extPack?.name || "点歌台"} · 静候开场
                </div>
                <div style={{ fontSize: fsMeta(12), color: "var(--canto-pack-muted)" }}>
                  发送「点歌 歌名」开启今夜歌回演出
                </div>
              </div>
            )}

            {hasLyrics && nowPlaying?.lyric_now && (
              <div
                className="canto-canvas-board-lyrics"
                data-canto-part="embedded-lyrics"
              >
                <div className="whitespace-normal break-words font-bold" style={{ fontSize: fsLyric(14.5) }}>
                  {nowPlaying.lyric_now.now.text || "✦ 间奏 ✦"}
                </div>
                {overlay.show_translation && nowPlaying.lyric_trans?.text && (
                  <div
                    className="whitespace-normal break-words"
                    style={{ fontSize: fsLyric(11.5), color: "var(--canto-pack-muted)" }}
                  >
                    {nowPlaying.lyric_trans.text}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {overlay.show_queue && (
          <div className="mt-3" data-canto-part="queue-section">
            <div
              className="canto-mono mb-1.5 flex items-center justify-between font-extrabold"
              data-canto-part="queue-header"
              style={{ fontSize: fsMeta(11), color: "var(--canto-pack-accent)" }}
            >
              <span>✦ UP NEXT // 待播歌单</span>
              <span style={{ color: "var(--canto-pack-muted)" }}>{queue.length} TRACKS</span>
            </div>
            {queue.length === 0 ? (
              <div
                className="py-2 text-center"
                style={{ fontSize: fsQueue(12.5), color: "var(--canto-pack-muted)" }}
              >
                待播席虚位以待 · 发送弹幕点歌 ✦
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

        {showMarquee && (
          <div className="canto-canvas-board-marquee" data-canto-part="marquee-bar">
            <div className="min-w-0 flex-1 overflow-hidden">
              {marqueeText ? (
                <BoardMarqueeStrip
                  text={marqueeText}
                  speedSecs={marqueeSpeed}
                  fontSizePx={marqueeFontSize}
                  className="w-full"
                  prefix={<span style={{ color: "var(--canto-pack-accent)" }}>✦</span>}
                />
              ) : (
                <BoardScrollText animOn={animOn} className="w-full text-[10px] font-bold">
                  ✦ {effectiveHeader || "CANTO STAGE"} · {isPlaying ? "ON AIR" : "STANDBY"}
                </BoardScrollText>
              )}
            </div>
            <span
              className="canto-mono shrink-0 text-[10px] font-extrabold"
              style={{ color: "var(--canto-pack-secondary)" }}
            >
              {isPlaying ? "LIVE" : "IDLE"}
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
