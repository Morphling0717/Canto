/**
 * Lightweight zero-dependency check for whether the current page runs inside
 * Tauri desktop WebView2. Kept separate from `api/bridge.ts` so browser-only
 * pages (`remote.html`, `overlay.html`) never pull the Tauri IPC bridge chunk.
 */
export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}
