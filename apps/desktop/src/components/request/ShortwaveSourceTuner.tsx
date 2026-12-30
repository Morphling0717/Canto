import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  REQUEST_SOURCE_CHANNELS,
  type RequestSourceChannel,
} from "../../data/requestSources";

export { REQUEST_SOURCE_CHANNELS, type RequestSourceChannel };

interface ShortwaveSourceTunerProps {
  value: string;
  onChange: (next: string) => void;
  compact?: boolean;
}

/**
 * Braun / Nagra Shortwave Radio Frequency Tuner:
 * - Physical analog ruler ticks + sliding glowing luminous tuning needle
 * - Smooth spring glide across all 10 broadcast audio/video channels
 * - Native Dark Titanium & Daylight Silver Aluminum contrast
 */
export const ShortwaveSourceTuner: React.FC<ShortwaveSourceTunerProps> = ({
  value,
  onChange,
  compact = false,
}) => {
  const railRef = useRef<HTMLDivElement | null>(null);
  const btnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [needle, setNeedle] = useState<{ left: number; width: number; ready: boolean }>({
    left: 0,
    width: 0,
    ready: false,
  });

  const measure = () => {
    const rail = railRef.current;
    const btn = btnRefs.current[value];
    if (!rail || !btn) return;
    setNeedle({
      left: btn.offsetLeft,
      width: btn.offsetWidth,
      ready: true,
    });
  };

  useLayoutEffect(() => {
    measure();
  }, [value, compact]);

  useEffect(() => {
    const rail = railRef.current;
    if (!rail) return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(rail);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [value, compact]);

  return (
    <div
      className={`rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-glass)] backdrop-blur-2xl select-none transition-all duration-300 ${
        compact ? "px-3 py-2" : "px-3.5 py-2.5"
      }`}
    >
      {/* Platform Selector Track */}
      <div className="relative overflow-x-auto pb-0.5 [scrollbar-width:none]">
        <div
          ref={railRef}
          className="relative inline-grid min-w-full grid-cols-10 items-stretch"
        >
          {/* Sliding Active Channel Pill */}
          {needle.ready && (
            <div
              aria-hidden="true"
              style={{
                transform: `translate3d(${needle.left}px, 0, 0)`,
                width: `${needle.width}px`,
              }}
              className="pointer-events-none absolute inset-y-0 z-0 rounded-lg border border-[var(--canto-accent)]/55 bg-[var(--canto-accent-soft)] transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
            />
          )}

          {REQUEST_SOURCE_CHANNELS.map((ch) => {
            const active = ch.id === value;
            return (
              <button
                key={ch.id}
                ref={(el) => {
                  btnRefs.current[ch.id] = el;
                }}
                type="button"
                onClick={() => onChange(ch.id)}
                title={ch.label}
                className={`relative z-10 flex min-w-[60px] items-center justify-center rounded-lg px-1.5 transition-colors ${
                  compact ? "py-1" : "py-1.5"
                } ${
                  active
                    ? "text-[var(--canto-ink)]"
                    : "text-[var(--canto-ink-muted)] hover:text-[var(--canto-ink)]"
                }`}
              >
                <span
                  className={`truncate text-[11.5px] ${
                    active ? "font-semibold" : "font-normal"
                  }`}
                >
                  {ch.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
