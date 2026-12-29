import React from "react";
import { Feather, Gift, Sparkles } from "lucide-react";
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
import "./playbill.css";

function fmtTime(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export const PlaybillRenderer: React.FC<ThemeRendererProps> = ({
  streamEvents,
  pinnedSuperChats,
  latestActivity,
  roomMeta,
  floodState,
  settings,
  auditionFlash,
  isEventFresh,
}) => {
  const variantId = settings.variantId || "grand_playbill";
  const isFrameless = variantId === "ivory_margin";
  const showFrame = !isFrameless && settings.showStageFrame && settings.frameOpacity > 0.01;
  const headerLabel = settings.stageTitle.trim() || "GRAND PLAYBILL";

  const onlineText = settings.showOnlineCount
    ? formatRoomOnlineLabel(roomMeta, (n) => `贵宾 ${n}`)
    : null;

  return (
    <div
      className="playbill-stage"
      data-playbill-root="true"
      data-playbill-variant={variantId}
      style={{
        ["--pb-surface-opacity" as string]: String(settings.surfaceOpacity),
      }}
    >
      {/* Layer 0: Warm Ivory Cotton Parchment Backdrop */}
      {!isFrameless && settings.surfaceOpacity > 0.01 && (
        <div className="playbill-backdrop" aria-hidden="true" data-playbill-layer="ivory-backdrop" />
      )}

      {/* Layer 1: Width-Independent Engraved Double-Rule Gilded Frame */}
      {showFrame && (
        <div
          aria-hidden="true"
          data-playbill-layer="gold-frame"
          style={{ position: "absolute", inset: 0, zIndex: 10, pointerEvents: "none", opacity: settings.frameOpacity }}
        >
          <div className="playbill-frame-rails canto-ornament-hue-target" />
        </div>
      )}

      {/* Layer 3: Break-out Quill Wax-Seal Crest, 4 Baroque Gold Corners & Crimson Bookmark Tassel */}
      {showFrame && (
        <div
          aria-hidden="true"
          data-playbill-layer="playbill-ornaments"
          style={{ position: "absolute", inset: 0, zIndex: 28, pointerEvents: "none", opacity: settings.frameOpacity }}
        >
          {settings.showOrnaments && (
            <>
              <AssetSlot
                src="./danmaku-assets/playbill/playbill-quill-crest.png"
                alt=""
                width={560}
                height={177}
                className="playbill-quill-crest canto-amb-is-crown"
              />
              <AssetSlot
                src="./danmaku-assets/playbill/playbill-gold-corner.png"
                alt=""
                width={280}
                height={279}
                className="playbill-corner-gold"
                style={{ top: "28px", left: "16px" }}
              />
              <AssetSlot
                src="./danmaku-assets/playbill/playbill-gold-corner.png"
                alt=""
                width={280}
                height={279}
                className="playbill-corner-gold"
                style={{ top: "28px", right: "16px", transform: "scaleX(-1)" }}
              />
              <AssetSlot
                src="./danmaku-assets/playbill/playbill-gold-corner.png"
                alt=""
                width={280}
                height={279}
                className="playbill-corner-gold"
                style={{ bottom: "22px", left: "16px", transform: "scaleY(-1)" }}
              />
              <AssetSlot
                src="./danmaku-assets/playbill/playbill-gold-corner.png"
                alt=""
                width={280}
                height={279}
                className="playbill-corner-gold"
                style={{ bottom: "22px", right: "16px", transform: "scale(-1, -1)" }}
              />
              <AssetSlot
                src="./danmaku-assets/playbill/playbill-tassel-bookmark.png"
                alt=""
                width={67}
                height={260}
                className="playbill-tassel-hang canto-amb-is-tassel"
              />
              <span className="canto-amb-glint canto-amb-glint-1" style={{ top: "38px", left: "24%" }} />
              <span className="canto-amb-glint canto-amb-glint-2" style={{ top: "42px", right: "24%" }} />
              <span className="canto-amb-glint canto-amb-glint-3" style={{ bottom: "38px", left: "32%" }} />
            </>
          )}

          {settings.showStageHeader && (
            <div className="playbill-top-plaque">
              <span style={{ color: "#8f1d32" }}>❖</span>
              <span>{headerLabel}</span>
              <span style={{ color: "#8f1d32" }}>❖</span>
            </div>
          )}
        </div>
      )}

      {/* Layer 2: Safe-Padded Stream Viewport */}
      <div
        className={`playbill-content ${!showFrame ? "playbill-content-frameless" : ""}`}
        data-playbill-layer="stream-viewport"
      >
        {pinnedSuperChats.length > 0 && (
          <div className="playbill-pinned-bar" data-playbill-pinned="true">
            {pinnedSuperChats.map((sc) => (
              <div key={sc.scId} className="playbill-pinned-pill">
                <span style={{ color: "#ebd08c" }}>❖</span>
                <AmountLabel money={sc.money} style={{ color: "#fef3c7", fontFamily: "ui-monospace, monospace" }} />
                <span style={{ overflowWrap: "anywhere" }}>{sc.user.name}</span>
                <span style={{ opacity: 0.85, fontFamily: "ui-monospace, monospace", flexShrink: 0 }}>{sc.remainingSecs}s</span>
                <span
                  style={{
                    position: "absolute",
                    left: 0,
                    bottom: 0,
                    height: "2px",
                    width: `${Math.round(sc.progressRatio * 100)}%`,
                    background: "linear-gradient(90deg, #ebd08c, #f43f5e)",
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
              top: "86px",
              zIndex: 45,
              pointerEvents: "none",
              display: "flex",
              justifyContent: "center",
            }}
          >
            <div
              style={{
                padding: "4px 14px",
                borderRadius: "4px",
                background: "#8f1d32",
                border: "1.2px solid #ebd08c",
                color: "#fef3c7",
                fontSize: "11px",
                fontWeight: 800,
              }}
            >
              {auditionFlash}
            </div>
          </div>
        )}

        <BottomPinnedScrollFeed
          className="playbill-stream"
          innerClassName="playbill-stream-inner"
          dataAttrs={{ "data-playbill-stream": "true" }}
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
              <PlaybillEventRouter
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
          <div className="playbill-status-footer" data-playbill-activity="true">
            {latestActivity && (
              <div className="playbill-welcome-pill" data-canto-welcome-pill="true">
                <span style={{ color: "#8f1d32", flexShrink: 0 }}>❖</span>
                <OverflowAutoScroller axis="x" className="min-w-0 flex-1">
                  <span>{latestActivity.text}</span>
                </OverflowAutoScroller>
              </div>
            )}
            {onlineText && (
              <span className="playbill-online-pill" data-canto-online-pill="true">
                <span style={{ color: "#ebd08c", flexShrink: 0 }}>♪</span>
                <span>{onlineText}</span>
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

interface PlaybillEventRouterProps {
  event: DanmakuEvent;
  isLatest: boolean;
  shouldAnimate: boolean;
  settings: ThemeRendererProps["settings"];
}

const PlaybillEventRouter: React.FC<PlaybillEventRouterProps> = React.memo(
  ({ event, isLatest, shouldAnimate, settings }) => {
    const enterCls = shouldAnimate ? "playbill-enter" : "";

    switch (event.kind) {
      case "chat":
        return (
          <PlaybillProgramSlip
            event={event}
            isLatest={isLatest}
            enterCls={enterCls}
            settings={settings}
          />
        );
      case "super_chat":
        return <PlaybillTicketStubSC event={event} enterCls={enterCls} />;
      case "guard":
        return <PlaybillLaurelMedallion event={event} enterCls={enterCls} />;
      case "blind_box":
        return <PlaybillCurtainReveal event={event} enterCls={enterCls} />;
      case "gift":
        return <PlaybillEncoreTribute event={event} enterCls={enterCls} settings={settings} />;
      case "red_pocket":
        return <PlaybillTasselVoucher event={event} enterCls={enterCls} />;
      case "entry_effect":
        return (
          <div className={`playbill-entry-banner ${enterCls}`} data-event-kind="entry_effect">
            ❖ {event.copyWriting.replace(/<%|%>/g, "")}
          </div>
        );
      case "enter":
      case "follow":
      case "share":
      case "like": {
        const msg =
          event.kind === "enter"
            ? `${event.user.name} 步入剧场大厅`
            : event.kind === "follow"
              ? `${event.user.name} ${event.followKind === "special" ? "特别关注了主播" : "关注了主播"}`
              : event.kind === "share"
                ? `${event.user.name} 分享了本场节目单`
                : `${event.user.name} ${event.likeText}`;
        return (
          <div className={`playbill-free-whisper ${enterCls}`} data-event-kind={event.kind}>
            <Feather size={12} color="#8f1d32" />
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
              color: "#6b1128",
              padding: "3px 10px",
              borderRadius: "4px",
              background: "rgba(255, 251, 242, 0.95)",
              border: "1px solid #b58334",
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
PlaybillEventRouter.displayName = "PlaybillEventRouter";

const PlaybillProgramSlip: React.FC<{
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

  const slipAccent = isGovernor
    ? "#d4a052"
    : isAdmiral
      ? "#8f1d32"
      : isCaptain
        ? "#1d4ed8"
        : showMedal
          ? "#b58334"
          : "#a6855b";

  const seatChar = isGovernor
    ? "♛"
    : privilege?.kind === "douyin_vip"
      ? "V"
      : isAdmiral
        ? "Ⅰ"
        : isCaptain
          ? "Ⅱ"
          : isOwner
            ? "主"
            : isMod
              ? "管"
              : showMedal
                ? "席"
                : "客";

  const authorType = isOwner ? "owner" : isMod ? "moderator" : privilege ? "member" : "normal";
  const isCardTransparent = settings.cardBgOpacity <= 0.35;
  const govDarkVelvet = isGovernor && !isCardTransparent;
  const isLightSurface = !govDarkVelvet;
  const defaultNameColor = govDarkVelvet ? "#fef3c7" : "#6b1128";
  const userNameColor =
    settings.respectUserNameColor && user.nameColor
      ? ensureReadableForeground(user.nameColor, isLightSurface, defaultNameColor)
      : defaultNameColor;

  return (
    <article
      className={`playbill-slip-row ${enterCls}`}
      data-event-kind="chat"
      data-playbill-component="PlaybillProgramSlip"
      data-author-type={authorType}
      data-guard-level={user.guardLevel}
      data-medal-level={user.fanMedal?.level ?? 0}
    >
      <div className="playbill-slip-wrap">
        <div
          className={`playbill-slip-card ${isGovernor ? "playbill-slip-governor" : isLatest ? "playbill-slip-latest" : ""}`}
          style={{ ["--pb-slip-accent" as string]: slipAccent }}
        >
          {settings.avatarMode === "always" ||
          (settings.avatarMode === "theme" && settings.showAvatar && Boolean(user.avatarUrl)) ? (
            <Avatar
              avatarUrl={user.avatarUrl}
              name={user.name}
              sizePx={settings.avatarSizePx}
              ringColor={isGovernor ? "#ebd08c" : "#b58334"}
            />
          ) : settings.avatarMode !== "hidden" ? (
            <span
              className="playbill-seat-badge"
              aria-hidden="true"
              style={{
                background: isGovernor
                  ? "#8f1d32"
                  : isAdmiral
                    ? "#7f1d1d"
                    : isCaptain
                      ? "#1e3a8a"
                      : "#f6ead2",
                color: isGovernor || isAdmiral || isCaptain ? "#fef3c7" : "#6b2a14",
              }}
            >
              {seatChar}
            </span>
          ) : null}

          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="playbill-slip-head">
              <span
                className="playbill-name"
                style={{ color: userNameColor }}
              >
                {user.name}
              </span>

              {settings.showPlatformBadge && (
                <span
                  className="playbill-tag"
                  style={
                    isDouyin
                      ? { background: "#0e7490", color: "#ecfeff" }
                      : { background: "#be123c", color: "#fff1f2" }
                  }
                >
                  {getPlatformChipLabel(user.platform)}
                </span>
              )}
              {isOwner && (
                <span className="playbill-tag" style={{ background: "#8f1d32", color: "#fef3c7" }}>
                  主播
                </span>
              )}
              {isMod && (
                <span className="playbill-tag" style={{ background: "#1e3a8a", color: "#eff6ff" }}>
                  房管
                </span>
              )}
              {privilege && (
                <span
                  className="playbill-tag"
                  style={{
                    background: isGovernor ? "#d4a052" : isAdmiral ? "#8f1d32" : "#1d4ed8",
                    color: isGovernor ? "#2b1208" : "#ffffff",
                  }}
                >
                  {privilege.icon} {privilege.label}
                </span>
              )}
              {showDouyinHonor && (
                <span
                  className="playbill-tag"
                  style={{
                    background: "#fef3c7",
                    border: "1px solid #d4a052",
                    color: "#78350f",
                    fontFamily: "ui-monospace, monospace",
                  }}
                >
                  荣誉 Lv.{user.wealthLevel}
                </span>
              )}
              {showMedal && user.fanMedal && (
                <span
                  className="playbill-medal"
                  style={{
                    opacity: user.fanMedal.isLighted ? 1 : 0.65,
                    background: isGovernor ? "rgba(42, 8, 16, 0.72)" : undefined,
                    color: isGovernor ? "#fef3c7" : undefined,
                  }}
                >
                  <span style={{ padding: "0 5px" }}>{user.fanMedal.name}</span>
                  <span
                    style={{
                      padding: "0 5px",
                      background: isGovernor ? "rgba(212, 160, 82, 0.35)" : "rgba(181, 131, 52, 0.25)",
                      fontFamily: "ui-monospace, monospace",
                    }}
                  >
                    {user.fanMedal.level}
                  </span>
                </span>
              )}
            </div>

            {event.replyTo && (
              <div
                style={{
                  fontSize: "0.8em",
                  fontWeight: 700,
                  color: govDarkVelvet ? "#fde68a" : "#8f1d32",
                  marginBottom: "2px",
                }}
              >
                ↳ 敬复 @{event.replyTo.userName}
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
                className={`playbill-body-text ${govDarkVelvet ? "playbill-body-governor" : ""}`}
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

            {settings.showTimestamp && (
              <div
                className="playbill-time"
                style={{ color: govDarkVelvet ? "rgba(254, 243, 199, 0.78)" : undefined }}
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
PlaybillProgramSlip.displayName = "PlaybillProgramSlip";

const PlaybillTicketStubSC: React.FC<{ event: SuperChatEvent; enterCls: string }> = React.memo(
  ({ event, enterCls }) => (
    <article
      className={`playbill-ticket-sc ${enterCls}`}
      data-event-kind="super_chat"
      data-playbill-component="PlaybillTicketStubSC"
      data-price-level={event.money.priceLevel ?? 2}
      style={{ fontSize: `calc(1em * var(--canto-gift-scale, 1))` }}
    >
      <div className="playbill-ticket-header">
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px", minWidth: 0 }}>
          <span style={{ color: "#8f1d32", fontWeight: 900, fontFamily: "Georgia, serif" }}>NO. SC</span>
          <span style={{ fontWeight: 800, color: "#4a2315", overflowWrap: "anywhere" }}>
            {event.user.name}
          </span>
          <span
            style={{
              fontSize: `max(11px, calc(0.76em * var(--canto-meta-scale, 1)))`,
              color: "#7c5234",
              fontFamily: "ui-monospace, monospace",
              flexShrink: 0,
            }}
          >
            {event.durationSecs}s
          </span>
        </div>
        <AmountLabel money={event.money} className="playbill-wax-amount" />
      </div>
      <div
        style={{
          marginTop: "6px",
          fontFamily: "Georgia, Songti SC, serif",
          fontWeight: 700,
          lineHeight: 1.5,
          color: "#2b1e16",
          overflowWrap: "anywhere",
        }}
      >
        {event.message}
      </div>
    </article>
  ),
);
PlaybillTicketStubSC.displayName = "PlaybillTicketStubSC";

const PlaybillLaurelMedallion: React.FC<{ event: GuardEvent; enterCls: string }> = React.memo(
  ({ event, enterCls }) => (
    <article
      className={`playbill-laurel-guard ${enterCls}`}
      data-event-kind="guard"
      data-playbill-component="PlaybillLaurelMedallion"
      data-guard-level={event.guardLevel}
      style={{ fontSize: `calc(1em * var(--canto-gift-scale, 1))` }}
    >
      <div className="playbill-laurel-stage" aria-hidden="true">
        <AssetSlot
          src="./danmaku-assets/playbill/playbill-laurel-ring.svg"
          alt=""
          className="playbill-laurel-ring"
        />
        <AssetSlot
          src="./danmaku-assets/playbill/playbill-quill-crest.png"
          alt=""
          width={560}
          height={177}
          className="playbill-guard-crest"
        />
      </div>
      <div
        style={{
          fontSize: `max(11px, calc(0.78em * var(--canto-meta-scale, 1)))`,
          fontFamily: "Georgia, Songti SC, serif",
          fontWeight: 800,
          letterSpacing: "0.2em",
          color: "#6b1128",
          padding: "2px 12px",
          borderRadius: "3px",
          background: "rgba(255, 251, 242, 0.96)",
          border: "1px solid #b58334",
        }}
      >
        ❖ 皇家包厢贵宾 · {event.guardName} ❖
      </div>
      <div className="playbill-guard-banner">
        <span>{event.user.name}</span>
        <span style={{ opacity: 0.9 }}>荣登席位 {event.num}{event.unit}</span>
        <AmountLabel
          money={event.money}
          style={{
            padding: "1px 8px",
            borderRadius: "3px",
            background: "#ebd08c",
            color: "#3d1216",
            fontWeight: 900,
            fontSize: "0.86em",
            fontFamily: "ui-monospace, monospace",
          }}
        />
      </div>
    </article>
  ),
);
PlaybillLaurelMedallion.displayName = "PlaybillLaurelMedallion";

const PlaybillCurtainReveal: React.FC<{ event: BlindBoxEvent; enterCls: string }> = React.memo(
  ({ event, enterCls }) => (
    <article
      className={`playbill-blind-box ${enterCls}`}
      data-event-kind="blind_box"
      data-playbill-component="PlaybillCurtainReveal"
      style={{ fontSize: `calc(1em * var(--canto-gift-scale, 1))` }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "8px",
          fontSize: `max(11px, calc(0.8em * var(--canto-meta-scale, 1)))`,
        }}
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: "5px", color: "#8f1d32", fontWeight: 800 }}>
          <Sparkles size={13} /> 剧场彩蛋盲盒 · {event.boxName}
        </span>
        <AmountLabel money={event.money} className="playbill-wax-amount" />
      </div>
      <div style={{ marginTop: "5px", color: "#2b1e16", lineHeight: 1.44, fontWeight: 600 }}>
        {event.user.name} 揭幕开出{" "}
        <strong style={{ color: "#8f1d32" }}>
          {event.revealedGiftName} ×{event.revealedNum}
        </strong>
      </div>
      {event.sourceCapabilities.hasBlindLedger && event.ledger && (
        <div className="playbill-ledger-strip">
          {event.ledger.paidText && <span className="playbill-ledger-chip">{event.ledger.paidText}</span>}
          {event.ledger.unboxedValueText && (
            <span className="playbill-ledger-chip">{event.ledger.unboxedValueText}</span>
          )}
          {event.ledger.netProfitText && (
            <span
              className={`playbill-ledger-chip ${
                event.ledger.isProfitPositive ? "playbill-ledger-profit" : "playbill-ledger-loss"
              }`}
            >
              {event.ledger.netProfitText}
            </span>
          )}
        </div>
      )}
    </article>
  ),
);
PlaybillCurtainReveal.displayName = "PlaybillCurtainReveal";

const PlaybillEncoreTribute: React.FC<{
  event: GiftItemEvent;
  enterCls: string;
  settings: ThemeRendererProps["settings"];
}> = React.memo(
  ({ event, enterCls, settings }) => {
    if (event.money.status === "free") {
      return (
        <div className={`playbill-free-whisper ${enterCls}`} data-event-kind="gift" data-playbill-component="PlaybillFreeWhisper">
          <Feather size={12} color="#b58334" />
          <span>
            <strong style={{ color: "#2b1e16" }}>{event.user.name}</strong> {event.action}{" "}
            <strong style={{ color: "#8f1d32" }}>{event.giftName} ×{event.num}</strong>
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
        className={`playbill-paid-tribute ${enterCls}`}
        data-event-kind="gift"
        data-playbill-component="PlaybillEncoreTribute"
        style={{ fontSize: `calc(1em * var(--canto-gift-scale, 1))` }}
      >
        {event.giftWebpUrl || event.giftIconUrl ? (
          <img
            src={(!settings.freezeDynamicStickers && event.giftWebpUrl) || event.giftIconUrl || ""}
            alt=""
            style={{ width: "30px", height: "30px", objectFit: "contain", flexShrink: 0 }}
          />
        ) : (
          <Gift size={18} color="#8f1d32" style={{ flexShrink: 0 }} />
        )}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: "0.84em", color: "#7c5234", fontWeight: 700 }}>❖ {event.user.name}</div>
          <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap", color: "#2b1e16", fontWeight: 800 }}>
            <span>{event.action} {event.giftName}</span>
            <span
              key={event.comboPulseSeq}
              style={{
                padding: "0 7px",
                borderRadius: "3px",
                background: "linear-gradient(90deg, #b58334, #d4a052)",
                color: "#2b1208",
                fontWeight: 900,
                fontFamily: "ui-monospace, monospace",
                fontSize: "0.9em",
              }}
            >
              ×{event.num}
            </span>
          </div>
        </div>
        <AmountLabel money={event.money} showTrustSuffix className="playbill-wax-amount" />
      </article>
    );
  },
);
PlaybillEncoreTribute.displayName = "PlaybillEncoreTribute";

const PlaybillTasselVoucher: React.FC<{ event: RedPocketEvent; enterCls: string }> = React.memo(
  ({ event, enterCls }) => (
    <article
      className={`playbill-tassel-pocket ${enterCls}`}
      data-event-kind="red_pocket"
      data-playbill-component="PlaybillTasselVoucher"
      style={{ fontSize: `calc(1em * var(--canto-gift-scale, 1))` }}
    >
      <AssetSlot
        src="./danmaku-assets/playbill/playbill-tassel-bookmark.png"
        alt=""
        width={67}
        height={260}
        className="playbill-pocket-tassel-img canto-amb-is-tassel"
      />
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px" }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 800, color: "#fef3c7", overflowWrap: "anywhere" }}>
            {event.user.name} · {event.pocketName}
          </div>
          <div style={{ marginTop: "2px", fontSize: `max(11px, calc(0.78em * var(--canto-meta-scale, 1)))`, color: "#fde68a" }}>
            剧场金券红包 · {event.count} 份 · {event.phase === "start" ? "开抢中" : "预告"}
          </div>
        </div>
        <AmountLabel
          money={event.money}
          showTrustSuffix
          style={{
            padding: "2px 9px",
            borderRadius: "4px",
            background: "#ebd08c",
            border: "1px solid #fffbeb",
            color: "#3d1216",
            fontWeight: 900,
            fontSize: "0.84em",
            fontFamily: "ui-monospace, monospace",
            flexShrink: 0,
          }}
        />
      </div>
    </article>
  ),
);
PlaybillTasselVoucher.displayName = "PlaybillTasselVoucher";
