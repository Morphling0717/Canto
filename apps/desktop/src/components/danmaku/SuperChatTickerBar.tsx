import React, { useEffect, useState } from "react";
import type { ActiveSuperChat } from "../../types";
import { buildChatImageProxyUrl, formatMonetaryTag } from "./formatMoney";

interface SuperChatTickerBarProps {
  activeSuperChats: ActiveSuperChat[];
  serverPort: number;
  compact?: boolean;
  isLight?: boolean;
  accentColor?: string;
}

export const SuperChatTickerBar: React.FC<SuperChatTickerBarProps> = ({
  activeSuperChats,
  serverPort,
  compact = false,
  isLight = false,
  accentColor,
}) => {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [expandedId, setExpandedId] = useState<number | null>(null);

  useEffect(() => {
    if (activeSuperChats.length === 0) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [activeSuperChats.length]);

  const liveScs = activeSuperChats.filter((sc) => sc.end_time_ms > nowMs);
  if (liveScs.length === 0) return null;

  const expanded = expandedId !== null ? liveScs.find((s) => s.sc_id === expandedId) : null;

  return (
    <div
      className={`shrink-0 ${compact ? "pb-1.5" : "border-b px-2 py-1.5"} ${
        !compact ? (isLight ? "border-[#2a2119]/15" : "border-white/10") : ""
      }`}
    >
      <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none]">
        {liveScs.map((sc) => {
          const totalMs = Math.max(1000, sc.end_time_ms - sc.start_time_ms);
          const remMs = Math.max(0, sc.end_time_ms - nowMs);
          const pct = Math.max(0, Math.min(100, (remMs / totalMs) * 100));
          const remSec = Math.ceil(remMs / 1000);
          const avatar = buildChatImageProxyUrl(sc.user.avatar_url, serverPort, {
            avatarThumb: true,
          });
          const priceTag = formatMonetaryTag(sc.money);
          const accentBg = accentColor || sc.bg_bottom_color || "#2A60B2";
          const active = expandedId === sc.sc_id;

          return (
            <button
              key={`${sc.sc_id}-${sc.item_id}`}
              type="button"
              onClick={() => setExpandedId(active ? null : sc.sc_id)}
              style={{
                borderColor: accentBg,
                background: `linear-gradient(90deg, ${accentBg}dd ${pct}%, ${accentBg}44 ${pct}%)`,
              }}
              className={`group relative flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-left text-white shadow-sm transition-transform hover:brightness-110 ${
                compact ? "text-[10px]" : "text-[11px]"
              }`}
              title={`${sc.user.name} (${priceTag.label}): ${sc.message}`}
            >
              {avatar ? (
                <img
                  src={avatar}
                  alt=""
                  className="h-4 w-4 rounded-full object-cover"
                  onError={(e) => {
                    (e.currentTarget as HTMLImageElement).style.display = "none";
                  }}
                />
              ) : (
                <span className="flex h-4 w-4 items-center justify-center rounded-full bg-black/30 text-[9px] font-bold">
                  {sc.user.name.slice(0, 1)}
                </span>
              )}
              <span className="font-mono font-bold">{priceTag.label}</span>
              <span className="whitespace-nowrap opacity-95">{sc.user.name}</span>
              <span className="font-mono text-[11px] opacity-80">{remSec}s</span>
            </button>
          );
        })}
      </div>

      {expanded && (
        <div
          style={{
            borderColor: expanded.bg_bottom_color || "#2A60B2",
            backgroundColor: `${expanded.bg_bottom_color || "#2A60B2"}e6`,
          }}
          className="mt-1.5 rounded-lg border px-2.5 py-2 text-xs text-white shadow-md"
        >
          <div className="flex items-center justify-between gap-2 text-[11px] opacity-90">
            <span className="font-semibold">
              {expanded.user.name} · {formatMonetaryTag(expanded.money).label}
            </span>
            <button
              type="button"
              onClick={() => setExpandedId(null)}
              className="rounded px-1 text-[10px] hover:bg-white/15"
            >
              收起
            </button>
          </div>
          <p className="mt-1 break-words leading-relaxed">{expanded.message}</p>
        </div>
      )}
    </div>
  );
};
