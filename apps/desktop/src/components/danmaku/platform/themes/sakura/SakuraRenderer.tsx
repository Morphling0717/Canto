import React from "react";
import { Flower2, Gift, Sparkles } from "lucide-react";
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
import "./sakura.css";

function fmtTime(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export const SakuraRenderer: React.FC<ThemeRendererProps> = ({
  streamEvents,
  pinnedSuperChats,
  latestActivity,
  roomMeta,
  floodState,
  settings,
  auditionFlash,
  isEventFresh,
}) => {
  const variantId = settings.variantId || "ink_scroll";
  const isFrameless = variantId === "floating_petal";
  const showFrame = !isFrameless && settings.showStageFrame && settings.frameOpacity > 0.01;
  const headerLabel = settings.stageTitle.trim() || "宣纸花笺";

  const onlineText = settings.showOnlineCount
    ? formatRoomOnlineLabel(roomMeta, (n) => `雅客 ${n}`)
    : null;

  return (
    <div
      className="sakura-stage"
      data-sakura-root="true"
      data-sakura-variant={variantId}
      style={{
        ["--sk-surface-opacity" as string]: String(settings.surfaceOpacity),
      }}
    >
      {/* Layer 0: Plum-Ink Xuan Paper Backdrop */}
      {!isFrameless && settings.surfaceOpacity > 0.01 && (
        <div className="sakura-backdrop" aria-hidden="true" data-sakura-layer="xuan-backdrop" />
      )}

      {/* Layer 1: Traditional Width-Independent Scroll Dowels & Unstretched Square Hui-Pattern Frame */}
      {showFrame && (
        <div
          aria-hidden="true"
          data-sakura-layer="scroll-frame"
          style={{ position: "absolute", inset: 0, zIndex: 10, pointerEvents: "none", opacity: settings.frameOpacity }}
        >
          <div className="sakura-frame-rails canto-ornament-hue-target">
            {(
              [
                { top: "5px", left: "5px", transform: undefined },
                { top: "5px", right: "5px", transform: "scaleX(-1)" },
                { bottom: "5px", left: "5px", transform: "scaleY(-1)" },
                { bottom: "5px", right: "5px", transform: "scale(-1, -1)" },
              ] as const
            ).map((c, idx) => (
              <svg key={idx} width="24" height="24" viewBox="0 0 24 24" fill="none" style={{ position: "absolute", ...c }}>
                <path d="M1 19 V1 H19 V8 H8 V13 H14" stroke="#fde68a" strokeWidth="1.25" strokeOpacity="0.82" />
              </svg>
            ))}
          </div>
          <div className="sakura-dowel sakura-dowel-left canto-ornament-hue-target" />
          <div className="sakura-dowel sakura-dowel-right canto-ornament-hue-target" />
        </div>
      )}

      {/* Layer 3: Calligraphy Plaque, Overhanging Gongbi Branch & Ambient Petals (explicit zIndex: 28) */}
      {showFrame && (
        <div
          aria-hidden="true"
          data-sakura-layer="scroll-ornaments"
          style={{ position: "absolute", inset: 0, zIndex: 28, pointerEvents: "none", opacity: settings.frameOpacity }}
        >
          {settings.showStageHeader && (
            <div className="sakura-top-plaque">
              <span className="sakura-chop-mini">花</span>
              <span>{headerLabel}</span>
              <span className="sakura-chop-mini">笺</span>
            </div>
          )}

          {settings.showOrnaments && (
            <>
              <AssetSlot
                src="./danmaku-assets/sakura/sakura-branch-hero.png"
                alt=""
                width={360}
                height={260}
                className="sakura-branch-hero canto-amb-is-branch canto-ornament-hue-target"
              />
              {/* Continuous ambient drifting sakura petals */}
              <span className="canto-amb-petal canto-amb-petal-1" style={{ top: "48px", right: "44px" }} />
              <span className="canto-amb-petal canto-amb-petal-2" style={{ top: "64px", right: "72px" }} />
              <span className="canto-amb-petal canto-amb-petal-3" style={{ top: "54px", right: "98px" }} />
              <span className="canto-amb-petal canto-amb-petal-4" style={{ top: "76px", right: "56px" }} />
            </>
          )}
        </div>
      )}

      {/* Layer 2: Safe-Padded Scroll Stream Viewport */}
      <div
        className={`sakura-content ${!showFrame ? "sakura-content-frameless" : ""}`}
        data-sakura-layer="stream-viewport"
      >
        {pinnedSuperChats.length > 0 && (
          <div className="sakura-pinned-bar" data-sakura-pinned="true">
            {pinnedSuperChats.map((sc) => (
              <div key={sc.scId} className="sakura-pinned-pill">
                <span style={{ color: "#fde68a" }}>❀</span>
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
              top: "82px",
              zIndex: 45,
              pointerEvents: "none",
              display: "flex",
              justifyContent: "center",
            }}
          >
            <div
              style={{
                padding: "4px 14px",
                borderRadius: "3px",
                background: "rgba(136, 19, 55, 0.95)",
                border: "1px solid #fde68a",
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
          className="sakura-stream"
          innerClassName="sakura-stream-inner"
          dataAttrs={{ "data-sakura-stream": "true" }}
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
              <SakuraEventRouter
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
          <div className="sakura-status-footer" data-sakura-activity="true">
            {latestActivity && (
              <div className="sakura-welcome-pill" data-canto-welcome-pill="true">
                <span style={{ color: "#fde68a", flexShrink: 0 }}>❀</span>
                <OverflowAutoScroller axis="x" className="min-w-0 flex-1">
                  <span>{latestActivity.text}</span>
                </OverflowAutoScroller>
              </div>
            )}
            {onlineText && (
              <span className="sakura-online-pill" data-canto-online-pill="true">
                <span style={{ color: "#fde68a", flexShrink: 0 }}>❖</span>
                <span>{onlineText}</span>
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

interface SakuraEventRouterProps {
  event: DanmakuEvent;
  isLatest: boolean;
  shouldAnimate: boolean;
  settings: ThemeRendererProps["settings"];
}

const SakuraEventRouter: React.FC<SakuraEventRouterProps> = React.memo(
  ({ event, isLatest, shouldAnimate, settings }) => {
    const enterCls = shouldAnimate ? "sakura-enter" : "";

    switch (event.kind) {
      case "chat":
        return (
          <SakuraPoetrySlip
            event={event}
            isLatest={isLatest}
            enterCls={enterCls}
            settings={settings}
          />
        );
      case "super_chat":
        return <SakuraBrocadeEdict event={event} enterCls={enterCls} />;
      case "guard":
        return <SakuraMoonWindowMedallion event={event} enterCls={enterCls} />;
      case "blind_box":
        return <SakuraLacquerBoxReveal event={event} enterCls={enterCls} />;
      case "gift":
        return <SakuraBlossomTribute event={event} enterCls={enterCls} settings={settings} />;
      case "red_pocket":
        return <SakuraLuckyEnvelope event={event} enterCls={enterCls} />;
      case "entry_effect":
        return (
          <div className={`sakura-entry-banner ${enterCls}`} data-event-kind="entry_effect">
            ❀ {event.copyWriting.replace(/<%|%>/g, "")}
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
          <div className={`sakura-free-whisper ${enterCls}`} data-event-kind={event.kind}>
            <Flower2 size={12} color="#fda4af" />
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
              borderRadius: "3px",
              background: "rgba(56, 14, 34, 0.92)",
              border: "1px solid rgba(253, 164, 175, 0.45)",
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
SakuraEventRouter.displayName = "SakuraEventRouter";

const SakuraPoetrySlip: React.FC<{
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
    ? "#be123c"
    : isAdmiral
      ? "#d946ef"
      : isCaptain
        ? "#38bdf8"
        : showMedal
          ? "#fda4af"
          : "#be123c";

  const sealChar = isGovernor
    ? "御"
    : privilege?.kind === "douyin_vip"
      ? user.douyinVip === "yearly"
        ? "年"
        : "Ｖ"
      : isAdmiral
        ? "提"
        : isCaptain
          ? "舰"
          : isOwner
            ? "主"
            : isMod
              ? "管"
              : showMedal
                ? "樱"
                : "客";

  const sealBg = isGovernor
    ? "#be123c"
    : isAdmiral
      ? "#86198f"
      : isCaptain
        ? "#0369a1"
        : "#9f1239";

  const authorType = isOwner ? "owner" : isMod ? "moderator" : privilege ? "member" : "normal";
  const isCardTransparent = settings.cardBgOpacity <= 0.35;
  const govLightPaper = isGovernor && !isCardTransparent;
  const defaultNameColor = govLightPaper ? "#7f1d1d" : "#fde68a";
  const userNameColor =
    settings.respectUserNameColor && user.nameColor
      ? ensureReadableForeground(user.nameColor, govLightPaper, defaultNameColor)
      : defaultNameColor;

  return (
    <article
      className={`sakura-slip-row ${enterCls}`}
      data-event-kind="chat"
      data-sakura-component="SakuraPoetrySlip"
      data-author-type={authorType}
      data-guard-level={user.guardLevel}
      data-medal-level={user.fanMedal?.level ?? 0}
    >
      <div className="sakura-slip-wrap">
        <div
          className={`sakura-slip-card ${isGovernor ? "sakura-slip-governor" : isLatest ? "sakura-slip-latest" : ""}`}
          style={{ ["--sk-slip-accent" as string]: slipAccent }}
        >
          {isGovernor && !isCardTransparent && (
            <AssetSlot
              src="./danmaku-assets/sakura/sakura-gold-dust.svg"
              alt=""
              className="sakura-foil-bg"
              style={{ opacity: 0.45 }}
            />
          )}

          {settings.avatarMode === "always" || (settings.avatarMode === "theme" && settings.showAvatar && Boolean(user.avatarUrl)) ? (
            <Avatar
              avatarUrl={user.avatarUrl}
              name={user.name}
              sizePx={settings.avatarSizePx}
              ringColor={isGovernor ? "#b91c1c" : "#fde68a"}
            />
          ) : settings.avatarMode !== "hidden" ? (
            <span
              className="sakura-seal-stamp"
              aria-hidden="true"
              style={{ background: sealBg, color: isGovernor ? "#fef3c7" : "#fff7f2" }}
            >
              {sealChar}
            </span>
          ) : null}

          <div style={{ flex: 1, minWidth: 0, position: "relative", zIndex: 2 }}>
            <div className="sakura-slip-head">
              <span
                className="sakura-name"
                style={{ color: userNameColor }}
              >
                {user.name}
              </span>

              {settings.showPlatformBadge && (
                <span
                  className="sakura-tag"
                  style={
                    isDouyin
                      ? { background: "rgba(8, 47, 73, 0.94)", border: "1px solid #22d3ee", color: "#a5f3fc" }
                      : { background: "rgba(136, 19, 55, 0.92)", border: "1px solid #fda4af", color: "#ffe4e6" }
                  }
                >
                  {getPlatformChipLabel(user.platform)}
                </span>
              )}
              {isOwner && (
                <span className="sakura-tag" style={{ background: "#fde68a", color: "#4c0519" }}>
                  主播
                </span>
              )}
              {isMod && (
                <span
                  className="sakura-tag"
                  style={{ background: "rgba(12, 42, 68, 0.94)", border: "1px solid #7dd3fc", color: "#e0f2fe" }}
                >
                  房管
                </span>
              )}
              {privilege && (
                <span
                  className="sakura-tag"
                  style={{
                    background: isGovernor
                      ? "#be123c"
                      : isAdmiral
                        ? "rgba(134, 25, 143, 0.95)"
                        : "rgba(3, 105, 161, 0.95)",
                    border: `1px solid ${isGovernor ? "#fde68a" : slipAccent}`,
                    color: isGovernor ? "#fef3c7" : "#ffffff",
                  }}
                >
                  {privilege.icon} {privilege.label}
                </span>
              )}
              {showMedal && user.fanMedal && (
                <span className="sakura-medal" style={{ opacity: user.fanMedal.isLighted ? 1 : 0.65 }}>
                  <span style={{ padding: "0 5px" }}>{user.fanMedal.name}</span>
                  <span
                    style={{
                      padding: "0 5px",
                      background: "rgba(225, 29, 72, 0.42)",
                      fontFamily: "ui-monospace, monospace",
                    }}
                  >
                    {user.fanMedal.level}
                  </span>
                </span>
              )}
              {showDouyinHonor && (
                <span
                  className="sakura-tag"
                  style={{
                    background: "rgba(120, 53, 15, 0.84)",
                    border: "1px solid rgba(253, 230, 138, 0.6)",
                    color: "#fef3c7",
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
                  color: govLightPaper ? "#9f1239" : "#fda4af",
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
                className={`sakura-body-text ${govLightPaper ? "sakura-body-governor" : "canto-cjk-outline"}`}
                style={{
                  fontWeight: isGovernor ? 700 : settings.fontWeight,
                  letterSpacing: `${settings.letterSpacing}px`,
                  lineHeight: settings.lineHeight,
                  color: isGovernor && !govLightPaper ? "#fff7f2" : undefined,
                  marginTop: event.sticker ? "4px" : undefined,
                }}
              >
                <RichText segments={event.segments} freezeDynamic={settings.freezeDynamicStickers} />
              </div>
            )}

            {settings.showTimestamp && (
              <div
                className="sakura-time"
                style={{ color: govLightPaper ? "rgba(127, 29, 29, 0.68)" : undefined }}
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
SakuraPoetrySlip.displayName = "SakuraPoetrySlip";

const SakuraBrocadeEdict: React.FC<{ event: SuperChatEvent; enterCls: string }> = React.memo(({ event, enterCls }) => (
  <article
    className={`sakura-brocade-sc ${enterCls}`}
    data-event-kind="super_chat"
    data-sakura-component="SakuraBrocadeEdict"
    data-price-level={event.money.priceLevel ?? 2}
    style={{ fontSize: `calc(1em * var(--canto-gift-scale, 1))` }}
  >
    <AssetSlot
      src="./danmaku-assets/sakura/sakura-gold-dust.svg"
      alt=""
      className="sakura-foil-bg"
    />
    <div style={{ position: "relative", zIndex: 2 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px", minWidth: 0 }}>
          <span className="sakura-chop-mini" style={{ width: "16px", height: "16px", fontSize: "10px" }}>笺</span>
          <span style={{ fontWeight: 800, color: "#fef3c7", overflowWrap: "anywhere" }}>
            {event.user.name}
          </span>
          <span style={{ fontSize: `max(11px, calc(0.76em * var(--canto-meta-scale, 1)))`, color: "#fecdd3", fontFamily: "ui-monospace, monospace", flexShrink: 0 }}>
            {event.durationSecs}s
          </span>
        </div>
        <AmountLabel money={event.money} prefix="朱印 SC " className="sakura-seal-amount sakura-amount-gold" />
      </div>
      <div
        className="canto-cjk-outline"
        style={{ marginTop: "6px", fontFamily: "Songti SC, Georgia, serif", lineHeight: 1.5, color: "#fff7f2", overflowWrap: "anywhere" }}
      >
        {event.message}
      </div>
    </div>
  </article>
));
SakuraBrocadeEdict.displayName = "SakuraBrocadeEdict";

const SakuraMoonWindowMedallion: React.FC<{ event: GuardEvent; enterCls: string }> = React.memo(({ event, enterCls }) => {
  const accent =
    event.guardLevel === 1 ? "#fde68a" : event.guardLevel === 2 ? "#f9a8d4" : "#bae6fd";

  return (
    <article
      className={`sakura-moon-guard ${enterCls}`}
      data-event-kind="guard"
      data-sakura-component="SakuraMoonWindowMedallion"
      data-guard-level={event.guardLevel}
      style={{
        ["--sk-guard-accent" as string]: accent,
        fontSize: `calc(1em * var(--canto-gift-scale, 1))`,
      }}
    >
      <div className="sakura-moon-stage" aria-hidden="true">
        <AssetSlot
          src="./danmaku-assets/sakura/sakura-moon-lattice.svg"
          alt=""
          className="sakura-lattice-bg"
        />
        <AssetSlot
          src="./danmaku-assets/sakura/sakura-fan-crest.png"
          alt=""
          width={300}
          height={257}
          className="sakura-fan-img"
        />
      </div>
      <div
        className="canto-cjk-outline"
        style={{
          fontSize: `max(11px, calc(0.78em * var(--canto-meta-scale, 1)))`,
          fontFamily: "Songti SC, Georgia, serif",
          fontWeight: 800,
          letterSpacing: "0.22em",
          color: accent,
          padding: "2px 12px",
          borderRadius: "2px",
          background: "rgba(56, 12, 32, 0.94)",
          border: `1px solid ${accent}66`,
        }}
      >
        ❀ 花笺雅集 · {event.guardName} ❀
      </div>
      <div className="sakura-guard-ribbon">
        <span>{event.user.name}</span>
        <span style={{ opacity: 0.88 }}>执扇登堂 {event.num}{event.unit}</span>
        <AmountLabel
          money={event.money}
          style={{
            padding: "1px 8px",
            borderRadius: "2px",
            background: accent,
            color: "#3b0a18",
            fontWeight: 900,
            fontSize: "0.86em",
            fontFamily: "ui-monospace, monospace",
          }}
        />
      </div>
    </article>
  );
});
SakuraMoonWindowMedallion.displayName = "SakuraMoonWindowMedallion";

const SakuraLacquerBoxReveal: React.FC<{ event: BlindBoxEvent; enterCls: string }> = React.memo(({ event, enterCls }) => (
  <article
    className={`sakura-lacquer-box ${enterCls}`}
    data-event-kind="blind_box"
    data-sakura-component="SakuraLacquerBoxReveal"
    style={{ fontSize: `calc(1em * var(--canto-gift-scale, 1))` }}
  >
    <AssetSlot
      src="./danmaku-assets/sakura/sakura-gold-dust.svg"
      alt=""
      className="sakura-foil-bg"
      style={{ opacity: 0.6 }}
    />
    <div style={{ position: "relative", zIndex: 2 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", fontSize: `max(11px, calc(0.8em * var(--canto-meta-scale, 1)))` }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: "5px", color: "#fde68a", fontWeight: 800 }}>
          <Sparkles size={13} /> 莳绘漆盒 · {event.boxName}
        </span>
        <AmountLabel money={event.money} className="sakura-seal-amount sakura-amount-blush" />
      </div>
      <div className="canto-cjk-outline" style={{ marginTop: "5px", color: "#fff7f2", lineHeight: 1.4 }}>
        {event.user.name} 启盒得珍 <strong style={{ color: "#fde68a" }}>{event.revealedGiftName} ×{event.revealedNum}</strong>
      </div>
      {event.sourceCapabilities.hasBlindLedger && event.ledger && (
        <div className="sakura-ledger-strip">
          {event.ledger.paidText && <span className="sakura-ledger-chip">{event.ledger.paidText}</span>}
          {event.ledger.unboxedValueText && <span className="sakura-ledger-chip">{event.ledger.unboxedValueText}</span>}
          {event.ledger.netProfitText && (
            <span
              className={`sakura-ledger-chip ${event.ledger.isProfitPositive ? "sakura-ledger-profit" : "sakura-ledger-loss"}`}
            >
              {event.ledger.netProfitText}
            </span>
          )}
        </div>
      )}
    </div>
  </article>
));
SakuraLacquerBoxReveal.displayName = "SakuraLacquerBoxReveal";

const SakuraBlossomTribute: React.FC<{
  event: GiftItemEvent;
  enterCls: string;
  settings: ThemeRendererProps["settings"];
}> = React.memo(({ event, enterCls, settings }) => {
  if (event.money.status === "free") {
    return (
      <div className={`sakura-free-whisper ${enterCls}`} data-event-kind="gift" data-sakura-component="SakuraFreeWhisper">
        <Flower2 size={12} color="#fda4af" />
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
      className={`sakura-paid-tribute ${enterCls}`}
      data-event-kind="gift"
      data-sakura-component="SakuraBlossomTribute"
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
            filter: "drop-shadow(0 0 8px rgba(253, 230, 138, 0.42))",
          }}
        />
      ) : (
        <Gift size={18} color="#fde68a" style={{ flexShrink: 0 }} />
      )}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: "0.84em", color: "#fbcfe8", fontWeight: 700 }}>❀ {event.user.name}</div>
        <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap", color: "#fff7f2", fontWeight: 800 }}>
          <span>{event.action} {event.giftName}</span>
          <span
            key={event.comboPulseSeq}
            style={{
              padding: "0 7px",
              borderRadius: "2px",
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
      <AmountLabel money={event.money} showTrustSuffix className="sakura-seal-amount sakura-amount-blush" />
    </article>
  );
});
SakuraBlossomTribute.displayName = "SakuraBlossomTribute";

const SakuraLuckyEnvelope: React.FC<{ event: RedPocketEvent; enterCls: string }> = React.memo(({ event, enterCls }) => (
  <article
    className={`sakura-lantern-pocket ${enterCls}`}
    data-event-kind="red_pocket"
    data-sakura-component="SakuraLuckyEnvelope"
    style={{ fontSize: `calc(1em * var(--canto-gift-scale, 1))` }}
  >
    <AssetSlot
      src="./danmaku-assets/sakura/sakura-lantern-charm.png"
      alt=""
      width={101}
      height={260}
      className="sakura-lantern-img"
    />
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px" }}>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontWeight: 800, color: "#fef3c7", overflowWrap: "anywhere" }}>
          {event.user.name} · {event.pocketName}
        </div>
        <div style={{ marginTop: "2px", fontSize: `max(11px, calc(0.78em * var(--canto-meta-scale, 1)))`, color: "#fecdd3" }}>
          朱灯锦囊祈福 · {event.count} 份 · {event.phase === "start" ? "开抢中" : "预告"}
        </div>
      </div>
      <AmountLabel
        money={event.money}
        showTrustSuffix
        style={{
          padding: "2px 9px",
          borderRadius: "2px",
          background: "linear-gradient(90deg, #b91c1c, #e11d48)",
          border: "1px solid #fde68a",
          color: "#fef3c7",
          fontWeight: 900,
          fontSize: "0.84em",
          fontFamily: "ui-monospace, monospace",
          flexShrink: 0,
        }}
      />
    </div>
  </article>
));
SakuraLuckyEnvelope.displayName = "SakuraLuckyEnvelope";
