import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { isTauriRuntime } from "../utils/runtimeEnv";
import type { DesktopLyricsStatus, PitchStateResponse, StageSnapshot } from "../types";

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

async function httpJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${resolveLocalApiOrigin()}${path}`, {
    ...init,
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

/**
 * Minimal Tauri/HTTP IPC bridge dedicated to `desktop-lyrics.html`.
 * Avoids pulling the full 100+ command `api/bridge.ts` chunk (~18.6 KB) into the
 * lightweight floating teleprompter window.
 */
export const desktopLyricsApi = {
  async getSnapshot(): Promise<StageSnapshot> {
    if (isTauriRuntime()) return invoke<StageSnapshot>("get_snapshot");
    return httpJson<StageSnapshot>("/api/snapshot");
  },

  async getDesktopLyricsState(): Promise<DesktopLyricsStatus> {
    if (isTauriRuntime()) return invoke<DesktopLyricsStatus>("get_desktop_lyrics_state");
    return { visible: false, click_through: false };
  },

  async toggleDesktopLyrics(): Promise<DesktopLyricsStatus> {
    if (isTauriRuntime()) return invoke<DesktopLyricsStatus>("toggle_desktop_lyrics");
    return { visible: false, click_through: false };
  },

  async setDesktopLyricsClickThrough(ignore: boolean): Promise<DesktopLyricsStatus> {
    if (isTauriRuntime()) {
      return invoke<DesktopLyricsStatus>("set_desktop_lyrics_click_through", { ignore });
    }
    return { visible: false, click_through: false };
  },

  subscribeDesktopLyricsState(onChange: (st: DesktopLyricsStatus) => void): () => void {
    if (!isTauriRuntime()) return () => {};
    let disposed = false;
    let unlisten: (() => void) | null = null;
    listen<DesktopLyricsStatus>("firefly://desktop-lyrics-state", (e) => {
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

  async setLyricOffsetMs(offsetMs: number): Promise<void> {
    if (isTauriRuntime()) {
      await invoke("set_lyric_offset_ms", { offsetMs });
      return;
    }
    await httpJson("/api/config/lyric_offset", {
      method: "POST",
      body: JSON.stringify({ offset_ms: offsetMs }),
    });
  },

  async adjustPitch(delta: number): Promise<PitchStateResponse> {
    if (isTauriRuntime()) return invoke<PitchStateResponse>("adjust_pitch", { delta });
    return httpJson<PitchStateResponse>("/api/player/pitch", {
      method: "POST",
      body: JSON.stringify({ delta }),
    });
  },

  async resetPitch(): Promise<PitchStateResponse> {
    if (isTauriRuntime()) return invoke<PitchStateResponse>("reset_pitch");
    return httpJson<PitchStateResponse>("/api/player/pitch", {
      method: "POST",
      body: JSON.stringify({ reset: true }),
    });
  },
};
