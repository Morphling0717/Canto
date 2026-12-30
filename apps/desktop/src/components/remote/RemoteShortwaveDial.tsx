import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { REQUEST_SOURCE_CHANNELS } from "../../data/requestSources";
import { hapticDetent } from "../../remote/remotePhysics";

interface RemoteShortwaveDialProps {
  value: string;
  ecoMode: boolean;
  onChange: (nextId: string) => void;
}

/**
 * Horizontal scrollable music platform selector bar.
 */
export const RemoteShortwaveDial: React.FC<RemoteShortwaveDialProps> = React.memo(({
  value,
  ecoMode,
  onChange,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const btnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const valueRef = useRef(value);
  valueRef.current = value;
  const [needle, setNeedle] = useState<{ left: number; width: number; ready: boolean }>({
    left: 0,
    width: 0,
    ready: false,
  });

  const measure = () => {
    const btn = btnRefs.current[valueRef.current];
    if (!btn) return;
    setNeedle({
      left: btn.offsetLeft,
      width: btn.offsetWidth,
      ready: true,
    });
  };

  useLayoutEffect(() => {
    measure();
  }, [value]);

  useEffect(() => {
    const btn = btnRefs.current[value];
    const scroller = scrollRef.current;
    if (!btn || !scroller) return;
    const targetLeft = btn.offsetLeft - scroller.clientWidth / 2 + btn.offsetWidth / 2;
    scroller.scrollTo({
      left: Math.max(0, targetLeft),
      behavior: ecoMode ? "auto" : "smooth",
    });
  }, [value, ecoMode]);

  useEffect(() => {
    const track = trackRef.current;
    if (!track || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(track);
    return () => ro.disconnect();
  }, []);

  return (
    <div className="overflow-hidden rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)]/88 backdrop-blur-xl">
      {/* Scrollable Platform Selector */}
      <div
        ref={scrollRef}
        className="relative overflow-x-auto p-1.5 [scrollbar-width:none]"
      >
        <div ref={trackRef} className="relative inline-flex min-w-full items-stretch gap-1">
          {/* Sliding Active Indicator */}
          {needle.ready && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute bottom-0 top-0 rounded-xl border border-[var(--canto-accent)]/45 bg-[var(--canto-accent)]/14"
              style={{
                width: `${needle.width}px`,
                transform: `translate3d(${needle.left}px, 0, 0)`,
                transition: ecoMode
                  ? "none"
                  : "transform 300ms cubic-bezier(0.22, 1.15, 0.36, 1), width 240ms ease",
              }}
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
                onClick={() => {
                  hapticDetent();
                  onChange(ch.id);
                }}
                className={`relative z-10 flex shrink-0 items-center justify-center rounded-xl px-3 py-2 transition-colors focus:outline-none active:scale-95 ${
                  active
                    ? "text-[var(--canto-accent)]"
                    : "text-[var(--canto-ink-secondary)]"
                }`}
              >
                <span className="text-[12px] font-semibold leading-none">{ch.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
});
RemoteShortwaveDial.displayName = "RemoteShortwaveDial";
