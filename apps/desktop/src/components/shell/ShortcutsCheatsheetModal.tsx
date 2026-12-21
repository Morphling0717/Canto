import React, { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Gamepad2, Globe, Keyboard, Lock, Search, Unlock, X } from "lucide-react";
import type { AppConfig, GlobalHotkeyStatusSnapshot } from "../../types";
import {
  SHORTCUT_CATEGORIES,
  formatShortcutParts,
  resolveShortcutsIndex,
} from "../../utils/shortcuts";

interface ShortcutsCheatsheetModalProps {
  open: boolean;
  config: AppConfig;
  hotkeyStatus: GlobalHotkeyStatusSnapshot;
  onClose: () => void;
  onOpenCustomize: () => void;
  onToggleHotkeyLock: () => void;
}

const Keycaps: React.FC<{ combo: string; global?: boolean }> = ({ combo, global = false }) => {
  const parts = formatShortcutParts(combo);
  if (parts.length === 0) return null;
  return (
    <span className="inline-flex items-center gap-0.5">
      {parts.map((p, idx) => (
        <React.Fragment key={`${p}-${idx}`}>
          {idx > 0 && <span className="text-[9px] text-[var(--canto-ink-muted)]">+</span>}
          <kbd
            className={`canto-mono inline-flex min-w-[19px] items-center justify-center rounded border px-1.5 py-0.5 text-[10px] leading-none ${
              global
                ? "border-sky-400/35 bg-sky-500/12 text-sky-300"
                : "border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink)]"
            }`}
          >
            {p}
          </kbd>
        </React.Fragment>
      ))}
    </span>
  );
};

export const ShortcutsCheatsheetModal: React.FC<ShortcutsCheatsheetModalProps> = ({
  open,
  config,
  hotkeyStatus,
  onClose,
  onOpenCustomize,
  onToggleHotkeyLock,
}) => {
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);
  const index = useMemo(() => resolveShortcutsIndex(config), [config]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    const timer = window.setTimeout(() => inputRef.current?.focus(), 40);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, onClose]);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    return SHORTCUT_CATEGORIES.map((cat) => {
      const items = index.entries.filter((entry) => {
        if (entry.def.category !== cat.id) return false;
        if (!entry.app && !entry.global) return false;
        if (!q) return true;
        const hay = `${entry.def.label} ${entry.def.keywords} ${entry.app} ${entry.global}`.toLowerCase();
        return hay.includes(q);
      });
      return { cat, items };
    }).filter((g) => g.items.length > 0);
  }, [index.entries, query]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="快捷键速查表"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[95] flex items-center justify-center bg-black/60 p-4 backdrop-blur-md"
    >
      <div className="canto-glass-sheet flex max-h-[84vh] w-full max-w-[920px] flex-col overflow-hidden rounded-2xl border border-[var(--canto-hairline-strong)] shadow-[0_28px_80px_rgba(0,0,0,0.55)]">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--canto-hairline)] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--canto-accent-soft)] text-[var(--canto-accent)]">
              <Keyboard className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-[var(--canto-ink)]">快捷键速查表</h2>
              <p className="text-[11px] text-[var(--canto-ink-muted)]">
                实时反映您当前的自定义键位 · 蓝色徽章表示后台 / 游戏内也生效的全局热键
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onToggleHotkeyLock}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                hotkeyStatus.manual_locked
                  ? "border-amber-400/55 bg-amber-500/18 text-amber-200"
                  : hotkeyStatus.auto_locked_app && !hotkeyStatus.auto_lock_bypassed
                  ? "border-sky-400/50 bg-sky-500/15 text-sky-200"
                  : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
              }`}
            >
              {hotkeyStatus.manual_locked ? (
                <>
                  <Unlock className="h-3 w-3" />
                  <span>已锁定 · 点此解锁</span>
                </>
              ) : hotkeyStatus.auto_locked_app && !hotkeyStatus.auto_lock_bypassed ? (
                <>
                  <Gamepad2 className="h-3 w-3" />
                  <span>避让中</span>
                </>
              ) : (
                <>
                  <Lock className="h-3 w-3" />
                  <span>快捷键锁</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="关闭速查表"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--canto-ink-muted)] hover:bg-[var(--canto-surface-hover)] hover:text-[var(--canto-ink)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Search Strip */}
        <div className="border-b border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)]/40 px-5 py-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--canto-ink-muted)]" />
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="快速查找按键或功能，如「降调」「皮套」「提词器」「截单」…"
              className="w-full rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] py-1.5 pl-9 pr-3 text-xs text-[var(--canto-ink)] placeholder:text-[var(--canto-ink-muted)] focus:border-[var(--canto-accent)] focus:outline-none"
            />
          </div>
        </div>

        {/* 2-Column Scannable Grid */}
        <div className="grid flex-1 grid-cols-1 gap-3.5 overflow-y-auto p-5 md:grid-cols-2">
          {groups.map(({ cat, items }) => (
            <div
              key={cat.id}
              className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)]/80 p-3.5"
            >
              <div className="mb-2 flex items-center gap-2 border-b border-[var(--canto-hairline)]/70 pb-1.5">
                <span className="canto-mono text-[10px] font-semibold text-[var(--canto-accent)]">
                  {cat.code}
                </span>
                <span className="text-xs font-semibold text-[var(--canto-ink)]">{cat.label}</span>
              </div>
              <div className="space-y-1.5">
                {items.map((entry) => (
                  <div
                    key={entry.def.id}
                    className="flex items-center justify-between gap-2 text-[11.5px]"
                  >
                    <span className="truncate text-[var(--canto-ink-secondary)]">
                      {entry.def.label}
                    </span>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {entry.app && <Keycaps combo={entry.app} />}
                      {entry.global && (
                        <span
                          title="系统全局热键（后台 / 游戏内生效）"
                          className="inline-flex items-center gap-1"
                        >
                          <Globe className="h-2.5 w-2.5 text-sky-400" />
                          <Keycaps combo={entry.global} global />
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>

        {/* Footer CTA */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)]/55 px-5 py-3 text-[11px] text-[var(--canto-ink-muted)]">
          <span>按 Esc 关闭 · 歌匣内还有点播列表方向键、画布方向键微调等上下文手势</span>
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenCustomize();
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--canto-accent)] px-3.5 py-1.5 text-xs font-semibold text-black transition-transform hover:scale-[1.02]"
          >
            <span>前往自定义改键与全局热键</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
