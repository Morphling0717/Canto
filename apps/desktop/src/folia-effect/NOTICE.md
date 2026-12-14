# Third-Party Attribution & Modification Notice (`folia-effect`)

This directory (`apps/desktop/src/folia-effect/`) ports and adapts the browser-side
kinetic-typography lyric visualizer engine from **Folia**:

- **Upstream Repository**: https://github.com/chthollyphile/folia-major
- **Upstream Commit**: `ea0d2bc` (2026-12-06)
- **Upstream License**: GNU Affero General Public License v3.0 (AGPL-3.0)

## Summary of Modifications for Canto / FireflyStage (`v0.5.0` → `v1.0.1`)
1. Extracted only the pure browser-side `visualizer/` and `backgrounds/` rendering pipeline
   and minimal color/text-layout utilities (zero Electron, zero Node.js, zero offline AI models).
2. Replaced Folia's desktop-app Zustand stores, i18n runtime, mod framework, and offline
   beat-analysis services with lightweight browser shims in `shims/`.
3. Connected `ObsWebSourceApp` / `VisualizerRenderer` via `adapter/fireflyEffectAdapter.ts`
   to Canto's pure-Rust backend (`/ws`, `/ws/spectrum`, `/proxy/image`, `/api/fonts/*`), enabling
   live real-time 5-band audio energies, multi-aspect canvas sizing, and spectral-flux reactivity in OBS.

## Folium Third-Party Mod Compatibility & Trust Scope
- **Supported**: Pure browser-side ESM visualizer mods (`folium` API v1/v2 `client` entry) registering via
  `folium.registries.visualizers.register(...)` with optional typed `settings` schemas.
- **Not Supported**: Node.js/Electron `main` scripts (strictly rejected at ZIP import time), full desktop
  app lifecycle hooks, and experimental registries (provided as no-op stubs for graceful loading).
- **Trust Model**: Third-party mods execute as normal browser JavaScript inside `/effect.html` — NOT a
  security sandbox. Following upstream Folia `ea0d2bc`, newly imported mods default to disabled and require
  explicit user confirmation bound to the mod's deterministic SHA-256 content digest; any content change
  automatically revokes approval until re-confirmed.

## Nested Third-Party Assets
- `vendor/visualizer/nebbia/nebbiaRaindrop.png`: MIT License, Copyright (c) 2021 SardineFish
  (see adjacent `nebbiaRaindrop.LICENSE.txt`).

In accordance with GNU AGPL-3.0, Canto (`v0.5.0+`) is distributed under the
GNU Affero General Public License v3.0 (see repository root `LICENSE`).
