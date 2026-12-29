import React, { useMemo, useRef } from "react";
import { themeRgba } from "../../theme/cantoThemeSuites";
import {
  CoutureIdentityRibbon,
  CoutureMonumentCard,
  CoutureRichBody,
  VerticalCalligraphyColumns,
  fmtShortTime,
  formatInteractionPillText,
  getTierColors,
  isSpecialEvent,
  resolveCardPaddingPx,
  resolveDanmakuThemeKit,
  type DanmakuSpatialEngineProps,
} from "../platform/CoutureDanmakuKit";
import { deriveVisualEmphasisHint } from "../platform/eventContract";
import { AmountLabel } from "../platform/primitives/AmountLabel";
import { AssetSlot } from "../platform/primitives/AssetSlot";
import { Avatar } from "../platform/primitives/Avatar";
import { useHistoricalExitFit } from "../platform/primitives/useHistoricalExitFit";

/**
 * DM-05: `竖排诗笺卷` (90° Vertical Calligraphy Handscroll — `writing-mode: vertical-rl`)
 *
 * - Exact-width `VerticalCalligraphyColumns` eliminates Blink's orthogonal-flow width collapse
 *   (ZERO cross-card text spill or author-colophon overlap even on 150+ char SCs!).
 * - Extreme essays cap slip width cleanly at <= 46% of handscroll width and engage smooth
 *   right-to-left (`axis="x-rtl"`) column auto-scrolling so 100% of every character is displayed.
 * - `useHistoricalExitFit` guarantees the newest slip ALWAYS renders while older historical
 *   slips pushed past the far edge retire cleanly as whole slips (ZERO half-cut faded cards!).
 * - Supports all 8 Couture themes (dark & light polarity) + `bubble_width_mode` / `message_align`.
 */
export const VerticalScrollEngine: React.FC<DanmakuSpatialEngineProps> = ({
  events,
  pinnedSuperChats,
  floodState,
  cfg,
  tokens,
  freezeStatic,
  isEventFresh,
}) => {
  const kit = useMemo(() => resolveDanmakuThemeKit(cfg, tokens), [cfg, tokens]);
  const trackRef = useRef<HTMLDivElement | null>(null);

  const namePx = Math.round(11.6 * cfg.font_scale * cfg.name_font_scale * 10) / 10;
  const bodyPx = Math.round(13.4 * cfg.font_scale * cfg.body_font_scale * 10) / 10;
  const metaPx = Math.max(11, Math.round(11 * cfg.font_scale * cfg.meta_font_scale * 10) / 10);
  const gapPx = Math.max(6, cfg.item_gap + 2);

  // Width-mode controls max column span per slip (short messages stay compact; ultra-long scroll smoothly!)
  const widthRatio = Math.max(0.5, Math.min(1, (cfg.bubble_width_pct || 86) / 100));
  const maxBodyWidthPx =
    cfg.bubble_width_mode === "fill"
      ? 236
      : Math.round(120 + (widthRatio - 0.5) * 2 * 136); // 120px..256px

  // In `flex-row-reverse`: oldest sits right, newest sits left.
  // `left` -> justify-end (newest anchored left); `center` -> justify-center; `right` -> justify-start (right-anchored classical scroll)
  const trackJustify =
    cfg.message_align === "center"
      ? "justify-center"
      : cfg.message_align === "right"
        ? "justify-start"
        : "justify-end";

  // Candidate window of newest 12 items; `useHistoricalExitFit` retires only historical cards past exit edge!
  const visibleEvents = useMemo(() => events.slice(-12), [events]);

  const fitDepsKey = `${visibleEvents.map((e) => e.eventId).join("|")}:${cfg.font_scale}:${cfg.body_font_scale}:${cfg.bubble_width_mode}:${cfg.bubble_width_pct}:${cfg.message_align}:${cfg.theme}`;
  useHistoricalExitFit(trackRef, gapPx, fitDepsKey);

  return (
    <div
      data-dm-engine="vertical_scroll"
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
      style={{ opacity: cfg.text_opacity }}
    >
      {/* Compact Top Pinned SC Bar (polarity-aware on both Dark & Light Couture suites) */}
      {pinnedSuperChats.length > 0 && (
        <div className="mb-1.5 flex shrink-0 flex-wrap items-center justify-center gap-1.5">
          {pinnedSuperChats.slice(0, 3).map((sc) => (
            <div
              key={sc.scId}
              className="flex items-center gap-1.5 rounded px-2.5 py-0.5 tabular-nums font-extrabold"
              style={{
                fontSize: `${Math.max(12, Math.round(metaPx * 1.02))}px`,
                background: kit.pinnedChipBg,
                border: `1.2px solid ${kit.isLight ? kit.accent : kit.gold}`,
                color: kit.pinnedChipText,
              }}
            >
              <span style={{ color: kit.textGold }}>❀</span>
              <AmountLabel
                money={sc.money}
                style={{ color: kit.textGold, fontWeight: 900 }}
              />
              <span className="break-words">{sc.user.name}</span>
              <span className="tabular-nums opacity-90">{sc.remainingSecs}s</span>
            </div>
          ))}
        </div>
      )}

      {/* Horizontal Right-to-Left Unrolling Calligraphy Handscroll Track (Zero Half-Cut Fade!) */}
      <div
        ref={trackRef}
        className={`flex min-h-0 flex-1 flex-row-reverse items-stretch ${trackJustify} overflow-hidden py-1`}
        style={{ gap: `${gapPx}px` }}
      >
        {visibleEvents.map((ev, idx) => {
          const isLatest = cfg.highlight_latest && idx === visibleEvents.length - 1;
          const fresh = cfg.enable_animations && !floodState.active && isEventFresh(ev.eventId);
          const enterCls = fresh ? "cdm-anim-unfurl" : "";

          if (isSpecialEvent(ev)) {
            return (
              <CoutureMonumentCard
                key={ev.eventId}
                event={ev}
                mode="vertical_edict"
                kit={kit}
                cfg={cfg}
                enterCls={enterCls}
                maxVerticalBodyPx={maxBodyWidthPx}
              />
            );
          }

          if (ev.kind !== "chat") {
            return (
              <div
                key={ev.eventId}
                data-fit-item="true"
                className={`flex shrink-0 items-center justify-center rounded px-2 py-2 text-[11.5px] font-bold ${enterCls}`}
                style={{
                  writingMode: "vertical-rl",
                  textOrientation: "mixed",
                  background: themeRgba(kit.accent, kit.isLight ? 0.14 : 0.2),
                  border: `1px solid ${kit.surfaceBorder}`,
                  color: kit.textSecondary,
                }}
              >
                ✦ {formatInteractionPillText(ev)}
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

          return (
            <div
              key={ev.eventId}
              data-dm-item-id={ev.eventId}
              data-fit-item="true"
              data-viewer-tier={tier}
              data-vertical-slip="true"
              className={`relative flex h-full shrink-0 flex-row-reverse items-stretch gap-2 overflow-hidden ${enterCls}`}
              style={{
                padding: resolveCardPaddingPx(cfg, 10, 10),
                borderRadius: kit.cardRadius,
                background: isVip ? kit.surfaceVipBg : kit.surfaceBg,
                border:
                  cfg.card_bg_opacity <= 0.01
                    ? "1px solid transparent"
                    : isLatest
                      ? `1.5px solid ${isVip ? tc.border : kit.isLight ? kit.accent : kit.gold}`
                      : `1px solid ${isVip ? tc.border : kit.surfaceBorder}`,
                boxShadow:
                  cfg.card_bg_opacity <= 0.01
                    ? "none"
                    : isLatest
                      ? `0 0 12px ${themeRgba(isVip ? tc.border : kit.accent, kit.isLight ? 0.2 : 0.28)}`
                      : "none",
              }}
            >
              {/* RIGHT COLUMN (Authentic Author Colophon / 落款): Avatar + Vertical Nameplate + Seal */}
              <div
                className="flex shrink-0 flex-col items-center justify-between gap-1.5"
                style={{ minWidth: `${Math.max(26, cfg.avatar_size + 6)}px` }}
              >
                <div className="flex flex-col items-center gap-1.5">
                  {cfg.show_avatar && (
                    <Avatar
                      avatarUrl={ev.user.avatarUrl}
                      name={ev.user.name}
                      sizePx={cfg.avatar_size}
                      ringColor={isVip ? tc.border : kit.surfaceBorder}
                    />
                  )}
                  <CoutureIdentityRibbon
                    user={ev.user}
                    cfg={cfg}
                    kit={kit}
                    namePx={namePx}
                    metaPx={metaPx}
                    vertical={true}
                  />
                </div>

                {/* Bottom Colophon Seal + Timestamp (never mutually exclusive!) */}
                <div className="flex shrink-0 flex-col items-center justify-center gap-1">
                  {isVip && kit.motifAsset && (
                    <AssetSlot
                      src={kit.motifAsset}
                      alt=""
                      width={18}
                      height={18}
                      style={{ width: "16px", height: "16px", objectFit: "contain" }}
                    />
                  )}
                  {cfg.show_timestamp ? (
                    <span
                      className="font-mono opacity-85"
                      style={{ fontSize: "9px", color: kit.textMuted }}
                    >
                      {fmtShortTime(ev.timestampMs)}
                    </span>
                  ) : !isVip || !kit.motifAsset ? (
                    <span
                      className="h-1.5 w-1.5 rotate-45"
                      style={{ backgroundColor: kit.accent }}
                    />
                  ) : null}
                </div>
              </div>

              {/* THIN VERTICAL INK HAIRLINE SEPARATOR */}
              <div
                aria-hidden="true"
                className="my-1 w-[1px] shrink-0"
                style={{
                  background: `linear-gradient(180deg, ${isVip ? tc.border : kit.accent} 0%, ${kit.hairlineSoft} 78%, transparent 100%)`,
                  opacity: 0.85,
                }}
              />

              {/* LEFT COLUMN: Exact-Width Multi-Column Vertical Calligraphy (Zero Cross-Card Overflow!) */}
              <VerticalCalligraphyColumns
                maxWidthPx={maxBodyWidthPx}
                minWidthPx={Math.ceil(bodyPx * 1.65)}
                disabled={!cfg.enable_animations || floodState.active}
                style={{
                  fontFamily: kit.fontSerif
                    ? '"Songti SC", "Noto Serif SC", "SimSun", serif'
                    : undefined,
                }}
              >
                <div className="flex items-start gap-1.5 py-0.5">
                  {ev.replyTo && (
                    <span
                      className="shrink-0 rounded px-0.5 py-1 text-[11px] font-bold"
                      style={{
                        background: kit.replyChipBg,
                        color: kit.textGold,
                      }}
                    >
                      回@{ev.replyTo.userName}
                    </span>
                  )}
                  <CoutureRichBody
                    event={ev}
                    cfg={cfg}
                    kit={kit}
                    freezeStatic={freezeStatic}
                    bodyPx={bodyPx}
                    vertical={true}
                  />
                </div>
              </VerticalCalligraphyColumns>
            </div>
          );
        })}
      </div>
    </div>
  );
};
