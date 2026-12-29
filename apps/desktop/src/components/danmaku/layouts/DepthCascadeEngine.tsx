import React, { useMemo } from "react";
import { themeRgba } from "../../theme/cantoThemeSuites";
import {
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
  type DanmakuThemeKit,
} from "../platform/CoutureDanmakuKit";
import { deriveVisualEmphasisHint } from "../platform/eventContract";
import { AmountLabel } from "../platform/primitives/AmountLabel";
import { AssetSlot } from "../platform/primitives/AssetSlot";
import { Avatar } from "../platform/primitives/Avatar";
import { BottomPinnedScrollFeed } from "../platform/primitives/BottomPinnedScrollFeed";

/**
 * Soft feathered volumetric spotlight backdrop for `DM-04 景深追光流`.
 * Fades to 0% at top, bottom, and lateral boundaries so zero hard clipping seams appear.
 */
export const DepthSpotlightBackdrop: React.FC<{ kit: DanmakuThemeKit }> = ({ kit }) => (
  <div className="relative h-full w-full overflow-hidden">
    <div
      style={{
        position: "absolute",
        inset: "6% 8% 4% 8%",
        background: `radial-gradient(62% 72% at 50% 88%, ${themeRgba(kit.accent, kit.isLight ? 0.16 : 0.24)} 0%, ${themeRgba(kit.secondary, kit.isLight ? 0.06 : 0.08)} 48%, transparent 78%)`,
      }}
    />
    <div
      style={{
        position: "absolute",
        top: "4%",
        bottom: "10%",
        left: "16%",
        right: "16%",
        background: `linear-gradient(180deg, transparent 0%, ${themeRgba(kit.accent, kit.isLight ? 0.1 : 0.14)} 26%, ${themeRgba(kit.secondary, kit.isLight ? 0.06 : 0.09)} 74%, transparent 100%)`,
        clipPath: "polygon(34% 0%, 66% 0%, 96% 100%, 4% 100%)",
      }}
    />
  </div>
);

/**
 * DM-04: `景深追光流` (3D Depth Spotlight Cascade)
 *
 * - Bottom Hero Focal Plane (`dist === 0`): polarity-aware bright parchment/porcelain on light themes
 *   and luminous velvet spotlight on dark themes (ZERO dark-on-dark hero card bug!).
 * - Upper Perspective Staircase (`dist = 1..7`): legible >= 0.58 opacity floor + overflow-only 3.5% feather.
 * - Full `bubble_width_mode`, `bubble_width_pct`, and `message_align` (`left` / `center` / `right`) support.
 */
export const DepthCascadeEngine: React.FC<DanmakuSpatialEngineProps> = ({
  events,
  pinnedSuperChats,
  floodState,
  cfg,
  tokens,
  freezeStatic,
  isEventFresh,
}) => {
  const kit = useMemo(() => resolveDanmakuThemeKit(cfg, tokens), [cfg, tokens]);
  const geo = useMemo(
    () => resolveSpatialItemGeometry(cfg, { fullWidthPct: 95 }),
    [cfg],
  );

  const namePx = Math.round(12 * cfg.font_scale * cfg.name_font_scale * 10) / 10;
  const bodyPx = Math.round(13.6 * cfg.font_scale * cfg.body_font_scale * 10) / 10;
  const metaPx = Math.max(11, Math.round(11 * cfg.font_scale * cfg.meta_font_scale * 10) / 10);

  const visibleEvents = useMemo(() => events.slice(-8), [events]);
  const total = visibleEvents.length;

  const alignItemsValue: React.CSSProperties["alignItems"] = geo.isRight
    ? "flex-end"
    : geo.isCenter
      ? "center"
      : "flex-start";
  const scaleOrigin = geo.isRight
    ? "right bottom"
    : geo.isCenter
      ? "center bottom"
      : "left bottom";

  return (
    <div
      data-dm-engine="depth_cascade"
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
      style={{ opacity: cfg.text_opacity }}
    >
      {pinnedSuperChats.length > 0 && (
        <div className="mb-1.5 flex shrink-0 flex-wrap justify-center gap-1.5">
          {pinnedSuperChats.slice(0, 3).map((sc) => (
            <div
              key={sc.scId}
              className="flex items-center gap-1.5 rounded-[14px] px-3 py-1 tabular-nums font-extrabold"
              style={{
                fontSize: `${Math.max(12, Math.round(metaPx * 1.05))}px`,
                background: kit.pinnedChipBg,
                border: `1.2px solid ${kit.accent}`,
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

      {/* 3D Depth Staircase Stack */}
      <BottomPinnedScrollFeed
        gap={Math.max(5, cfg.item_gap)}
        topPadPx={8}
        bottomPadPx={14}
        sidePadLeftPx={4}
        sidePadRightPx={4}
        alignItems={alignItemsValue}
        perspective="720px"
        depsKey={`${visibleEvents.length}:${cfg.font_scale}:${cfg.bubble_width_mode}:${cfg.bubble_width_pct}`}
      >
        {visibleEvents.map((ev, idx) => {
          const dist = total - 1 - idx;
          const isHero = dist === 0;
          const depthScale = floodState.active
            ? 1
            : isHero
              ? 1.015
              : Math.max(0.84, 0.96 - (dist - 1) * 0.03);
          const depthOpacity = floodState.active
            ? 1
            : isHero
              ? 1
              : Math.max(0.58, 0.94 - (dist - 1) * 0.08);
          const fresh = cfg.enable_animations && !floodState.active && isEventFresh(ev.eventId);

          const widthStyle: React.CSSProperties = {
            width: geo.width,
            minWidth: geo.minWidth,
            maxWidth: geo.maxWidth,
            transform: `scale(${depthScale.toFixed(3)})`,
            opacity: depthOpacity,
            transformOrigin: scaleOrigin,
          };

          if (isSpecialEvent(ev)) {
            return (
              <div
                key={ev.eventId}
                data-depth-step={dist}
                className={`shrink-0 transition-transform duration-300 ${
                  fresh ? "cdm-anim-up" : ""
                }`}
                style={{ ...widthStyle, opacity: Math.max(0.72, depthOpacity) }}
              >
                <CoutureMonumentCard event={ev} mode="banner" kit={kit} cfg={cfg} />
              </div>
            );
          }

          if (ev.kind !== "chat") {
            return (
              <div
                key={ev.eventId}
                data-depth-step={dist}
                className="shrink-0 break-words rounded-[14px] px-3 py-1 text-center text-[11.5px] font-bold"
                style={{
                  ...widthStyle,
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

          const dcAlpha = Math.max(0, Math.min(1, cfg.card_bg_opacity));
          const heroBg =
            dcAlpha <= 0.01
              ? "transparent"
              : kit.isLight
                ? isVip
                  ? kit.surfaceVipBg
                  : kit.heroCardBg
                : `linear-gradient(135deg, ${themeRgba(isVip ? tc.border : kit.accent, 0.32 * dcAlpha)} 0%, rgba(14, 12, 30, ${(0.96 * dcAlpha).toFixed(3)}) 72%)`;

          return (
            <div
              key={ev.eventId}
              data-dm-item-id={ev.eventId}
              data-depth-step={dist}
              data-viewer-tier={tier}
              className={`relative shrink-0 transition-all duration-300 ${
                fresh ? "cdm-anim-up" : ""
              }`}
              style={widthStyle}
            >
              <div
                className="relative overflow-hidden"
                style={{
                  padding: resolveCardPaddingPx(cfg, 8, 14),
                  borderRadius: kit.cardRadius,
                  clipPath: kit.cardClipPath,
                  background: isHero ? heroBg : isVip ? kit.surfaceVipBg : kit.surfaceBg,
                  border:
                    dcAlpha <= 0.01
                      ? "1px solid transparent"
                      : isHero
                        ? `1.6px solid ${isVip ? tc.border : kit.accent}`
                        : `1px solid ${isVip ? themeRgba(tc.border, 0.65) : kit.surfaceBorder}`,
                  boxShadow:
                    dcAlpha <= 0.01
                      ? "none"
                      : isHero
                        ? `0 6px 18px rgba(0, 0, 0, ${kit.isLight ? "0.14" : "0.42"}), 0 0 14px ${themeRgba(isVip ? tc.border : kit.accent, kit.isLight ? 0.18 : 0.28)}`
                        : `0 2px 8px rgba(0, 0, 0, ${kit.isLight ? "0.08" : "0.24"})`,
                  textAlign: geo.isRight ? "right" : "left",
                }}
              >
                {isHero && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-4 bottom-0 h-[2px]"
                    style={{
                      background: `linear-gradient(90deg, transparent 0%, ${kit.accent} 32%, ${kit.gold} 50%, ${kit.accent} 68%, transparent 100%)`,
                    }}
                  />
                )}

                <div
                  className={`flex items-center justify-between gap-2 ${
                    geo.isRight ? "flex-row-reverse" : "flex-row"
                  }`}
                >
                  <div
                    className={`flex min-w-0 items-center gap-2 ${
                      geo.isRight ? "flex-row-reverse" : "flex-row"
                    }`}
                  >
                    {cfg.show_avatar && (
                      <Avatar
                        avatarUrl={ev.user.avatarUrl}
                        name={ev.user.name}
                        sizePx={cfg.avatar_size}
                        ringColor={isVip ? tc.border : kit.accent}
                      />
                    )}
                    <CoutureIdentityRibbon
                      user={ev.user}
                      cfg={cfg}
                      kit={kit}
                      namePx={isHero ? namePx + 0.6 : namePx - 0.4}
                      metaPx={metaPx}
                      compact={!isHero && !isVip}
                      alignRight={geo.isRight}
                      noContour={kit.isLight}
                    />
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {isHero && kit.motifAsset && (
                      <AssetSlot
                        src={kit.motifAsset}
                        alt=""
                        width={26}
                        height={26}
                        style={{ width: "22px", height: "22px", objectFit: "contain" }}
                      />
                    )}
                    {cfg.show_timestamp && (
                      <span
                        className="tabular-nums font-bold"
                        style={{
                          fontSize: `${Math.max(11.5, metaPx)}px`,
                          color: kit.isLight ? kit.textSecondary : kit.textMuted,
                        }}
                      >
                        {fmtShortTime(ev.timestampMs)}
                      </span>
                    )}
                  </div>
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
                    bodyPx={isHero ? bodyPx + 1.2 : bodyPx - 0.3}
                    alignRight={geo.isRight}
                  />
                </div>
              </div>
            </div>
          );
        })}
      </BottomPinnedScrollFeed>
    </div>
  );
};
