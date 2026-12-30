import React, { useState } from "react";
import {
  Disc3,
  GalleryHorizontalEnd,
  ListMusic,
  Pin,
  PinOff,
  Radio,
  Search,
  Settings,
  Sparkles,
} from "lucide-react";
import type { NavTab } from "../../motion/StagePageTransition";
import { CantoEmblem } from "./CantoEmblem";

interface BreathingStageSpineProps {
  active: NavTab;
  onSelect: (tab: NavTab) => void;
  queueCount: number;
  playlistCount: number;
  stageView: "cinema" | "carousel";
  onToggleStageView: () => void;
  stageViewShortcut?: string;
  pinned?: boolean;
  onTogglePinned?: () => void;
}

const REALMS: Array<{
  id: NavTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "stage", label: "播放", icon: Disc3 },
  { id: "search", label: "搜歌", icon: Search },
  { id: "playlists", label: "歌单", icon: ListMusic },
  { id: "overlay", label: "画面", icon: Sparkles },
  { id: "room", label: "直播间", icon: Radio },
  { id: "rules", label: "设置", icon: Settings },
];

/**
 * Left navigation sidebar:
 * - Collapsed: slim 46px rail showing brand emblem and tab icons.
 * - Expanded (hover or pinned): shows Chinese labels, counts, and view toggle.
 */
export const BreathingStageSpine: React.FC<BreathingStageSpineProps> = ({
  active,
  onSelect,
  queueCount,
  playlistCount,
  stageView,
  onToggleStageView,
  stageViewShortcut,
  pinned: pinnedProp,
  onTogglePinned,
}) => {
  const [hovered, setHovered] = useState(false);
  const [localPinned, setLocalPinned] = useState(false);
  const pinned = pinnedProp ?? localPinned;
  const togglePinned = onTogglePinned ?? (() => setLocalPinned((v) => !v));
  const expanded = hovered || pinned;

  return (
    <aside
      aria-label="主导航栏"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className={`fixed bottom-0 left-0 top-0 z-[56] flex flex-col justify-between py-4 transition-[width,background-color,box-shadow] duration-300 ease-out select-none ${
        expanded
          ? "canto-glass-sheet w-[164px] border-r border-[var(--canto-glass-border)]"
          : "canto-spine-rest w-[46px]"
      }`}
    >
      {/* Top Brand Seal (`歌匣 CANTO`) */}
      <div className="flex items-center justify-between px-2.5">
        <button
          type="button"
          onClick={() => onSelect("stage")}
          title="歌匣 · Canto"
          className="group flex items-center gap-2.5 overflow-hidden text-left"
        >
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg shadow-[0_2px_10px_rgba(0,0,0,0.32)] transition-transform duration-300 group-hover:scale-105">
            <CantoEmblem size={28} variant="tile" opticalSmall />
          </div>
          <div
            className={`min-w-0 transition-opacity duration-200 ${
              expanded ? "opacity-100" : "pointer-events-none opacity-0"
            }`}
          >
            <div className="canto-serif whitespace-nowrap text-[13px] font-semibold tracking-[0.14em] text-[var(--canto-ink)]">
              歌匣
            </div>
            <div className="canto-mono whitespace-nowrap text-[8px] tracking-[0.26em] text-[var(--canto-ink-muted)]">
              CANTO
            </div>
          </div>
        </button>

        {expanded && (
          <button
            type="button"
            onClick={togglePinned}
            title={pinned ? "取消固定" : "固定侧边栏"}
            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md transition-colors ${
              pinned
                ? "text-[var(--canto-accent)]"
                : "text-[var(--canto-ink-muted)] hover:text-[var(--canto-ink)]"
            }`}
          >
            {pinned ? <PinOff className="h-3 w-3" /> : <Pin className="h-3 w-3" />}
          </button>
        )}
      </div>

      {/* Main Navigation Tabs */}
      <nav className="my-auto flex flex-col gap-1 px-1.5">
        {REALMS.map((r) => {
          const isActive = active === r.id;
          const Icon = r.icon;
          const badge =
            r.id === "stage" && queueCount > 0
              ? queueCount
              : r.id === "playlists" && playlistCount > 1
              ? playlistCount
              : null;

          return (
            <button
              key={r.id}
              type="button"
              onClick={() => onSelect(r.id)}
              title={r.label}
              className={`group relative flex h-10 items-center gap-2.5 overflow-hidden rounded-lg px-2 transition-all duration-200 ${
                isActive
                  ? "bg-[var(--canto-surface-hover)] text-[var(--canto-ink)]"
                  : "text-[var(--canto-ink-secondary)] hover:bg-[var(--canto-surface)] hover:text-[var(--canto-ink)]"
              }`}
            >
              {/* Active Vertical Edge Bar */}
              <span
                className={`absolute left-0 top-2 bottom-2 w-[2.5px] rounded-full transition-all duration-300 ${
                  isActive
                    ? "bg-[var(--canto-accent)] opacity-100 shadow-[0_0_12px_var(--canto-accent)]"
                    : "bg-[var(--canto-ink-muted)] opacity-0 group-hover:opacity-40"
                }`}
              />

              {/* Tab Icon */}
              <div className="relative flex w-6 shrink-0 flex-col items-center justify-center">
                <Icon
                  className={`h-4 w-4 transition-colors ${
                    isActive
                      ? "text-[var(--canto-accent)]"
                      : "text-[var(--canto-ink-secondary)] group-hover:text-[var(--canto-ink)]"
                  }`}
                />
                {!expanded && badge !== null && (
                  <span className="mt-0.5 h-1 w-1 rounded-full bg-[var(--canto-accent)]" />
                )}
              </div>

              {/* Tab Label */}
              <div
                className={`flex min-w-0 flex-1 items-center justify-between transition-opacity duration-200 ${
                  expanded ? "opacity-100" : "pointer-events-none opacity-0"
                }`}
              >
                <div className="min-w-0 text-left">
                  <div className="truncate text-[12px] font-medium leading-tight">{r.label}</div>
                </div>
                {badge !== null && (
                  <span
                    className={`canto-mono ml-1 shrink-0 rounded px-1.5 py-0.5 text-[9px] font-semibold ${
                      isActive
                        ? "bg-[var(--canto-accent)] text-[var(--canto-text-on-accent)]"
                        : "bg-[var(--canto-surface-hover)] text-[var(--canto-ink-secondary)]"
                    }`}
                  >
                    {badge}
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </nav>

      {/* Bottom View Toggle: Standard View <-> Cover Carousel */}
      <div className="px-2">
        <button
          type="button"
          onClick={() => {
            if (active !== "stage") {
              onSelect("stage");
            } else {
              onToggleStageView();
            }
          }}
          title={
            stageView === "carousel"
              ? `切换到标准视图${stageViewShortcut ? ` (${stageViewShortcut})` : ""}`
              : `切换到封面轮播${stageViewShortcut ? ` (${stageViewShortcut})` : ""}`
          }
          className={`flex h-9 w-full items-center gap-2.5 overflow-hidden rounded-lg border px-2 transition-all ${
            active === "stage" && stageView === "carousel"
              ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] text-[var(--canto-accent)]"
              : "border-[var(--canto-glass-border)] bg-[var(--canto-glass)] text-[var(--canto-ink-secondary)] hover:border-[var(--canto-hairline-strong)] hover:text-[var(--canto-ink)]"
          }`}
        >
          <GalleryHorizontalEnd className="h-3.5 w-3.5 shrink-0" />
          <span
            className={`whitespace-nowrap text-[11px] font-medium transition-opacity duration-200 ${
              expanded ? "opacity-100" : "pointer-events-none opacity-0"
            }`}
          >
            {stageView === "carousel" ? "标准视图" : "封面轮播"}
          </span>
        </button>
      </div>
    </aside>
  );
};
