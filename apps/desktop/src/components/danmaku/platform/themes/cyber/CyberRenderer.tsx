import React from "react";
import { Radio, Sparkles, Zap } from "lucide-react";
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
import "./cyber.css";

function fmtTime(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export const CyberRenderer: React.FC<ThemeRendererProps> = ({
  streamEvents,
  pinnedSuperChats,
  latestActivity,
  roomMeta,
  floodState,
  settings,
  auditionFlash,
  isEventFresh,
}) => {
  const variantId = settings.variantId || "tactical_deck";
  const isHolo = variantId === "holo_stream";
  const showFrame = !isHolo && settings.showStageFrame && settings.frameOpacity > 0.01;
  const headerLabel = settings.stageTitle.trim() || "CYBER // TACTICAL HUD";

  const onlineText = settings.showOnlineCount
    ? formatRoomOnlineLabel(roomMeta, (n) => `USR:${n}`)
    : null;

  return (
    <div
      className="cyber-stage"
      data-cyber-root="true"
      data-cyber-variant={variantId}
      style={{
        ["--cy-surface-opacity" as string]: String(settings.surfaceOpacity),
      }}
    >
      {/* Layer 0: Carbon-Navy Scanline Interior */}
      {!isHolo && settings.surfaceOpacity > 0.01 && (
        <div className="cyber-backdrop" aria-hidden="true" data-cyber-layer="hud-backdrop" />
      )}

      {/* Layer 1: Width-Independent 45° Chamfered Alloy HUD Chassis (0° chamfer warp at any width!) */}
      {showFrame && (
        <div
          aria-hidden="true"
          data-cyber-layer="hud-chassis"
          style={{ position: "absolute", inset: 0, zIndex: 10, pointerEvents: "none", opacity: settings.frameOpacity }}
        >
          <div className="cyber-frame-rails canto-ornament-hue-target">
            <div className="cyber-rail-top" />
            <div className="cyber-rail-bot" />
            <div className="cyber-rail-left" />
            <div className="cyber-rail-right" />
            {(
              [
                { top: 0, left: 0, stroke: "#22d3ee", transform: undefined },
                { top: 0, right: 0, stroke: "#22d3ee", transform: "scaleX(-1)" },
                { bottom: 0, left: 0, stroke: "#f43f5e", transform: "scaleY(-1)" },
                { bottom: 0, right: 0, stroke: "#f43f5e", transform: "scale(-1, -1)" },
              ] as const
            ).map((c, idx) => (
              <svg key={idx} width="26" height="26" viewBox="0 0 26 26" fill="none" style={{ position: "absolute", ...c }}>
                <path d="M1 24 L24 1" stroke={c.stroke} strokeWidth="2.2" strokeLinecap="square" />
                <path d="M6 24.8 L24.8 6" stroke="rgba(250, 204, 21, 0.5)" strokeWidth="1" />
              </svg>
            ))}
          </div>
        </div>
      )}

      {/* Layer 3: Optical Visor Crest, Laser Sweep & Header Bar (explicit zIndex: 28) */}
      {showFrame && (
        <div
          aria-hidden="true"
          data-cyber-layer="hud-ornaments"
          style={{ position: "absolute", inset: 0, zIndex: 28, pointerEvents: "none", opacity: settings.frameOpacity }}
        >
          {settings.showOrnaments && (
            <div className="cyber-visor-wrap canto-amb-is-visor">
              <AssetSlot
                src="./danmaku-assets/cyber/cyber-visor-crest.png"
                alt=""
                width={560}
                height={165}
                className="cyber-visor-img canto-ornament-hue-target"
              />
              <span className="canto-amb-laser" style={{ left: "50%", top: "48%", marginLeft: "-14px" }} />
            </div>
          )}

          {settings.showStageHeader && (
            <div className="cyber-header-bar">
              <span className="canto-amb-is-beacon" style={{ color: "#f43f5e" }}>▸</span>
              <span>{headerLabel}</span>
              <span className="canto-amb-is-beacon" style={{ color: "#f43f5e" }}>◂</span>
            </div>
          )}
        </div>
      )}

      {/* Layer 2: Safe-Padded Tactical Stream Viewport */}
      <div
        className={`cyber-content ${!showFrame ? "cyber-content-holo" : ""}`}
        data-cyber-layer="stream-viewport"
      >
        {pinnedSuperChats.length > 0 && (
          <div className="cyber-pinned-bar" data-cyber-pinned="true">
            {pinnedSuperChats.map((sc) => (
              <div key={sc.scId} className="cyber-pinned-chip">
                <span style={{ color: "#facc15" }}>⚡</span>
                <AmountLabel money={sc.money} style={{ color: "#fde047" }} />
                <span style={{ overflowWrap: "anywhere" }}>
                  {sc.user.name}
                </span>
                <span style={{ opacity: 0.84, flexShrink: 0 }}>{sc.remainingSecs}s</span>
                <span
                  style={{
                    position: "absolute",
                    left: 0,
                    bottom: 0,
                    height: "2px",
                    width: `${Math.round(sc.progressRatio * 100)}%`,
                    background: "linear-gradient(90deg, #22d3ee, #facc15)",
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
              top: "118px",
              zIndex: 45,
              pointerEvents: "none",
              display: "flex",
              justifyContent: "center",
            }}
          >
            <div
              style={{
                padding: "4px 14px",
                background: "rgba(6, 16, 32, 0.96)",
                border: "1px solid #22d3ee",
                color: "#67e8f9",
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
          className="cyber-stream"
          innerClassName="cyber-stream-inner"
          dataAttrs={{ "data-cyber-stream": "true" }}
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
              <CyberEventRouter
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
          <div className="cyber-status-footer" data-cyber-activity="true">
            {latestActivity && (
              <div className="cyber-welcome-pill" data-canto-welcome-pill="true">
                <span style={{ color: "#f43f5e", flexShrink: 0 }}>▸</span>
                <OverflowAutoScroller axis="x" className="min-w-0 flex-1">
                  <span>{latestActivity.text}</span>
                </OverflowAutoScroller>
              </div>
            )}
            {onlineText && (
              <span className="cyber-online-pill" data-canto-online-pill="true">
                <span className="canto-amb-is-beacon" style={{ color: "var(--couture-accent, #22d3ee)", flexShrink: 0 }}>●</span>
                <span>{onlineText}</span>
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

interface CyberEventRouterProps {
  event: DanmakuEvent;
  isLatest: boolean;
  shouldAnimate: boolean;
  settings: ThemeRendererProps["settings"];
}

const CyberEventRouter: React.FC<CyberEventRouterProps> = React.memo(
  ({ event, isLatest, shouldAnimate, settings }) => {
    const enterCls = shouldAnimate ? "cyber-enter" : "";

    switch (event.kind) {
      case "chat":
        return (
          <CyberPacketFrame
            event={event}
            isLatest={isLatest}
            enterCls={enterCls}
            settings={settings}
          />
        );
      case "super_chat":
        return <CyberPriorityAlert event={event} enterCls={enterCls} />;
      case "guard":
        return <CyberMechaInsignia event={event} enterCls={enterCls} />;
      case "blind_box":
        return <CyberSupplyDrop event={event} enterCls={enterCls} />;
      case "gift":
        return <CyberEnergyCell event={event} enterCls={enterCls} settings={settings} />;
      case "red_pocket":
        return <CyberAirdropBeacon event={event} enterCls={enterCls} />;
      case "entry_effect":
        return (
          <div className={`cyber-entry-ping ${enterCls}`} data-event-kind="entry_effect">
            ▸ {event.copyWriting.replace(/<%|%>/g, "")}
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
          <div className={`cyber-free-ping ${enterCls}`} data-event-kind={event.kind}>
            <span style={{ color: "#22d3ee" }}>▸</span>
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
              color: "#67e8f9",
              padding: "3px 10px",
              background: "rgba(6, 14, 28, 0.94)",
              border: "1px solid rgba(34, 211, 238, 0.45)",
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
CyberEventRouter.displayName = "CyberEventRouter";

const CyberPacketFrame: React.FC<{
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

  const pktAccent = isGovernor
    ? "#facc15"
    : isAdmiral
      ? "#e879f9"
      : isCaptain
        ? "#38bdf8"
        : showMedal
          ? "#f472b6"
          : "#22d3ee";

  const chCode = isGovernor
    ? "OVR"
    : privilege?.kind === "douyin_vip"
      ? user.douyinVip === "yearly"
        ? "V-YR"
        : "VIP"
      : isAdmiral
        ? "ADM"
        : isCaptain
          ? "CAP"
          : isOwner
            ? "SYS"
            : isMod
              ? "MOD"
              : showMedal
                ? "FAN"
                : "NET";

  const authorType = isOwner ? "owner" : isMod ? "moderator" : privilege ? "member" : "normal";
  const renderAvatar = settings.avatarMode === "always" || (settings.avatarMode === "theme" && settings.showAvatar);
  const defaultNameColor = isGovernor ? "#fde047" : "#ecfeff";
  const userNameColor =
    settings.respectUserNameColor && user.nameColor
      ? ensureReadableForeground(user.nameColor, false, defaultNameColor)
      : defaultNameColor;

  return (
    <article
      className={`cyber-pkt-row ${enterCls}`}
      data-event-kind="chat"
      data-cyber-component="CyberPacketFrame"
      data-author-type={authorType}
      data-guard-level={user.guardLevel}
      data-medal-level={user.fanMedal?.level ?? 0}
    >
      <div className="cyber-pkt-wrap">
        <div
          className={`cyber-packet ${isGovernor ? "cyber-packet-governor" : isLatest ? "cyber-packet-latest" : ""}`}
          style={{ ["--cy-pkt-accent" as string]: pktAccent }}
        >
          <div className="cyber-pkt-head">
            {renderAvatar && (
              <Avatar
                avatarUrl={user.avatarUrl}
                name={user.name}
                sizePx={settings.avatarSizePx}
                ringColor={pktAccent}
              />
            )}
            <span
              className="cyber-ch-tag"
              style={{
                background: pktAccent,
                color: "#050914",
              }}
            >
              [{chCode}]
            </span>
            <span className="cyber-user-name" style={{ color: userNameColor }}>
              {user.name}
            </span>

            {settings.showPlatformBadge && (
              <span
                className="cyber-badge"
                style={
                  isDouyin
                    ? { background: "rgba(6, 36, 52, 0.96)", border: "1px solid #22d3ee", color: "#a5f3fc" }
                    : { background: "rgba(56, 12, 32, 0.96)", border: "1px solid #fb7185", color: "#fecdd3" }
                }
              >
                {getPlatformChipLabel(user.platform)}
              </span>
            )}
            {isOwner && (
              <span className="cyber-badge" style={{ background: "#facc15", color: "#050914" }}>
                主播
              </span>
            )}
            {isMod && (
              <span
                className="cyber-badge"
                style={{ background: "rgba(8, 32, 54, 0.96)", border: "1px solid #38bdf8", color: "#bae6fd" }}
              >
                房管
              </span>
            )}
            {privilege && (
              <span
                className="cyber-badge"
                style={{
                  background: isGovernor
                    ? "rgba(42, 30, 4, 0.96)"
                    : isAdmiral
                      ? "rgba(46, 12, 62, 0.96)"
                      : "rgba(6, 30, 54, 0.96)",
                  border: `1px solid ${pktAccent}`,
                  color: isGovernor ? "#fde047" : isAdmiral ? "#f5d0fe" : "#bae6fd",
                }}
              >
                {isGovernor ? "⚡" : privilege.icon} {privilege.label}
              </span>
            )}
            {showMedal && user.fanMedal && (
              <span className="cyber-medal" style={{ opacity: user.fanMedal.isLighted ? 1 : 0.6 }}>
                <span style={{ padding: "0 5px" }}>{user.fanMedal.name}</span>
                <span
                  style={{
                    padding: "0 5px",
                    background: "rgba(34, 211, 238, 0.25)",
                    fontFamily: "ui-monospace, monospace",
                  }}
                >
                  {user.fanMedal.level}
                </span>
              </span>
            )}
            {showDouyinHonor && (
              <span
                className="cyber-badge"
                style={{
                  background: "rgba(42, 30, 4, 0.94)",
                  border: "1px solid rgba(250, 204, 21, 0.55)",
                  color: "#fde047",
                  fontFamily: "ui-monospace, monospace",
                }}
              >
                荣誉 Lv.{user.wealthLevel}
              </span>
            )}
          </div>

          <div className="cyber-body-row">
            <div style={{ flex: 1, minWidth: 0 }}>
              {event.replyTo && (
                <div style={{ fontSize: "0.78em", fontWeight: 700, color: "#67e8f9", fontFamily: "ui-monospace, Microsoft YaHei UI, monospace", marginBottom: "2px" }}>
                  &gt;&gt; REPLY @{event.replyTo.userName}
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
                  className="cyber-body-copy canto-cjk-outline"
                  style={{
                    fontWeight: isGovernor ? 700 : settings.fontWeight,
                    letterSpacing: `${settings.letterSpacing}px`,
                    lineHeight: settings.lineHeight,
                    color: isGovernor ? "#fef9c3" : undefined,
                    marginTop: event.sticker ? "4px" : undefined,
                  }}
                >
                  <RichText segments={event.segments} freezeDynamic={settings.freezeDynamicStickers} />
                </div>
              )}
            </div>

            {settings.showTimestamp && <time className="cyber-time">{fmtTime(event.timestampMs)}</time>}
          </div>
        </div>
      </div>
    </article>
  );
});
CyberPacketFrame.displayName = "CyberPacketFrame";

const CyberPriorityAlert: React.FC<{ event: SuperChatEvent; enterCls: string }> = React.memo(({ event, enterCls }) => (
  <article
    className={`cyber-priority-sc ${enterCls}`}
    data-event-kind="super_chat"
    data-cyber-component="CyberPriorityAlert"
    data-price-level={event.money.priceLevel ?? 2}
    style={{ fontSize: `calc(1em * var(--canto-gift-scale, 1))` }}
  >
    <AssetSlot
      src="./danmaku-assets/cyber/cyber-grid-overlay.svg"
      alt=""
      className="cyber-grid-bg"
    />
    <div style={{ position: "relative", zIndex: 2 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px", minWidth: 0 }}>
          <Zap size={13} color="#facc15" fill="#facc15" style={{ flexShrink: 0 }} />
          <span
            style={{
              fontSize: `max(11px, calc(0.76em * var(--canto-meta-scale, 1)))`,
              fontFamily: "ui-monospace, monospace",
              letterSpacing: "0.12em",
              color: "#facc15",
              fontWeight: 900,
              flexShrink: 0,
            }}
          >
            PRIORITY
          </span>
          <span style={{ fontWeight: 800, color: "#ecfeff", overflowWrap: "anywhere" }}>
            {event.user.name}
          </span>
          <span style={{ fontSize: `max(11px, calc(0.76em * var(--canto-meta-scale, 1)))`, color: "#94a3b8", fontFamily: "ui-monospace, monospace", flexShrink: 0 }}>
            {event.durationSecs}s
          </span>
        </div>
        <AmountLabel money={event.money} prefix="SC " className="cyber-hud-amount cyber-amount-hazard" />
      </div>
      <div className="canto-cjk-outline" style={{ marginTop: "6px", lineHeight: 1.46, color: "#f8fafc", overflowWrap: "anywhere" }}>
        {event.message}
      </div>
    </div>
  </article>
));
CyberPriorityAlert.displayName = "CyberPriorityAlert";

const CyberMechaInsignia: React.FC<{ event: GuardEvent; enterCls: string }> = React.memo(({ event, enterCls }) => {
  const tone =
    event.guardLevel === 1 ? "#facc15" : event.guardLevel === 2 ? "#e879f9" : "#22d3ee";

  return (
    <article
      className={`cyber-mecha-guard ${enterCls}`}
      data-event-kind="guard"
      data-cyber-component="CyberMechaInsignia"
      data-guard-level={event.guardLevel}
      style={{
        ["--cy-guard-tone" as string]: tone,
        fontSize: `calc(1em * var(--canto-gift-scale, 1))`,
      }}
    >
      <div className="cyber-reticle-stage" aria-hidden="true">
        <AssetSlot
          src="./danmaku-assets/cyber/cyber-hex-reticle.svg"
          alt=""
          className="cyber-reticle-svg"
        />
        <AssetSlot
          src="./danmaku-assets/cyber/cyber-core-emblem.png"
          alt=""
          width={299}
          height={300}
          className="cyber-core-img"
        />
      </div>
      <div
        className="canto-cjk-outline"
        style={{
          fontSize: `max(11px, calc(0.76em * var(--canto-meta-scale, 1)))`,
          fontFamily: "ui-monospace, monospace",
          letterSpacing: "0.2em",
          color: tone,
          fontWeight: 900,
          padding: "2px 11px",
          background: "rgba(6, 13, 28, 0.95)",
          border: `1px solid ${tone}77`,
        }}
      >
        ⚡ SYSTEM UPGRADE // {event.guardName}
      </div>
      <div className="cyber-guard-plate">
        <span>{event.user.name}</span>
        <span style={{ color: "#bae6fd" }}>部署 {event.num}{event.unit}</span>
        <AmountLabel
          money={event.money}
          style={{
            padding: "1px 8px",
            background: tone,
            color: "#050914",
            fontWeight: 900,
            fontSize: "0.86em",
            fontFamily: "ui-monospace, monospace",
          }}
        />
      </div>
    </article>
  );
});
CyberMechaInsignia.displayName = "CyberMechaInsignia";

const CyberSupplyDrop: React.FC<{ event: BlindBoxEvent; enterCls: string }> = React.memo(({ event, enterCls }) => (
  <article
    className={`cyber-supply-box ${enterCls}`}
    data-event-kind="blind_box"
    data-cyber-component="CyberSupplyDrop"
    style={{ fontSize: `calc(1em * var(--canto-gift-scale, 1))` }}
  >
    <AssetSlot
      src="./danmaku-assets/cyber/cyber-grid-overlay.svg"
      alt=""
      className="cyber-grid-bg"
      style={{ opacity: 0.65 }}
    />
    <div style={{ position: "relative", zIndex: 2 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", fontSize: `max(11px, calc(0.8em * var(--canto-meta-scale, 1)))` }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: "5px", color: "#67e8f9", fontWeight: 800, fontFamily: "ui-monospace, Microsoft YaHei UI, monospace" }}>
          <Sparkles size={13} /> SUPPLY DROP // {event.boxName}
        </span>
        <AmountLabel money={event.money} className="cyber-hud-amount cyber-amount-cyan" />
      </div>
      <div className="canto-cjk-outline" style={{ marginTop: "5px", color: "#ecfeff", lineHeight: 1.4 }}>
        {event.user.name} 解码掉落 <strong style={{ color: "#fde047" }}>{event.revealedGiftName} ×{event.revealedNum}</strong>
      </div>
      {event.sourceCapabilities.hasBlindLedger && event.ledger && (
        <div className="cyber-ledger-strip">
          {event.ledger.paidText && <span className="cyber-ledger-chip">{event.ledger.paidText}</span>}
          {event.ledger.unboxedValueText && <span className="cyber-ledger-chip">{event.ledger.unboxedValueText}</span>}
          {event.ledger.netProfitText && (
            <span
              className={`cyber-ledger-chip ${event.ledger.isProfitPositive ? "cyber-ledger-profit" : "cyber-ledger-loss"}`}
            >
              {event.ledger.netProfitText}
            </span>
          )}
        </div>
      )}
    </div>
  </article>
));
CyberSupplyDrop.displayName = "CyberSupplyDrop";

const CyberEnergyCell: React.FC<{
  event: GiftItemEvent;
  enterCls: string;
  settings: ThemeRendererProps["settings"];
}> = React.memo(({ event, enterCls, settings }) => {
  if (event.money.status === "free") {
    return (
      <div className={`cyber-free-ping ${enterCls}`} data-event-kind="gift" data-cyber-component="CyberFreePing">
        <span style={{ color: "#22d3ee" }}>▸</span>
        <span>
          <strong style={{ color: "#ffffff" }}>{event.user.name}</strong> {event.action}{" "}
          <strong style={{ color: "#67e8f9" }}>{event.giftName} ×{event.num}</strong>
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
      className={`cyber-energy-gift ${enterCls}`}
      data-event-kind="gift"
      data-cyber-component="CyberEnergyCell"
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
            filter: "drop-shadow(0 0 8px rgba(34, 211, 238, 0.45))",
          }}
        />
      ) : (
        <AssetSlot
          src="./danmaku-assets/cyber/cyber-energy-cell.png"
          alt=""
          width={104}
          height={240}
          style={{ width: "22px", height: "42px", objectFit: "contain", flexShrink: 0 }}
        />
      )}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: "0.84em", color: "#67e8f9", fontWeight: 700, fontFamily: "ui-monospace, Microsoft YaHei UI, monospace" }}>
          {event.user.name}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap", color: "#ecfeff", fontWeight: 800 }}>
          <span>{event.action} {event.giftName}</span>
          <span
            key={event.comboPulseSeq}
            style={{
              padding: "0 6px",
              background: "linear-gradient(90deg, #22d3ee, #67e8f9)",
              color: "#050914",
              fontWeight: 900,
              fontFamily: "ui-monospace, monospace",
              fontSize: "0.9em",
            }}
          >
            ×{event.num}
          </span>
        </div>
      </div>
      <AmountLabel money={event.money} showTrustSuffix className="cyber-hud-amount cyber-amount-cyan" />
    </article>
  );
});
CyberEnergyCell.displayName = "CyberEnergyCell";

const CyberAirdropBeacon: React.FC<{ event: RedPocketEvent; enterCls: string }> = React.memo(({ event, enterCls }) => (
  <article
    className={`cyber-airdrop-pocket ${enterCls}`}
    data-event-kind="red_pocket"
    data-cyber-component="CyberAirdropBeacon"
    style={{ fontSize: `calc(1em * var(--canto-gift-scale, 1))` }}
  >
    <div style={{ display: "flex", alignItems: "center", gap: "10px", minWidth: 0 }}>
      <span
        style={{
          width: "30px",
          height: "30px",
          display: "grid",
          placeItems: "center",
          background: "rgba(244, 63, 94, 0.22)",
          border: "1.4px solid #fb7185",
          color: "#fda4af",
          flexShrink: 0,
        }}
      >
        <Radio size={16} />
      </span>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontWeight: 800, color: "#fff1f2", overflowWrap: "anywhere" }}>
          {event.user.name} · {event.pocketName}
        </div>
        <div style={{ marginTop: "2px", fontSize: `max(11px, calc(0.78em * var(--canto-meta-scale, 1)))`, color: "#fda4af", fontFamily: "ui-monospace, Microsoft YaHei UI, monospace" }}>
          AIRDROP // {event.count} 份 · {event.phase === "start" ? "开抢中" : "预告"} · {event.durationSecs}s
        </div>
      </div>
    </div>
    <AmountLabel
      money={event.money}
      showTrustSuffix
      style={{
        padding: "2px 9px",
        background: "linear-gradient(135deg, #e11d48, #be123c)",
        border: "1px solid #fde047",
        color: "#ffffff",
        fontWeight: 900,
        fontSize: "0.84em",
        fontFamily: "ui-monospace, monospace",
        flexShrink: 0,
      }}
    />
  </article>
));
CyberAirdropBeacon.displayName = "CyberAirdropBeacon";
