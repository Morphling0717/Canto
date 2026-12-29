import React, { useMemo } from "react";
import { Sparkles } from "lucide-react";
import { themeRgba } from "../../theme/cantoThemeSuites";
import {
  CoutureDividerBeam,
  CoutureIdentityRibbon,
  CoutureMonumentCard,
  CoutureRichBody,
  fmtShortTime,
  formatInteractionPillText,
  getTierColors,
  isSpecialEvent,
  resolveCardPaddingPx,
  resolveDanmakuThemeKit,
  resolveSpatialItemGeometry,
  type DanmakuSpatialEngineProps,
} from "../platform/CoutureDanmakuKit";
import { deriveVisualEmphasisHint, type DanmakuEvent } from "../platform/eventContract";
import { AmountLabel } from "../platform/primitives/AmountLabel";
import { AssetSlot } from "../platform/primitives/AssetSlot";
import { Avatar } from "../platform/primitives/Avatar";
import { BottomPinnedScrollFeed } from "../platform/primitives/BottomPinnedScrollFeed";

/**
 * DM-02: `荣光双区台` (Honor Spotlight Shrine Split Stage)
 *
 * Distinct 2-chamber architectural layout:
 * - Upper Illuminated Monument Shrine (~34%..46%): polarity-aware pedestal for Pinned SC / Guard / BlindBox / Paid Gift
 * - Ornate Theme Couture Divider Beam
 * - Lower Live Rolling Audience Pit: honors `bubble_width_mode`, `bubble_width_pct`, `message_align`,
 *   light/dark Couture surfaces, and conditional overflow-only top feather.
 */
export const SpotlightSplitEngine: React.FC<DanmakuSpatialEngineProps> = ({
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

  const namePx = Math.round(12 * cfg.font_scale * cfg.name_font_scale * 10) / 10;
  const bodyPx = Math.round(13.4 * cfg.font_scale * cfg.body_font_scale * 10) / 10;
  const metaPx = Math.max(11, Math.round(11 * cfg.font_scale * cfg.meta_font_scale * 10) / 10);

  const heroPinnedSc = pinnedSuperChats[0] ?? null;
  const heroSpecial = useMemo(() => {
    if (heroPinnedSc) return null;
    for (let i = events.length - 1; i >= 0; i--) {
      const ev = events[i];
      if (isSpecialEvent(ev)) {
        if (ev.kind === "gift" && ev.money.status === "free") continue;
        return ev;
      }
    }
    return null;
  }, [events, heroPinnedSc]);

  const heroFallbackChat = useMemo(() => {
    if (heroPinnedSc || heroSpecial) return null;
    for (let i = events.length - 1; i >= 0; i--) {
      const ev = events[i];
      if (ev.kind === "chat") return ev;
    }
    return null;
  }, [events, heroPinnedSc, heroSpecial]);

  const secondaryScs = pinnedSuperChats.slice(1, 4);

  const feedEvents = useMemo(() => {
    return events.filter((ev) => {
      if (heroSpecial && ev.eventId === heroSpecial.eventId) return false;
      return true;
    });
  }, [events, heroSpecial]);

  return (
    <div
      data-dm-engine="spotlight_split"
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
      style={{ opacity: cfg.text_opacity }}
    >
      {/* UPPER CHAMBER: Illuminated Honor Monument Shrine */}
      <div className="shrink-0" style={{ minHeight: "148px", maxHeight: "46%" }}>
        {heroPinnedSc || heroSpecial ? (
          <CoutureMonumentCard
            pinnedSc={heroPinnedSc}
            event={heroSpecial}
            mode="pedestal"
            kit={kit}
            cfg={cfg}
          />
        ) : heroFallbackChat ? (
          <div
            data-dm-monument="pedestal-chat"
            className="relative flex h-full flex-col justify-between overflow-hidden"
            style={{
              padding: resolveCardPaddingPx(cfg, 12, 14),
              borderRadius: kit.cardRadius,
              clipPath: kit.cardClipPath,
              background: kit.heroCardBg,
              border: `1.5px solid ${kit.surfaceBorder}`,
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                {cfg.show_avatar && (
                  <Avatar
                    avatarUrl={heroFallbackChat.user.avatarUrl}
                    name={heroFallbackChat.user.name}
                    sizePx={cfg.avatar_size}
                    ringColor={kit.accent}
                  />
                )}
                <CoutureIdentityRibbon
                  user={heroFallbackChat.user}
                  cfg={cfg}
                  kit={kit}
                  namePx={namePx}
                  metaPx={metaPx}
                  noContour={kit.isLight}
                />
              </div>
              {kit.motifAsset ? (
                <AssetSlot
                  src={kit.motifAsset}
                  alt=""
                  width={36}
                  height={36}
                  style={{ width: "28px", height: "28px", objectFit: "contain" }}
                />
              ) : (
                <Sparkles className="h-4 w-4 shrink-0" style={{ color: kit.textAccent }} />
              )}
            </div>
            <div className="mt-2">
              <CoutureRichBody
                event={heroFallbackChat}
                cfg={cfg}
                kit={kit}
                freezeStatic={freezeStatic}
                bodyPx={bodyPx + 1.5}
              />
            </div>
            <div
              className="mt-2 text-[9.5px] font-bold tracking-[0.14em] uppercase opacity-85"
              style={{ color: kit.textSecondary }}
            >
              ✦ HONOR SPOTLIGHT // 焦点席
            </div>
          </div>
        ) : (
          <div
            className="flex h-[144px] flex-col items-center justify-center gap-1.5 text-center"
            style={{
              borderRadius: kit.cardRadius,
              border: `1px dashed ${kit.surfaceBorder}`,
              background: kit.subtleRowBg,
              color: kit.textMuted,
            }}
          >
            <Sparkles className="h-4 w-4" style={{ color: kit.textAccent }} />
            <span className="text-xs font-bold tracking-wider">静候首位荣光嘉宾登台</span>
          </div>
        )}
      </div>

      {/* Optional Multi-SC Queue Chips */}
      {secondaryScs.length > 0 && (
        <div className="mt-1.5 flex shrink-0 flex-wrap gap-1.5">
          {secondaryScs.map((sc) => (
            <div
              key={sc.scId}
              className="relative flex items-center gap-1.5 overflow-hidden rounded-[14px] px-2.5 py-0.5 tabular-nums font-extrabold"
              style={{
                fontSize: `${Math.max(12, Math.round(metaPx * 1.02))}px`,
                background: kit.pinnedChipBg,
                border: `1.2px solid ${kit.surfaceBorder}`,
                color: kit.pinnedChipText,
              }}
            >
              <span style={{ color: kit.textGold }}>✦</span>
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

      {/* CENTER ORNATE COUTURE DIVIDER */}
      <CoutureDividerBeam kit={kit} label="AUDIENCE PIT · 实时席" />

      {/* LOWER CHAMBER: Crisp Rolling Audience Feed (Honors bubble width & alignment!) */}
      <BottomPinnedScrollFeed
        gap={Math.max(4, cfg.item_gap)}
        topPadPx={4}
        bottomPadPx={12}
        sidePadLeftPx={2}
        sidePadRightPx={2}
        depsKey={`${feedEvents.length}:${cfg.font_scale}:${cfg.bubble_width_mode}:${cfg.bubble_width_pct}`}
      >
        {feedEvents.map((ev: DanmakuEvent) => {
          const enterCls =
            cfg.enable_animations && !floodState.active && isEventFresh(ev.eventId)
              ? "cdm-anim-up"
              : "";

          const itemBoxStyle: React.CSSProperties = {
            alignSelf: geo.alignSelf,
            width: geo.width,
            minWidth: geo.minWidth,
            maxWidth: geo.maxWidth,
          };

          if (isSpecialEvent(ev)) {
            return (
              <div key={ev.eventId} className="shrink-0" style={itemBoxStyle}>
                <CoutureMonumentCard
                  event={ev}
                  mode="banner"
                  kit={kit}
                  cfg={cfg}
                  enterCls={enterCls}
                />
              </div>
            );
          }

          if (ev.kind !== "chat") {
            return (
              <div
                key={ev.eventId}
                className={`shrink-0 break-words rounded-md px-2.5 py-1 text-[11.5px] font-semibold ${enterCls}`}
                style={{
                  ...itemBoxStyle,
                  background: themeRgba(kit.accent, kit.isLight ? 0.14 : 0.16),
                  borderLeft: geo.isRight ? undefined : `2px solid ${kit.accent}`,
                  borderRight: geo.isRight ? `2px solid ${kit.accent}` : undefined,
                  textAlign: geo.isRight ? "right" : geo.isCenter ? "center" : "left",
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
          const railColor = isVip
            ? tc.border
            : tier === "fan"
              ? kit.accent
              : themeRgba(kit.accent, 0.48);

          return (
            <div
              key={ev.eventId}
              data-dm-item-id={ev.eventId}
              data-viewer-tier={tier}
              className={`relative shrink-0 overflow-hidden ${enterCls}`}
              style={{
                ...itemBoxStyle,
                padding: resolveCardPaddingPx(cfg, 6, 10),
                borderRadius: "8px",
                background: isVip ? kit.surfaceVipBg : kit.surfaceBg,
                borderLeft: geo.isRight
                  ? `1px solid ${isVip ? themeRgba(tc.border, 0.35) : kit.hairlineSoft}`
                  : `3px solid ${railColor}`,
                borderRight: geo.isRight
                  ? `3px solid ${railColor}`
                  : `1px solid ${isVip ? themeRgba(tc.border, 0.35) : kit.hairlineSoft}`,
                borderTop: `1px solid ${isVip ? themeRgba(tc.border, 0.48) : kit.hairlineSoft}`,
                borderBottom: `1px solid ${isVip ? themeRgba(tc.border, 0.4) : kit.hairlineSoft}`,
                textAlign: geo.isRight ? "right" : "left",
              }}
            >
              <div
                className={`flex items-center justify-between gap-1.5 ${
                  geo.isRight ? "flex-row-reverse" : "flex-row"
                }`}
              >
                <div
                  className={`flex min-w-0 items-center gap-1.5 ${
                    geo.isRight ? "flex-row-reverse" : "flex-row"
                  }`}
                >
                  {cfg.show_avatar && (
                    <Avatar
                      avatarUrl={ev.user.avatarUrl}
                      name={ev.user.name}
                      sizePx={cfg.avatar_size}
                      ringColor={isVip ? tc.border : undefined}
                    />
                  )}
                  <CoutureIdentityRibbon
                    user={ev.user}
                    cfg={cfg}
                    kit={kit}
                    namePx={namePx}
                    metaPx={metaPx}
                    compact={!isVip}
                    alignRight={geo.isRight}
                    noContour={kit.isLight}
                  />
                </div>
                {cfg.show_timestamp && (
                  <span
                    className="shrink-0 tabular-nums font-bold"
                    style={{
                      fontSize: `${Math.max(11.5, metaPx)}px`,
                      color: kit.isLight ? kit.textSecondary : kit.textMuted,
                    }}
                  >
                    {fmtShortTime(ev.timestampMs)}
                  </span>
                )}
              </div>

              {ev.replyTo && (
                <div
                  className="mt-1 break-words font-bold"
                  style={{
                    fontSize: `${Math.max(12.5, Math.round(bodyPx * 0.82))}px`,
                    color: kit.textSecondary,
                  }}
                >
                  ↳ 回复 @{ev.replyTo.userName}
                </div>
              )}

              <div className="mt-1">
                <CoutureRichBody
                  event={ev}
                  cfg={cfg}
                  kit={kit}
                  freezeStatic={freezeStatic}
                  bodyPx={bodyPx}
                  alignRight={geo.isRight}
                />
              </div>
            </div>
          );
        })}
      </BottomPinnedScrollFeed>
    </div>
  );
};
