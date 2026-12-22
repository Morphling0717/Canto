import React, { useEffect } from "react";
import { Radio, X, Zap } from "lucide-react";
import { ObsOutputPanel, type ObsOutputPanelProps } from "./ObsOutputPanel";
import { SpoutOutputPanel, type SpoutOutputPanelProps } from "./SpoutOutputPanel";

export type StageOutputTab = "obs" | "spout";

interface StageOutputModalProps {
  tab: StageOutputTab | null;
  onChangeTab: (next: StageOutputTab) => void;
  onClose: () => void;
  obsProps: ObsOutputPanelProps;
  spoutProps: Omit<SpoutOutputPanelProps, "active">;
}

/**
 * 歌匣 · Canto Unified『画面输出台 · Stage Output Studio』
 * Replaces the separate narrow OBS Patchbay & Spout2 drawers with one cohesive,
 * spacious 2-column Canto editorial sheet (matching `MobileRemoteModal`),
 * adapting seamlessly between Nocturne (dark) and Playbill (warm paper) themes.
 */
export const StageOutputModal: React.FC<StageOutputModalProps> = ({
  tab,
  onChangeTab,
  onClose,
  obsProps,
  spoutProps,
}) => {
  const open = tab !== null;

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open || !tab) return null;

  const obsConnected = Boolean(obsProps.obsStatus?.ws_authenticated);
  const spoutRunning = Boolean(spoutProps.status?.running);
  const spoutCount = spoutProps.status?.active_sender_count ?? 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="把画面接到直播软件"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[82] flex items-center justify-center bg-black/58 p-4 backdrop-blur-xl select-none"
    >
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className="canto-glass-sheet canto-deck animate-toast-in flex h-[min(86vh,730px)] w-full max-w-[960px] flex-col overflow-hidden rounded-2xl text-[var(--canto-ink)]"
      >
        {/* UNIFIED EDITORIAL MASTHEAD */}
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--canto-hairline)] px-6 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--canto-accent)]/45 bg-[var(--canto-accent-soft)] text-[var(--canto-accent)]">
              {tab === "obs" ? <Radio className="h-5 w-5" /> : <Zap className="h-5 w-5" />}
            </div>
            <div className="min-w-0">
              <h2 className="canto-serif text-[17px] font-semibold tracking-tight text-[var(--canto-ink)]">
                {tab === "obs" ? "接到 OBS / 直播姬" : "画面直连（Spout2）"}
              </h2>
              <p className="mt-0.5 truncate text-xs text-[var(--canto-ink-secondary)]">
                {tab === "obs"
                  ? "自动帮你建好透明画面源，或复制链接手动粘贴"
                  : "不用录屏、不抠绿幕，把透明舞台画面直接送进 Shoost 或 OBS"}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            {/* Seamless 2-Mode Switcher */}
            <div className="inline-flex rounded-full border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] p-1 text-xs">
              <button
                type="button"
                onClick={() => onChangeTab("obs")}
                className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 transition-all ${
                  tab === "obs"
                    ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)] shadow-sm"
                    : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    obsConnected
                      ? "bg-emerald-500"
                      : tab === "obs"
                      ? "bg-current opacity-40"
                      : "bg-[var(--canto-hairline-strong)]"
                  }`}
                />
                <span>OBS / 直播姬</span>
              </button>

              <button
                type="button"
                onClick={() => onChangeTab("spout")}
                className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 transition-all ${
                  tab === "spout"
                    ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)] shadow-sm"
                    : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    spoutRunning
                      ? "animate-pulse bg-emerald-500"
                      : tab === "spout"
                      ? "bg-current opacity-40"
                      : "bg-[var(--canto-hairline-strong)]"
                  }`}
                />
                <span>
                  {spoutRunning ? `Spout2 · ${spoutCount}路` : "Shoost / Spout2"}
                </span>
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="关闭画面输出台"
              title="关闭 (Esc)"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--canto-hairline)] text-[var(--canto-ink-secondary)] transition-colors hover:border-[var(--canto-hairline-strong)] hover:bg-[var(--canto-surface-hover)] hover:text-[var(--canto-ink)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* ACTIVE TAB BODY */}
        <div className="min-h-0 flex-1 overflow-hidden">
          {tab === "obs" ? (
            <ObsOutputPanel {...obsProps} />
          ) : (
            <SpoutOutputPanel active={tab === "spout"} {...spoutProps} />
          )}
        </div>
      </div>
    </div>
  );
};
