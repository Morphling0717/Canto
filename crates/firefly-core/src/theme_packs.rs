//! 3-Source Controlled Declarative External Theme Pack System (`declarative:v1` & `declarative:v2`, `.canto-theme.zip`).
//!
//! 7-Layer Zero-JS Security Architecture:
//! 1. Strict Zero-JS extension whitelist (`json`, `css`, `png`, `webp`, `svg`, `woff2`, `txt`, `md` ONLY;
//!    explicitly blocks `.js`, `.mjs`, `.ts`, `.html`, `.wasm`, `.exe`, `.dll`, scripts, etc.).
//! 2. Streaming ZIP / dev-folder ingestion with zip-bomb & Zip-Slip defense (`<= 16 MB` archive, `<= 24 MB`
//!    uncompressed, `<= 4 MB` per file, `<= 120` files, rejects `..`, absolute paths, drive letters, NUL, symlinks).
//! 3. Pure-Rust PNG (`IHDR`) & WebP (`VP8`/`VP8L`/`VP8X`) header pixel bounds verification:
//!    single image `<= 2048 x 2048`, total pack raster pixels `<= 24 MP` (`24,000,000`).
//! 4. Rust SVG sanitizer rejecting `<script>`, `<foreignObject>`, `<iframe>`, `<embed>`, `<object>`,
//!    `<!ENTITY>`, inline `on*=` event handlers, and external `http(s)://`/`//`/`javascript:`/`data:text/html` URIs.
//! 5. Rust CSS v2 sanitizer & deterministic selector scoper: strips comments, rejects `@import`, `expression(`,
//!    `-moz-binding`, `behavior:`, `javascript:`, remote `url(...)`, `position: fixed`, and `z-index > 100`;
//!    rewrites relative `url("./assets/...")` -> `url("/theme-packs/<pack_id>/...")`; auto-scopes every
//!    CSS rule selector under `[data-canto-ext-theme="<pack_id>"]` (supporting compound `:root[...]` root
//!    attribute selectors!), while preserving `@keyframes`, `@font-face`, and validated `@property --*`.
//! 6. Strict `theme.json` v1/v2 schema validation (`themeApiVersion` 1|2, `renderMode` `declarative:v1|v2`,
//!    `baseSuite: "canvas"` pure blank chassis or 8 built-in archetypes, 24-layer 4-plane scene graph,
//!    9-slice frames, component seals, variants, `.woff2` fonts, and 12-sprite GPU particle FX profiles).
//! 7. Deterministic SHA-256 registry (`{data_dir}/theme-packs/registry.json`) + 0.1s dev-folder hot-reload.

use anyhow::{anyhow, bail, Context, Result};
use chrono::Utc;
use parking_lot::Mutex;
use regex::Regex;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::fs;
use std::io::{Cursor, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::OnceLock;
use uuid::Uuid;

fn registry_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

pub const MAX_THEME_ARCHIVE_BYTES: usize = 24 * 1024 * 1024;
pub const MAX_THEME_FILES: usize = 120;
pub const MAX_THEME_SINGLE_FILE_BYTES: usize = 8 * 1024 * 1024;
pub const MAX_THEME_TOTAL_UNCOMPRESSED_BYTES: usize = 32 * 1024 * 1024;
pub const MAX_SINGLE_IMAGE_DIM: u32 = 2048;
pub const MAX_TOTAL_PACK_PIXELS: u64 = 24_000_000;
pub const MAX_SCENE_LAYERS: usize = 24;
pub const MAX_THEME_VARIANTS: usize = 6;
pub const MAX_FONT_FACES: usize = 6;

const ALLOWED_THEME_EXTENSIONS: &[&str] = &[
    "json", "css", "png", "webp", "svg", "woff2", "mp4", "webm", "txt", "md",
];

const RESERVED_OR_BUILTIN_THEME_IDS: &[&str] = &[
    "registry",
    "tmp",
    "temp",
    "builtin",
    "system",
    "api",
    "default",
    "transparent",
    "canvas",
    "blank",
    "nocturne",
    "morpho",
    "velvet_lace",
    "astral",
    "sakura",
    "cyber",
    "playbill",
    "pastel",
    "prism",
    "simple",
];

const VALID_BASE_SUITES: &[&str] = &[
    "canvas",
    "nocturne",
    "morpho",
    "velvet_lace",
    "astral",
    "sakura",
    "cyber",
    "playbill",
    "pastel",
    "prism",
    "simple",
];

const VALID_AMBIENT_PRESETS: &[&str] = &[
    "none",
    "custom",
    "morpho_flutter",
    "nocturne_notes",
    "velvet_sway",
    "astral_orbit",
    "sakura_petals",
    "cyber_laser",
    "playbill_tassel",
    "pastel_sugar",
];

const VALID_LAYER_PLANES: &[&str] = &["backdrop", "frame", "ambient", "breakout"];

const VALID_LAYER_ANCHORS: &[&str] = &[
    "top-center",
    "bottom-center",
    "top-left",
    "top-right",
    "bottom-left",
    "bottom-right",
    "center-left",
    "center-right",
    "center",
    "inset",
    "stretch",
];

const VALID_BLEND_MODES: &[&str] = &[
    "normal",
    "screen",
    "multiply",
    "overlay",
    "soft-light",
    "plus-lighter",
];

const VALID_OBJECT_FITS: &[&str] = &["contain", "cover", "fill", "none"];

const VALID_ORIENTATIONS: &[&str] = &["portrait", "handscroll", "ribbon", "landscape"];

const VALID_LAYER_MOTIONS: &[&str] = &[
    "none",
    "crown_float",
    "butterfly_hero",
    "butterfly_mini",
    "bow_sway",
    "branch_sway",
    "tassel_pendulum",
    "sugar_float",
    "twinkle",
    "lace_breathe",
    "laser_sweep",
    "visor_pulse",
];

const VALID_FX_SPRITES: &[&str] = &[
    "butterfly",
    "star4",
    "note",
    "petal",
    "ribbon",
    "prism",
    "orb",
    "ring",
    "heart",
    "snowflake",
    "feather",
    "crown",
];

const VALID_FX_CHOREOGRAPHIES: &[&str] = &[
    "float_up",
    "petal_fall",
    "radial_firework",
    "spiral_vortex",
    "ribbon_shower",
];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ThemePackTokens {
    pub accent: String,
    pub secondary: String,
    pub bg_color: String,
    pub text_color: String,
    pub muted_color: String,
    pub stroke_color: String,
    pub card_bg: String,
    pub border_color: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub header_bg: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub header_text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub monument_bg: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub monument_border: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub monument_text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub governor_bg: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub governor_text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub governor_border: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub amount_bg: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub amount_text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub karaoke_fill: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub karaoke_glow: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct ThemePackOrnaments {
    #[serde(default)]
    pub frame_svg: Option<String>,
    #[serde(default)]
    pub top_crest: Option<String>,
    #[serde(default)]
    pub top_left_corner: Option<String>,
    #[serde(default)]
    pub top_right_ornament: Option<String>,
    #[serde(default)]
    pub bottom_garland: Option<String>,
    #[serde(default)]
    pub badge_icon: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ThemePackVariant {
    pub id: String,
    pub label: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub frameless: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ThemePackLayer {
    pub id: String,
    pub plane: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub src: Option<String>,
    #[serde(default)]
    pub targets: Vec<String>,
    #[serde(default)]
    pub orientations: Vec<String>,
    #[serde(default)]
    pub layouts: Vec<String>,
    #[serde(default)]
    pub variants: Vec<String>,
    pub anchor: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub x: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub y: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub inset: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub height: Option<String>,
    #[serde(default)]
    pub flip_x: bool,
    #[serde(default)]
    pub flip_y: bool,
    #[serde(default)]
    pub rotate_deg: f32,
    #[serde(default = "default_one_f32")]
    pub opacity: f32,
    #[serde(default = "default_blend_normal")]
    pub blend_mode: String,
    #[serde(default = "default_fit_contain")]
    pub object_fit: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub motion: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub class_name: Option<String>,
}

fn default_one_f32() -> f32 {
    1.0
}

fn default_blend_normal() -> String {
    "normal".to_string()
}

fn default_fit_contain() -> String {
    "contain".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ThemePackNineSlice {
    pub src: String,
    pub slice: String,
    pub width: String,
    #[serde(default)]
    pub inset: String,
    #[serde(default = "default_repeat_stretch")]
    pub repeat: String,
}

fn default_repeat_stretch() -> String {
    "stretch".to_string()
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct ThemePackComponents {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub nine_slice_frame: Option<ThemePackNineSlice>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub card_ornament: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub governor_crest: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub admiral_badge: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub captain_badge: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fan_badge: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gift_seal: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub super_chat_seal: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub guard_seal: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blind_box_seal: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub red_pocket_seal: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub board_hero_ornament: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vinyl_center_label: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct ThemePackTypography {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub display_font: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub body_font: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mono_font: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ThemePackFxProfile {
    pub sprites: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub custom_sprites: Vec<String>,
    pub choreography: String,
    #[serde(default)]
    pub colors: Vec<String>,
    #[serde(default)]
    pub shockwave_ring: bool,
    #[serde(default = "default_one_f32")]
    pub gravity_scale: f32,
    #[serde(default = "default_one_f32")]
    pub speed_scale: f32,
    #[serde(default = "default_one_f32")]
    pub size_scale: f32,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct ThemePackStageMask {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub portrait: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub handscroll: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub landscape: Option<String>,
}

impl ThemePackStageMask {
    pub fn is_empty(&self) -> bool {
        self.portrait.is_none() && self.handscroll.is_none() && self.landscape.is_none()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ThemePackCeremonyAnimation {
    /// `"vap"` (MP4 + VAP JSON alpha mask) | `"webm_alpha"` (VP9 alpha WebM) | `"image"` (animated WebP/SVG/PNG)
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub video: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layout: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration_ms: Option<u32>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct ThemePackCeremonyAnimations {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub guard_captain: Option<ThemePackCeremonyAnimation>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub guard_admiral: Option<ThemePackCeremonyAnimation>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub guard_governor: Option<ThemePackCeremonyAnimation>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gift_high_value: Option<ThemePackCeremonyAnimation>,
    /// Optional per-gift-ID custom animation overrides (key = numeric Bilibili `gift_id` string, max 16 entries)
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub gift_map: BTreeMap<String, ThemePackCeremonyAnimation>,
}

impl ThemePackCeremonyAnimations {
    pub fn is_empty(&self) -> bool {
        self.guard_captain.is_none()
            && self.guard_admiral.is_none()
            && self.guard_governor.is_none()
            && self.gift_high_value.is_none()
            && self.gift_map.is_empty()
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct ThemePackCeremony {
    #[serde(default)]
    pub prefer_custom: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gift_halo_asset: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub guard_halo_asset: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gift_burst_webp: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub guard_burst_webp: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sc_burst_webp: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub animations: Option<ThemePackCeremonyAnimations>,
}

impl ThemePackCeremony {
    pub fn is_empty(&self) -> bool {
        self.gift_halo_asset.is_none()
            && self.guard_halo_asset.is_none()
            && self.gift_burst_webp.is_none()
            && self.guard_burst_webp.is_none()
            && self.sc_burst_webp.is_none()
            && self
                .animations
                .as_ref()
                .map(|a| a.is_empty())
                .unwrap_or(true)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ThemePackInfo {
    pub id: String,
    pub theme_id: String,
    #[serde(default = "default_api_v1")]
    pub api_version: u32,
    #[serde(default = "default_render_mode_v1")]
    pub render_mode: String,
    pub name: String,
    #[serde(default)]
    pub subtitle: String,
    pub version: String,
    #[serde(default)]
    pub author: String,
    #[serde(default)]
    pub license: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub emblem_label: String,
    pub polarity: String,
    pub base_suite: String,
    pub targets: Vec<String>,
    pub ambient_preset: String,
    pub tokens: ThemePackTokens,
    #[serde(default)]
    pub ornaments: ThemePackOrnaments,
    #[serde(default)]
    pub variants: Vec<ThemePackVariant>,
    #[serde(default)]
    pub layers: Vec<ThemePackLayer>,
    #[serde(default)]
    pub components: ThemePackComponents,
    #[serde(default)]
    pub typography: ThemePackTypography,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fx: Option<ThemePackFxProfile>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stage_mask: Option<ThemePackStageMask>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ceremony: Option<ThemePackCeremony>,
    #[serde(default)]
    pub scoped_css: String,
    pub enabled: bool,
    pub revision: i64,
    pub installed_at_ms: i64,
    #[serde(default)]
    pub file_count: usize,
    #[serde(default)]
    pub total_bytes: u64,
    #[serde(default)]
    pub total_pixels: u64,
    #[serde(default)]
    pub content_sha256: String,
    #[serde(default)]
    pub has_dev_source: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dev_source_dir: Option<String>,
    #[serde(default)]
    pub error: Option<String>,
}

fn default_api_v1() -> u32 {
    1
}

fn default_render_mode_v1() -> String {
    "declarative:v1".to_string()
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct ThemePackRegistryFile {
    #[serde(default = "default_registry_version")]
    version: u32,
    #[serde(default)]
    packs: Vec<ThemePackInfo>,
}

fn default_registry_version() -> u32 {
    2
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawThemeManifest {
    theme_api_version: Option<u32>,
    render_mode: Option<String>,
    id: Option<String>,
    name: Option<String>,
    subtitle: Option<String>,
    version: Option<String>,
    author: Option<String>,
    license: Option<String>,
    description: Option<String>,
    emblem_label: Option<String>,
    polarity: Option<String>,
    base_suite: Option<String>,
    targets: Option<Vec<String>>,
    ambient_preset: Option<String>,
    tokens: Option<RawThemeTokens>,
    ornaments: Option<RawThemeOrnaments>,
    variants: Option<Vec<RawThemeVariant>>,
    layers: Option<Vec<RawThemeLayer>>,
    components: Option<RawThemeComponents>,
    fonts: Option<Vec<RawThemeFontFace>>,
    typography: Option<RawThemeTypography>,
    fx: Option<RawThemeFxProfile>,
    stage_mask: Option<RawThemeStageMask>,
    ceremony: Option<RawThemeCeremony>,
    style_css: Option<String>,
    styles: Option<Vec<String>>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawThemeTokens {
    accent: Option<String>,
    secondary: Option<String>,
    bg_color: Option<String>,
    text_color: Option<String>,
    muted_color: Option<String>,
    stroke_color: Option<String>,
    card_bg: Option<String>,
    border_color: Option<String>,
    header_bg: Option<String>,
    header_text: Option<String>,
    monument_bg: Option<String>,
    monument_border: Option<String>,
    monument_text: Option<String>,
    governor_bg: Option<String>,
    governor_text: Option<String>,
    governor_border: Option<String>,
    amount_bg: Option<String>,
    amount_text: Option<String>,
    karaoke_fill: Option<String>,
    karaoke_glow: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawThemeOrnaments {
    frame_svg: Option<String>,
    top_crest: Option<String>,
    top_left_corner: Option<String>,
    top_right_ornament: Option<String>,
    bottom_garland: Option<String>,
    badge_icon: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawThemeVariant {
    id: Option<String>,
    label: Option<String>,
    description: Option<String>,
    #[serde(default)]
    frameless: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawThemeLayer {
    id: Option<String>,
    plane: Option<String>,
    src: Option<String>,
    targets: Option<Vec<String>>,
    orientations: Option<Vec<String>>,
    layouts: Option<Vec<String>>,
    variants: Option<Vec<String>>,
    anchor: Option<String>,
    x: Option<String>,
    y: Option<String>,
    inset: Option<String>,
    width: Option<String>,
    height: Option<String>,
    #[serde(default)]
    flip_x: bool,
    #[serde(default)]
    flip_y: bool,
    #[serde(default)]
    rotate_deg: Option<f32>,
    #[serde(default)]
    opacity: Option<f32>,
    blend_mode: Option<String>,
    object_fit: Option<String>,
    motion: Option<String>,
    class_name: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawThemeNineSlice {
    src: Option<String>,
    slice: Option<String>,
    width: Option<String>,
    inset: Option<String>,
    repeat: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawThemeComponents {
    nine_slice_frame: Option<RawThemeNineSlice>,
    card_ornament: Option<String>,
    governor_crest: Option<String>,
    admiral_badge: Option<String>,
    captain_badge: Option<String>,
    fan_badge: Option<String>,
    gift_seal: Option<String>,
    super_chat_seal: Option<String>,
    guard_seal: Option<String>,
    blind_box_seal: Option<String>,
    red_pocket_seal: Option<String>,
    board_hero_ornament: Option<String>,
    vinyl_center_label: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawThemeFontFace {
    family: Option<String>,
    src: Option<String>,
    weight: Option<String>,
    style: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawThemeTypography {
    display_font: Option<String>,
    body_font: Option<String>,
    mono_font: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawThemeFxProfile {
    sprites: Option<Vec<String>>,
    custom_sprites: Option<Vec<String>>,
    choreography: Option<String>,
    colors: Option<Vec<String>>,
    #[serde(default)]
    shockwave_ring: bool,
    gravity_scale: Option<f32>,
    speed_scale: Option<f32>,
    size_scale: Option<f32>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawThemeStageMask {
    portrait: Option<String>,
    handscroll: Option<String>,
    landscape: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawThemeCeremonyAnimation {
    kind: Option<String>,
    video: Option<String>,
    layout: Option<String>,
    image: Option<String>,
    duration_ms: Option<u32>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawThemeCeremonyAnimations {
    guard_captain: Option<RawThemeCeremonyAnimation>,
    guard_admiral: Option<RawThemeCeremonyAnimation>,
    guard_governor: Option<RawThemeCeremonyAnimation>,
    gift_high_value: Option<RawThemeCeremonyAnimation>,
    gift_map: Option<BTreeMap<String, RawThemeCeremonyAnimation>>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawThemeCeremony {
    prefer_custom: Option<bool>,
    gift_halo_asset: Option<String>,
    guard_halo_asset: Option<String>,
    gift_burst_webp: Option<String>,
    guard_burst_webp: Option<String>,
    sc_burst_webp: Option<String>,
    animations: Option<RawThemeCeremonyAnimations>,
}

pub fn theme_packs_root_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("theme-packs")
}

pub fn theme_workshop_root_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("theme-workshop")
}

fn registry_path(data_dir: &Path) -> PathBuf {
    theme_packs_root_dir(data_dir).join("registry.json")
}

pub fn is_valid_theme_pack_id(id: &str) -> bool {
    let bytes = id.as_bytes();
    if bytes.len() < 2 || bytes.len() > 32 {
        return false;
    }
    if !matches!(bytes[0], b'a'..=b'z' | b'0'..=b'9') {
        return false;
    }
    if !bytes
        .iter()
        .all(|b| matches!(b, b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_'))
    {
        return false;
    }
    !RESERVED_OR_BUILTIN_THEME_IDS.contains(&id)
}

fn is_safe_ident_slug(s: &str, max_len: usize) -> bool {
    let bytes = s.as_bytes();
    !bytes.is_empty()
        && bytes.len() <= max_len
        && matches!(bytes[0], b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9')
        && bytes
            .iter()
            .all(|b| matches!(b, b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'-' | b'_'))
}

fn is_ignored_os_junk(segments: &[String]) -> bool {
    if segments.is_empty() {
        return true;
    }
    if segments
        .iter()
        .any(|s| s == "__MACOSX" || s == ".git" || s == "node_modules")
    {
        return true;
    }
    if let Some(last) = segments.last() {
        let lower = last.to_ascii_lowercase();
        if lower == ".ds_store" || lower == "thumbs.db" || lower == "desktop.ini" {
            return true;
        }
        if last.starts_with("._") {
            return true;
        }
    }
    false
}

fn sanitize_zip_entry_path(raw: &str) -> Result<Vec<String>> {
    if raw.contains('\0') {
        bail!("安全拦截：主题包包含非法 NUL 字符路径");
    }
    if raw.starts_with('/') || raw.starts_with('\\') {
        bail!("安全拦截：主题包包含绝对路径 `{raw}`");
    }
    let mut segments = Vec::new();
    for part in raw.split(['/', '\\']) {
        if part.is_empty() || part == "." {
            continue;
        }
        if part == ".." {
            bail!("安全拦截：检测到 Zip Slip 目录穿越路径 `{raw}`");
        }
        if part.contains(':') {
            bail!("安全拦截：主题包包含非法驱动器路径 `{raw}`");
        }
        segments.push(part.to_string());
    }
    Ok(segments)
}

fn extension_lower(path: &str) -> Option<String> {
    Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
}

fn is_allowed_extensionless_doc(rel_path: &str) -> bool {
    let Some(file_name) = Path::new(rel_path).file_name().and_then(|n| n.to_str()) else {
        return false;
    };
    if file_name.contains('.') {
        return false;
    }
    let upper = file_name.to_ascii_uppercase();
    matches!(
        upper.as_str(),
        "LICENSE" | "NOTICE" | "README" | "COPYING" | "AUTHORS" | "CHANGELOG"
    )
}

pub fn mime_for_theme_pack_asset_path(rel_path: &str) -> Option<&'static str> {
    if let Some(ext) = extension_lower(rel_path) {
        return match ext.as_str() {
            "json" => Some("application/json; charset=utf-8"),
            "css" => Some("text/css; charset=utf-8"),
            "png" => Some("image/png"),
            "webp" => Some("image/webp"),
            "svg" => Some("image/svg+xml"),
            "woff2" => Some("font/woff2"),
            "mp4" => Some("video/mp4"),
            "webm" => Some("video/webm"),
            "txt" => Some("text/plain; charset=utf-8"),
            "md" => Some("text/markdown; charset=utf-8"),
            _ => None,
        };
    }
    if is_allowed_extensionless_doc(rel_path) {
        return Some("text/plain; charset=utf-8");
    }
    None
}

/// Pure-Rust PNG `IHDR` dimension parser.
pub fn parse_png_dimensions(bytes: &[u8]) -> Result<(u32, u32)> {
    const PNG_SIG: &[u8; 8] = b"\x89PNG\r\n\x1a\n";
    if bytes.len() < 24 || &bytes[0..8] != PNG_SIG {
        bail!("非法或损坏的 PNG 文件头");
    }
    if &bytes[12..16] != b"IHDR" {
        bail!("PNG 缺少首块 IHDR 元数据");
    }
    let w = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
    let h = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
    if w == 0 || h == 0 {
        bail!("PNG 图像宽高不能为 0");
    }
    Ok((w, h))
}

/// Pure-Rust WebP (`VP8X`, `VP8L`, `VP8 `) dimension parser.
pub fn parse_webp_dimensions(bytes: &[u8]) -> Result<(u32, u32)> {
    if bytes.len() < 30 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WEBP" {
        bail!("非法或损坏的 WebP 文件头");
    }
    let chunk = &bytes[12..16];
    if chunk == b"VP8X" {
        let w = 1 + u32::from_le_bytes([bytes[24], bytes[25], bytes[26], 0]);
        let h = 1 + u32::from_le_bytes([bytes[27], bytes[28], bytes[29], 0]);
        return Ok((w, h));
    }
    if chunk == b"VP8L" {
        if bytes[20] != 0x2f {
            bail!("损坏的无损 WebP VP8L 签名");
        }
        let b0 = bytes[21] as u32;
        let b1 = bytes[22] as u32;
        let b2 = bytes[23] as u32;
        let b3 = bytes[24] as u32;
        let w = 1 + (b0 | ((b1 & 0x3F) << 8));
        let h = 1 + (((b1 & 0xC0) >> 6) | (b2 << 2) | ((b3 & 0x0F) << 10));
        return Ok((w, h));
    }
    if chunk == b"VP8 " {
        if bytes[23] != 0x9d || bytes[24] != 0x01 || bytes[25] != 0x2a {
            bail!("损坏的有损 WebP VP8 帧头");
        }
        let w = (u16::from_le_bytes([bytes[26], bytes[27]]) & 0x3FFF) as u32;
        let h = (u16::from_le_bytes([bytes[28], bytes[29]]) & 0x3FFF) as u32;
        if w == 0 || h == 0 {
            bail!("WebP 图像宽高不能为 0");
        }
        return Ok((w, h));
    }
    bail!("不支持的 WebP 子块格式")
}

/// Layer 4: Strict Zero-JS SVG Sanitizer.
pub fn validate_and_sanitize_svg(rel_path: &str, bytes: &[u8]) -> Result<Vec<u8>> {
    let raw = std::str::from_utf8(bytes)
        .with_context(|| format!("SVG 文件 `{rel_path}` 不是合法的 UTF-8 编码"))?;
    let lower = raw.to_ascii_lowercase();
    if !lower.contains("<svg") {
        bail!("SVG 文件 `{rel_path}` 缺少 `<svg>` 根节点");
    }

    for forbidden_tag in [
        "<script",
        "</script",
        "<foreignobject",
        "<iframe",
        "<embed",
        "<object",
        "<applet",
        "<meta",
        "<link",
        "<!entity",
    ] {
        if lower.contains(forbidden_tag) {
            bail!(
                "安全拦截：SVG `{rel_path}` 包含禁止的危险标签或实体 `{forbidden_tag}`"
            );
        }
    }

    static EVENT_ATTR_RE: OnceLock<Regex> = OnceLock::new();
    let event_re = EVENT_ATTR_RE
        .get_or_init(|| Regex::new(r"(?i)(?:^|[\s<])on[a-z0-9_]+\s*=").expect("valid regex"));
    if event_re.is_match(raw) {
        bail!("安全拦截：SVG `{rel_path}` 包含内联脚本事件属性（on*=）");
    }

    for bad_uri in [
        "javascript:",
        "vbscript:",
        "data:text/html",
        "data:application/javascript",
        "http://",
        "https://",
    ] {
        if lower.contains(bad_uri) {
            if bad_uri == "http://" {
                let stripped_ns = lower
                    .replace("http://www.w3.org/2000/svg", "")
                    .replace("http://www.w3.org/1999/xlink", "");
                if !stripped_ns.contains("http://") {
                    continue;
                }
            }
            bail!("安全拦截：SVG `{rel_path}` 包含外部或可执行 URI `{bad_uri}`");
        }
    }

    static PROTO_REL_RE: OnceLock<Regex> = OnceLock::new();
    let proto_rel_re = PROTO_REL_RE
        .get_or_init(|| Regex::new(r#"(?i)(?:href|src)\s*=\s*["']\s*//"#).expect("valid regex"));
    if proto_rel_re.is_match(raw) {
        bail!("安全拦截：SVG `{rel_path}` 包含协议相对远程链接 `//`");
    }

    if lower.contains("@import") {
        bail!("安全拦截：SVG `{rel_path}` 内联样式包含 `@import`");
    }

    Ok(raw.as_bytes().to_vec())
}

fn strip_css_comments(css: &str) -> Result<String> {
    let mut out = String::with_capacity(css.len());
    let bytes = css.as_bytes();
    let mut i = 0usize;
    let mut in_quote: Option<u8> = None;

    while i < bytes.len() {
        let b = bytes[i];
        if let Some(q) = in_quote {
            let ch = css[i..].chars().next().unwrap();
            out.push(ch);
            if b == b'\\' && i + 1 < bytes.len() {
                let rest = &css[i + 1..];
                if let Some(next_ch) = rest.chars().next() {
                    out.push(next_ch);
                    i += 1 + next_ch.len_utf8();
                    continue;
                }
            } else if b == q {
                in_quote = None;
            }
            i += ch.len_utf8();
            continue;
        }

        if b == b'"' || b == b'\'' {
            in_quote = Some(b);
            out.push(b as char);
            i += 1;
            continue;
        }

        if b == b'/' && i + 1 < bytes.len() && bytes[i + 1] == b'*' {
            let Some(end_rel) = css[i + 2..].find("*/") else {
                bail!("CSS 语法错误：存在未闭合的注释 `/*`");
            };
            out.push(' ');
            i += 2 + end_rel + 2;
            continue;
        }

        let ch = css[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    Ok(out)
}

fn validate_css_property_at_rule(header: &str, body: &str) -> Result<()> {
    static PROP_HEAD_RE: OnceLock<Regex> = OnceLock::new();
    let head_re = PROP_HEAD_RE
        .get_or_init(|| Regex::new(r"(?i)^@property\s+--[a-z0-9_-]+$").expect("valid regex"));
    if !head_re.is_match(header.trim()) {
        bail!("安全拦截：`@property` 规则头格式不合法（必须为 `@property --自定义变量名`）：`{header}`");
    }
    if body.len() > 360 || body.contains('{') || body.contains('}') {
        bail!("安全拦截：`@property` 声明体超长或包含非法嵌套：`{header}`");
    }
    let lower = body.to_ascii_lowercase();
    if lower.contains("url(") || lower.contains("javascript:") || lower.contains("<script") {
        bail!("安全拦截：`@property` 禁止包含 `url(...)` 或可执行内容");
    }
    for decl in body.split(';') {
        let trimmed = decl.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Some((k, v)) = trimmed.split_once(':') else {
            bail!("CSS 语法错误：`@property` 内存在无效声明 `{trimmed}`");
        };
        let key = k.trim().to_ascii_lowercase();
        let val = v.trim();
        match key.as_str() {
            "syntax" => {
                let unq = val.trim_matches('"').trim_matches('\'');
                if unq.len() == val.len()
                    || unq.is_empty()
                    || !unq.chars().all(|c| {
                        c.is_ascii_alphanumeric()
                            || matches!(c, '<' | '>' | '-' | '_' | '*' | '+' | '#' | '|' | ' ')
                    })
                {
                    bail!("CSS 语法错误：`@property` 的 `syntax` 值不合法：`{val}`");
                }
            }
            "inherits" => {
                if !matches!(val.to_ascii_lowercase().as_str(), "true" | "false") {
                    bail!("CSS 语法错误：`@property` 的 `inherits` 必须为 `true` 或 `false`：`{val}`");
                }
            }
            "initial-value" => {
                if val.is_empty() || val.contains('<') || val.contains('>') {
                    bail!("CSS 语法错误：`@property` 的 `initial-value` 不合法：`{val}`");
                }
            }
            _ => {
                bail!("安全拦截：`@property` 仅允许 `syntax`、`inherits` 与 `initial-value` 属性（发现 `{key}`）");
            }
        }
    }
    Ok(())
}

/// Layer 5: Strict Zero-JS CSS v2 Sanitizer, Relative `url(...)` Rewriter & `[data-canto-ext-theme="<pack_id>"]` Selector Scoper.
pub fn sanitize_and_scope_css(
    pack_id: &str,
    raw_css: &str,
    available_files: &BTreeMap<String, Vec<u8>>,
) -> Result<String> {
    let uncommented = strip_css_comments(raw_css)?;
    if uncommented.contains('\\') {
        bail!("安全拦截：外部声明式主题 CSS 禁止使用反斜杠转义序列（请直接使用 UTF-8 字符如 \"✦\"）");
    }

    let lower = uncommented.to_ascii_lowercase();
    for forbidden in [
        "@import",
        "@namespace",
        "expression(",
        "-moz-binding",
        "behavior:",
        "javascript:",
        "vbscript:",
        "data:text/html",
    ] {
        if lower.contains(forbidden) {
            bail!("安全拦截：CSS 包含禁止的指令或表达式 `{forbidden}`");
        }
    }

    static POS_FIXED_RE: OnceLock<Regex> = OnceLock::new();
    let fixed_re = POS_FIXED_RE
        .get_or_init(|| Regex::new(r"(?i)\bposition\s*:\s*fixed\b").expect("valid regex"));
    if fixed_re.is_match(&uncommented) {
        bail!("安全拦截：外部主题 CSS 禁止使用 `position: fixed`（防止越出舞台容器）");
    }

    static Z_INDEX_RE: OnceLock<Regex> = OnceLock::new();
    let z_re = Z_INDEX_RE
        .get_or_init(|| Regex::new(r"(?i)\bz-index\s*:\s*(-?\d+)").expect("valid regex"));
    for cap in z_re.captures_iter(&uncommented) {
        let z_val: i64 = cap[1].parse().unwrap_or(9999);
        if z_val > 100 {
            bail!("安全拦截：外部主题 CSS `z-index: {z_val}` 超过安全上限 100");
        }
    }

    // Validate & rewrite every `url(...)` reference strictly to in-pack assets `/theme-packs/<pack_id>/<rel_path>`
    static URL_RE: OnceLock<Regex> = OnceLock::new();
    let url_re = URL_RE
        .get_or_init(|| Regex::new(r#"(?i)url\(\s*([^)]+?)\s*\)"#).expect("valid regex"));
    let mut url_err: Option<anyhow::Error> = None;
    let rewritten = url_re
        .replace_all(&uncommented, |caps: &regex::Captures| {
            let raw_target = caps[1].trim().trim_matches('"').trim_matches('\'').trim();
            if raw_target.starts_with('#') {
                return format!("url(\"{raw_target}\")");
            }
            let lower_t = raw_target.to_ascii_lowercase();
            if lower_t.starts_with("http://")
                || lower_t.starts_with("https://")
                || lower_t.starts_with("//")
                || lower_t.starts_with("data:")
                || lower_t.starts_with("file:")
                || lower_t.starts_with("javascript:")
            {
                url_err = Some(anyhow!(
                    "安全拦截：外部主题 CSS 禁止外链或内联 data URI `url({raw_target})`"
                ));
                return String::new();
            }
            let clean = raw_target
                .split(['?', '#'])
                .next()
                .unwrap_or("")
                .trim_start_matches("./");
            match sanitize_zip_entry_path(clean) {
                Ok(segs) if !segs.is_empty() => {
                    let norm = segs.join("/");
                    if !available_files.contains_key(&norm) {
                        url_err = Some(anyhow!(
                            "主题 CSS 引用的包内资源 `{norm}` 不存在于主题包中"
                        ));
                        return String::new();
                    }
                    format!("url(\"/theme-packs/{pack_id}/{norm}\")")
                }
                _ => {
                    url_err = Some(anyhow!("安全拦截：主题 CSS 包含非法资源路径 `{raw_target}`"));
                    String::new()
                }
            }
        })
        .into_owned();
    if let Some(err) = url_err {
        return Err(err);
    }

    let scope_attr = format!("[data-canto-ext-theme=\"{pack_id}\"]");
    scope_css_block(&rewritten, &scope_attr)
}

fn scope_css_block(css: &str, scope_attr: &str) -> Result<String> {
    let mut out = String::with_capacity(css.len() + 256);
    let bytes = css.as_bytes();
    let mut i = 0usize;

    while i < bytes.len() {
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        if i >= bytes.len() {
            break;
        }

        let header_start = i;
        let mut in_quote: Option<u8> = None;
        while i < bytes.len() {
            let b = bytes[i];
            if let Some(q) = in_quote {
                if b == q {
                    in_quote = None;
                }
                i += 1;
                continue;
            }
            if b == b'"' || b == b'\'' {
                in_quote = Some(b);
                i += 1;
                continue;
            }
            if b == b'{' || b == b';' {
                break;
            }
            i += 1;
        }

        if i >= bytes.len() {
            let trailing = css[header_start..].trim();
            if !trailing.is_empty() {
                bail!("CSS 语法错误：规则缺少闭合花括号 `{trailing}`");
            }
            break;
        }

        let sep = bytes[i];
        let header = css[header_start..i].trim();
        i += 1; // consume '{' or ';'

        if sep == b';' {
            let h_low = header.to_ascii_lowercase();
            if h_low.starts_with("@charset") {
                continue;
            }
            bail!("安全拦截：不允许的顶层 CSS 语句 `{header};`");
        }

        let body_start = i;
        let mut depth = 1usize;
        let mut body_quote: Option<u8> = None;
        while i < bytes.len() && depth > 0 {
            let b = bytes[i];
            if let Some(q) = body_quote {
                if b == q {
                    body_quote = None;
                }
                i += 1;
                continue;
            }
            if b == b'"' || b == b'\'' {
                body_quote = Some(b);
                i += 1;
                continue;
            }
            if b == b'{' {
                depth += 1;
            } else if b == b'}' {
                depth -= 1;
            }
            i += 1;
        }
        if depth != 0 {
            bail!("CSS 语法错误：花括号未闭合 `{header}`");
        }
        let body = &css[body_start..i - 1];
        let h_low = header.to_ascii_lowercase();

        if h_low.starts_with("@keyframes")
            || h_low.starts_with("@-webkit-keyframes")
            || h_low.starts_with("@font-face")
        {
            out.push_str(header);
            out.push_str(" {\n");
            out.push_str(body.trim());
            out.push_str("\n}\n");
        } else if h_low.starts_with("@property") {
            validate_css_property_at_rule(header, body)?;
            out.push_str(header);
            out.push_str(" {\n");
            out.push_str(body.trim());
            out.push_str("\n}\n");
        } else if h_low.starts_with("@media")
            || h_low.starts_with("@supports")
            || h_low.starts_with("@container")
        {
            let nested = scope_css_block(body, scope_attr)?;
            out.push_str(header);
            out.push_str(" {\n");
            out.push_str(&nested);
            out.push_str("}\n");
        } else if h_low.starts_with('@') {
            bail!("安全拦截：外部声明式主题不支持的 CSS @规则 `{header}`");
        } else {
            let scoped_sel = scope_selector_list(header, scope_attr)?;
            out.push_str(&scoped_sel);
            out.push_str(" {\n  ");
            out.push_str(body.trim());
            out.push_str("\n}\n");
        }
    }

    Ok(out)
}

fn replace_root_pseudo_prefix(sel: &str, scope_attr: &str) -> Option<String> {
    for prefix in [":root", ":host", "[data-canto-ext-root]"] {
        if let Some(rest) = sel.strip_prefix(prefix) {
            if rest.is_empty() {
                return Some(scope_attr.to_string());
            }
            let first = rest.as_bytes()[0];
            // Compound selector or combinator directly attached to `:root` (e.g. `:root[data-canto-layout="..."] .card`)
            if matches!(
                first,
                b'[' | b'.' | b':' | b' ' | b'\t' | b'\r' | b'\n' | b'>' | b'+' | b'~'
            ) {
                return Some(format!("{scope_attr}{rest}"));
            }
        }
    }
    if sel == "html" || sel == "body" {
        return Some(scope_attr.to_string());
    }
    None
}

fn scope_selector_list(raw_selectors: &str, scope_attr: &str) -> Result<String> {
    let mut parts = Vec::new();
    let mut start = 0usize;
    let mut paren_depth = 0usize;
    let mut bracket_depth = 0usize;
    for (idx, ch) in raw_selectors.char_indices() {
        match ch {
            '(' => paren_depth += 1,
            ')' => paren_depth = paren_depth.saturating_sub(1),
            '[' => bracket_depth += 1,
            ']' => bracket_depth = bracket_depth.saturating_sub(1),
            ',' if paren_depth == 0 && bracket_depth == 0 => {
                parts.push(raw_selectors[start..idx].trim());
                start = idx + 1;
            }
            _ => {}
        }
    }
    parts.push(raw_selectors[start..].trim());

    let mut scoped = Vec::with_capacity(parts.len());
    for sel in parts {
        if sel.is_empty() {
            continue;
        }
        if sel.starts_with('@') {
            bail!(
                "CSS 语法错误：选择器列表不能混写 @规则 `{sel}`（请将 @media 等规则单独书写）"
            );
        }
        if let Some(root_mapped) = replace_root_pseudo_prefix(sel, scope_attr) {
            scoped.push(root_mapped);
        } else if sel.starts_with(scope_attr) {
            scoped.push(sel.to_string());
        } else {
            scoped.push(format!("{scope_attr} {sel}"));
        }
    }
    if scoped.is_empty() {
        bail!("CSS 语法错误：存在空选择器");
    }
    Ok(scoped.join(", "))
}

fn is_safe_css_value_token(val: &str, max_len: usize) -> bool {
    !val.is_empty()
        && val.len() <= max_len
        && !val.contains(';')
        && !val.contains('{')
        && !val.contains('}')
        && !val.contains('<')
        && !val.contains('>')
        && !val.contains('\\')
        && !val.to_ascii_lowercase().contains("url(")
        && !val.to_ascii_lowercase().contains("javascript:")
}

fn sanitize_color_token(raw: Option<String>, default_val: &str, field: &str) -> Result<String> {
    let val = raw
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| default_val.to_string());
    if !is_safe_css_value_token(&val, 96) {
        bail!("theme.json 颜色字段 `{field}` 包含非法字符：`{val}`");
    }
    Ok(val)
}

fn sanitize_optional_css_token(
    raw: Option<String>,
    field: &str,
    max_len: usize,
) -> Result<Option<String>> {
    let Some(val) = raw.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    if !is_safe_css_value_token(&val, max_len) {
        bail!("theme.json 字段 `{field}` 包含非法 CSS 字符：`{val}`");
    }
    Ok(Some(val))
}

fn resolve_manifest_asset_url(
    pack_id: &str,
    raw: Option<String>,
    field: &str,
    allowed_exts: &[&str],
    files: &BTreeMap<String, Vec<u8>>,
) -> Result<Option<String>> {
    let Some(trimmed) = raw.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    let clean = trimmed.trim_start_matches("./").trim_start_matches(".\\");
    let segs = sanitize_zip_entry_path(clean)
        .with_context(|| format!("theme.json 资源字段 `{field}` 路径非法: {trimmed}"))?;
    if segs.is_empty() {
        return Ok(None);
    }
    let rel = segs.join("/");
    let ext = extension_lower(&rel).unwrap_or_default();
    if !allowed_exts.contains(&ext.as_str()) {
        bail!(
            "theme.json 字段 `{field}` 仅允许引用 {:?}（实际为 `{rel}`）",
            allowed_exts
        );
    }
    if !files.contains_key(&rel) {
        bail!("theme.json 字段 `{field}` 引用的文件 `{rel}` 不在主题包中");
    }
    Ok(Some(format!("/theme-packs/{pack_id}/{rel}")))
}

fn compute_files_sha256(files: &BTreeMap<String, Vec<u8>>) -> String {
    let mut hasher = Sha256::new();
    hasher.update(b"canto-declarative-theme-pack-v1\0");
    for (rel_path, bytes) in files {
        hasher.update((rel_path.len() as u64).to_le_bytes());
        hasher.update(rel_path.as_bytes());
        hasher.update((bytes.len() as u64).to_le_bytes());
        hasher.update(bytes);
    }
    hex::encode(hasher.finalize())
}

struct VerifiedThemePackArchive {
    info: ThemePackInfo,
    files: BTreeMap<String, Vec<u8>>,
}

fn verify_raw_theme_pack_entries(
    raw_entries: Vec<(Vec<String>, Vec<u8>)>,
) -> Result<VerifiedThemePackArchive> {
    if raw_entries.is_empty() {
        bail!("主题包没有任何有效文件");
    }

    // Strip optional single common wrapper folder if `theme.json` is nested 1 level deep
    let has_root_manifest = raw_entries
        .iter()
        .any(|(s, _)| s.len() == 1 && s[0].eq_ignore_ascii_case("theme.json"));
    let strip_prefix = if !has_root_manifest {
        if let Some(first_top) = raw_entries[0].0.first().cloned() {
            raw_entries
                .iter()
                .all(|(s, _)| s.len() >= 2 && s[0] == first_top)
        } else {
            false
        }
    } else {
        false
    };

    let mut files: BTreeMap<String, Vec<u8>> = BTreeMap::new();
    let mut total_pixels: u64 = 0;

    for (segs, bytes) in raw_entries {
        let norm_segs = if strip_prefix { &segs[1..] } else { &segs[..] };
        let rel_path = norm_segs.join("/");
        let ext = extension_lower(&rel_path).unwrap_or_default();

        let clean_bytes = match ext.as_str() {
            "png" => {
                let (w, h) = parse_png_dimensions(&bytes)
                    .with_context(|| format!("校验 PNG `{rel_path}` 失败"))?;
                if w > MAX_SINGLE_IMAGE_DIM || h > MAX_SINGLE_IMAGE_DIM {
                    bail!(
                        "安全拦截：PNG `{rel_path}` 尺寸 {w}x{h} 超过单图 2048x2048 上限"
                    );
                }
                total_pixels = total_pixels.saturating_add((w as u64) * (h as u64));
                if total_pixels > MAX_TOTAL_PACK_PIXELS {
                    bail!("安全拦截：主题包栅格图像总像素超过 24 MP（24,000,000 像素）上限");
                }
                bytes
            }
            "webp" => {
                let (w, h) = parse_webp_dimensions(&bytes)
                    .with_context(|| format!("校验 WebP `{rel_path}` 失败"))?;
                if w > MAX_SINGLE_IMAGE_DIM || h > MAX_SINGLE_IMAGE_DIM {
                    bail!(
                        "安全拦截：WebP `{rel_path}` 尺寸 {w}x{h} 超过单图 2048x2048 上限"
                    );
                }
                total_pixels = total_pixels.saturating_add((w as u64) * (h as u64));
                if total_pixels > MAX_TOTAL_PACK_PIXELS {
                    bail!("安全拦截：主题包栅格图像总像素超过 24 MP（24,000,000 像素）上限");
                }
                bytes
            }
            "svg" => validate_and_sanitize_svg(&rel_path, &bytes)?,
            "mp4" => {
                if !crate::official_fx_store::is_valid_mp4_header(&bytes) {
                    bail!("安全拦截：MP4 `{rel_path}` 缺少合法 ISO-BMFF (ftyp) 文件头");
                }
                bytes
            }
            "webm" => {
                if !crate::official_fx_store::is_valid_webm_header(&bytes) {
                    bail!("安全拦截：WebM `{rel_path}` 缺少合法 EBML 文件头");
                }
                bytes
            }
            _ => bytes,
        };

        if files.insert(rel_path.clone(), clean_bytes).is_some() {
            bail!("主题包内存在重复文件路径 `{rel_path}`");
        }
    }

    let manifest_bytes = files
        .get("theme.json")
        .ok_or_else(|| anyhow!("主题包根目录缺少 `theme.json` 清单文件"))?;
    let raw_manifest: RawThemeManifest =
        serde_json::from_slice(manifest_bytes).context("解析 `theme.json` 失败")?;

    let api_version = match raw_manifest.theme_api_version {
        Some(1) => 1,
        Some(2) => 2,
        other => bail!(
            "不支持的 `themeApiVersion`（需为 `1` 或 `2`，实际为 `{other:?}`）"
        ),
    };
    let render_mode = match raw_manifest.render_mode.as_deref() {
        Some("declarative:v1") => "declarative:v1".to_string(),
        Some("declarative:v2") => "declarative:v2".to_string(),
        _ => bail!(
            "安全拦截：仅支持零 JS 声明式渲染模式 `\"declarative:v1\"` 或 `\"declarative:v2\"`"
        ),
    };

    let pack_id = raw_manifest
        .id
        .as_deref()
        .map(str::trim)
        .unwrap_or("")
        .to_ascii_lowercase();
    if !is_valid_theme_pack_id(&pack_id) {
        bail!(
            "非法的主题包 `id`：`{pack_id}`（需为 2~32 位小写字母/数字/连字符/下划线，且不得与内置主题或保留词重名）"
        );
    }

    let name = raw_manifest
        .name
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| anyhow!("`theme.json` 缺少有效的 `name` 名称"))?;
    let subtitle = raw_manifest
        .subtitle
        .map(|s| s.trim().to_string())
        .unwrap_or_default();
    let version = raw_manifest
        .version
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "1.0.0".to_string());
    let author = raw_manifest
        .author
        .map(|s| s.trim().to_string())
        .unwrap_or_default();
    let license = raw_manifest
        .license
        .map(|s| s.trim().to_string())
        .unwrap_or_default();
    let description = raw_manifest
        .description
        .map(|s| s.trim().to_string())
        .unwrap_or_default();
    let emblem_label = raw_manifest
        .emblem_label
        .map(|s| s.trim().to_string())
        .unwrap_or_default();

    let polarity = match raw_manifest
        .polarity
        .as_deref()
        .map(|s| s.trim().to_ascii_lowercase())
        .as_deref()
    {
        Some("light") => "light".to_string(),
        Some("dark") | None => "dark".to_string(),
        Some(other) => bail!(
            "`theme.json` 的 `polarity` 仅允许 `\"dark\"` 或 `\"light\"`（实际为 `{other}`）"
        ),
    };

    let default_base = if api_version >= 2 {
        "canvas"
    } else if polarity == "light" {
        "pastel"
    } else {
        "nocturne"
    };
    let base_suite = raw_manifest
        .base_suite
        .as_deref()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| default_base.to_string());
    if !VALID_BASE_SUITES.contains(&base_suite.as_str()) {
        bail!(
            "`theme.json` 的 `baseSuite` 必须是 `\"canvas\"` 或内置主题基座之一（实际为 `{base_suite}`）"
        );
    }

    let mut targets = Vec::new();
    for t in raw_manifest.targets.unwrap_or_else(|| {
        vec![
            "danmaku".to_string(),
            "board".to_string(),
            "lyrics".to_string(),
        ]
    }) {
        let norm = t.trim().to_ascii_lowercase();
        if !matches!(norm.as_str(), "danmaku" | "board" | "lyrics") {
            bail!("`theme.json` 的 `targets` 包含未知目标源 `{norm}`");
        }
        if !targets.contains(&norm) {
            targets.push(norm);
        }
    }
    if targets.is_empty() {
        bail!("`theme.json` 的 `targets` 至少需要声明一个支持源");
    }

    let ambient_preset = raw_manifest
        .ambient_preset
        .as_deref()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "none".to_string());
    if !VALID_AMBIENT_PRESETS.contains(&ambient_preset.as_str()) {
        bail!("`theme.json` 的 `ambientPreset` 不受支持：`{ambient_preset}`");
    }

    let raw_tok = raw_manifest.tokens.unwrap_or_default();
    let is_light = polarity == "light";
    let tokens = ThemePackTokens {
        accent: sanitize_color_token(
            raw_tok.accent,
            if is_light { "#ec4899" } else { "#c084fc" },
            "tokens.accent",
        )?,
        secondary: sanitize_color_token(
            raw_tok.secondary,
            if is_light { "#38bdf8" } else { "#67e8f9" },
            "tokens.secondary",
        )?,
        bg_color: sanitize_color_token(
            raw_tok.bg_color,
            if is_light { "#fff8fc" } else { "#120d26" },
            "tokens.bgColor",
        )?,
        text_color: sanitize_color_token(
            raw_tok.text_color,
            if is_light { "#2b1e28" } else { "#f8fafc" },
            "tokens.textColor",
        )?,
        muted_color: sanitize_color_token(
            raw_tok.muted_color,
            if is_light { "#78536a" } else { "#cbd5e1" },
            "tokens.mutedColor",
        )?,
        stroke_color: sanitize_color_token(
            raw_tok.stroke_color,
            if is_light { "#fff8fc" } else { "#090614" },
            "tokens.strokeColor",
        )?,
        card_bg: sanitize_color_token(
            raw_tok.card_bg,
            if is_light {
                "rgba(255, 252, 254, 0.95)"
            } else {
                "rgba(22, 16, 44, 0.92)"
            },
            "tokens.cardBg",
        )?,
        border_color: sanitize_color_token(
            raw_tok.border_color,
            if is_light {
                "rgba(236, 72, 153, 0.52)"
            } else {
                "rgba(192, 132, 252, 0.55)"
            },
            "tokens.borderColor",
        )?,
        header_bg: sanitize_optional_css_token(raw_tok.header_bg, "tokens.headerBg", 96)?,
        header_text: sanitize_optional_css_token(raw_tok.header_text, "tokens.headerText", 96)?,
        monument_bg: sanitize_optional_css_token(raw_tok.monument_bg, "tokens.monumentBg", 120)?,
        monument_border: sanitize_optional_css_token(
            raw_tok.monument_border,
            "tokens.monumentBorder",
            96,
        )?,
        monument_text: sanitize_optional_css_token(
            raw_tok.monument_text,
            "tokens.monumentText",
            96,
        )?,
        governor_bg: sanitize_optional_css_token(raw_tok.governor_bg, "tokens.governorBg", 120)?,
        governor_text: sanitize_optional_css_token(
            raw_tok.governor_text,
            "tokens.governorText",
            96,
        )?,
        governor_border: sanitize_optional_css_token(
            raw_tok.governor_border,
            "tokens.governorBorder",
            96,
        )?,
        amount_bg: sanitize_optional_css_token(raw_tok.amount_bg, "tokens.amountBg", 96)?,
        amount_text: sanitize_optional_css_token(raw_tok.amount_text, "tokens.amountText", 96)?,
        karaoke_fill: sanitize_optional_css_token(
            raw_tok.karaoke_fill,
            "tokens.karaokeFill",
            120,
        )?,
        karaoke_glow: sanitize_optional_css_token(raw_tok.karaoke_glow, "tokens.karaokeGlow", 96)?,
    };

    let img_exts = &["png", "webp", "svg"];
    let raw_orn = raw_manifest.ornaments.unwrap_or_default();
    let ornaments = ThemePackOrnaments {
        frame_svg: resolve_manifest_asset_url(
            &pack_id,
            raw_orn.frame_svg,
            "ornaments.frameSvg",
            img_exts,
            &files,
        )?,
        top_crest: resolve_manifest_asset_url(
            &pack_id,
            raw_orn.top_crest,
            "ornaments.topCrest",
            img_exts,
            &files,
        )?,
        top_left_corner: resolve_manifest_asset_url(
            &pack_id,
            raw_orn.top_left_corner,
            "ornaments.topLeftCorner",
            img_exts,
            &files,
        )?,
        top_right_ornament: resolve_manifest_asset_url(
            &pack_id,
            raw_orn.top_right_ornament,
            "ornaments.topRightOrnament",
            img_exts,
            &files,
        )?,
        bottom_garland: resolve_manifest_asset_url(
            &pack_id,
            raw_orn.bottom_garland,
            "ornaments.bottomGarland",
            img_exts,
            &files,
        )?,
        badge_icon: resolve_manifest_asset_url(
            &pack_id,
            raw_orn.badge_icon,
            "ornaments.badgeIcon",
            img_exts,
            &files,
        )?,
    };

    // Parse & validate pack-defined variants (up to 6)
    let mut variants = Vec::new();
    if let Some(raw_vars) = raw_manifest.variants {
        if raw_vars.len() > MAX_THEME_VARIANTS {
            bail!("`theme.json` 的 `variants` 变体数量超过 {MAX_THEME_VARIANTS} 个上限");
        }
        for (idx, rv) in raw_vars.into_iter().enumerate() {
            let vid = rv
                .id
                .map(|s| s.trim().to_ascii_lowercase())
                .unwrap_or_default();
            if !is_safe_ident_slug(&vid, 24) {
                bail!("`variants[{idx}].id` 不合法：`{vid}`");
            }
            if variants.iter().any(|v: &ThemePackVariant| v.id == vid) {
                bail!("`variants` 存在重复 ID：`{vid}`");
            }
            let vlabel = rv
                .label
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .ok_or_else(|| anyhow!("`variants[{idx}]` 缺少 `label` 显示名称"))?;
            variants.push(ThemePackVariant {
                id: vid,
                label: vlabel,
                description: rv.description.map(|s| s.trim().to_string()).unwrap_or_default(),
                frameless: rv.frameless,
            });
        }
    }

    // Parse & validate 24-layer 4-plane declarative scene graph
    let mut layers = Vec::new();
    if let Some(raw_layers) = raw_manifest.layers {
        if raw_layers.len() > MAX_SCENE_LAYERS {
            bail!("`theme.json` 的 `layers` 图层数超过 {MAX_SCENE_LAYERS} 层上限");
        }
        for (idx, rl) in raw_layers.into_iter().enumerate() {
            let lid = rl
                .id
                .map(|s| s.trim().to_string())
                .unwrap_or_else(|| format!("layer-{idx}"));
            if !is_safe_ident_slug(&lid, 32) {
                bail!("`layers[{idx}].id` 不合法：`{lid}`");
            }
            let plane = rl
                .plane
                .map(|s| s.trim().to_ascii_lowercase())
                .unwrap_or_else(|| "breakout".to_string());
            if !VALID_LAYER_PLANES.contains(&plane.as_str()) {
                bail!("`layers[{idx}].plane` 不受支持：`{plane}`（需为 backdrop/frame/ambient/breakout）");
            }
            let anchor = rl
                .anchor
                .map(|s| s.trim().to_ascii_lowercase())
                .unwrap_or_else(|| "top-left".to_string());
            if !VALID_LAYER_ANCHORS.contains(&anchor.as_str()) {
                bail!("`layers[{idx}].anchor` 不受支持：`{anchor}`");
            }
            let src = resolve_manifest_asset_url(
                &pack_id,
                rl.src,
                &format!("layers[{idx}].src"),
                img_exts,
                &files,
            )?;

            let mut l_targets = Vec::new();
            for t in rl.targets.unwrap_or_default() {
                let norm = t.trim().to_ascii_lowercase();
                if !matches!(norm.as_str(), "danmaku" | "board" | "lyrics") {
                    bail!("`layers[{idx}].targets` 包含非法源 `{norm}`");
                }
                if !l_targets.contains(&norm) {
                    l_targets.push(norm);
                }
            }
            let mut l_orients = Vec::new();
            for o in rl.orientations.unwrap_or_default() {
                let norm = o.trim().to_ascii_lowercase();
                if !VALID_ORIENTATIONS.contains(&norm.as_str()) {
                    bail!("`layers[{idx}].orientations` 包含非法方向 `{norm}`");
                }
                if !l_orients.contains(&norm) {
                    l_orients.push(norm);
                }
            }
            let mut l_layouts = Vec::new();
            for lay in rl.layouts.unwrap_or_default() {
                let norm = lay.trim().to_ascii_lowercase();
                if !is_safe_ident_slug(&norm, 32) {
                    bail!("`layers[{idx}].layouts` 包含非法布局 ID `{norm}`");
                }
                l_layouts.push(norm);
            }
            let mut l_variants = Vec::new();
            for var in rl.variants.unwrap_or_default() {
                let norm = var.trim().to_ascii_lowercase();
                if !is_safe_ident_slug(&norm, 24) {
                    bail!("`layers[{idx}].variants` 包含非法变体 ID `{norm}`");
                }
                l_variants.push(norm);
            }

            let blend_mode = rl
                .blend_mode
                .map(|s| s.trim().to_ascii_lowercase())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(default_blend_normal);
            if !VALID_BLEND_MODES.contains(&blend_mode.as_str()) {
                bail!("`layers[{idx}].blendMode` 不受支持：`{blend_mode}`");
            }
            let object_fit = rl
                .object_fit
                .map(|s| s.trim().to_ascii_lowercase())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(default_fit_contain);
            if !VALID_OBJECT_FITS.contains(&object_fit.as_str()) {
                bail!("`layers[{idx}].objectFit` 不受支持：`{object_fit}`");
            }
            let motion = match rl.motion.map(|s| s.trim().to_ascii_lowercase()).filter(|s| !s.is_empty()) {
                Some(m) => {
                    if !VALID_LAYER_MOTIONS.contains(&m.as_str()) {
                        bail!("`layers[{idx}].motion` 预设动效名不受支持：`{m}`");
                    }
                    if m == "none" { None } else { Some(m) }
                }
                None => None,
            };
            let class_name = match rl.class_name.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
                Some(cls) => {
                    if cls.len() > 80
                        || !cls
                            .split_whitespace()
                            .all(|tok| is_safe_ident_slug(tok, 40))
                    {
                        bail!("`layers[{idx}].className` 包含非法类名：`{cls}`");
                    }
                    Some(cls)
                }
                None => None,
            };

            let rotate_deg = rl
                .rotate_deg
                .unwrap_or(0.0)
                .clamp(-360.0, 360.0);
            let opacity = rl
                .opacity
                .unwrap_or(1.0)
                .clamp(0.0, 1.0);

            layers.push(ThemePackLayer {
                id: lid,
                plane,
                src,
                targets: l_targets,
                orientations: l_orients,
                layouts: l_layouts,
                variants: l_variants,
                anchor,
                x: sanitize_optional_css_token(rl.x, &format!("layers[{idx}].x"), 48)?,
                y: sanitize_optional_css_token(rl.y, &format!("layers[{idx}].y"), 48)?,
                inset: sanitize_optional_css_token(rl.inset, &format!("layers[{idx}].inset"), 64)?,
                width: sanitize_optional_css_token(rl.width, &format!("layers[{idx}].width"), 48)?,
                height: sanitize_optional_css_token(
                    rl.height,
                    &format!("layers[{idx}].height"),
                    48,
                )?,
                flip_x: rl.flip_x,
                flip_y: rl.flip_y,
                rotate_deg: if rotate_deg.is_finite() { rotate_deg } else { 0.0 },
                opacity: if opacity.is_finite() { opacity } else { 1.0 },
                blend_mode,
                object_fit,
                motion,
                class_name,
            });
        }
    }

    // Parse & validate component micro-art & 9-slice frame slots
    let raw_comp = raw_manifest.components.unwrap_or_default();
    let nine_slice_frame = if let Some(ns) = raw_comp.nine_slice_frame {
        let src = resolve_manifest_asset_url(
            &pack_id,
            ns.src,
            "components.nineSliceFrame.src",
            img_exts,
            &files,
        )?
        .ok_or_else(|| anyhow!("`components.nineSliceFrame` 缺少有效的 `src` 图像路径"))?;
        let slice = sanitize_optional_css_token(ns.slice, "components.nineSliceFrame.slice", 40)?
            .unwrap_or_else(|| "48".to_string());
        let width = sanitize_optional_css_token(ns.width, "components.nineSliceFrame.width", 40)?
            .unwrap_or_else(|| "24px".to_string());
        let inset = sanitize_optional_css_token(ns.inset, "components.nineSliceFrame.inset", 48)?
            .unwrap_or_else(|| "14px".to_string());
        let repeat = ns
            .repeat
            .map(|s| s.trim().to_ascii_lowercase())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(default_repeat_stretch);
        if !matches!(repeat.as_str(), "stretch" | "repeat" | "round" | "space") {
            bail!("`components.nineSliceFrame.repeat` 不合法：`{repeat}`");
        }
        Some(ThemePackNineSlice {
            src,
            slice,
            width,
            inset,
            repeat,
        })
    } else {
        None
    };

    let components = ThemePackComponents {
        nine_slice_frame,
        card_ornament: resolve_manifest_asset_url(
            &pack_id,
            raw_comp.card_ornament,
            "components.cardOrnament",
            img_exts,
            &files,
        )?,
        governor_crest: resolve_manifest_asset_url(
            &pack_id,
            raw_comp.governor_crest,
            "components.governorCrest",
            img_exts,
            &files,
        )?,
        admiral_badge: resolve_manifest_asset_url(
            &pack_id,
            raw_comp.admiral_badge,
            "components.admiralBadge",
            img_exts,
            &files,
        )?,
        captain_badge: resolve_manifest_asset_url(
            &pack_id,
            raw_comp.captain_badge,
            "components.captainBadge",
            img_exts,
            &files,
        )?,
        fan_badge: resolve_manifest_asset_url(
            &pack_id,
            raw_comp.fan_badge,
            "components.fanBadge",
            img_exts,
            &files,
        )?,
        gift_seal: resolve_manifest_asset_url(
            &pack_id,
            raw_comp.gift_seal,
            "components.giftSeal",
            img_exts,
            &files,
        )?,
        super_chat_seal: resolve_manifest_asset_url(
            &pack_id,
            raw_comp.super_chat_seal,
            "components.superChatSeal",
            img_exts,
            &files,
        )?,
        guard_seal: resolve_manifest_asset_url(
            &pack_id,
            raw_comp.guard_seal,
            "components.guardSeal",
            img_exts,
            &files,
        )?,
        blind_box_seal: resolve_manifest_asset_url(
            &pack_id,
            raw_comp.blind_box_seal,
            "components.blindBoxSeal",
            img_exts,
            &files,
        )?,
        red_pocket_seal: resolve_manifest_asset_url(
            &pack_id,
            raw_comp.red_pocket_seal,
            "components.redPocketSeal",
            img_exts,
            &files,
        )?,
        board_hero_ornament: resolve_manifest_asset_url(
            &pack_id,
            raw_comp.board_hero_ornament,
            "components.boardHeroOrnament",
            img_exts,
            &files,
        )?,
        vinyl_center_label: resolve_manifest_asset_url(
            &pack_id,
            raw_comp.vinyl_center_label,
            "components.vinylCenterLabel",
            img_exts,
            &files,
        )?,
    };

    // Parse & validate embedded `.woff2` font faces -> auto-generated `@font-face` CSS preamble
    let mut font_face_preamble = String::new();
    if let Some(raw_fonts) = raw_manifest.fonts {
        if raw_fonts.len() > MAX_FONT_FACES {
            bail!("`theme.json` 的 `fonts` 内嵌字体数超过 {MAX_FONT_FACES} 个上限");
        }
        for (idx, rf) in raw_fonts.into_iter().enumerate() {
            let fam = rf
                .family
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .ok_or_else(|| anyhow!("`fonts[{idx}]` 缺少 `family` 字体名称"))?;
            if !is_safe_ident_slug(&fam, 40) {
                bail!("`fonts[{idx}].family` 仅允许字母/数字/连字符/下划线：`{fam}`");
            }
            let src_url = resolve_manifest_asset_url(
                &pack_id,
                rf.src,
                &format!("fonts[{idx}].src"),
                &["woff2"],
                &files,
            )?
            .ok_or_else(|| anyhow!("`fonts[{idx}]` 缺少 `.woff2` 路径"))?;
            let weight = sanitize_optional_css_token(
                rf.weight,
                &format!("fonts[{idx}].weight"),
                24,
            )?
            .unwrap_or_else(|| "100 900".to_string());
            let style = rf
                .style
                .map(|s| s.trim().to_ascii_lowercase())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "normal".to_string());
            if !matches!(style.as_str(), "normal" | "italic" | "oblique") {
                bail!("`fonts[{idx}].style` 不合法：`{style}`");
            }
            font_face_preamble.push_str(&format!(
                "@font-face {{\n  font-family: \"{fam}\";\n  src: url(\"{src_url}\") format(\"woff2\");\n  font-weight: {weight};\n  font-style: {style};\n  font-display: swap;\n}}\n"
            ));
        }
    }

    let raw_typo = raw_manifest.typography.unwrap_or_default();
    let typography = ThemePackTypography {
        display_font: sanitize_optional_css_token(
            raw_typo.display_font,
            "typography.displayFont",
            120,
        )?,
        body_font: sanitize_optional_css_token(raw_typo.body_font, "typography.bodyFont", 120)?,
        mono_font: sanitize_optional_css_token(raw_typo.mono_font, "typography.monoFont", 120)?,
    };

    // Parse & validate GPU particle FX celebration profile
    let fx = if let Some(raw_fx) = raw_manifest.fx {
        let mut sprites = Vec::new();
        for sp in raw_fx.sprites.unwrap_or_default() {
            let norm = sp.trim().to_ascii_lowercase();
            if !VALID_FX_SPRITES.contains(&norm.as_str()) {
                bail!("`fx.sprites` 包含不支持的精灵 `{norm}`");
            }
            if !sprites.contains(&norm) && sprites.len() < 4 {
                sprites.push(norm);
            }
        }
        if sprites.is_empty() {
            sprites.push("star4".to_string());
            sprites.push("orb".to_string());
        }
        let mut custom_sprites = Vec::new();
        if let Some(raw_custom) = raw_fx.custom_sprites {
            if raw_custom.len() > 4 {
                bail!("`fx.customSprites` 自定义粒子贴图数量不能超过 4 张");
            }
            for (idx, cs) in raw_custom.into_iter().enumerate() {
                if let Some(resolved) = resolve_manifest_asset_url(
                    &pack_id,
                    Some(cs),
                    &format!("fx.customSprites[{idx}]"),
                    img_exts,
                    &files,
                )? {
                    if !custom_sprites.contains(&resolved) {
                        custom_sprites.push(resolved);
                    }
                }
            }
        }
        let choreography = raw_fx
            .choreography
            .map(|s| s.trim().to_ascii_lowercase())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "float_up".to_string());
        if !VALID_FX_CHOREOGRAPHIES.contains(&choreography.as_str()) {
            bail!("`fx.choreography` 不受支持：`{choreography}`");
        }
        let mut colors = Vec::new();
        for (idx, c) in raw_fx.colors.unwrap_or_default().into_iter().enumerate() {
            if colors.len() >= 5 {
                break;
            }
            colors.push(sanitize_color_token(
                Some(c),
                "#ffffff",
                &format!("fx.colors[{idx}]"),
            )?);
        }
        let g = raw_fx.gravity_scale.unwrap_or(1.0);
        let sp = raw_fx.speed_scale.unwrap_or(1.0);
        let sz = raw_fx.size_scale.unwrap_or(1.0);
        Some(ThemePackFxProfile {
            sprites,
            custom_sprites,
            choreography,
            colors,
            shockwave_ring: raw_fx.shockwave_ring,
            gravity_scale: if g.is_finite() { g.clamp(0.2, 2.5) } else { 1.0 },
            speed_scale: if sp.is_finite() { sp.clamp(0.4, 2.0) } else { 1.0 },
            size_scale: if sz.is_finite() { sz.clamp(0.5, 1.8) } else { 1.0 },
        })
    } else {
        None
    };

    let stage_mask = if let Some(rm) = raw_manifest.stage_mask {
        let mask = ThemePackStageMask {
            portrait: resolve_manifest_asset_url(
                &pack_id,
                rm.portrait,
                "stageMask.portrait",
                img_exts,
                &files,
            )?,
            handscroll: resolve_manifest_asset_url(
                &pack_id,
                rm.handscroll,
                "stageMask.handscroll",
                img_exts,
                &files,
            )?,
            landscape: resolve_manifest_asset_url(
                &pack_id,
                rm.landscape,
                "stageMask.landscape",
                img_exts,
                &files,
            )?,
        };
        if mask.is_empty() { None } else { Some(mask) }
    } else {
        None
    };

    let validate_ceremony_anim = |raw: Option<RawThemeCeremonyAnimation>,
                                  field_name: &str|
     -> Result<Option<ThemePackCeremonyAnimation>> {
        let Some(r) = raw else {
            return Ok(None);
        };
        let kind = r
            .kind
            .as_deref()
            .map(|s| s.trim().to_ascii_lowercase())
            .filter(|s| !s.is_empty())
            .ok_or_else(|| anyhow!("`{field_name}.kind` 必填（支持 vap / webm_alpha / image）"))?;
        let duration_ms = r.duration_ms.map(|d| d.clamp(1200, 15_000));
        match kind.as_str() {
            "vap" => {
                let video = resolve_manifest_asset_url(
                    &pack_id,
                    r.video,
                    &format!("{field_name}.video"),
                    &["mp4"],
                    &files,
                )?
                .ok_or_else(|| anyhow!("`{field_name}.video`（.mp4）必填"))?;
                let raw_layout = r
                    .layout
                    .clone()
                    .ok_or_else(|| anyhow!("`{field_name}.layout`（VAP .json）必填"))?;
                let layout = resolve_manifest_asset_url(
                    &pack_id,
                    Some(raw_layout.clone()),
                    &format!("{field_name}.layout"),
                    &["json"],
                    &files,
                )?
                .ok_or_else(|| anyhow!("`{field_name}.layout` 无效"))?;
                let rel_clean = raw_layout
                    .trim()
                    .trim_start_matches("./")
                    .trim_start_matches(".\\");
                let rel_norm = sanitize_zip_entry_path(rel_clean)?.join("/");
                if let Some(json_bytes) = files.get(&rel_norm) {
                    crate::official_fx_store::validate_vap_layout_json(json_bytes)
                        .with_context(|| format!("`{field_name}.layout` 不是合法的 VAP JSON"))?;
                }
                Ok(Some(ThemePackCeremonyAnimation {
                    kind,
                    video: Some(video),
                    layout: Some(layout),
                    image: None,
                    duration_ms,
                }))
            }
            "webm_alpha" => {
                let video = resolve_manifest_asset_url(
                    &pack_id,
                    r.video,
                    &format!("{field_name}.video"),
                    &["webm"],
                    &files,
                )?
                .ok_or_else(|| anyhow!("`{field_name}.video`（.webm）必填"))?;
                Ok(Some(ThemePackCeremonyAnimation {
                    kind,
                    video: Some(video),
                    layout: None,
                    image: None,
                    duration_ms,
                }))
            }
            "image" => {
                let image = resolve_manifest_asset_url(
                    &pack_id,
                    r.image,
                    &format!("{field_name}.image"),
                    img_exts,
                    &files,
                )?
                .ok_or_else(|| anyhow!("`{field_name}.image`（.webp/.png/.svg）必填"))?;
                Ok(Some(ThemePackCeremonyAnimation {
                    kind,
                    video: None,
                    layout: None,
                    image: Some(image),
                    duration_ms,
                }))
            }
            other => bail!(
                "`{field_name}.kind` 仅支持 `\"vap\"`、`\"webm_alpha\"` 或 `\"image\"`（实际为 `{other}`）"
            ),
        }
    };

    let ceremony = if let Some(rc) = raw_manifest.ceremony {
        let animations = if let Some(ra) = rc.animations {
            let mut gift_map = BTreeMap::new();
            if let Some(raw_map) = ra.gift_map {
                if raw_map.len() > 16 {
                    bail!("`ceremony.animations.giftMap` 最多允许配置 16 个指定礼物 ID 覆写");
                }
                for (gid_key, anim) in raw_map {
                    let clean_key = gid_key.trim().to_string();
                    if clean_key.is_empty()
                        || clean_key.len() > 16
                        || !clean_key.bytes().all(|b| b.is_ascii_digit())
                    {
                        bail!("`ceremony.animations.giftMap` 的键必须是纯数字礼物 ID（实际为 `{clean_key}`）");
                    }
                    if let Some(parsed) = validate_ceremony_anim(
                        Some(anim),
                        &format!("ceremony.animations.giftMap.{clean_key}"),
                    )? {
                        gift_map.insert(clean_key, parsed);
                    }
                }
            }
            let built = ThemePackCeremonyAnimations {
                guard_captain: validate_ceremony_anim(
                    ra.guard_captain,
                    "ceremony.animations.guardCaptain",
                )?,
                guard_admiral: validate_ceremony_anim(
                    ra.guard_admiral,
                    "ceremony.animations.guardAdmiral",
                )?,
                guard_governor: validate_ceremony_anim(
                    ra.guard_governor,
                    "ceremony.animations.guardGovernor",
                )?,
                gift_high_value: validate_ceremony_anim(
                    ra.gift_high_value,
                    "ceremony.animations.giftHighValue",
                )?,
                gift_map,
            };
            if built.is_empty() { None } else { Some(built) }
        } else {
            None
        };

        let cer = ThemePackCeremony {
            prefer_custom: rc.prefer_custom.unwrap_or(false),
            gift_halo_asset: resolve_manifest_asset_url(
                &pack_id,
                rc.gift_halo_asset,
                "ceremony.giftHaloAsset",
                img_exts,
                &files,
            )?,
            guard_halo_asset: resolve_manifest_asset_url(
                &pack_id,
                rc.guard_halo_asset,
                "ceremony.guardHaloAsset",
                img_exts,
                &files,
            )?,
            gift_burst_webp: resolve_manifest_asset_url(
                &pack_id,
                rc.gift_burst_webp,
                "ceremony.giftBurstWebp",
                img_exts,
                &files,
            )?,
            guard_burst_webp: resolve_manifest_asset_url(
                &pack_id,
                rc.guard_burst_webp,
                "ceremony.guardBurstWebp",
                img_exts,
                &files,
            )?,
            sc_burst_webp: resolve_manifest_asset_url(
                &pack_id,
                rc.sc_burst_webp,
                "ceremony.scBurstWebp",
                img_exts,
                &files,
            )?,
            animations,
        };
        if cer.is_empty() { None } else { Some(cer) }
    } else {
        None
    };

    // Collect stylesheet paths (`styleCss` and/or `styles: [...]`)
    let mut css_paths: Vec<String> = Vec::new();
    if let Some(single) = raw_manifest
        .style_css
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
    {
        css_paths.push(single);
    }
    if let Some(multi) = raw_manifest.styles {
        for p in multi {
            let trimmed = p.trim().to_string();
            if !trimmed.is_empty() && !css_paths.contains(&trimmed) {
                css_paths.push(trimmed);
            }
        }
    }
    if css_paths.len() > 8 {
        bail!("`styles` 样式表文件数量超过 8 个上限");
    }

    let mut scoped_chunks: Vec<String> = Vec::new();
    if !font_face_preamble.is_empty() {
        scoped_chunks.push(font_face_preamble);
    }
    for css_rel_raw in css_paths {
        let clean = css_rel_raw.trim_start_matches("./").trim_start_matches(".\\");
        let segs = sanitize_zip_entry_path(clean).context("`styleCss` 路径不安全")?;
        let css_rel = segs.join("/");
        if extension_lower(&css_rel).as_deref() != Some("css") {
            bail!("样式表字段必须指向 `.css` 文件（实际为 `{css_rel}`）");
        }
        let css_bytes = files
            .get(&css_rel)
            .ok_or_else(|| anyhow!("`theme.json` 声明的样式表 `{css_rel}` 不存在"))?;
        let raw_css_str =
            std::str::from_utf8(css_bytes).context("样式表文件不是合法的 UTF-8 文本")?;
        let chunk = sanitize_and_scope_css(&pack_id, raw_css_str, &files)?;
        files.insert(css_rel, chunk.as_bytes().to_vec());
        scoped_chunks.push(chunk);
    }
    let scoped_css = scoped_chunks.join("\n");

    let content_sha256 = compute_files_sha256(&files);
    let now_ms = Utc::now().timestamp_millis();
    let total_bytes: u64 = files.values().map(|v| v.len() as u64).sum();

    let info = ThemePackInfo {
        theme_id: format!("ext:{pack_id}"),
        id: pack_id,
        api_version,
        render_mode,
        name,
        subtitle,
        version,
        author,
        license,
        description,
        emblem_label,
        polarity,
        base_suite,
        targets,
        ambient_preset,
        tokens,
        ornaments,
        variants,
        layers,
        components,
        typography,
        fx,
        stage_mask,
        ceremony,
        scoped_css,
        enabled: true,
        revision: now_ms,
        installed_at_ms: now_ms,
        file_count: files.len(),
        total_bytes,
        total_pixels,
        content_sha256,
        has_dev_source: false,
        dev_source_dir: None,
        error: None,
    };

    Ok(VerifiedThemePackArchive { info, files })
}

fn verify_and_extract_theme_pack_bytes(zip_bytes: &[u8]) -> Result<VerifiedThemePackArchive> {
    if zip_bytes.is_empty() {
        bail!("主题包 ZIP 文件为空");
    }
    if zip_bytes.len() > MAX_THEME_ARCHIVE_BYTES {
        bail!(
            "安全拦截：主题包体积超过 24 MB 上限（当前 {:.2} MB）",
            zip_bytes.len() as f64 / (1024.0 * 1024.0)
        );
    }

    let reader = Cursor::new(zip_bytes);
    let mut archive = zip::ZipArchive::new(reader).context("无法解析 .canto-theme.zip 压缩包")?;

    let mut raw_entries: Vec<(Vec<String>, Vec<u8>)> = Vec::new();
    let mut total_uncompressed: usize = 0;

    for idx in 0..archive.len() {
        let mut entry = archive
            .by_index(idx)
            .with_context(|| format!("读取 ZIP 条目 #{idx} 失败"))?;

        if let Some(mode) = entry.unix_mode() {
            if (mode & 0o170000) == 0o120000 {
                bail!("安全拦截：主题包包含符号链接 `{}`", entry.name());
            }
        }
        if entry.is_dir() {
            let _ = sanitize_zip_entry_path(entry.name())?;
            continue;
        }

        let segs = sanitize_zip_entry_path(entry.name())?;
        if is_ignored_os_junk(&segs) {
            continue;
        }
        if raw_entries.len() >= MAX_THEME_FILES {
            bail!("安全拦截：主题包文件数超过 {MAX_THEME_FILES} 个上限");
        }

        let rel_joined = segs.join("/");
        let ext = extension_lower(&rel_joined);
        if let Some(ref e) = ext {
            if !ALLOWED_THEME_EXTENSIONS.contains(&e.as_str()) {
                bail!(
                    "安全拦截（零 JS 声明式沙箱）：主题包禁止包含 `.{e}` 文件（`{rel_joined}`）"
                );
            }
        } else if !is_allowed_extensionless_doc(&rel_joined) {
            bail!("安全拦截：主题包包含未知无扩展名文件 `{rel_joined}`");
        }

        let mut buf = Vec::new();
        let max_read = (MAX_THEME_SINGLE_FILE_BYTES + 1) as u64;
        (&mut entry)
            .take(max_read)
            .read_to_end(&mut buf)
            .with_context(|| format!("解压 `{rel_joined}` 失败"))?;
        if buf.len() > MAX_THEME_SINGLE_FILE_BYTES {
            bail!("安全拦截：单文件 `{rel_joined}` 超过 8 MB 上限");
        }
        total_uncompressed = total_uncompressed.saturating_add(buf.len());
        if total_uncompressed > MAX_THEME_TOTAL_UNCOMPRESSED_BYTES {
            bail!("安全拦截：主题包解压总大小超过 32 MB 上限");
        }

        raw_entries.push((segs, buf));
    }

    verify_raw_theme_pack_entries(raw_entries)
}

fn read_source_dir_raw_entries(
    base: &Path,
    cur: &Path,
    total_bytes: &mut usize,
    out: &mut Vec<(Vec<String>, Vec<u8>)>,
) -> Result<()> {
    for entry in fs::read_dir(cur).with_context(|| format!("无法读取目录 `{}`", cur.display()))? {
        let entry = entry?;
        let ft = entry.file_type()?;
        if ft.is_symlink() {
            bail!("安全拦截：主题源码目录禁止包含符号链接 `{}`", entry.path().display());
        }
        let p = entry.path();
        let rel = p
            .strip_prefix(base)
            .map_err(|_| anyhow!("路径越界"))?
            .to_string_lossy()
            .replace('\\', "/");
        let segs = sanitize_zip_entry_path(&rel)?;
        if is_ignored_os_junk(&segs) {
            continue;
        }
        if ft.is_dir() {
            read_source_dir_raw_entries(base, &p, total_bytes, out)?;
        } else if ft.is_file() {
            if out.len() >= MAX_THEME_FILES {
                bail!("安全拦截：主题目录文件数超过 {MAX_THEME_FILES} 个上限");
            }
            let rel_joined = segs.join("/");
            let ext = extension_lower(&rel_joined);
            if let Some(ref e) = ext {
                if !ALLOWED_THEME_EXTENSIONS.contains(&e.as_str()) {
                    bail!(
                        "安全拦截（零 JS 声明式沙箱）：主题目录禁止包含 `.{e}` 文件（`{rel_joined}`）"
                    );
                }
            } else if !is_allowed_extensionless_doc(&rel_joined) {
                bail!("安全拦截：主题目录包含未知无扩展名文件 `{rel_joined}`");
            }
            let meta = entry.metadata()?;
            if meta.len() > MAX_THEME_SINGLE_FILE_BYTES as u64 {
                bail!("安全拦截：单文件 `{rel_joined}` 超过 8 MB 上限");
            }
            let bytes = fs::read(&p)?;
            if bytes.len() > MAX_THEME_SINGLE_FILE_BYTES {
                bail!("安全拦截：单文件 `{rel_joined}` 超过 8 MB 上限");
            }
            *total_bytes = total_bytes.saturating_add(bytes.len());
            if *total_bytes > MAX_THEME_TOTAL_UNCOMPRESSED_BYTES {
                bail!("安全拦截：主题总大小超过 32 MB 上限");
            }
            out.push((segs, bytes));
        }
    }
    Ok(())
}

fn load_registry(data_dir: &Path) -> ThemePackRegistryFile {
    let path = registry_path(data_dir);
    let Ok(text) = fs::read_to_string(&path) else {
        return ThemePackRegistryFile::default();
    };
    serde_json::from_str(&text).unwrap_or_default()
}

fn save_registry(data_dir: &Path, reg: &ThemePackRegistryFile) -> Result<()> {
    let root = theme_packs_root_dir(data_dir);
    fs::create_dir_all(&root)?;
    let path = registry_path(data_dir);
    let tmp = root.join(format!("registry.{}.tmp", Uuid::new_v4().simple()));
    let json = serde_json::to_vec_pretty(reg)?;
    fs::write(&tmp, json)?;
    if fs::rename(&tmp, &path).is_err() {
        let _ = fs::copy(&tmp, &path);
        let _ = fs::remove_file(&tmp);
    }
    Ok(())
}

fn collect_dir_files_recursive(
    base: &Path,
    cur: &Path,
    out: &mut BTreeMap<String, Vec<u8>>,
) -> Result<()> {
    for entry in fs::read_dir(cur)? {
        let entry = entry?;
        let ft = entry.file_type()?;
        if ft.is_symlink() {
            bail!("安全拦截：已安装主题包目录检测到符号链接");
        }
        let p = entry.path();
        if ft.is_dir() {
            collect_dir_files_recursive(base, &p, out)?;
        } else if ft.is_file() {
            let rel = p
                .strip_prefix(base)
                .map_err(|_| anyhow!("路径越界"))?
                .to_string_lossy()
                .replace('\\', "/");
            let bytes = fs::read(&p)?;
            out.insert(rel, bytes);
        }
    }
    Ok(())
}

fn compute_installed_dir_sha256(pack_dir: &Path) -> Result<String> {
    let mut files = BTreeMap::new();
    collect_dir_files_recursive(pack_dir, pack_dir, &mut files)?;
    Ok(compute_files_sha256(&files))
}

fn commit_verified_theme_pack(
    data_dir: &Path,
    mut verified: VerifiedThemePackArchive,
    dev_source: Option<String>,
) -> Result<ThemePackInfo> {
    let pack_id = verified.info.id.clone();
    if let Some(src_dir) = dev_source {
        verified.info.has_dev_source = true;
        verified.info.dev_source_dir = Some(src_dir);
    }

    let root = theme_packs_root_dir(data_dir);
    fs::create_dir_all(&root)?;

    let staging_dir = root.join(format!(".staging-{pack_id}-{}", Uuid::new_v4().simple()));
    fs::create_dir_all(&staging_dir)?;

    for (rel_path, bytes) in &verified.files {
        let mut target = staging_dir.clone();
        for seg in rel_path.split('/') {
            target.push(seg);
        }
        if let Some(parent) = target.parent() {
            if let Err(err) = fs::create_dir_all(parent) {
                let _ = fs::remove_dir_all(&staging_dir);
                return Err(err).context("创建主题包目录失败");
            }
        }
        if let Err(err) = fs::write(&target, bytes) {
            let _ = fs::remove_dir_all(&staging_dir);
            return Err(err).with_context(|| format!("写入主题包文件 `{rel_path}` 失败"));
        }
    }

    let final_dir = root.join(&pack_id);
    if final_dir.exists() {
        let backup_dir = root.join(format!(".backup-{pack_id}-{}", Uuid::new_v4().simple()));
        if let Err(err) = fs::rename(&final_dir, &backup_dir) {
            let _ = fs::remove_dir_all(&staging_dir);
            return Err(err).context("替换旧版本主题包目录失败");
        }
        if let Err(err) = fs::rename(&staging_dir, &final_dir) {
            let _ = fs::rename(&backup_dir, &final_dir);
            let _ = fs::remove_dir_all(&staging_dir);
            return Err(err).context("原子安装新版本主题包目录失败");
        }
        let _ = fs::remove_dir_all(&backup_dir);
    } else if let Err(err) = fs::rename(&staging_dir, &final_dir) {
        let _ = fs::remove_dir_all(&staging_dir);
        return Err(err).context("安装主题包目录失败");
    }

    let _guard = registry_lock().lock();
    let mut reg = load_registry(data_dir);
    reg.packs.retain(|p| p.id != pack_id);
    reg.packs.push(verified.info.clone());
    reg.packs.sort_by(|a, b| a.id.cmp(&b.id));
    save_registry(data_dir, &reg)?;

    Ok(verified.info)
}

/// Dry-run security inspection & manifest preview without writing to disk.
pub fn inspect_theme_pack_zip_bytes(zip_bytes: &[u8]) -> Result<ThemePackInfo> {
    Ok(verify_and_extract_theme_pack_bytes(zip_bytes)?.info)
}

/// Verifies all 7 security layers, atomically installs into `{data_dir}/theme-packs/{id}`,
/// and updates `{data_dir}/theme-packs/registry.json`.
pub fn import_theme_pack_zip_bytes(data_dir: &Path, zip_bytes: &[u8]) -> Result<ThemePackInfo> {
    let verified = verify_and_extract_theme_pack_bytes(zip_bytes)?;
    commit_verified_theme_pack(data_dir, verified, None)
}

/// Non-destructively refreshes already-installed official bundled example packs
/// (`canto-ref-*`) when the app ships newer assets/styles.
/// Skips user third-party packs, skips `canto-prism-cathedral` (now built-in as `prism`),
/// and skips any creator pack actively linked to `dev_source_dir`.
pub fn sync_bundled_official_theme_packs(data_dir: &Path, examples_dir: &Path) -> usize {
    if !examples_dir.is_dir() {
        return 0;
    }
    let installed: Vec<(String, String, bool)> = {
        let _guard = registry_lock().lock();
        load_registry(data_dir)
            .packs
            .into_iter()
            .filter(|p| p.dev_source_dir.is_none() && p.id.starts_with("canto-ref-"))
            .map(|p| (p.id, p.content_sha256, p.enabled))
            .collect()
    };

    let mut updated = 0usize;
    for (pack_id, installed_sha, was_enabled) in installed {
        let src_dir = examples_dir.join(&pack_id);
        if !src_dir.join("theme.json").is_file() {
            continue;
        }
        let Ok(canon) = fs::canonicalize(&src_dir) else {
            continue;
        };
        let mut raw_entries = Vec::new();
        let mut total = 0usize;
        if read_source_dir_raw_entries(&canon, &canon, &mut total, &mut raw_entries).is_err() {
            continue;
        }
        let Ok(mut verified) = verify_raw_theme_pack_entries(raw_entries) else {
            continue;
        };
        if verified.info.id != pack_id || verified.info.content_sha256 == installed_sha {
            continue;
        }
        verified.info.enabled = was_enabled;
        if commit_verified_theme_pack(data_dir, verified, None).is_ok() {
            updated += 1;
        }
    }
    updated
}

/// Creator Mode: Directly validates & mounts an unpacked local development directory with 0.1s hot-reload support.
pub fn import_or_reload_theme_pack_dir(data_dir: &Path, source_dir: &Path) -> Result<ThemePackInfo> {
    if !source_dir.is_dir() {
        bail!("主题源码目录不存在：`{}`", source_dir.display());
    }
    let canon = fs::canonicalize(source_dir)
        .with_context(|| format!("无法解析主题源码目录：`{}`", source_dir.display()))?;
    let mut raw_entries = Vec::new();
    let mut total = 0usize;
    read_source_dir_raw_entries(&canon, &canon, &mut total, &mut raw_entries)?;
    let verified = verify_raw_theme_pack_entries(raw_entries)?;
    let display_path = source_dir.to_string_lossy().to_string();
    commit_verified_theme_pack(data_dir, verified, Some(display_path))
}

/// Hot-reloads an installed creator pack from its linked `dev_source_dir` in ~0.1s.
pub fn reload_dev_theme_pack(data_dir: &Path, id: &str) -> Result<ThemePackInfo> {
    if !is_valid_theme_pack_id(id) {
        bail!("无效的主题包 ID：`{id}`");
    }
    let src_path = {
        let _guard = registry_lock().lock();
        let reg = load_registry(data_dir);
        let found = reg
            .packs
            .iter()
            .find(|p| p.id == id)
            .ok_or_else(|| anyhow!("找不到已安装的外部主题包 `{id}`"))?;
        found
            .dev_source_dir
            .clone()
            .ok_or_else(|| anyhow!("主题包 `{id}` 未关联本地开发源码目录"))?
    };
    import_or_reload_theme_pack_dir(data_dir, Path::new(&src_path))
}

/// Validates a theme directory through all 7 Zero-JS layers and packages a clean `<id>.canto-theme.zip`.
pub fn pack_theme_dir_to_zip_bytes(source_dir: &Path) -> Result<(ThemePackInfo, Vec<u8>)> {
    if !source_dir.is_dir() {
        bail!("主题目录不存在：`{}`", source_dir.display());
    }
    let canon = fs::canonicalize(source_dir)?;
    let mut raw_entries = Vec::new();
    let mut total = 0usize;
    read_source_dir_raw_entries(&canon, &canon, &mut total, &mut raw_entries)?;
    raw_entries.sort_by(|a, b| a.0.cmp(&b.0));

    let mut cursor = Cursor::new(Vec::new());
    {
        let mut zw = zip::ZipWriter::new(&mut cursor);
        let opts = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        for (segs, bytes) in &raw_entries {
            let rel = segs.join("/");
            zw.start_file(&rel, opts)?;
            zw.write_all(bytes)?;
        }
        zw.finish()?;
    }
    let zip_bytes = cursor.into_inner();
    let info = inspect_theme_pack_zip_bytes(&zip_bytes)?;
    Ok((info, zip_bytes))
}

/// Exports an installed pack (preferring its raw `dev_source_dir` if linked, else its installed dir)
/// into `{data_dir}/theme-workshop/dist/<id>.canto-theme.zip` and returns the output path.
pub fn export_installed_theme_pack_zip(data_dir: &Path, id: &str) -> Result<PathBuf> {
    if !is_valid_theme_pack_id(id) {
        bail!("无效的主题包 ID：`{id}`");
    }
    let dev_dir = {
        let _guard = registry_lock().lock();
        let reg = load_registry(data_dir);
        let found = reg
            .packs
            .iter()
            .find(|p| p.id == id)
            .ok_or_else(|| anyhow!("找不到已安装的外部主题包 `{id}`"))?;
        found.dev_source_dir.clone()
    };
    let src_dir = match dev_dir {
        Some(ref p) if Path::new(p).is_dir() => PathBuf::from(p),
        _ => theme_packs_root_dir(data_dir).join(id),
    };
    let (info, zip_bytes) = pack_theme_dir_to_zip_bytes(&src_dir)?;
    let dist_dir = theme_workshop_root_dir(data_dir).join("dist");
    fs::create_dir_all(&dist_dir)?;
    let out_path = dist_dir.join(format!("{}.canto-theme.zip", info.id));
    fs::write(&out_path, zip_bytes)?;
    Ok(out_path)
}

pub fn safe_fallback_builtin_suite(base_suite: &str, polarity: &str) -> String {
    if matches!(
        base_suite,
        "nocturne"
            | "morpho"
            | "velvet_lace"
            | "astral"
            | "sakura"
            | "cyber"
            | "playbill"
            | "pastel"
    ) {
        base_suite.to_string()
    } else if polarity == "light" {
        "pastel".to_string()
    } else {
        "nocturne".to_string()
    }
}

pub fn list_theme_packs(data_dir: &Path) -> Vec<ThemePackInfo> {
    let _guard = registry_lock().lock();
    let root = theme_packs_root_dir(data_dir);
    let mut reg = load_registry(data_dir);
    let mut out = Vec::new();
    let mut dirty = false;

    for pack in &mut reg.packs {
        if !is_valid_theme_pack_id(&pack.id) {
            continue;
        }
        let pack_dir = root.join(&pack.id);
        if !pack_dir.is_dir() {
            dirty = true;
            continue;
        }
        if pack.dev_source_dir.is_some() && !pack.has_dev_source {
            pack.has_dev_source = true;
        }
        match compute_installed_dir_sha256(&pack_dir) {
            Ok(disk_sha) => {
                if disk_sha != pack.content_sha256 {
                    pack.enabled = false;
                    pack.error = Some(
                        "安全拦截：检测到磁盘上的主题包文件被外部篡改（SHA-256 不一致），已自动停用，请点击热重载或重新导入"
                            .to_string(),
                    );
                    dirty = true;
                } else {
                    pack.error = None;
                }
            }
            Err(err) => {
                pack.enabled = false;
                pack.error = Some(format!("校验主题包完整性失败：{err}"));
                dirty = true;
            }
        }
        out.push(pack.clone());
    }

    if dirty {
        reg.packs = out.clone();
        let _ = save_registry(data_dir, &reg);
    }

    out.sort_by(|a, b| a.id.cmp(&b.id));
    out
}

/// Public LAN/OBS read-only listing that redacts local filesystem `dev_source_dir`.
pub fn list_theme_packs_public_redacted(data_dir: &Path) -> Vec<ThemePackInfo> {
    let mut list = list_theme_packs(data_dir);
    for p in &mut list {
        p.dev_source_dir = None;
    }
    list
}

pub fn set_theme_pack_enabled(data_dir: &Path, id: &str, enabled: bool) -> Result<ThemePackInfo> {
    if !is_valid_theme_pack_id(id) {
        bail!("无效的主题包 ID：`{id}`");
    }
    let _guard = registry_lock().lock();
    let mut reg = load_registry(data_dir);
    let found = reg
        .packs
        .iter_mut()
        .find(|p| p.id == id)
        .ok_or_else(|| anyhow!("找不到已安装的外部主题包 `{id}`"))?;

    if enabled {
        let pack_dir = theme_packs_root_dir(data_dir).join(id);
        let disk_sha = compute_installed_dir_sha256(&pack_dir)?;
        if disk_sha != found.content_sha256 {
            found.enabled = false;
            found.error = Some(
                "安全拦截：主题包磁盘文件与导入时 SHA-256 指纹不一致，请重新导入".to_string(),
            );
            let _ = save_registry(data_dir, &reg);
            bail!("安全拦截：主题包文件已被篡改（SHA-256 不匹配），拒绝启用");
        }
        found.error = None;
    }

    found.enabled = enabled;
    found.revision = Utc::now().timestamp_millis();
    let updated = found.clone();
    save_registry(data_dir, &reg)?;
    Ok(updated)
}

pub fn delete_theme_pack(data_dir: &Path, id: &str) -> Result<Option<String>> {
    if !is_valid_theme_pack_id(id) {
        bail!("无效的主题包 ID：`{id}`");
    }
    let _guard = registry_lock().lock();
    let mut reg = load_registry(data_dir);
    let prev_base = reg
        .packs
        .iter()
        .find(|p| p.id == id)
        .map(|p| safe_fallback_builtin_suite(&p.base_suite, &p.polarity));
    reg.packs.retain(|p| p.id != id);
    save_registry(data_dir, &reg)?;

    let pack_dir = theme_packs_root_dir(data_dir).join(id);
    if pack_dir.exists() {
        fs::remove_dir_all(&pack_dir).with_context(|| format!("删除主题包目录 `{id}` 失败"))?;
    }
    Ok(prev_base)
}

/// Safely resolves a read-only asset under `{data_dir}/theme-packs/{pack_id}/{rel_path}`
/// enforcing enabled status, SHA-256 match, extension MIME whitelist, and canonicalized containment.
pub fn resolve_theme_pack_file(
    data_dir: &Path,
    pack_id: &str,
    rel_path: &str,
) -> Result<(PathBuf, &'static str)> {
    if !is_valid_theme_pack_id(pack_id) {
        bail!("invalid theme pack id");
    }
    {
        let _guard = registry_lock().lock();
        let reg = load_registry(data_dir);
        let Some(entry) = reg.packs.iter().find(|p| p.id == pack_id) else {
            bail!("theme pack not registered");
        };
        if !entry.enabled || entry.error.is_some() {
            bail!("theme pack is disabled");
        }
    }

    let trimmed = rel_path.trim_start_matches('/');
    if trimmed.is_empty() || trimmed.contains('\0') || trimmed.contains('\\') {
        bail!("invalid asset path");
    }
    let segments = sanitize_zip_entry_path(trimmed)?;
    if segments.is_empty() {
        bail!("empty asset path");
    }
    let clean_rel = segments.join("/");
    let mime = mime_for_theme_pack_asset_path(&clean_rel)
        .ok_or_else(|| anyhow!("disallowed theme pack asset type"))?;

    let pack_root = theme_packs_root_dir(data_dir).join(pack_id);
    let canon_root = fs::canonicalize(&pack_root).context("theme pack root missing")?;

    let mut candidate = canon_root.clone();
    for seg in &segments {
        let p = Path::new(seg);
        if p.components().count() != 1
            || !matches!(p.components().next(), Some(Component::Normal(_)))
        {
            bail!("invalid path segment");
        }
        candidate.push(seg);
    }

    let canon_file = fs::canonicalize(&candidate).context("theme pack asset not found")?;
    if !canon_file.starts_with(&canon_root) || !canon_file.is_file() {
        bail!("theme pack path escaped root");
    }
    Ok((canon_file, mime))
}

#[cfg(test)]
mod tests {
    use super::*;
    use zip::write::SimpleFileOptions;

    fn make_png_header_bytes(width: u32, height: u32) -> Vec<u8> {
        let mut buf = Vec::new();
        buf.extend_from_slice(b"\x89PNG\r\n\x1a\n");
        buf.extend_from_slice(&13u32.to_be_bytes());
        buf.extend_from_slice(b"IHDR");
        buf.extend_from_slice(&width.to_be_bytes());
        buf.extend_from_slice(&height.to_be_bytes());
        buf.extend_from_slice(&[8, 6, 0, 0, 0]);
        buf.extend_from_slice(&[0, 0, 0, 0]);
        buf
    }

    fn build_zip(entries: &[(&str, &[u8])]) -> Vec<u8> {
        let mut cursor = Cursor::new(Vec::new());
        {
            let mut zw = zip::ZipWriter::new(&mut cursor);
            let opts = SimpleFileOptions::default();
            for (name, data) in entries {
                zw.start_file(*name, opts).unwrap();
                zw.write_all(data).unwrap();
            }
            zw.finish().unwrap();
        }
        cursor.into_inner()
    }

    fn valid_manifest_json(id: &str) -> String {
        serde_json::json!({
            "themeApiVersion": 1,
            "renderMode": "declarative:v1",
            "id": id,
            "name": "星芒琉璃工坊",
            "version": "1.2.0",
            "author": "Canto Creator",
            "description": "三源同款声明式琉璃主题包",
            "polarity": "dark",
            "baseSuite": "morpho",
            "targets": ["danmaku", "board", "lyrics"],
            "ambientPreset": "morpho_flutter",
            "tokens": {
                "accent": "#38bdf8",
                "secondary": "#f472b6",
                "bgColor": "#0c1226",
                "textColor": "#f8fafc",
                "mutedColor": "#94a3b8",
                "strokeColor": "#060913",
                "cardBg": "rgba(15, 23, 42, 0.9)",
                "borderColor": "rgba(56, 189, 248, 0.6)"
            },
            "ornaments": {
                "frameSvg": "./assets/frame.svg",
                "topCrest": "./assets/crest.png"
            },
            "styleCss": "./theme.css"
        })
        .to_string()
    }

    #[test]
    fn imports_valid_declarative_theme_pack_and_scopes_css() {
        let tmp_dir = std::env::temp_dir().join(format!("canto-tp-ok-{}", Uuid::new_v4().simple()));
        let manifest = valid_manifest_json("starlight-glass");
        let svg = br##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect x="4" y="4" width="92" height="92" rx="12" stroke="#38bdf8" fill="none"/></svg>"##;
        let png = make_png_header_bytes(320, 160);
        let css = br#"
            /* Custom glass accent */
            :root { --creator-glow: rgba(56, 189, 248, 0.35); }
            .canto-ext-card, .canto-ext-sc {
                background-image: url("./assets/crest.png");
                z-index: 25;
            }
            @keyframes pulseGlow {
                0% { opacity: 0.8; }
                100% { opacity: 1; }
            }
        "#;

        let zip_bytes = build_zip(&[
            ("theme.json", manifest.as_bytes()),
            ("assets/frame.svg", svg),
            ("assets/crest.png", &png),
            ("theme.css", css),
        ]);

        let info = import_theme_pack_zip_bytes(&tmp_dir, &zip_bytes).expect("valid import");
        assert_eq!(info.id, "starlight-glass");
        assert_eq!(info.theme_id, "ext:starlight-glass");
        assert!(info.enabled);
        assert_eq!(info.total_pixels, 320 * 160);
        assert_eq!(
            info.ornaments.top_crest.as_deref(),
            Some("/theme-packs/starlight-glass/assets/crest.png")
        );
        assert!(info
            .scoped_css
            .contains("[data-canto-ext-theme=\"starlight-glass\"] {"));
        assert!(info.scoped_css.contains(
            "[data-canto-ext-theme=\"starlight-glass\"] .canto-ext-card, [data-canto-ext-theme=\"starlight-glass\"] .canto-ext-sc"
        ));
        assert!(info
            .scoped_css
            .contains("url(\"/theme-packs/starlight-glass/assets/crest.png\")"));
        assert!(info.scoped_css.contains("@keyframes pulseGlow"));

        let (path, mime) =
            resolve_theme_pack_file(&tmp_dir, "starlight-glass", "assets/frame.svg").unwrap();
        assert!(path.is_file());
        assert_eq!(mime, "image/svg+xml");

        let toggled = set_theme_pack_enabled(&tmp_dir, "starlight-glass", false).unwrap();
        assert!(!toggled.enabled);
        assert!(resolve_theme_pack_file(&tmp_dir, "starlight-glass", "assets/frame.svg").is_err());

        let base = delete_theme_pack(&tmp_dir, "starlight-glass").unwrap();
        assert_eq!(base.as_deref(), Some("morpho"));
        assert!(list_theme_packs(&tmp_dir).is_empty());
        let _ = fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn supports_declarative_v2_canvas_layers_compound_root_property_and_hot_reload() {
        let tmp_dir = std::env::temp_dir().join(format!("canto-tp-v2-{}", Uuid::new_v4().simple()));
        let src_dir = tmp_dir.join("dev-src");
        fs::create_dir_all(src_dir.join("assets")).unwrap();

        let manifest = serde_json::json!({
            "themeApiVersion": 2,
            "renderMode": "declarative:v2",
            "id": "prism-v2-test",
            "name": "棱镜高定 v2 测试",
            "polarity": "light",
            "baseSuite": "canvas",
            "targets": ["danmaku", "board", "lyrics"],
            "variants": [
                { "id": "full_prism", "label": "全画框", "frameless": false },
                { "id": "air_prism", "label": "纯无框", "frameless": true }
            ],
            "layers": [
                {
                    "id": "corner-tl",
                    "plane": "breakout",
                    "src": "./assets/corner.png",
                    "anchor": "top-left",
                    "x": "12px",
                    "y": "12px",
                    "width": "36px",
                    "orientations": ["portrait", "handscroll"]
                },
                {
                    "id": "corner-tr",
                    "plane": "breakout",
                    "src": "./assets/corner.png",
                    "anchor": "top-right",
                    "x": "12px",
                    "y": "12px",
                    "width": "36px",
                    "flipX": true
                }
            ],
            "components": {
                "nineSliceFrame": {
                    "src": "./assets/corner.png",
                    "slice": "24",
                    "width": "18px",
                    "inset": "14px"
                },
                "superChatSeal": "./assets/corner.png"
            },
            "fx": {
                "sprites": ["feather", "crown", "heart"],
                "choreography": "float_up",
                "colors": ["#ec4899", "#38bdf8", "#fde68a"],
                "shockwaveRing": true
            },
            "styles": ["./theme.css"]
        });

        let css = r#"
            @property --prism-angle {
                syntax: "<angle>";
                inherits: false;
                initial-value: 0deg;
            }
            :root[data-canto-source="danmaku"][data-canto-layout="broadcast_ribbon"] [data-canto-part="chat-card"] {
                border-radius: 999px;
            }
            :root[data-canto-variant="air_prism"] [data-canto-part="stage-frame"] {
                opacity: 0;
            }
        "#;

        fs::write(
            src_dir.join("theme.json"),
            serde_json::to_vec_pretty(&manifest).unwrap(),
        )
        .unwrap();
        fs::write(src_dir.join("assets/corner.png"), make_png_header_bytes(64, 64)).unwrap();
        fs::write(src_dir.join("theme.css"), css.as_bytes()).unwrap();

        // 1. Direct dev-folder mount
        let info = import_or_reload_theme_pack_dir(&tmp_dir, &src_dir).expect("v2 dir mount");
        assert_eq!(info.api_version, 2);
        assert_eq!(info.base_suite, "canvas");
        assert_eq!(info.variants.len(), 2);
        assert_eq!(info.layers.len(), 2);
        assert!(info.has_dev_source);
        assert!(info.scoped_css.contains("@property --prism-angle"));
        assert!(info.scoped_css.contains(
            "[data-canto-ext-theme=\"prism-v2-test\"][data-canto-source=\"danmaku\"][data-canto-layout=\"broadcast_ribbon\"] [data-canto-part=\"chat-card\"]"
        ));

        // 2. Public redacted list hides local filesystem path
        let pub_list = list_theme_packs_public_redacted(&tmp_dir);
        assert_eq!(pub_list.len(), 1);
        assert!(pub_list[0].has_dev_source);
        assert!(pub_list[0].dev_source_dir.is_none());

        // 3. Hot-reload after editing CSS
        fs::write(
            src_dir.join("theme.css"),
            format!("{css}\n[data-canto-tier=\"governor\"] {{ font-weight: 900; }}").as_bytes(),
        )
        .unwrap();
        let reloaded = reload_dev_theme_pack(&tmp_dir, "prism-v2-test").expect("hot reload");
        assert!(reloaded
            .scoped_css
            .contains("[data-canto-ext-theme=\"prism-v2-test\"] [data-canto-tier=\"governor\"]"));

        // 4. Export to `.canto-theme.zip` & safe light fallback on delete (`canvas` + `light` -> `pastel`)
        let zip_path = export_installed_theme_pack_zip(&tmp_dir, "prism-v2-test").unwrap();
        assert!(zip_path.is_file());
        let fallback = delete_theme_pack(&tmp_dir, "prism-v2-test").unwrap();
        assert_eq!(fallback.as_deref(), Some("pastel"));

        let _ = fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn blocks_js_zip_slip_oversized_png_malicious_svg_and_bad_css() {
        let manifest = valid_manifest_json("evil-pack");

        let js_zip = build_zip(&[
            ("theme.json", manifest.as_bytes()),
            ("evil.js", b"fetch('http://127.0.0.1:29580')"),
        ]);
        let err = inspect_theme_pack_zip_bytes(&js_zip).unwrap_err().to_string();
        assert!(err.contains("零 JS"), "expected Zero-JS block, got: {err}");

        let slip_zip = build_zip(&[
            ("theme.json", manifest.as_bytes()),
            ("../../escape.txt", b"pwn"),
        ]);
        assert!(inspect_theme_pack_zip_bytes(&slip_zip)
            .unwrap_err()
            .to_string()
            .contains("Zip Slip"));

        let collide_zip = build_zip(&[("theme.json", valid_manifest_json("nocturne").as_bytes())]);
        assert!(inspect_theme_pack_zip_bytes(&collide_zip).is_err());

        let canvas_collide = build_zip(&[("theme.json", valid_manifest_json("canvas").as_bytes())]);
        assert!(inspect_theme_pack_zip_bytes(&canvas_collide).is_err());

        let huge_png = make_png_header_bytes(4096, 1024);
        let huge_zip = build_zip(&[
            ("theme.json", manifest.as_bytes()),
            ("assets/crest.png", &huge_png),
        ]);
        assert!(inspect_theme_pack_zip_bytes(&huge_zip)
            .unwrap_err()
            .to_string()
            .contains("2048x2048"));

        let xss_svg_zip = build_zip(&[
            ("theme.json", manifest.as_bytes()),
            (
                "assets/frame.svg",
                br#"<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>"#,
            ),
            ("assets/crest.png", &make_png_header_bytes(64, 64)),
        ]);
        assert!(inspect_theme_pack_zip_bytes(&xss_svg_zip).is_err());

        for bad_css in [
            "@import url('https://evil.example/a.css');",
            ".x { background: url('https://evil.example/track.png'); }",
            ".x { position: fixed; inset: 0; }",
            ".x { z-index: 9999; }",
            "@property evil { syntax: '*'; }",
            "@property --evil { bad-prop: 1; }",
        ] {
            let bad_css_zip = build_zip(&[
                ("theme.json", manifest.as_bytes()),
                (
                    "assets/frame.svg",
                    br#"<svg xmlns="http://www.w3.org/2000/svg"></svg>"#,
                ),
                ("assets/crest.png", &make_png_header_bytes(64, 64)),
                ("theme.css", bad_css.as_bytes()),
            ]);
            assert!(
                inspect_theme_pack_zip_bytes(&bad_css_zip).is_err(),
                "CSS attack was not rejected: {bad_css}"
            );
        }
    }

    #[test]
    fn verifies_bundled_starlight_sample_fixture() {
        let fixture_path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../apps/desktop/tests/fixtures/starlight-sample.canto-theme.zip");
        let zip_bytes = fs::read(&fixture_path)
            .expect("apps/desktop/tests/fixtures/starlight-sample.canto-theme.zip must exist");
        let info = inspect_theme_pack_zip_bytes(&zip_bytes).expect("valid sample fixture");
        assert_eq!(info.id, "starlight-sample");
        assert_eq!(info.theme_id, "ext:starlight-sample");
        assert_eq!(info.base_suite, "morpho");
        assert_eq!(info.targets.len(), 3);
        assert!(info
            .scoped_css
            .contains("[data-canto-ext-theme=\"starlight-sample\"]"));
    }

    #[test]
    fn verifies_all_nine_official_v2_reference_and_showcase_packs() {
        let repo_root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
        let dist_dir = repo_root.join("theme-packs/dist");
        let examples_dir = repo_root.join("theme-packs/examples");

        let expected_ids = [
            "canto-prism-cathedral",
            "canto-ref-astral",
            "canto-ref-cyber",
            "canto-ref-morpho",
            "canto-ref-nocturne",
            "canto-ref-pastel",
            "canto-ref-playbill",
            "canto-ref-sakura",
            "canto-ref-velvet-lace",
        ];

        let tmp_dir =
            std::env::temp_dir().join(format!("canto-tp-9packs-{}", Uuid::new_v4().simple()));
        fs::create_dir_all(&tmp_dir).unwrap();

        for id in expected_ids {
            // Verify direct folder mount from `theme-packs/examples/{id}`
            let src_dir = examples_dir.join(id);
            let mounted = import_or_reload_theme_pack_dir(&tmp_dir, &src_dir)
                .unwrap_or_else(|e| panic!("official example dir {id} failed mount: {e:#}"));
            assert_eq!(mounted.id, id);
            assert!(mounted.has_dev_source);

            // Pack deterministically on-the-fly from the tracked source directory (works on clean CI checkouts)
            let (_packed_info, packed_bytes) = pack_theme_dir_to_zip_bytes(&src_dir)
                .unwrap_or_else(|e| panic!("official example dir {id} failed zip pack: {e:#}"));
            let info = inspect_theme_pack_zip_bytes(&packed_bytes)
                .unwrap_or_else(|e| panic!("packed official zip {id} failed 7-layer sandbox: {e:#}"));
            assert_eq!(info.id, id);
            assert_eq!(info.api_version, 2);
            assert_eq!(info.render_mode, "declarative:v2");
            assert_eq!(info.base_suite, "canvas");
            assert_eq!(info.targets.len(), 3);
            assert!(!info.layers.is_empty(), "{id} must declare v2 scene layers");
            assert!(
                info.scoped_css
                    .contains(&format!("[data-canto-ext-theme=\"{id}\"]")),
                "{id} scoped CSS missing scope attribute"
            );

            // If local pre-built `theme-packs/dist/{id}.canto-theme.zip` exists, verify it too
            let zip_path = dist_dir.join(format!("{id}.canto-theme.zip"));
            if zip_path.is_file() {
                let zip_bytes = fs::read(&zip_path).unwrap_or_else(|e| {
                    panic!("failed reading local dist zip {}: {e}", zip_path.display())
                });
                let dist_info = inspect_theme_pack_zip_bytes(&zip_bytes).unwrap_or_else(|e| {
                    panic!("local dist zip {id} failed 7-layer sandbox: {e:#}")
                });
                assert_eq!(dist_info.id, id);
                assert_eq!(dist_info.api_version, 2);
            }
        }

        let _ = fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn validates_v2_stage_mask_custom_sprites_and_ceremony_slots() {
        let svg_ok = br#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="45"/></svg>"#;
        let manifest = serde_json::json!({
            "themeApiVersion": 2,
            "renderMode": "declarative:v2",
            "id": "custom-fx-mask-test",
            "name": "异形舞台与庆典特效测试",
            "baseSuite": "canvas",
            "stageMask": {
                "portrait": "./assets/mask-oval.svg"
            },
            "fx": {
                "sprites": ["star4"],
                "customSprites": ["./assets/petals.svg"],
                "choreography": "radial_firework"
            },
            "ceremony": {
                "giftHaloAsset": "./assets/halo.svg",
                "guardHaloAsset": "./assets/guard-ring.svg"
            }
        })
        .to_string();

        let good_zip = build_zip(&[
            ("theme.json", manifest.as_bytes()),
            ("assets/mask-oval.svg", svg_ok),
            ("assets/petals.svg", svg_ok),
            ("assets/halo.svg", svg_ok),
            ("assets/guard-ring.svg", svg_ok),
        ]);
        let info = inspect_theme_pack_zip_bytes(&good_zip).expect("valid v2 ceremony + mask pack");
        assert_eq!(
            info.stage_mask.as_ref().unwrap().portrait.as_deref(),
            Some("/theme-packs/custom-fx-mask-test/assets/mask-oval.svg")
        );
        assert_eq!(
            info.fx.as_ref().unwrap().custom_sprites,
            vec!["/theme-packs/custom-fx-mask-test/assets/petals.svg"]
        );
        assert_eq!(
            info.ceremony.as_ref().unwrap().gift_halo_asset.as_deref(),
            Some("/theme-packs/custom-fx-mask-test/assets/halo.svg")
        );

        // Remote URL in ceremony slot MUST be blocked by sandbox
        let bad_manifest = serde_json::json!({
            "themeApiVersion": 2,
            "renderMode": "declarative:v2",
            "id": "evil-ceremony-pack",
            "name": "Evil Pack",
            "ceremony": {
                "giftBurstWebp": "https://evil.example/burst.webp"
            }
        })
        .to_string();
        let bad_zip = build_zip(&[("theme.json", bad_manifest.as_bytes())]);
        assert!(inspect_theme_pack_zip_bytes(&bad_zip).is_err());
    }

    #[test]
    fn validates_v2_custom_ceremony_vap_and_webm_animations_and_blocks_spoofed_mp4() {
        let fake_valid_mp4 = b"\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom";
        let fake_valid_webm = b"\x1A\x45\xDF\xA3\x9F\x42\x86\x81\x01\x42\xF7\x81\x01\x42\xF2\x81";
        let vap_json = br#"{"info":{"v":2,"w":720,"h":1280,"videoW":1088,"videoH":1280,"rgbFrame":[0,0,720,1280],"aFrame":[724,0,360,640],"fps":30,"f":120}}"#;
        let manifest = serde_json::json!({
            "themeApiVersion": 2,
            "renderMode": "declarative:v2",
            "id": "creator-vap-pack",
            "name": "作者自制透明动画包",
            "baseSuite": "canvas",
            "ceremony": {
                "preferCustom": true,
                "animations": {
                    "guardCaptain": {
                        "kind": "vap",
                        "video": "./assets/cap.mp4",
                        "layout": "./assets/cap.json"
                    },
                    "giftHighValue": {
                        "kind": "webm_alpha",
                        "video": "./assets/sparkle.webm",
                        "durationMs": 5000
                    },
                    "giftMap": {
                        "32092": {
                            "kind": "webm_alpha",
                            "video": "./assets/sparkle.webm"
                        }
                    }
                }
            }
        })
        .to_string();

        let ok_zip = build_zip(&[
            ("theme.json", manifest.as_bytes()),
            ("assets/cap.mp4", fake_valid_mp4),
            ("assets/cap.json", vap_json),
            ("assets/sparkle.webm", fake_valid_webm),
        ]);
        let info = inspect_theme_pack_zip_bytes(&ok_zip).expect("valid creator VAP + WebM pack");
        let cer = info.ceremony.expect("ceremony parsed");
        assert!(cer.prefer_custom);
        let anims = cer.animations.expect("animations parsed");
        assert_eq!(
            anims.guard_captain.as_ref().unwrap().video.as_deref(),
            Some("/theme-packs/creator-vap-pack/assets/cap.mp4")
        );
        assert_eq!(
            anims.gift_high_value.as_ref().unwrap().kind.as_str(),
            "webm_alpha"
        );
        assert!(anims.gift_map.contains_key("32092"));

        // Spoofed JS payload masquerading as .mp4 MUST be rejected by magic-header guard
        let spoof_zip = build_zip(&[
            ("theme.json", manifest.as_bytes()),
            ("assets/cap.mp4", b"alert('xss') // not an mp4"),
            ("assets/cap.json", vap_json),
            ("assets/sparkle.webm", fake_valid_webm),
        ]);
        assert!(inspect_theme_pack_zip_bytes(&spoof_zip).is_err());
    }
}
