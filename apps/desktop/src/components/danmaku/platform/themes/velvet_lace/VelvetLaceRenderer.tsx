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
import "./velvetLace.css";

function fmtTime(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export const VelvetLaceRenderer: React.FC<ThemeRendererProps> = ({
  streamEvents,
  pinnedSuperChats,
  latestActivity,
  roomMeta,
  floodState,
  settings,
  auditionFlash,
  isEventFresh,
}) => {
  const variantId = settings.variantId || "lace_atelier";
  const isFrameless = variantId === "ribbon_whisper";
  const showFrame = !isFrameless && settings.showStageFrame && settings.frameOpacity > 0.01;
  const headerLabel = settings.stageTitle.trim() || "VELVET LACE";

  const onlineText = settings.showOnlineCount
    ? formatRoomOnlineLabel(roomMeta)
    : null;

  return (
    <div
      className="velvet-stage"
      data-velvet-root="true"
      data-velvet-variant={variantId}
      style={{
        ["--vl-surface-opacity" as string]: String(settings.surfaceOpacity),
      }}
    >
      {/* Layer 0: Burgundy Velvet Interior Backdrop (0% = Pure Transparent Interior) */}
      {!isFrameless && settings.surfaceOpacity > 0.01 && (
        <div className="velvet-backdrop" aria-hidden="true" data-velvet-layer="velvet-backdrop" />
      )}

      {/* Layer 1: Independent Stitched Cream-Ribbon Outer Frame (Width-independent CSS rails + scallop hem!) */}
      {showFrame && (
        <div
          aria-hidden="true"
          data-velvet-layer="atelier-frame"
          style={{ position: "absolute", inset: 0, zIndex: 10, pointerEvents: "none", opacity: settings.frameOpacity }}
        >
          <div className="velvet-frame-rails canto-amb-is-lace canto-ornament-hue-target" />
          {settings.showOrnaments && (
            <AssetSlot
              src="./danmaku-assets/velvet_lace/lace-scallop-trim.svg"
              alt=""
              className="velvet-frame-scallop canto-amb-is-lace canto-ornament-hue-target"
            />
          )}
        </div>
      )}

      {/* Layer 3: Header Crest & Satin Pearl Bows (explicit zIndex: 28!) */}
      {showFrame && (
        <div
          aria-hidden="true"
          data-velvet-layer="atelier-ornaments"
          style={{ position: "absolute", inset: 0, zIndex: 28, pointerEvents: "none", opacity: settings.frameOpacity }}
        >
          {settings.showStageHeader && (
            <div className="velvet-top-header">
              <span className="velvet-header-dots">···</span>
              <span style={{ color: "var(--couture-accent, #fda4af)" }}>♡</span>
              <span>{headerLabel}</span>
              <span style={{ color: "var(--couture-accent, #fda4af)" }}>♡</span>
              <span className="velvet-header-dots">···</span>
            </div>
          )}

          {settings.showOrnaments && (
            <>
              <AssetSlot
                src="./danmaku-assets/velvet_lace/velvet-bow-hero.png"
                alt=""
                width={322}
                height={340}
                className="velvet-top-bow canto-amb-is-bow-tr canto-ornament-hue-target"
              />

              <AssetSlot
                src="./danmaku-assets/velvet_lace/velvet-bow-hero.png"
                alt=""
                width={322}
                height={340}
                className="velvet-bottom-bow canto-amb-is-bow-bl canto-ornament-hue-target"
              />
            </>
          )}
        </div>
      )}

      {/* Layer 2: Safe-Padded Couture Stream Viewport */}
      <div
        className={`velvet-content ${!showFrame ? "velvet-content-frameless" : ""}`}
        data-velvet-layer="stream-viewport"
      >
        {pinnedSuperChats.length > 0 && (
          <div className="velvet-pinned-bar" data-velvet-pinned="true">
            {pinnedSuperChats.map((sc) => (
              <div key={sc.scId} className="velvet-pinned-pill">
                <span style={{ color: "#fde68a" }}>♡</span>
                <AmountLabel money={sc.money} style={{ color: "#fde68a", fontFamily: "ui-monospace, monospace" }} />
                <span style={{ overflowWrap: "anywhere" }}>
                  {sc.user.name}
                </span>
                <span style={{ opacity: 0.84, fontFamily: "ui-monospace, monospace", flexShrink: 0 }}>{sc.remainingSecs}s</span>
                <span
                  style={{
                    position: "absolute",
                    left: 0,
                    bottom: 0,
                    height: "2px",
                    width: `${Math.round(sc.progressRatio * 100)}%`,
                    background: "linear-gradient(90deg, #fda4af, #fde68a)",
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
                background: "rgba(131, 24, 67, 0.94)",
                border: "1px solid rgba(253, 230, 138, 0.8)",
                color: "#fff5f7",
                fontSize: "11px",
                fontWeight: 800,
              }}
            >
              {auditionFlash}
            </div>
          </div>
        )}

        <BottomPinnedScrollFeed
          className="velvet-stream"
          innerClassName="velvet-stream-inner"
          dataAttrs={{ "data-velvet-stream": "true" }}
          gap="var(--canto-message-gap, 11px)"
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
              <VelvetEventRouter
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
          <div className="velvet-status-footer" data-velvet-activity="true">
            {latestActivity && (
              <div className="velvet-welcome-pill" data-canto-welcome-pill="true">
                <span style={{ color: "#e11d48", flexShrink: 0 }}>♥</span>
                <OverflowAutoScroller axis="x" className="min-w-0 flex-1">
                  <span>{latestActivity.text}</span>
                </OverflowAutoScroller>
              </div>
            )}
            {onlineText && (
              <span className="velvet-online-pill" data-canto-online-pill="true">
                <span style={{ color: "#fda4af", flexShrink: 0 }}>♡</span>
                <span>{onlineText}</span>
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

interface VelvetEventRouterProps {
  event: DanmakuEvent;
  isLatest: boolean;
  shouldAnimate: boolean;
  settings: ThemeRendererProps["settings"];
}

const VelvetEventRouter: React.FC<VelvetEventRouterProps> = React.memo(
  ({ event, isLatest, shouldAnimate, settings }) => {
    const enterCls = shouldAnimate ? "velvet-enter" : "";

    switch (event.kind) {
      case "chat":
        return (
          <VelvetStitchedNote
            event={event}
            isLatest={isLatest}
            enterCls={enterCls}
            settings={settings}
          />
        );
      case "super_chat":
        return <VelvetScallopBanner event={event} enterCls={enterCls} />;
      case "guard":
        return <VelvetRoseMedallion event={event} enterCls={enterCls} />;
      case "blind_box":
        return <VelvetKeepsakeReveal event={event} enterCls={enterCls} />;
      case "gift":
        return <VelvetSatinFavor event={event} enterCls={enterCls} settings={settings} />;
      case "red_pocket":
        return <VelvetSilkSachetCard event={event} enterCls={enterCls} />;
      case "entry_effect":
        return (
          <div className={`velvet-entry-ribbon ${enterCls}`} data-event-kind="entry_effect">
            ♡ {event.copyWriting.replace(/<%|%>/g, "")}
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
          <div className={`velvet-free-whisper ${enterCls}`} data-event-kind={event.kind}>
            <Heart size={12} color="#fda4af" />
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
              color: "#fecdd3",
              padding: "3px 10px",
              borderRadius: "6px",
              background: "rgba(56, 12, 34, 0.86)",
              border: "1px dashed rgba(249, 168, 212, 0.45)",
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
VelvetEventRouter.displayName = "VelvetEventRouter";

const VelvetStitchedNote: React.FC<{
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

  const pillCls = isGovernor
    ? "velvet-pill-governor"
    : isAdmiral
      ? "velvet-pill-admiral"
      : isCaptain
        ? "velvet-pill-captain"
        : showMedal
          ? "velvet-pill-fan"
          : "velvet-pill-normal";

  const authorType = isOwner ? "owner" : isMod ? "moderator" : privilege ? "member" : "normal";
  const renderAvatar = settings.avatarMode === "always" || (settings.avatarMode === "theme" && settings.showAvatar);
  const customNameColor =
    settings.respectUserNameColor && user.nameColor
      ? ensureReadableForeground(user.nameColor, false, "#fff5f7")
      : undefined;
  const governorTransparent = isGovernor && settings.cardBgOpacity <= 0.35;

  return (
    <article
      className={`velvet-note-row ${enterCls}`}
      data-event-kind="chat"
      data-velvet-component="VelvetStitchedNote"
      data-author-type={authorType}
      data-guard-level={user.guardLevel}
      data-medal-level={user.fanMedal?.level ?? 0}
    >
      <div className="velvet-note-wrap">
        <div className="velvet-pill-header">
          <span className={`velvet-stitched-pill ${pillCls}`}>
            {renderAvatar && (
              <Avatar
                avatarUrl={user.avatarUrl}
                name={user.name}
                sizePx={settings.avatarSizePx}
                ringColor={isGovernor ? "#fde68a" : "rgba(255, 241, 245, 0.72)"}
              />
            )}
            <span style={{ color: isGovernor ? "#fde68a" : "#fda4af", fontSize: "0.9em" }}>
              {isGovernor ? "♛" : "♡"}
            </span>
            <span
              className="velvet-pill-name"
              style={customNameColor ? { color: customNameColor } : undefined}
            >
              {user.name}
            </span>
          </span>

          {settings.showPlatformBadge && (
            <span
              className="velvet-tag"
              style={
                isDouyin
                  ? { background: "rgba(8, 47, 73, 0.92)", border: "1px solid #22d3ee", color: "#a5f3fc" }
                  : { background: "rgba(136, 19, 55, 0.9)", border: "1px solid #fda4af", color: "#ffe4e6" }
              }
            >
              {getPlatformChipLabel(user.platform)}
            </span>
          )}
          {isOwner && (
            <span className="velvet-tag" style={{ background: "#fde68a", color: "#4c0519" }}>
              主播
            </span>
          )}
          {isMod && (
            <span
              className="velvet-tag"
              style={{ background: "rgba(12, 42, 68, 0.92)", border: "1px solid #7dd3fc", color: "#e0f2fe" }}
            >
              房管
            </span>
          )}
          {privilege && (
            <span
              className="velvet-tag"
              style={{
                background: isGovernor
                  ? "#fde68a"
                  : isAdmiral
                    ? "rgba(162, 28, 175, 0.92)"
                    : "rgba(2, 132, 199, 0.92)",
                color: isGovernor ? "#4c0519" : "#ffffff",
              }}
            >
              {privilege.icon} {privilege.label}
            </span>
          )}
          {showMedal && user.fanMedal && (
            <span className="velvet-medal" style={{ opacity: user.fanMedal.isLighted ? 1 : 0.65 }}>
              <span style={{ padding: "0 6px" }}>{user.fanMedal.name}</span>
              <span
                style={{
                  padding: "0 5px",
                  background: "rgba(244, 114, 182, 0.34)",
                  fontFamily: "ui-monospace, monospace",
                }}
              >
                {user.fanMedal.level}
              </span>
            </span>
          )}
          {showDouyinHonor && (
            <span
              className="velvet-tag"
              style={{
                background: "rgba(120, 53, 15, 0.72)",
                border: "1px solid rgba(251, 191, 36, 0.55)",
                color: "#fde68a",
                fontFamily: "ui-monospace, monospace",
              }}
            >
              荣誉 Lv.{user.wealthLevel}
            </span>
          )}
        </div>

        <div
          className={
            isGovernor
              ? "velvet-governor-silk"
              : `velvet-copy-cushion ${isLatest ? "velvet-copy-cushion-latest" : ""}`
          }
        >
          {event.replyTo && (
            <div
              style={{
                fontSize: "0.8em",
                fontWeight: 700,
                color: isGovernor ? "#9d174d" : "#fda4af",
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
              className={`velvet-body-text ${isGovernor && !governorTransparent ? "velvet-body-text-governor" : "canto-cjk-outline"}`}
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
              className="velvet-time"
              style={{ color: isGovernor ? "rgba(76, 5, 25, 0.65)" : undefined }}
            >
              {fmtTime(event.timestampMs)}
            </div>
          )}

          {isGovernor && (
            <AssetSlot
              src="./danmaku-assets/velvet_lace/lace-scallop-trim.svg"
              alt=""
              className="velvet-scallop-hem"
            />
          )}
        </div>
      </div>
    </article>
  );
});
VelvetStitchedNote.displayName = "VelvetStitchedNote";

const VelvetScallopBanner: React.FC<{ event: SuperChatEvent; enterCls: string }> = React.memo(({ event, enterCls }) => (
  <article
    className={`velvet-scallop-sc ${enterCls}`}
    data-event-kind="super_chat"
    data-velvet-component="VelvetScallopBanner"
    data-price-level={event.money.priceLevel ?? 2}
    style={{ fontSize: `calc(1em * var(--canto-gift-scale, 1))` }}
  >
    <AssetSlot
      src="./danmaku-assets/velvet_lace/velvet-bow-hero.png"
      alt=""
      width={322}
      height={340}
      className="velvet-sc-bow"
    />
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", paddingRight: "28px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "6px", minWidth: 0 }}>
        <Heart size={13} color="#fda4af" fill="#fda4af" style={{ flexShrink: 0 }} />
        <span style={{ fontWeight: 800, color: "#fff5f7", overflowWrap: "anywhere" }}>
          {event.user.name}
        </span>
      </div>
      <AmountLabel money={event.money} prefix="♡ SC " className="velvet-couture-amount velvet-amount-gold" />
    </div>
    <div
      className="canto-cjk-outline"
      style={{ marginTop: "6px", fontFamily: "Georgia, Songti SC, serif", lineHeight: 1.48, color: "#fff5f7", overflowWrap: "anywhere" }}
    >
      {event.message}
    </div>
    <AssetSlot
      src="./danmaku-assets/velvet_lace/lace-scallop-trim.svg"
      alt=""
      className="velvet-scallop-hem"
    />
  </article>
));
VelvetScallopBanner.displayName = "VelvetScallopBanner";

const VelvetRoseMedallion: React.FC<{ event: GuardEvent; enterCls: string }> = React.memo(({ event, enterCls }) => {
  const accent =
    event.guardLevel === 1 ? "#fde68a" : event.guardLevel === 2 ? "#f9a8d4" : "#bae6fd";

  return (
    <article
      className={`velvet-rose-guard ${enterCls}`}
      data-event-kind="guard"
      data-velvet-component="VelvetRoseMedallion"
      data-guard-level={event.guardLevel}
      style={{
        ["--vl-guard-accent" as string]: accent,
        fontSize: `calc(1em * var(--canto-gift-scale, 1))`,
      }}
    >
      <div className="velvet-doily-stage" aria-hidden="true">
        <AssetSlot
          src="./danmaku-assets/velvet_lace/lace-doily-crest.svg"
          alt=""
          className="velvet-doily-bg"
        />
        <AssetSlot
          src="./danmaku-assets/velvet_lace/velvet-rose-brooch.png"
          alt=""
          width={203}
          height={300}
          className="velvet-brooch-img"
        />
      </div>
      <div
        className="canto-cjk-outline"
        style={{
          fontSize: `max(11px, calc(0.78em * var(--canto-meta-scale, 1)))`,
          fontWeight: 800,
          letterSpacing: "0.22em",
          color: accent,
          padding: "2px 11px",
          borderRadius: "999px",
          background: "rgba(54, 12, 34, 0.9)",
          border: `1px solid ${accent}66`,
        }}
      >
        ♡ COUTURE ROSE · {event.guardName} ♡
      </div>
      <div className="velvet-guard-ribbon">
        <span>{event.user.name}</span>
        <span style={{ opacity: 0.86 }}>开通 {event.num}{event.unit}</span>
        <AmountLabel
          money={event.money}
          style={{
            padding: "1px 8px",
            borderRadius: "999px",
            background: accent,
            color: "#3f0c24",
            fontWeight: 900,
            fontSize: "0.86em",
            fontFamily: "ui-monospace, monospace",
          }}
        />
      </div>
    </article>
  );
});
VelvetRoseMedallion.displayName = "VelvetRoseMedallion";

const VelvetKeepsakeReveal: React.FC<{ event: BlindBoxEvent; enterCls: string }> = React.memo(({ event, enterCls }) => (
  <article
    className={`velvet-keepsake-box ${enterCls}`}
    data-event-kind="blind_box"
    data-velvet-component="VelvetKeepsakeReveal"
    style={{ fontSize: `calc(1em * var(--canto-gift-scale, 1))` }}
  >
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", fontSize: `max(11px, calc(0.8em * var(--canto-meta-scale, 1)))` }}>
      <span style={{ display: "inline-flex", alignItems: "center", gap: "5px", color: "#fbcfe8", fontWeight: 800 }}>
        <Sparkles size={13} /> 缎带礼盒 · {event.boxName}
      </span>
      <AmountLabel money={event.money} className="velvet-couture-amount velvet-amount-rose" />
    </div>
    <div className="canto-cjk-outline" style={{ marginTop: "5px", color: "#fff5f7", lineHeight: 1.4 }}>
      {event.user.name} 拆开礼盒 <strong style={{ color: "#fde68a" }}>{event.revealedGiftName} ×{event.revealedNum}</strong>
    </div>
    {event.sourceCapabilities.hasBlindLedger && event.ledger && (
      <div className="velvet-ledger-strip">
        {event.ledger.paidText && <span className="velvet-ledger-chip">{event.ledger.paidText}</span>}
        {event.ledger.unboxedValueText && <span className="velvet-ledger-chip">{event.ledger.unboxedValueText}</span>}
        {event.ledger.netProfitText && (
          <span
            className={`velvet-ledger-chip ${event.ledger.isProfitPositive ? "velvet-ledger-profit" : "velvet-ledger-loss"}`}
          >
            {event.ledger.netProfitText}
          </span>
        )}
      </div>
    )}
  </article>
));
VelvetKeepsakeReveal.displayName = "VelvetKeepsakeReveal";

const VelvetSatinFavor: React.FC<{
  event: GiftItemEvent;
  enterCls: string;
  settings: ThemeRendererProps["settings"];
}> = React.memo(({ event, enterCls, settings }) => {
  if (event.money.status === "free") {
    return (
      <div className={`velvet-free-whisper ${enterCls}`} data-event-kind="gift" data-velvet-component="VelvetFreeWhisper">
        <Heart size={12} color="#f9a8d4" />
        <span>
          <strong style={{ color: "#ffffff" }}>{event.user.name}</strong> {event.action}{" "}
          <strong style={{ color: "#fbcfe8" }}>{event.giftName} ×{event.num}</strong>
        </span>
        <AmountLabel
          money={event.money}
          style={{ fontSize: `max(11px, calc(0.78em * var(--canto-meta-scale, 1)))`, opacity: 0.84 }}
        />
      </div>
    );
  }

  return (
    <article
      className={`velvet-paid-favor ${enterCls}`}
      data-event-kind="gift"
      data-velvet-component="VelvetSatinFavor"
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
            filter: "drop-shadow(0 0 8px rgba(249, 168, 212, 0.42))",
          }}
        />
      ) : (
        <Gift size={18} color="#fda4af" style={{ flexShrink: 0 }} />
      )}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: "0.84em", color: "#fbcfe8", fontWeight: 700 }}>♡ {event.user.name}</div>
        <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap", color: "#fff5f7", fontWeight: 800 }}>
          <span>{event.action} {event.giftName}</span>
          <span
            key={event.comboPulseSeq}
            style={{
              padding: "0 7px",
              borderRadius: "999px",
              background: "linear-gradient(90deg, #fde68a, #fda4af)",
              color: "#4c0519",
              fontWeight: 900,
              fontFamily: "ui-monospace, monospace",
              fontSize: "0.9em",
            }}
          >
            ×{event.num}
          </span>
        </div>
      </div>
      <AmountLabel money={event.money} showTrustSuffix className="velvet-couture-amount velvet-amount-rose" />
    </article>
  );
});
VelvetSatinFavor.displayName = "VelvetSatinFavor";

const VelvetSilkSachetCard: React.FC<{ event: RedPocketEvent; enterCls: string }> = React.memo(({ event, enterCls }) => (
  <article
    className={`velvet-sachet-pocket ${enterCls}`}
    data-event-kind="red_pocket"
    data-velvet-component="VelvetSilkSachetCard"
    style={{ fontSize: `calc(1em * var(--canto-gift-scale, 1))` }}
  >
    <AssetSlot
      src="./danmaku-assets/velvet_lace/velvet-sachet.png"
      alt=""
      width={91}
      height={260}
      className="velvet-sachet-img"
    />
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px" }}>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontWeight: 800, color: "#fff1f2", overflowWrap: "anywhere" }}>
          {event.user.name} · {event.pocketName}
        </div>
        <div style={{ marginTop: "2px", fontSize: `max(11px, calc(0.78em * var(--canto-meta-scale, 1)))`, color: "#fecdd3" }}>
          绒缎香囊祈福 · {event.count} 份 · {event.phase === "start" ? "开抢中" : "预告"}
        </div>
      </div>
      <AmountLabel
        money={event.money}
        showTrustSuffix
        style={{
          padding: "2px 9px",
          borderRadius: "999px",
          background: "linear-gradient(90deg, #e11d48, #fb7185)",
          border: "1px solid rgba(253, 230, 138, 0.72)",
          color: "#ffffff",
          fontWeight: 900,
          fontSize: "0.84em",
          fontFamily: "ui-monospace, monospace",
          flexShrink: 0,
        }}
      />
    </div>
  </article>
));
VelvetSilkSachetCard.displayName = "VelvetSilkSachetCard";
