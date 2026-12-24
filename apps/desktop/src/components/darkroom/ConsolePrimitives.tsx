import React from "react";

export const CANTO_WEIGHT_STEPS = [
  { value: 400, label: "常规" },
  { value: 500, label: "中等" },
  { value: 600, label: "半粗" },
  { value: 700, label: "粗体" },
  { value: 800, label: "特粗" },
  { value: 900, label: "超黑" },
] as const;

export const ConsoleColorCell: React.FC<{
  label: string;
  value: string;
  fallbackHex: string;
  autoLabel?: string;
  onChange: (hex: string) => void;
  onClear?: () => void;
}> = ({ label, value, fallbackHex, autoLabel = "自动", onChange, onClear }) => {
  const normalized = /^#[0-9a-fA-F]{6}$/.test(value.trim()) ? value.trim() : "";
  const displayHex = normalized || fallbackHex;
  return (
    <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2.5 py-2">
      <div className="min-w-0">
        <div className="truncate text-[11px] font-medium text-[var(--canto-ink-secondary)]">
          {label}
        </div>
        <div className="canto-mono mt-0.5 text-[9.5px] uppercase text-[var(--canto-ink-muted)]">
          {normalized || autoLabel}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {onClear && normalized && (
          <button
            type="button"
            onClick={onClear}
            title={`恢复为${autoLabel}`}
            className="rounded-md border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-1.5 py-0.5 text-[9.5px] text-[var(--canto-ink-muted)] transition-colors hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
          >
            {autoLabel}
          </button>
        )}
        <input
          type="color"
          value={displayHex}
          onChange={(e) => onChange(e.target.value)}
          className="h-6 w-7 cursor-pointer rounded border border-[var(--canto-hairline)] bg-transparent p-0.5"
        />
      </div>
    </div>
  );
};

export const ConsoleSlider: React.FC<{
  label: string;
  valueText: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (v: number) => void;
}> = ({ label, valueText, min, max, step, value, onChange }) => (
  <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2">
    <div className="mb-1 flex items-center justify-between gap-2 text-[11px]">
      <span className="truncate text-[var(--canto-ink-secondary)]">{label}</span>
      <span className="canto-mono shrink-0 font-semibold text-[var(--canto-accent)]">
        {valueText}
      </span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      className="h-1.5 w-full cursor-pointer accent-[var(--canto-accent)]"
    />
  </div>
);

export const ConsoleToggle: React.FC<{
  label: string;
  desc?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}> = ({ label, desc, checked, onChange }) => (
  <button
    type="button"
    onClick={() => onChange(!checked)}
    className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition-all ${
      checked
        ? "border-[var(--canto-accent)]/55 bg-[var(--canto-accent-soft)]"
        : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] hover:border-[var(--canto-hairline-strong)]"
    }`}
  >
    <div className="min-w-0">
      <div className="truncate text-[11px] font-medium text-[var(--canto-ink)]">{label}</div>
      {desc && <div className="mt-0.5 text-[10px] text-[var(--canto-ink-muted)]">{desc}</div>}
    </div>
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[9.5px] font-semibold ${
        checked
          ? "border-[var(--canto-accent)]/60 bg-[var(--canto-bg-elevated)] text-[var(--canto-ink)]"
          : "border-[var(--canto-hairline)] text-[var(--canto-ink-muted)]"
      }`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${
          checked ? "canto-led-active" : "bg-[var(--canto-hairline-strong)]"
        }`}
      />
      {checked ? "ON" : "OFF"}
    </span>
  </button>
);
