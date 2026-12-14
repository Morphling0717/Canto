import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  SPRING_SNAPPY,
  hapticCommit,
  hapticDetent,
  stepSpring,
  type SpringState,
} from "../../remote/remotePhysics";

export interface SwipeAction {
  id: string;
  label: string;
  icon: React.ReactNode;
  tone?: "default" | "accent" | "sky" | "danger";
  onClick: () => void;
}

interface SwipeableTrackRowProps {
  children: React.ReactNode;
  rightAction?: {
    label: string;
    icon: React.ReactNode;
    onTrigger: () => void;
  };
  leftActions?: SwipeAction[];
  ecoMode?: boolean;
  disabled?: boolean;
  className?: string;
}

const RIGHT_COMMIT_PX = 72;
const RIGHT_MAX_PX = 104;
const ACTION_BTN_WIDTH = 56;

const TONE_CLASS: Record<NonNullable<SwipeAction["tone"]>, string> = {
  default: "bg-[var(--canto-surface-2)] text-[var(--canto-ink-primary)]",
  accent: "bg-[var(--canto-accent)] text-[var(--canto-text-on-accent)]",
  sky: "bg-sky-500/85 text-white",
  danger: "bg-rose-500 text-white",
};

/**
 * Native-grade spring swipe row:
 * - Preserves vertical scroll effortlessly (`touch-action: pan-y` + directional intent lock)
 * - Swipe right past threshold -> instant primary action (e.g. Promote / Play Now) with haptic commit
 * - Swipe left -> springs open a clean hardware action drawer without cluttering resting rows
 */
export const SwipeableTrackRow: React.FC<SwipeableTrackRowProps> = ({
  children,
  rightAction,
  leftActions = [],
  ecoMode = false,
  disabled = false,
  className = "",
}) => {
  const foregroundRef = useRef<HTMLDivElement | null>(null);
  const rightCurtainRef = useRef<HTMLDivElement | null>(null);
  const leftTrayRef = useRef<HTMLDivElement | null>(null);
  const springRef = useRef<SpringState>({ value: 0, velocity: 0 });
  const rafRef = useRef<number>(0);

  const dragRef = useRef<{
    pointerId: number | null;
    startX: number;
    startY: number;
    baseOffset: number;
    axis: "none" | "x" | "y";
    rightArmed: boolean;
    lastX: number;
    lastT: number;
    velocity: number;
  }>({
    pointerId: null,
    startX: 0,
    startY: 0,
    baseOffset: 0,
    axis: "none",
    rightArmed: false,
    lastX: 0,
    lastT: 0,
    velocity: 0,
  });

  const [rightArmed, setRightArmed] = useState(false);
  const [trayOpen, setTrayOpen] = useState(false);

  const maxLeftOpen = leftActions.length * ACTION_BTN_WIDTH;

  const paintOffset = useCallback((x: number) => {
    const el = foregroundRef.current;
    if (el) {
      el.style.transform = `translate3d(${x.toFixed(1)}px, 0, 0)`;
    }
    if (rightCurtainRef.current) {
      rightCurtainRef.current.style.opacity = x > 1.5 ? "1" : "0";
    }
    if (leftTrayRef.current) {
      leftTrayRef.current.style.opacity = x < -1.5 ? "1" : "0";
      leftTrayRef.current.style.pointerEvents = x < -12 ? "auto" : "none";
    }
  }, []);

  const stopSpring = useCallback(() => {
    if (rafRef.current) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
  }, []);

  const animateTo = useCallback(
    (target: number, initialVelocity = 0) => {
      stopSpring();
      if (ecoMode) {
        springRef.current.value = target;
        springRef.current.velocity = 0;
        paintOffset(target);
        setTrayOpen(target < -10);
        return;
      }

      springRef.current.velocity = initialVelocity;
      let lastTime = performance.now();
      const tick = (now: number) => {
        const dt = (now - lastTime) / 1000;
        lastTime = now;
        const moving = stepSpring(springRef.current, target, dt, SPRING_SNAPPY);
        paintOffset(springRef.current.value);
        if (moving) {
          rafRef.current = window.requestAnimationFrame(tick);
        } else {
          rafRef.current = 0;
          setTrayOpen(target < -10);
        }
      };
      rafRef.current = window.requestAnimationFrame(tick);
    },
    [ecoMode, paintOffset, stopSpring],
  );

  useEffect(() => stopSpring, [stopSpring]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || (!rightAction && leftActions.length === 0)) return;
    // Do not hijack taps inside explicit buttons/inputs
    if ((e.target as HTMLElement)?.closest("button, a, input, select")) return;
    stopSpring();
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      baseOffset: springRef.current.value,
      axis: "none",
      rightArmed: false,
      lastX: e.clientX,
      lastT: performance.now(),
      velocity: 0,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (d.pointerId !== e.pointerId) return;

    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;

    if (d.axis === "none") {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (Math.abs(dx) > Math.abs(dy) * 1.25) {
        d.axis = "x";
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
      } else {
        d.axis = "y";
        return;
      }
    }
    if (d.axis !== "x") return;

    const now = performance.now();
    const dt = Math.max(4, now - d.lastT);
    d.velocity = ((e.clientX - d.lastX) / dt) * 1000;
    d.lastX = e.clientX;
    d.lastT = now;

    let raw = d.baseOffset + dx;
    if (raw > 0) {
      if (!rightAction) {
        raw = Math.min(18, raw * 0.18);
      } else if (raw > RIGHT_MAX_PX) {
        raw = RIGHT_MAX_PX + (raw - RIGHT_MAX_PX) * 0.22;
      }
    } else if (raw < 0) {
      if (maxLeftOpen <= 0) {
        raw = Math.max(-18, raw * 0.18);
      } else if (raw < -maxLeftOpen) {
        raw = -maxLeftOpen + (raw + maxLeftOpen) * 0.22;
      }
    }

    springRef.current.value = raw;
    paintOffset(raw);

    const armed = Boolean(rightAction && raw >= RIGHT_COMMIT_PX);
    if (armed !== d.rightArmed) {
      d.rightArmed = armed;
      setRightArmed(armed);
      if (armed) hapticDetent();
    }
  };

  const finishPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (d.pointerId !== e.pointerId) return;
    d.pointerId = null;

    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    if (d.axis !== "x") {
      if (trayOpen && Math.abs(e.clientX - d.startX) < 6 && Math.abs(e.clientY - d.startY) < 6) {
        animateTo(0);
      }
      return;
    }

    const x = springRef.current.value;
    const vx = d.velocity;
    setRightArmed(false);

    if (rightAction && (x >= RIGHT_COMMIT_PX || (x > 42 && vx > 420))) {
      hapticCommit();
      rightAction.onTrigger();
      animateTo(0, -180);
      return;
    }

    if (maxLeftOpen > 0 && (x <= -Math.min(54, maxLeftOpen * 0.45) || (x < -20 && vx < -380))) {
      hapticDetent();
      animateTo(-maxLeftOpen, vx * 0.25);
      return;
    }

    animateTo(0, vx * 0.25);
  };

  return (
    <div className={`relative overflow-hidden rounded-2xl ${className}`}>
      {/* Left-edge reveal curtain for Swipe Right (Primary Commit Action) */}
      {rightAction && (
        <div
          ref={rightCurtainRef}
          style={{ opacity: 0 }}
          className={`pointer-events-none absolute inset-y-0 left-0 flex w-28 items-center justify-start gap-1.5 pl-4 transition-colors duration-150 ${
            rightArmed
              ? "bg-[var(--canto-accent)] text-[var(--canto-text-on-accent)]"
              : "bg-[var(--canto-accent)]/25 text-[var(--canto-accent)]"
          }`}
        >
          <span className={`transition-transform duration-150 ${rightArmed ? "scale-115" : "scale-100"}`}>
            {rightAction.icon}
          </span>
          <span className="text-[11px] font-bold tracking-wide">{rightAction.label}</span>
        </div>
      )}

      {/* Right-edge tucked hardware drawer for Swipe Left */}
      {leftActions.length > 0 && (
        <div
          ref={leftTrayRef}
          style={{ opacity: 0, pointerEvents: "none" }}
          className="absolute inset-y-0 right-0 flex items-stretch"
        >
          {leftActions.map((act) => (
            <button
              key={act.id}
              type="button"
              onClick={() => {
                if (disabled) return;
                animateTo(0);
                act.onClick();
              }}
              style={{ width: `${ACTION_BTN_WIDTH}px` }}
              className={`flex flex-col items-center justify-center gap-1 text-[10px] font-semibold transition active:brightness-90 ${
                TONE_CLASS[act.tone ?? "default"]
              }`}
            >
              {act.icon}
              <span>{act.label}</span>
            </button>
          ))}
        </div>
      )}

      {/* Foreground Card */}
      <div
        ref={foregroundRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishPointer}
        onPointerCancel={finishPointer}
        style={{ touchAction: "pan-y" }}
        className="relative z-10 will-change-transform"
      >
        {children}
      </div>
    </div>
  );
};
