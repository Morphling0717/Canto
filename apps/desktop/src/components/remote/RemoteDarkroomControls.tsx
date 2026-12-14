import React, { useMemo, useState } from "react";
import { RefreshCw, Search } from "lucide-react";
import { ACCENT_PRESETS } from "../darkroom/darkroomPresets";
import { hapticTick } from "../../remote/remotePhysics";
import { quantizeFaderValue, StudioFader } from "./StudioFader";

export const MobileSlider: React.FC<{
  label: string;
  valueText: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (v: number) => void;
}> = React.memo(({ label, valueText, min, max, step, value, onChange }) => {
  // Always quantize midpoint detent to `step` so integer Rust fields (e.g. `max_visible_queue`)
  // NEVER receive float `6.5` and fail HTTP 422!
  const detents = useMemo(() => {
    const mid = quantizeFaderValue(min + (max - min) * 0.5, min, max, step);
    return [min, mid, max];
  }, [min, max, step]);

  return (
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
        detents={detents}
        formatValue={() => valueText}
        onChange={onChange}
      />
    </div>
  );
});
MobileSlider.displayName = "MobileSlider";

export const MobileToggle: React.FC<{
  label: string;
  desc?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}> = React.memo(({ label, desc, checked, onChange }) => (
  <button
    type="button"
    onClick={() => {
      hapticTick();
      onChange(!checked);
    }}
    className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left transition active:scale-[0.99] ${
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
));
MobileToggle.displayName = "MobileToggle";

export const MobileColorSwatches: React.FC<{
  label: string;
  value: string;
  onChange: (hex: string) => void;
  showPresets?: boolean;
}> = React.memo(({ label, value, onChange, showPresets = true }) => (
  <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)]/70 p-3">
    <div className="flex items-center justify-between gap-2">
      <span className="text-[11px] font-medium text-[var(--canto-ink-secondary)]">{label}</span>
      <label className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] px-2.5 py-1">
        <input
          type="color"
          value={/^#[0-9a-fA-F]{6}$/.test(value) ? value : "#f5b95f"}
          onChange={(e) => onChange(e.target.value)}
          className="h-5 w-5 cursor-pointer border-0 bg-transparent p-0"
        />
        <span className="canto-mono text-[10.5px] uppercase text-[var(--canto-ink-secondary)]">
          {value}
        </span>
      </label>
    </div>
    {showPresets && (
      <div className="mt-2.5 flex flex-wrap gap-2">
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
              className={`h-8 w-8 rounded-full border-2 transition active:scale-90 ${
                active ? "scale-108 border-white shadow" : "border-transparent opacity-85"
              }`}
              style={{ backgroundColor: hex }}
            />
          );
        })}
      </div>
    )}
  </div>
));
MobileColorSwatches.displayName = "MobileColorSwatches";

export const MobileFontSelect: React.FC<{
  label?: string;
  value: string;
  fonts: string[];
  loading: boolean;
  onRefresh: () => void;
  onChange: (family: string) => void;
}> = React.memo(({ label = "主机字体", value, fonts, loading, onRefresh, onChange }) => {
  const [filter, setFilter] = useState("");
  const { visibleFonts, totalMatches } = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const list = q ? fonts.filter((f) => f.toLowerCase().includes(q)) : fonts;
    return { visibleFonts: list.slice(0, 120), totalMatches: list.length };
  }, [fonts, filter]);

  return (
    <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)]/70 p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-[var(--canto-ink-secondary)]">{label}</span>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex min-h-[30px] items-center gap-1 rounded-lg px-2 py-1 text-[10.5px] text-[var(--canto-ink-muted)] active:bg-[var(--canto-surface-1)]"
        >
          <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
          <span>{fonts.length > 0 ? `${fonts.length} 款` : "加载字体"}</span>
        </button>
      </div>
      {fonts.length > 20 && (
        <div className="relative mb-2 flex items-center">
          <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--canto-ink-muted)]" />
          <input
            type="text"
            enterKeyHint="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="筛选字体名称..."
            className="h-10 w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] pl-8 pr-2.5 text-[16px] text-[var(--canto-ink-primary)] outline-none focus:border-[var(--canto-accent)]"
          />
        </div>
      )}
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-10 w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] px-2.5 text-[16px] text-[var(--canto-ink-primary)] outline-none focus:border-[var(--canto-accent)]"
      >
        <option value="">默认剧场字体（推荐）</option>
        {value && !visibleFonts.includes(value) && <option value={value}>{value}</option>}
        {visibleFonts.map((f) => (
          <option key={f} value={f}>
            {f}
          </option>
        ))}
      </select>
      {totalMatches > 120 && (
        <p className="mt-1.5 text-[10px] text-[var(--canto-ink-muted)]">
          仅展示前 120 / {totalMatches} 款字体，可输入关键字筛选其余字体
        </p>
      )}
    </div>
  );
});
MobileFontSelect.displayName = "MobileFontSelect";
