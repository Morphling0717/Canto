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

/**
 * Tauri v2 / WebView2-immune 60fps Physical Vinyl-Sleeve Pointer Drag Engine.
 *
 * Replaces HTML5 `draggable` (which Tauri v2's default native OS file-drop target
 * swallows on Windows WebView2) with pointer events + a hardware-accelerated
 * floating miniature vinyl sleeve carrier and `elementsFromPoint` magnetic hit-testing.
 */
export function useTrackPointerDrag<T>(options: UseTrackPointerDragOptions<T>) {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const [activeDrag, setActiveDrag] = useState<ActiveTrackDrag<T> | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
    };
  }, []);

  const hitTestTarget = useCallback(
    (clientX: number, clientY: number, payload: T): { id: string; label: string } | null => {
      const opts = optionsRef.current;
      const els = document.elementsFromPoint(clientX, clientY);
      for (const node of els) {
        if (!(node instanceof HTMLElement)) continue;
        const zone = node.closest<HTMLElement>(opts.dropSelector);
        if (!zone) continue;
        const id = opts.getTargetId(zone);
        if (!id) continue;
        const label = opts.resolveTargetLabel(id, payload);
        if (label) {
          return { id, label };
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
      let lastX = startX;
      let activated = false;
      let currentHover: { id: string; label: string } | null = null;
      let prevUserSelect = "";
      let prevCursor = "";

      const finishListeners = () => {
        window.removeEventListener("pointermove", onMove, true);
        window.removeEventListener("pointerup", onUp, true);
        window.removeEventListener("pointercancel", onCancel, true);
        window.removeEventListener("keydown", onKeyDown, true);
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
          prevUserSelect = document.body.style.userSelect;
          prevCursor = document.body.style.cursor;
          document.body.style.userSelect = "none";
          document.body.style.cursor = "grabbing";
          window.getSelection()?.removeAllRanges();
        }

        ev.preventDefault();
        const vx = ev.clientX - lastX;
        lastX = ev.clientX;
        const tiltDeg = Math.max(-10, Math.min(10, vx * 0.55));
        const hit = hitTestTarget(ev.clientX, ev.clientY, payload);
        currentHover = hit;

        setActiveDrag({
          payload,
          media,
          x: ev.clientX,
          y: ev.clientY,
          tiltDeg,
          hoverTargetId: hit?.id ?? null,
          hoverLabel: hit?.label ?? null,
        });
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
          ? hitTestTarget(ev.clientX, ev.clientY, payload) ?? currentHover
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
    [hitTestTarget],
  );

  const ghostPortal =
    activeDrag && typeof document !== "undefined"
      ? createPortal(
          <div
            aria-hidden="true"
            style={{
              transform: `translate3d(${activeDrag.x - 30}px, ${activeDrag.y - 28}px, 0) rotate(${activeDrag.tiltDeg.toFixed(1)}deg)`,
            }}
            className="pointer-events-none fixed left-0 top-0 z-[9995] will-change-transform"
          >
            <div
              className={`flex max-w-[270px] items-center gap-2.5 rounded-2xl border px-2.5 py-2 shadow-[0_24px_56px_rgba(0,0,0,0.52)] backdrop-blur-xl transition-colors ${
                activeDrag.hoverLabel
                  ? "border-[var(--canto-accent)] bg-[var(--canto-bg-elevated)] ring-2 ring-[var(--canto-accent)]/35"
                  : "border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)]/95"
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
