import { useLayoutEffect, useState, type RefObject } from "react";

/**
 * Clean Historical-Exit Viewport Fitter for Finite Horizontal Tracks (`DM-05` & `DM-06`).
 *
 * Guarantees TWO strict broadcast invariants simultaneously:
 * 1. **Newest-Message Unconditional Guarantee**: The newest arriving item (`items[items.length - 1]`)
 *    is ALWAYS kept visible (`display !== "none"`), even if it is a 200+ character SuperChat or
 *    ultra-long danmaku (long items cap their own max-width and use `<OverflowAutoScroller>` inside
 *    so they never drop AND never exceed track width!).
 * 2. **Zero Half-Cut / Half-Faded Historical Cards**: Walking backward from newest to oldest, only
 *    complete historical cards whose full pixel widths fit inside `trackEl.clientWidth` stay shown;
 *    older historical cards pushed past the exit boundary retire cleanly as whole cards instead of
 *    freezing half-sliced under a blurry gradient mask.
 *
 * Runs synchronously in `useLayoutEffect` + `ResizeObserver` so there is ZERO visual flicker and
 * ZERO React state-update re-render loops.
 */
export function useHistoricalExitFit(
  trackRef: RefObject<HTMLElement | null>,
  gapPx: number,
  depsKey: string,
): void {
  useLayoutEffect(() => {
    const track = trackRef.current;
    if (!track) return;

    const fit = () => {
      const children = Array.from(
        track.querySelectorAll<HTMLElement>(":scope > [data-fit-item]"),
      );
      if (children.length === 0) return;

      // Restore all candidates momentarily inside layout phase to read exact unclipped widths
      for (const el of children) {
        el.style.display = "";
      }

      const availW = track.clientWidth;
      if (availW <= 16) return;

      // Items are ordered oldest (0) -> newest (length - 1).
      // Always keep the newest item unconditionally!
      let usedW = 0;
      let firstKeptIdx = children.length - 1;

      for (let i = children.length - 1; i >= 0; i--) {
        // Measure pre-transform layout width (`offsetWidth`) so it matches `track.clientWidth`
        // identically even when an ancestor stage applies `transform: scale(s) rotate(deg)`!
        const w = Math.ceil(children[i].offsetWidth);
        if (i === children.length - 1) {
          usedW = w;
          firstKeptIdx = i;
          continue;
        }
        if (usedW + gapPx + w <= availW - 2) {
          usedW += gapPx + w;
          firstKeptIdx = i;
        } else {
          break;
        }
      }

      for (let i = 0; i < firstKeptIdx; i++) {
        children[i].style.display = "none";
      }
    };

    fit();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(fit);
    ro.observe(track);
    return () => ro.disconnect();
  }, [trackRef, gapPx, depsKey]);
}

/**
 * Tracks whether a vertical feed container actually overflows vertically so we ONLY apply a tight
 * top-edge scroll feather (`3.5%`) when historical messages exist above the viewport — never fading
 * out non-overflowing top cards!
 */
export function useVerticalOverflowFlag(
  feedRef: RefObject<HTMLElement | null>,
  depsKey: string,
): boolean {
  const [overflowing, setOverflowing] = useState(false);

  useLayoutEffect(() => {
    const el = feedRef.current;
    if (!el) return;

    const check = () => {
      const next = el.scrollHeight > el.clientHeight + 4;
      setOverflowing((prev) => (prev === next ? prev : next));
    };

    check();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [feedRef, depsKey]);

  return overflowing;
}
