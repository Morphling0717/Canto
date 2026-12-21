import React from "react";

export type CantoButtonVariant =
  | "primary"
  | "accent"
  | "secondary"
  | "ghost"
  | "danger"
  | "tone-amber"
  | "tone-sky"
  | "tone-emerald"
  | "tone-rose";

export type CantoButtonSize = "xs" | "sm" | "md";

export interface CantoButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: CantoButtonVariant;
  size?: CantoButtonSize;
}

const VARIANT_CLASSES: Record<CantoButtonVariant, string> = {
  primary:
    "bg-[var(--canto-cta-bg)] text-[var(--canto-cta-ink)] font-semibold hover:opacity-90 border border-transparent",
  accent:
    "bg-[var(--canto-accent)] text-[var(--canto-text-on-accent)] font-semibold hover:opacity-90 border border-transparent",
  secondary:
    "border border-[var(--canto-hairline-strong)] bg-[var(--canto-surface)] text-[var(--canto-ink)] hover:bg-[var(--canto-surface-hover)]",
  ghost:
    "border border-transparent bg-transparent text-[var(--canto-ink-secondary)] hover:bg-[var(--canto-surface-hover)] hover:text-[var(--canto-ink)]",
  danger:
    "canto-tone-rose border font-medium hover:brightness-110",
  "tone-amber": "canto-tone-amber border font-medium hover:brightness-110",
  "tone-sky": "canto-tone-sky border font-medium hover:brightness-110",
  "tone-emerald": "canto-tone-emerald border font-medium hover:brightness-110",
  "tone-rose": "canto-tone-rose border font-medium hover:brightness-110",
};

const SIZE_CLASSES: Record<CantoButtonSize, string> = {
  xs: "px-2 py-0.5 text-[10px] rounded-lg gap-1",
  sm: "px-3 py-1.5 text-xs rounded-xl gap-1.5",
  md: "px-4 py-2 text-xs rounded-xl gap-2",
};

export const CantoButton: React.FC<CantoButtonProps> = ({
  variant = "secondary",
  size = "sm",
  className = "",
  type = "button",
  ...rest
}) => (
  <button
    type={type}
    className={`inline-flex items-center justify-center transition-all disabled:cursor-not-allowed disabled:opacity-45 ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`}
    {...rest}
  />
);
