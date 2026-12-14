import React, { useEffect, useRef } from "react";
import { Disc3, Plus } from "lucide-react";
import type { SavedPlaylist } from "../../types";
import { derivePosterGradient } from "../../theme/stageTheme";
import { resolveRemoteCoverUrl } from "../../remote/useRemoteSession";
import { hapticTick } from "../../remote/remotePhysics";

interface RemoteCrateShelfProps {
  playlists: SavedPlaylist[];
  selectedId: string;
  activeMainId: string;
  ecoMode: boolean;
  onSelect: (id: string) => void;
  onToggleCreate: () => void;
}

function collectBoxCovers(pl: SavedPlaylist): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of pl.items) {
    const url = resolveRemoteCoverUrl(item.media.cover.url, 200);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push(url);
    if (out.length >= 4) break;
  }
  return out;
}

/**
 * 3D Perspective Physical Vinyl Box-Set Crate Shelf ("唱片盒匣架"):
 * - Renders each playlist as a tactile miniature vinyl box sleeve with left spine code
 *   and 2x2 live album cover mosaic (or Canto architectural gradient poster fallback)
 * - Selected sleeve elevates smoothly and slides out a peeking grooved vinyl edge
 */
export const RemoteCrateShelf: React.FC<RemoteCrateShelfProps> = React.memo(({
  playlists,
  selectedId,
  activeMainId,
  ecoMode,
  onSelect,
  onToggleCreate,
}) => {
  const cardRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    const el = cardRefs.current[selectedId];
    if (!el) return;
    el.scrollIntoView({
      inline: "nearest",
      block: "nearest",
      behavior: ecoMode ? "auto" : "smooth",
    });
  }, [selectedId, ecoMode]);

  return (
    <div
      style={{ perspective: "920px" }}
      className="flex snap-x snap-proximity items-stretch gap-3 overflow-x-auto px-1 pb-2.5 pt-3 [scrollbar-width:none]"
    >
      {playlists.map((pl, idx) => {
        const selected = pl.id === selectedId;
        const isMain = pl.id === activeMainId;
        const covers = collectBoxCovers(pl);
        const fallbackBg = derivePosterGradient(pl.id || pl.name || "crate");
        const boxCode = `BOX-${String(idx + 1).padStart(2, "0")}`;
        const monogram = (pl.name || "匣").trim().slice(0, 1);

        return (
          <button
            key={pl.id}
            ref={(el) => {
              cardRefs.current[pl.id] = el;
            }}
            type="button"
            onClick={() => {
              hapticTick();
              onSelect(pl.id);
            }}
            style={{
              transform: selected
                ? "translate3d(0, -3px, 0) scale(1.02)"
                : ecoMode
                  ? undefined
                  : "rotateY(-6deg) scale(0.95)",
              transition: ecoMode
                ? "none"
                : "transform 320ms cubic-bezier(0.22, 1, 0.36, 1), opacity 220ms ease",
            }}
            className={`group relative flex w-[132px] shrink-0 snap-start flex-col text-left focus:outline-none ${
              selected ? "opacity-100" : "opacity-82"
            }`}
          >
            {/* Box-Set Artwork + Peeking Grooved Vinyl Disc */}
            <div className="relative mb-2 pr-4">
              {/* Peeking Vinyl Edge on Selected Sleeve */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute right-0 top-1/2 h-[90px] w-[90px] rounded-full border border-white/15 bg-[#0c0e13] shadow-lg transition-transform duration-500 ease-out"
                style={{
                  transform: `translate3d(${selected ? "0px" : "-22px"}, -50%, -12px)`,
                  opacity: selected ? 0.96 : 0,
                  backgroundImage:
                    "repeating-radial-gradient(circle at center, rgba(255,255,255,0.07) 0px, rgba(255,255,255,0.07) 1px, transparent 1.5px, transparent 4px)",
                }}
              >
                <span className="absolute left-1/2 top-1/2 h-7 w-7 -translate-x-1/2 -translate-y-1/2 rounded-full border border-[var(--canto-accent)]/75 bg-[#181b22]" />
              </div>

              {/* Physical Sleeve Jacket */}
              <div
                data-canto-keep-dark="true"
                className={`relative z-10 flex h-[104px] w-[114px] overflow-hidden rounded-[8px] border bg-[#12151c] shadow-lg transition-all duration-300 ${
                  selected
                    ? "border-[var(--canto-accent)] shadow-[0_12px_28px_rgba(0,0,0,0.42),0_0_0_1px_var(--canto-accent)]"
                    : "border-white/15"
                }`}
              >
                {/* Left Vertical Engraved Spine */}
                <div className="flex w-5 shrink-0 flex-col items-center justify-between border-r border-white/12 bg-black/65 py-1.5">
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      isMain
                        ? "bg-[var(--canto-accent)] shadow-[0_0_8px_var(--canto-accent)]"
                        : "bg-white/25"
                    }`}
                  />
                  <span
                    className="canto-mono text-[6.5px] tracking-[0.2em] text-white/60"
                    style={{ writingMode: "vertical-rl" }}
                  >
                    {boxCode}
                  </span>
                  <Disc3 className="h-2.5 w-2.5 text-white/40" />
                </div>

                {/* Cover Collage / Architectural Fallback */}
                <div className="relative flex-1 overflow-hidden">
                  {covers.length >= 4 ? (
                    <div className="grid h-full w-full grid-cols-2 grid-rows-2 gap-[1px] bg-black/40">
                      {covers.slice(0, 4).map((src, ci) => (
                        <img
                          key={ci}
                          src={src}
                          alt=""
                          crossOrigin="anonymous"
                          loading="lazy"
                          fetchPriority="low"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover"
                        />
                      ))}
                    </div>
                  ) : covers.length > 0 ? (
                    <img
                      src={covers[0]}
                      alt=""
                      crossOrigin="anonymous"
                      loading="lazy"
                          fetchPriority="low"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div
                      className="flex h-full w-full flex-col items-center justify-center p-1.5 text-center"
                      style={{ background: fallbackBg }}
                    >
                      <span className="canto-serif text-[30px] font-bold leading-none text-white/28">
                        {monogram}
                      </span>
                      <span className="canto-mono mt-1 text-[7px] tracking-widest text-white/55">
                        ARCHIVE
                      </span>
                    </div>
                  )}

                  {/* Count & Main-Slot Stamp */}
                  <span className="canto-mono absolute bottom-1 right-1 rounded bg-black/75 px-1.5 py-0.5 text-[8.5px] font-semibold text-white/90 backdrop-blur-sm">
                    {pl.items.length}
                  </span>
                  {isMain && (
                    <span className="absolute left-1 top-1 rounded bg-[var(--canto-accent)] px-1 py-0.5 text-[7.5px] font-bold text-[var(--canto-text-on-accent)]">
                      主槽
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Sleeve Title Caption */}
            <p
              className={`truncate pr-2 text-[12px] font-semibold leading-snug ${
                selected ? "text-[var(--canto-accent)]" : "text-[var(--canto-ink-primary)]"
              }`}
            >
              {pl.name}
            </p>
            <p className="canto-mono text-[9.5px] text-[var(--canto-ink-muted)]">
              {pl.items.length} 首{isMain ? " · 垫场中" : ""}
            </p>
          </button>
        );
      })}

      {/* Sculpted "+ 新建盒匣" Sleeve Card */}
      <button
        type="button"
        onClick={() => {
          hapticTick();
          onToggleCreate();
        }}
        className="flex h-[104px] w-[96px] shrink-0 snap-start flex-col items-center justify-center gap-1.5 rounded-[10px] border border-dashed border-[var(--canto-hairline-strong)] bg-[var(--canto-surface-1)]/75 text-[var(--canto-ink-secondary)] backdrop-blur-md transition active:scale-95"
      >
        <div className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] text-[var(--canto-accent)]">
          <Plus className="h-4 w-4" />
        </div>
        <span className="text-[11px] font-semibold">新建</span>
      </button>
    </div>
  );
});
RemoteCrateShelf.displayName = "RemoteCrateShelf";
