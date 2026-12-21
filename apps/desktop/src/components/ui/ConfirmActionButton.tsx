import React, { useEffect, useRef, useState } from "react";

export interface ConfirmActionButtonProps {
  /** Idle label / icon content. */
  children: React.ReactNode;
  /** Label shown once armed on first click (e.g. "确认清空？"). */
  confirmLabel?: string;
  /** Invoked on second click while armed. */
  onConfirm: () => void | Promise<void>;
  /** Auto-disarm timeout in milliseconds (default 3500ms). */
  timeoutMs?: number;
  disabled?: boolean;
  title?: string;
  confirmTitle?: string;
  className?: string;
  armedClassName?: string;
  ariaLabel?: string;
}

/**
 * Inline 2-step destructive confirmation button:
 * First click arms the button with high-contrast warning state (`confirmLabel`);
 * second click within `timeoutMs` executes `onConfirm`. Automatically disarms on
 * timeout, blur, Escape, or unmount — zero jarring `window.confirm()` popups!
 */
export const ConfirmActionButton: React.FC<ConfirmActionButtonProps> = ({
  children,
  confirmLabel = "再点一次确认",
  onConfirm,
  timeoutMs = 3500,
  disabled = false,
  title,
  confirmTitle,
  className = "",
  armedClassName = "canto-tone-rose border font-semibold ring-1 ring-[var(--canto-tone-rose-border)]",
  ariaLabel,
}) => {
  const [armed, setArmed] = useState(false);
  const timerRef = useRef<number | null>(null);

  const disarm = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setArmed(false);
  };

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (disabled && armed) disarm();
  }, [disabled, armed]);

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (disabled) return;
    if (!armed) {
      setArmed(true);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        setArmed(false);
      }, timeoutMs);
      return;
    }
    disarm();
    void onConfirm();
  };

  return (
    <button
      type="button"
      disabled={disabled}
      title={armed ? confirmTitle || `${confirmLabel}（按 Esc 或移开自动取消）` : title}
      aria-label={armed ? confirmLabel : ariaLabel}
      onClick={handleClick}
      onBlur={() => {
        if (armed) disarm();
      }}
      onKeyDown={(e) => {
        if (armed && e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          disarm();
        }
      }}
      className={armed ? `${className} ${armedClassName}` : className}
    >
      {armed ? confirmLabel : children}
    </button>
  );
};
