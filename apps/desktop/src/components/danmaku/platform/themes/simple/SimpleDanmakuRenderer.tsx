import React from "react";
import { Gift, Sparkles } from "lucide-react";
import {
  computeRelativeLuminance,
  hexToRgbTuple,
  themeRgba,
} from "../../../../theme/cantoThemeSuites";
import { computeWcagContrast, ensureReadableForeground } from "../../CoutureDanmakuKit";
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
import type { ThemeRendererProps, ThemeRuntimeSettings } from "../../themeContract";
import { AmountLabel } from "../../primitives/AmountLabel";
import { Avatar } from "../../primitives/Avatar";
import { BottomPinnedScrollFeed } from "../../primitives/BottomPinnedScrollFeed";
import { OverflowAutoScroller } from "../../primitives/OverflowAutoScroller";
import {
  hasAccompanyingTextWithSticker,
  RichText,
  StickerPrimitive,
} from "../../primitives/RichText";

function safeHex(raw: string | undefined | null, fallback: string): string {
  const t = (raw ?? "").trim();
  return t && hexToRgbTuple(t) ? t : fallback;
}

function fmtTime(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

interface SimplePalette {
  isLight: boolean;
  bgHex: string;
  frameBorderHex: string;
  cardBgHex: string;
  cardBorderHex: string;
  giftBgHex: string;
  accentHex: string;
  secondaryHex: string;
  nameHex: string;
  textHex: string;
  metaHex: string;
  accentPillText: string;
  neutralChipBg: string;
  neutralChipText: string;
  outerRadius: number;
  cardRadius: number;
}

function resolveContrastSafeHex(
  raw: string | undefined | null,
  surfaceHex: string,
  fallback: string,
  minContrast = 3.2,
): string {
  const candidate = safeHex(raw, "");
  if (!candidate) return fallback;
  const cLum = computeRelativeLuminance(candidate);
  const sLum = computeRelativeLuminance(surfaceHex);
  return computeWcagContrast(cLum, sLum) >= minContrast ? candidate : fallback;
}

function resolveSimplePalette(s: ThemeRuntimeSettings): SimplePalette {
  const bgHex = safeHex(s.bgColor, "#111520");
  const isLight = computeRelativeLuminance(bgHex) > 0.44;
  const accentHex = safeHex(s.accentColor, isLight ? "#2563eb" : "#38bdf8");
  const secondaryHex = safeHex(s.accentSecondaryColor, isLight ? "#7c3aed" : "#a78bfa");
  const frameBorderHex = safeHex(s.frameBorderColor, isLight ? "#cbd5e1" : "#334155");
  const cardBgHex = safeHex(s.cardBgColor, isLight ? "#f4f6fa" : "#1b2234");
  const cardBorderHex = safeHex(s.cardBorderColor, isLight ? "#dde3ee" : "#334155");
  const giftBgHex = safeHex(s.giftCardBgColor, isLight ? "#eef4ff" : "#1e293b");
  const cardLum = computeRelativeLuminance(cardBgHex);
  const cardIsLight = cardLum > 0.44;
  const textHex = resolveContrastSafeHex(
    s.textColor,
    cardBgHex,
    cardIsLight ? "#1e293b" : "#f8fafc",
    3.5,
  );
  const nameHex = resolveContrastSafeHex(
    s.nameColor,
    cardBgHex,
    ensureReadableForeground(accentHex, cardIsLight, cardIsLight ? "#1d4ed8" : "#7dd3fc", 4.0),
    3.2,
  );
  const metaHex = resolveContrastSafeHex(
    s.metaColor,
    cardBgHex,
    cardIsLight ? "#475569" : "#94a3b8",
    3.0,
  );
  const outerRadius = Math.max(0, Math.min(32, s.cornerRadius ?? 14));
  const cardRadius = Math.max(4, Math.min(26, outerRadius - 2));

  return {
    isLight,
    bgHex,
    frameBorderHex,
    cardBgHex,
    cardBorderHex,
    giftBgHex,
    accentHex,
    secondaryHex,
    nameHex,
    textHex,
    metaHex,
    accentPillText: computeRelativeLuminance(accentHex) > 0.48 ? "#0f172a" : "#ffffff",
    neutralChipBg: cardIsLight ? "rgba(15, 23, 42, 0.08)" : "rgba(255, 255, 255, 0.11)",
    neutralChipText: cardIsLight ? "#334155" : "#e2e8f0",
    outerRadius,
    cardRadius,
  };
}

function resolveRowGeometryStyle(settings: ThemeRuntimeSettings): React.CSSProperties {
  const pct = Math.max(50, Math.min(100, Math.round(settings.bubbleWidthPct || 86)));
  const alignSelf =
    settings.messageAlign === "right"
      ? "flex-end"
      : settings.messageAlign === "center"
        ? "center"
        : "flex-start";
  if (settings.bubbleWidthMode === "fit") {
    return { alignSelf, width: "fit-content", minWidth: "46%", maxWidth: `${pct}%` };
  }
  if (settings.bubbleWidthMode === "custom") {
    return { alignSelf, width: `${pct}%`, maxWidth: "100%" };
  }
  return { alignSelf: "stretch", width: "100%" };
}

export const SimpleDanmakuRenderer: React.FC<ThemeRendererProps> = ({
  streamEvents,
  pinnedSuperChats,
  latestActivity,
  roomMeta,
  floodState,
  settings,
  auditionFlash,
  isEventFresh,
}) => {
  const pal = resolveSimplePalette(settings);
  const showFrame = settings.showStageFrame && settings.frameOpacity > 0.01;
  const showBg = settings.surfaceOpacity > 0.01;
  const headerLabel = settings.stageTitle.trim() || "直播弹幕";
  const onlineText = settings.showOnlineCount ? formatRoomOnlineLabel(roomMeta) : null;

  const padScale = Math.max(0.65, Math.min(1.65, settings.stagePaddingScale || 1));
  const sidePad = Math.round(14 * padScale);
  const topPad = Math.round(12 * padScale);
  const botPad = Math.round(12 * padScale);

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

  return (
    <div
      data-canto-simple-danmaku="true"
      data-canto-polarity={pal.isLight ? "light" : "dark"}
      className="relative flex h-full w-full flex-col overflow-hidden"
      style={{
        borderRadius: `${pal.outerRadius}px`,
        backgroundColor: showBg ? themeRgba(pal.bgHex, settings.surfaceOpacity) : "transparent",
        border: showFrame
          ? `1.5px solid ${themeRgba(pal.frameBorderHex, settings.frameOpacity)}`
          : "1.5px solid transparent",
        boxSizing: "border-box",
        color: pal.textHex,
      }}
    >
      {/* Minimalist Top Header */}
      {showFrame && settings.showStageHeader && (
        <div
          className="flex shrink-0 items-center justify-between gap-2 px-4 py-2"
          style={{
            opacity: settings.frameOpacity,
            borderBottom: `1px solid ${themeRgba(pal.frameBorderHex, 0.5)}`,
          }}
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <span
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: pal.accentHex }}
            />
            <OverflowAutoScroller
              axis="x"
              disabled={!settings.motionEnabled || floodState.active}
              className="min-w-0 flex-1"
            >
              <span
                className="font-bold tracking-tight"
                style={{ fontSize: `${Math.max(12, Math.round(13 * settings.fontScale))}px` }}
              >
                {headerLabel}
              </span>
            </OverflowAutoScroller>
          </div>
          {onlineText && (
            <span
              className="shrink-0 rounded-full px-2 py-0.5 font-mono font-semibold"
              style={{
                fontSize: `${Math.max(11, statusPx - 1)}px`,
                backgroundColor: pal.neutralChipBg,
                color: pal.neutralChipText,
              }}
            >
              {onlineText}
            </span>
          )}
        </div>
      )}

      {/* Pinned SuperChats */}
      {pinnedSuperChats.length > 0 && (
        <div
          className="flex shrink-0 flex-wrap gap-1.5"
          style={{ padding: `8px ${sidePad}px 0 ${sidePad}px` }}
        >
          {pinnedSuperChats.map((sc) => (
            <div
              key={sc.scId}
              className="relative flex items-center gap-1.5 overflow-hidden rounded-full px-2.5 py-1 font-semibold"
              style={{
                fontSize: `${metaPx}px`,
                backgroundColor:
                  settings.cardBgOpacity > 0.01
                    ? themeRgba(pal.giftBgHex, settings.cardBgOpacity)
                    : "transparent",
                border:
                  settings.cardBgOpacity > 0.01
                    ? `1px solid ${themeRgba(pal.accentHex, 0.65)}`
                    : "1px solid transparent",
                color: pal.textHex,
              }}
            >
              <AmountLabel money={sc.money} />
              <span style={{ overflowWrap: "anywhere" }}>{sc.user.name}</span>
              <span style={{ color: pal.metaHex, flexShrink: 0 }}>{sc.remainingSecs}s</span>
              <span
                style={{
                  position: "absolute",
                  left: 0,
                  bottom: 0,
                  height: "2px",
                  width: `${Math.round(sc.progressRatio * 100)}%`,
                  backgroundColor: pal.accentHex,
                }}
              />
            </div>
          ))}
        </div>
      )}

      {auditionFlash && (
        <div className="pointer-events-none absolute inset-x-4 top-12 z-40 flex justify-center">
          <div
            className="rounded-full px-3 py-1 text-xs font-bold shadow-md"
            style={{
              backgroundColor: pal.accentHex,
              color: pal.accentPillText,
            }}
          >
            {auditionFlash}
          </div>
        </div>
      )}

      {/* Main Message Stream */}
      <div
        className="relative flex min-h-0 flex-1 flex-col"
        style={{
          padding: `${topPad}px ${sidePad}px ${botPad}px ${sidePad}px`,
          opacity: settings.textOpacity,
        }}
      >
        <BottomPinnedScrollFeed
          className="min-h-0 flex-1"
          innerClassName="flex flex-col"
          gap={settings.messageGapPx}
          topPadPx={4}
          bottomPadPx={8}
          sidePadLeftPx={2}
          sidePadRightPx={2}
          depsKey={`${streamEvents.length}:${settings.fontScale}:${settings.bubbleWidthMode}:${settings.bubbleWidthPct}`}
        >
          {streamEvents.map((ev, idx) => {
            const isLatest = settings.highlightLatest && idx === streamEvents.length - 1;
            const shouldAnimate =
              settings.motionEnabled &&
              !floodState.active &&
              (isEventFresh ? isEventFresh(ev.eventId) : false);
            return (
              <SimpleEventRow
                key={ev.eventId}
                event={ev}
                pal={pal}
                settings={settings}
                isLatest={isLatest}
                shouldAnimate={shouldAnimate}
                namePx={namePx}
                bodyPx={bodyPx}
                giftPx={giftPx}
                metaPx={metaPx}
              />
            );
          })}
        </BottomPinnedScrollFeed>

        {/* Bottom Welcome / Online Status Bar */}
        {(latestActivity || (onlineText && (!showFrame || !settings.showStageHeader))) && (
          <div className="mt-2 flex shrink-0 items-center justify-between gap-2">
            {latestActivity ? (
              <div
                data-canto-welcome-pill="true"
                className="flex min-w-0 flex-1 items-center gap-1.5 rounded-full px-3 py-1"
                style={{
                  fontSize: `${statusPx}px`,
                  backgroundColor:
                    settings.cardBgOpacity > 0.01
                      ? themeRgba(pal.cardBgHex, settings.cardBgOpacity)
                      : "transparent",
                  border:
                    settings.cardBgOpacity > 0.01
                      ? `1px solid ${themeRgba(pal.cardBorderHex, 0.7)}`
                      : "1px solid transparent",
                  color: pal.textHex,
                }}
              >
                <Sparkles className="h-3.5 w-3.5 shrink-0" style={{ color: pal.accentHex }} />
                <OverflowAutoScroller
                  axis="x"
                  disabled={!settings.motionEnabled || floodState.active}
                  className="min-w-0 flex-1"
                >
                  <span>{latestActivity.text}</span>
                </OverflowAutoScroller>
              </div>
            ) : (
              <div />
            )}
            {onlineText && (!showFrame || !settings.showStageHeader) && (
              <div
                data-canto-online-pill="true"
                className="flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 font-mono font-semibold"
                style={{
                  fontSize: `${statusPx}px`,
                  backgroundColor:
                    settings.cardBgOpacity > 0.01
                      ? themeRgba(pal.cardBgHex, settings.cardBgOpacity)
                      : "transparent",
                  border:
                    settings.cardBgOpacity > 0.01
                      ? `1px solid ${themeRgba(pal.cardBorderHex, 0.7)}`
                      : "1px solid transparent",
                  color: pal.textHex,
                }}
              >
                <span className="h-2 w-2 rounded-full bg-emerald-400" />
                <span>{onlineText}</span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

interface SimpleEventRowProps {
  event: DanmakuEvent;
  pal: SimplePalette;
  settings: ThemeRuntimeSettings;
  isLatest: boolean;
  shouldAnimate: boolean;
  namePx: number;
  bodyPx: number;
  giftPx: number;
  metaPx: number;
}

const SimpleEventRow: React.FC<SimpleEventRowProps> = ({
  event,
  pal,
  settings,
  isLatest,
  shouldAnimate,
  namePx,
  bodyPx,
  giftPx,
  metaPx,
}) => {
  const padY = Math.round(7 * settings.cardPadding);
  const padX = Math.round(11 * settings.cardPadding);
  const geom = resolveRowGeometryStyle(settings);

  const renderPaidCard = (
    badgeText: string,
    title: string,
    userName: string,
    amountNode: React.ReactNode,
    bodyNode?: React.ReactNode,
    iconUrl?: string,
    accentOverride?: string,
  ) => {
    const borderHex = accentOverride || pal.accentHex;
    const pillInk = computeRelativeLuminance(borderHex) > 0.48 ? "#0f172a" : "#ffffff";
    return (
      <div
        className={shouldAnimate ? "animate-track-enter" : undefined}
        style={{
          ...geom,
          borderRadius: `${pal.cardRadius}px`,
          backgroundColor:
            settings.cardBgOpacity > 0.01
              ? themeRgba(pal.giftBgHex, settings.cardBgOpacity)
              : "transparent",
          border:
            settings.cardBgOpacity > 0.01
              ? `1.5px solid ${themeRgba(borderHex, 0.72)}`
              : "1.5px solid transparent",
          borderLeft:
            settings.cardBgOpacity > 0.01 ? `4px solid ${borderHex}` : "4px solid transparent",
          padding: `${padY + 2}px ${padX + 1}px`,
        }}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {iconUrl ? (
              <img
                src={iconUrl}
                alt=""
                className="h-7 w-7 shrink-0 rounded-md object-contain"
              />
            ) : (
              <Gift className="h-4 w-4 shrink-0" style={{ color: borderHex }} />
            )}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className="rounded px-1.5 py-0.5 font-bold"
                  style={{
                    fontSize: `${Math.max(10, metaPx - 0.5)}px`,
                    backgroundColor: borderHex,
                    color: pillInk,
                  }}
                >
                  {badgeText}
                </span>
                <span
                  className="break-words font-bold"
                  style={{ fontSize: `${namePx}px`, color: pal.textHex }}
                >
                  {userName}
                </span>
              </div>
              <div
                className="mt-0.5 break-words font-semibold"
                style={{
                  fontSize: `${giftPx}px`,
                  color: pal.textHex,
                  letterSpacing: settings.letterSpacing !== 0 ? `${settings.letterSpacing}px` : undefined,
                  paintOrder: "stroke fill",
                  WebkitTextStroke: "var(--canto-text-stroke, 0px transparent)",
                  textShadow: "var(--canto-text-shadow, none)",
                }}
              >
                {title}
              </div>
            </div>
          </div>
          <div
            className="shrink-0 rounded-full px-2 py-0.5 font-mono font-extrabold"
            style={{
              fontSize: `${Math.max(11, metaPx + 0.5)}px`,
              backgroundColor: themeRgba(borderHex, pal.isLight ? 0.16 : 0.24),
              color: pal.isLight
                ? ensureReadableForeground(borderHex, true, pal.textHex, 4.8)
                : "#fde68a",
            }}
          >
            {amountNode}
          </div>
        </div>
        {bodyNode && <div className="mt-1.5">{bodyNode}</div>}
      </div>
    );
  };

  if (event.kind === "chat") {
    const ev = event as ChatMessageEvent;
    const tier = settings.tierStylingEnabled
      ? deriveVisualEmphasisHint(ev.user, settings.currentRoomMedalOnly)
      : "normal";
    const priv = getIdentityPrivilegeDisplay(ev.user);
    const platChip = settings.showPlatformBadge ? getPlatformChipLabel(ev.platform) : null;
    const stripeColor =
      tier === "governor"
        ? "#f59e0b"
        : tier === "admiral"
          ? "#c084fc"
          : tier === "captain"
            ? "#38bdf8"
            : tier === "fan"
              ? pal.accentHex
              : null;
    const userDisplayColor =
      settings.respectUserNameColor && ev.user.nameColor
        ? ev.user.nameColor
        : tier === "governor"
          ? "#f59e0b"
          : tier === "admiral"
            ? pal.secondaryHex
            : pal.nameHex;

    return (
      <div
        className={shouldAnimate ? "animate-track-enter" : undefined}
        style={{
          ...geom,
          borderRadius: `${pal.cardRadius}px`,
          backgroundColor:
            settings.cardBgOpacity > 0.01
              ? themeRgba(pal.cardBgHex, settings.cardBgOpacity)
              : "transparent",
          border:
            settings.cardBgOpacity > 0.01
              ? `1px solid ${
                  isLatest
                    ? themeRgba(pal.accentHex, 0.72)
                    : stripeColor
                      ? themeRgba(stripeColor, 0.58)
                      : themeRgba(pal.cardBorderHex, Math.max(0.35, settings.cardBgOpacity))
                }`
              : "1px solid transparent",
          borderLeft: stripeColor ? `3.5px solid ${stripeColor}` : undefined,
          padding: `${padY}px ${padX}px`,
        }}
      >
        <div className="flex items-start gap-2">
          {settings.showAvatar && (
            <Avatar
              avatarUrl={ev.user.avatarUrl}
              name={ev.user.name}
              sizePx={settings.avatarSizePx}
              ringColor={stripeColor ?? undefined}
            />
          )}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              {platChip && (
                <span
                  className="rounded px-1 py-px font-bold"
                  style={{
                    fontSize: `${Math.max(9.5, metaPx - 1)}px`,
                    backgroundColor: pal.neutralChipBg,
                    color: pal.neutralChipText,
                  }}
                >
                  {platChip}
                </span>
              )}
              {priv && (
                <span
                  className="rounded px-1.5 py-px font-bold"
                  style={{
                    fontSize: `${Math.max(10, metaPx - 0.5)}px`,
                    backgroundColor: stripeColor || pal.accentHex,
                    color:
                      computeRelativeLuminance(stripeColor || pal.accentHex) > 0.48
                        ? "#0f172a"
                        : "#ffffff",
                  }}
                >
                  {priv.label}
                </span>
              )}
              {settings.showMedal && ev.user.fanMedal && (
                <span
                  className="inline-flex items-center gap-1 rounded px-1.5 py-px font-semibold"
                  style={{
                    fontSize: `${Math.max(10, metaPx - 0.5)}px`,
                    backgroundColor: pal.neutralChipBg,
                    color: pal.neutralChipText,
                  }}
                >
                  <span>{ev.user.fanMedal.name}</span>
                  <span className="font-mono">{ev.user.fanMedal.level}</span>
                </span>
              )}
              <span
                className="break-words font-bold"
                style={{ fontSize: `${namePx}px`, color: userDisplayColor }}
              >
                {ev.user.name}
              </span>
              {settings.showTimestamp && (
                <span
                  className="ml-auto shrink-0 font-mono tabular-nums"
                  style={{ fontSize: `${metaPx}px`, color: pal.metaHex }}
                >
                  {fmtTime(ev.timestampMs)}
                </span>
              )}
            </div>

            {ev.replyTo && (
              <div
                className="mt-1 inline-block rounded px-2 py-0.5 font-medium"
                style={{
                  fontSize: `${metaPx}px`,
                  backgroundColor: pal.neutralChipBg,
                  color: pal.metaHex,
                }}
              >
                回复 @{ev.replyTo.userName}
              </div>
            )}

            <div
              className="mt-1 whitespace-normal break-words"
              style={{
                fontSize: `${bodyPx}px`,
                fontWeight: settings.fontWeight,
                letterSpacing:
                  settings.letterSpacing !== 0 ? `${settings.letterSpacing}px` : undefined,
                lineHeight: settings.lineHeight,
                color: pal.textHex,
                paintOrder: "stroke fill",
                WebkitTextStroke: "var(--canto-text-stroke, 0px transparent)",
                textShadow: "var(--canto-text-shadow, none)",
              }}
            >
              {ev.sticker && (
                <StickerPrimitive
                  sticker={ev.sticker}
                  freezeDynamic={settings.freezeDynamicStickers}
                  fallbackText={ev.text}
                />
              )}
              {hasAccompanyingTextWithSticker(ev.text, ev.segments, ev.sticker) && (
                <RichText
                  segments={ev.segments}
                  freezeDynamic={settings.freezeDynamicStickers}
                />
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (event.kind === "super_chat") {
    const sc = event as SuperChatEvent;
    return renderPaidCard(
      "醒目留言 SC",
      `${sc.durationSecs}秒置顶留言`,
      sc.user.name,
      <AmountLabel money={sc.money} />,
      <div
        className="whitespace-normal break-words"
        style={{
          fontSize: `${bodyPx}px`,
          fontWeight: settings.fontWeight,
          letterSpacing: settings.letterSpacing !== 0 ? `${settings.letterSpacing}px` : undefined,
          lineHeight: settings.lineHeight,
          color: pal.textHex,
          paintOrder: "stroke fill",
          WebkitTextStroke: "var(--canto-text-stroke, 0px transparent)",
          textShadow: "var(--canto-text-shadow, none)",
        }}
      >
        {sc.message}
      </div>,
      sc.user.avatarUrl,
      pal.secondaryHex,
    );
  }

  if (event.kind === "guard") {
    const g = event as GuardEvent;
    const gColor = g.guardLevel === 1 ? "#f59e0b" : g.guardLevel === 2 ? "#c084fc" : "#38bdf8";
    return renderPaidCard(
      g.guardLevel === 1 ? "总督上任" : g.guardLevel === 2 ? "提督就任" : "舰长登船",
      `开通 ${g.guardName} ×${g.num}${g.unit}`,
      g.user.name,
      <AmountLabel money={g.money} />,
      undefined,
      g.user.avatarUrl,
      gColor,
    );
  }

  if (event.kind === "blind_box") {
    const b = event as BlindBoxEvent;
    return renderPaidCard(
      "盲盒开出",
      `${b.boxName} → ${b.revealedGiftName} ×${b.revealedNum}`,
      b.user.name,
      <AmountLabel money={b.money} />,
      b.ledger ? (
        <div className="flex flex-wrap gap-1.5" style={{ fontSize: `${metaPx}px` }}>
          {b.ledger.paidText && (
            <span
              className="rounded px-1.5 py-0.5 font-semibold"
              style={{ backgroundColor: pal.neutralChipBg, color: pal.neutralChipText }}
            >
              花 {b.ledger.paidText}
            </span>
          )}
          {b.ledger.unboxedValueText && (
            <span
              className="rounded px-1.5 py-0.5 font-semibold"
              style={{ backgroundColor: pal.neutralChipBg, color: pal.neutralChipText }}
            >
              标价 {b.ledger.unboxedValueText}
            </span>
          )}
          {b.ledger.netProfitText && (
            <span
              className="rounded px-1.5 py-0.5 font-bold"
              style={{
                backgroundColor: pal.neutralChipBg,
                color: b.ledger.isProfitPositive
                  ? pal.isLight
                    ? "#047857"
                    : "#34d399"
                  : pal.isLight
                    ? "#be123c"
                    : "#fb7185",
              }}
            >
              {b.ledger.netProfitText}
            </span>
          )}
        </div>
      ) : undefined,
      b.giftIconUrl,
      pal.accentHex,
    );
  }

  if (event.kind === "gift") {
    const gf = event as GiftItemEvent;
    return renderPaidCard(
      "礼物投喂",
      `${gf.action} ${gf.giftName} ×${gf.num}`,
      gf.user.name,
      <AmountLabel money={gf.money} />,
      undefined,
      gf.giftIconUrl,
      pal.accentHex,
    );
  }

  if (event.kind === "red_pocket") {
    const rp = event as RedPocketEvent;
    return renderPaidCard(
      "电池红包",
      `${rp.pocketName} ×${rp.count}（${rp.durationSecs}s）`,
      rp.user.name,
      <AmountLabel money={rp.money} />,
      undefined,
      rp.user.avatarUrl,
      "#ef4444",
    );
  }

  // Interaction / enter / notice pill
  const noticeText =
    event.kind === "system_notice"
      ? event.message
      : event.kind === "entry_effect"
        ? event.copyWriting.replace(/<%|%>/g, "")
        : event.kind === "like"
          ? `${event.user.name} ${event.likeText || "点赞了"}`
          : `${event.user.name} 进入了直播间`;

  return (
    <div
      style={{
        ...geom,
        fontSize: `${metaPx}px`,
        color: pal.metaHex,
        padding: `4px ${padX}px`,
      }}
      className="whitespace-normal break-words"
    >
      {noticeText}
    </div>
  );
};
