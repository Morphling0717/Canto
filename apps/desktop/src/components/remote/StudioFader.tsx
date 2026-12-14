import React, { useCallback, useMemo, useRef, useState } from "react";
import { hapticDetent, hapticTick } from "../../remote/remotePhysics";

export interface StudioFaderProps {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (next: number) => void;
  onCommit?: (finalVal: number) => void;
  detents?: number[];
  defaultValue?: number;
  formatValue?: (v: number) => string;
  tickCount?: number;
  accentColor?: string;
  disabled?: boolean;
  compact?: boolean;
  ariaLabel?: string;
}

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

export function quantizeFaderValue(v: number, min: number, max: number, step: number): number {
  if (!Number.isFinite(step) || step <= 0) return clamp(v, min, max);
  const steps = Math.round((v - min) / step);
  const snapped = min + steps * step;
  const decimals = step < 1 ? Math.min(4, String(step).split(".")[1]?.length ?? 2) : 0;
  return clamp(Number(snapped.toFixed(decimals)), min, max);
}

/**
 * Braun / Nagra / OP-1 Field inspired tactile studio fader rail:
 * - Preserves vertical page scrolling cleanly (`touch-action: pan-y` + 6px horizontal intent lock)
 *   so scrolling past stacked faders NEVER blocks scrolling or mutates live OBS parameters/volume!
 * - Quantizes every emitted value (including detents) to `step` so integer Rust fields never get floats
 * - Distance-aware double-tap resets cleanly to `defaultValue` when provided
 */
export const StudioFader: React.FC<StudioFaderProps> = React.memo(
  ({
    value,
    min,
    max,
    step = 1,
    onChange,
    onCommit,
    detents,
    defaultValue,
    formatValue,
    tickCount = 11,
    accentColor,
    disabled = false,
    compact = false,
    ariaLabel,
  }) => {
    const trackRef = useRef<HTMLDivElement | null>(null);
    const lastDetentRef = useRef<number | null>(null);
    const lastTapRef = useRef<{ time: number; x: number }>({ time: 0, x: 0 });
    const latestValRef = useRef<number>(value);
    const gestureRef = useRef<{
      pointerId: number | null;
      startX: number;
      startY: number;
      axis: "none" | "x" | "y";
      moved: boolean;
    }>({ pointerId: null, startX: 0, startY: 0, axis: "none", moved: false });
    const [dragging, setDragging] = useState(false);

    const safeSpan = Math.max(1e-6, max - min);
    const clampedValue = clamp(value, min, max);
    latestValRef.current = clampedValue;
    const pct = clamp(((clampedValue - min) / safeSpan) * 100, 0, 100);

    const safeDetents = useMemo(() => {
      if (!detents || detents.length === 0) return [];
      const seen = new Set<number>();
      const out: number[] = [];
      for (const raw of detents) {
        const q = quantizeFaderValue(raw, min, max, step);
        if (!seen.has(q)) {
          seen.add(q);
          out.push(q);
        }
      }
      return out;
    }, [detents, min, max, step]);

    const ticks = useMemo(() => {
      const count = Math.max(3, tickCount);
      return Array.from({ length: count }, (_, idx) => {
        const ratio = idx / (count - 1);
        const isMajor = idx === 0 || idx === count - 1 || idx === Math.floor(count / 2);
        return { ratio, isMajor };
      });
    }, [tickCount]);

    const computeFromClientX = useCallback(
      (clientX: number): number => {
        const el = trackRef.current;
        if (!el) return latestValRef.current;
        const rect = el.getBoundingClientRect();
        const rawRatio = clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1);
        let next = min + rawRatio * safeSpan;

        // Magnetic detent attraction within 2.2% of full rail span (always quantized to `step`!)
        let hitDetent: number | null = null;
        if (safeDetents.length > 0) {
          const snapWindow = safeSpan * 0.022;
          for (const d of safeDetents) {
            if (Math.abs(next - d) <= snapWindow) {
              next = d;
              hitDetent = d;
              break;
            }
          }
        }

        const finalVal =
          hitDetent !== null
            ? quantizeFaderValue(hitDetent, min, max, step)
            : quantizeFaderValue(next, min, max, step);
        if (hitDetent !== null && lastDetentRef.current !== hitDetent) {
          lastDetentRef.current = hitDetent;
          hapticDetent();
        } else if (hitDetent === null) {
          lastDetentRef.current = null;
        }
        return finalVal;
      },
      [safeDetents, max, min, safeSpan, step],
    );

    const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      if (disabled) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;

      const now = performance.now();
      if (
        defaultValue !== undefined &&
        now - lastTapRef.current.time < 280 &&
        Math.abs(e.clientX - lastTapRef.current.x) <= 28
      ) {
        lastTapRef.current = { time: 0, x: 0 };
        const resetVal = quantizeFaderValue(defaultValue, min, max, step);
        hapticTick();
        latestValRef.current = resetVal;
        onChange(resetVal);
        onCommit?.(resetVal);
        return;
      }
      lastTapRef.current = { time: now, x: e.clientX };

      // For mouse pointer, engage immediately; for touch/pen, wait for horizontal intent so
      // vertical scrolling past stacked faders works seamlessly like native iOS/Android!
      if (e.pointerType === "mouse") {
        e.stopPropagation();
        gestureRef.current = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          axis: "x",
          moved: true,
        };
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
        setDragging(true);
        hapticTick();
        const next = computeFromClientX(e.clientX);
        latestValRef.current = next;
        onChange(next);
      } else {
        gestureRef.current = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          axis: "none",
          moved: false,
        };
      }
    };

    const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      const g = gestureRef.current;
      if (disabled || g.pointerId !== e.pointerId) return;

      const dx = e.clientX - g.startX;
      const dy = e.clientY - g.startY;

      if (g.axis === "none") {
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
        if (Math.abs(dx) >= Math.abs(dy) * 1.15) {
          g.axis = "x";
          g.moved = true;
          e.stopPropagation();
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // ignore
          }
          setDragging(true);
          hapticTick();
        } else {
          // User is scrolling vertically -> yield cleanly without mutating value!
          g.axis = "y";
          return;
        }
      }

      if (g.axis !== "x") return;
      e.stopPropagation();
      const next = computeFromClientX(e.clientX);
      if (next !== latestValRef.current) {
        latestValRef.current = next;
        onChange(next);
      }
    };

    const finishDrag = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
      const g = gestureRef.current;
      if (g.pointerId !== e.pointerId) return;
      g.pointerId = null;

      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }

      const wasHorizontal = g.axis === "x";
      const wasTap = !cancelled && g.axis === "none" && !g.moved;
      g.axis = "none";
      setDragging(false);
      lastDetentRef.current = null;

      if (wasHorizontal) {
        e.stopPropagation();
        onCommit?.(latestValRef.current);
      } else if (wasTap && !disabled) {
        // Deliberate stationary tap on track sets and commits value cleanly
        e.stopPropagation();
        hapticTick();
        const next = computeFromClientX(e.clientX);
        latestValRef.current = next;
        onChange(next);
        onCommit?.(next);
      }
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (disabled) return;
      let delta = 0;
      if (e.key === "ArrowRight" || e.key === "ArrowUp") delta = step;
      else if (e.key === "ArrowLeft" || e.key === "ArrowDown") delta = -step;
      else if (e.key === "Home") {
        e.preventDefault();
        onChange(min);
        onCommit?.(min);
        return;
      } else if (e.key === "End") {
        e.preventDefault();
        onChange(max);
        onCommit?.(max);
        return;
      } else {
        return;
      }
      e.preventDefault();
      const next = quantizeFaderValue(clampedValue + delta, min, max, step);
      onChange(next);
      onCommit?.(next);
    };

    const fillStyleColor = accentColor || "var(--canto-accent)";
    const readout = formatValue ? formatValue(clampedValue) : String(clampedValue);

    return (
      <div
        ref={trackRef}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={ariaLabel}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={clampedValue}
        aria-disabled={disabled}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => finishDrag(e, false)}
        onPointerCancel={(e) => finishDrag(e, true)}
        onKeyDown={handleKeyDown}
        style={{ touchAction: "pan-y" }}
        className={`relative flex w-full select-none items-center ${
          compact ? "h-9" : "h-10"
        } ${disabled ? "cursor-not-allowed opacity-45" : "cursor-ew-resize"} focus:outline-none`}
      >
        {/* Floating Magnifying Readout Pill above thumb while scrubbing */}
        {dragging && (
          <div
            className="canto-mono pointer-events-none absolute -top-7 z-30 -translate-x-1/2 rounded-full border border-[var(--canto-hairline-strong)] bg-[var(--canto-surface-1)]/95 px-2.5 py-0.5 text-[11px] font-semibold text-[var(--canto-ink-primary)] shadow-lg backdrop-blur-md"
            style={{ left: `${clamp(pct, 8, 92)}%` }}
          >
            {readout}
          </div>
        )}

        {/* Engraved Millimeter Tick Marks */}
        <div className="pointer-events-none absolute inset-x-1 bottom-0.5 flex items-end justify-between">
          {ticks.map((t, idx) => (
            <span
              key={idx}
              className={`w-[1px] rounded-full ${
                t.isMajor
                  ? "h-2 bg-[var(--canto-ink-muted)]/60"
                  : "h-1 bg-[var(--canto-ink-muted)]/30"
              }`}
            />
          ))}
        </div>

        {/* Detent Marker Dots */}
        {safeDetents.length > 0 && (
          <div className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2">
            {safeDetents.map((d) => {
              const dp = clamp(((d - min) / safeSpan) * 100, 0, 100);
              return (
                <span
                  key={d}
                  style={{ left: `${dp}%` }}
                  className="absolute top-1/2 h-2.5 w-[2px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--canto-ink-muted)]/45"
                />
              );
            })}
          </div>
        )}

        {/* Recessed Machined Channel Groove */}
        <div
          className={`relative w-full overflow-hidden rounded-full border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] shadow-inner ${
            compact ? "h-1.5" : "h-2"
          }`}
        >
          <div
            className="h-full rounded-full"
            style={{
              width: `${pct}%`,
              background: fillStyleColor,
              boxShadow: dragging ? `0 0 12px ${fillStyleColor}` : undefined,
            }}
          />
        </div>

        {/* Weighted Metallic Studio Fader Cap */}
        <div
          style={{ left: `${pct}%` }}
          className={`pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-lg border transition-transform duration-150 ${
            compact ? "h-4.5 w-3.5" : "h-5.5 w-4.5"
          } ${
            dragging
              ? "scale-115 border-[var(--canto-accent)] bg-[var(--canto-ink-primary)] shadow-[0_0_16px_rgba(223,176,91,0.5)]"
              : "border-[var(--canto-hairline-strong)] bg-[var(--canto-surface-1)] shadow-[0_2px_8px_rgba(0,0,0,0.4)]"
          }`}
        >
          {/* Center Engraved Hairline Grip */}
          <span
            className={`absolute left-1/2 top-1/2 h-2.5 w-[2px] -translate-x-1/2 -translate-y-1/2 rounded-full ${
              dragging ? "bg-[#090b0e]" : "bg-[var(--canto-accent)]"
            }`}
          />
        </div>
      </div>
    );
  },
);
StudioFader.displayName = "StudioFader";
