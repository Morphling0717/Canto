import React from "react";

interface AppErrorBoundaryProps {
  children: React.ReactNode;
  scopeLabel?: string;
  /** Changing this key (e.g. switching tabs) automatically clears the boundary error. */
  resetKey?: string | number;
  onReturnHome?: () => void;
}

interface AppErrorBoundaryState {
  error: string | null;
}

/**
 * Dual-theme React Error Boundary for Canto desktop root & per-tab isolation.
 * Keeps playback controls and sibling tabs responsive if one panel throws during render.
 */
export class AppErrorBoundary extends React.Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  constructor(props: AppErrorBoundaryProps) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(err: unknown): AppErrorBoundaryState {
    const msg = err instanceof Error ? err.message : String(err);
    return { error: msg || "未知渲染异常" };
  }

  componentDidCatch(err: unknown, info: React.ErrorInfo): void {
    console.error(`[Canto ErrorBoundary:${this.props.scopeLabel ?? "app"}]`, err, info);
  }

  componentDidUpdate(prevProps: AppErrorBoundaryProps): void {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  private handleRetry = (): void => {
    this.setState({ error: null });
  };

  render(): React.ReactNode {
    if (!this.state.error) {
      return this.props.children;
    }

    const label = this.props.scopeLabel || "页面";
    return (
      <div className="flex h-full w-full items-center justify-center p-6 text-[var(--canto-ink)]">
        <div className="w-full max-w-md rounded-2xl border border-[var(--canto-hairline-strong)] bg-[var(--canto-surface)] p-5 shadow-xl">
          <div className="text-sm font-semibold text-[var(--canto-on-air)]">
            {label}渲染出现异常
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-[var(--canto-ink-secondary)]">
            故障已隔离在当前区域内，播放队列、音频输出与 Spout2 后台推流仍正常运行。
          </p>
          <div className="mt-3 max-h-24 overflow-auto rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 py-2 font-mono text-[11px] text-[var(--canto-ink-muted)]">
            {this.state.error}
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
            {this.props.onReturnHome && (
              <button
                type="button"
                onClick={() => {
                  this.setState({ error: null });
                  this.props.onReturnHome?.();
                }}
                className="rounded-full border border-[var(--canto-hairline-strong)] px-3.5 py-1.5 text-xs text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
              >
                返回直播台
              </button>
            )}
            <button
              type="button"
              onClick={this.handleRetry}
              className="rounded-full bg-[var(--canto-cta-bg)] px-4 py-1.5 text-xs font-semibold text-[var(--canto-cta-ink)] hover:brightness-105"
            >
              重试渲染
            </button>
          </div>
        </div>
      </div>
    );
  }
}
