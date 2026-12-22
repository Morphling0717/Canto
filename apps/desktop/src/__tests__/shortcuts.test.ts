import test from "node:test";
import assert from "node:assert/strict";
import {
  applyLiveGlobalPack,
  buildUpdatedShortcutsConfig,
  clearAllGlobalHotkeys,
  eventToCanonicalShortcut,
  LIVE_GLOBAL_PACK_ACTIONS,
  resolveShortcutsConfig,
  resolveShortcutsIndex,
  validateGlobalHotkeyCombo,
} from "../utils/shortcuts";
import type { AppConfig } from "../types";

test("default shortcut catalog has zero global bindings and zero internal conflicts", () => {
  const idx = resolveShortcutsIndex(null);
  assert.ok(idx.entries.length >= 40);
  assert.equal(idx.globalCount, 0);
  assert.equal(idx.appConflictCount, 0);
  assert.equal(idx.globalConflictCount, 0);
  assert.equal(idx.byId.play_pause.app, "Space");
});

test("incremental overrides preserve untouched defaults and explicit empty clears without fallback", () => {
  const base = resolveShortcutsConfig(null);
  // Explicitly clear play_pause in-app binding to ""
  const cleared = buildUpdatedShortcutsConfig(base, "play_pause", "app", "");
  assert.equal(cleared.bindings.play_pause?.app, "");

  const idx = resolveShortcutsIndex({ shortcuts: cleared } as AppConfig);
  assert.equal(idx.byId.play_pause.app, "");
  assert.equal(idx.byId.play_pause.appCustomized, true);
  // Unrelated action keeps built-in default
  assert.equal(idx.byId.next_track.app, "Alt+ArrowRight");
  assert.equal(idx.byId.next_track.appCustomized, false);

  // Restoring exact default removes redundant override key
  const restored = buildUpdatedShortcutsConfig(cleared, "play_pause", "app", "Space");
  assert.equal(restored.bindings.play_pause, undefined);
});

test("live global pack registers 14 conflict-free combos avoiding QQ Ctrl+Alt+T", () => {
  assert.equal(LIVE_GLOBAL_PACK_ACTIONS.length, 14);
  const packed = applyLiveGlobalPack(resolveShortcutsConfig(null));
  const idx = resolveShortcutsIndex({ shortcuts: packed } as AppConfig);
  assert.equal(idx.globalCount, 14);
  assert.equal(idx.globalConflictCount, 0);
  assert.equal(idx.byId.toggle_desktop_lyrics.global, "Ctrl+Alt+K");
  assert.equal(idx.byId.toggle_desktop_lyrics_lock.global, "Ctrl+Alt+Shift+K");
  assert.equal(idx.byId.toggle_hotkey_lock.global, "Ctrl+Alt+F10");

  // Clearing global hotkeys preserves customized in-app shortcuts
  const withCustomApp = buildUpdatedShortcutsConfig(packed, "next_track", "app", "Alt+N");
  const globalsCleared = clearAllGlobalHotkeys(withCustomApp);
  const idxAfter = resolveShortcutsIndex({ shortcuts: globalsCleared } as AppConfig);
  assert.equal(idxAfter.globalCount, 0);
  assert.equal(idxAfter.byId.next_track.app, "Alt+N");
});

test("conflict detection flags duplicate app and global bindings", () => {
  const base = resolveShortcutsConfig(null);
  const s1 = buildUpdatedShortcutsConfig(base, "play_pause", "global", "Ctrl+Alt+Space");
  const s2 = buildUpdatedShortcutsConfig(s1, "next_track", "global", "Ctrl+Alt+Space");
  const idx = resolveShortcutsIndex({ shortcuts: s2 } as AppConfig);
  assert.equal(idx.globalConflictCount, 2);
  assert.deepEqual(idx.byId.play_pause.globalConflictsWith, ["next_track"]);
  assert.deepEqual(idx.byId.next_track.globalConflictsWith, ["play_pause"]);
});

test("validateGlobalHotkeyCombo rejects F12 and bare keys while normalizing KeyboardEvent", () => {
  assert.equal(validateGlobalHotkeyCombo("Ctrl+Alt+F12").ok, false);
  assert.equal(validateGlobalHotkeyCombo("KeyA").ok, false);
  assert.equal(validateGlobalHotkeyCombo("A").ok, false);
  assert.equal(validateGlobalHotkeyCombo("Ctrl+Alt+K").ok, true);
  assert.equal(validateGlobalHotkeyCombo("F10").ok, true);
  assert.equal(validateGlobalHotkeyCombo("MediaPlayPause").ok, true);

  const normalized = eventToCanonicalShortcut({
    code: "KeyK",
    key: "k",
    ctrlKey: true,
    altKey: true,
    shiftKey: true,
    metaKey: false,
    isComposing: false,
    keyCode: 75,
  } as KeyboardEvent);
  assert.equal(normalized, "Ctrl+Alt+Shift+K");
});
