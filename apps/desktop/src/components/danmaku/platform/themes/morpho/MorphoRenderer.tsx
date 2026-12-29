import React from "react";
import { Gift, Sparkles } from "lucide-react";
import {
  deriveVisualEmphasisHint,
  formatRoomOnlineLabel,
  getIdentityPrivilegeDisplay,
  getPlatformChipLabel,
  type BlindBoxEvent,
  type ChatMessageEvent,
  type DanmakuEvent,
  type GiftItemEvent,
  type GuardEvent,
  type RedPocketEvent,
  type SuperChatEvent,
} from "../../eventContract";
import type { ThemeRendererProps } from "../../themeContract";
import { ensureReadableForeground } from "../../CoutureDanmakuKit";
import { AmountLabel } from "../../primitives/AmountLabel";
import { AssetSlot } from "../../primitives/AssetSlot";
import { Avatar } from "../../primitives/Avatar";
import { BottomPinnedScrollFeed } from "../../primitives/BottomPinnedScrollFeed";
import { OverflowAutoScroller } from "../../primitives/OverflowAutoScroller";
import {
  hasAccompanyingTextWithSticker,
  RichText,
  StickerPrimitive,
} from "../../primitives/RichText";
import "./morpho.css";

function fmtTime(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export const MorphoRenderer: React.FC<ThemeRendererProps> = ({
  streamEvents,
  pinnedSuperChats,
  latestActivity,
  roomMeta,
  settings,
  auditionFlash,
  isEventFresh,
}) => {
  const variantId = settings.variantId === "open_sky" ? "open_sky" : "ogee_arch";
  const isFrameless = variantId === "open_sky" || !settings.showStageFrame;
  const showArchFrame = !isFrameless && settings.frameOpacity > 0.01;
  const headerLabel = settings.stageTitle.trim() || "MORPHO · SANCTUARY";
  const onlineText = settings.showOnlineCount
    ? formatRoomOnlineLabel(roomMeta)
    : null;

  return (
    <div
      className="morpho-stage"
      data-morpho-root="true"
      data-morpho-variant={variantId}
      style={{
        ["--mph-surface-opacity" as string]: String(settings.surfaceOpacity),
      }}
    >
      {/* Layer 0: Width-Independent Sanctuary Interior Fill (skipped completely in `open_sky` or 0% surfaceOpacity!) */}
      {!isFrameless && settings.surfaceOpacity > 0.01 && (
        <div
          className="morpho-backdrop"
          aria-hidden="true"
          data-morpho-layer="arch-backdrop"
        />
      )}

      {/* Layer 1: Width-Independent Double Hairline Sanctuary Frame & Unstretched Lunar Garland */}
      {showArchFrame && (
        <div
          aria-hidden="true"
          data-morpho-layer="arch-ornaments"
          style={{ position: "absolute", inset: 0, zIndex: 10, pointerEvents: "none", opacity: settings.frameOpacity }}
        >
          <div className="morpho-frame-rails canto-ornament-hue-target" />
          {settings.showOrnaments && (
            <AssetSlot src="./danmaku-assets/morpho/moon-pearl-garland.svg" alt="" className="morpho-garland canto-amb-is-twinkle canto-ornament-hue-target" />
          )}
        </div>
      )}

      {/* Layer 3: Perched Illustrated Butterflies & Sanctuary Crest (explicit zIndex: 28 above arch & stream!) */}
      {showArchFrame && (
        <div
          aria-hidden="true"
          data-morpho-layer="arch-crest-butterflies"
          style={{ position: "absolute", inset: 0, zIndex: 28, pointerEvents: "none", opacity: settings.frameOpacity }}
        >
          {settings.showOrnaments && (
            <>
              <AssetSlot
                src="./danmaku-assets/morpho/morpho-butterfly-hero.png"
                alt=""
                width={320}
                height={310}
                className="morpho-hero-butterfly-tl canto-amb-is-butterfly-hero canto-ornament-hue-target"
              />
              <AssetSlot
                src="./danmaku-assets/morpho/morpho-butterfly-hero.png"
                alt=""
                width={320}
                height={310}
                className="morpho-hero-butterfly-br canto-amb-is-butterfly-mini canto-ornament-hue-target"
              />
            </>
          )}

          {settings.showStageHeader && (
            <div className="morpho-top-crest">
              <span style={{ color: "var(--couture-secondary, #7dd3fc)" }}>✦</span>
              <span>{headerLabel}</span>
              <span style={{ color: "var(--couture-accent, #c084fc)" }}>✦</span>
            </div>
          )}
        </div>
      )}

      {/* Layer 2: Floating Ethereal Stream Viewport */}
      <div
        className={`morpho-content ${isFrameless ? "morpho-content-frameless" : ""}`}
        data-morpho-layer="stream-viewport"
      >
        {pinnedSuperChats.length > 0 && (
          <div className="morpho-pinned-bar" data-morpho-pinned="true">
            {pinnedSuperChats.map((sc) => (
              <div key={sc.scId} className="morpho-pinned-crystal">
                <span style={{ color: "#7dd3fc" }}>☾</span>
                <AmountLabel money={sc.money} style={{ color: "#fde68a", fontFamily: "ui-monospace, monospace" }} />
                <span style={{ overflowWrap: "anywhere" }}>
                  {sc.user.name}
                </span>
                <span style={{ opacity: 0.84, fontSize: "11px", fontFamily: "ui-monospace, monospace", flexShrink: 0 }}>
                  {sc.remainingSecs}s
                </span>
                <span
                  style={{
                    position: "absolute",
                    left: 0,
                    bottom: 0,
                    height: "2px",
                    width: `${Math.round(sc.progressRatio * 100)}%`,
                    background: "linear-gradient(90deg, #c084fc, #7dd3fc)",
                  }}
                />
              </div>
            ))}
          </div>
        )}

        {auditionFlash && (
          <div
            style={{
              position: "absolute",
              left: "28px",
              right: "28px",
              top: isFrameless ? "12px" : "60px",
              zIndex: 45,
              pointerEvents: "none",
              textAlign: "center",
              padding: "4px 12px",
              borderRadius: "999px",
              background: "linear-gradient(90deg, rgba(168,85,247,0.92), rgba(56,189,248,0.92))",
              border: "1px solid #ffffff",
              color: "#0b1024",
              fontSize: "11px",
              fontWeight: 800,
              boxShadow: "0 4px 14px rgba(0, 0, 0, 0.45)",
            }}
          >
            {auditionFlash}
          </div>
        )}

        <BottomPinnedScrollFeed
          className="morpho-stream"
          innerClassName="morpho-stream-inner"
          dataAttrs={{ "data-morpho-feed": "true" }}
          gap="var(--canto-message-gap, 11px)"
          topPadPx={10}
          bottomPadPx={16}
          sidePadLeftPx={4}
          sidePadRightPx={6}
          depsKey={`${streamEvents.length}:${variantId}:${settings.fontScale}:${settings.bodyFontScale}:${settings.bubbleWidthMode}:${settings.bubbleWidthPct}:${settings.messageGapPx}`}
        >
          {streamEvents.map((ev, idx) => (
            <MorphoEventNode
              key={ev.eventId}
              event={ev}
              isLatest={settings.highlightLatest && idx === streamEvents.length - 1}
              isFresh={isEventFresh ? isEventFresh(ev.eventId) : false}
              settings={settings}
            />
          ))}
        </BottomPinnedScrollFeed>

        {(latestActivity || onlineText) && (
          <div className="morpho-activity-chip" data-morpho-activity="true">
            {latestActivity && (
              <span className="morpho-activity-pill" data-canto-welcome-pill="true">
                <span style={{ color: "var(--couture-secondary, #7dd3fc)", flexShrink: 0 }}>✦</span>
                <OverflowAutoScroller axis="x" className="min-w-0 flex-1">
                  <span>{latestActivity.text}</span>
                </OverflowAutoScroller>
              </span>
            )}
            {onlineText && (
              <span className="morpho-online-pill" data-canto-online-pill="true">
                <span style={{ color: "var(--couture-secondary, #7dd3fc)", flexShrink: 0 }}>●</span>
                <span>{onlineText}</span>
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

const MorphoEventNode: React.FC<{
  event: DanmakuEvent;
  isLatest: boolean;
  isFresh: boolean;
  settings: ThemeRendererProps["settings"];
}> = React.memo(({ event, isLatest, isFresh, settings }) => {
  const enterCls = isFresh && settings.motionEnabled ? "morpho-enter" : "";
  switch (event.kind) {
    case "chat":
      return <MorphoFloatingWire event={event} isLatest={isLatest} enterCls={enterCls} settings={settings} />;
    case "super_chat":
      return <MorphoLightBeamCard event={event} enterCls={enterCls} />;
    case "guard":
      return <MorphoAstrolabeGuard event={event} enterCls={enterCls} />;
    case "blind_box":
      return <MorphoConstellationReveal event={event} enterCls={enterCls} />;
    case "gift":
      return <MorphoStarRibbonGift event={event} enterCls={enterCls} settings={settings} />;
    case "red_pocket":
      return <MorphoLanternPocket event={event} enterCls={enterCls} />;
    case "entry_effect":
      return (
        <div
          className={`morpho-entry-wing canto-cjk-outline ${enterCls}`}
          data-event-kind="entry_effect"
          data-guard-level={event.privilegeLevel}
        >
          <span>✦ {event.copyWriting.replace(/<%|%>/g, "")} ✦</span>
        </div>
      );
    case "enter":
    case "follow":
    case "share":
    case "like": {
      const msg =
        event.kind === "enter"
          ? `${event.user.name} 进入了直播间`
          : event.kind === "follow"
            ? `${event.user.name} ${event.followKind === "special" ? "特别关注了主播" : "关注了主播"}`
            : event.kind === "share"
              ? `${event.user.name} 分享了直播间`
              : `${event.user.name} ${event.likeText}`;
      return (
        <div className={`morpho-free-whisper ${enterCls}`} data-event-kind={event.kind}>
          <span style={{ color: "#7dd3fc" }}>✦</span>
          <span>{msg}</span>
        </div>
      );
    }
    case "system_notice":
      return (
        <div
          className={enterCls}
          data-event-kind="system_notice"
          style={{
            flexShrink: 0,
            alignSelf: "center",
            padding: "3px 12px",
            border: "1px dashed rgba(125, 211, 252, 0.55)",
            background: "rgba(16, 13, 44, 0.86)",
            color: "#bae6fd",
            fontSize: "0.85em",
          }}
        >
          ☾ 星图提示：{event.message}
        </div>
      );
    default:
      return null;
  }
});
MorphoEventNode.displayName = "MorphoEventNode";

const MorphoFloatingWire: React.FC<{
  event: ChatMessageEvent;
  isLatest: boolean;
  enterCls: string;
  settings: ThemeRendererProps["settings"];
}> = React.memo(({ event, isLatest, enterCls, settings }) => {
  const user = event.user;
  const emphasis = deriveVisualEmphasisHint(
    user,
    settings.currentRoomMedalOnly,
    settings.tierStylingEnabled,
  );
  const isGovernor = emphasis === "governor";
  const isOwner = user.platformRoles.includes("owner");
  const isMod = user.platformRoles.includes("moderator");
  const privilege = getIdentityPrivilegeDisplay(user);
  const isDouyin = user.platform === "douyin";
  const showDouyinHonor = isDouyin && (user.wealthLevel ?? 0) > 0;
  const showMedal =
    settings.showMedal &&
    user.fanMedal &&
    user.fanMedal.name.trim().length > 0 &&
    (!settings.currentRoomMedalOnly || user.fanMedal.isCurrentRoom);

  const wireBorder = isGovernor
    ? "#fbbf24"
    : emphasis === "admiral"
      ? "#e879f9"
      : emphasis === "captain"
        ? "#7dd3fc"
        : isLatest
          ? "#ffffff"
          : "rgba(196, 181, 253, 0.78)";

  const tabBg = isGovernor
    ? "linear-gradient(90deg, #fde68a, #fda4af)"
    : isOwner
      ? "linear-gradient(90deg, #fef08a, #fbbf24)"
      : emphasis === "admiral"
        ? "linear-gradient(90deg, #f0abfc, #c4b5fd)"
        : emphasis === "captain"
          ? "linear-gradient(90deg, #bae6fd, #e0f2fe)"
          : "#f5f3ff";

  const authorType = isOwner ? "owner" : isMod ? "moderator" : privilege ? "member" : "normal";
  const renderAvatar = settings.avatarMode === "always";
  const customNameColor =
    settings.respectUserNameColor && user.nameColor
      ? ensureReadableForeground(user.nameColor, true, "#160e33")
      : undefined;

  return (
    <article
      className={`morpho-chat-row ${enterCls}`}
      data-event-kind="chat"
      data-morpho-component="MorphoFloatingWire"
      data-author-type={authorType}
      data-guard-level={user.guardLevel}
      data-medal-level={user.fanMedal?.level ?? 0}
    >
      <div className="morpho-wire-wrap">
        {settings.showOrnaments && (
          <AssetSlot
            src="./danmaku-assets/morpho/morpho-butterfly-mini.png"
            alt=""
            width={193}
            height={200}
            className="morpho-mini-butterfly canto-ornament-hue-target"
          />
        )}

        <div className="morpho-top-tab-bar">
          <span
            className="morpho-chamfer-tab"
            style={{
              background: tabBg.includes("gradient") ? tabBg : undefined,
              backgroundColor: !tabBg.includes("gradient") ? tabBg : undefined,
              fontSize: `calc(0.84em * var(--canto-name-scale, 1))`,
            }}
          >
            {renderAvatar && (
              <Avatar
                name={user.name}
                avatarUrl={user.avatarUrl}
                sizePx={settings.avatarSizePx}
                ringColor={isGovernor ? "#fbbf24" : "#7dd3fc"}
              />
            )}
            {isGovernor && <span>♛</span>}
            <span
              className="morpho-tab-name"
              style={customNameColor ? { color: customNameColor } : undefined}
            >
              {user.name}
            </span>
          </span>

          {settings.showPlatformBadge && (
            <span
              style={{
                padding: "1px 6px",
                borderRadius: "3px",
                fontSize: `max(10.5px, calc(0.7em * var(--canto-meta-scale, 1)))`,
                fontWeight: 800,
                lineHeight: 1.3,
                background: isDouyin ? "rgba(8, 47, 73, 0.92)" : "rgba(136, 19, 55, 0.9)",
                border: isDouyin ? "1px solid #22d3ee" : "1px solid #fb7185",
                color: isDouyin ? "#a5f3fc" : "#ffe4e6",
              }}
            >
              {getPlatformChipLabel(user.platform)}
            </span>
          )}
          {isOwner && (
            <span style={{ padding: "1px 6px", borderRadius: "3px", background: "#f59e0b", color: "#1c0d04", fontSize: `max(11px, calc(0.74em * var(--canto-meta-scale, 1)))`, fontWeight: 800, lineHeight: 1.3 }}>
              主播
            </span>
          )}
          {isMod && (
            <span style={{ padding: "1px 6px", borderRadius: "3px", background: "rgba(12, 42, 68, 0.92)", border: "1px solid #38bdf8", color: "#bae6fd", fontSize: `max(11px, calc(0.74em * var(--canto-meta-scale, 1)))`, fontWeight: 800, lineHeight: 1.3 }}>
              房管
            </span>
          )}
          {privilege && (
            <span
              style={{
                padding: "1px 6px",
                borderRadius: "3px",
                fontSize: `max(11px, calc(0.74em * var(--canto-meta-scale, 1)))`,
                fontWeight: 800,
                lineHeight: 1.3,
                background:
                  privilege.tier === "governor"
                    ? "#fde68a"
                    : privilege.tier === "admiral"
                      ? "rgba(147, 51, 234, 0.92)"
                      : "rgba(2, 132, 199, 0.92)",
                color: privilege.tier === "governor" ? "#1c0d04" : "#ffffff",
              }}
            >
              {privilege.icon} {privilege.label}
            </span>
          )}
          {showMedal && user.fanMedal && (
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                borderRadius: "3px",
                overflow: "hidden",
                fontSize: `max(11px, calc(0.74em * var(--canto-meta-scale, 1)))`,
                fontWeight: 700,
                lineHeight: 1.35,
                border: "1px solid rgba(196, 181, 253, 0.65)",
                background: "rgba(20, 14, 48, 0.92)",
                color: "#f5f3ff",
                opacity: user.fanMedal.isLighted ? 1 : 0.62,
              }}
            >
              <span style={{ padding: "0 5px" }}>{user.fanMedal.name}</span>
              <span style={{ padding: "0 5px", background: "rgba(192, 132, 252, 0.3)", fontFamily: "ui-monospace, monospace" }}>
                {user.fanMedal.level}
              </span>
            </span>
          )}
          {showDouyinHonor && (
            <span
              style={{
                padding: "1px 6px",
                borderRadius: "3px",
                fontSize: `max(10.5px, calc(0.7em * var(--canto-meta-scale, 1)))`,
                fontWeight: 700,
                lineHeight: 1.3,
                fontFamily: "ui-monospace, monospace",
                background: "rgba(120, 53, 15, 0.78)",
                border: "1px solid rgba(251, 191, 36, 0.55)",
                color: "#fde68a",
              }}
            >
              荣誉 Lv.{user.wealthLevel}
            </span>
          )}
        </div>

        <div
          className={`morpho-wire-box ${isLatest ? "morpho-wire-box-latest" : ""} ${isGovernor ? "morpho-wire-box-governor" : ""}`}
          style={{ ["--mph-wire-border" as string]: wireBorder }}
        >
          <svg width="68" height="22" viewBox="0 0 68 22" aria-hidden="true" style={{ position: "absolute", left: 0, top: 0, pointerEvents: "none", opacity: 0.85 }}>
            <path d="M 2 11 Q 26 15 56 2" fill="none" stroke="#ffffff" strokeOpacity="0.65" strokeWidth="0.9" strokeDasharray="2 2.5" />
            <circle cx="28" cy="11" r="1.4" fill="#ffffff" />
            <circle cx="44" cy="6.5" r="1.1" fill="#7dd3fc" />
          </svg>

          <svg width="24" height="42" viewBox="0 0 24 42" aria-hidden="true" style={{ position: "absolute", right: "2px", top: "1px", pointerEvents: "none", opacity: 0.9 }}>
            <path d="M 2 1 Q 18 5 18 32" fill="none" stroke="#7dd3fc" strokeOpacity="0.72" strokeWidth="0.9" strokeDasharray="2 2.5" />
            <circle cx="17.5" cy="17" r="1.2" fill="#7dd3fc" />
            <circle cx="18" cy="32" r="2.2" fill="#ffffff" />
          </svg>

          <span
            className="morpho-bottom-diamond"
            style={{ background: isGovernor ? "#fbbf24" : "#ffffff" }}
          />

          <div
            className="morpho-body-copy canto-cjk-outline"
            style={{
              fontSize: `calc(1em * var(--canto-body-scale, 1))`,
              fontWeight: settings.fontWeight,
              letterSpacing: `${settings.letterSpacing}px`,
              lineHeight: settings.lineHeight,
            }}
          >
            {event.replyTo && (
              <div style={{ fontSize: "0.78em", fontWeight: 700, color: "#7dd3fc", marginBottom: "2px" }}>
                ↳ 回复 @{event.replyTo.userName}
              </div>
            )}
            {event.sticker && (
              <StickerPrimitive
                sticker={event.sticker}
                freezeDynamic={settings.freezeDynamicStickers}
                maxHeightPx={58}
                fallbackText={event.text}
              />
            )}
            {hasAccompanyingTextWithSticker(event.text, event.segments, event.sticker) && (
              <div style={{ marginTop: event.sticker ? "4px" : undefined }}>
                <RichText
                  segments={event.segments}
                  freezeDynamic={settings.freezeDynamicStickers}
                />
              </div>
            )}
            {settings.showTimestamp && (
              <div
                style={{
                  marginTop: "2px",
                  textAlign: "right",
                  fontSize: `max(11px, calc(0.74em * var(--canto-meta-scale, 1)))`,
                  fontFamily: "ui-monospace, monospace",
                  color: "rgba(224, 242, 254, 0.84)",
                  textShadow: "none",
                }}
              >
                {fmtTime(event.timestampMs)}
              </div>
            )}
          </div>
        </div>
      </div>
    </article>
  );
});
MorphoFloatingWire.displayName = "MorphoFloatingWire";

const MorphoLightBeamCard: React.FC<{ event: SuperChatEvent; enterCls: string }> = React.memo(({ event, enterCls }) => (
  <article
    className={`morpho-lightbeam-sc ${enterCls}`}
    data-event-kind="super_chat"
    data-morpho-component="MorphoLightBeamCard"
    data-price-level={event.money.priceLevel ?? 2}
    style={{ fontSize: `calc(1em * var(--canto-gift-scale, 1))` }}
  >
    <div className="morpho-beam-pillar" aria-hidden="true" />
    <AssetSlot src="./danmaku-assets/morpho/starlight-crescent.svg" alt="" className="morpho-beam-crescent" />
    <div className="morpho-beam-card">
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
        <span style={{ fontFamily: "Georgia, Songti SC, serif", fontSize: "0.86em", fontWeight: 700, letterSpacing: "0.14em", color: "#e0f2fe" }}>
          {event.user.name}
        </span>
        <AmountLabel
          money={event.money}
          prefix="✦ SC "
          className="morpho-crystal-amount morpho-crystal-amount-sc"
        />
      </div>
      <div className="canto-cjk-outline" style={{ marginTop: "6px", lineHeight: 1.48, color: "#ffffff", overflowWrap: "anywhere" }}>
        {event.message}
      </div>
    </div>
  </article>
));
MorphoLightBeamCard.displayName = "MorphoLightBeamCard";

const MorphoAstrolabeGuard: React.FC<{ event: GuardEvent; enterCls: string }> = React.memo(({ event, enterCls }) => {
  const tone =
    event.guardLevel === 1 ? "#fde68a" : event.guardLevel === 2 ? "#e879f9" : "#7dd3fc";
  const glow =
    event.guardLevel === 1
      ? "rgba(253, 230, 138, 0.52)"
      : event.guardLevel === 2
        ? "rgba(232, 121, 249, 0.48)"
        : "rgba(125, 211, 252, 0.48)";

  return (
    <article
      className={`morpho-astrolabe-guard ${enterCls}`}
      data-event-kind="guard"
      data-morpho-component="MorphoAstrolabeGuard"
      data-guard-level={event.guardLevel}
      style={{
        ["--mph-guard-tone" as string]: tone,
        ["--mph-guard-glow" as string]: glow,
        fontSize: `calc(1em * var(--canto-gift-scale, 1))`,
      }}
    >
      <div className="morpho-orb-emblem" aria-hidden="true">
        {event.guardLevel === 1 && <div className="morpho-orb-rays" />}
        {(event.guardLevel === 1 || event.guardLevel === 2) && <div className="morpho-orb-orbit" />}
        <div className="morpho-orb-ring" />
        <AssetSlot
          src="./danmaku-assets/morpho/morpho-butterfly-hero.png"
          alt=""
          width={320}
          height={310}
          style={{ position: "relative", zIndex: 2, width: "52px", height: "50px", objectFit: "contain" }}
        />
      </div>
      <div className="canto-cjk-outline" style={{ fontSize: "0.78em", letterSpacing: "0.34em", color: tone, fontWeight: 800 }}>
        ✦ ASTROLABE · {event.guardName} ✦
      </div>
      <div className="morpho-guard-pill" style={{ marginTop: "4px" }}>
        <span>{event.user.name}</span>
        <span style={{ opacity: 0.82 }}>开通 {event.num}{event.unit}</span>
        <AmountLabel
          money={event.money}
          style={{
            padding: "1px 7px",
            borderRadius: "999px",
            background: tone,
            color: "#140c2c",
            fontWeight: 900,
            fontSize: "0.86em",
            fontFamily: "ui-monospace, monospace",
          }}
        />
      </div>
    </article>
  );
});
MorphoAstrolabeGuard.displayName = "MorphoAstrolabeGuard";

const MorphoConstellationReveal: React.FC<{ event: BlindBoxEvent; enterCls: string }> = React.memo(({ event, enterCls }) => (
  <article
    className={`morpho-constellation-box ${enterCls}`}
    data-event-kind="blind_box"
    data-morpho-component="MorphoConstellationReveal"
    style={{ fontSize: `calc(1em * var(--canto-gift-scale, 1))` }}
  >
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", fontSize: `max(11px, calc(0.8em * var(--canto-meta-scale, 1)))` }}>
      <span style={{ display: "inline-flex", alignItems: "center", gap: "5px", color: "#7dd3fc", fontWeight: 800 }}>
        <Sparkles size={13} /> 星图盲盒 · {event.boxName}
      </span>
      <AmountLabel
        money={event.money}
        className="morpho-crystal-amount morpho-crystal-amount-astral"
      />
    </div>
    <div className="canto-cjk-outline" style={{ marginTop: "5px", fontFamily: "Georgia, Songti SC, serif", color: "#f8fafc", lineHeight: 1.4 }}>
      {event.user.name} 摘获 <strong style={{ color: "#fde68a" }}>{event.revealedGiftName} ×{event.revealedNum}</strong>
    </div>
    {event.sourceCapabilities.hasBlindLedger && event.ledger && (
      <div className="morpho-ledger-strip">
        {event.ledger.paidText && (
          <span className="morpho-ledger-chip">{event.ledger.paidText}</span>
        )}
        {event.ledger.unboxedValueText && (
          <span className="morpho-ledger-chip">{event.ledger.unboxedValueText}</span>
        )}
        {event.ledger.netProfitText && (
          <span
            className={`morpho-ledger-chip ${event.ledger.isProfitPositive ? "morpho-ledger-profit" : "morpho-ledger-loss"}`}
          >
            {event.ledger.netProfitText}
          </span>
        )}
      </div>
    )}
  </article>
));
MorphoConstellationReveal.displayName = "MorphoConstellationReveal";

const MorphoStarRibbonGift: React.FC<{
  event: GiftItemEvent;
  enterCls: string;
  settings: ThemeRendererProps["settings"];
}> = React.memo(({ event, enterCls, settings }) => {
  if (event.money.status === "free") {
    return (
      <div
        className={`morpho-free-whisper ${enterCls}`}
        data-event-kind="gift"
        data-morpho-component="MorphoFreeWhisper"
      >
        <Gift size={13} color="#7dd3fc" />
        <span>
          <strong>{event.user.name}</strong> {event.action} <strong style={{ color: "#bae6fd" }}>{event.giftName} ×{event.num}</strong>
        </span>
        <AmountLabel money={event.money} style={{ fontSize: `max(11px, calc(0.78em * var(--canto-meta-scale, 1)))`, opacity: 0.86 }} />
      </div>
    );
  }

  return (
    <article
      className={`morpho-star-ribbon-gift ${enterCls}`}
      data-event-kind="gift"
      data-morpho-component="MorphoStarRibbonGift"
      style={{ fontSize: `calc(1em * var(--canto-gift-scale, 1))` }}
    >
      {event.giftWebpUrl || event.giftIconUrl ? (
        <img
          src={(!settings.freezeDynamicStickers && event.giftWebpUrl) || event.giftIconUrl || ""}
          alt=""
          style={{
            width: "32px",
            height: "32px",
            objectFit: "contain",
            flexShrink: 0,
            filter: "drop-shadow(0 0 8px rgba(125, 211, 252, 0.45))",
          }}
        />
      ) : (
        <AssetSlot
          src="./danmaku-assets/morpho/morpho-butterfly-mini.png"
          alt=""
          width={193}
          height={200}
          style={{ width: "26px", height: "27px", objectFit: "contain", flexShrink: 0 }}
        />
      )}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: "0.84em", color: "#7dd3fc", fontWeight: 700 }}>{event.user.name}</div>
        <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap", color: "#ffffff", fontWeight: 700 }}>
          <span>{event.action} {event.giftName}</span>
          <span
            key={event.comboPulseSeq}
            style={{
              padding: "0 6px",
              borderRadius: "3px",
              background: "linear-gradient(90deg, rgba(186, 230, 253, 0.92), rgba(233, 213, 255, 0.92))",
              color: "#160e33",
              fontWeight: 900,
              fontFamily: "ui-monospace, monospace",
              fontSize: "0.9em",
            }}
          >
            ×{event.num}
          </span>
        </div>
      </div>
      <AmountLabel
        money={event.money}
        showTrustSuffix
        className={`morpho-crystal-amount ${event.money.status === "confirmed" ? "morpho-crystal-amount-astral" : "morpho-crystal-amount-muted"}`}
      />
    </article>
  );
});
MorphoStarRibbonGift.displayName = "MorphoStarRibbonGift";

const MorphoLanternPocket: React.FC<{ event: RedPocketEvent; enterCls: string }> = React.memo(({ event, enterCls }) => (
  <article
    className={`morpho-lantern-pocket ${enterCls}`}
    data-event-kind="red_pocket"
    data-morpho-component="MorphoLanternPocket"
    style={{ fontSize: `calc(1em * var(--canto-gift-scale, 1))` }}
  >
    <AssetSlot
      src="./danmaku-assets/morpho/moon-lantern.png"
      alt=""
      width={108}
      height={260}
      className="morpho-lantern-img"
    />
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px" }}>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontWeight: 800, color: "#fff1f2", overflowWrap: "anywhere" }}>
          {event.user.name} · {event.pocketName}
        </div>
        <div style={{ marginTop: "2px", fontSize: `max(11px, calc(0.78em * var(--canto-meta-scale, 1)))`, color: "#fecdd3", overflowWrap: "anywhere" }}>
          月夜星灯祈愿 · {event.count} 份 · {event.phase === "start" ? "开抢中" : "预告"}
        </div>
      </div>
      <AmountLabel
        money={event.money}
        showTrustSuffix
        style={{
          padding: "2px 8px",
          borderRadius: "999px",
          background: "#fb7185",
          color: "#ffffff",
          fontWeight: 900,
          fontSize: "0.82em",
          fontFamily: "ui-monospace, monospace",
          flexShrink: 0,
        }}
      />
    </div>
  </article>
));
MorphoLanternPocket.displayName = "MorphoLanternPocket";
