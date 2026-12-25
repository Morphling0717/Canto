import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { isTauriRuntime } from "../utils/runtimeEnv";
import type { DesktopDanmakuStatus, StageSnapshot } from "../types";

function resolveLocalApiOrigin(): string {
  if (
    !isTauriRuntime() &&
    typeof window !== "undefined" &&
    window.location.protocol.startsWith("http") &&
    window.location.host &&
    !window.location.host.endsWith("localhost:1420") &&
    !window.location.host.endsWith("tauri.localhost")
  ) {
    return window.location.origin;
  }
  return "http://127.0.0.1:29580";
}

/**
 * Minimal Tauri/HTTP IPC bridge dedicated exclusively to `desktop-danmaku.html`.
 * Keeps the floating danmaku window well below the 350 KB static bundle budget.
 */
export const desktopDanmakuApi = {
  async resolveServerPort(): Promise<number> {
    try {
      if (isTauriRuntime()) {
        const snap = await invoke<StageSnapshot>("get_snapshot");
        return snap.config?.server_port || 29580;
      }
      const res = await fetch(`${resolveLocalApiOrigin()}/api/snapshot?slim=1`, {
        cache: "no-store",
      });
      if (res.ok) {
        const snap = (await res.json()) as StageSnapshot;
        return snap.config?.server_port || 29580;
      }
    } catch {
      // fall back to default
    }
    return 29580;
  },

  async getDesktopDanmakuState(): Promise<DesktopDanmakuStatus> {
    if (isTauriRuntime()) return invoke<DesktopDanmakuStatus>("get_desktop_danmaku_state");
    return { visible: true, click_through: false };
  },

  async toggleDesktopDanmaku(): Promise<DesktopDanmakuStatus> {
    if (isTauriRuntime()) return invoke<DesktopDanmakuStatus>("toggle_desktop_danmaku");
    return { visible: false, click_through: false };
  },

  async setDesktopDanmakuClickThrough(ignore: boolean): Promise<DesktopDanmakuStatus> {
    if (isTauriRuntime()) {
      return invoke<DesktopDanmakuStatus>("set_desktop_danmaku_click_through", { ignore });
    }
    return { visible: true, click_through: ignore };
  },

  async clearChatFeed(): Promise<void> {
    if (isTauriRuntime()) {
      await invoke("clear_chat_feed");
    }
  },

  async injectMockChatEvent(kind: string): Promise<void> {
    if (isTauriRuntime()) {
      await invoke("inject_mock_chat_event", { kind });
    }
  },

  async updateDesktopOpacity(opacity: number): Promise<void> {
    const clamped = Math.max(0.15, Math.min(1.0, Math.round(opacity * 100) / 100));
    try {
      if (isTauriRuntime()) {
        const snap = await invoke<StageSnapshot>("get_snapshot");
        const cfg = snap.config;
        if (!cfg || !cfg.danmaku) return;
        await invoke("update_config", {
          config: {
            ...cfg,
            danmaku: {
              ...cfg.danmaku,
              desktop_opacity: clamped,
            },
          },
        });
        return;
      }
      const origin = resolveLocalApiOrigin();
      const res = await fetch(`${origin}/api/snapshot?slim=1`, { cache: "no-store" });
      if (!res.ok) return;
      const snap = (await res.json()) as StageSnapshot;
      if (!snap.config || !snap.config.danmaku) return;
      await fetch(`${origin}/api/config`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...snap.config,
          danmaku: {
            ...snap.config.danmaku,
            desktop_opacity: clamped,
          },
        }),
      });
    } catch {
      // ignore transient sync failures
    }
  },

  subscribeDesktopDanmakuState(onChange: (st: DesktopDanmakuStatus) => void): () => void {
    if (!isTauriRuntime()) return () => {};
    let disposed = false;
    let unlisten: (() => void) | null = null;
    listen<DesktopDanmakuStatus>("firefly://desktop-danmaku-state", (e) => {
      if (!disposed) onChange(e.payload);
    })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {});
    return () => {
      disposed = true;
      if (unlisten) {
        unlisten();
        unlisten = null;
      }
    };
  },
};
