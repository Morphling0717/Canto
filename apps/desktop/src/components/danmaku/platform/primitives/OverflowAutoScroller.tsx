import React, { useEffect, useLayoutEffect, useRef, useState } from "react";

export interface OverflowAutoScrollerProps {
  /**
   * Scroll direction when content genuinely exceeds viewport:
   * - `"y"`: vertical scroll for multi-line bodies or vertical-writing titles inside height-bounded docks
   * - `"x"`: left-to-right scroll for single-line welcome/titles/lyrics/meta
   * - `"x-rtl"`: right-to-left block-axis scroll for `writing-mode: vertical-rl` multi-column slips
   */
  axis: "y" | "x" | "x-rtl";
  /** Disable scrolling animation (e.g. during floods or `enable_animations = false`). */
  disabled?: boolean;
  /**
   * When `disabled` is true on `axis="x"`, wrap text onto multiple lines (`break-words`)
   * instead of clipping so zero characters are ever lost even with animations off (default `true`).
   */
  fallbackWrap?: boolean;
  /** Scroll speed in px/sec (default 22px/s for smooth broadcast reading). */
  speedPxPerSec?: number;
  /** Dwell time in ms at start and end boundaries (default 1400ms). */
  pauseMs?: number;
  /**
   * Optional exact line height in px (used with `maxLines` on `axis="y"`).
   * Snaps outer viewport maxHeight to an integer multiple of `lineHeightPx` so rested lines
   * NEVER get sliced horizontally across glyph ascenders/descenders!
   */
  lineHeightPx?: number;
  /** Maximum integer lines shown at once before scrolling vertically (`axis="y"`). */
  maxLines?: number;
  className?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}

type FeatherMode = "none" | "x-right" | "x-both" | "x-left" | "y-both";

function resolveFeatherMask(mode: FeatherMode): string {
  switch (mode) {
    case "x-right":
      return "linear-gradient(90deg, #000 0%, #000 calc(100% - 14px), transparent 100%)";
    case "x-both":
      return "linear-gradient(90deg, transparent 0%, #000 12px, #000 calc(100% - 12px), transparent 100%)";
    case "x-left":
      return "linear-gradient(90deg, transparent 0%, #000 14px, #000 100%)";
    case "y-both":
      return "linear-gradient(to bottom, transparent 0%, #000 5px, #000 calc(100% - 5px), transparent 100%)";
    case "none":
    default:
      return "";
  }
}

/**
 * Broadcast Zero-Truncation Adaptive Auto-Scroller (`OverflowAutoScroller`).
 *
 * - Measures real inner content vs container size via `ResizeObserver`.
 * - When content fits (`overflow <= 2px`): renders 100% static with ZERO animation, ZERO mask, ZERO rAF loop.
 * - When `axis="x"` overflows: glides smoothly back-and-forth with directional soft edge feathering
 *   (only on the edge(s) holding off-screen text) so text NEVER looks hard-sliced mid-character.
 * - When `disabled` is true on `axis="x"` with `fallbackWrap={true}`: automatically switches to
 *   multi-line `whitespace-normal break-words` so ZERO characters are ever hidden!
 */
export const OverflowAutoScroller: React.FC<OverflowAutoScrollerProps> = ({
  axis,
  disabled = false,
  fallbackWrap = true,
  speedPxPerSec = 22,
  pauseMs = 1400,
  lineHeightPx,
  maxLines,
  className = "",
  style,
  children,
}) => {
  const outerRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const [overflowPx, setOverflowPx] = useState(0);

  const shouldWrapStatic = axis === "x" && disabled && fallbackWrap;

  const snappedMaxH =
    axis === "y" &&
    typeof lineHeightPx === "number" &&
    lineHeightPx > 0 &&
    typeof maxLines === "number" &&
    maxLines >= 1
      ? Math.ceil(lineHeightPx * maxLines) + 1
      : undefined;

  useLayoutEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner) return;
    if (shouldWrapStatic) {
      setOverflowPx(0);
      return;
    }

    const measure = () => {
      const diff =
        axis === "y"
          ? inner.scrollHeight - outer.clientHeight
          : inner.scrollWidth - outer.clientWidth;
      setOverflowPx(diff > 3 ? Math.ceil(diff) : 0);
    };

    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(outer);
    ro.observe(inner);
    return () => ro.disconnect();
  }, [axis, snappedMaxH, shouldWrapStatic, children]);

  useEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!inner || !outer) return;

    let lastMaskMode: FeatherMode = "none";
    const applyMask = (mode: FeatherMode) => {
      if (mode === lastMaskMode) return;
      lastMaskMode = mode;
      const m = resolveFeatherMask(mode);
      outer.style.maskImage = m;
      outer.style.webkitMaskImage = m;
    };

    if (disabled || shouldWrapStatic || overflowPx <= 0) {
      inner.style.transform = "translate3d(0, 0, 0)";
      outer.style.maskImage = "";
      outer.style.webkitMaskImage = "";
      return;
    }

    const travelMs = Math.max(1200, (overflowPx / Math.max(8, speedPxPerSec)) * 1000);
    const totalCycleMs = pauseMs + travelMs + pauseMs + 480;
    let rafId = 0;
    let startTs: number | null = null;

    if (axis === "x") {
      applyMask("x-right");
    } else if (axis === "x-rtl") {
      applyMask("x-left");
    }

    const tick = (now: number) => {
      if (startTs === null) startTs = now;
      const elapsed = (now - startTs) % totalCycleMs;
      let offset = 0;
      let moving = false;
      if (elapsed <= pauseMs) {
        offset = 0;
        moving = false;
      } else if (elapsed <= pauseMs + travelMs) {
        const t = (elapsed - pauseMs) / travelMs;
        offset = t * overflowPx;
        moving = true;
      } else if (elapsed <= pauseMs + travelMs + pauseMs) {
        offset = overflowPx;
        moving = false;
      } else {
        const r = (elapsed - pauseMs - travelMs - pauseMs) / 480;
        offset = overflowPx * (1 - r);
        moving = true;
      }

      if (axis === "y") {
        applyMask(moving ? "y-both" : "none");
        inner.style.transform = `translate3d(0, -${offset.toFixed(1)}px, 0)`;
      } else if (axis === "x-rtl") {
        const mode: FeatherMode =
          offset <= 1 ? "x-left" : offset >= overflowPx - 1 ? "x-right" : "x-both";
        applyMask(mode);
        inner.style.transform = `translate3d(${offset.toFixed(1)}px, 0, 0)`;
      } else {
        const mode: FeatherMode =
          offset <= 1 ? "x-right" : offset >= overflowPx - 1 ? "x-left" : "x-both";
        applyMask(mode);
        inner.style.transform = `translate3d(-${offset.toFixed(1)}px, 0, 0)`;
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
      inner.style.transform = "translate3d(0, 0, 0)";
      outer.style.maskImage = "";
      outer.style.webkitMaskImage = "";
    };
  }, [axis, disabled, shouldWrapStatic, overflowPx, pauseMs, speedPxPerSec]);

  return (
    <div
      ref={outerRef}
      data-overflow-scroller={axis}
      data-overflow-active={overflowPx > 0 && !disabled && !shouldWrapStatic ? "true" : "false"}
      className={`relative ${shouldWrapStatic ? "overflow-visible" : "overflow-hidden"} ${className}`}
      style={{
        ...(axis === "x-rtl"
          ? { display: "flex", justifyContent: "flex-end", alignItems: "stretch" }
          : undefined),
        ...(snappedMaxH !== undefined && !disabled ? { maxHeight: `${snappedMaxH}px` } : undefined),
        ...style,
      }}
    >
      <div
        ref={innerRef}
        className={shouldWrapStatic ? "whitespace-normal break-words" : undefined}
        style={{
          display: shouldWrapStatic
            ? "block"
            : axis === "x"
              ? "inline-flex"
              : axis === "x-rtl"
                ? "inline-block"
                : "block",
          whiteSpace: shouldWrapStatic ? "normal" : axis === "x" ? "nowrap" : undefined,
          flexShrink: axis === "x-rtl" ? 0 : undefined,
          height: axis === "x-rtl" ? "100%" : undefined,
          willChange: overflowPx > 0 && !disabled && !shouldWrapStatic ? "transform" : undefined,
        }}
      >
        {children}
      </div>
    </div>
  );
};
