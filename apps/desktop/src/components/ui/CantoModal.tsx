import React, { useEffect, useRef } from "react";

export interface CantoModalProps {
  open: boolean;
  onClose: () => void;
  ariaLabel: string;
  zIndexClass?: string;
  panelClassName?: string;
  closeOnEscape?: boolean;
  closeOnBackdrop?: boolean;
  children: React.ReactNode;
}

/**
 * Shared accessible frosted dialog shell:
 * - Backdrop dismissal uses `onMouseDown` target tracking (never closes when text selection
 *   starts inside the modal and releases on the backdrop!)
 * - Built-in `Escape` dismissal (unless disabled)
 * - Dual-theme Nocturne / Playbill glass surface
 */
export const CantoModal: React.FC<CantoModalProps> = ({
  open,
  onClose,
  ariaLabel,
  zIndexClass = "z-[95]",
  panelClassName = "w-full max-w-lg rounded-2xl p-6",
  closeOnEscape = true,
  closeOnBackdrop = true,
  children,
}) => {
  const mouseDownOnBackdropRef = useRef(false);

  useEffect(() => {
    if (!open || !closeOnEscape) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, closeOnEscape, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      onMouseDown={(e) => {
        mouseDownOnBackdropRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (closeOnBackdrop && mouseDownOnBackdropRef.current && e.target === e.currentTarget) {
          onClose();
        }
        mouseDownOnBackdropRef.current = false;
      }}
      className={`fixed inset-0 ${zIndexClass} flex items-center justify-center bg-black/60 p-4 backdrop-blur-md`}
    >
      <div
        className={`canto-glass-sheet animate-toast-in border border-[var(--canto-hairline-strong)] text-[var(--canto-ink)] shadow-[0_28px_80px_rgba(0,0,0,0.48)] ${panelClassName}`}
      >
        {children}
      </div>
    </div>
  );
};
