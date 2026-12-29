import React, { useState } from "react";
import { Ban, Copy, Gift, Shield, Sparkles } from "lucide-react";
import {
  getDouyinVipBadge,
  getGuardBadge,
  type ChatFeedItem,
  type DanmakuEmot,
  type LiveUser,
} from "../../types";
import {
  buildChatImageProxyUrl,
  formatBlindBoxDetail,
  formatMonetaryTag,
} from "./formatMoney";
import { hasAccompanyingTextWithSticker } from "./platform/eventContract";

interface DanmakuItemRowProps {
  item: ChatFeedItem;
  serverPort: number;
  showAvatar?: boolean;
  showMedal?: boolean;
  showTimestamp?: boolean;
  animateEmots?: boolean;
  fontScale?: number;
  variant?: "floating" | "rack";
  onCopyText?: (text: string) => void;
  onBlockUid?: (uid: string, name: string) => void;
}

function formatClock(ms: number): string {
  try {
    const d = new Date(ms);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
  } catch {
    return "";
  }
}

const AvatarBadge: React.FC<{ user?: LiveUser | null; serverPort: number }> = ({
  user,
  serverPort,
}) => {
  const [failed, setFailed] = useState(false);
  if (!user) return null;
  const proxyUrl = failed
    ? null
    : buildChatImageProxyUrl(user.avatar_url, serverPort, { avatarThumb: true });
  const initial = (user.name || "?").trim().slice(0, 1).toUpperCase();

  if (!proxyUrl) {
    return (
      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-white/12 text-[10px] font-bold text-white/80">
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
      className="h-5 w-5 shrink-0 rounded-full object-cover ring-1 ring-white/15"
    />
  );
};

function renderTextWithEmots(
  text: string,
  emots: DanmakuEmot[] | undefined,
  serverPort: number,
  animateEmots = true,
): React.ReactNode {
  const cleanText = text.includes("[UPOWER_")
    ? text.replace(/\[UPOWER_\d+_([^[\]]{1,32})\]/g, "[$1]")
    : text;
  if (!Array.isArray(emots) || emots.length === 0) return cleanText;
  const emotMap = new Map<string, DanmakuEmot>();
  for (const em of emots) {
    if (em.token && (em.animated_url || em.url)) emotMap.set(em.token, em);
  }
  if (emotMap.size === 0) return cleanText;

  const escapedTokens = [...emotMap.keys()]
    .sort((a, b) => b.length - a.length)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const re = new RegExp(`(${escapedTokens.join("|")})`, "g");
  const parts = text.split(re);

  return parts.map((part, idx) => {
    const em = emotMap.get(part);
    if (!em) {
      const humanized = part.includes("[UPOWER_")
        ? part.replace(/\[UPOWER_\d+_([^[\]]{1,32})\]/g, "[$1]")
        : part;
      return <React.Fragment key={idx}>{humanized}</React.Fragment>;
    }
    const preferredRaw = animateEmots
      ? em.animated_url || em.url
      : em.static_url || em.url || em.animated_url;
    const src = buildChatImageProxyUrl(preferredRaw, serverPort);
    const fallbackSrc =
      em.static_url && em.static_url !== preferredRaw
        ? buildChatImageProxyUrl(em.static_url, serverPort)
        : null;
    if (!src) return <React.Fragment key={idx}>{part}</React.Fragment>;
    return (
      <img
        key={idx}
        src={src}
        alt={em.token}
        title={em.token}
        loading="lazy"
        className="mx-0.5 inline-block h-[1.35em] w-auto align-text-bottom"
        onError={(e) => {
          const img = e.currentTarget as HTMLImageElement;
          if (fallbackSrc && img.dataset.fallbackTried !== "1") {
            img.dataset.fallbackTried = "1";
            img.src = fallbackSrc;
            return;
          }
          img.replaceWith(document.createTextNode(em.token));
        }}
      />
    );
  });
}

const UserIdentityLine: React.FC<{
  user?: LiveUser | null;
  showMedal: boolean;
  timestampMs: number;
  showTimestamp: boolean;
  isFloating: boolean;
}> = ({ user, showMedal, timestampMs, showTimestamp, isFloating }) => {
  if (!user) return null;
  const isDouyin = user.platform === "douyin";
  const gb = isDouyin ? null : getGuardBadge(user.guard_level);
  const dyVip = getDouyinVipBadge(user.douyin_vip);
  const medal = user.medal;
  const nameColor = user.name_color && /^#[0-9a-fA-F]{6}$/.test(user.name_color) ? user.name_color : undefined;

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1 leading-tight">
      {isDouyin && (
        <span
          className={`rounded px-1 py-px text-[9px] font-bold ${
            isFloating
              ? "bg-cyan-500/25 text-cyan-200 ring-1 ring-cyan-400/45"
              : "bg-cyan-500/15 text-cyan-700 ring-1 ring-cyan-500/35 dark:text-cyan-300"
          }`}
        >
          抖音
        </span>
      )}
      {user.is_anchor && (
        <span className="rounded bg-amber-400/90 px-1 py-px text-[9px] font-bold text-black">
          主播
        </span>
      )}
      {!user.is_anchor && user.is_admin && (
        <span className="rounded bg-sky-500/25 px-1 py-px text-[9px] font-semibold text-sky-300 ring-1 ring-sky-400/40">
          房管
        </span>
      )}
      {gb && (
        <span
          className={`rounded px-1 py-px text-[9px] font-semibold ${
            user.guard_level === 1
              ? "bg-rose-500/30 text-rose-200 ring-1 ring-rose-400/50"
              : user.guard_level === 2
              ? "bg-violet-500/30 text-violet-200 ring-1 ring-violet-400/50"
              : "bg-sky-500/25 text-sky-200 ring-1 ring-sky-400/45"
          }`}
        >
          {gb.label}
        </span>
      )}
      {dyVip && (
        <span
          className={`rounded px-1 py-px text-[9px] font-semibold ${
            user.douyin_vip === "yearly"
              ? "bg-amber-500/30 text-amber-200 ring-1 ring-amber-400/50"
              : "bg-cyan-500/25 text-cyan-200 ring-1 ring-cyan-400/45"
          }`}
        >
          {dyVip.label}
        </span>
      )}
      {showMedal && medal && medal.name && (
        <span
          className={`inline-flex items-center overflow-hidden rounded text-[9px] font-medium leading-none ${
            medal.is_lighted !== false
              ? isFloating
                ? "border border-amber-400/40 bg-amber-500/15 text-amber-200"
                : "border border-[var(--canto-accent)]/50 bg-[var(--canto-accent-soft)] text-[var(--canto-accent)]"
              : isFloating
              ? "border border-white/15 bg-white/5 text-white/45"
              : "border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-muted)]"
          }`}
        >
          <span className="px-1 py-0.5">{medal.name}</span>
          <span className="bg-black/20 px-1 py-0.5 font-mono">{medal.level}</span>
        </span>
      )}
      {isDouyin && (user.wealth_level ?? 0) > 0 && (
        <span
          className={`rounded px-1 py-px font-mono text-[9px] font-semibold ${
            isFloating
              ? "bg-amber-400/15 text-amber-200 ring-1 ring-amber-400/35"
              : "bg-amber-500/12 text-amber-700 ring-1 ring-amber-500/30 dark:text-amber-300"
          }`}
        >
          荣誉 Lv.{user.wealth_level}
        </span>
      )}
      <span
        style={nameColor ? { color: nameColor } : undefined}
        className={`break-all font-semibold ${
          isFloating ? "text-white/95" : "text-[var(--canto-ink-secondary)]"
        }`}
      >
        {user.name}
      </span>
      {showTimestamp && (
        <span
          className={`ml-auto shrink-0 font-mono text-[9px] ${
            isFloating ? "text-white/40" : "text-[var(--canto-ink-muted)]"
          }`}
        >
          {formatClock(timestampMs)}
        </span>
      )}
    </div>
  );
};

export const DanmakuItemRow: React.FC<DanmakuItemRowProps> = React.memo(
  ({
    item,
    serverPort,
    showAvatar = true,
    showMedal = true,
    showTimestamp = true,
    animateEmots = true,
    fontScale = 1,
    variant = "floating",
    onCopyText,
    onBlockUid,
  }) => {
    const isFloating = variant === "floating";
    const [stickerLoadFailed, setStickerLoadFailed] = useState(false);
    const textStyle: React.CSSProperties = {
      fontSize: `${Math.round(13 * fontScale)}px`,
    };

    const actionButtons =
      !isFloating && (onCopyText || onBlockUid) ? (
        <div className="pointer-events-auto absolute right-1.5 top-1.5 hidden items-center gap-1 rounded bg-[var(--canto-bg-elevated)]/95 p-0.5 shadow-sm ring-1 ring-[var(--canto-hairline)] group-hover:flex">
          {onCopyText && (item.kind === "danmaku" || item.kind === "super_chat") && (
            <button
              type="button"
              onClick={() =>
                onCopyText(item.kind === "danmaku" ? item.text : item.message)
              }
              title="复制内容"
              className="rounded p-1 text-[var(--canto-ink-muted)] hover:bg-[var(--canto-surface)] hover:text-[var(--canto-ink)]"
            >
              <Copy className="h-3 w-3" />
            </button>
          )}
          {onBlockUid && item.user && item.user.uid && item.user.uid !== "0" && (
            <button
              type="button"
              onClick={() => onBlockUid(item.user!.uid, item.user!.name)}
              title={`屏蔽该用户 (UID ${item.user.uid})`}
              className="rounded p-1 text-[var(--canto-ink-muted)] hover:bg-rose-500/15 hover:text-rose-400"
            >
              <Ban className="h-3 w-3" />
            </button>
          )}
        </div>
      ) : null;

    // ── 1. Normal / Rich Danmaku ────────────────────────────────────────────
    if (item.kind === "danmaku") {
      const primaryStickerRaw = animateEmots
        ? item.sticker?.animated_url || item.sticker?.url
        : item.sticker?.static_url || item.sticker?.url || item.sticker?.animated_url;
      const stickerUrl = primaryStickerRaw
        ? buildChatImageProxyUrl(primaryStickerRaw, serverPort)
        : null;
      const stickerFallbackUrl =
        item.sticker?.static_url && item.sticker.static_url !== primaryStickerRaw
          ? buildChatImageProxyUrl(item.sticker.static_url, serverPort)
          : null;
      const hasInlineEmots = Array.isArray(item.emots) && item.emots.length > 0;
      const showTextWithSticker = hasAccompanyingTextWithSticker(
        item.text,
        hasInlineEmots
          ? [{ type: "emot", token: item.emots![0].token, url: item.emots![0].url }]
          : [{ type: "text", text: item.text }],
        item.sticker,
      );
      const rawFallbackLabel =
        (item.sticker?.label && item.sticker.label.trim()) ||
        (item.text && item.text.trim()) ||
        item.sticker?.token ||
        "表情";
      const cleanStickerLabel = rawFallbackLabel
        .replace(/^upower_/i, "")
        .replace(/\[UPOWER_\d+_([^[\]]{1,32})\]/g, "$1")
        .replace(/^\[|\]$/g, "");
      return (
        <div
          style={textStyle}
          className={`group relative flex items-start gap-2 rounded-lg px-2.5 py-1.5 transition-colors ${
            isFloating
              ? "bg-black/25 text-white hover:bg-black/35"
              : "border border-[var(--canto-hairline)] bg-[var(--canto-rack-surface)] text-[var(--canto-ink)]"
          }`}
        >
          {showAvatar && <AvatarBadge user={item.user} serverPort={serverPort} />}
          <div className="min-w-0 flex-1">
            <UserIdentityLine
              user={item.user}
              showMedal={showMedal}
              timestampMs={item.timestamp_ms}
              showTimestamp={showTimestamp}
              isFloating={isFloating}
            />
            {item.reply_uname && (
              <div className="mt-0.5 text-[10px] opacity-70">
                回复 <span className="font-medium text-pink-300">@{item.reply_uname}</span>
              </div>
            )}
            {stickerUrl && !stickerLoadFailed && (
              <div className="mt-1 flex items-center gap-2">
                <img
                  src={stickerUrl}
                  alt={cleanStickerLabel}
                  loading="lazy"
                  className="max-h-16 max-w-[144px] w-auto rounded-md object-contain"
                  onError={(e) => {
                    const img = e.currentTarget as HTMLImageElement;
                    if (stickerFallbackUrl && img.dataset.fallbackTried !== "1") {
                      img.dataset.fallbackTried = "1";
                      img.src = stickerFallbackUrl;
                      return;
                    }
                    setStickerLoadFailed(true);
                  }}
                />
              </div>
            )}
            {stickerUrl && stickerLoadFailed && !showTextWithSticker && (
              <div className="mt-1">
                <span className="inline-block rounded bg-fuchsia-500/20 px-2 py-0.5 text-[11px] font-semibold ring-1 ring-fuchsia-400/40">
                  [{cleanStickerLabel}]
                </span>
              </div>
            )}
            {(!stickerUrl || showTextWithSticker) && (
              <div className="mt-0.5 break-words leading-snug">
                {renderTextWithEmots(item.text, item.emots, serverPort, animateEmots)}
              </div>
            )}
          </div>
          {actionButtons}
        </div>
      );
    }

    // ── 2. SuperChat Card ───────────────────────────────────────────────────
    if (item.kind === "super_chat") {
      const moneyTag = formatMonetaryTag(item.money);
      const headerBg = item.bg_bottom_color || "#2A60B2";
      return (
        <div
          style={{ ...textStyle, borderColor: `${headerBg}aa` }}
          className="group relative overflow-hidden rounded-lg border text-white shadow-sm"
        >
          <div
            style={{ backgroundColor: `${headerBg}ee` }}
            className="flex items-center gap-2 px-2.5 py-1.5"
          >
            {showAvatar && <AvatarBadge user={item.user} serverPort={serverPort} />}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="break-all text-[12px] font-bold">
                  {item.user?.name || "SC 观众"}
                </span>
                <span
                  title={moneyTag.tooltip}
                  className="shrink-0 rounded-full bg-black/30 px-2 py-0.5 font-mono text-[11px] font-bold text-amber-200"
                >
                  SC {moneyTag.label}
                </span>
              </div>
            </div>
          </div>
          <div
            style={{ backgroundColor: `${headerBg}b8` }}
            className="break-words px-2.5 py-2 leading-snug"
          >
            {item.message}
          </div>
          {actionButtons}
        </div>
      );
    }

    // ── 3. Gift & Blind-Box Card ────────────────────────────────────────────
    if (item.kind === "gift") {
      const moneyTag = formatMonetaryTag(item.money);
      const giftIconUrl = buildChatImageProxyUrl(
        item.gift_webp || item.gift_icon,
        serverPort,
      );
      const isPaid = item.money.currency_status === "paid";
      return (
        <div
          style={textStyle}
          className={`group relative flex items-center gap-2 rounded-lg border px-2.5 py-1.5 ${
            isPaid
              ? isFloating
                ? "border-amber-400/35 bg-amber-500/15 text-amber-50"
                : "border-[var(--canto-accent)]/50 bg-[var(--canto-accent-soft)] text-[var(--canto-ink)]"
              : isFloating
              ? "border-white/10 bg-white/8 text-white/80"
              : "border-[var(--canto-hairline)] bg-[var(--canto-rack-surface)] text-[var(--canto-ink-secondary)]"
          }`}
        >
          {giftIconUrl ? (
            <img
              src={giftIconUrl}
              alt=""
              loading="lazy"
              className="h-7 w-7 shrink-0 rounded object-contain"
              onError={(e) => {
                (e.currentTarget as HTMLImageElement).style.display = "none";
              }}
            />
          ) : (
            <span
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md ${
                isFloating
                  ? "bg-amber-400/20 text-amber-300"
                  : "bg-[var(--canto-accent-soft)] text-[var(--canto-accent)]"
              }`}
            >
              <Gift className="h-4 w-4" />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1 leading-tight">
              <span className="font-semibold">{item.user?.name || "观众"}</span>
              <span className="opacity-75">
                {item.blind_gift
                  ? `开 ${item.blind_gift.original_gift_name} ${item.blind_gift.gift_action || "爆出"}`
                  : item.action || "投喂"}
              </span>
              <span className={`font-bold ${isFloating ? "text-amber-300" : "text-[var(--canto-accent)]"}`}>
                {item.gift_name}
              </span>
              <span className={`font-mono font-bold ${isFloating ? "text-amber-200" : "text-[var(--canto-accent)]"}`}>
                ×{item.num}
              </span>
              <span
                title={moneyTag.tooltip}
                className={`ml-auto rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                  moneyTag.tone === "paid"
                    ? isFloating
                      ? "bg-amber-400/25 text-amber-200"
                      : "bg-[var(--canto-accent)] text-[var(--canto-text-on-accent)]"
                    : moneyTag.tone === "estimated"
                    ? isFloating
                      ? "bg-sky-400/20 text-sky-200"
                      : "bg-sky-500/20 text-sky-600 dark:text-sky-300"
                    : moneyTag.tone === "free"
                    ? isFloating
                      ? "bg-white/10 text-white/65"
                      : "bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-muted)]"
                    : isFloating
                    ? "bg-rose-500/20 text-rose-200"
                    : "bg-rose-500/15 text-rose-600 dark:text-rose-300"
                }`}
              >
                {moneyTag.label}
              </span>
            </div>
            {item.blind_gift && (
              <div
                className={`mt-0.5 font-mono text-[10px] ${
                  isFloating ? "text-amber-200/85" : "text-[var(--canto-ink-secondary)]"
                }`}
              >
                {formatBlindBoxDetail(item.blind_gift)}
              </div>
            )}
          </div>
          {actionButtons}
        </div>
      );
    }

    // ── 4. Guard Buy / Toast Card ───────────────────────────────────────────
    if (item.kind === "guard") {
      const moneyTag = formatMonetaryTag(item.money);
      return (
        <div
          style={textStyle}
          className={`group relative flex items-center gap-2 rounded-lg border px-2.5 py-2 ${
            isFloating
              ? "border-sky-400/45 bg-gradient-to-r from-sky-500/25 to-indigo-500/20 text-sky-50"
              : "border-sky-500/40 bg-sky-500/15 text-[var(--canto-ink)]"
          }`}
        >
          <span
            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
              isFloating ? "bg-sky-400/25 text-sky-200" : "bg-sky-500/20 text-sky-500"
            }`}
          >
            <Shield className="h-4 w-4" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <span className="break-words font-bold">
                {item.user?.name || "大航海"} 开通了 {item.num} {item.unit} {item.gift_name}
              </span>
              <span
                title={moneyTag.tooltip}
                className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[11px] font-bold ${
                  isFloating ? "bg-sky-400/25 text-sky-100" : "bg-sky-500/20 text-sky-600 dark:text-sky-300"
                }`}
              >
                {moneyTag.label}
              </span>
            </div>
            {item.toast_msg && (
              <div className="mt-0.5 break-words text-[11px] opacity-85">{item.toast_msg}</div>
            )}
          </div>
          {actionButtons}
        </div>
      );
    }

    // ── 5. Red Pocket Card ──────────────────────────────────────────────────
    if (item.kind === "red_pocket") {
      const moneyTag = formatMonetaryTag(item.money);
      return (
        <div
          style={textStyle}
          className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 ${
            isFloating
              ? "border-rose-400/45 bg-rose-500/20 text-rose-50"
              : "border-rose-500/40 bg-rose-500/15 text-[var(--canto-ink)]"
          }`}
        >
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-400" />
            <span className="break-words font-semibold">
              {item.user?.name || "老板"} 发起了 {item.gift_name}
            </span>
            <span
              className={`shrink-0 rounded px-1 py-0.5 text-[9px] font-bold ${
                isFloating ? "bg-rose-400/30 text-rose-50" : "bg-rose-500/25 text-rose-600 dark:text-rose-200"
              }`}
            >
              {item.phase === "start" ? "开抢中" : "预告"}
            </span>
          </div>
          <span
            title={moneyTag.tooltip}
            className={`shrink-0 font-mono text-[10px] font-bold ${
              isFloating ? "text-amber-200" : "text-[var(--canto-accent)]"
            }`}
          >
            {moneyTag.label}
          </span>
        </div>
      );
    }

    // ── 6. Entry Effect / Interact / Like / System Notice ───────────────────
    if (item.kind === "entry_effect") {
      return (
        <div
          style={textStyle}
          className="rounded-md border border-violet-400/30 bg-violet-500/15 px-2.5 py-1 text-[11px] text-violet-100"
        >
          ✨ {item.copy_writing.replace(/<%|%>/g, "")}
        </div>
      );
    }

    if (item.kind === "interact") {
      const verb =
        item.action === "follow"
          ? "关注了直播间"
          : item.action === "share"
          ? "分享了直播间"
          : item.action === "special_follow"
          ? "特别关注了主播"
          : item.action === "mutual_follow"
          ? "与主播互相关注"
          : "进入了直播间";
      return (
        <div
          style={textStyle}
          className={`rounded-md px-2.5 py-1 text-[11px] ${
            isFloating ? "bg-white/6 text-white/70" : "bg-[var(--canto-rack-surface)] text-[var(--canto-ink-muted)]"
          }`}
        >
          <span className="font-medium text-emerald-300">{item.user?.name || "观众"}</span>{" "}
          {verb}
        </div>
      );
    }

    if (item.kind === "like") {
      return (
        <div
          style={textStyle}
          className="rounded-md bg-white/6 px-2.5 py-1 text-[11px] text-pink-200/85"
        >
          ♥ {item.user?.name || "观众"} {item.like_text}
        </div>
      );
    }

    return (
      <div
        style={textStyle}
        className={`rounded-md border px-2.5 py-1.5 text-[11px] ${
          item.level === "error"
            ? "border-rose-400/50 bg-rose-500/20 text-rose-200"
            : item.level === "warning"
            ? "border-amber-400/45 bg-amber-500/15 text-amber-200"
            : "border-white/15 bg-white/8 text-white/75"
        }`}
      >
        {item.message}
      </div>
    );
  },
);
DanmakuItemRow.displayName = "DanmakuItemRow";
