import React, { useMemo } from "react";
import { themeRgba } from "../../theme/cantoThemeSuites";
import {
  CoutureIdentityRibbon,
  CoutureMonumentCard,
  CoutureRichBody,
  fmtShortTime,
  formatInteractionPillText,
  getTierColors,
  isElevatedTurn,
  isSpecialEvent,
  resolveCardPaddingPx,
  resolveDanmakuThemeKit,
  type DanmakuSpatialEngineProps,
} from "../platform/CoutureDanmakuKit";
import { deriveVisualEmphasisHint } from "../platform/eventContract";
import { AmountLabel } from "../platform/primitives/AmountLabel";
import { AssetSlot } from "../platform/primitives/AssetSlot";
import { Avatar } from "../platform/primitives/Avatar";
import { BottomPinnedScrollFeed } from "../platform/primitives/BottomPinnedScrollFeed";

/**
 * DM-03: `交错对谈台` (Staggered Duet Dialog Stage)
 *
 * - LEFT LANE (Normal & Fan Audience): Outer Avatar + Left-Tailed bubble
 * - RIGHT LANE (Captain / Admiral / Governor / Host / Mod / @Reply turns):
 *   Mirrored Right Avatar + Right-Tailed luminous Couture bubble
 * - Honors `bubble_width_mode` (`fill` / `fit` / `custom`) & `bubble_width_pct` across bubbles & banners.
 * - Full light/dark Couture polarity support + overflow-only tight top feather.
 */
export const DuetDialogEngine: React.FC<DanmakuSpatialEngineProps> = ({
  events,
  pinnedSuperChats,
  floodState,
  cfg,
  tokens,
  freezeStatic,
  isEventFresh,
}) => {
  const kit = useMemo(() => resolveDanmakuThemeKit(cfg, tokens), [cfg, tokens]);

  const namePx = Math.round(12 * cfg.font_scale * cfg.name_font_scale * 10) / 10;
  const bodyPx = Math.round(13.4 * cfg.font_scale * cfg.body_font_scale * 10) / 10;
  const metaPx = Math.max(11, Math.round(11 * cfg.font_scale * cfg.meta_font_scale * 10) / 10);
  const avatarPx = cfg.avatar_size;
  const widthPct = Math.max(50, Math.min(100, Math.round(cfg.bubble_width_pct || 86)));

  const bubbleWrapStyle: React.CSSProperties =
    cfg.bubble_width_mode === "fill"
      ? { width: "100%", maxWidth: "100%" }
      : cfg.bubble_width_mode === "custom"
        ? { width: `${widthPct}%`, maxWidth: "100%" }
        : { width: "fit-content", maxWidth: `${widthPct}%` };

  const visibleEvents = events;

  return (
    <div
      data-dm-engine="duet_dialog"
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
      style={{ opacity: cfg.text_opacity }}
    >
      {/* Top Pinned Active SC Strip */}
      {pinnedSuperChats.length > 0 && (
        <div className="mb-2 flex shrink-0 flex-wrap gap-1.5">
          {pinnedSuperChats.slice(0, 3).map((sc) => (
            <div
              key={sc.scId}
              className="relative flex items-center gap-1.5 overflow-hidden rounded-[14px] px-3 py-1 tabular-nums font-extrabold"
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
              <span
                style={{
                  position: "absolute",
                  left: 0,
                  bottom: 0,
                  height: "2.5px",
                  width: `${Math.round(sc.progressRatio * 100)}%`,
                  background: `linear-gradient(90deg, ${kit.accent}, ${kit.gold})`,
                }}
              />
            </div>
          ))}
        </div>
      )}

      {/* Dual-Lane Staggered Dialog Stream */}
      <BottomPinnedScrollFeed
        gap={Math.max(7, cfg.item_gap + 2)}
        topPadPx={6}
        bottomPadPx={12}
        sidePadLeftPx={6}
        sidePadRightPx={8}
        depsKey={`${visibleEvents.length}:${cfg.font_scale}:${cfg.bubble_width_mode}:${cfg.bubble_width_pct}`}
      >
        {visibleEvents.map((ev) => {
          const fresh = cfg.enable_animations && !floodState.active && isEventFresh(ev.eventId);

          if (isSpecialEvent(ev)) {
            return (
              <div
                key={ev.eventId}
                className="shrink-0 self-center"
                style={{
                  width: cfg.bubble_width_mode === "custom" ? `${widthPct}%` : "100%",
                  maxWidth: "100%",
                }}
              >
                <CoutureMonumentCard
                  event={ev}
                  mode="banner"
                  kit={kit}
                  cfg={cfg}
                  enterCls={fresh ? "cdm-anim-up" : ""}
                />
              </div>
            );
          }

          if (ev.kind !== "chat") {
            return (
              <div
                key={ev.eventId}
                className={`mx-auto max-w-[96%] shrink-0 break-words rounded-[14px] px-3 py-1 text-center text-[11.5px] font-bold ${
                  fresh ? "cdm-anim-up" : ""
                }`}
                style={{
                  background: themeRgba(kit.accent, kit.isLight ? 0.14 : 0.22),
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
          const isRightLane = isElevatedTurn(
            ev,
            cfg.fan_medal_current_room_only,
            cfg.tier_styling_enabled,
          );
          const isVip = tier === "captain" || tier === "admiral" || tier === "governor";
          const enterCls = fresh ? (isRightLane ? "cdm-anim-right" : "cdm-anim-left") : "";

          return (
            <div
              key={ev.eventId}
              data-dm-item-id={ev.eventId}
              data-duet-lane={isRightLane ? "right" : "left"}
              data-viewer-tier={tier}
              className={`flex shrink-0 items-start gap-2.5 ${
                isRightLane ? "flex-row-reverse pl-4" : "flex-row pr-4"
              } ${enterCls}`}
            >
              {/* Outer Floating Avatar Medallion */}
              {cfg.show_avatar && (
                <div className="relative flex shrink-0 flex-col items-center pt-1">
                  <Avatar
                    avatarUrl={ev.user.avatarUrl}
                    name={ev.user.name}
                    sizePx={avatarPx}
                    ringColor={isVip ? tc.border : isRightLane ? kit.accent : kit.surfaceBorder}
                  />
                  {isRightLane && kit.motifAsset && (
                    <AssetSlot
                      src={kit.motifAsset}
                      alt=""
                      width={20}
                      height={20}
                      style={{
                        position: "absolute",
                        top: "-4px",
                        right: "-2px",
                        width: "16px",
                        height: "16px",
                        objectFit: "contain",
                      }}
                    />
                  )}
                </div>
              )}

              {/* Floating Identity Header + Asymmetrically Tailed Speech Bubble */}
              <div
                className={`flex min-w-0 flex-1 flex-col ${
                  isRightLane ? "items-end" : "items-start"
                }`}
              >
                {(() => {
                  const transparentLightMeta =
                    kit.isLight && (!cfg.show_stage_frame || cfg.panel_bg_opacity < 0.38);
                  const timestampEl = cfg.show_timestamp ? (
                    <span
                      className="shrink-0 tabular-nums font-bold"
                      style={{
                        fontSize: `${Math.max(11, metaPx)}px`,
                        color: kit.isLight ? kit.textSecondary : kit.textMuted,
                        textShadow: kit.isLight ? "none" : kit.contourShadow,
                        marginRight: isRightLane ? "2px" : undefined,
                        marginLeft: !isRightLane ? "2px" : undefined,
                      }}
                    >
                      {fmtShortTime(ev.timestampMs)}
                    </span>
                  ) : null;
                  return (
                    <CoutureIdentityRibbon
                      user={ev.user}
                      cfg={cfg}
                      kit={kit}
                      namePx={namePx}
                      metaPx={metaPx}
                      alignRight={isRightLane}
                      noContour={kit.isLight}
                      leadingSlot={isRightLane ? timestampEl : undefined}
                      trailingSlot={!isRightLane ? timestampEl : undefined}
                      containerClassName="mb-1 max-w-full"
                      containerStyle={
                        transparentLightMeta
                          ? {
                              background: "rgba(255, 250, 245, 0.92)",
                              border: `1px solid ${kit.surfaceBorder}`,
                              borderRadius: "12px",
                              padding: "3px 10px",
                              boxShadow: "0 2px 8px rgba(0, 0, 0, 0.2)",
                            }
                          : undefined
                      }
                    />
                  );
                })()}

                {/* Speech Bubble with Seamless Directional SVG Tail (zero border seam at any opacity) */}
                {(() => {
                  const cardAlpha = Math.max(0, Math.min(1, cfg.card_bg_opacity));
                  const showTail = cardAlpha > 0.01;
                  const tailFill = isRightLane
                    ? kit.coutureId === "pastel"
                      ? `rgba(242, 240, 250, ${(0.97 * cardAlpha).toFixed(3)})`
                      : kit.coutureId === "playbill"
                        ? `rgba(252, 239, 209, ${(0.97 * cardAlpha).toFixed(3)})`
                        : kit.isLight
                          ? kit.surfaceBg
                          : themeRgba(tc.border, 0.34 * cardAlpha)
                    : kit.surfaceBg;
                  const tailStroke = isRightLane ? tc.border : kit.surfaceBorder;
                  const bubbleRadius = isRightLane
                    ? "16px 4px 16px 16px"
                    : "4px 16px 16px 16px";
                  const borderMaskStyle: React.CSSProperties = showTail
                    ? {
                        maskImage: "linear-gradient(#000, #000), linear-gradient(#000, #000)",
                        maskPosition: isRightLane ? "0 0, right 9.7px" : "0 0, left 9.7px",
                        maskSize: "100% 100%, 4px 10.4px",
                        maskRepeat: "no-repeat",
                        maskComposite: "exclude",
                        WebkitMaskImage:
                          "linear-gradient(#000, #000), linear-gradient(#000, #000)",
                        WebkitMaskPosition: isRightLane ? "0 0, right 9.7px" : "0 0, left 9.7px",
                        WebkitMaskSize: "100% 100%, 4px 10.4px",
                        WebkitMaskRepeat: "no-repeat",
                        WebkitMaskComposite: "xor",
                      }
                    : {};
                  return (
                    <div
                      className={`relative block ${showTail ? (isRightLane ? "pr-[7px]" : "pl-[7px]") : ""}`}
                      style={bubbleWrapStyle}
                    >
                      {showTail && (
                        <svg
                          width="7"
                          height="13"
                          viewBox="0 0 7 13"
                          aria-hidden="true"
                          className="pointer-events-none absolute top-[8.5px] z-10 overflow-visible"
                          style={
                            isRightLane
                              ? { right: 0, transform: "scaleX(-1)" }
                              : { left: 0 }
                          }
                        >
                          <path
                            d="M 7.1 1.2 L 1.0 5.4 Q 0.1 6.2 1.2 7.1 L 7.1 11.6 Z"
                            fill={tailFill}
                            stroke="none"
                          />
                          <path
                            d="M 7.6 1.1 L 1.0 5.4 Q 0.1 6.2 1.2 7.1 L 7.6 11.7"
                            fill="none"
                            stroke={tailStroke}
                            strokeWidth="1.3"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      )}

                      <div
                        className="relative w-full overflow-hidden"
                        style={{
                          padding: resolveCardPaddingPx(cfg, 8, 12),
                          borderRadius: bubbleRadius,
                          background: isRightLane ? kit.surfaceVipBg : kit.surfaceBg,
                          boxShadow:
                            cardAlpha <= 0.01
                              ? "none"
                              : isRightLane
                                ? tc.glow
                                : `0 3px 10px rgba(0, 0, 0, ${kit.isLight ? "0.1" : "0.25"})`,
                        }}
                      >
                        {showTail && (
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-0"
                            style={{
                              borderRadius: bubbleRadius,
                              border: `1.3px solid ${tailStroke}`,
                              boxShadow: isRightLane
                                ? `inset 0 0 0 2px ${kit.isLight ? "rgba(255,255,255,0.65)" : "rgba(255,255,255,0.06)"}`
                                : undefined,
                              ...borderMaskStyle,
                            }}
                          />
                        )}
                        {ev.replyTo && (
                          <div
                            className="mb-1 flex flex-wrap items-center gap-1 rounded px-2 py-0.5 font-extrabold"
                            style={{
                              fontSize: `${Math.max(12.5, Math.round(bodyPx * 0.82))}px`,
                              background: kit.replyChipBg,
                              borderLeft: `2.5px solid ${kit.gold}`,
                              color: kit.textSecondary,
                            }}
                          >
                            <span>↳ 回复</span>
                            <span className="break-words" style={{ color: kit.textGold }}>
                              @{ev.replyTo.userName}
                            </span>
                          </div>
                        )}
                        <CoutureRichBody
                          event={ev}
                          cfg={cfg}
                          kit={kit}
                          freezeStatic={freezeStatic}
                          bodyPx={bodyPx}
                        />
                      </div>
                    </div>
                  );
                })()}
              </div>
            </div>
          );
        })}
      </BottomPinnedScrollFeed>
    </div>
  );
};
