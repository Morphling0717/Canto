import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Disc3 } from "lucide-react";
import { derivePosterGradient } from "../theme/stageTheme";
import type { MediaInfo } from "../types";
import { CoverImage } from "../components/CoverImage";
import type { RectSnapshot } from "./FlightPortal";

export interface ActiveTrackDrag<T> {
  payload: T;
  media: MediaInfo;
  x: number;
  y: number;
  tiltDeg: number;
  hoverTargetId: string | null;
  hoverLabel: string | null;
}

interface UseTrackPointerDragOptions<T> {
  serverPort: number;
  dropSelector: string;
  idleHint: string;
  getTargetId: (el: HTMLElement) => string | null;
  /** Return a label string if target accepts this payload, or null to reject it */
  resolveTargetLabel: (targetId: string, payload: T) => string | null;
  onDrop: (targetId: string, payload: T, dropRect: RectSnapshot) => void;
}

interface CachedDropZone {
  id: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
  area: number;
}

/**
 * Tauri v2 / WebView2-immune 120fps Zero-Rerender Physical Vinyl-Sleeve Pointer Drag Engine.
 *
 * Replaces HTML5 `draggable` (which Tauri v2's native file-drop target swallows on Windows WebView2):
 * - Direct GPU `transform` mutation in `requestAnimationFrame` (0 React re-renders during pointer move!)
 * - Cached drop-zone bounding rects with O(N) pure-math hit-testing (0 `elementsFromPoint` layout flushes)
 * - React state updates ONLY on drag start, drop-zone enter/leave transitions, and drag end
 */
export function useTrackPointerDrag<T>(options: UseTrackPointerDragOptions<T>) {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const [activeDrag, setActiveDrag] = useState<ActiveTrackDrag<T> | null>(null);
  const ghostElRef = useRef<HTMLDivElement | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
    };
  }, []);

  const collectDropZones = useCallback((): CachedDropZone[] => {
    const opts = optionsRef.current;
    const nodes = document.querySelectorAll<HTMLElement>(opts.dropSelector);
    const zones: CachedDropZone[] = [];
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      const id = opts.getTargetId(node);
      if (!id) continue;
      const r = node.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      zones.push({
        id,
        left: r.left,
        top: r.top,
        right: r.right,
        bottom: r.bottom,
        area: r.width * r.height,
      });
    }
    // Smallest area first so nested/innermost drop targets take precedence cleanly
    zones.sort((a, b) => a.area - b.area);
    return zones;
  }, []);

  const hitTestCachedZones = useCallback(
    (
      zones: CachedDropZone[],
      clientX: number,
      clientY: number,
      payload: T,
    ): { id: string; label: string } | null => {
      const opts = optionsRef.current;
      for (let i = 0; i < zones.length; i++) {
        const z = zones[i];
        if (
          clientX >= z.left &&
          clientX <= z.right &&
          clientY >= z.top &&
          clientY <= z.bottom
        ) {
          const label = opts.resolveTargetLabel(z.id, payload);
          if (label) {
            return { id: z.id, label };
          }
        }
      }
      return null;
    },
    [],
  );

  const startPointerDrag = useCallback(
    (e: React.PointerEvent, payload: T, media: MediaInfo) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("button, a, input, select, textarea, option, [data-no-drag]")) {
        return;
      }

      cleanupRef.current?.();

      const startX = e.clientX;
      const startY = e.clientY;
      let curX = startX;
      let curY = startY;
      let lastX = startX;
      let targetTiltDeg = 0;
      let displayTiltDeg = 0;
      let activated = false;
      let rafId = 0;
      let zonesDirty = false;
      let cachedZones: CachedDropZone[] = [];
      let currentHover: { id: string; label: string } | null = null;
      let prevUserSelect = "";
      let prevCursor = "";

      const applyGhostTransform = () => {
        const el = ghostElRef.current;
        if (!el) return;
        el.style.transform = `translate3d(${(curX - 30).toFixed(1)}px, ${(curY - 28).toFixed(1)}px, 0) rotate(${displayTiltDeg.toFixed(1)}deg)`;
      };

      const paintFrame = () => {
        if (!activated) {
          rafId = 0;
          return;
        }
        if (zonesDirty) {
          zonesDirty = false;
          cachedZones = collectDropZones();
        }
        // Smooth physical spring damping on sleeve tilt so it returns gracefully to 0deg at rest
        displayTiltDeg += (targetTiltDeg - displayTiltDeg) * 0.28;
        targetTiltDeg *= 0.8;
        if (Math.abs(targetTiltDeg) < 0.05) targetTiltDeg = 0;
        applyGhostTransform();
        rafId = window.requestAnimationFrame(paintFrame);
      };

      const onLayoutShift = () => {
        zonesDirty = true;
      };

      const finishListeners = () => {
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
        window.removeEventListener("pointermove", onMove, true);
        window.removeEventListener("pointerup", onUp, true);
        window.removeEventListener("pointercancel", onCancel, true);
        window.removeEventListener("keydown", onKeyDown, true);
        window.removeEventListener("scroll", onLayoutShift, true);
        window.removeEventListener("resize", onLayoutShift);
        if (activated) {
          document.body.style.userSelect = prevUserSelect;
          document.body.style.cursor = prevCursor;
        }
        cleanupRef.current = null;
      };

      const onMove = (ev: PointerEvent) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (!activated) {
          if (Math.hypot(dx, dy) < 7) return;
          activated = true;
          curX = ev.clientX;
          curY = ev.clientY;
          lastX = ev.clientX;
          prevUserSelect = document.body.style.userSelect;
          prevCursor = document.body.style.cursor;
          document.body.style.userSelect = "none";
          document.body.style.cursor = "grabbing";
          window.getSelection()?.removeAllRanges();

          cachedZones = collectDropZones();
          window.addEventListener("scroll", onLayoutShift, { capture: true, passive: true });
          window.addEventListener("resize", onLayoutShift, { passive: true });

          const initialHit = hitTestCachedZones(cachedZones, curX, curY, payload);
          currentHover = initialHit;

          setActiveDrag({
            payload,
            media,
            x: curX,
            y: curY,
            tiltDeg: 0,
            hoverTargetId: initialHit?.id ?? null,
            hoverLabel: initialHit?.label ?? null,
          });
          // Re-measure zones on next frame in case entering drag state shifted drop targets
          zonesDirty = true;
          rafId = window.requestAnimationFrame(paintFrame);
          return;
        }

        ev.preventDefault();
        curX = ev.clientX;
        curY = ev.clientY;
        const vx = curX - lastX;
        lastX = curX;
        targetTiltDeg = Math.max(-10, Math.min(10, vx * 0.55));

        const hit = hitTestCachedZones(cachedZones, curX, curY, payload);
        const prevId = currentHover?.id ?? null;
        const prevLabel = currentHover?.label ?? null;
        const nextId = hit?.id ?? null;
        const nextLabel = hit?.label ?? null;

        if (nextId !== prevId || nextLabel !== prevLabel) {
          currentHover = hit;
          setActiveDrag((prev) =>
            prev
              ? {
                  ...prev,
                  hoverTargetId: nextId,
                  hoverLabel: nextLabel,
                }
              : null,
          );
        }
      };

      const suppressNextClick = () => {
        const blocker = (clickEv: MouseEvent) => {
          clickEv.preventDefault();
          clickEv.stopPropagation();
        };
        window.addEventListener("click", blocker, true);
        window.setTimeout(() => window.removeEventListener("click", blocker, true), 120);
      };

      const onUp = (ev: PointerEvent) => {
        const wasActivated = activated;
        const finalHit = wasActivated
          ? hitTestCachedZones(
              zonesDirty ? collectDropZones() : cachedZones,
              ev.clientX,
              ev.clientY,
              payload,
            ) ?? currentHover
          : null;
        finishListeners();
        setActiveDrag(null);
        if (wasActivated) {
          suppressNextClick();
          if (finalHit) {
            optionsRef.current.onDrop(finalHit.id, payload, {
              left: ev.clientX - 24,
              top: ev.clientY - 24,
              width: 48,
              height: 48,
            });
          }
        }
      };

      const onCancel = () => {
        finishListeners();
        setActiveDrag(null);
      };

      const onKeyDown = (ev: KeyboardEvent) => {
        if (ev.key === "Escape") {
          finishListeners();
          setActiveDrag(null);
        }
      };

      window.addEventListener("pointermove", onMove, true);
      window.addEventListener("pointerup", onUp, true);
      window.addEventListener("pointercancel", onCancel, true);
      window.addEventListener("keydown", onKeyDown, true);
      cleanupRef.current = finishListeners;
    },
    [collectDropZones, hitTestCachedZones],
  );

  const ghostPortal =
    activeDrag && typeof document !== "undefined"
      ? createPortal(
          <div
            ref={ghostElRef}
            aria-hidden="true"
            style={{
              transform: `translate3d(${activeDrag.x - 30}px, ${activeDrag.y - 28}px, 0) rotate(${activeDrag.tiltDeg.toFixed(1)}deg)`,
            }}
            className="pointer-events-none fixed left-0 top-0 z-[9995] will-change-transform"
          >
            <div
              className={`flex max-w-[270px] items-center gap-2.5 rounded-2xl border px-2.5 py-2 shadow-[0_22px_48px_rgba(0,0,0,0.48)] transition-colors ${
                activeDrag.hoverLabel
                  ? "border-[var(--canto-accent)] bg-[var(--canto-bg-elevated)] ring-2 ring-[var(--canto-accent)]/35"
                  : "border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)]"
              }`}
            >
              {/* Miniature Vinyl Jacket + Peeking Grooved Disc */}
              <div className="relative flex shrink-0 items-center pr-2.5">
                <div
                  className="absolute right-0 top-1/2 h-9 w-9 -translate-y-1/2 rounded-full border border-white/15 bg-[#101217]"
                  style={{
                    backgroundImage:
                      "repeating-radial-gradient(circle at center, rgba(255,255,255,0.12) 0px, rgba(255,255,255,0.12) 1px, transparent 1.6px, transparent 4px)",
                  }}
                />
                <div
                  className="relative z-10 h-11 w-11 overflow-hidden rounded-lg border border-white/25 shadow-md"
                  style={{ background: derivePosterGradient(activeDrag.media.title) }}
                >
                  <CoverImage
                    src={activeDrag.media.cover.url}
                    alt=""
                    eager={true}
                    serverPort={options.serverPort}
                    className="h-full w-full object-cover"
                    fallback={
                      <div className="flex h-full w-full items-center justify-center text-white/70">
                        <Disc3 className="h-5 w-5" />
                      </div>
                    }
                  />
                </div>
              </div>

              <div className="min-w-0 flex-1 pr-1">
                <div className="truncate text-xs font-semibold text-[var(--canto-ink)]">
                  {activeDrag.media.title}
                </div>
                {activeDrag.hoverLabel ? (
                  <div className="canto-mono mt-0.5 inline-flex max-w-full items-center gap-1 rounded-full bg-[var(--canto-cta-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--canto-cta-ink)]">
                    <span className="truncate">{activeDrag.hoverLabel}</span>
                  </div>
                ) : (
                  <div className="canto-mono mt-0.5 truncate text-[10px] text-[var(--canto-ink-muted)]">
                    {options.idleHint}
                  </div>
                )}
              </div>
            </div>
          </div>,
          document.body,
        )
      : null;

  return {
    activeDrag,
    startPointerDrag,
    ghostPortal,
  };
}
