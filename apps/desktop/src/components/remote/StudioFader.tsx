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

function quantize(v: number, min: number, max: number, step: number): number {
  if (!Number.isFinite(step) || step <= 0) return clamp(v, min, max);
  const steps = Math.round((v - min) / step);
  const snapped = min + steps * step;
  const decimals = step < 1 ? Math.min(4, String(step).split(".")[1]?.length ?? 2) : 0;
  return clamp(Number(snapped.toFixed(decimals)), min, max);
}

/**
 * Braun / Nagra / OP-1 Field inspired tactile studio fader rail:
 * - Engraved millimeter scale ticks + luminous live fill groove
 * - Pointer-captured precision drag with magnetic detent snapping & Android/HarmonyOS haptic ticks
 * - Floating magnifying readout pill while scrubbing so the fingertip never obscures the number
 * - Double-tap resets cleanly to `defaultValue` when provided
 */
export const StudioFader: React.FC<StudioFaderProps> = ({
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
  const lastTapRef = useRef<number>(0);
  const latestValRef = useRef<number>(value);
  const [dragging, setDragging] = useState(false);

  const safeSpan = Math.max(1e-6, max - min);
  const clampedValue = clamp(value, min, max);
  latestValRef.current = clampedValue;
  const pct = clamp(((clampedValue - min) / safeSpan) * 100, 0, 100);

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

      // Magnetic detent attraction within 2.2% of full rail span
      let hitDetent: number | null = null;
      if (detents && detents.length > 0) {
        const snapWindow = safeSpan * 0.022;
        for (const d of detents) {
          if (Math.abs(next - d) <= snapWindow) {
            next = d;
            hitDetent = d;
            break;
          }
        }
      }

      const finalVal = hitDetent !== null ? hitDetent : quantize(next, min, max, step);
      if (hitDetent !== null && lastDetentRef.current !== hitDetent) {
        lastDetentRef.current = hitDetent;
        hapticDetent();
      } else if (hitDetent === null) {
        lastDetentRef.current = null;
      }
      return finalVal;
    },
    [detents, max, min, safeSpan, step],
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.stopPropagation();

    const now = performance.now();
    if (defaultValue !== undefined && now - lastTapRef.current < 280) {
      lastTapRef.current = 0;
      const resetVal = clamp(defaultValue, min, max);
      hapticTick();
      onChange(resetVal);
      onCommit?.(resetVal);
      return;
    }
    lastTapRef.current = now;

    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    hapticTick();
    const next = computeFromClientX(e.clientX);
    latestValRef.current = next;
    onChange(next);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging || disabled) return;
    e.stopPropagation();
    const next = computeFromClientX(e.clientX);
    if (next !== latestValRef.current) {
      latestValRef.current = next;
      onChange(next);
    }
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    e.stopPropagation();
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    setDragging(false);
    lastDetentRef.current = null;
    onCommit?.(latestValRef.current);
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
    const next = quantize(clampedValue + delta, min, max, step);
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
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      onKeyDown={handleKeyDown}
      style={{ touchAction: "none" }}
      className={`relative flex w-full select-none items-center ${
        compact ? "h-8" : "h-10"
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
      {detents && detents.length > 0 && (
        <div className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2">
          {detents.map((d) => {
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
};
