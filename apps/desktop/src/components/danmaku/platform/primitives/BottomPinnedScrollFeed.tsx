import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

export interface BottomPinnedScrollFeedProps {
  children: React.ReactNode;
  gap?: number | string;
  topPadPx?: number;
  bottomPadPx?: number;
  sidePadLeftPx?: number;
  sidePadRightPx?: number;
  topFadePx?: number;
  alignItems?: React.CSSProperties["alignItems"];
  perspective?: string;
  depsKey?: string | number;
  className?: string;
  innerClassName?: string;
  dataAttrs?: Record<string, string | undefined>;
}

/**
 * Unclipped Bottom-Pinned Vertical Danmaku Stream Container.
 *
 * Replaces `justify-content: flex-end` on `overflow: hidden/auto` nodes (which causes Blink
 * negative-scroll upward overflow and bottom border/drop-shadow clipping):
 * - Uses a flexible top spacer (`flex: 1 1 auto; min-height: 0`) inside a `min-height: 100%`
 *   inner column so short streams rest naturally at the bottom while overflowing streams grow
 *   strictly into positive scroll coordinates (`0 .. scrollHeight - clientHeight`).
 * - Reserves an explicit `bottomPadPx` cushion inside the scrolled column so the newest bottom
 *   bubble, its double border, bottom ornament, and drop-shadow are NEVER eaten.
 * - Applies a subtle `topFadePx` top dissolve ONLY when older messages have actually scrolled
 *   past the top boundary (`scrollTop > 2`), with ZERO bottom `mask-image`.
 */
export const BottomPinnedScrollFeed: React.FC<BottomPinnedScrollFeedProps> = ({
  children,
  gap = 8,
  topPadPx = 8,
  bottomPadPx = 14,
  sidePadLeftPx = 2,
  sidePadRightPx = 4,
  topFadePx = 14,
  alignItems = "stretch",
  perspective,
  depsKey,
  className,
  innerClassName,
  dataAttrs,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const stackRef = useRef<HTMLDivElement | null>(null);
  const [showTopFade, setShowTopFade] = useState(false);

  const syncTopFade = useCallback((el: HTMLDivElement) => {
    const next = el.scrollHeight > el.clientHeight + 2 && el.scrollTop > 2;
    setShowTopFade((prev) => (prev === next ? prev : next));
  }, []);

  const pinToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const targetTop = Math.max(0, el.scrollHeight - el.clientHeight);
    if (Math.abs(el.scrollTop - targetTop) > 0.5) {
      el.scrollTop = el.scrollHeight;
    }
    syncTopFade(el);
  }, [syncTopFade]);

  useLayoutEffect(() => {
    pinToBottom();
    const raf = window.requestAnimationFrame(pinToBottom);
    return () => window.cancelAnimationFrame(raf);
  }, [
    children,
    depsKey,
    gap,
    topPadPx,
    bottomPadPx,
    sidePadLeftPx,
    sidePadRightPx,
    pinToBottom,
  ]);

  useEffect(() => {
    const outer = scrollRef.current;
    const inner = innerRef.current;
    const stack = stackRef.current;
    if (!outer || !inner || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      pinToBottom();
    });
    ro.observe(outer);
    ro.observe(inner);
    if (stack) ro.observe(stack);
    return () => ro.disconnect();
  }, [pinToBottom]);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (el) syncTopFade(el);
  }, [syncTopFade]);

  const maskCss =
    showTopFade && topFadePx > 0
      ? `linear-gradient(to bottom, transparent 0px, #000 ${topFadePx}px, #000 100%)`
      : undefined;

  return (
    <div
      ref={scrollRef}
      onScroll={handleScroll}
      onLoadCapture={pinToBottom}
      className={["canto-bottom-pinned-scroll", className].filter(Boolean).join(" ")}
      {...(dataAttrs ?? {})}
      style={{
        flex: "1 1 0%",
        minHeight: 0,
        width: "100%",
        overflowY: "auto",
        overflowX: "hidden",
        scrollbarWidth: "none",
        WebkitMaskImage: maskCss,
        maskImage: maskCss,
      }}
    >
      <div
        ref={innerRef}
        className={innerClassName}
        style={{
          minHeight: "100%",
          width: "100%",
          display: "flex",
          flexDirection: "column",
          boxSizing: "border-box",
          paddingTop: `${topPadPx}px`,
          paddingBottom: `${bottomPadPx}px`,
          paddingLeft: `${sidePadLeftPx}px`,
          paddingRight: `${sidePadRightPx}px`,
        }}
      >
        <div
          aria-hidden="true"
          style={{
            flex: "1 1 auto",
            minHeight: 0,
            pointerEvents: "none",
          }}
        />
        <div
          ref={stackRef}
          style={{
            display: "flex",
            flexDirection: "column",
            flexShrink: 0,
            width: "100%",
            gap: typeof gap === "number" ? `${gap}px` : gap,
            alignItems,
            perspective,
          }}
        >
          {children}
        </div>
      </div>
    </div>
  );
};
