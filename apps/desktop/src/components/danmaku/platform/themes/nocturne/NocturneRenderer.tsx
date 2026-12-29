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
import "./nocturne.css";

function fmtTime(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export const NocturneRenderer: React.FC<ThemeRendererProps> = ({
  streamEvents,
  pinnedSuperChats,
  latestActivity,
  roomMeta,
  settings,
  auditionFlash,
  isEventFresh,
}) => {
  const showFrame = settings.showStageFrame && settings.frameOpacity > 0.01;
  const headerLabel = settings.stageTitle.trim() || "NOCTURNE · OPERA";
  const onlineText = settings.showOnlineCount
    ? formatRoomOnlineLabel(roomMeta)
    : null;

  return (
    <div
      className="nocturne-stage"
      data-nocturne-root="true"
      style={{
        ["--noc-surface-opacity" as string]: String(settings.surfaceOpacity),
      }}
    >
      {/* Layer 0: Velvet Damask Interior Backdrop (0% = Pure Transparent Interior) */}
      {settings.surfaceOpacity > 0.01 && (
        <div className="nocturne-velvet-bg" aria-hidden="true" data-nocturne-layer="velvet-backdrop" />
      )}

      {/* Layer 1: Independent Gothic Opera Sculpted Outer Frame & Hybrid Art Assets */}
      {showFrame && (
        <div
          className="nocturne-frame-layer"
          aria-hidden="true"
          data-nocturne-layer="opera-frame"
          style={{ opacity: settings.frameOpacity }}
        >
          <div className="nocturne-rail-outer" />
          <div className="nocturne-rail-inner" />

          {settings.showOrnaments && (
            <>
              <div className="nocturne-crown-wrap canto-amb-is-crown">
                <AssetSlot
                  src="./danmaku-assets/nocturne/opera-crown.png"
                  alt=""
                  width={560}
                  height={222}
                  className="nocturne-crown-img canto-ornament-hue-target"
                />
              </div>

              <AssetSlot src="./danmaku-assets/nocturne/corner-filigree.png" width={280} height={278} className="nocturne-corner nocturne-corner-tl canto-ornament-hue-target" />
              <AssetSlot src="./danmaku-assets/nocturne/corner-filigree.png" width={280} height={278} className="nocturne-corner nocturne-corner-tr canto-ornament-hue-target" />
              <AssetSlot src="./danmaku-assets/nocturne/corner-filigree.png" width={280} height={278} className="nocturne-corner nocturne-corner-bl canto-ornament-hue-target" />
              <AssetSlot src="./danmaku-assets/nocturne/corner-filigree.png" width={280} height={278} className="nocturne-corner nocturne-corner-br canto-ornament-hue-target" />

              <div className="nocturne-side-pins">
                <span>×</span>
                <span>×</span>
                <span>×</span>
              </div>

              <AssetSlot
                src="./danmaku-assets/nocturne/treble-clef-staff.svg"
                alt=""
                className="nocturne-bottom-staff canto-ornament-hue-target"
              />

              {/* Continuous ambient drifting musical notes along the lower staff */}
              <span className="canto-amb-note canto-amb-note-1" style={{ left: "34%", bottom: "42px" }}>♪</span>
              <span className="canto-amb-note canto-amb-note-2" style={{ left: "58%", bottom: "46px" }}>♫</span>
              <span className="canto-amb-note canto-amb-note-3" style={{ left: "74%", bottom: "40px" }}>♩</span>
            </>
          )}

          {settings.showStageHeader && (
            <div className="nocturne-stage-plaque">
              <span style={{ color: "var(--couture-accent, #c026d3)" }}>♪</span>
              <span>{headerLabel}</span>
            </div>
          )}
        </div>
      )}

      {/* Layer 2: Safe-Padded Opera Stream Content */}
      <div
        className="nocturne-content"
        data-nocturne-layer="stream-viewport"
        style={!showFrame ? { padding: "14px 16px 14px 16px" } : undefined}
      >
        {pinnedSuperChats.length > 0 && (
          <div className="nocturne-pinned-bar" data-nocturne-pinned="true">
            {pinnedSuperChats.map((sc) => (
              <div key={sc.scId} className="nocturne-pinned-chip">
                <span style={{ color: "#fde68a" }}>✦</span>
                <AmountLabel money={sc.money} style={{ color: "#fde68a", fontFamily: "ui-monospace, monospace" }} />
                <span style={{ overflowWrap: "anywhere" }}>
                  {sc.user.name}
                </span>
                <span style={{ opacity: 0.84, fontSize: "11px", fontFamily: "ui-monospace, monospace", flexShrink: 0 }}>
                  {sc.remainingSecs}s
                </span>
                <span
                  className="nocturne-pinned-progress"
                  style={{ width: `${Math.round(sc.progressRatio * 100)}%` }}
                />
              </div>
            ))}
          </div>
        )}

        {auditionFlash && (
          <div
            style={{
              position: "absolute",
              left: "24px",
              right: "24px",
              top: showFrame ? "92px" : "12px",
              zIndex: 45,
              pointerEvents: "none",
              textAlign: "center",
              padding: "4px 12px",
              borderRadius: "999px",
              background: "rgba(217, 70, 239, 0.92)",
              border: "1px solid #fde68a",
              color: "#ffffff",
              fontSize: "11px",
              fontWeight: 700,
              boxShadow: "0 4px 14px rgba(0, 0, 0, 0.45)",
            }}
          >
            {auditionFlash}
          </div>
        )}

        <BottomPinnedScrollFeed
          className="nocturne-stream"
          innerClassName="nocturne-stream-inner"
          dataAttrs={{ "data-nocturne-feed": "true" }}
          gap="var(--canto-message-gap, 9px)"
          topPadPx={10}
          bottomPadPx={14}
          sidePadLeftPx={4}
          sidePadRightPx={8}
          depsKey={`${streamEvents.length}:${settings.fontScale}:${settings.bodyFontScale}:${settings.bubbleWidthMode}:${settings.bubbleWidthPct}:${settings.messageGapPx}`}
        >
          {streamEvents.map((ev, idx) => (
            <NocturneEventNode
              key={ev.eventId}
              event={ev}
              isLatest={settings.highlightLatest && idx === streamEvents.length - 1}
              isFresh={isEventFresh ? isEventFresh(ev.eventId) : false}
              settings={settings}
            />
          ))}
        </BottomPinnedScrollFeed>

        {(latestActivity || onlineText) && (
          <div className="nocturne-activity-bar" data-nocturne-activity="true">
            {latestActivity && (
              <span className="nocturne-activity-pill" data-canto-welcome-pill="true">
                <span style={{ color: "var(--couture-accent, #e879f9)", flexShrink: 0 }}>✦</span>
                <OverflowAutoScroller axis="x" className="min-w-0 flex-1">
                  <span>{latestActivity.text}</span>
                </OverflowAutoScroller>
              </span>
            )}
            {onlineText && (
              <span className="nocturne-room-pill-inline" data-canto-online-pill="true">
                <span style={{ color: "var(--couture-accent, #e879f9)", flexShrink: 0 }}>●</span>
                <span>{onlineText}</span>
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

interface EventNodeProps {
  event: DanmakuEvent;
  isLatest: boolean;
  isFresh: boolean;
  settings: ThemeRendererProps["settings"];
}

const NocturneEventNode: React.FC<EventNodeProps> = React.memo(({ event, isLatest, isFresh, settings }) => {
  const enterCls = isFresh && settings.motionEnabled ? "nocturne-enter" : "";
  switch (event.kind) {
    case "chat":
      return <NocturneOperaPlaque event={event} isLatest={isLatest} enterCls={enterCls} settings={settings} />;
    case "super_chat":
      return <NocturneWaxLetter event={event} enterCls={enterCls} />;
    case "guard":
      return <NocturneRoyalCrest event={event} enterCls={enterCls} />;
    case "blind_box":
      return <NocturneCurtainReveal event={event} enterCls={enterCls} />;
    case "gift":
      return <NocturneEncoreGift event={event} enterCls={enterCls} settings={settings} />;
    case "red_pocket":
      return <NocturneCrimsonPocket event={event} enterCls={enterCls} />;
    case "entry_effect":
      return (
        <div
          className={`nocturne-entry-effect ${enterCls}`}
          data-event-kind="entry_effect"
          data-guard-level={event.privilegeLevel}
        >
          ✦ {event.copyWriting.replace(/<%|%>/g, "")} ✦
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
        <div className={`nocturne-free-gift ${enterCls}`} data-event-kind={event.kind}>
          <span style={{ color: "#e879f9" }}>✦</span>
          <span>{msg}</span>
        </div>
      );
    }
    case "system_notice":
      return (
        <div className={`nocturne-system-notice ${enterCls}`} data-event-kind="system_notice">
          ♪ 剧场广播：{event.message}
        </div>
      );
    default:
      return null;
  }
});
NocturneEventNode.displayName = "NocturneEventNode";

const NocturneOperaPlaque: React.FC<{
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

  const strokeColor = isGovernor
    ? "#c084fc"
    : isLatest
      ? "#e879f9"
      : emphasis === "admiral"
        ? "#d946ef"
        : emphasis === "captain"
          ? "#38bdf8"
          : emphasis === "fan"
            ? "rgba(232, 121, 249, 0.72)"
            : "rgba(232, 121, 249, 0.44)";

  const pillStyle: React.CSSProperties = isGovernor
    ? { background: "#160a2a", color: "#ffffff", borderColor: "#e879f9" }
    : isOwner
      ? { background: "linear-gradient(90deg, #fde68a, #f59e0b)", color: "#1c0d04", borderColor: "#fffbeb" }
      : emphasis === "admiral"
        ? { background: "linear-gradient(90deg, #e879f9, #c084fc)", color: "#160a2a" }
        : emphasis === "captain"
          ? { background: "linear-gradient(90deg, #38bdf8, #7dd3fc)", color: "#0b192e" }
          : emphasis === "fan"
            ? { background: "#d946ef", color: "#ffffff" }
            : { background: "#e2e8f0", color: "#160a2a" };

  const authorType = isOwner ? "owner" : isMod ? "moderator" : privilege ? "member" : "normal";
  const showBow = settings.showOrnaments && (emphasis !== "normal" || isOwner || isMod || isLatest);
  const renderAvatar = settings.avatarMode === "always" || (settings.avatarMode === "theme" && settings.showAvatar);
  const avatarPx = settings.avatarSizePx;
  const pillIsLight = !isGovernor && emphasis !== "fan";
  const customNameColor =
    settings.respectUserNameColor && user.nameColor
      ? ensureReadableForeground(
          user.nameColor,
          pillIsLight,
          pillIsLight ? "#160a2a" : "#ffffff",
        )
      : undefined;
  const governorTransparent = isGovernor && settings.cardBgOpacity <= 0.35;

  return (
    <article
      className={`nocturne-chat-row ${enterCls}`}
      data-event-kind="chat"
      data-nocturne-component="NocturneOperaPlaque"
      data-author-type={authorType}
      data-guard-level={user.guardLevel}
      data-medal-level={user.fanMedal?.level ?? 0}
    >
      {showBow && (
        <AssetSlot
          src="./danmaku-assets/nocturne/satin-bow.png"
          alt=""
          width={202}
          height={219}
          className="nocturne-bow-ornament"
        />
      )}

      <div
        className={`nocturne-plaque-backdrop nocturne-plaque-${emphasis}`}
        style={{ opacity: settings.cardBgOpacity }}
        aria-hidden="true"
      >
        <svg viewBox="0 0 400 72" preserveAspectRatio="none" style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }}>
          <polygon
            points="10,1 390,1 399,10 399,62 390,71 10,71 1,62 1,10"
            fill="none"
            stroke={strokeColor}
            strokeWidth={isGovernor || isLatest ? "2" : "1.35"}
            vectorEffect="non-scaling-stroke"
          />
          <polygon
            points="13,4.5 387,4.5 395.5,13 395.5,59 387,67.5 13,67.5 4.5,59 4.5,13"
            fill="none"
            stroke={isGovernor ? "#a855f7" : "#f5d0fe"}
            strokeOpacity={isGovernor ? "0.42" : "0.22"}
            strokeWidth="0.9"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        {isGovernor && (
          <>
            <svg viewBox="0 0 40 60" style={{ position: "absolute", left: "26px", top: "50%", transform: "translateY(-50%)", height: "54px", opacity: 0.16 }}>
              <path d="M18 4 C22 4 24 8 22 14 C20 20 11 23 11 31 C11 37 16 40 21 39 C26 38 28 33 26 28 C24 24 19 23 16 26 C14 28 14 32 17 34 M19 2 L16 48 C15.5 52 12.5 53 10.5 51.5" fill="none" stroke="#312e81" strokeWidth="2.6" strokeLinecap="round" />
            </svg>
            <div className="nocturne-governor-sheen" />
          </>
        )}
      </div>

      <div className="nocturne-chat-fg">
        <div className="nocturne-identity-col">
          <div
            className="nocturne-name-pill"
            style={{
              ...pillStyle,
              fontSize: `calc(0.84em * var(--canto-name-scale, 1))`,
            }}
          >
            {renderAvatar && (
              <Avatar
                name={user.name}
                avatarUrl={user.avatarUrl}
                sizePx={avatarPx}
                ringColor={isGovernor ? "#fbbf24" : undefined}
              />
            )}
            {isGovernor && <span style={{ color: "#fbbf24" }}>♛</span>}
            <span
              className="nocturne-name-text"
              style={customNameColor ? { color: customNameColor } : undefined}
            >
              {user.name}
            </span>
          </div>

          {(settings.showPlatformBadge || isOwner || isMod || privilege || showMedal || showDouyinHonor) && (
            <div className="nocturne-badges-row">
              {settings.showPlatformBadge && (
                <span
                  className="nocturne-tag"
                  style={
                    isDouyin
                      ? { background: "rgba(8, 47, 73, 0.94)", color: "#a5f3fc", border: "1px solid #22d3ee" }
                      : { background: "rgba(136, 19, 55, 0.92)", color: "#ffe4e6", border: "1px solid #fb7185" }
                  }
                >
                  {getPlatformChipLabel(user.platform)}
                </span>
              )}
              {isOwner && (
                <span className="nocturne-tag" style={{ background: "#f59e0b", color: "#1c0d04" }}>
                  主播
                </span>
              )}
              {isMod && (
                <span
                  className="nocturne-tag"
                  style={{
                    background: isGovernor ? "#e0f2fe" : "rgba(12, 42, 68, 0.94)",
                    color: isGovernor ? "#0369a1" : "#bae6fd",
                    border: "1px solid rgba(56, 189, 248, 0.65)",
                  }}
                >
                  房管
                </span>
              )}
              {privilege && (
                <span
                  className="nocturne-tag"
                  style={
                    privilege.tier === "governor"
                      ? { background: "linear-gradient(90deg, #fde68a, #fbbf24)", color: "#1c0d04", border: "1px solid #d97706" }
                      : privilege.tier === "admiral"
                        ? { background: "rgba(147, 51, 234, 0.88)", color: "#ffffff", border: "1px solid #e879f9" }
                        : { background: "rgba(2, 132, 199, 0.88)", color: "#ffffff", border: "1px solid #7dd3fc" }
                  }
                >
                  {privilege.icon} {privilege.label}
                </span>
              )}
              {showMedal && user.fanMedal && (
                <span
                  className={`nocturne-medal ${isGovernor ? "nocturne-medal-light" : ""}`}
                  style={{ opacity: user.fanMedal.isLighted ? 1 : 0.62 }}
                >
                  <span style={{ padding: "0 4px" }}>{user.fanMedal.name}</span>
                  <span className="nocturne-medal-lvl">{user.fanMedal.level}</span>
                </span>
              )}
              {showDouyinHonor && (
                <span
                  className="nocturne-tag"
                  style={{
                    background: "rgba(120, 53, 15, 0.84)",
                    color: "#fde68a",
                    border: "1px solid rgba(251, 191, 36, 0.55)",
                    fontFamily: "ui-monospace, monospace",
                  }}
                >
                  荣誉 Lv.{user.wealthLevel}
                </span>
              )}
            </div>
          )}
        </div>

        <div className="nocturne-body-col">
          {event.replyTo && (
            <div
              className="nocturne-reply-quote"
              style={{ color: isGovernor ? "#7e22ce" : "#e9d5ff" }}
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
              className={`nocturne-body-text ${isGovernor && !governorTransparent ? "nocturne-body-text-governor" : ""}`}
              style={{
                fontSize: `calc(1em * var(--canto-body-scale, 1))`,
                fontWeight: isGovernor ? 700 : settings.fontWeight,
                letterSpacing: `${settings.letterSpacing}px`,
                lineHeight: settings.lineHeight,
                marginTop: event.sticker ? "4px" : undefined,
              }}
            >
              <RichText
                segments={event.segments}
                freezeDynamic={settings.freezeDynamicStickers}
              />
            </div>
          )}
        </div>

        {settings.showTimestamp && (
          <time
            className="nocturne-time"
            style={{
              color: isGovernor ? "rgba(49, 46, 129, 0.72)" : undefined,
              fontSize: `max(11px, calc(0.74em * var(--canto-meta-scale, 1)))`,
            }}
          >
            {fmtTime(event.timestampMs)}
          </time>
        )}
      </div>
    </article>
  );
});
NocturneOperaPlaque.displayName = "NocturneOperaPlaque";

const NocturneWaxLetter: React.FC<{ event: SuperChatEvent; enterCls: string }> = React.memo(({ event, enterCls }) => (
  <article
    className={`nocturne-wax-letter ${enterCls}`}
    data-event-kind="super_chat"
    data-nocturne-component="NocturneWaxLetter"
    data-price-level={event.money.priceLevel ?? 2}
    style={{ fontSize: `calc(1em * var(--canto-gift-scale, 1))` }}
  >
    <AssetSlot
      src="./danmaku-assets/nocturne/wax-seal.png"
      alt=""
      width={220}
      height={220}
      className="nocturne-wax-seal-img"
    />
    <header className="nocturne-letter-flap">
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px", minWidth: 0 }}>
        <span style={{ fontSize: `max(11px, calc(0.76em * var(--canto-meta-scale, 1)))`, fontWeight: 800, letterSpacing: "0.12em", color: "#fde68a", flexShrink: 0 }}>
          OPERA LETTER
        </span>
        <span style={{ fontWeight: 800, color: "#ffffff", overflowWrap: "anywhere" }}>
          {event.user.name}
        </span>
        <span style={{ fontSize: `max(11px, calc(0.76em * var(--canto-meta-scale, 1)))`, color: "rgba(254, 243, 199, 0.84)", fontFamily: "ui-monospace, monospace", flexShrink: 0 }}>
          {event.durationSecs}s
        </span>
      </div>
      <AmountLabel
        money={event.money}
        prefix="SC "
        style={{
          padding: "2px 9px",
          borderRadius: "999px",
          background: "linear-gradient(90deg, #fde68a, #f59e0b)",
          color: "#1c0d04",
          fontWeight: 900,
          fontSize: "0.86em",
          fontFamily: "ui-monospace, monospace",
          flexShrink: 0,
        }}
      />
    </header>
    <div className="nocturne-letter-body">{event.message}</div>
  </article>
));
NocturneWaxLetter.displayName = "NocturneWaxLetter";

const NocturneRoyalCrest: React.FC<{ event: GuardEvent; enterCls: string }> = React.memo(({ event, enterCls }) => {
  const accent =
    event.guardLevel === 1 ? "#fbbf24" : event.guardLevel === 2 ? "#e879f9" : "#38bdf8";
  const glow =
    event.guardLevel === 1
      ? "rgba(251, 191, 36, 0.34)"
      : event.guardLevel === 2
        ? "rgba(232, 121, 249, 0.32)"
        : "rgba(56, 189, 248, 0.3)";

  return (
    <article
      className={`nocturne-royal-guard ${enterCls}`}
      data-event-kind="guard"
      data-nocturne-component="NocturneRoyalCrest"
      data-guard-level={event.guardLevel}
      style={{
        ["--guard-accent" as string]: accent,
        ["--guard-glow" as string]: glow,
        fontSize: `calc(1em * var(--canto-gift-scale, 1))`,
      }}
    >
      <AssetSlot src="./danmaku-assets/nocturne/guard-crest.svg" alt="" className="nocturne-guard-crest" />
      <div style={{ fontSize: `max(10.5px, calc(0.76em * var(--canto-meta-scale, 1)))`, fontWeight: 800, letterSpacing: "0.2em", color: accent }}>
        ✦ ROYAL BOX · {event.guardName}登舰共鸣 ✦
      </div>
      <div style={{ marginTop: "4px", display: "flex", alignItems: "center", justifyContent: "center", flexWrap: "wrap", gap: "8px" }}>
        <span style={{ fontWeight: 800, color: "#ffffff", fontSize: "1.02em" }}>{event.user.name}</span>
        <span style={{ color: "#e9d5ff" }}>
          开通 {event.num}{event.unit} {event.guardName}
        </span>
        <AmountLabel
          money={event.money}
          style={{
            padding: "1px 8px",
            borderRadius: "999px",
            background: accent,
            color: "#140924",
            fontWeight: 900,
            fontSize: "0.86em",
            fontFamily: "ui-monospace, monospace",
          }}
        />
      </div>
    </article>
  );
});
NocturneRoyalCrest.displayName = "NocturneRoyalCrest";

const NocturneCurtainReveal: React.FC<{ event: BlindBoxEvent; enterCls: string }> = React.memo(({ event, enterCls }) => (
  <article
    className={`nocturne-curtain-reveal ${enterCls}`}
    data-event-kind="blind_box"
    data-nocturne-component="NocturneCurtainReveal"
    style={{ fontSize: `calc(1em * var(--canto-gift-scale, 1))` }}
  >
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", fontSize: `max(11px, calc(0.8em * var(--canto-meta-scale, 1)))` }}>
      <span style={{ display: "inline-flex", alignItems: "center", gap: "5px", color: "#f5d0fe", fontWeight: 800 }}>
        <Sparkles size={13} /> 帷幕揭晓 · {event.boxName}
      </span>
      <AmountLabel
        money={event.money}
        style={{
          padding: "2px 9px",
          borderRadius: "999px",
          background: "linear-gradient(90deg, rgba(217, 70, 239, 0.88), rgba(168, 85, 247, 0.92))",
          border: "1px solid rgba(245, 208, 254, 0.55)",
          color: "#ffffff",
          fontWeight: 900,
          fontSize: "0.92em",
          fontFamily: "ui-monospace, monospace",
          flexShrink: 0,
        }}
      />
    </div>
    <div style={{ marginTop: "5px", minWidth: 0 }}>
      <div style={{ fontSize: "0.86em", color: "rgba(245, 243, 255, 0.84)" }}>
        {event.user.name} 开出剧场珍藏
      </div>
      <div style={{ fontSize: "1.08em", fontWeight: 900, color: "#fef3c7" }}>
        {event.revealedGiftName} <span style={{ color: "#e879f9" }}>×{event.revealedNum}</span>
      </div>
    </div>
    {event.sourceCapabilities.hasBlindLedger && event.ledger && (
      <div className="nocturne-ledger-strip">
        {event.ledger.paidText && (
          <span className="nocturne-ledger-chip">{event.ledger.paidText}</span>
        )}
        {event.ledger.unboxedValueText && (
          <span className="nocturne-ledger-chip">{event.ledger.unboxedValueText}</span>
        )}
        {event.ledger.netProfitText && (
          <span
            className={`nocturne-ledger-chip ${event.ledger.isProfitPositive ? "nocturne-ledger-profit" : "nocturne-ledger-loss"}`}
          >
            {event.ledger.netProfitText}
          </span>
        )}
      </div>
    )}
  </article>
));
NocturneCurtainReveal.displayName = "NocturneCurtainReveal";

const NocturneEncoreGift: React.FC<{
  event: GiftItemEvent;
  enterCls: string;
  settings: ThemeRendererProps["settings"];
}> = React.memo(({ event, enterCls, settings }) => {
  if (event.money.status === "free") {
    return (
      <div
        className={`nocturne-free-gift ${enterCls}`}
        data-event-kind="gift"
        data-nocturne-component="NocturneFreeWhisper"
      >
        <Gift size={13} style={{ color: "#e879f9", flexShrink: 0 }} />
        <span>
          <strong style={{ color: "#ffffff" }}>{event.user.name}</strong> {event.action}{" "}
          <strong style={{ color: "#f5d0fe" }}>{event.giftName} ×{event.num}</strong>
        </span>
        <AmountLabel
          money={event.money}
          style={{ fontSize: `max(11px, calc(0.78em * var(--canto-meta-scale, 1)))`, padding: "0 6px", borderRadius: "999px", background: "rgba(255,255,255,0.14)" }}
        />
      </div>
    );
  }

  return (
    <article
      className={`nocturne-paid-gift ${enterCls}`}
      data-event-kind="gift"
      data-nocturne-component="NocturneEncoreGift"
      style={{ fontSize: `calc(1em * var(--canto-gift-scale, 1))` }}
    >
      <div
        style={{
          width: "36px",
          height: "36px",
          borderRadius: "10px",
          display: "grid",
          placeItems: "center",
          background: "radial-gradient(circle, rgba(232, 121, 249, 0.36), rgba(24, 10, 42, 0.72))",
          border: "1px solid rgba(245, 208, 254, 0.55)",
          boxShadow: "0 0 10px rgba(217, 70, 239, 0.28)",
          flexShrink: 0,
          overflow: "hidden",
        }}
      >
        {event.giftWebpUrl || event.giftIconUrl ? (
          <img
            src={(!settings.freezeDynamicStickers && event.giftWebpUrl) || event.giftIconUrl || ""}
            alt=""
            style={{ width: "30px", height: "30px", objectFit: "contain" }}
          />
        ) : (
          <Gift size={16} color="#fde68a" />
        )}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: "0.82em", color: "#f5d0fe", fontWeight: 700 }}>
          ♪ 安可致谢 · {event.user.name}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap", fontWeight: 800, color: "#ffffff" }}>
          <span>{event.action} {event.giftName}</span>
          <span key={event.comboPulseSeq} className="nocturne-combo-pill">
            ×{event.num}
          </span>
        </div>
      </div>
      <AmountLabel
        money={event.money}
        showTrustSuffix
        style={{
          padding: "2px 8px",
          borderRadius: "999px",
          background: event.money.status === "confirmed" ? "#e879f9" : "rgba(255,255,255,0.16)",
          color: event.money.status === "confirmed" ? "#160a2a" : "#f5f3ff",
          fontWeight: 900,
          fontSize: "0.84em",
          fontFamily: "ui-monospace, monospace",
          flexShrink: 0,
        }}
      />
    </article>
  );
});
NocturneEncoreGift.displayName = "NocturneEncoreGift";

const NocturneCrimsonPocket: React.FC<{ event: RedPocketEvent; enterCls: string }> = React.memo(({ event, enterCls }) => (
  <article
    className={`nocturne-red-pocket ${enterCls}`}
    data-event-kind="red_pocket"
    data-nocturne-component="NocturneCrimsonPocket"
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
          background: "#e11d48",
          border: "1.5px solid #fde68a",
          color: "#fef3c7",
          fontFamily: "Georgia, Songti SC, serif",
          fontWeight: 900,
          flexShrink: 0,
        }}
      >
        福
      </span>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontWeight: 800, color: "#fff1f2", overflowWrap: "anywhere" }}>
          {event.user.name} 发起 {event.pocketName}
        </div>
        <div style={{ marginTop: "2px", fontSize: `max(11px, calc(0.78em * var(--canto-meta-scale, 1)))`, color: "#fecdd3" }}>
          {event.count} 份 · {event.phase === "start" ? "开抢中" : "预告"} · {event.durationSecs}s
        </div>
      </div>
    </div>
    <AmountLabel
      money={event.money}
      showTrustSuffix
      style={{
        padding: "3px 8px",
        borderRadius: "6px",
        background: "#e11d48",
        border: "1px solid rgba(253, 224, 71, 0.7)",
        color: "#ffffff",
        fontWeight: 900,
        fontSize: "0.82em",
        fontFamily: "ui-monospace, monospace",
        flexShrink: 0,
      }}
    />
  </article>
));
NocturneCrimsonPocket.displayName = "NocturneCrimsonPocket";
