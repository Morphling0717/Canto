import React, { useEffect, useRef } from "react";
import { Disc3 } from "lucide-react";
import { derivePosterGradient } from "../../theme/stageTheme";

export interface CoverFlightRequest {
  id: number;
  coverUrl?: string | null;
  title: string;
  startX: number;
  startY: number;
  kind: "queue" | "play";
}

interface RemoteFlightOverlayProps {
  flights: CoverFlightRequest[];
  ecoMode: boolean;
  onFlightComplete: (id: number, kind: "queue" | "play") => void;
}

function easeOutCubic(t: number): number {
  const inv = 1 - t;
  return 1 - inv * inv * inv;
}

const FlightDisc: React.FC<{
  flight: CoverFlightRequest;
  onDone: (id: number, kind: "queue" | "play") => void;
}> = ({ flight, onDone }) => {
  const discRef = useRef<HTMLDivElement | null>(null);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useEffect(() => {
    const el = discRef.current;
    if (!el) {
      doneRef.current(flight.id, flight.kind);
      return;
    }

    const targetEl = document.querySelector<HTMLElement>("[data-remote-dock-target='stage']");
    const targetRect = targetEl?.getBoundingClientRect();
    const hasRect = Boolean(targetRect && targetRect.width > 0 && targetRect.height > 0);
    const endX = hasRect ? targetRect!.left + targetRect!.width / 2 : 58;
    const endY = hasRect ? targetRect!.top + targetRect!.height / 2 : window.innerHeight - 44;

    const sx = flight.startX;
    const sy = flight.startY;
    // Elevated parabolic control point so the mini disc visibly arcs across the stage
    const cx = (sx + endX) * 0.5 + (sx > endX ? 28 : -28);
    const cy = Math.min(sy, endY) - Math.min(130, Math.max(72, Math.abs(sy - endY) * 0.34));

    const durationMs = 430;
    const startMs = performance.now();
    let rafId = 0;

    const step = (now: number) => {
      const rawT = Math.min(1, Math.max(0, (now - startMs) / durationMs));
      const t = easeOutCubic(rawT);
      const u = 1 - t;

      // Quadratic Bezier P(t) = u^2 P0 + 2ut P1 + t^2 P2
      const x = u * u * sx + 2 * u * t * cx + t * t * endX;
      const y = u * u * sy + 2 * u * t * cy + t * t * endY;
      const scale = 1.08 - 0.68 * t;
      const rot = t * (flight.kind === "play" ? 300 : 210);
      const opacity = rawT < 0.82 ? 1 : Math.max(0, (1 - rawT) / 0.18);

      el.style.transform = `translate3d(${(x - 21).toFixed(1)}px, ${(y - 21).toFixed(1)}px, 0) scale(${scale.toFixed(3)}) rotate(${rot.toFixed(1)}deg)`;
      el.style.opacity = opacity.toFixed(3);

      if (rawT < 1) {
        rafId = window.requestAnimationFrame(step);
      } else {
        doneRef.current(flight.id, flight.kind);
      }
    };

    rafId = window.requestAnimationFrame(step);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [flight.id, flight.kind, flight.startX, flight.startY]);

  const fallbackBg = derivePosterGradient(flight.title || "canto");

  return (
    <div
      ref={discRef}
      style={{
        transform: `translate3d(${flight.startX - 21}px, ${flight.startY - 21}px, 0)`,
      }}
      className="pointer-events-none fixed left-0 top-0 z-[70] flex h-[42px] w-[42px] items-center justify-center overflow-hidden rounded-full border-2 border-[var(--canto-accent)] bg-[#0b0d12] shadow-[0_0_20px_rgba(223,176,91,0.65)] will-change-transform"
    >
      {flight.coverUrl ? (
        <img
          src={flight.coverUrl}
          alt=""
          crossOrigin="anonymous"
          referrerPolicy="no-referrer"
          className="h-full w-full object-cover"
        />
      ) : (
        <div
          className="flex h-full w-full items-center justify-center text-white/80"
          style={{ background: fallbackBg }}
        >
          <Disc3 className="h-4 w-4" />
        </div>
      )}
      <span className="absolute h-2.5 w-2.5 rounded-full border border-[var(--canto-accent)] bg-[#090b0e]" />
    </div>
  );
};

/**
 * Global GPU Parabolic Cover-to-Dock Flight Layer ("抛碟入匣"):
 * - Launches a 42x42 mini vinyl disc from any tapped enqueue/play button along a Bezier arc
 *   straight into the `01 台前` floating dock icon
 * - Zero React re-renders during flight; automatically skipped when `ecoMode` is enabled
 */
export const RemoteFlightOverlay: React.FC<RemoteFlightOverlayProps> = ({
  flights,
  ecoMode,
  onFlightComplete,
}) => {
  useEffect(() => {
    if (!ecoMode || flights.length === 0) return;
    flights.forEach((f) => onFlightComplete(f.id, f.kind));
  }, [ecoMode, flights, onFlightComplete]);

  if (ecoMode || flights.length === 0) return null;

  return (
    <div className="pointer-events-none fixed inset-0 z-[70] overflow-hidden" aria-hidden="true">
      {flights.map((f) => (
        <FlightDisc key={f.id} flight={f} onDone={onFlightComplete} />
      ))}
    </div>
  );
};
