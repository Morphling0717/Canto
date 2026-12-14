import React, { useMemo, useState } from "react";
import { RefreshCw, Search } from "lucide-react";
import { ACCENT_PRESETS } from "../darkroom/darkroomPresets";
import { hapticTick } from "../../remote/remotePhysics";
import { StudioFader } from "./StudioFader";

export const MobileSlider: React.FC<{
  label: string;
  valueText: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (v: number) => void;
}> = ({ label, valueText, min, max, step, value, onChange }) => (
  <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)]/70 px-3 pb-2 pt-2">
    <div className="mb-1 flex items-center justify-between gap-2 text-[11px]">
      <span className="text-[var(--canto-ink-secondary)]">{label}</span>
      <span className="canto-mono font-semibold text-[var(--canto-accent)]">{valueText}</span>
    </div>
    <StudioFader
      ariaLabel={label}
      compact
      min={min}
      max={max}
      step={step}
      value={value}
      tickCount={9}
      detents={[min, min + (max - min) * 0.5, max]}
      formatValue={() => valueText}
      onChange={onChange}
    />
  </div>
);

export const MobileToggle: React.FC<{
  label: string;
  desc?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}> = ({ label, desc, checked, onChange }) => (
  <button
    type="button"
    onClick={() => {
      hapticTick();
      onChange(!checked);
    }}
    className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left transition active:scale-[0.99] ${
      checked
        ? "border-[var(--canto-accent)]/50 bg-[var(--canto-accent)]/10"
        : "border-[var(--canto-hairline)] bg-[var(--canto-surface-2)]/60"
    }`}
  >
    <div className="min-w-0">
      <div className="truncate text-[12px] font-medium text-[var(--canto-ink-primary)]">{label}</div>
      {desc && <div className="mt-0.5 text-[10px] text-[var(--canto-ink-muted)]">{desc}</div>}
    </div>
    <span
      className={`canto-mono inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
        checked
          ? "border-[var(--canto-accent)]/60 bg-[var(--canto-surface-1)] text-[var(--canto-accent)]"
          : "border-[var(--canto-hairline)] text-[var(--canto-ink-muted)]"
      }`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${
          checked ? "bg-[var(--canto-accent)]" : "bg-current opacity-40"
        }`}
      />
      {checked ? "ON" : "OFF"}
    </span>
  </button>
);

export const MobileColorSwatches: React.FC<{
  label: string;
  value: string;
  onChange: (hex: string) => void;
  showPresets?: boolean;
}> = ({ label, value, onChange, showPresets = true }) => (
  <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)]/70 p-3">
    <div className="flex items-center justify-between gap-2">
      <span className="text-[11px] font-medium text-[var(--canto-ink-secondary)]">{label}</span>
      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] px-2 py-1">
        <input
          type="color"
          value={/^#[0-9a-fA-F]{6}$/.test(value) ? value : "#f5b95f"}
          onChange={(e) => onChange(e.target.value)}
          className="h-4 w-4 cursor-pointer border-0 bg-transparent p-0"
        />
        <span className="canto-mono text-[10px] uppercase text-[var(--canto-ink-secondary)]">
          {value}
        </span>
      </label>
    </div>
    {showPresets && (
      <div className="mt-2 flex flex-wrap gap-2">
        {ACCENT_PRESETS.map((hex) => {
          const active = value.toLowerCase() === hex.toLowerCase();
          return (
            <button
              key={hex}
              type="button"
              onClick={() => {
                hapticTick();
                onChange(hex);
              }}
              aria-label={`选择颜色 ${hex}`}
              className={`h-6 w-6 rounded-full border-2 transition ${
                active ? "scale-110 border-white shadow" : "border-transparent opacity-80"
              }`}
              style={{ backgroundColor: hex }}
            />
          );
        })}
      </div>
    )}
  </div>
);

export const MobileFontSelect: React.FC<{
  label?: string;
  value: string;
  fonts: string[];
  loading: boolean;
  onRefresh: () => void;
  onChange: (family: string) => void;
}> = ({ label = "主机字体", value, fonts, loading, onRefresh, onChange }) => {
  const [filter, setFilter] = useState("");
  const visibleFonts = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const list = q ? fonts.filter((f) => f.toLowerCase().includes(q)) : fonts;
    return list.slice(0, 120);
  }, [fonts, filter]);

  return (
    <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)]/70 p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-[var(--canto-ink-secondary)]">{label}</span>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex items-center gap-1 text-[10px] text-[var(--canto-ink-muted)]"
        >
          <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
          <span>{fonts.length > 0 ? `${fonts.length} 款` : "加载字体"}</span>
        </button>
      </div>
      {fonts.length > 20 && (
        <div className="relative mb-2 flex items-center">
          <Search className="pointer-events-none absolute left-2.5 h-3 w-3 text-[var(--canto-ink-muted)]" />
          <input
            type="text"
            enterKeyHint="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="筛选字体名称..."
            className="h-8 w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] pl-7 pr-2.5 text-[11px] text-[var(--canto-ink-primary)] outline-none focus:border-[var(--canto-accent)]"
          />
        </div>
      )}
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-9 w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] px-2.5 text-[12px] text-[var(--canto-ink-primary)] outline-none focus:border-[var(--canto-accent)]"
      >
        <option value="">默认剧场字体（推荐）</option>
        {value && !visibleFonts.includes(value) && <option value={value}>{value}</option>}
        {visibleFonts.map((f) => (
          <option key={f} value={f}>
            {f}
          </option>
        ))}
      </select>
    </div>
  );
};
