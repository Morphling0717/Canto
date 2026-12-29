import React, { useMemo } from "react";
import { Gift } from "lucide-react";
import { themeRgba } from "../../theme/cantoThemeSuites";
import {
  CoutureIdentityRibbon,
  CoutureMonumentCard,
  fmtShortTime,
  formatInteractionPillText,
  getTierColors,
  isSpecialEvent,
  resolveCardPaddingPx,
  resolveDanmakuThemeKit,
  resolveSpatialItemGeometry,
  resolveSpatialTextStyle,
  type DanmakuSpatialEngineProps,
} from "../platform/CoutureDanmakuKit";
import { deriveVisualEmphasisHint } from "../platform/eventContract";
import { AmountLabel } from "../platform/primitives/AmountLabel";
import { Avatar } from "../platform/primitives/Avatar";
import { BottomPinnedScrollFeed } from "../platform/primitives/BottomPinnedScrollFeed";
import {
  hasAccompanyingTextWithSticker,
  RichText,
  StickerPrimitive,
} from "../platform/primitives/RichText";

/**
 * DM-07: `星轨战术轴` (Orbital Telemetry Spine + High-Density Matrix)
 *
 * - Continuous vertical luminous orbital spine (`◉ → ○`) anchored along the left rail
 *   (or mirrored seamlessly to the RIGHT rail when `message_align === "right"`!).
 * - Full light/dark Couture surface polarity (ZERO dark charcoal rows on Playbill / Pastel!).
 * - Honors `bubble_width_mode`, `bubble_width_pct`, `message_align`, and overflow-only feather.
 */
export const OrbitalCompactEngine: React.FC<DanmakuSpatialEngineProps> = ({
  events,
  pinnedSuperChats,
  floodState,
  cfg,
  tokens,
  freezeStatic,
  isEventFresh,
}) => {
  const kit = useMemo(() => resolveDanmakuThemeKit(cfg, tokens), [cfg, tokens]);
  const geo = useMemo(() => resolveSpatialItemGeometry(cfg), [cfg]);

  const namePx = Math.round(11.6 * cfg.font_scale * cfg.name_font_scale * 10) / 10;
  const bodyPx = Math.round(12.8 * cfg.font_scale * cfg.body_font_scale * 10) / 10;
  const metaPx = Math.max(11, Math.round(11 * cfg.font_scale * cfg.meta_font_scale * 10) / 10);

  const visibleEvents = events;
  const isRightRail = geo.isRight;
  const rowContentStyle: React.CSSProperties =
    cfg.bubble_width_mode === "fill"
      ? { flex: "1 1 0%", minWidth: 0 }
      : cfg.bubble_width_mode === "custom"
        ? { width: geo.width, maxWidth: "calc(100% - 28px)", minWidth: 0 }
        : { width: "fit-content", maxWidth: geo.maxWidth, minWidth: 0 };

  return (
    <div
      data-dm-engine="orbital_compact"
      className="relative flex min-h-0 flex-1 flex-col overflow-hidden"
      style={{ opacity: cfg.text_opacity }}
    >
      {/* Top Compact Pinned SC Strip */}
      {pinnedSuperChats.length > 0 && (
        <div
          className={`mb-1.5 flex shrink-0 flex-wrap gap-1.5 ${
            isRightRail ? "justify-end pr-6" : "justify-start pl-6"
          }`}
        >
          {pinnedSuperChats.slice(0, 3).map((sc) => (
            <div
              key={sc.scId}
              className="flex items-center gap-1.5 rounded px-2.5 py-1 tabular-nums font-extrabold"
              style={{
                fontSize: `${Math.max(12, Math.round(metaPx * 1.02))}px`,
                background: kit.pinnedChipBg,
                border: `1.2px solid ${kit.accent}`,
                color: kit.pinnedChipText,
              }}
            >
              <span style={{ color: kit.textGold }}>◉</span>
              <AmountLabel money={sc.money} style={{ color: kit.textGold, fontWeight: 900 }} />
              <span className="break-words">{sc.user.name}</span>
              <span className="tabular-nums opacity-90">{sc.remainingSecs}s</span>
            </div>
          ))}
        </div>
      )}

      {/* Continuous Luminous Vertical Orbital Spine (Mirrors to right rail on right-align!) */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute bottom-2 top-2 w-[2px] rounded-full ${
            isRightRail ? "right-[10px]" : "left-[10px]"
          }`}
          style={{
            background: `linear-gradient(180deg, transparent 0%, ${themeRgba(kit.accent, 0.55)} 15%, ${kit.accent} 78%, ${kit.gold} 100%)`,
          }}
        />

        <BottomPinnedScrollFeed
          gap={Math.max(3, cfg.item_gap - 2)}
          topPadPx={4}
          bottomPadPx={10}
          sidePadLeftPx={0}
          sidePadRightPx={2}
          depsKey={`${visibleEvents.length}:${cfg.font_scale}:${cfg.bubble_width_mode}:${cfg.bubble_width_pct}`}
        >
          {visibleEvents.map((ev, idx) => {
            const isLatest = cfg.highlight_latest && idx === visibleEvents.length - 1;
            const fresh = cfg.enable_animations && !floodState.active && isEventFresh(ev.eventId);
            const enterCls = fresh ? "cdm-anim-up" : "";
            const isPaidSpecial =
              isSpecialEvent(ev) && !(ev.kind === "gift" && ev.money.status === "free");

            const renderNode = (color: string, star = false) => (
              <div className="relative flex w-[22px] shrink-0 items-center justify-center self-stretch">
                {star ? (
                  <span
                    className="relative z-10 text-[11px] leading-none"
                    style={{
                      color,
                      textShadow: kit.isLight ? "none" : `0 0 8px ${color}`,
                    }}
                  >
                    ✦
                  </span>
                ) : isLatest ? (
                  <span
                    className="cdm-orbital-node-live relative z-10 h-2.5 w-2.5 rounded-full"
                    style={{
                      backgroundColor: kit.gold,
                      color: kit.gold,
                      border: `2px solid ${kit.nodeCoreBg}`,
                    }}
                  />
                ) : (
                  <span
                    className="relative z-10 h-2 w-2 rounded-full"
                    style={{
                      backgroundColor: kit.nodeCoreBg,
                      border: `1.6px solid ${color}`,
                    }}
                  />
                )}
              </div>
            );

            const rowDirClass = isRightRail ? "flex-row-reverse" : "flex-row";

            if (isPaidSpecial) {
              return (
                <div
                  key={ev.eventId}
                  className={`flex shrink-0 items-center gap-1.5 ${rowDirClass} ${enterCls}`}
                >
                  {renderNode(kit.gold, true)}
                  <div style={rowContentStyle}>
                    <CoutureMonumentCard event={ev} mode="banner" kit={kit} cfg={cfg} />
                  </div>
                </div>
              );
            }

            if (ev.kind === "gift") {
              return (
                <div
                  key={ev.eventId}
                  className={`flex shrink-0 items-center gap-1.5 ${rowDirClass} ${enterCls}`}
                >
                  {renderNode(kit.secondary)}
                  <div
                    className={`flex items-center gap-1.5 px-2 py-0.5 ${
                      isRightRail ? "flex-row-reverse rounded-l-md" : "rounded-r-md"
                    }`}
                    style={{
                      ...rowContentStyle,
                      background: themeRgba(kit.accent, kit.isLight ? 0.14 : 0.16),
                      borderLeft: isRightRail ? undefined : `2px solid ${kit.accent}`,
                      borderRight: isRightRail ? `2px solid ${kit.accent}` : undefined,
                      fontSize: `${bodyPx - 0.5}px`,
                      color: kit.textPrimary,
                    }}
                  >
                    {cfg.show_timestamp && (
                      <span
                        className="shrink-0 font-mono"
                        style={{ fontSize: `${metaPx}px`, color: kit.textMuted }}
                      >
                        {fmtShortTime(ev.timestampMs)}
                      </span>
                    )}
                    <Gift className="h-3.5 w-3.5 shrink-0" style={{ color: kit.textAccent }} />
                    <span className="min-w-0 flex-1 break-words">
                      <strong className="mr-1">{ev.user.name}</strong>
                      <span className="opacity-80">{ev.action}</span>{" "}
                      <strong style={{ color: kit.textSecondary }}>
                        {ev.giftName} ×{ev.num}
                      </strong>
                    </span>
                    <span
                      className="shrink-0 rounded px-1.5 py-0.5 font-mono text-[11px] font-bold"
                      style={{
                        background: kit.ledgerChipBg,
                        border: `1px solid ${kit.hairlineSoft}`,
                        color: kit.ledgerChipText,
                      }}
                    >
                      <AmountLabel money={ev.money} />
                    </span>
                  </div>
                </div>
              );
            }

            if (ev.kind !== "chat") {
              return (
                <div
                  key={ev.eventId}
                  className={`flex shrink-0 items-center gap-1.5 ${rowDirClass} ${enterCls}`}
                >
                  {renderNode(kit.accent)}
                  <div
                    className="break-words px-2 py-0.5 text-[11.5px] font-semibold"
                    style={{
                      ...rowContentStyle,
                      color: kit.textSecondary,
                      textAlign: isRightRail ? "right" : "left",
                    }}
                  >
                    {formatInteractionPillText(ev)}
                  </div>
                </div>
              );
            }

            const tier = deriveVisualEmphasisHint(
              ev.user,
              cfg.fan_medal_current_room_only,
              cfg.tier_styling_enabled,
            );
            const tc = getTierColors(tier, kit);
            const isVip = tier === "captain" || tier === "admiral" || tier === "governor";
            const ocAlpha = Math.max(0, Math.min(1, cfg.card_bg_opacity));
            const rowBg =
              ocAlpha <= 0.01
                ? "transparent"
                : isVip
                  ? kit.isLight
                    ? kit.surfaceVipBg
                    : `linear-gradient(${isRightRail ? "270deg" : "90deg"}, ${themeRgba(tc.border, 0.24 * ocAlpha)} 0%, rgba(12, 14, 28, ${(0.72 * ocAlpha).toFixed(3)}) 70%, transparent 100%)`
                  : isLatest
                    ? themeRgba(kit.accent, (kit.isLight ? 0.16 : 0.18) * ocAlpha)
                    : kit.subtleRowBg;
            const bodyTextStyle = resolveSpatialTextStyle(cfg, kit.isLight);

            return (
              <div
                key={ev.eventId}
                data-dm-item-id={ev.eventId}
                data-viewer-tier={tier}
                className={`flex shrink-0 items-center gap-1.5 ${rowDirClass} ${enterCls}`}
              >
                {renderNode(
                  isVip ? tc.border : tier === "fan" ? kit.accent : kit.surfaceBorder,
                  isVip,
                )}
                <div
                  className={`flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 ${
                    isRightRail ? "justify-end rounded-l-md text-right" : "rounded-r-md text-left"
                  }`}
                  style={{
                    ...rowContentStyle,
                    padding: resolveCardPaddingPx(cfg, 4, 8),
                    background: rowBg,
                    borderBottom: `1px solid ${isVip ? themeRgba(tc.border, 0.42 * ocAlpha) : kit.hairlineSoft}`,
                  }}
                >
                  {cfg.show_timestamp && (
                    <span
                      className="shrink-0 font-mono"
                      style={{ fontSize: `${metaPx}px`, color: kit.textMuted }}
                    >
                      {fmtShortTime(ev.timestampMs)}
                    </span>
                  )}
                  {cfg.show_avatar && (
                    <span className="inline-flex shrink-0 self-center">
                      <Avatar
                        avatarUrl={ev.user.avatarUrl}
                        name={ev.user.name}
                        sizePx={cfg.avatar_size}
                        ringColor={isVip ? tc.border : undefined}
                      />
                    </span>
                  )}
                  <CoutureIdentityRibbon
                    user={ev.user}
                    cfg={cfg}
                    kit={kit}
                    namePx={namePx}
                    metaPx={metaPx}
                    compact={true}
                    alignRight={isRightRail}
                    noContour={kit.isLight}
                  />
                  <span style={{ color: kit.textMuted, fontSize: `${bodyPx}px` }}>:</span>
                  {ev.replyTo && (
                    <span
                      className="break-words rounded px-1 py-0.5 text-[11px] font-bold"
                      style={{ background: kit.replyChipBg, color: kit.textSecondary }}
                    >
                      @{ev.replyTo.userName}
                    </span>
                  )}
                  {ev.sticker && (
                    <StickerPrimitive
                      sticker={ev.sticker}
                      freezeDynamic={freezeStatic}
                      maxHeightPx={32}
                      fallbackText={ev.text}
                    />
                  )}
                  {hasAccompanyingTextWithSticker(ev.text, ev.segments, ev.sticker) && (
                    <span
                      className="min-w-0 break-words"
                      style={{
                        fontSize: `${bodyPx}px`,
                        fontWeight: cfg.font_weight,
                        letterSpacing: cfg.letter_spacing !== 0 ? `${cfg.letter_spacing}px` : undefined,
                        color: kit.textPrimary,
                        lineHeight: cfg.line_height,
                        ...bodyTextStyle,
                      }}
                    >
                      <RichText segments={ev.segments} freezeDynamic={freezeStatic} />
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </BottomPinnedScrollFeed>
      </div>
    </div>
  );
};
