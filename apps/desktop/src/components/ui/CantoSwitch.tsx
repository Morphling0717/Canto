import React from "react";

export interface CantoSwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label?: string;
  ariaLabel?: string;
  size?: "sm" | "md";
  className?: string;
}

/**
 * Accessible dual-theme toggle switch (`role="switch"`) with high contrast in Nocturne & Playbill.
 */
export const CantoSwitch: React.FC<CantoSwitchProps> = ({
  checked,
  onChange,
  disabled = false,
  label,
  ariaLabel,
  size = "sm",
  className = "",
}) => {
  const trackCls = size === "md" ? "h-5 w-9" : "h-4 w-7";
  const thumbCls = size === "md" ? "h-3.5 w-3.5" : "h-3 w-3";
  const translateCls =
    size === "md"
      ? checked
        ? "translate-x-[18px]"
        : "translate-x-[2px]"
      : checked
      ? "translate-x-[14px]"
      : "translate-x-[2px]";

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel || label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`inline-flex items-center gap-2 text-left transition-opacity disabled:cursor-not-allowed disabled:opacity-45 ${className}`}
    >
      <span
        className={`relative inline-flex shrink-0 items-center rounded-full border transition-colors ${trackCls} ${
          checked
            ? "border-[var(--canto-accent)] bg-[var(--canto-accent)]"
            : "border-[var(--canto-hairline-strong)] bg-[var(--canto-surface-hover)]"
        }`}
      >
        <span
          className={`pointer-events-none inline-block rounded-full transition-transform duration-150 ${thumbCls} ${translateCls} ${
            checked ? "bg-[var(--canto-text-on-accent)]" : "bg-[var(--canto-ink-secondary)]"
          }`}
        />
      </span>
      {label && (
        <span className="text-xs font-medium text-[var(--canto-ink)]">{label}</span>
      )}
    </button>
  );
};
