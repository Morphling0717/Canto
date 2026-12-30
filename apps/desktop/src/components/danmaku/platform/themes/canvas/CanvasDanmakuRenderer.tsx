import React from "react";
import { Sparkles } from "lucide-react";
import {
  ExternalPackSceneLayers,
  getActiveExternalThemePack,
  hasCustomPackOrnaments,
  isExternalVariantFrameless,
  packReplacesNativeFrameBox,
  resolveExternalPackVariantId,
  resolveThemePackAssetUrl,
} from "../../../../theme/externalThemePacks";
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
  type MonetaryInfo,
  type RedPocketEvent,
  type SuperChatEvent,
} from "../../eventContract";
import { ensureReadableForeground } from "../../CoutureDanmakuKit";
import type { ThemeRendererProps } from "../../themeContract";
import { AmountLabel } from "../../primitives/AmountLabel";
import { Avatar } from "../../primitives/Avatar";
import { BottomPinnedScrollFeed } from "../../primitives/BottomPinnedScrollFeed";
import { OverflowAutoScroller } from "../../primitives/OverflowAutoScroller";
import {
  hasAccompanyingTextWithSticker,
  RichText,
  StickerPrimitive,
} from "../../primitives/RichText";
import "./canvasDanmaku.css";

function fmtTime(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function classifyPriceTier(
  money?: MonetaryInfo | null,
): "free" | "low" | "mid" | "high" | "epic" {
  if (!money || money.status === "free") return "free";
  const cny = (money.amountMilliCny ?? 0) / 1000;
  if (cny >= 500) return "epic";
  if (cny >= 100) return "high";
  if (cny >= 30) return "mid";
  return "low";
}

export const CanvasDanmakuRenderer: React.FC<ThemeRendererProps> = ({
  streamEvents,
  pinnedSuperChats,
  latestActivity,
  roomMeta,
  floodState,
  settings,
  auditionFlash,
  isEventFresh,
}) => {
  const extPack = getActiveExternalThemePack(settings.activeThemeId);
  const variantId = resolveExternalPackVariantId(extPack, settings.variantId);
  const isFrameless = isExternalVariantFrameless(extPack, variantId);
  const showFrame = !isFrameless && settings.showStageFrame && settings.frameOpacity > 0.01;
  const polarity = extPack?.polarity === "light" ? "light" : "dark";
  const headerLabel =
    settings.stageTitle.trim() ||
    extPack?.emblem_label?.trim() ||
    extPack?.name?.trim() ||
    "直播弹幕";

  const stageMaskUrl = resolveThemePackAssetUrl(extPack?.stage_mask?.portrait);

  const onlineText = settings.showOnlineCount
    ? formatRoomOnlineLabel(roomMeta)
    : null;

  const statusPx = Math.max(
    12,
    Math.round(13 * settings.fontScale * settings.statusFontScale * 10) / 10,
  );
  const namePx = Math.max(
    11.5,
    Math.round(12.8 * settings.fontScale * settings.nameFontScale * 10) / 10,
  );
  const bodyPx = Math.max(
    12,
    Math.round(14 * settings.fontScale * settings.bodyFontScale * 10) / 10,
  );
  const giftPx = Math.max(
    12,
    Math.round(13.4 * settings.fontScale * settings.giftFontScale * 10) / 10,
  );
  const metaPx = Math.max(
    10.5,
    Math.round(11 * settings.fontScale * settings.metaFontScale * 10) / 10,
  );

  const packHasCustomFrame = packReplacesNativeFrameBox(extPack, {
    target: "danmaku",
    orientation: "portrait",
    layoutId: "signature",
    variantId,
  });

  return (
    <div
      className="canto-canvas-stage"
      data-canto-canvas-root="true"
      data-canto-variant={variantId}
      data-canto-polarity={polarity}
      data-canto-width-mode={settings.bubbleWidthMode}
      data-canto-align={settings.messageAlign}
      data-canto-hollow={settings.surfaceOpacity <= 0.01 ? "true" : "false"}
      style={{
        ["--canto-surface-opacity" as string]: String(settings.surfaceOpacity),
        ["--canto-bubble-pct" as string]: `${settings.bubbleWidthPct}%`,
        ["--canto-item-gap" as string]: `${settings.messageGapPx}px`,
        ["--canto-status-px" as string]: `${statusPx}px`,
        ["--canto-name-px" as string]: `${namePx}px`,
        ["--canto-body-px" as string]: `${bodyPx}px`,
        ["--canto-gift-px" as string]: `${giftPx}px`,
        ["--canto-meta-px" as string]: `${metaPx}px`,
      }}
    >
      {/* Layer 0: Stage Interior Backdrop */}
      {!isFrameless && settings.surfaceOpacity > 0.01 && (
        <div
          aria-hidden="true"
          className="canto-canvas-backdrop"
          data-canto-part="stage-backdrop"
        />
      )}

      {/* Declarative v2 4-Plane Scene Layers interleaved inside StageRoot (z:2 backdrop < z:11 frame < z:14 ambient < z:20 stream < z:29 breakout) */}
      {extPack && !isFrameless && hasCustomPackOrnaments(extPack) && (
        <ExternalPackSceneLayers
          pack={extPack}
          target="danmaku"
          orientation="portrait"
          layoutId="signature"
          variantId={variantId}
          bgOpacity={settings.surfaceOpacity}
          showFrame={settings.showStageFrame}
          frameOpacity={settings.frameOpacity}
          showOrnaments={settings.showOrnaments}
          ornamentScale={settings.ornamentScale}
          ambientOn={settings.motionEnabled && settings.ambientMotionEnabled && !floodState.active}
          ornamentHueSync={settings.ornamentHueSync}
        />
      )}

      {/* Layer 1: Default CSS Stage Frame (hidden automatically if pack supplies frame_svg / 9-slice / frame layer, unless CSS overrides!) */}
      {showFrame && !packHasCustomFrame && (
        <div
          aria-hidden="true"
          className="canto-canvas-frame"
          data-canto-part="stage-frame"
          style={{ opacity: settings.frameOpacity }}
        />
      )}

      {/* Optional Top Stage Header Plaque */}
      {showFrame && settings.showStageHeader && (
        <div
          className="canto-canvas-header"
          data-canto-part="stage-header"
          style={{ opacity: settings.frameOpacity }}
        >
          <span data-canto-part="header-spark">✦</span>
          <span>{headerLabel}</span>
          <span data-canto-part="header-spark">✦</span>
        </div>
      )}

      {/* Layer 2: Safe-Padded Stream Viewport */}
      <div
        className={`canto-canvas-viewport ${!showFrame ? "canto-canvas-viewport-frameless" : ""}`}
        data-canto-part="stage-viewport"
        style={
          showFrame && stageMaskUrl
            ? {
                WebkitMaskImage: `url("${stageMaskUrl}")`,
                maskImage: `url("${stageMaskUrl}")`,
                WebkitMaskSize: "100% 100%",
                maskSize: "100% 100%",
                WebkitMaskRepeat: "no-repeat",
                maskRepeat: "no-repeat",
              }
            : undefined
        }
      >
        {pinnedSuperChats.length > 0 && (
          <div className="canto-canvas-pinned-bar" data-canto-part="pinned-bar">
            {pinnedSuperChats.map((sc) => (
              <div
                key={sc.scId}
                className="canto-canvas-pinned-pill"
                data-canto-part="pinned-pill"
                data-canto-price-tier={classifyPriceTier(sc.money)}
              >
                <span>✦</span>
                <AmountLabel money={sc.money} />
                <span style={{ overflowWrap: "anywhere" }}>{sc.user.name}</span>
                <span style={{ opacity: 0.82, flexShrink: 0 }}>{sc.remainingSecs}s</span>
                <span
                  className="canto-canvas-pinned-progress"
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
              left: "32px",
              right: "32px",
              top: "68px",
              zIndex: 45,
              pointerEvents: "none",
              display: "flex",
              justifyContent: "center",
            }}
          >
            <div className="canto-canvas-header" style={{ position: "static", translate: "none" }}>
              {auditionFlash}
            </div>
          </div>
        )}

        <BottomPinnedScrollFeed
          className="canto-canvas-stream"
          innerClassName="canto-canvas-stream-inner"
          dataAttrs={{ "data-canto-part": "stream" }}
          gap={settings.messageGapPx}
          topPadPx={6}
          bottomPadPx={14}
          sidePadLeftPx={2}
          sidePadRightPx={4}
          depsKey={`${streamEvents.length}:${settings.fontScale}:${settings.bubbleWidthMode}:${settings.bubbleWidthPct}`}
        >
          {streamEvents.map((ev, idx) => {
            const isLatest = settings.highlightLatest && idx === streamEvents.length - 1;
            const shouldAnimate =
              settings.motionEnabled &&
              !floodState.active &&
              (isEventFresh ? isEventFresh(ev.eventId) : false);
            return (
              <CanvasEventRouter
                key={ev.eventId}
                event={ev}
                isLatest={isLatest}
                shouldAnimate={shouldAnimate}
                settings={settings}
                pack={extPack}
              />
            );
          })}
        </BottomPinnedScrollFeed>

        {(latestActivity || onlineText) && (
          <div className="canto-canvas-status-footer" data-canto-part="status-bar">
            {latestActivity && (
              <div
                className="canto-canvas-welcome-pill"
                data-canto-part="welcome-pill"
                data-canto-welcome-pill="true"
              >
                <span style={{ flexShrink: 0 }}>✦</span>
                <OverflowAutoScroller
                  axis="x"
                  disabled={!settings.motionEnabled || floodState.active}
                  className="min-w-0 flex-1"
                >
                  <span>{latestActivity.text}</span>
                </OverflowAutoScroller>
              </div>
            )}
            {onlineText && (
              <div
                className="canto-canvas-online-pill"
                data-canto-part="online-pill"
                data-canto-online-pill="true"
              >
                <span
                  style={{
                    width: "7px",
                    height: "7px",
                    borderRadius: "999px",
                    backgroundColor: "#34d399",
                    display: "inline-block",
                    flexShrink: 0,
                  }}
                />
                <span>{onlineText}</span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

const CanvasEventRouter: React.FC<{
  event: DanmakuEvent;
  isLatest: boolean;
  shouldAnimate: boolean;
  settings: ThemeRendererProps["settings"];
  pack: ReturnType<typeof getActiveExternalThemePack>;
}> = React.memo(({ event, isLatest, shouldAnimate, settings, pack }) => {
  const enterCls = shouldAnimate ? "canto-canvas-enter" : "";

  switch (event.kind) {
    case "chat":
      return (
        <CanvasChatCard
          event={event}
          isLatest={isLatest}
          enterCls={enterCls}
          settings={settings}
          pack={pack}
        />
      );
    case "super_chat":
    case "guard":
    case "blind_box":
    case "gift":
    case "red_pocket":
      return (
        <CanvasMonumentCard
          event={event}
          enterCls={enterCls}
          pack={pack}
        />
      );
    case "entry_effect":
      return (
        <div className={`canto-canvas-row ${enterCls}`} data-event-kind="entry_effect">
          <div className="canto-canvas-whisper" data-canto-part="entry-banner">
            <Sparkles size={12} />
            <span>{event.copyWriting.replace(/<%|%>/g, "")}</span>
          </div>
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
            ? `${event.user.name} 关注了主播`
            : event.kind === "share"
              ? `${event.user.name} 分享了直播间`
              : `${event.user.name} ${event.likeText}`;
      return (
        <div className={`canto-canvas-row ${enterCls}`} data-event-kind={event.kind}>
          <div className="canto-canvas-whisper" data-canto-part="interaction-chip">
            <span>✦</span>
            <span>{msg}</span>
          </div>
        </div>
      );
    }
    case "system_notice":
      return (
        <div className={`canto-canvas-row ${enterCls}`} data-event-kind="system_notice">
          <div className="canto-canvas-whisper" data-canto-part="system-notice">
            <span>{event.message}</span>
          </div>
        </div>
      );
    default:
      return null;
  }
});
CanvasEventRouter.displayName = "CanvasEventRouter";

const CanvasChatCard: React.FC<{
  event: ChatMessageEvent;
  isLatest: boolean;
  enterCls: string;
  settings: ThemeRendererProps["settings"];
  pack: ReturnType<typeof getActiveExternalThemePack>;
}> = React.memo(({ event, isLatest, enterCls, settings, pack }) => {
  const { user } = event;
  const isOwner = user.platformRoles.includes("owner");
  const isMod = user.platformRoles.includes("moderator");
  const tier = deriveVisualEmphasisHint(
    user,
    settings.currentRoomMedalOnly,
    settings.tierStylingEnabled,
  );
  const role = isOwner ? "broadcaster" : isMod ? "moderator" : "viewer";
  const showMedal =
    settings.showMedal &&
    Boolean(user.fanMedal) &&
    (!settings.currentRoomMedalOnly || Boolean(user.fanMedal?.isCurrentRoom));

  const showAvatar =
    settings.avatarMode === "always" ||
    (settings.avatarMode === "theme" && settings.showAvatar);

  const privilege = getIdentityPrivilegeDisplay(user);
  const isDouyin = user.platform === "douyin";
  const showDouyinHonor = isDouyin && (user.wealthLevel ?? 0) > 0;

  const cardOrnamentUrl = resolveThemePackAssetUrl(
    pack?.components?.card_ornament || pack?.ornaments.badge_icon,
  );
  const govCrestUrl =
    tier === "governor"
      ? resolveThemePackAssetUrl(pack?.components?.governor_crest)
      : tier === "admiral"
        ? resolveThemePackAssetUrl(pack?.components?.admiral_badge)
        : tier === "captain"
          ? resolveThemePackAssetUrl(pack?.components?.captain_badge)
          : tier === "fan"
            ? resolveThemePackAssetUrl(pack?.components?.fan_badge)
            : undefined;

  return (
    <article
      className={`canto-canvas-row ${enterCls}`}
      data-dm-item-id={event.eventId}
      data-canto-event="chat"
      data-canto-tier={tier}
      data-canto-role={role}
    >
      <div className="canto-canvas-item-box">
        <div
          className="canto-canvas-chat-card"
          data-canto-part="chat-card"
          data-canto-tier={tier}
          data-canto-role={role}
          data-canto-reply={event.replyTo ? "true" : undefined}
          data-canto-sticker-only={event.sticker ? "true" : undefined}
          data-canto-latest={isLatest ? "true" : undefined}
        >
          {cardOrnamentUrl && settings.showOrnaments && (
            <img
              src={cardOrnamentUrl}
              alt=""
              aria-hidden="true"
              className="canto-canvas-card-ornament"
              data-canto-part="card-ornament"
            />
          )}

          {showAvatar && (
            <div data-canto-part="avatar-frame" className="shrink-0">
              <Avatar
                avatarUrl={user.avatarUrl}
                name={user.name}
                sizePx={settings.avatarSizePx}
                ringColor="var(--canto-pack-accent, #c084fc)"
              />
            </div>
          )}

          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="canto-canvas-head" data-canto-part="identity-bar">
              {govCrestUrl && (
                <img
                  src={govCrestUrl}
                  alt=""
                  aria-hidden="true"
                  className="canto-canvas-governor-crest"
                  data-canto-part="tier-crest"
                />
              )}
              {settings.showPlatformBadge && (
                <span
                  className="canto-canvas-badge"
                  data-canto-part="platform-badge"
                  data-canto-platform={user.platform || "bilibili"}
                >
                  {getPlatformChipLabel(user.platform)}
                </span>
              )}
              <span
                className="canto-canvas-name"
                data-canto-part="nameplate"
                style={
                  settings.respectUserNameColor && user.nameColor
                    ? {
                        color: ensureReadableForeground(
                          user.nameColor,
                          pack?.polarity === "light",
                          pack?.polarity === "light" ? "#1e293b" : "#f8fafc",
                        ),
                      }
                    : undefined
                }
              >
                {user.name}
              </span>
              {isOwner && (
                <span
                  className="canto-canvas-badge"
                  data-canto-part="role-badge"
                  data-canto-role="broadcaster"
                >
                  主播
                </span>
              )}
              {isMod && (
                <span
                  className="canto-canvas-badge"
                  data-canto-part="role-badge"
                  data-canto-role="moderator"
                >
                  房管
                </span>
              )}
              {privilege && (
                <span
                  className="canto-canvas-badge"
                  data-canto-part="tier-badge"
                  data-canto-tier={tier}
                >
                  {privilege.icon} {privilege.label}
                </span>
              )}
              {showMedal && user.fanMedal && (
                <span
                  className="canto-canvas-medal"
                  data-canto-part="fan-medal"
                  style={{ opacity: user.fanMedal.isLighted ? 1 : 0.7 }}
                >
                  <span className="canto-canvas-medal-name">{user.fanMedal.name}</span>
                  <span className="canto-canvas-medal-lv">{user.fanMedal.level}</span>
                </span>
              )}
              {showDouyinHonor && (
                <span
                  className="canto-canvas-badge"
                  data-canto-part="honor-badge"
                >
                  荣誉 Lv.{user.wealthLevel}
                </span>
              )}
            </div>

            {event.replyTo && (
              <div className="canto-canvas-reply" data-canto-part="reply-chip">
                ↳ 回复 @{event.replyTo.userName}
              </div>
            )}

            {event.sticker && (
              <div data-canto-part="sticker-box">
                <StickerPrimitive
                  sticker={event.sticker}
                  freezeDynamic={settings.freezeDynamicStickers}
                  maxHeightPx={58}
                  fallbackText={event.text}
                />
              </div>
            )}
            {hasAccompanyingTextWithSticker(event.text, event.segments, event.sticker) && (
              <div
                className="canto-canvas-body"
                data-canto-part="message-body"
                style={{
                  fontWeight: tier === "governor" ? 700 : settings.fontWeight,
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

            {settings.showTimestamp && (
              <div className="canto-canvas-time" data-canto-part="timestamp">
                {fmtTime(event.timestampMs)}
              </div>
            )}
          </div>
        </div>
      </div>
    </article>
  );
});
CanvasChatCard.displayName = "CanvasChatCard";

const CanvasMonumentCard: React.FC<{
  event: SuperChatEvent | GuardEvent | BlindBoxEvent | GiftItemEvent | RedPocketEvent;
  enterCls: string;
  pack: ReturnType<typeof getActiveExternalThemePack>;
}> = React.memo(({ event, enterCls, pack }) => {
  const priceTier = classifyPriceTier(event.money);
  const c = pack?.components;

  const kindLabel =
    event.kind === "super_chat"
      ? "醒目留言 SC"
      : event.kind === "guard"
        ? `大航海 · ${event.guardName}`
        : event.kind === "blind_box"
          ? `盲盒 · ${event.boxName}`
          : event.kind === "red_pocket"
            ? `红包 · ${event.count} 份`
            : "送出礼物";

  const headline =
    event.kind === "super_chat"
      ? event.message
      : event.kind === "guard"
        ? `开通 ${event.guardName} ×${event.num}${event.unit || "月"}`
        : event.kind === "blind_box"
          ? `开出 ${event.revealedGiftName} ×${event.revealedNum}`
          : event.kind === "red_pocket"
            ? `${event.pocketName} · ${event.phase === "start" ? "开抢中" : "预告"}`
            : `${event.action || "投喂"} ${event.giftName} ×${event.num}`;

  const rawSeal =
    event.kind === "super_chat"
      ? c?.super_chat_seal || c?.gift_seal
      : event.kind === "guard"
        ? c?.guard_seal || c?.governor_crest
        : event.kind === "blind_box"
          ? c?.blind_box_seal || c?.gift_seal
          : event.kind === "red_pocket"
            ? c?.red_pocket_seal || c?.gift_seal
            : c?.gift_seal;
  const sealUrl = resolveThemePackAssetUrl(rawSeal);

  const ledger = event.kind === "blind_box" ? event.ledger : null;

  return (
    <article
      className={`canto-canvas-row ${enterCls}`}
      data-dm-item-id={event.eventId}
      data-canto-event={event.kind}
      data-canto-price-tier={priceTier}
    >
      <div className="canto-canvas-item-box">
        <div
          className="canto-canvas-monument"
          data-canto-part="monument"
          data-dm-monument="canvas"
          data-canto-event={event.kind}
          data-canto-price-tier={priceTier}
        >
          <div className="canto-canvas-monument-top" data-canto-part="monument-header">
            <span className="canto-canvas-monument-kind" data-canto-part="monument-tag">
              {kindLabel}
            </span>
            {event.money && (
              <span className="canto-canvas-amount-pill" data-canto-part="amount-pill">
                <AmountLabel money={event.money} />
              </span>
            )}
          </div>

          <div className="canto-canvas-monument-main" data-canto-part="monument-body">
            {sealUrl ? (
              <img
                src={sealUrl}
                alt=""
                aria-hidden="true"
                className="canto-canvas-monument-seal"
                data-canto-part="monument-seal"
              />
            ) : event.kind === "gift" && (event.giftWebpUrl || event.giftIconUrl) ? (
              <img
                src={event.giftWebpUrl || event.giftIconUrl || ""}
                alt=""
                aria-hidden="true"
                className="canto-canvas-monument-seal"
                data-canto-part="monument-seal"
              />
            ) : null}

            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="canto-canvas-name" data-canto-part="monument-user">
                {event.user.name}
              </div>
              <div className="canto-canvas-monument-headline" data-canto-part="monument-headline">
                {headline}
              </div>
            </div>
          </div>

          {ledger && (
            <div className="canto-canvas-ledger" data-canto-part="blindbox-ledger">
              {ledger.paidText && <span>{ledger.paidText}</span>}
              {ledger.unboxedValueText && <span>· {ledger.unboxedValueText}</span>}
              {ledger.netProfitText && (
                <span
                  style={{
                    color:
                      ledger.isProfitPositive === false
                        ? "#f43f5e"
                        : "var(--canto-pack-secondary, #34d399)",
                  }}
                >
                  · {ledger.netProfitText}
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    </article>
  );
});
CanvasMonumentCard.displayName = "CanvasMonumentCard";
