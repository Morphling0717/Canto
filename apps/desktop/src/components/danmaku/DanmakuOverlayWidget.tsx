import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Gift, Shield, Sparkles } from "lucide-react";
import {
  getGuardBadge,
  resolveDanmakuConfig,
  type ActiveSuperChat,
  type ChatFeedItem,
  type DanmakuAssistantConfig,
  type DanmakuEmot,
  type DanmakuSkinId,
  type LiveUser,
} from "../../types";
import { useChatFeedStream } from "./chatFeedStore";
import {
  buildDemoActiveSuperChats,
  DEMO_DANMAKU_ITEMS,
  normalizeDanmakuSkin,
} from "./danmakuSkins";
import {
  buildChatImageProxyUrl,
  formatBlindBoxDetail,
  formatMonetaryTag,
} from "./formatMoney";
import { SuperChatTickerBar } from "./SuperChatTickerBar";

export interface DanmakuOverlayWidgetProps {
  serverPort?: number;
  config?: Partial<DanmakuAssistantConfig> | null;
  /** Override width/height (e.g. when embedded in StageComposite or fixed-size tile) */
  width?: number;
  height?: number;
  /** True when rendered inside Spout2 WGC offscreen WebView2 (enables static-sticker freeze if configured) */
  isSpout?: boolean;
  /** Show curated demo chat items when live room stream has no items yet */
  demoWhenIdle?: boolean;
  /** Pure demo mode (never opens `/ws/chat`, used in Darkroom audition when "演示样片" is active) */
  forceDemoOnly?: boolean;
  /** Fill parent container (`100% × 100%`) instead of fixed pixel `overlay_width × overlay_height` */
  fillParent?: boolean;
}

const MINIMAL_TEXT_SHADOW =
  "0 1px 2px rgba(0,0,0,0.95), 0 0 6px rgba(0,0,0,0.78), 1px 0 2px rgba(0,0,0,0.85), -1px 0 2px rgba(0,0,0,0.85)";

/**
 * Draws the first decoded frame of an animated WebP/GIF/APNG sticker to a crisp static `<canvas>`
 * in Spout2 mode so WGC capture never suffers irregular animated-sticker frame repaints.
 */
const StaticAwareSticker: React.FC<{
  src: string;
  alt: string;
  freezeStatic: boolean;
  className: string;
}> = React.memo(({ src, alt, freezeStatic, className }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [drawn, setDrawn] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setDrawn(false);
    setFailed(false);
    if (!freezeStatic) return;
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.decoding = "async";
    img.onload = () => {
      if (cancelled) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const w = Math.max(1, Math.min(240, img.naturalWidth || 64));
      const h = Math.max(1, Math.min(240, img.naturalHeight || 64));
      canvas.width = w;
      canvas.height = h;
      try {
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.clearRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          setDrawn(true);
        }
      } catch {
        // Fallback to plain <img> if canvas draw fails
        setDrawn(false);
      }
    };
    img.onerror = () => {
      if (!cancelled) setFailed(true);
    };
    img.src = src;
    return () => {
      cancelled = true;
    };
  }, [src, freezeStatic]);

  if (failed) return null;

  if (freezeStatic) {
    return (
      <>
        <canvas
          ref={canvasRef}
          aria-label={alt}
          className={drawn ? className : "hidden"}
        />
        {!drawn && (
          <img
            src={src}
            alt={alt}
            decoding="async"
            onError={() => setFailed(true)}
            className={className}
          />
        )}
      </>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className={className}
    />
  );
});
StaticAwareSticker.displayName = "StaticAwareSticker";

const OverlayAvatar: React.FC<{
  user?: LiveUser | null;
  serverPort: number;
  skin: DanmakuSkinId;
  sizeClass?: string;
}> = React.memo(({ user, serverPort, skin, sizeClass = "h-6 w-6" }) => {
  const [failed, setFailed] = useState(false);
  if (!user) return null;
  const proxyUrl = failed
    ? null
    : buildChatImageProxyUrl(user.avatar_url, serverPort, { avatarThumb: true });
  const initial = (user.name || "?").trim().slice(0, 1).toUpperCase();
  const isLight = skin === "vtuber_pastel";

  if (!proxyUrl) {
    return (
      <span
        className={`flex ${sizeClass} shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
          isLight
            ? "bg-rose-200/80 text-rose-700 ring-1 ring-rose-300"
            : skin === "theater"
              ? "bg-amber-400/20 text-amber-200 ring-1 ring-amber-400/45"
              : "bg-white/18 text-white ring-1 ring-white/25"
        }`}
      >
        {initial}
      </span>
    );
  }

  return (
    <img
      src={proxyUrl}
      alt=""
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className={`${sizeClass} shrink-0 rounded-full object-cover ${
        isLight ? "ring-2 ring-pink-200/90" : "ring-1 ring-white/25"
      }`}
    />
  );
});
OverlayAvatar.displayName = "OverlayAvatar";

function renderOverlayEmots(
  text: string,
  emots: DanmakuEmot[] | undefined,
  serverPort: number,
  freezeStatic: boolean,
): React.ReactNode {
  if (!emots || emots.length === 0) return text;
  const emotMap = new Map<string, DanmakuEmot>();
  for (const em of emots) {
    if (em.token && em.url) emotMap.set(em.token, em);
  }
  if (emotMap.size === 0) return text;

  const escaped = [...emotMap.keys()]
    .sort((a, b) => b.length - a.length)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const re = new RegExp(`(${escaped.join("|")})`, "g");
  const parts = text.split(re);

  return parts.map((part, idx) => {
    const em = emotMap.get(part);
    if (!em) return <React.Fragment key={idx}>{part}</React.Fragment>;
    const src = buildChatImageProxyUrl(em.url, serverPort);
    if (!src) return <React.Fragment key={idx}>{part}</React.Fragment>;
    return (
      <StaticAwareSticker
        key={idx}
        src={src}
        alt={em.token}
        freezeStatic={freezeStatic}
        className="mx-0.5 inline-block h-[1.35em] w-auto align-text-bottom"
      />
    );
  });
}

function formatShortTime(ms: number): string {
  try {
    const d = new Date(ms);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  } catch {
    return "";
  }
}

const OverlayBadges: React.FC<{
  user?: LiveUser | null;
  showMedal: boolean;
  skin: DanmakuSkinId;
}> = React.memo(({ user, showMedal, skin }) => {
  if (!user) return null;
  const gb = getGuardBadge(user.guard_level);
  const medal = user.medal;
  const isPastel = skin === "vtuber_pastel";

  return (
    <>
      {user.is_anchor && (
        <span
          className={`shrink-0 rounded px-1 py-px text-[9px] font-bold ${
            isPastel ? "bg-rose-400 text-white" : "bg-amber-400 text-black"
          }`}
        >
          主播
        </span>
      )}
      {!user.is_anchor && user.is_admin && (
        <span
          className={`shrink-0 rounded px-1 py-px text-[9px] font-semibold ${
            isPastel
              ? "bg-sky-200/90 text-sky-800"
              : "bg-sky-500/30 text-sky-200 ring-1 ring-sky-400/45"
          }`}
        >
          房管
        </span>
      )}
      {gb && (
        <span
          className={`shrink-0 rounded px-1 py-px text-[9px] font-semibold ${
            isPastel
              ? user.guard_level === 1
                ? "bg-rose-200 text-rose-700"
                : user.guard_level === 2
                  ? "bg-violet-200 text-violet-700"
                  : "bg-sky-200 text-sky-700"
              : user.guard_level === 1
                ? "bg-rose-500/35 text-rose-100 ring-1 ring-rose-400/55"
                : user.guard_level === 2
                  ? "bg-violet-500/35 text-violet-100 ring-1 ring-violet-400/55"
                  : "bg-sky-500/30 text-sky-100 ring-1 ring-sky-400/50"
          }`}
        >
          {gb.label}
        </span>
      )}
      {showMedal && medal && medal.name && (
        <span
          className={`inline-flex shrink-0 items-center overflow-hidden rounded text-[9px] font-medium leading-none ${
            isPastel
              ? medal.is_lighted !== false
                ? "border border-pink-300 bg-pink-100/90 text-pink-700"
                : "border border-slate-300/70 bg-slate-100/80 text-slate-500"
              : medal.is_lighted !== false
                ? skin === "theater"
                  ? "border border-amber-400/45 bg-amber-500/20 text-amber-200"
                  : "border border-sky-400/40 bg-sky-500/20 text-sky-100"
                : "border border-white/15 bg-white/8 text-white/55"
          }`}
        >
          <span className="px-1 py-0.5">{medal.name}</span>
          <span className={isPastel ? "bg-pink-200/80 px-1 py-0.5 font-mono" : "bg-black/25 px-1 py-0.5 font-mono"}>
            {medal.level}
          </span>
        </span>
      )}
    </>
  );
});
OverlayBadges.displayName = "OverlayBadges";

interface OverlayRowProps {
  item: ChatFeedItem;
  skin: DanmakuSkinId;
  serverPort: number;
  opacity: number;
  fontScale: number;
  showAvatar: boolean;
  showMedal: boolean;
  showTimestamp: boolean;
  freezeStatic: boolean;
}

const DanmakuOverlayRow: React.FC<OverlayRowProps> = React.memo(
  ({
    item,
    skin,
    serverPort,
    opacity,
    fontScale,
    showAvatar,
    showMedal,
    showTimestamp,
    freezeStatic,
  }) => {
    const basePx = Math.round(13.5 * fontScale);
    const isMinimal = skin === "minimal";
    const isPastel = skin === "vtuber_pastel";
    const isBubble = skin === "bubble";
    const isCompact = skin === "compact_ticker";
    const cardAlpha = Math.max(0, Math.min(1, opacity));

    const nameColor =
      item.user?.name_color && /^#[0-9a-fA-F]{6}$/.test(item.user.name_color)
        ? item.user.name_color
        : undefined;

    // ── 1. Compact High-Throughput Single-Line Ticker (`compact_ticker`) ───
    if (isCompact) {
      const leftAccent =
        item.kind === "super_chat"
          ? "#38bdf8"
          : item.kind === "guard"
            ? "#22d3ee"
            : item.kind === "red_pocket"
              ? "#fb7185"
              : item.kind === "gift" && item.money.currency_status === "paid"
                ? "#f5b95f"
                : "rgba(255,255,255,0.28)";

      return (
        <div
          style={{
            fontSize: `${Math.round(12.5 * fontScale)}px`,
            backgroundColor: `rgba(11, 14, 21, ${(cardAlpha * 0.84).toFixed(2)})`,
            borderLeftColor: leftAccent,
            transform: "translate3d(0,0,0)",
          }}
          className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 rounded-r-lg border-l-[3px] px-2.5 py-1 leading-snug text-white shadow-sm"
        >
          {showTimestamp && (
            <span className="font-mono text-[9.5px] text-white/40">
              {formatShortTime(item.timestamp_ms)}
            </span>
          )}
          <OverlayBadges user={item.user} showMedal={showMedal} skin={skin} />
          <span
            style={nameColor ? { color: nameColor } : undefined}
            className="font-semibold text-amber-200/95"
          >
            {item.user?.name || "观众"}
          </span>
          {item.kind === "danmaku" && (
            <span className="break-words text-white/95">
              {item.reply_uname && (
                <span className="mr-1 text-[11px] text-pink-300">@{item.reply_uname}</span>
              )}
              {renderOverlayEmots(item.text, item.emots, serverPort, freezeStatic)}
            </span>
          )}
          {item.kind === "gift" && (
            <span className="text-amber-200">
              {item.action} <strong>{item.gift_name}</strong> ×{item.num}
              <span className="ml-1.5 rounded bg-amber-400/20 px-1 py-px font-mono text-[10px] font-bold text-amber-200">
                {formatMonetaryTag(item.money).label}
              </span>
            </span>
          )}
          {item.kind === "super_chat" && (
            <span className="text-sky-100">
              <span className="mr-1 rounded bg-sky-500/35 px-1 py-px font-mono text-[10px] font-bold text-sky-100">
                SC {formatMonetaryTag(item.money).label}
              </span>
              {item.message}
            </span>
          )}
          {item.kind === "guard" && (
            <span className="text-cyan-200">
              开通 {item.num}
              {item.unit} {item.gift_name}{" "}
              <span className="font-mono text-[10px] font-bold">
                {formatMonetaryTag(item.money).label}
              </span>
            </span>
          )}
          {item.kind === "red_pocket" && (
            <span className="text-rose-200">
              发起 {item.gift_name} ({formatMonetaryTag(item.money).label})
            </span>
          )}
          {item.kind === "interact" && (
            <span className="text-emerald-300">
              {item.action === "follow"
                ? "关注了直播间"
                : item.action === "share"
                  ? "分享了直播间"
                  : "进入了直播间"}
            </span>
          )}
          {item.kind === "entry_effect" && (
            <span className="text-amber-200">{item.copy_writing.replace(/<%|%>/g, "")}</span>
          )}
          {item.kind === "like" && (
            <span className="text-pink-300">♥ {item.like_text}</span>
          )}
          {item.kind === "system_notice" && (
            <span className="text-white/75">{item.message}</span>
          )}
        </div>
      );
    }

    // ── 2. Normal / Rich Danmaku ────────────────────────────────────────────
    if (item.kind === "danmaku") {
      const stickerUrl = item.sticker
        ? buildChatImageProxyUrl(item.sticker.url, serverPort)
        : null;

      if (isMinimal) {
        return (
          <div
            style={{
              fontSize: `${basePx}px`,
              textShadow: MINIMAL_TEXT_SHADOW,
              transform: "translate3d(0,0,0)",
            }}
            className="flex items-start gap-2 px-1 py-0.5 leading-snug text-white"
          >
            {showAvatar && (
              <OverlayAvatar user={item.user} serverPort={serverPort} skin={skin} sizeClass="h-5 w-5 mt-0.5" />
            )}
            <div className="min-w-0 flex-1 break-words">
              <span className="mr-1.5 inline-flex flex-wrap items-center gap-1 align-middle">
                <OverlayBadges user={item.user} showMedal={showMedal} skin={skin} />
                <span
                  style={nameColor ? { color: nameColor } : undefined}
                  className="font-bold text-amber-200"
                >
                  {item.user?.name || "观众"}
                </span>
              </span>
              {item.reply_uname && (
                <span className="mr-1 text-[11px] font-medium text-pink-200">
                  @{item.reply_uname}
                </span>
              )}
              {stickerUrl ? (
                <div className="mt-1">
                  <StaticAwareSticker
                    src={stickerUrl}
                    alt={item.text}
                    freezeStatic={freezeStatic}
                    className="max-h-16 max-w-[120px] rounded-md object-contain"
                  />
                </div>
              ) : (
                <span className="font-medium text-white">
                  {renderOverlayEmots(item.text, item.emots, serverPort, freezeStatic)}
                </span>
              )}
            </div>
          </div>
        );
      }

      if (isBubble) {
        return (
          <div
            style={{ fontSize: `${basePx}px`, transform: "translate3d(0,0,0)" }}
            className="flex items-start gap-2"
          >
            {showAvatar && (
              <OverlayAvatar user={item.user} serverPort={serverPort} skin={skin} sizeClass="h-7 w-7 mt-0.5" />
            )}
            <div className="min-w-0 flex-1">
              <div className="mb-0.5 flex flex-wrap items-center gap-1 px-0.5">
                <OverlayBadges user={item.user} showMedal={showMedal} skin={skin} />
                <span
                  style={{
                    color: nameColor ?? "#f8fafc",
                    textShadow: "0 1px 3px rgba(0,0,0,0.85)",
                  }}
                  className="text-[11.5px] font-bold"
                >
                  {item.user?.name || "观众"}
                </span>
                {showTimestamp && (
                  <span
                    style={{ textShadow: "0 1px 2px rgba(0,0,0,0.8)" }}
                    className="font-mono text-[9.5px] text-white/65"
                  >
                    {formatShortTime(item.timestamp_ms)}
                  </span>
                )}
              </div>
              <div
                style={{
                  backgroundColor: `rgba(17, 23, 38, ${Math.max(0.28, cardAlpha * 0.92).toFixed(2)})`,
                }}
                className="inline-block max-w-full rounded-2xl rounded-tl-sm border border-sky-300/25 px-3 py-1.5 text-white shadow-[0_6px_18px_rgba(0,0,0,0.28)]"
              >
                {item.reply_uname && (
                  <div className="mb-0.5 text-[10.5px] text-sky-300/90">
                    回复 @{item.reply_uname}
                  </div>
                )}
                {stickerUrl ? (
                  <StaticAwareSticker
                    src={stickerUrl}
                    alt={item.text}
                    freezeStatic={freezeStatic}
                    className="max-h-16 max-w-[120px] rounded-lg object-contain"
                  />
                ) : (
                  <div className="break-words leading-snug">
                    {renderOverlayEmots(item.text, item.emots, serverPort, freezeStatic)}
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      }

      if (isPastel) {
        return (
          <div
            style={{
              fontSize: `${basePx}px`,
              backgroundColor: `rgba(255, 249, 247, ${Math.max(0.55, cardAlpha * 0.96).toFixed(2)})`,
              transform: "translate3d(0,0,0)",
            }}
            className="flex items-start gap-2 rounded-2xl border border-pink-200/90 px-3 py-2 text-[#33243b] shadow-[0_6px_18px_rgba(244,114,182,0.14)]"
          >
            {showAvatar && (
              <OverlayAvatar user={item.user} serverPort={serverPort} skin={skin} sizeClass="h-6 w-6 mt-0.5" />
            )}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1 leading-tight">
                <OverlayBadges user={item.user} showMedal={showMedal} skin={skin} />
                <span
                  style={nameColor ? { color: nameColor } : undefined}
                  className="text-[12px] font-bold text-[#7a3b69]"
                >
                  {item.user?.name || "观众"}
                </span>
                {showTimestamp && (
                  <span className="ml-auto font-mono text-[9.5px] text-[#9b7a91]">
                    {formatShortTime(item.timestamp_ms)}
                  </span>
                )}
              </div>
              {item.reply_uname && (
                <div className="mt-0.5 text-[10.5px] text-rose-500">
                  回复 @{item.reply_uname}
                </div>
              )}
              {stickerUrl ? (
                <div className="mt-1">
                  <StaticAwareSticker
                    src={stickerUrl}
                    alt={item.text}
                    freezeStatic={freezeStatic}
                    className="max-h-16 max-w-[120px] rounded-xl object-contain"
                  />
                </div>
              ) : (
                <div className="mt-0.5 break-words font-medium leading-snug text-[#2d2135]">
                  {renderOverlayEmots(item.text, item.emots, serverPort, freezeStatic)}
                </div>
              )}
            </div>
          </div>
        );
      }

      // Default: `theater` (歌匣剧场黑金)
      return (
        <div
          style={{
            fontSize: `${basePx}px`,
            backgroundColor: `rgba(12, 14, 22, ${(cardAlpha * 0.92).toFixed(2)})`,
            transform: "translate3d(0,0,0)",
          }}
          className="flex items-start gap-2 rounded-xl border border-amber-300/20 px-3 py-2 text-white shadow-[0_8px_22px_rgba(0,0,0,0.34)]"
        >
          {showAvatar && (
            <OverlayAvatar user={item.user} serverPort={serverPort} skin={skin} sizeClass="h-6 w-6 mt-0.5" />
          )}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1 leading-tight">
              <OverlayBadges user={item.user} showMedal={showMedal} skin={skin} />
              <span
                style={nameColor ? { color: nameColor } : undefined}
                className="text-[12px] font-semibold text-amber-100/95"
              >
                {item.user?.name || "观众"}
              </span>
              {showTimestamp && (
                <span className="ml-auto font-mono text-[9.5px] text-white/40">
                  {formatShortTime(item.timestamp_ms)}
                </span>
              )}
            </div>
            {item.reply_uname && (
              <div className="mt-0.5 text-[10.5px] text-amber-300/80">
                回复 <span className="font-medium">@{item.reply_uname}</span>
              </div>
            )}
            {stickerUrl ? (
              <div className="mt-1">
                <StaticAwareSticker
                  src={stickerUrl}
                  alt={item.text}
                  freezeStatic={freezeStatic}
                  className="max-h-16 max-w-[120px] rounded-lg object-contain"
                />
              </div>
            ) : (
              <div className="mt-0.5 break-words leading-snug text-white/95">
                {renderOverlayEmots(item.text, item.emots, serverPort, freezeStatic)}
              </div>
            )}
          </div>
        </div>
      );
    }

    // ── 3. SuperChat Card ───────────────────────────────────────────────────
    if (item.kind === "super_chat") {
      const moneyTag = formatMonetaryTag(item.money);
      const headerBg = item.bg_bottom_color || "#2A60B2";
      return (
        <div
          style={{
            fontSize: `${basePx}px`,
            borderColor: isPastel ? "#f9a8d4" : `${headerBg}cc`,
            transform: "translate3d(0,0,0)",
          }}
          className={`overflow-hidden border text-white shadow-[0_8px_24px_rgba(0,0,0,0.32)] ${
            isBubble || isPastel ? "rounded-2xl" : "rounded-xl"
          }`}
        >
          <div
            style={{ backgroundColor: `${headerBg}f2` }}
            className="flex items-center gap-2 px-3 py-1.5"
          >
            {showAvatar && (
              <OverlayAvatar user={item.user} serverPort={serverPort} skin={skin} sizeClass="h-6 w-6" />
            )}
            <span className="min-w-0 flex-1 truncate text-[12px] font-bold">
              {item.user?.name || "SC 观众"}
            </span>
            <span className="shrink-0 rounded-full bg-black/30 px-2 py-0.5 font-mono text-[11px] font-bold text-amber-200">
              SC {moneyTag.label}
            </span>
          </div>
          <div
            style={{ backgroundColor: `${headerBg}cc` }}
            className="break-words px-3 py-2 leading-snug font-medium"
          >
            {item.message}
          </div>
        </div>
      );
    }

    // ── 4. Gift & Blind-Box Card ────────────────────────────────────────────
    if (item.kind === "gift") {
      const moneyTag = formatMonetaryTag(item.money);
      const giftIconUrl = buildChatImageProxyUrl(item.gift_icon, serverPort);
      const isPaid = item.money.currency_status === "paid";

      if (isMinimal) {
        return (
          <div
            style={{
              fontSize: `${basePx}px`,
              textShadow: MINIMAL_TEXT_SHADOW,
              transform: "translate3d(0,0,0)",
            }}
            className="flex items-center gap-1.5 px-1 py-0.5 text-amber-200"
          >
            <Gift className="h-3.5 w-3.5 shrink-0 text-amber-300" />
            <span className="font-bold text-white">{item.user?.name || "观众"}</span>
            <span className="text-white/85">
              {item.blind_gift
                ? `开 ${item.blind_gift.original_gift_name} 爆出`
                : item.action}
            </span>
            <span className="font-bold text-amber-300">
              {item.gift_name} ×{item.num}
            </span>
            <span className="rounded bg-black/55 px-1.5 py-px font-mono text-[10.5px] font-bold text-amber-200">
              {moneyTag.label}
            </span>
          </div>
        );
      }

      return (
        <div
          style={{
            fontSize: `${basePx}px`,
            backgroundColor: isPastel
              ? isPaid
                ? "rgba(255, 245, 228, 0.94)"
                : "rgba(255, 250, 248, 0.88)"
              : isPaid
                ? `rgba(42, 30, 14, ${Math.max(0.55, cardAlpha).toFixed(2)})`
                : `rgba(18, 21, 30, ${(cardAlpha * 0.85).toFixed(2)})`,
            transform: "translate3d(0,0,0)",
          }}
          className={`flex items-center gap-2.5 border px-3 py-1.5 shadow-sm ${
            isBubble || isPastel ? "rounded-2xl" : "rounded-xl"
          } ${
            isPastel
              ? isPaid
                ? "border-amber-300 text-[#4d3212]"
                : "border-pink-200/80 text-[#5e4b5b]"
              : isPaid
                ? "border-amber-400/45 text-amber-50"
                : "border-white/12 text-white/85"
          }`}
        >
          {giftIconUrl ? (
            <img
              src={giftIconUrl}
              alt=""
              loading="lazy"
              decoding="async"
              className="h-7 w-7 shrink-0 object-contain"
              onError={(e) => {
                (e.currentTarget as HTMLImageElement).style.display = "none";
              }}
            />
          ) : (
            <div
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                isPastel
                  ? "bg-amber-200/80 text-amber-700"
                  : isPaid
                    ? "bg-amber-400/20 text-amber-300"
                    : "bg-white/10 text-white/65"
              }`}
            >
              <Gift className="h-4 w-4" />
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0 truncate text-[12px]">
                <span className="font-bold">{item.user?.name || "观众"}</span>{" "}
                <span className="opacity-80">
                  {item.blind_gift
                    ? `开 ${item.blind_gift.original_gift_name} 爆出`
                    : item.action}
                </span>{" "}
                <span className={`font-bold ${isPastel ? "text-amber-700" : "text-amber-300"}`}>
                  {item.gift_name}
                </span>
                <span className="ml-1 font-mono text-[11px] font-bold">×{item.num}</span>
              </div>
              <span
                className={`shrink-0 rounded-full px-2 py-0.5 font-mono text-[10.5px] font-bold ${
                  isPaid
                    ? isPastel
                      ? "bg-amber-400 text-[#3c2306]"
                      : "bg-amber-400/90 text-black"
                    : isPastel
                      ? "bg-pink-100 text-pink-600"
                      : "bg-white/12 text-white/75"
                }`}
              >
                {moneyTag.label}
              </span>
            </div>
            {item.blind_gift && (
              <div className="mt-0.5 text-[10px] opacity-80">
                {formatBlindBoxDetail(item.blind_gift)}
              </div>
            )}
          </div>
        </div>
      );
    }

    // ── 5. Guard Purchase Card ──────────────────────────────────────────────
    if (item.kind === "guard") {
      const moneyTag = formatMonetaryTag(item.money);
      return (
        <div
          style={{ fontSize: `${basePx}px`, transform: "translate3d(0,0,0)" }}
          className={`flex items-center gap-2.5 border px-3 py-2 shadow-md ${
            isBubble || isPastel ? "rounded-2xl" : "rounded-xl"
          } ${
            isPastel
              ? "border-sky-300 bg-gradient-to-r from-sky-100/95 via-indigo-100/95 to-pink-100/95 text-[#223556]"
              : "border-cyan-400/50 bg-gradient-to-r from-sky-900/90 via-indigo-900/85 to-slate-900/90 text-white"
          }`}
        >
          <div
            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
              isPastel ? "bg-sky-300/70 text-sky-800" : "bg-cyan-400/20 text-cyan-300"
            }`}
          >
            <Shield className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <div className="truncate text-[12px] font-bold">
                {item.user?.name || "大航海"} 开通了 {item.num}
                {item.unit} {item.gift_name}
              </div>
              <span
                className={`shrink-0 rounded-full px-2 py-0.5 font-mono text-[10.5px] font-bold ${
                  isPastel ? "bg-sky-500 text-white" : "bg-cyan-400/25 text-cyan-200"
                }`}
              >
                {moneyTag.label}
              </span>
            </div>
            {item.toast_msg && (
              <div className="mt-0.5 truncate text-[10.5px] opacity-80">{item.toast_msg}</div>
            )}
          </div>
        </div>
      );
    }

    // ── 6. Red Pocket Card ──────────────────────────────────────────────────
    if (item.kind === "red_pocket") {
      const moneyTag = formatMonetaryTag(item.money);
      return (
        <div
          style={{ fontSize: `${basePx}px`, transform: "translate3d(0,0,0)" }}
          className={`flex items-center justify-between gap-2 border px-3 py-1.5 shadow-sm ${
            isBubble || isPastel ? "rounded-2xl" : "rounded-xl"
          } ${
            isPastel
              ? "border-rose-300 bg-rose-100/95 text-rose-900"
              : "border-rose-400/50 bg-gradient-to-r from-rose-950/90 to-red-900/80 text-rose-50"
          }`}
        >
          <div className="flex min-w-0 items-center gap-1.5 text-[12px]">
            <Sparkles className={`h-3.5 w-3.5 shrink-0 ${isPastel ? "text-rose-500" : "text-amber-300"}`} />
            <span className="truncate font-bold">{item.user?.name || "红包老板"}</span>
            <span className="shrink-0 opacity-85">发起了 {item.gift_name}</span>
          </div>
          <span
            className={`shrink-0 rounded-full px-2 py-0.5 font-mono text-[10.5px] font-bold ${
              isPastel ? "bg-rose-400 text-white" : "bg-black/30 text-amber-200"
            }`}
          >
            {moneyTag.label}
          </span>
        </div>
      );
    }

    // ── 7. Entry / Follow / Like / System Notice ────────────────────────────
    const fallbackText =
      item.kind === "entry_effect"
        ? item.copy_writing.replace(/<%|%>/g, "")
        : item.kind === "interact"
          ? `${item.user?.name || "观众"} ${
              item.action === "follow"
                ? "关注了直播间"
                : item.action === "share"
                  ? "分享了直播间"
                  : "进入了直播间"
            }`
          : item.kind === "like"
            ? `♥ ${item.user?.name || "观众"} ${item.like_text}`
            : item.message;

    return (
      <div
        style={{
          fontSize: `${Math.round(11.5 * fontScale)}px`,
          textShadow: isMinimal ? MINIMAL_TEXT_SHADOW : undefined,
          transform: "translate3d(0,0,0)",
        }}
        className={`px-2.5 py-1 text-center font-medium ${
          isMinimal
            ? "text-emerald-200"
            : isPastel
              ? "rounded-full border border-pink-200/80 bg-white/80 text-[#7d5873]"
              : "rounded-lg bg-black/40 text-emerald-300"
        }`}
      >
        {fallbackText}
      </div>
    );
  },
);
DanmakuOverlayRow.displayName = "DanmakuOverlayRow";

/**
 * Pure transparent OBS Browser Source & Spout2 `SpoutHudAtlas` Danmaku Renderer.
 *
 * Shared 1:1 across:
 * - OBS Browser Source (`overlay.html?widget=danmaku`)
 * - Spout2 `Canto - Danmaku` (`SpoutHudAtlas` zero-extra-WebView2 tile)
 * - Darkroom `07 弹幕姬` 4-backdrop reference monitor
 * - `06 全包舞台` (`StageCompositeView` front/back avatar plane sandwich)
 *
 * Performance invariants (Phase 2 Pre-Gate):
 * - Root uses `contain: strict` so high-frequency rich-text mutations never trigger parent reflow
 * - Strictly caps rendered DOM nodes to `overlay_max_items` (default 24)
 * - Supports static-frame `<canvas>` freezing for animated WebP stickers in Spout2 mode
 */
export const DanmakuOverlayWidget: React.FC<DanmakuOverlayWidgetProps> = ({
  serverPort = 29580,
  config: configProp,
  width,
  height,
  isSpout = false,
  demoWhenIdle = false,
  forceDemoOnly = false,
  fillParent = false,
}) => {
  const { state: liveFeed } = useChatFeedStream(!forceDemoOnly, serverPort);

  const effectiveCfg = useMemo(
    () =>
      resolveDanmakuConfig({
        ...liveFeed.config,
        ...(configProp ?? {}),
      }),
    [liveFeed.config, configProp],
  );

  const skin = normalizeDanmakuSkin(effectiveCfg.skin);
  const freezeStatic = Boolean(isSpout && effectiveCfg.spout_static_stickers);
  const maxItems = Math.max(6, Math.min(80, effectiveCfg.overlay_max_items));

  const usingDemo = forceDemoOnly || (demoWhenIdle && liveFeed.items.length === 0);

  const rawItems: ChatFeedItem[] = useMemo(() => {
    const source = usingDemo ? DEMO_DANMAKU_ITEMS : liveFeed.items;
    return source.filter((item) => {
      if (item.kind === "gift") {
        if (!effectiveCfg.show_gifts) return false;
        if (!effectiveCfg.show_free_gifts && item.money.currency_status === "free") return false;
      }
      if (item.kind === "super_chat" && !effectiveCfg.show_super_chat) return false;
      if (item.kind === "guard" && !effectiveCfg.show_guard) return false;
      if (item.kind === "red_pocket" && !effectiveCfg.show_red_pocket) return false;
      if (item.kind === "like" && !effectiveCfg.show_like) return false;
      return true;
    });
  }, [
    usingDemo,
    liveFeed.items,
    effectiveCfg.show_gifts,
    effectiveCfg.show_free_gifts,
    effectiveCfg.show_super_chat,
    effectiveCfg.show_guard,
    effectiveCfg.show_red_pocket,
    effectiveCfg.show_like,
  ]);

  // Defer high-frequency bursts gracefully and strictly bound visible DOM items
  const deferredItems = useDeferredValue(rawItems);
  const visibleItems = useMemo(
    () => deferredItems.slice(-maxItems),
    [deferredItems, maxItems],
  );

  const activeSuperChats: ActiveSuperChat[] = useMemo(() => {
    if (!effectiveCfg.show_sc_ticker || !effectiveCfg.show_super_chat) return [];
    return usingDemo ? buildDemoActiveSuperChats() : liveFeed.activeSuperChats;
  }, [
    effectiveCfg.show_sc_ticker,
    effectiveCfg.show_super_chat,
    usingDemo,
    liveFeed.activeSuperChats,
  ]);

  const listRef = useRef<HTMLDivElement | null>(null);
  const lastSeq = visibleItems.length > 0 ? visibleItems[visibleItems.length - 1].seq : 0;

  useEffect(() => {
    const el = listRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [lastSeq, visibleItems.length, skin]);

  const boxW = width ?? effectiveCfg.overlay_width;
  const boxH = height ?? effectiveCfg.overlay_height;

  const tickerText = useMemo(() => {
    if (effectiveCfg.enter_mode === "off") return null;
    if (usingDemo) return "进房路人 进入了直播间";
    const t = liveFeed.latestTicker;
    if (!t) return null;
    if (t.kind === "interact") return `${t.user?.name || "观众"} 进入了直播间`;
    if (t.kind === "like") return `♥ ${t.user?.name || "观众"} ${t.like_text}`;
    if (t.kind === "entry_effect") return t.copy_writing.replace(/<%|%>/g, "");
    return null;
  }, [effectiveCfg.enter_mode, usingDemo, liveFeed.latestTicker]);

  return (
    <div
      data-canto-danmaku-skin={skin}
      style={{
        width: fillParent ? "100%" : `${boxW}px`,
        height: fillParent ? "100%" : `${boxH}px`,
        contain: "strict",
        background: "transparent",
        backgroundColor: "rgba(0, 0, 0, 0)",
      }}
      className="relative flex flex-col overflow-hidden select-none"
    >
      {/* Top Pinned Active SuperChat Countdown Pills */}
      {activeSuperChats.length > 0 && (
        <div className="shrink-0">
          <SuperChatTickerBar
            activeSuperChats={activeSuperChats}
            serverPort={serverPort}
            compact
          />
        </div>
      )}

      {/* Bottom-Anchored Self-Scrolling Stream with Top Soft Fade Mask */}
      <div
        ref={listRef}
        style={{
          maskImage: "linear-gradient(to bottom, transparent 0%, black 7%, black 100%)",
          WebkitMaskImage: "linear-gradient(to bottom, transparent 0%, black 7%, black 100%)",
        }}
        className={`flex min-h-0 flex-1 flex-col justify-end overflow-hidden px-2 py-2 ${
          skin === "compact_ticker" ? "gap-1" : "gap-1.5"
        }`}
      >
        {visibleItems.map((item) => (
          <DanmakuOverlayRow
            key={item.id}
            item={item}
            skin={skin}
            serverPort={serverPort}
            opacity={effectiveCfg.overlay_opacity}
            fontScale={effectiveCfg.font_scale}
            showAvatar={effectiveCfg.show_avatar}
            showMedal={effectiveCfg.show_medal}
            showTimestamp={effectiveCfg.show_timestamp}
            freezeStatic={freezeStatic}
          />
        ))}
      </div>

      {/* Low-Priority Enter / Like Ticker Footer */}
      {tickerText && (
        <div
          style={{
            textShadow: skin === "minimal" ? MINIMAL_TEXT_SHADOW : undefined,
          }}
          className={`shrink-0 truncate px-2.5 py-1 text-[10.5px] ${
            skin === "minimal"
              ? "text-white/80"
              : skin === "vtuber_pastel"
                ? "mx-2 mb-1 rounded-full border border-pink-200/80 bg-white/80 text-[#7d5873]"
                : "mx-2 mb-1 rounded-lg bg-black/45 text-white/65"
          }`}
        >
          {tickerText}
        </div>
      )}
    </div>
  );
};
