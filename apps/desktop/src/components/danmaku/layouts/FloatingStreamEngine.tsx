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
  resolveDanmakuThemeKit,
  resolveSpatialItemGeometry,
  type DanmakuSpatialEngineProps,
} from "../platform/CoutureDanmakuKit";
import { deriveVisualEmphasisHint } from "../platform/eventContract";
import { AmountLabel } from "../platform/primitives/AmountLabel";
import { AssetSlot } from "../platform/primitives/AssetSlot";
import { Avatar } from "../platform/primitives/Avatar";
import { BottomPinnedScrollFeed } from "../platform/primitives/BottomPinnedScrollFeed";

/**
 * DM-08: `无框悬浮流` (Frameless Live2D Companion Floating Aura)
 *
 * - Strictly zero outer stage box and zero rectangular row containers.
 * - Uses 8-direction dark contour on dark themes and 8-direction crisp ivory sticker halo on light themes.
 * - Full `bubble_width_mode`, `bubble_width_pct`, and `message_align` (`left` / `center` / `right`) support,
 *   including right-hugging Live2D shoulder mirroring (`flex-row-reverse`, right-side VIP bar & gradient underline!).
 */
export const FloatingStreamEngine: React.FC<DanmakuSpatialEngineProps> = ({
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

  const namePx = Math.round(12.2 * cfg.font_scale * cfg.name_font_scale * 10) / 10;
  const bodyPx = Math.round(14.2 * cfg.font_scale * cfg.body_font_scale * 10) / 10;
  const metaPx = Math.max(11, Math.round(11 * cfg.font_scale * cfg.meta_font_scale * 10) / 10);

  const visibleEvents = events;
  const isRight = geo.isRight;
  const isCenter = geo.isCenter;

  return (
    <div
      data-dm-engine="floating_stream"
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
      style={{ opacity: cfg.text_opacity, background: "transparent" }}
    >
      {/* Floating Top SC Pills */}
      {pinnedSuperChats.length > 0 && (
        <div
          className={`mb-2 flex shrink-0 flex-wrap gap-1.5 ${
            isRight ? "justify-end" : isCenter ? "justify-center" : "justify-start"
          }`}
        >
          {pinnedSuperChats.slice(0, 3).map((sc) => (
            <div
              key={sc.scId}
              className="flex items-center gap-1.5 rounded-full px-3 py-1 tabular-nums font-extrabold"
              style={{
                fontSize: `${Math.max(12, Math.round(metaPx * 1.05))}px`,
                background: kit.pinnedChipBg,
                border: `1.2px solid ${kit.isLight ? kit.accent : kit.gold}`,
                color: kit.pinnedChipText,
                boxShadow: `0 2px 8px rgba(0, 0, 0, ${kit.isLight ? "0.14" : "0.4"})`,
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

      {/* Open Floating Editorial Stream (Zero Boxes!) */}
      <BottomPinnedScrollFeed
        gap={Math.max(8, cfg.item_gap + 3)}
        topPadPx={6}
        bottomPadPx={14}
        sidePadLeftPx={2}
        sidePadRightPx={2}
        depsKey={`${visibleEvents.length}:${cfg.font_scale}:${cfg.bubble_width_mode}:${cfg.bubble_width_pct}`}
      >
        {visibleEvents.map((ev) => {
          const fresh = cfg.enable_animations && !floodState.active && isEventFresh(ev.eventId);
          const enterCls = fresh ? "cdm-anim-up" : "";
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
                  mode="floating_crest"
                  kit={kit}
                  cfg={cfg}
                  enterCls={enterCls}
                  alignRight={isRight}
                />
              </div>
            );
          }

          if (ev.kind !== "chat") {
            const haloStroke = kit.isLight
              ? "1.9px rgba(255, 252, 246, 0.96)"
              : "2.0px rgba(6, 8, 18, 0.96)";
            return (
              <div
                key={ev.eventId}
                className={`shrink-0 break-words px-1 text-[12px] font-bold ${enterCls}`}
                style={{
                  ...itemBoxStyle,
                  color: kit.textSecondary,
                  paintOrder: "stroke fill",
                  WebkitTextStroke: haloStroke,
                  textShadow: kit.contourShadow,
                  textAlign: isRight ? "right" : isCenter ? "center" : "left",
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
          const lineDir = isRight ? "270deg" : "90deg";
          const haloStroke = kit.isLight
            ? "2.1px rgba(255, 252, 246, 0.96)"
            : "2.2px rgba(6, 8, 18, 0.96)";
          const metaHaloStroke = kit.isLight
            ? "1.7px rgba(255, 252, 246, 0.96)"
            : "1.8px rgba(6, 8, 18, 0.96)";

          const underlineCss = isVip
            ? `linear-gradient(${lineDir}, ${tc.border} 0%, ${themeRgba(kit.accent, 0.56)} 50%, transparent 88%)`
            : tier === "fan"
              ? `linear-gradient(${lineDir}, ${themeRgba(kit.accent, 0.72)} 0%, transparent 68%)`
              : `linear-gradient(${lineDir}, ${kit.isLight ? "rgba(42,33,25,0.34)" : "rgba(255,255,255,0.28)"} 0%, transparent 58%)`;

          return (
            <div
              key={ev.eventId}
              data-dm-item-id={ev.eventId}
              data-viewer-tier={tier}
              data-frameless-row="true"
              className={`relative shrink-0 px-1 pb-1.5 ${enterCls}`}
              style={{
                ...itemBoxStyle,
                background: "transparent",
              }}
            >
              <div
                className={`flex items-start gap-2.5 ${
                  isRight ? "flex-row-reverse text-right" : "flex-row text-left"
                }`}
              >
                {cfg.show_avatar ? (
                  <div className="relative mt-0.5 shrink-0">
                    <Avatar
                      avatarUrl={ev.user.avatarUrl}
                      name={ev.user.name}
                      sizePx={Math.max(20, Math.min(30, cfg.avatar_size))}
                      ringColor={isVip ? tc.border : themeRgba(kit.accent, 0.65)}
                    />
                  </div>
                ) : (
                  <span
                    aria-hidden="true"
                    className="mt-2 h-2 w-2 shrink-0 rotate-45"
                    style={{
                      backgroundColor: isVip ? tc.border : kit.accent,
                      boxShadow: `0 0 8px ${isVip ? tc.border : kit.accent}`,
                    }}
                  />
                )}

                <div className="min-w-0 flex-1">
                  <div
                    className={`flex flex-wrap items-center justify-between gap-1.5 ${
                      isRight ? "flex-row-reverse" : "flex-row"
                    }`}
                  >
                    <div
                      className={`flex min-w-0 flex-wrap items-center gap-1.5 ${
                        isRight ? "flex-row-reverse" : "flex-row"
                      }`}
                    >
                      <CoutureIdentityRibbon
                        user={ev.user}
                        cfg={cfg}
                        kit={kit}
                        namePx={namePx}
                        metaPx={metaPx}
                        alignRight={isRight}
                      />
                      {isVip && kit.motifAsset && (
                        <AssetSlot
                          src={kit.motifAsset}
                          alt=""
                          width={20}
                          height={20}
                          style={{ width: "17px", height: "17px", objectFit: "contain" }}
                        />
                      )}
                    </div>
                    {cfg.show_timestamp && (
                      <span
                        className="shrink-0 font-mono font-semibold"
                        style={{
                          fontSize: `${metaPx}px`,
                          color: kit.textMuted,
                          paintOrder: "stroke fill",
                          WebkitTextStroke: metaHaloStroke,
                          textShadow: kit.contourShadow,
                        }}
                      >
                        {fmtShortTime(ev.timestampMs)}
                      </span>
                    )}
                  </div>

                  <div
                    className={`mt-1 ${
                      isVip ? (isRight ? "border-r-2 pr-2" : "border-l-2 pl-2") : ""
                    }`}
                    style={{
                      borderLeftColor: isVip && !isRight ? tc.border : undefined,
                      borderRightColor: isVip && isRight ? tc.border : undefined,
                      paintOrder: "stroke fill",
                      WebkitTextStroke: haloStroke,
                      textShadow: kit.contourShadow,
                    }}
                  >
                    {ev.replyTo && (
                      <div
                        className="mb-0.5 break-words font-extrabold"
                        style={{
                          fontSize: `${Math.max(12.5, Math.round(bodyPx * 0.82))}px`,
                          color: kit.textSecondary,
                        }}
                      >
                        ↳ 回复 @{ev.replyTo.userName}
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

              {/* Luminous Open Hairline Underline */}
              <div
                aria-hidden="true"
                className="mt-1.5 w-full rounded-full"
                style={{
                  height: isVip ? "2px" : "1px",
                  background: underlineCss,
                }}
              />
            </div>
          );
        })}
      </BottomPinnedScrollFeed>
    </div>
  );
};
