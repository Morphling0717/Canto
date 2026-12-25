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
              className="relative flex items-center gap-1.5 overflow-hidden rounded-full px-3 py-1 tabular-nums font-extrabold"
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
        sidePadLeftPx={2}
        sidePadRightPx={2}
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
                className={`mx-auto max-w-[96%] shrink-0 break-words rounded-full px-3 py-1 text-center text-[11.5px] font-bold ${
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
                        right: "-5px",
                        width: "17px",
                        height: "17px",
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
                  return (
                    <div
                      className={`mb-1 flex flex-wrap items-center gap-1.5 ${
                        isRightLane ? "flex-row-reverse" : "flex-row"
                      }`}
                      style={
                        transparentLightMeta
                          ? {
                              background: "rgba(255, 250, 245, 0.92)",
                              border: `1px solid ${kit.surfaceBorder}`,
                              borderRadius: "999px",
                              padding: "2px 8px",
                              boxShadow: "0 2px 8px rgba(0, 0, 0, 0.22)",
                            }
                          : undefined
                      }
                    >
                      <CoutureIdentityRibbon
                        user={ev.user}
                        cfg={cfg}
                        kit={kit}
                        namePx={namePx}
                        metaPx={metaPx}
                        alignRight={isRightLane}
                        noContour={kit.isLight}
                      />
                      {cfg.show_timestamp && (
                        <span
                          className="tabular-nums font-bold"
                          style={{
                            fontSize: `${Math.max(11.5, metaPx)}px`,
                            color: kit.isLight ? kit.textSecondary : kit.textMuted,
                            textShadow: kit.isLight ? "none" : kit.contourShadow,
                          }}
                        >
                          {fmtShortTime(ev.timestampMs)}
                        </span>
                      )}
                    </div>
                  );
                })()}

                {/* Speech Bubble with Directional SVG Tail */}
                <div
                  className={`relative block ${isRightLane ? "pr-[7px]" : "pl-[7px]"}`}
                  style={bubbleWrapStyle}
                >
                  <svg
                    width="9"
                    height="13"
                    viewBox="0 0 9 13"
                    aria-hidden="true"
                    className="pointer-events-none absolute top-[8px] z-10"
                    style={
                      isRightLane
                        ? { right: 0, transform: "scaleX(-1)" }
                        : { left: 0 }
                    }
                  >
                    <path
                      d="M 9 0 L 1.2 4.8 Q 0 5.8 1.5 6.8 L 9 12 Z"
                      fill={
                        isRightLane
                          ? kit.isLight
                            ? "#fff5f9"
                            : themeRgba(tc.border, 0.34)
                          : kit.surfaceBg
                      }
                      stroke={isRightLane ? tc.border : kit.surfaceBorder}
                      strokeWidth="1.2"
                      strokeLinejoin="round"
                    />
                  </svg>

                  <div
                    className="relative w-full overflow-hidden"
                    style={{
                      padding: resolveCardPaddingPx(cfg, 8, 12),
                      borderRadius: isRightLane
                        ? "16px 4px 16px 16px"
                        : "4px 16px 16px 16px",
                      background: isRightLane ? kit.surfaceVipBg : kit.surfaceBg,
                      border: `1.3px solid ${isRightLane ? tc.border : kit.surfaceBorder}`,
                      boxShadow:
                        cfg.card_bg_opacity <= 0.01
                          ? "none"
                          : isRightLane
                            ? `${tc.glow}, inset 0 0 0 2px ${kit.isLight ? "rgba(255,255,255,0.65)" : "rgba(255,255,255,0.06)"}`
                            : `0 3px 10px rgba(0, 0, 0, ${kit.isLight ? "0.1" : "0.25"})`,
                    }}
                  >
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
              </div>
            </div>
          );
        })}
      </BottomPinnedScrollFeed>
    </div>
  );
};
