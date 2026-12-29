import React from "react";
import { Sparkles } from "lucide-react";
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
import "./astral.css";

function fmtTime(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export const AstralRenderer: React.FC<ThemeRendererProps> = ({
  streamEvents,
  pinnedSuperChats,
  latestActivity,
  roomMeta,
  floodState,
  settings,
  auditionFlash,
  isEventFresh,
}) => {
  const variantId = settings.variantId || "observatory";
  const isMinimal = variantId === "minimal_orbit";
  const showFrame = !isMinimal && settings.showStageFrame && settings.frameOpacity > 0.01;
  const headerLabel = settings.stageTitle.trim() || "ASTRAL · OBSERVATORY";

  const onlineText = settings.showOnlineCount
    ? formatRoomOnlineLabel(roomMeta, (n) => `OBS · ${n}`)
    : null;

  return (
    <div
      className="astral-stage"
      data-astral-root="true"
      data-astral-variant={variantId}
      style={{
        ["--ast-surface-opacity" as string]: String(settings.surfaceOpacity),
      }}
    >
      {/* Layer 0: Matte Obsidian Observatory Backdrop */}
      {!isMinimal && settings.surfaceOpacity > 0.01 && (
        <div className="astral-backdrop" aria-hidden="true" data-astral-layer="obsidian-backdrop" />
      )}

      {/* Layer 1: Precision Width-Independent 45°-Chamfered Silver-Indigo Observatory Outer Frame */}
      {showFrame && (
        <div
          aria-hidden="true"
          data-astral-layer="orbit-frame"
          style={{ position: "absolute", inset: 0, zIndex: 10, pointerEvents: "none", opacity: settings.frameOpacity }}
        >
          <div className="astral-frame-rails canto-ornament-hue-target">
            <div className="astral-rail-top" />
            <div className="astral-rail-bot" />
            <div className="astral-rail-left" />
            <div className="astral-rail-right" />
            <div className="astral-rail-inner-top" />
            <div className="astral-rail-inner-bot" />
            <div className="astral-rail-inner-left" />
            <div className="astral-rail-inner-right" />
            {(
              [
                { top: 0, left: 0, transform: undefined },
                { top: 0, right: 0, transform: "scaleX(-1)" },
                { bottom: 0, left: 0, transform: "scaleY(-1)" },
                { bottom: 0, right: 0, transform: "scale(-1, -1)" },
              ] as const
            ).map((c, idx) => (
              <svg key={idx} width="18" height="18" viewBox="0 0 18 18" fill="none" style={{ position: "absolute", ...c }}>
                <path d="M0.75 16 L16 0.75" stroke="#e2e8f0" strokeWidth="1.5" strokeLinecap="square" />
                <path d="M5.2 17.2 L17.2 5.2" stroke="rgba(165, 180, 252, 0.36)" strokeWidth="1" />
                <circle cx="15.4" cy="1.3" r="1.4" fill="#818cf8" />
              </svg>
            ))}
          </div>
        </div>
      )}

      {/* Layer 3: Clockwork Lunar Eclipse Top Crest & Lunar Phase Footer (explicit zIndex: 28) */}
      {showFrame && (
        <div
          aria-hidden="true"
          data-astral-layer="eclipse-ornaments"
          style={{ position: "absolute", inset: 0, zIndex: 28, pointerEvents: "none", opacity: settings.frameOpacity }}
        >
          {settings.showOrnaments && (
            <>
              <div className="astral-crest-wrap">
                <AssetSlot
                  src="./danmaku-assets/astral/astral-eclipse-emblem.png"
                  alt=""
                  width={560}
                  height={186}
                  className="astral-crest-img canto-amb-is-eclipse canto-ornament-hue-target"
                />
              </div>

              <AssetSlot
                src="./danmaku-assets/astral/astral-moon-phases.svg"
                alt=""
                className="astral-moon-footer canto-amb-is-grid canto-ornament-hue-target"
              />
            </>
          )}

          {settings.showStageHeader && (
            <div className="astral-header-title">
              <span style={{ color: "var(--couture-accent, #818cf8)" }}>✦</span>
              <span>{headerLabel}</span>
              <span style={{ color: "var(--couture-accent, #818cf8)" }}>✦</span>
            </div>
          )}
        </div>
      )}

      {/* Layer 2: Safe-Padded Observatory Stream Viewport */}
      <div
        className={`astral-content ${!showFrame ? "astral-content-minimal" : ""}`}
        data-astral-layer="stream-viewport"
      >
        {pinnedSuperChats.length > 0 && (
          <div className="astral-pinned-bar" data-astral-pinned="true">
            {pinnedSuperChats.map((sc) => (
              <div key={sc.scId} className="astral-pinned-chip">
                <span style={{ color: "#fbbf24" }}>◐</span>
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
                    background: "linear-gradient(90deg, #818cf8, #fbbf24)",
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
              top: "102px",
              zIndex: 45,
              pointerEvents: "none",
              display: "flex",
              justifyContent: "center",
            }}
          >
            <div
              style={{
                padding: "4px 14px",
                background: "rgba(9, 13, 28, 0.95)",
                border: "1px solid rgba(165, 180, 252, 0.8)",
                color: "#e0e7ff",
                fontSize: "11px",
                fontWeight: 800,
                fontFamily: "ui-monospace, monospace",
              }}
            >
              {auditionFlash}
            </div>
          </div>
        )}

        <BottomPinnedScrollFeed
          className="astral-stream"
          innerClassName="astral-stream-inner"
          dataAttrs={{ "data-astral-stream": "true" }}
          gap="var(--canto-message-gap, 9px)"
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
              <AstralEventRouter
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
          <div className="astral-status-footer" data-astral-activity="true">
            {latestActivity && (
              <div className="astral-welcome-pill" data-canto-welcome-pill="true">
                <span style={{ color: "var(--couture-accent, #a5b4fc)", flexShrink: 0 }}>☾</span>
                <OverflowAutoScroller axis="x" className="min-w-0 flex-1">
                  <span>{latestActivity.text}</span>
                </OverflowAutoScroller>
              </div>
            )}
            {onlineText && (
              <span className="astral-online-pill" data-canto-online-pill="true">
                <span style={{ color: "var(--couture-accent, #a5b4fc)", flexShrink: 0 }}>◐</span>
                <span>{onlineText}</span>
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

interface AstralEventRouterProps {
  event: DanmakuEvent;
  isLatest: boolean;
  shouldAnimate: boolean;
  settings: ThemeRendererProps["settings"];
}

const AstralEventRouter: React.FC<AstralEventRouterProps> = React.memo(
  ({ event, isLatest, shouldAnimate, settings }) => {
    const enterCls = shouldAnimate ? "astral-enter" : "";

    switch (event.kind) {
      case "chat":
        return (
          <AstralTelemetryRail
            event={event}
            isLatest={isLatest}
            enterCls={enterCls}
            settings={settings}
          />
        );
      case "super_chat":
        return <AstralEclipseSignal event={event} enterCls={enterCls} />;
      case "guard":
        return <AstralCompassAlignment event={event} enterCls={enterCls} />;
      case "blind_box":
        return <AstralStarChartReveal event={event} enterCls={enterCls} />;
      case "gift":
        return <AstralCometTalisman event={event} enterCls={enterCls} settings={settings} />;
      case "red_pocket":
        return <AstralNebulaVault event={event} enterCls={enterCls} />;
      case "entry_effect":
        return (
          <div className={`astral-entry-horizon ${enterCls}`} data-event-kind="entry_effect">
            <span>☾ {event.copyWriting.replace(/<%|%>/g, "")}</span>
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
          <div className={`astral-free-ping ${enterCls}`} data-event-kind={event.kind}>
            <span style={{ color: "#a5b4fc" }}>☾</span>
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
              fontFamily: "ui-monospace, monospace",
              color: "#cbd5e1",
              padding: "3px 10px",
              background: "rgba(9, 12, 24, 0.88)",
              border: "1px solid rgba(148, 163, 184, 0.35)",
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
AstralEventRouter.displayName = "AstralEventRouter";

const AstralTelemetryRail: React.FC<{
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

  const tabCls = isGovernor
    ? "astral-tab-governor"
    : isAdmiral
      ? "astral-tab-admiral"
      : isCaptain
        ? "astral-tab-captain"
        : showMedal
          ? "astral-tab-fan"
          : "astral-tab-normal";

  const railAccent = isGovernor
    ? "#fbbf24"
    : isAdmiral
      ? "#c084fc"
      : isCaptain
        ? "#38bdf8"
        : showMedal
          ? "#a5b4fc"
          : "#818cf8";

  const authorType = isOwner ? "owner" : isMod ? "moderator" : privilege ? "member" : "normal";
  const renderAvatar = settings.avatarMode === "always";
  const customNameColor =
    settings.respectUserNameColor && user.nameColor
      ? ensureReadableForeground(user.nameColor, true, "#070912")
      : undefined;

  return (
    <article
      className={`astral-rail-row ${enterCls}`}
      data-event-kind="chat"
      data-astral-component="AstralTelemetryRail"
      data-author-type={authorType}
      data-guard-level={user.guardLevel}
      data-medal-level={user.fanMedal?.level ?? 0}
    >
      <div className="astral-rail-wrap">
        <div className="astral-tab-strip">
          <span className={`astral-name-tab ${tabCls}`}>
            {renderAvatar && (
              <Avatar
                avatarUrl={user.avatarUrl}
                name={user.name}
                sizePx={settings.avatarSizePx}
                ringColor={railAccent}
              />
            )}
            {isGovernor && <span>◐</span>}
            <span
              className="astral-name-text"
              style={customNameColor ? { color: customNameColor } : undefined}
            >
              {user.name}
            </span>
          </span>

          {settings.showPlatformBadge && (
            <span
              className="astral-tag"
              style={
                isDouyin
                  ? { background: "rgba(8, 36, 56, 0.95)", border: "1px solid #22d3ee", color: "#a5f3fc" }
                  : { background: "rgba(56, 14, 34, 0.95)", border: "1px solid #fb7185", color: "#fecdd3" }
              }
            >
              {getPlatformChipLabel(user.platform)}
            </span>
          )}
          {isOwner && (
            <span className="astral-tag" style={{ background: "#fbbf24", color: "#1c1004" }}>
              主播
            </span>
          )}
          {isMod && (
            <span
              className="astral-tag"
              style={{ background: "rgba(12, 34, 58, 0.94)", border: "1px solid #38bdf8", color: "#bae6fd" }}
            >
              房管
            </span>
          )}
          {privilege && (
            <span
              className="astral-tag"
              style={{
                background: isGovernor
                  ? "rgba(38, 25, 8, 0.95)"
                  : isAdmiral
                    ? "rgba(36, 15, 58, 0.95)"
                    : "rgba(9, 32, 54, 0.95)",
                border: `1px solid ${railAccent}`,
                color: isGovernor ? "#fde68a" : isAdmiral ? "#f3e8ff" : "#e0f2fe",
              }}
            >
              {privilege.icon} {privilege.label}
            </span>
          )}
          {showMedal && user.fanMedal && (
            <span className="astral-medal" style={{ opacity: user.fanMedal.isLighted ? 1 : 0.6 }}>
              <span style={{ padding: "0 5px" }}>{user.fanMedal.name}</span>
              <span
                style={{
                  padding: "0 5px",
                  background: "rgba(129, 140, 248, 0.28)",
                  fontFamily: "ui-monospace, monospace",
                }}
              >
                {user.fanMedal.level}
              </span>
            </span>
          )}
          {showDouyinHonor && (
            <span
              className="astral-tag"
              style={{
                background: "rgba(38, 25, 8, 0.92)",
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
          className={`astral-msg-bar ${isGovernor ? "astral-msg-bar-governor" : isLatest ? "astral-msg-bar-latest" : ""}`}
          style={{ ["--ast-rail-accent" as string]: railAccent }}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            {event.replyTo && (
              <div style={{ fontSize: "0.78em", fontWeight: 700, color: "#a5b4fc", marginBottom: "2px" }}>
                ↳ @{event.replyTo.userName}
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
                className="astral-body-copy canto-cjk-outline"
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
          </div>

          {settings.showTimestamp && <time className="astral-time">{fmtTime(event.timestampMs)}</time>}
        </div>
      </div>
    </article>
  );
});
AstralTelemetryRail.displayName = "AstralTelemetryRail";

const AstralEclipseSignal: React.FC<{ event: SuperChatEvent; enterCls: string }> = React.memo(({ event, enterCls }) => (
  <article
    className={`astral-eclipse-sc ${enterCls}`}
    data-event-kind="super_chat"
    data-astral-component="AstralEclipseSignal"
    data-price-level={event.money.priceLevel ?? 2}
    style={{ fontSize: `calc(1em * var(--canto-gift-scale, 1))` }}
  >
    <AssetSlot
      src="./danmaku-assets/astral/astral-constellation-grid.svg"
      alt=""
      className="astral-grid-bg"
    />
    <div style={{ position: "relative", zIndex: 2 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px", minWidth: 0 }}>
          <span
            style={{
              fontSize: `max(11px, calc(0.76em * var(--canto-meta-scale, 1)))`,
              fontFamily: "ui-monospace, monospace",
              letterSpacing: "0.12em",
              color: "#fbbf24",
              fontWeight: 800,
              flexShrink: 0,
            }}
          >
            ◐ SIGNAL
          </span>
          <span style={{ fontWeight: 800, color: "#f8fafc", overflowWrap: "anywhere" }}>
            {event.user.name}
          </span>
          <span style={{ fontSize: `max(11px, calc(0.76em * var(--canto-meta-scale, 1)))`, color: "#94a3b8", fontFamily: "ui-monospace, monospace", flexShrink: 0 }}>
            {event.durationSecs}s
          </span>
        </div>
        <AmountLabel money={event.money} prefix="✦ SC " className="astral-prism-amount astral-amount-eclipse" />
      </div>
      <div className="canto-cjk-outline" style={{ marginTop: "6px", lineHeight: 1.48, color: "#f8fafc", overflowWrap: "anywhere" }}>
        {event.message}
      </div>
    </div>
  </article>
));
AstralEclipseSignal.displayName = "AstralEclipseSignal";

const AstralCompassAlignment: React.FC<{ event: GuardEvent; enterCls: string }> = React.memo(({ event, enterCls }) => {
  const tone =
    event.guardLevel === 1 ? "#fbbf24" : event.guardLevel === 2 ? "#c084fc" : "#7dd3fc";

  return (
    <article
      className={`astral-compass-guard ${enterCls}`}
      data-event-kind="guard"
      data-astral-component="AstralCompassAlignment"
      data-guard-level={event.guardLevel}
      style={{
        ["--ast-guard-tone" as string]: tone,
        fontSize: `calc(1em * var(--canto-gift-scale, 1))`,
      }}
    >
      <div className="astral-compass-stage" aria-hidden="true">
        <div className="astral-compass-ring" />
        <AssetSlot
          src="./danmaku-assets/astral/astral-compass-seal.png"
          alt=""
          width={299}
          height={300}
          className="astral-compass-img"
        />
      </div>
      <div
        className="canto-cjk-outline"
        style={{
          fontSize: `max(11px, calc(0.76em * var(--canto-meta-scale, 1)))`,
          fontFamily: "ui-monospace, monospace",
          letterSpacing: "0.22em",
          color: tone,
          fontWeight: 800,
          padding: "2px 10px",
          background: "rgba(9, 13, 28, 0.94)",
          border: `1px solid ${tone}66`,
        }}
      >
        ✦ ORBITAL ALIGNMENT · {event.guardName} ✦
      </div>
      <div className="astral-guard-bar">
        <span>{event.user.name}</span>
        <span style={{ color: "#cbd5e1" }}>开通 {event.num}{event.unit}</span>
        <AmountLabel
          money={event.money}
          style={{
            padding: "1px 8px",
            background: tone,
            color: "#070912",
            fontWeight: 900,
            fontSize: "0.86em",
            fontFamily: "ui-monospace, monospace",
          }}
        />
      </div>
    </article>
  );
});
AstralCompassAlignment.displayName = "AstralCompassAlignment";

const AstralStarChartReveal: React.FC<{ event: BlindBoxEvent; enterCls: string }> = React.memo(({ event, enterCls }) => (
  <article
    className={`astral-starchart-box ${enterCls}`}
    data-event-kind="blind_box"
    data-astral-component="AstralStarChartReveal"
    style={{ fontSize: `calc(1em * var(--canto-gift-scale, 1))` }}
  >
    <AssetSlot
      src="./danmaku-assets/astral/astral-constellation-grid.svg"
      alt=""
      className="astral-grid-bg"
    />
    <div style={{ position: "relative", zIndex: 2 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", fontSize: `max(11px, calc(0.8em * var(--canto-meta-scale, 1)))` }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: "5px", color: "#a5b4fc", fontWeight: 800, fontFamily: "ui-monospace, Microsoft YaHei UI, monospace" }}>
          <Sparkles size={13} /> 星图观测 · {event.boxName}
        </span>
        <AmountLabel money={event.money} className="astral-prism-amount astral-amount-silver" />
      </div>
      <div className="canto-cjk-outline" style={{ marginTop: "5px", color: "#f8fafc", lineHeight: 1.4 }}>
        {event.user.name} 捕获星辰 <strong style={{ color: "#fde68a" }}>{event.revealedGiftName} ×{event.revealedNum}</strong>
      </div>
      {event.sourceCapabilities.hasBlindLedger && event.ledger && (
        <div className="astral-ledger-strip">
          {event.ledger.paidText && <span className="astral-ledger-chip">{event.ledger.paidText}</span>}
          {event.ledger.unboxedValueText && <span className="astral-ledger-chip">{event.ledger.unboxedValueText}</span>}
          {event.ledger.netProfitText && (
            <span
              className={`astral-ledger-chip ${event.ledger.isProfitPositive ? "astral-ledger-profit" : "astral-ledger-loss"}`}
            >
              {event.ledger.netProfitText}
            </span>
          )}
        </div>
      )}
    </div>
  </article>
));
AstralStarChartReveal.displayName = "AstralStarChartReveal";

const AstralCometTalisman: React.FC<{
  event: GiftItemEvent;
  enterCls: string;
  settings: ThemeRendererProps["settings"];
}> = React.memo(({ event, enterCls, settings }) => {
  if (event.money.status === "free") {
    return (
      <div className={`astral-free-ping ${enterCls}`} data-event-kind="gift" data-astral-component="AstralFreePing">
        <span style={{ color: "#818cf8" }}>✦</span>
        <span>
          <strong style={{ color: "#ffffff" }}>{event.user.name}</strong> {event.action}{" "}
          <strong style={{ color: "#cbd5e1" }}>{event.giftName} ×{event.num}</strong>
        </span>
        <AmountLabel
          money={event.money}
          style={{ fontSize: `max(11px, calc(0.78em * var(--canto-meta-scale, 1)))`, color: "#94a3b8" }}
        />
      </div>
    );
  }

  return (
    <article
      className={`astral-comet-gift ${enterCls}`}
      data-event-kind="gift"
      data-astral-component="AstralCometTalisman"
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
            filter: "drop-shadow(0 0 8px rgba(129, 140, 248, 0.45))",
          }}
        />
      ) : (
        <AssetSlot
          src="./danmaku-assets/astral/astral-comet-gem.png"
          alt=""
          width={210}
          height={240}
          style={{ width: "28px", height: "32px", objectFit: "contain", flexShrink: 0 }}
        />
      )}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: "0.84em", color: "#a5b4fc", fontWeight: 700 }}>{event.user.name}</div>
        <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap", color: "#f8fafc", fontWeight: 800 }}>
          <span>{event.action} {event.giftName}</span>
          <span
            key={event.comboPulseSeq}
            style={{
              padding: "0 6px",
              background: "linear-gradient(90deg, #e0e7ff, #bae6fd)",
              color: "#070912",
              fontWeight: 900,
              fontFamily: "ui-monospace, monospace",
              fontSize: "0.9em",
            }}
          >
            ×{event.num}
          </span>
        </div>
      </div>
      <AmountLabel money={event.money} showTrustSuffix className="astral-prism-amount astral-amount-silver" />
    </article>
  );
});
AstralCometTalisman.displayName = "AstralCometTalisman";

const AstralNebulaVault: React.FC<{ event: RedPocketEvent; enterCls: string }> = React.memo(({ event, enterCls }) => (
  <article
    className={`astral-vault-pocket ${enterCls}`}
    data-event-kind="red_pocket"
    data-astral-component="AstralNebulaVault"
    style={{ fontSize: `calc(1em * var(--canto-gift-scale, 1))` }}
  >
    <div style={{ display: "flex", alignItems: "center", gap: "10px", minWidth: 0 }}>
      <span
        style={{
          width: "30px",
          height: "30px",
          borderRadius: "50%",
          display: "grid",
          placeItems: "center",
          background: "radial-gradient(circle, #0b0f1d 45%, rgba(251, 113, 133, 0.45) 100%)",
          border: "1.5px solid #fda4af",
          color: "#fef08a",
          fontWeight: 900,
          fontSize: "13px",
          flexShrink: 0,
        }}
      >
        ◐
      </span>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontWeight: 800, color: "#fff1f2", overflowWrap: "anywhere" }}>
          {event.user.name} · {event.pocketName}
        </div>
        <div style={{ marginTop: "2px", fontSize: `max(11px, calc(0.78em * var(--canto-meta-scale, 1)))`, color: "#fecdd3", fontFamily: "ui-monospace, Microsoft YaHei UI, monospace" }}>
          星云宝库 · {event.count} 份 · {event.phase === "start" ? "开抢中" : "预告"} · {event.durationSecs}s
        </div>
      </div>
    </div>
    <AmountLabel
      money={event.money}
      showTrustSuffix
      style={{
        padding: "2px 9px",
        background: "linear-gradient(135deg, rgba(225, 29, 72, 0.9), rgba(136, 19, 55, 0.94))",
        border: "1px solid rgba(253, 230, 138, 0.72)",
        color: "#ffffff",
        fontWeight: 900,
        fontSize: "0.84em",
        fontFamily: "ui-monospace, monospace",
        flexShrink: 0,
      }}
    />
  </article>
));
AstralNebulaVault.displayName = "AstralNebulaVault";
