import React, { useMemo, useState } from "react";
import { RefreshCw, RotateCcw, Search, Type } from "lucide-react";

interface CantoFontPickerProps {
  label: string;
  value: string;
  fonts: string[];
  loading: boolean;
  onRefresh: () => void;
  onChange: (family: string) => void;
}

/**
 * Dual-lighting native system font drawer (Nocturne Dark + Daylight Studio Paper).
 * Scans 1800+ installed Windows fonts via Rust backend with instant search & live glyph chips.
 */
export const CantoFontPicker: React.FC<CantoFontPickerProps> = ({
  label,
  value,
  fonts,
  loading,
  onRefresh,
  onChange,
}) => {
  const [filter, setFilter] = useState("");
  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return fonts;
    return fonts.filter((f) => f.toLowerCase().includes(q));
  }, [fonts, filter]);

  return (
    <div className="space-y-2.5 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--canto-ink)]">
          <Type className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
          <span>{label}</span>
          <span className="canto-mono text-[10px] font-normal text-[var(--canto-ink-muted)]">
            ({fonts.length})
          </span>
        </div>
        <div className="flex items-center gap-1">
          {value && (
            <button
              type="button"
              onClick={() => onChange("")}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2 py-0.5 text-[10px] text-[var(--canto-ink-secondary)] transition-colors hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
              title="恢复软件默认字体"
            >
              <RotateCcw className="h-2.5 w-2.5" /> 恢复默认
            </button>
          )}
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] p-1 text-[var(--canto-ink-muted)] transition-colors hover:text-[var(--canto-ink)] disabled:opacity-50"
            title="重新扫描电脑已安装字体"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[140px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-[var(--canto-ink-muted)]" />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="搜索本机字体（思源 / 霞鹜 / 楷体）..."
            className="h-8 w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] pl-7 pr-2.5 text-xs text-[var(--canto-ink)] outline-none placeholder:text-[var(--canto-ink-muted)] focus:border-[var(--canto-accent)]"
          />
        </div>
        <select
          value={value}
          onChange={(e) => onChange(e.target.value)}
          style={value ? { fontFamily: `"${value}", sans-serif` } : undefined}
          className="h-8 max-w-[155px] rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2 text-xs text-[var(--canto-ink)] outline-none focus:border-[var(--canto-accent)]"
        >
          <option value="" className="bg-[var(--canto-bg-elevated)] text-[var(--canto-ink)]">
            默认系统字体
          </option>
          {value && !fonts.includes(value) && (
            <option value={value} className="bg-[var(--canto-bg-elevated)] text-[var(--canto-ink)]">
              {value}
            </option>
          )}
          {filtered.map((f) => (
            <option
              key={f}
              value={f}
              className="bg-[var(--canto-bg-elevated)] text-[var(--canto-ink)]"
            >
              {f}
            </option>
          ))}
        </select>
      </div>

      {filtered.length > 0 && (
        <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto pr-1 pt-0.5 [scrollbar-width:thin]">
          <button
            type="button"
            onClick={() => onChange("")}
            className={`rounded-lg border px-2 py-0.5 text-[11px] transition-colors ${
              !value
                ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] font-semibold text-[var(--canto-ink)]"
                : "border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)] hover:border-[var(--canto-hairline-strong)] hover:text-[var(--canto-ink)]"
            }`}
          >
            默认字体
          </button>
          {filtered.slice(0, 60).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => onChange(f)}
              style={{ fontFamily: `"${f}", "Microsoft YaHei UI", sans-serif` }}
              className={`rounded-lg border px-2 py-0.5 text-[11px] transition-colors ${
                value === f
                  ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] font-semibold text-[var(--canto-ink)]"
                  : "border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)] hover:border-[var(--canto-hairline-strong)] hover:text-[var(--canto-ink)]"
              }`}
              title={`点击应用本机字体：${f}`}
            >
              {f}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
