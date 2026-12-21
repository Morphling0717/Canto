import { fireflyApi } from "./bridge";
import type { AppConfig } from "../types";

export interface ConfigPatchOptions {
  /** Debounce delay in milliseconds (0 = immediate single-flight flush). */
  debounceMs?: number;
  /** Optional error callback when backend persistence fails. */
  onError?: (err: unknown) => void;
}

type TopLevelConfigKey = keyof AppConfig;

/**
 * Unified single-flight serialized desktop `AppConfig` writer.
 *
 * Guarantees:
 * 1. Only ONE `updateConfig` IPC/HTTP call is in flight at any time — eliminates out-of-order
 *    clobbers when sliders, overlay toggles, Spout layout drags, and rules toggles overlap.
 * 2. Dirty-key tracking: pending edits only overwrite the exact top-level `AppConfig` keys they
 *    touched (`overlay`, `spout`, `shortcuts`, `capture`, etc.), always merging fresh concurrent
 *    updates to unrelated keys (`volume`, `video_volume`, `muted`, `lyric_offset_ms`, etc.) from
 *    authoritative engine snapshots!
 * 3. Monotonic `writeVersion`: stale in-flight echoes never bounce back active slider drafts.
 */
class DesktopConfigWriter {
  private authoritative: AppConfig | null = null;
  private dirtyFields: Partial<AppConfig> = {};
  private dirtyKeys = new Set<TopLevelConfigKey>();
  private debounceTimer: number | null = null;
  private inFlight: Promise<void> | null = null;
  private dirtyWhileInFlight = false;
  private writeVersion = 0;
  private pendingErrors: Array<(err: unknown) => void> = [];
  private waiters: Array<{ resolve: () => void; reject: (err: unknown) => void }> = [];

  /** Called automatically by `stageStore` whenever `snapshot` or `config_updated` arrives. */
  public syncAuthoritative(cfg: AppConfig): void {
    this.authoritative = cfg;
  }

  public getWriteVersion(): number {
    return this.writeVersion;
  }

  public hasPendingWrites(): boolean {
    return this.dirtyKeys.size > 0 || this.inFlight !== null;
  }

  /**
   * Returns the effective config merging latest authoritative backend state with any locally
   * queued (dirty) keys so consecutive patches always compose cleanly.
   */
  public getEffectiveConfig(fallback?: AppConfig): AppConfig | null {
    const base = this.authoritative ?? fallback ?? null;
    if (!base) return null;
    if (this.dirtyKeys.size === 0) return base;
    return {
      ...base,
      ...this.dirtyFields,
    };
  }

  /**
   * Apply a partial or mutator-based `AppConfig` patch through the single-flight queue.
   * Returns a Promise that resolves once the write containing this patch finishes.
   */
  public patch(
    mutator: Partial<AppConfig> | ((latest: AppConfig) => Partial<AppConfig> | AppConfig),
    opts: ConfigPatchOptions = {},
    fallbackBase?: AppConfig,
  ): Promise<void> {
    if (fallbackBase && !this.authoritative) {
      this.authoritative = fallbackBase;
    }
    const base = this.getEffectiveConfig(fallbackBase);
    if (!base) {
      return Promise.resolve();
    }

    const rawResult = typeof mutator === "function" ? mutator(base) : mutator;
    const baseRec = base as unknown as Record<string, unknown>;
    const resRec = rawResult as unknown as Record<string, unknown>;
    const dirtyRec = this.dirtyFields as unknown as Record<string, unknown>;

    let touched = false;
    for (const key of Object.keys(resRec) as TopLevelConfigKey[]) {
      const nextVal = resRec[key];
      if (!Object.is(baseRec[key], nextVal)) {
        dirtyRec[key] = nextVal;
        this.dirtyKeys.add(key);
        touched = true;
      }
    }

    if (!touched && this.dirtyKeys.size === 0 && !this.inFlight) {
      return Promise.resolve();
    }

    this.writeVersion += 1;
    if (opts.onError) {
      this.pendingErrors.push(opts.onError);
    }

    const p = new Promise<void>((resolve, reject) => {
      this.waiters.push({ resolve, reject });
    });

    const delay = Math.max(0, opts.debounceMs ?? 0);
    if (delay === 0) {
      if (this.debounceTimer !== null) {
        window.clearTimeout(this.debounceTimer);
        this.debounceTimer = null;
      }
      void this.triggerFlush();
    } else {
      if (this.debounceTimer !== null) {
        window.clearTimeout(this.debounceTimer);
      }
      this.debounceTimer = window.setTimeout(() => {
        this.debounceTimer = null;
        void this.triggerFlush();
      }, delay);
    }

    return p;
  }

  /** Flush any debounced/queued config changes immediately and wait for in-flight completion. */
  public async flush(): Promise<void> {
    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.dirtyKeys.size > 0) {
      await this.triggerFlush();
      return;
    }
    if (this.inFlight) {
      await this.inFlight;
    }
  }

  private triggerFlush(): Promise<void> {
    if (this.inFlight) {
      this.dirtyWhileInFlight = true;
      return this.inFlight;
    }
    const run = this.drainLoop();
    this.inFlight = run;
    run.finally(() => {
      if (this.inFlight === run) {
        this.inFlight = null;
      }
    });
    return run;
  }

  private async drainLoop(): Promise<void> {
    while (this.dirtyKeys.size > 0) {
      this.dirtyWhileInFlight = false;
      const base = this.authoritative;
      if (!base) {
        this.dirtyFields = {};
        this.dirtyKeys.clear();
        const done = this.waiters.splice(0);
        this.pendingErrors.length = 0;
        done.forEach((w) => w.resolve());
        return;
      }

      const payload: AppConfig = {
        ...base,
        ...this.dirtyFields,
      };
      const sentKeys = new Set(this.dirtyKeys);
      const sentFields = { ...this.dirtyFields };
      this.dirtyFields = {};
      this.dirtyKeys.clear();

      const batchWaiters = this.waiters.splice(0);
      const batchErrHandlers = this.pendingErrors.splice(0);

      try {
        await fireflyApi.updateConfig(payload);
        // Optimistically advance authoritative snapshot for the keys we just committed
        // so subsequent rapid patches see them even before `config_updated` echoes back.
        if (this.authoritative) {
          this.authoritative = {
            ...this.authoritative,
            ...sentFields,
          };
        }
        batchWaiters.forEach((w) => w.resolve());
      } catch (err) {
        // Only surface error; do not infinite-retry failing payloads
        batchErrHandlers.forEach((fn) => {
          try {
            fn(err);
          } catch {
            // ignore error handler failure
          }
        });
        batchWaiters.forEach((w) => w.reject(err));
        // Clear any untouched keys we already attempted
        sentKeys.clear();
      }

      if (!this.dirtyWhileInFlight && this.dirtyKeys.size === 0) {
        break;
      }
    }
  }
}

export const desktopConfigWriter = new DesktopConfigWriter();

export function patchDesktopConfig(
  mutator: Partial<AppConfig> | ((latest: AppConfig) => Partial<AppConfig> | AppConfig),
  opts?: ConfigPatchOptions,
  fallbackBase?: AppConfig,
): Promise<void> {
  return desktopConfigWriter.patch(mutator, opts, fallbackBase);
}

export function flushDesktopConfig(): Promise<void> {
  return desktopConfigWriter.flush();
}
