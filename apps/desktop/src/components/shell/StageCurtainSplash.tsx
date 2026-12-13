import React, { useEffect, useRef, useState } from "react";
import { EASE_CURTAIN_OPEN } from "../../motion/springLinear";
import { resolveEffectiveMotionLevel, useUiMotionStore } from "../../motion/useUiMotionStore";
import { CantoEmblem } from "./CantoEmblem";

interface StageCurtainSplashProps {
  ready: boolean;
}

/**
 * M-01: Two-door theater aperture curtain that holds cleanly until the live stage has painted,
 * then parts left/right along a 1px brass light seam with zero white flash.
 */
export const StageCurtainSplash: React.FC<StageCurtainSplashProps> = ({ ready }) => {
  const [dismissed, setDismissed] = useState(false);
  const startedRef = useRef(false);
  const leftCurtainRef = useRef<HTMLDivElement | null>(null);
  const rightCurtainRef = useRef<HTMLDivElement | null>(null);
  const seamRef = useRef<HTMLDivElement | null>(null);
  const emblemRef = useRef<HTMLDivElement | null>(null);
  const motionLevel = useUiMotionStore(resolveEffectiveMotionLevel);

  useEffect(() => {
    if (!ready || startedRef.current) return;
    startedRef.current = true;

    if (motionLevel === "off") {
      setDismissed(true);
      return;
    }

    let raf1 = 0;
    let raf2 = 0;

    raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        const leftEl = leftCurtainRef.current;
        const rightEl = rightCurtainRef.current;
        const seamEl = seamRef.current;
        const emblemEl = emblemRef.current;

        if (!leftEl || !rightEl || !emblemEl) {
          setDismissed(true);
          return;
        }

        const duration = motionLevel === "reduced" ? 220 : 580;

        emblemEl.animate(
          [
            { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" },
            { opacity: 0, transform: "translate3d(0, -10px, 0) scale(0.96)" },
          ],
          { duration: Math.round(duration * 0.48), easing: EASE_CURTAIN_OPEN, fill: "forwards" },
        );

        if (seamEl) {
          seamEl.animate(
            [
              { opacity: 0.9, transform: "scaleY(1)" },
              { opacity: 0, transform: "scaleY(0.1)" },
            ],
            { duration: Math.round(duration * 0.55), easing: EASE_CURTAIN_OPEN, fill: "forwards" },
          );
        }

        const leftAnim = leftEl.animate(
          [
            { transform: "translate3d(0, 0, 0)", opacity: 1 },
            { transform: "translate3d(-100%, 0, 0)", opacity: 0.92 },
          ],
          {
            duration,
            delay: motionLevel === "reduced" ? 0 : 90,
            easing: EASE_CURTAIN_OPEN,
            fill: "forwards",
          },
        );

        rightEl.animate(
          [
            { transform: "translate3d(0, 0, 0)", opacity: 1 },
            { transform: "translate3d(100%, 0, 0)", opacity: 0.92 },
          ],
          {
            duration,
            delay: motionLevel === "reduced" ? 0 : 90,
            easing: EASE_CURTAIN_OPEN,
            fill: "forwards",
          },
        );

        leftAnim.finished
          .catch(() => {})
          .finally(() => {
            setDismissed(true);
          });
      });
    });

    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
    };
  }, [ready, motionLevel]);

  if (dismissed) return null;

  return (
    <div
      className="pointer-events-auto fixed inset-0 z-[9998] overflow-hidden select-none"
      aria-label="歌匣 Canto 启幕中"
    >
      {/* Left curtain leaf */}
      <div
        ref={leftCurtainRef}
        className="absolute bottom-0 left-0 top-0 w-1/2 border-r border-[var(--canto-hairline)] bg-[var(--canto-bg)]"
      />
      {/* Right curtain leaf */}
      <div
        ref={rightCurtainRef}
        className="absolute bottom-0 right-0 top-0 w-1/2 border-l border-[var(--canto-hairline)] bg-[var(--canto-bg)]"
      />
      {/* Center brass light seam */}
      <div
        ref={seamRef}
        className="absolute left-1/2 top-0 h-full w-px -translate-x-1/2 bg-gradient-to-b from-transparent via-[var(--canto-accent)] to-transparent opacity-55"
      />
      {/* Center monogram */}
      <div
        ref={emblemRef}
        className="absolute inset-0 flex flex-col items-center justify-center gap-4 text-[var(--canto-ink)]"
      >
        <CantoEmblem
          size={64}
          variant="tile"
          className="drop-shadow-[0_14px_34px_rgba(0,0,0,0.42)]"
        />
        <div className="flex flex-col items-center gap-1">
          <div className="flex items-center gap-2.5">
            <span className="canto-serif text-2xl font-semibold tracking-[0.22em]">歌匣</span>
            <span className="inline-block h-1.5 w-1.5 rounded-full bg-[#E62E26]" />
            <span className="canto-mono text-xs font-semibold tracking-[0.34em] text-[var(--canto-ink)] opacity-80">
              CANTO
            </span>
          </div>
          <div className="canto-rule-expand mt-2 h-px w-36 bg-gradient-to-r from-transparent via-[#E62E26]/75 to-transparent" />
          <div className="canto-mono mt-1.5 text-[10px] tracking-[0.22em] text-[var(--canto-ink-muted)]">
            {ready ? "STAGE READY // 幕启" : "INITIALIZING AUDIO ENGINE // 唤醒内核"}
          </div>
        </div>
      </div>
    </div>
  );
};
