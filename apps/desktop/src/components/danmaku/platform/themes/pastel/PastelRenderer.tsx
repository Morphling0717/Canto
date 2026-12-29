import React from "react";
import { Gift, Heart, Sparkles } from "lucide-react";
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
import "./pastel.css";

function fmtTime(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export const PastelRenderer: React.FC<ThemeRendererProps> = ({
  streamEvents,
  pinnedSuperChats,
  latestActivity,
  roomMeta,
  floodState,
  settings,
  auditionFlash,
  isEventFresh,
}) => {
  const variantId = settings.variantId || "cloud_teaparty";
  const isFrameless = variantId === "sugar_float";
  const showFrame = !isFrameless && settings.showStageFrame && settings.frameOpacity > 0.01;
  const headerLabel = settings.stageTitle.trim() || "CLOUD TEA PARTY";

  const onlineText = settings.showOnlineCount
    ? formatRoomOnlineLabel(roomMeta, (n) => `茶友 ${n}`)
    : null;

  return (
    <div
      className="pastel-stage"
      data-pastel-root="true"
      data-pastel-variant={variantId}
      style={{
        ["--ps-surface-opacity" as string]: String(settings.surfaceOpacity),
      }}
    >
      {/* Layer 0: Milk-White & Strawberry-Sky Porcelain Backdrop */}
      {!isFrameless && settings.surfaceOpacity > 0.01 && (
        <div className="pastel-backdrop" aria-hidden="true" data-pastel-layer="porcelain-backdrop" />
      )}

      {/* Layer 1: Width-Independent Pearl-Sugar Double-Piped Cloud Frame */}
      {showFrame && (
        <div
          aria-hidden="true"
          data-pastel-layer="cloud-frame"
          style={{ position: "absolute", inset: 0, zIndex: 10, pointerEvents: "none", opacity: settings.frameOpacity }}
        >
          <div className="pastel-frame-rails canto-ornament-hue-target" />
        </div>
      )}

      {/* Layer 3: Break-out Winged Sugar Bell, Double Lace Bow, Scalloped Lace Hem & Macaron Bubbles */}
      {showFrame && (
        <div
          aria-hidden="true"
          data-pastel-layer="pastel-ornaments"
          style={{ position: "absolute", inset: 0, zIndex: 28, pointerEvents: "none", opacity: settings.frameOpacity }}
        >
          {settings.showOrnaments && (
            <>
              <AssetSlot
                src="./danmaku-assets/pastel/pastel-sugar-bell.png"
                alt=""
                width={164}
                height={320}
                className="pastel-bell-hero canto-amb-is-sugar"
              />
              <AssetSlot
                src="./danmaku-assets/pastel/pastel-ribbon-bow.png"
                alt=""
                width={320}
                height={305}
                className="pastel-bow-hero canto-amb-is-bow-tr"
              />
              <AssetSlot
                src="./danmaku-assets/pastel/pastel-lace-scallop.svg"
                alt=""
                className="pastel-lace-hem canto-amb-is-lace"
              />
              <span className="canto-amb-bubble canto-amb-bubble-1" style={{ bottom: "36px", left: "24%" }} />
              <span className="canto-amb-bubble canto-amb-bubble-2" style={{ bottom: "40px", right: "26%" }} />
              <span className="canto-amb-bubble canto-amb-bubble-3" style={{ bottom: "32px", left: "56%" }} />
            </>
          )}

          {settings.showStageHeader && (
            <div className="pastel-top-plaque">
              <span style={{ color: "#ec4899" }}>♡</span>
              <span>{headerLabel}</span>
              <span style={{ color: "#38bdf8" }}>✦</span>
            </div>
          )}
        </div>
      )}

      {/* Layer 2: Safe-Padded Stream Viewport */}
      <div
        className={`pastel-content ${!showFrame ? "pastel-content-frameless" : ""}`}
        data-pastel-layer="stream-viewport"
      >
        {pinnedSuperChats.length > 0 && (
          <div className="pastel-pinned-bar" data-pastel-pinned="true">
            {pinnedSuperChats.map((sc) => (
              <div key={sc.scId} className="pastel-pinned-pill">
                <span style={{ color: "#ec4899" }}>♡</span>
                <AmountLabel money={sc.money} style={{ color: "#be185d", fontFamily: "ui-monospace, monospace" }} />
                <span style={{ overflowWrap: "anywhere" }}>{sc.user.name}</span>
                <span style={{ opacity: 0.78, fontFamily: "ui-monospace, monospace", flexShrink: 0 }}>{sc.remainingSecs}s</span>
                <span
                  style={{
                    position: "absolute",
                    left: 0,
                    bottom: 0,
                    height: "2.5px",
                    width: `${Math.round(sc.progressRatio * 100)}%`,
                    background: "linear-gradient(90deg, #ec4899, #38bdf8)",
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
              left: "36px",
              right: "36px",
              top: "74px",
              zIndex: 45,
              pointerEvents: "none",
              display: "flex",
              justifyContent: "center",
            }}
          >
            <div
              style={{
                padding: "4px 14px",
                borderRadius: "999px",
                background: "linear-gradient(90deg, #ec4899, #38bdf8)",
                border: "1.4px solid #ffffff",
                color: "#ffffff",
                fontSize: "11px",
                fontWeight: 800,
              }}
            >
              {auditionFlash}
            </div>
          </div>
        )}

        <BottomPinnedScrollFeed
          className="pastel-stream"
          innerClassName="pastel-stream-inner"
          dataAttrs={{ "data-pastel-stream": "true" }}
          gap="var(--canto-message-gap, 10px)"
          topPadPx={8}
          bottomPadPx={14}
          sidePadLeftPx={4}
          sidePadRightPx={6}
          depsKey={`${streamEvents.length}:${variantId}:${settings.fontScale}:${settings.bubbleWidthMode}:${settings.bubbleWidthPct}`}
        >
          {streamEvents.map((ev, idx) => {
            const isLatest = settings.highlightLatest && idx === streamEvents.length - 1;
            const shouldAnimate =
              settings.motionEnabled &&
              !floodState.active &&
              (isEventFresh ? isEventFresh(ev.eventId) : false);
            return (
              <PastelEventRouter
                key={ev.eventId}
                event={ev}
                isLatest={isLatest}
                shouldAnimate={shouldAnimate}
                settings={settings}
              />
            );
          })}
        </BottomPinnedScrollFeed>

        {(latestActivity || onlineText) && (
          <div className="pastel-status-footer" data-pastel-activity="true">
            {latestActivity && (
              <div className="pastel-welcome-pill" data-canto-welcome-pill="true">
                <span style={{ color: "#ec4899", flexShrink: 0 }}>♡</span>
                <OverflowAutoScroller axis="x" className="min-w-0 flex-1">
                  <span>{latestActivity.text}</span>
                </OverflowAutoScroller>
              </div>
            )}
            {onlineText && (
              <span className="pastel-online-pill" data-canto-online-pill="true">
                <span style={{ color: "#ec4899", flexShrink: 0 }}>✿</span>
                <span>{onlineText}</span>
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

interface PastelEventRouterProps {
  event: DanmakuEvent;
  isLatest: boolean;
  shouldAnimate: boolean;
  settings: ThemeRendererProps["settings"];
}

const PastelEventRouter: React.FC<PastelEventRouterProps> = React.memo(
  ({ event, isLatest, shouldAnimate, settings }) => {
    const enterCls = shouldAnimate ? "pastel-enter" : "";

    switch (event.kind) {
      case "chat":
        return (
          <PastelCloudBubble
            event={event}
            isLatest={isLatest}
            enterCls={enterCls}
            settings={settings}
          />
        );
      case "super_chat":
        return <PastelLaceInvitationSC event={event} enterCls={enterCls} />;
      case "guard":
        return <PastelSugarBellMedallion event={event} enterCls={enterCls} />;
      case "blind_box":
        return <PastelTeapotSurprise event={event} enterCls={enterCls} />;
      case "gift":
        return <PastelSweetTreat event={event} enterCls={enterCls} settings={settings} />;
      case "red_pocket":
        return <PastelCandyPouch event={event} enterCls={enterCls} />;
      case "entry_effect":
        return (
          <div className={`pastel-entry-banner ${enterCls}`} data-event-kind="entry_effect">
            ✿ {event.copyWriting.replace(/<%|%>/g, "")}
          </div>
        );
      case "enter":
      case "follow":
      case "share":
      case "like": {
        const msg =
          event.kind === "enter"
            ? `${event.user.name} 加入了云朵茶会`
            : event.kind === "follow"
              ? `${event.user.name} ${event.followKind === "special" ? "特别关注了主播" : "关注了主播"}`
              : event.kind === "share"
                ? `${event.user.name} 分享了茶会邀请函`
                : `${event.user.name} ${event.likeText}`;
        return (
          <div className={`pastel-free-whisper ${enterCls}`} data-event-kind={event.kind}>
            <Heart size={12} color="#ec4899" />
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
              textAlign: "center",
              fontSize: "max(11px, 0.8em)",
              color: "#831843",
              padding: "3px 12px",
              borderRadius: "14px",
              background: "rgba(255, 250, 253, 0.96)",
              border: "1.2px solid #f472b6",
            }}
          >
            {event.message}
          </div>
        );
      default:
        return null;
    }
  },
);
PastelEventRouter.displayName = "PastelEventRouter";

const PastelCloudBubble: React.FC<{
  event: ChatMessageEvent;
  isLatest: boolean;
  enterCls: string;
  settings: ThemeRendererProps["settings"];
}> = React.memo(({ event, isLatest, enterCls, settings }) => {
  const { user } = event;
  const isOwner = user.platformRoles.includes("owner");
  const isMod = user.platformRoles.includes("moderator");
  const emphasis = deriveVisualEmphasisHint(
    user,
    settings.currentRoomMedalOnly,
    settings.tierStylingEnabled,
  );
  const isGovernor = emphasis === "governor";
  const isAdmiral = emphasis === "admiral";
  const isCaptain = emphasis === "captain";
  const privilege = getIdentityPrivilegeDisplay(user);
  const isDouyin = user.platform === "douyin";
  const showDouyinHonor = isDouyin && (user.wealthLevel ?? 0) > 0;

  const showMedal =
    settings.showMedal &&
    Boolean(user.fanMedal) &&
    (!settings.currentRoomMedalOnly || Boolean(user.fanMedal?.isCurrentRoom));

  const bubbleBorder = isGovernor
    ? "#d97706"
    : isAdmiral
      ? "#ec4899"
      : isCaptain
        ? "#38bdf8"
        : showMedal
          ? "#f472b6"
          : "rgba(244, 114, 182, 0.48)";

  const charmBg = isGovernor
    ? "linear-gradient(135deg, #f59e0b, #ec4899)"
    : isAdmiral
      ? "linear-gradient(135deg, #ec4899, #a855f7)"
      : isCaptain
        ? "linear-gradient(135deg, #38bdf8, #818cf8)"
        : "linear-gradient(135deg, #fbcfe8, #bae6fd)";

  const charmIcon = isGovernor
    ? "♛"
    : privilege?.kind === "douyin_vip"
      ? privilege.icon
      : isAdmiral
        ? "✧"
        : isCaptain
          ? "⚓"
          : isOwner
            ? "♪"
            : "✿";
  const authorType = isOwner ? "owner" : isMod ? "moderator" : privilege ? "member" : "normal";
  const defaultNameColor = isGovernor ? "#9a3412" : "#9d174d";
  const userNameColor =
    settings.respectUserNameColor && user.nameColor
      ? ensureReadableForeground(user.nameColor, true, defaultNameColor)
      : defaultNameColor;

  return (
    <article
      className={`pastel-bubble-row ${enterCls}`}
      data-event-kind="chat"
      data-pastel-component="PastelCloudBubble"
      data-author-type={authorType}
      data-guard-level={user.guardLevel}
      data-medal-level={user.fanMedal?.level ?? 0}
    >
      <div className="pastel-bubble-wrap">
        <div
          className={`pastel-bubble-card ${isGovernor ? "pastel-bubble-governor" : isLatest ? "pastel-bubble-latest" : ""}`}
          style={{ ["--ps-bubble-border" as string]: bubbleBorder }}
        >
          {settings.avatarMode === "always" ||
          (settings.avatarMode === "theme" && settings.showAvatar && Boolean(user.avatarUrl)) ? (
            <Avatar
              avatarUrl={user.avatarUrl}
              name={user.name}
              sizePx={settings.avatarSizePx}
              ringColor={isGovernor ? "#d97706" : isCaptain ? "#38bdf8" : "#f472b6"}
            />
          ) : settings.avatarMode !== "hidden" ? (
            <span
              className="pastel-charm-circle"
              aria-hidden="true"
              style={{
                background: charmBg,
                color: isGovernor || isAdmiral || isCaptain ? "#ffffff" : "#9d174d",
              }}
            >
              {charmIcon}
            </span>
          ) : null}

          <div style={{ flex: 1, minWidth: 0, position: "relative", zIndex: 2 }}>
            <div className="pastel-bubble-head">
              <span className="pastel-name" style={{ color: userNameColor }}>
                {user.name}
              </span>

              {settings.showPlatformBadge && (
                <span
                  className="pastel-tag"
                  style={
                    isDouyin
                      ? { background: "#0891b2", color: "#ffffff" }
                      : { background: "#e11d48", color: "#ffffff" }
                  }
                >
                  {getPlatformChipLabel(user.platform)}
                </span>
              )}
              {isOwner && (
                <span className="pastel-tag" style={{ background: "#ec4899", color: "#ffffff" }}>
                  主播
                </span>
              )}
              {isMod && (
                <span className="pastel-tag" style={{ background: "#0284c7", color: "#ffffff" }}>
                  房管
                </span>
              )}
              {privilege && (
                <span
                  className="pastel-tag"
                  style={{
                    background: isGovernor ? "#d97706" : isAdmiral ? "#db2777" : "#0284c7",
                    color: "#ffffff",
                  }}
                >
                  {privilege.icon} {privilege.label}
                </span>
              )}
              {showMedal && user.fanMedal && (
                <span className="pastel-medal" style={{ opacity: user.fanMedal.isLighted ? 1 : 0.65 }}>
                  <span style={{ padding: "0 6px" }}>{user.fanMedal.name}</span>
                  <span
                    style={{
                      padding: "0 6px",
                      background: "rgba(244, 114, 182, 0.28)",
                      fontFamily: "ui-monospace, monospace",
                    }}
                  >
                    {user.fanMedal.level}
                  </span>
                </span>
              )}
              {showDouyinHonor && (
                <span
                  className="pastel-tag"
                  style={{
                    background: "#fef3c7",
                    border: "1px solid #f59e0b",
                    color: "#92400e",
                    fontFamily: "ui-monospace, monospace",
                  }}
                >
                  荣誉 Lv.{user.wealthLevel}
                </span>
              )}
            </div>

            {event.replyTo && (
              <div
                style={{
                  fontSize: "0.8em",
                  fontWeight: 700,
                  color: "#0284c7",
                  marginBottom: "2px",
                }}
              >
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
              <div
                className="pastel-body-text"
                style={{
                  fontWeight: isGovernor ? 700 : settings.fontWeight,
                  letterSpacing: `${settings.letterSpacing}px`,
                  lineHeight: settings.lineHeight,
                  marginTop: event.sticker ? "4px" : undefined,
                }}
              >
                <RichText segments={event.segments} freezeDynamic={settings.freezeDynamicStickers} />
              </div>
            )}

            {settings.showTimestamp && <div className="pastel-time">{fmtTime(event.timestampMs)}</div>}
          </div>

          {isGovernor && (
            <AssetSlot
              src="./danmaku-assets/pastel/pastel-lace-scallop.svg"
              alt=""
              style={{
                position: "absolute",
                left: 0,
                right: 0,
                bottom: 0,
                width: "100%",
                height: "10px",
                objectFit: "cover",
                pointerEvents: "none",
              }}
            />
          )}
        </div>
      </div>
    </article>
  );
});
PastelCloudBubble.displayName = "PastelCloudBubble";

const PastelLaceInvitationSC: React.FC<{ event: SuperChatEvent; enterCls: string }> = React.memo(
  ({ event, enterCls }) => (
    <article
      className={`pastel-lace-sc ${enterCls}`}
      data-event-kind="super_chat"
      data-pastel-component="PastelLaceInvitationSC"
      data-price-level={event.money.priceLevel ?? 2}
      style={{ fontSize: `calc(1em * var(--canto-gift-scale, 1))` }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px", minWidth: 0 }}>
          <span style={{ color: "#ec4899", fontWeight: 900 }}>♡ 茶会请柬</span>
          <span style={{ fontWeight: 800, color: "#5b1f4c", overflowWrap: "anywhere" }}>
            {event.user.name}
          </span>
          <span
            style={{
              padding: "0 6px",
              borderRadius: "999px",
              background: "#e0f2fe",
              color: "#0369a1",
              fontSize: `max(11px, calc(0.75em * var(--canto-meta-scale, 1)))`,
              fontFamily: "ui-monospace, monospace",
              fontWeight: 700,
              flexShrink: 0,
            }}
          >
            {event.durationSecs}s
          </span>
        </div>
        <AmountLabel money={event.money} className="pastel-berry-amount" />
      </div>
      <div
        style={{
          marginTop: "6px",
          fontWeight: 700,
          lineHeight: 1.5,
          color: "#3b2434",
          overflowWrap: "anywhere",
        }}
      >
        {event.message}
      </div>
      <AssetSlot
        src="./danmaku-assets/pastel/pastel-lace-scallop.svg"
        alt=""
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 0,
          width: "100%",
          height: "11px",
          objectFit: "cover",
          pointerEvents: "none",
        }}
      />
    </article>
  ),
);
PastelLaceInvitationSC.displayName = "PastelLaceInvitationSC";

const PastelSugarBellMedallion: React.FC<{ event: GuardEvent; enterCls: string }> = React.memo(
  ({ event, enterCls }) => (
    <article
      className={`pastel-bell-guard ${enterCls}`}
      data-event-kind="guard"
      data-pastel-component="PastelSugarBellMedallion"
      data-guard-level={event.guardLevel}
      style={{ fontSize: `calc(1em * var(--canto-gift-scale, 1))` }}
    >
      <div className="pastel-bell-ring" aria-hidden="true">
        <AssetSlot
          src="./danmaku-assets/pastel/pastel-sugar-bell.png"
          alt=""
          width={164}
          height={320}
          className="canto-amb-is-sugar"
          style={{ width: "44px", height: "auto", objectFit: "contain" }}
        />
      </div>
      <div
        style={{
          fontSize: `max(11px, calc(0.78em * var(--canto-meta-scale, 1)))`,
          fontWeight: 800,
          letterSpacing: "0.14em",
          color: "#9d174d",
          padding: "2px 12px",
          borderRadius: "999px",
          background: "#fff0f7",
          border: "1.2px solid #f472b6",
        }}
      >
        ✿ 糖霜星铃大航海 · {event.guardName} ✿
      </div>
      <div className="pastel-guard-ribbon">
        <span>{event.user.name}</span>
        <span style={{ opacity: 0.85 }}>摇响星铃 {event.num}{event.unit}</span>
        <AmountLabel money={event.money} className="pastel-berry-amount" />
      </div>
    </article>
  ),
);
PastelSugarBellMedallion.displayName = "PastelSugarBellMedallion";

const PastelTeapotSurprise: React.FC<{ event: BlindBoxEvent; enterCls: string }> = React.memo(
  ({ event, enterCls }) => (
    <article
      className={`pastel-teapot-box ${enterCls}`}
      data-event-kind="blind_box"
      data-pastel-component="PastelTeapotSurprise"
      style={{ fontSize: `calc(1em * var(--canto-gift-scale, 1))` }}
    >
      <AssetSlot
        src="./danmaku-assets/pastel/pastel-teapot-seal.png"
        alt=""
        width={300}
        height={241}
        style={{
          position: "absolute",
          right: "6px",
          bottom: "4px",
          width: "54px",
          height: "auto",
          opacity: 0.92,
          pointerEvents: "none",
        }}
      />
      <div style={{ position: "relative", zIndex: 2, paddingRight: "52px" }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "8px",
            fontSize: `max(11px, calc(0.8em * var(--canto-meta-scale, 1)))`,
          }}
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: "5px", color: "#b45309", fontWeight: 800 }}>
            <Sparkles size={13} /> 茶壶惊喜盒 · {event.boxName}
          </span>
          <AmountLabel money={event.money} className="pastel-berry-amount" />
        </div>
        <div style={{ marginTop: "5px", color: "#3b2434", lineHeight: 1.44, fontWeight: 600 }}>
          {event.user.name} 揭盖获得{" "}
          <strong style={{ color: "#db2777" }}>
            {event.revealedGiftName} ×{event.revealedNum}
          </strong>
        </div>
        {event.sourceCapabilities.hasBlindLedger && event.ledger && (
          <div className="pastel-ledger-strip">
            {event.ledger.paidText && <span className="pastel-ledger-chip">{event.ledger.paidText}</span>}
            {event.ledger.unboxedValueText && (
              <span className="pastel-ledger-chip">{event.ledger.unboxedValueText}</span>
            )}
            {event.ledger.netProfitText && (
              <span
                className={`pastel-ledger-chip ${
                  event.ledger.isProfitPositive ? "pastel-ledger-profit" : "pastel-ledger-loss"
                }`}
              >
                {event.ledger.netProfitText}
              </span>
            )}
          </div>
        )}
      </div>
    </article>
  ),
);
PastelTeapotSurprise.displayName = "PastelTeapotSurprise";

const PastelSweetTreat: React.FC<{
  event: GiftItemEvent;
  enterCls: string;
  settings: ThemeRendererProps["settings"];
}> = React.memo(
  ({ event, enterCls, settings }) => {
    if (event.money.status === "free") {
      return (
        <div className={`pastel-free-whisper ${enterCls}`} data-event-kind="gift" data-pastel-component="PastelFreeWhisper">
          <Heart size={12} color="#ec4899" />
          <span>
            <strong style={{ color: "#3b2434" }}>{event.user.name}</strong> {event.action}{" "}
            <strong style={{ color: "#db2777" }}>{event.giftName} ×{event.num}</strong>
          </span>
          <AmountLabel
            money={event.money}
            style={{ fontSize: `max(11px, calc(0.78em * var(--canto-meta-scale, 1)))`, opacity: 0.8 }}
          />
        </div>
      );
    }

    return (
      <article
        className={`pastel-paid-tribute ${enterCls}`}
        data-event-kind="gift"
        data-pastel-component="PastelSweetTreat"
        style={{ fontSize: `calc(1em * var(--canto-gift-scale, 1))` }}
      >
        {event.giftWebpUrl || event.giftIconUrl ? (
          <img
            src={(!settings.freezeDynamicStickers && event.giftWebpUrl) || event.giftIconUrl || ""}
            alt=""
            style={{ width: "30px", height: "30px", objectFit: "contain", flexShrink: 0 }}
          />
        ) : (
          <Gift size={18} color="#ec4899" style={{ flexShrink: 0 }} />
        )}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: "0.84em", color: "#9d174d", fontWeight: 700 }}>✿ {event.user.name}</div>
          <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap", color: "#3b2434", fontWeight: 800 }}>
            <span>{event.action} {event.giftName}</span>
            <span
              key={event.comboPulseSeq}
              style={{
                padding: "0 8px",
                borderRadius: "999px",
                background: "linear-gradient(90deg, #f472b6, #38bdf8)",
                color: "#ffffff",
                fontWeight: 900,
                fontFamily: "ui-monospace, monospace",
                fontSize: "0.9em",
              }}
            >
              ×{event.num}
            </span>
          </div>
        </div>
        <AmountLabel money={event.money} showTrustSuffix className="pastel-berry-amount" />
      </article>
    );
  },
);
PastelSweetTreat.displayName = "PastelSweetTreat";

const PastelCandyPouch: React.FC<{ event: RedPocketEvent; enterCls: string }> = React.memo(
  ({ event, enterCls }) => (
    <article
      className={`pastel-candy-pocket ${enterCls}`}
      data-event-kind="red_pocket"
      data-pastel-component="PastelCandyPouch"
      style={{ fontSize: `calc(1em * var(--canto-gift-scale, 1))` }}
    >
      <AssetSlot
        src="./danmaku-assets/pastel/pastel-ribbon-bow.png"
        alt=""
        width={320}
        height={305}
        className="pastel-pocket-bow-img"
      />
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px" }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 800, color: "#831843", overflowWrap: "anywhere" }}>
            {event.user.name} · {event.pocketName}
          </div>
          <div style={{ marginTop: "2px", fontSize: `max(11px, calc(0.78em * var(--canto-meta-scale, 1)))`, color: "#9d174d" }}>
            云朵糖果福袋 · {event.count} 份 · {event.phase === "start" ? "开抢中" : "预告"}
          </div>
        </div>
        <AmountLabel money={event.money} showTrustSuffix className="pastel-berry-amount" />
      </div>
    </article>
  ),
);
PastelCandyPouch.displayName = "PastelCandyPouch";
