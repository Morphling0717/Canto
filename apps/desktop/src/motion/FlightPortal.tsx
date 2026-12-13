import React, { useEffect, useState } from "react";
import { createMicroStore } from "../utils/microStore";
import { EASE_CURTAIN_OPEN, SPRING_SILK } from "./springLinear";
import { getEffectiveMotionLevel } from "./useUiMotionStore";

export interface RectSnapshot {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface CoverFlightRequest {
  id: number;
  src: string;
  title?: string;
  fromRect: RectSnapshot;
  targetSelector: string;
  targetBorderRadius?: string;
}

interface FlightStore {
  activeFlight: CoverFlightRequest | null;
  originMorphRect: RectSnapshot | null;
  setActiveFlight: (req: CoverFlightRequest | null) => void;
  setOriginMorphRect: (rect: RectSnapshot | null) => void;
}

const flightMicroStore = createMicroStore<FlightStore>({
  activeFlight: null,
  originMorphRect: null,
  setActiveFlight: (activeFlight) => flightMicroStore.setState({ activeFlight }),
  setOriginMorphRect: (originMorphRect) => flightMicroStore.setState({ originMorphRect }),
});

function useFlightStore<S>(selector: (s: FlightStore) => S): S {
  return flightMicroStore.useStore(selector);
}
useFlightStore.getState = flightMicroStore.getState;

let flightSeq = 0;

/**
 * M-02: Launch a shared-element cover flight from any thumbnail or card directly onto
 * the Stage hero physical Canto case (`[data-stage-flight-target="hero-cover"]`).
 */
export function launchCoverFlight(params: {
  src?: string | null;
  title?: string;
  fromElement?: HTMLElement | null;
  fromRect?: RectSnapshot | null;
  targetSelector?: string;
  targetBorderRadius?: string;
}): void {
  if (getEffectiveMotionLevel() !== "full") return;
  const src = (params.src || "").trim();
  if (!src) return;
  const rawRect = params.fromRect ?? params.fromElement?.getBoundingClientRect();
  if (!rawRect || rawRect.width < 12 || rawRect.height < 12) return;
  useFlightStore.getState().setActiveFlight({
    id: ++flightSeq,
    src,
    title: params.title,
    fromRect: {
      left: rawRect.left,
      top: rawRect.top,
      width: rawRect.width,
      height: rawRect.height,
    },
    targetSelector: params.targetSelector || '[data-stage-flight-target="hero-cover"]',
    targetBorderRadius: params.targetBorderRadius,
  });
}

/**
 * M-06: Arm the trigger button/dock bounding rect right before opening CommandPalette
 * so the palette physically springs open from that exact anchor.
 */
export function armOriginMorph(el: HTMLElement | null): void {
  if (!el || getEffectiveMotionLevel() !== "full") {
    useFlightStore.getState().setOriginMorphRect(null);
    return;
  }
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) {
    useFlightStore.getState().setOriginMorphRect(null);
    return;
  }
  useFlightStore.getState().setOriginMorphRect({
    left: r.left,
    top: r.top,
    width: r.width,
    height: r.height,
  });
}

export function consumeOriginMorph(): RectSnapshot | null {
  const rect = useFlightStore.getState().originMorphRect;
  useFlightStore.getState().setOriginMorphRect(null);
  return rect;
}

/**
 * Capture the current visible hero cover (`cinema` or `mosaic`) before toggling stage views
 * so the album art physically FLIP-morphs across the two spatial worlds.
 */
export function launchStageViewMorph(params: {
  src?: string | null;
  title?: string;
  targetSelector?: string;
}): void {
  const currentHero = document.querySelector<HTMLElement>('[data-stage-flight-target="hero-cover"]');
  if (!currentHero) return;
  const rect = currentHero.getBoundingClientRect();
  if (rect.width < 24 || rect.height < 24) return;
  launchCoverFlight({
    src: params.src,
    title: params.title,
    fromRect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
    targetSelector: params.targetSelector || '[data-stage-flight-target="hero-cover"]',
  });
}

export const FlightPortal: React.FC = () => {
  const activeFlight = useFlightStore((s) => s.activeFlight);
  const [carrierEl, setCarrierEl] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!activeFlight || !carrierEl) return;
    let cancelled = false;
    let targetEl: HTMLElement | null = null;
    let rafId = 0;
    let attempts = 0;

    const cleanupTarget = () => {
      if (targetEl) {
        targetEl.style.opacity = "";
      }
    };

    const isVisibleTarget = (el: HTMLElement | null): el is HTMLElement => {
      if (!el) return false;
      const st = window.getComputedStyle(el);
      if (st.visibility === "hidden" || st.display === "none") return false;
      if (parseFloat(st.opacity || "1") <= 0.05) return false;
      if (el.closest('[aria-hidden="true"]')) return false;
      const r = el.getBoundingClientRect();
      return r.width >= 20 && r.height >= 20;
    };

    const tryFly = () => {
      if (cancelled) return;
      const primary = document.querySelector<HTMLElement>(activeFlight.targetSelector);
      let found: HTMLElement | null = isVisibleTarget(primary) ? primary : null;
      let dockingToTransport = activeFlight.targetSelector.includes("transport-cover");

      if (!found) {
        attempts += 1;
        // If hero-cover stays hidden (user stayed on 02/03), cleanly fall back to bottom mini-vinyl
        if (!dockingToTransport && attempts >= 4) {
          const fallback = document.querySelector<HTMLElement>(
            '[data-stage-flight-target="transport-cover"]',
          );
          if (isVisibleTarget(fallback)) {
            found = fallback;
            dockingToTransport = true;
          }
        }
        if (!found) {
          if (attempts < 10) {
            rafId = window.requestAnimationFrame(tryFly);
          } else {
            useFlightStore.getState().setActiveFlight(null);
          }
          return;
        }
      }

      const targetRect = found.getBoundingClientRect();
      targetEl = found;
      if (!dockingToTransport) {
        targetEl.style.opacity = "0";
      }

      const { fromRect } = activeFlight;
      const dx = fromRect.left - targetRect.left;
      const dy = fromRect.top - targetRect.top;
      const sx = fromRect.width / targetRect.width;
      const sy = fromRect.height / targetRect.height;

      carrierEl.style.left = `${targetRect.left}px`;
      carrierEl.style.top = `${targetRect.top}px`;
      carrierEl.style.width = `${targetRect.width}px`;
      carrierEl.style.height = `${targetRect.height}px`;
      carrierEl.style.opacity = "1";

      const startRadius = "10px";
      const endRadius = dockingToTransport ? "9999px" : activeFlight.targetBorderRadius || "12px";

      // Parabolic flight arc: gentle loft above chord before settling cleanly into target
      const midX = dx * 0.44;
      const midY = dockingToTransport
        ? dy * 0.42 - Math.min(68, Math.max(36, Math.abs(dy) * 0.14))
        : dy * 0.42 - Math.min(34, Math.abs(dx) * 0.08 + 14);
      const midS = dockingToTransport ? Math.max(0.95, sx * 0.68) : (sx + 1) * 0.52;

      const flightAnim = carrierEl.animate(
        [
          {
            transform: `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`,
            borderRadius: startRadius,
            boxShadow: "0 10px 26px rgba(0,0,0,0.28)",
          },
          {
            transform: `translate3d(${midX}px, ${midY}px, 0) scale(${midS}) rotate(${
              dockingToTransport ? "-8deg" : "0deg"
            })`,
            borderRadius: dockingToTransport ? "36%" : startRadius,
            boxShadow: "0 24px 56px rgba(0,0,0,0.44)",
            offset: 0.46,
          },
          {
            transform: "translate3d(0px, 0px, 0) scale(1, 1) rotate(0deg)",
            borderRadius: endRadius,
            boxShadow: "0 8px 24px rgba(0,0,0,0.28)",
          },
        ],
        {
          duration: dockingToTransport
            ? 460
            : Math.min(540, Math.max(380, SPRING_SILK.durationMs)),
          easing: SPRING_SILK.easing,
          fill: "forwards",
        },
      );

      flightAnim.finished
        .then(() => {
          if (cancelled) return;
          if (targetEl) {
            if (dockingToTransport) {
              // Tactile vinyl-seated dock pulse on the bottom-center mini-vinyl
              targetEl.animate(
                [
                  { transform: "scale(1)", boxShadow: "0 0 0 0 var(--canto-accent)" },
                  {
                    transform: "scale(1.22)",
                    boxShadow: "0 0 0 6px var(--canto-accent-soft), 0 0 18px var(--canto-accent)",
                    offset: 0.45,
                  },
                  { transform: "scale(0.96)", offset: 0.78 },
                  { transform: "scale(1)", boxShadow: "0 0 0 0 transparent" },
                ],
                { duration: 360, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
              );
            } else {
              targetEl.style.transition = "opacity 110ms ease-out";
              targetEl.style.opacity = "1";
            }
          }
          const dissolve = carrierEl.animate([{ opacity: 1 }, { opacity: 0 }], {
            duration: dockingToTransport ? 95 : 120,
            easing: EASE_CURTAIN_OPEN,
            fill: "forwards",
          });
          return dissolve.finished;
        })
        .catch(() => {})
        .finally(() => {
          if (targetEl && !dockingToTransport) {
            targetEl.style.transition = "";
            targetEl.style.opacity = "";
          }
          if (!cancelled) {
            useFlightStore.getState().setActiveFlight(null);
          }
        });
    };

    rafId = window.requestAnimationFrame(tryFly);

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
      cleanupTarget();
    };
  }, [activeFlight, carrierEl]);

  if (!activeFlight) return null;

  return (
    <div className="pointer-events-none fixed inset-0 z-[9990] overflow-hidden">
      <div
        ref={setCarrierEl}
        style={{
          position: "fixed",
          left: `${activeFlight.fromRect.left}px`,
          top: `${activeFlight.fromRect.top}px`,
          width: `${activeFlight.fromRect.width}px`,
          height: `${activeFlight.fromRect.height}px`,
          transformOrigin: "top left",
          opacity: 0,
        }}
        className="overflow-hidden border border-[var(--canto-accent)]/70 bg-[var(--canto-bg-elevated)]"
      >
        <img
          src={activeFlight.src}
          alt={activeFlight.title || ""}
          className="h-full w-full object-cover"
        />
        <span className="pointer-events-none absolute left-1.5 top-1.5 font-mono text-[9px] text-[var(--canto-accent)]">
          +
        </span>
        <span className="pointer-events-none absolute bottom-1.5 right-1.5 font-mono text-[9px] text-[var(--canto-accent)]">
          +
        </span>
      </div>
    </div>
  );
};
