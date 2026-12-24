use serde::{Deserialize, Serialize};

/// Alpha blending convention written into the Spout2 DX11 shared texture.
///
/// Spout2's `SharedTextureInfo` has no alpha-mode metadata field, so the sender
/// and receiver must agree on the blending convention:
/// - `Straight`: shader-unpremultiplied `rgb / max(a, 1e-4)` for sRGB/Gamma receivers
///   using standard `SrcAlpha / InvSrcAlpha` blending (e.g. OBS `Default`, VTube Studio).
/// - `Premultiplied`: WGC / DirectComposition native premultiplied output (no unpremultiply;
///   also physically lossless for additive GPU bloom halos in premultiplied mixers).
/// - `UnityBlendCompat`: perceptual straight-sRGB alpha/RGB approximation for Unity Linear
///   color-space receivers using `SrcAlpha / InvSrcAlpha` (verified on Shoost v0.17.2,
///   where `PlayerSettings.m_ActiveColorSpace == 1` Linear makes semi-transparent dark cards
///   appear washed-out and semi-transparent bright text edges appear bloated).
///   Opaque (`a >= 0.9999`) and transparent (`a <= 1e-4`) pixels pass through bit-identically.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum SpoutAlphaMode {
    #[default]
    Straight,
    Premultiplied,
    UnityBlendCompat,
}

impl SpoutAlphaMode {
    /// Constant-buffer integer encoding shared across all HLSL output pixel shaders:
    /// `0 = Straight`, `1 = Premultiplied`, `2 = UnityBlendCompat`.
    pub const fn to_shader_mode(self) -> u32 {
        match self {
            Self::Straight => 0,
            Self::Premultiplied => 1,
            Self::UnityBlendCompat => 2,
        }
    }
}

/// Hardware DXGI GPU adapter descriptor including its stable 64-bit LUID.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct GpuAdapterInfo {
    pub name: String,
    /// Packed 64-bit LUID: `((HighPart as u64) << 32) | (LowPart as u64)`.
    pub luid: u64,
    /// Human-readable hex LUID (`XXXXXXXX:XXXXXXXX`) for diagnostics UI.
    pub luid_hex: String,
    pub dedicated_vram_mb: u64,
    pub vendor_id: u32,
    pub device_id: u32,
    pub is_high_performance_default: bool,
}

impl GpuAdapterInfo {
    pub fn format_luid(high: i32, low: u32) -> (u64, String) {
        let packed = (((high as u32) as u64) << 32) | (low as u64);
        let hex = format!("{:08X}:{:08X}", high as u32, low);
        (packed, hex)
    }
}

/// Policy controlling Spout2.007 `_Count_Semaphore` creation & signaling.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum FrameCountPolicy {
    /// Follow official `SpoutFrameCount.cpp`: read `HKCU\Software\Leading Edge\Spout\Framecount`.
    /// Only creates/increments `<SenderName>_Count_Semaphore` when value == 1.
    #[default]
    FromRegistry,
    /// Force semaphore creation & signaling (primarily for deterministic unit testing).
    ForceEnabled,
    /// Force semaphore disabled (primarily for deterministic unit testing).
    ForceDisabled,
}

/// Diagnostic snapshot of an active Spout2 sender registered on the machine.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ExternalSpoutSenderInfo {
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub format: u32,
    pub share_handle_hex: String,
    pub description: String,
    pub partner_id: u32,
    /// Adapter LUID on which `OpenSharedResource` succeeded, if probed.
    pub adapter_luid: Option<u64>,
    pub adapter_name: Option<String>,
    /// True when this sender's texture could be opened on Canto's currently active D3D11 device.
    pub compatible_with_active_gpu: Option<bool>,
    /// Human-readable reason if probing failed (e.g. cross-GPU mismatch or UAC error).
    pub probe_error: Option<String>,
}

/// Parameters for the HLSL calibration test frame shader.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct CalibrationParams {
    pub alpha_mode: SpoutAlphaMode,
    pub flip_y: bool,
    pub gamma: f32,
    pub time_secs: f32,
}

impl Default for CalibrationParams {
    fn default() -> Self {
        Self {
            alpha_mode: SpoutAlphaMode::Straight,
            flip_y: false,
            gamma: 1.0,
            time_secs: 0.0,
        }
    }
}

/// Parameters for the GPU-resident HLSL Post-FX shader pass.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct PostFxParams {
    pub alpha_mode: SpoutAlphaMode,
    pub flip_y: bool,
    pub gamma: f32,
    pub saturation: f32,
    pub brightness: f32,
    pub opacity: f32,
    pub edge_feather: f32,
    #[serde(default)]
    pub bloom_intensity: f32,
    #[serde(default = "default_bloom_threshold")]
    pub bloom_threshold: f32,
    #[serde(default)]
    pub bass_chromatic: f32,
}

fn default_bloom_threshold() -> f32 {
    0.65
}

impl Default for PostFxParams {
    fn default() -> Self {
        Self {
            alpha_mode: SpoutAlphaMode::Straight,
            flip_y: false,
            gamma: 1.0,
            saturation: 1.0,
            brightness: 1.0,
            opacity: 1.0,
            edge_feather: 0.0,
            bloom_intensity: 0.0,
            bloom_threshold: default_bloom_threshold(),
            bass_chromatic: 0.0,
        }
    }
}

impl PostFxParams {
    /// True when no color grading, alpha unpremultiplication, flip, feather, bloom, or
    /// chromatic aberration is needed — allowing a pure GPU DMA copy fast-path.
    pub fn is_premultiplied_identity(&self) -> bool {
        self.alpha_mode == SpoutAlphaMode::Premultiplied
            && !self.flip_y
            && (self.gamma - 1.0).abs() <= 1e-4
            && (self.saturation - 1.0).abs() <= 1e-4
            && (self.brightness - 1.0).abs() <= 1e-4
            && (self.opacity - 1.0).abs() <= 1e-4
            && self.edge_feather.abs() <= 1e-4
            && self.bloom_intensity.abs() <= 1e-4
            && self.bass_chromatic.abs() <= 1e-4
    }

    /// True when the multi-pass Bloom or Bass RGB Split shader paths are required.
    pub fn requires_multipass_fx(&self) -> bool {
        (self.bloom_intensity.is_finite() && self.bloom_intensity > 1e-4)
            || (self.bass_chromatic.is_finite() && self.bass_chromatic > 1e-4)
    }
}

/// Effect PV Spout2 channel split mode.
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SpoutEffectLayerMode {
    #[default]
    Full,
    SplitBgFg,
}

/// Pure-GPU `Canto - Stage Light` shader field style.
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SpoutStageLightStyle {
    #[default]
    Aurora,
    StageRim,
    PulseWash,
}

/// How `Canto - Stage` (`stage_composite`) incorporates Folia Effect PV:
/// - `Full`: single-source `Canto - Stage`.
/// - `FgOnly`: VTuber 2-Layer Sandwich (`Canto - Stage BG` behind avatar + `Canto - Stage` in front).
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CompositeEffectLayerMode {
    #[default]
    Full,
    FgOnly,
}

/// Depth plane for a component inside VTuber 2-Layer Sandwich (`Canto - Stage BG` vs `Canto - Stage`).
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CompositePlane {
    Back,
    #[default]
    Front,
}

/// Optional live automation rule for shifting stage lyrics between Front (singing) and Back (BGM playback).
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CompositeLyricAutoPlaneRule {
    #[default]
    Manual,
    SingingSourceFront,
    QueueFrontIdleBack,
}

fn default_plane_back() -> CompositePlane {
    CompositePlane::Back
}

fn default_plane_front() -> CompositePlane {
    CompositePlane::Front
}

/// Per-component Back (behind avatar) vs Front (in front of avatar) plane routing.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default)]
pub struct CompositePlaneAssignments {
    #[serde(default = "default_plane_back")]
    pub effect_bg: CompositePlane,
    #[serde(default = "default_plane_front")]
    pub effect_lyrics: CompositePlane,
    #[serde(default = "default_plane_back")]
    pub stage_light: CompositePlane,
    #[serde(default = "default_plane_front")]
    pub board: CompositePlane,
    #[serde(default = "default_plane_front")]
    pub lyrics: CompositePlane,
    #[serde(default = "default_plane_front")]
    pub spectrum: CompositePlane,
    #[serde(default = "default_plane_front")]
    pub video: CompositePlane,
    #[serde(default = "default_plane_front")]
    pub danmaku: CompositePlane,
}

impl Default for CompositePlaneAssignments {
    fn default() -> Self {
        Self {
            effect_bg: CompositePlane::Back,
            effect_lyrics: CompositePlane::Front,
            stage_light: CompositePlane::Back,
            board: CompositePlane::Front,
            lyrics: CompositePlane::Front,
            spectrum: CompositePlane::Front,
            video: CompositePlane::Front,
            danmaku: CompositePlane::Front,
        }
    }
}

/// Normalized center-point placement for one widget inside `Canto - Stage`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CompositeWidgetPlacement {
    pub x: f32,
    pub y: f32,
    pub scale: f32,
    #[serde(default = "default_one_f32")]
    pub opacity: f32,
    pub z_index: i32,
}

fn default_one_f32() -> f32 {
    1.0
}

fn default_true() -> bool {
    true
}

impl CompositeWidgetPlacement {
    pub fn new(x: f32, y: f32, scale: f32, opacity: f32, z_index: i32) -> Self {
        Self {
            x,
            y,
            scale,
            opacity,
            z_index,
        }
    }
}

fn default_composite_danmaku_landscape() -> CompositeWidgetPlacement {
    CompositeWidgetPlacement::new(0.15, 0.50, 0.90, 1.0, 35)
}

/// Complete independent widget layout set (maintained separately for landscape and portrait canvases).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CompositeLayoutSet {
    pub board: CompositeWidgetPlacement,
    pub lyrics: CompositeWidgetPlacement,
    pub spectrum: CompositeWidgetPlacement,
    pub video: CompositeWidgetPlacement,
    #[serde(default = "default_composite_danmaku_landscape")]
    pub danmaku: CompositeWidgetPlacement,
    #[serde(default = "default_true")]
    pub video_fullscreen: bool,
}

impl CompositeLayoutSet {
    pub fn default_landscape() -> Self {
        Self {
            board: CompositeWidgetPlacement::new(0.84, 0.24, 0.85, 1.0, 40),
            lyrics: CompositeWidgetPlacement::new(0.50, 0.78, 1.0, 1.0, 25),
            spectrum: CompositeWidgetPlacement::new(0.22, 0.90, 0.72, 1.0, 30),
            video: CompositeWidgetPlacement::new(0.50, 0.50, 1.0, 1.0, 10),
            danmaku: default_composite_danmaku_landscape(),
            video_fullscreen: true,
        }
    }

    pub fn default_portrait() -> Self {
        Self {
            board: CompositeWidgetPlacement::new(0.50, 0.16, 0.82, 1.0, 40),
            lyrics: CompositeWidgetPlacement::new(0.50, 0.76, 0.92, 1.0, 25),
            spectrum: CompositeWidgetPlacement::new(0.50, 0.88, 0.78, 1.0, 30),
            video: CompositeWidgetPlacement::new(0.50, 0.46, 0.92, 1.0, 10),
            danmaku: CompositeWidgetPlacement::new(0.50, 0.56, 0.88, 1.0, 35),
            video_fullscreen: false,
        }
    }
}

/// Layer composition toggles & free-layout placements for single-channel `Canto - Stage`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SpoutCompositeConfig {
    pub include_effect: bool,
    #[serde(default)]
    pub include_effect_bg: Option<bool>,
    #[serde(default)]
    pub include_effect_lyrics: Option<bool>,
    #[serde(default)]
    pub effect_layer_mode: CompositeEffectLayerMode,
    #[serde(default)]
    pub plane_assignments: CompositePlaneAssignments,
    #[serde(default)]
    pub lyric_auto_plane_rule: CompositeLyricAutoPlaneRule,
    #[serde(default)]
    pub include_stage_light: bool,
    pub include_lyrics: bool,
    #[serde(default)]
    pub allow_lyrics_with_effect: bool,
    pub include_board: bool,
    pub include_spectrum: bool,
    pub include_video: bool,
    #[serde(default)]
    pub include_danmaku: bool,
    #[serde(default = "default_true")]
    pub clamp_to_safe_bounds: bool,
    pub board_corner: String,
    pub board_scale: f32,
    #[serde(default)]
    pub landscape_layout: Option<CompositeLayoutSet>,
    #[serde(default)]
    pub portrait_layout: Option<CompositeLayoutSet>,
}

impl Default for SpoutCompositeConfig {
    fn default() -> Self {
        Self {
            include_effect: true,
            include_effect_bg: None,
            include_effect_lyrics: None,
            effect_layer_mode: CompositeEffectLayerMode::Full,
            plane_assignments: CompositePlaneAssignments::default(),
            lyric_auto_plane_rule: CompositeLyricAutoPlaneRule::Manual,
            include_stage_light: false,
            include_lyrics: true,
            allow_lyrics_with_effect: false,
            include_board: true,
            include_spectrum: true,
            include_video: true,
            include_danmaku: false,
            clamp_to_safe_bounds: true,
            board_corner: "top_right".to_string(),
            board_scale: 0.85,
            landscape_layout: Some(CompositeLayoutSet::default_landscape()),
            portrait_layout: Some(CompositeLayoutSet::default_portrait()),
        }
    }
}

impl SpoutCompositeConfig {
    pub fn effective_include_effect_bg(&self) -> bool {
        self.include_effect_bg.unwrap_or(self.include_effect)
    }

    pub fn effective_include_effect_lyrics(&self) -> bool {
        self.include_effect_lyrics.unwrap_or(self.include_effect)
    }

    /// Return the active layout set for a canvas of size `(width, height)`.
    pub fn active_layout_for_size(&self, width: u32, height: u32) -> CompositeLayoutSet {
        let aspect = (width.max(1) as f32) / (height.max(1) as f32);
        if aspect < 0.85 {
            self.portrait_layout
                .clone()
                .unwrap_or_else(CompositeLayoutSet::default_portrait)
        } else {
            self.landscape_layout
                .clone()
                .unwrap_or_else(CompositeLayoutSet::default_landscape)
        }
    }
}

/// Compute canonical aspect-preserving destination rect `[x, y, w, h]` in normalized `[0..1]`
/// canvas space for a GPU underlay (e.g. `Canto - Video` PiP or fullscreen inside `Canto - Stage`).
/// Matches `StageCompositeView.tsx`'s exact PiP bounding formula for 100% 3-way visual parity.
pub fn compute_aspect_fit_dst_rect(
    canvas_w: u32,
    canvas_h: u32,
    src_w: u32,
    src_h: u32,
    placement: &CompositeWidgetPlacement,
    fullscreen: bool,
    clamp_to_safe_bounds: bool,
) -> [f32; 4] {
    let cw = canvas_w.max(1) as f32;
    let ch = canvas_h.max(1) as f32;
    let sw = src_w.max(1) as f32;
    let sh = src_h.max(1) as f32;
    let src_aspect = (sw / sh).clamp(0.1, 10.0);

    if fullscreen {
        let canvas_aspect = cw / ch;
        let (norm_w, norm_h) = if src_aspect > canvas_aspect {
            (1.0, (canvas_aspect / src_aspect).clamp(0.05, 1.0))
        } else {
            ((src_aspect / canvas_aspect).clamp(0.05, 1.0), 1.0)
        };
        return [(1.0 - norm_w) * 0.5, (1.0 - norm_h) * 0.5, norm_w, norm_h];
    }

    let scale = if placement.scale.is_finite() {
        placement.scale.clamp(0.3, 2.0)
    } else {
        1.0
    };
    let fit_w = if cw >= ch { 0.56 * cw } else { 0.92 * cw };
    let fit_h = 0.56 * ch;
    let mut box_w = (fit_w * scale).min(fit_h * scale * src_aspect);
    let mut box_h = box_w / src_aspect;

    // Never exceed canvas dimensions while keeping exact source aspect ratio
    if box_w > cw {
        box_w = cw;
        box_h = box_w / src_aspect;
    }
    if box_h > ch {
        box_h = ch;
        box_w = box_h * src_aspect;
    }

    let norm_w = (box_w / cw).clamp(0.05, 1.0);
    let norm_h = (box_h / ch).clamp(0.05, 1.0);
    let cx = if placement.x.is_finite() {
        placement.x.clamp(0.0, 1.0)
    } else {
        0.5
    };
    let cy = if placement.y.is_finite() {
        placement.y.clamp(0.0, 1.0)
    } else {
        0.5
    };

    let mut left = cx - norm_w * 0.5;
    let mut top = cy - norm_h * 0.5;
    if clamp_to_safe_bounds {
        left = left.clamp(0.0, (1.0 - norm_w).max(0.0));
        top = top.clamp(0.0, (1.0 - norm_h).max(0.0));
    }
    [left, top, norm_w, norm_h]
}

/// Per-channel runtime configuration consumed by `SpoutManager`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SpoutChannelRuntimeConfig {
    pub enabled: bool,
    pub sender_name: String,
    pub width: u32,
    pub height: u32,
    pub target_fps: u32,
    pub source_route: String,
    pub test_pattern: bool,
    pub demo_when_idle: bool,
    pub fx: PostFxParams,
}

impl SpoutChannelRuntimeConfig {
    pub fn preset(sender_name: &str, width: u32, height: u32, enabled: bool) -> Self {
        Self {
            enabled,
            sender_name: sender_name.to_string(),
            width,
            height,
            target_fps: 60,
            source_route: "auto".to_string(),
            test_pattern: false,
            demo_when_idle: false,
            fx: PostFxParams::default(),
        }
    }
}

/// Complete runtime configuration consumed by `SpoutManager::apply_config`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SpoutRuntimeConfig {
    pub master_enabled: bool,
    pub gpu_adapter_luid: Option<u64>,
    pub gpu_adapter_name: Option<String>,
    pub effect_layer_mode: SpoutEffectLayerMode,
    pub stage_light_style: SpoutStageLightStyle,
    pub composite_options: SpoutCompositeConfig,
    pub stage_composite: SpoutChannelRuntimeConfig,
    pub board: SpoutChannelRuntimeConfig,
    pub video: SpoutChannelRuntimeConfig,
    pub lyrics: SpoutChannelRuntimeConfig,
    pub spectrum: SpoutChannelRuntimeConfig,
    pub effect: SpoutChannelRuntimeConfig,
    pub stage_light: SpoutChannelRuntimeConfig,
    #[serde(default = "default_runtime_danmaku")]
    pub danmaku: SpoutChannelRuntimeConfig,
}

fn default_runtime_danmaku() -> SpoutChannelRuntimeConfig {
    SpoutChannelRuntimeConfig::preset("Canto - Danmaku", 960, 1440, false)
}

impl Default for SpoutRuntimeConfig {
    fn default() -> Self {
        Self {
            master_enabled: false,
            gpu_adapter_luid: None,
            gpu_adapter_name: None,
            effect_layer_mode: SpoutEffectLayerMode::Full,
            stage_light_style: SpoutStageLightStyle::Aurora,
            composite_options: SpoutCompositeConfig::default(),
            stage_composite: SpoutChannelRuntimeConfig::preset("Canto - Stage", 1920, 1080, true),
            board: SpoutChannelRuntimeConfig::preset("Canto - Board", 960, 960, false),
            video: SpoutChannelRuntimeConfig::preset("Canto - Video", 1920, 1080, false),
            lyrics: SpoutChannelRuntimeConfig::preset("Canto - Lyrics", 1920, 480, false),
            spectrum: SpoutChannelRuntimeConfig::preset("Canto - Spectrum", 1920, 360, false),
            effect: SpoutChannelRuntimeConfig::preset("Canto - Effect", 1920, 1080, false),
            stage_light: SpoutChannelRuntimeConfig::preset("Canto - Stage Light", 1920, 1080, false),
            danmaku: default_runtime_danmaku(),
        }
    }
}

impl SpoutRuntimeConfig {
    pub fn any_channel_enabled(&self) -> bool {
        self.stage_composite.enabled
            || self.board.enabled
            || self.video.enabled
            || self.lyrics.enabled
            || self.spectrum.enabled
            || self.effect.enabled
            || self.stage_light.enabled
            || self.danmaku.enabled
    }
}

/// Live telemetry for one logical Spout2 output sender.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SpoutChannelStatus {
    pub channel_id: String,
    pub sender_name: String,
    pub enabled: bool,
    pub running: bool,
    pub width: u32,
    pub height: u32,
    pub fps: f32,
    pub frames_published: u64,
    pub uses_webview: bool,
    pub reused_effect_surface: bool,
    pub last_error: Option<String>,
}

/// Complete live telemetry snapshot returned to the desktop UI.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SpoutStatusSnapshot {
    pub supported: bool,
    pub master_enabled: bool,
    pub running: bool,
    pub active_adapter: Option<GpuAdapterInfo>,
    pub active_webview_count: usize,
    pub active_sender_count: usize,
    pub is_elevated_admin: bool,
    pub framecount_registry_enabled: Option<bool>,
    pub channels: Vec<SpoutChannelStatus>,
    pub last_error: Option<String>,
}

/// Sanitize a user-provided Spout2 sender name to safe visible ASCII (`0x20..=0x7E`),
/// stripping Win32 object namespace separators (`\`, `/`, `:`) and clamping to `<= 128` bytes.
///
/// Spout2 shared memory & mutex names use Win32 ANSI (`CreateFileMappingA` / `CreateMutexA`),
/// so restricting names to pure visible ASCII prevents encoding corruption between Unity
/// (UTF-8) and C++ (ANSI) receivers.
pub fn sanitize_sender_name(raw: &str, fallback: &str) -> String {
    let mut out = String::with_capacity(raw.len().min(128));
    for ch in raw.trim().chars() {
        if out.len() >= 128 {
            break;
        }
        if ch.is_ascii()
            && !ch.is_ascii_control()
            && ch != '\\'
            && ch != '/'
            && ch != ':'
            && ch != '*'
            && ch != '?'
            && ch != '"'
            && ch != '<'
            && ch != '>'
            && ch != '|'
        {
            out.push(ch);
        }
    }
    let trimmed = out.trim();
    if trimmed.is_empty() {
        fallback.to_string()
    } else {
        trimmed.to_string()
    }
}

/// Clamp and even-align a Spout2 output resolution (`width: 256..=5120`, `height: 256..=3840`).
pub fn sanitize_dimensions(width: u32, height: u32) -> (u32, u32) {
    let w = width.clamp(256, 5120) & !1;
    let h = height.clamp(256, 3840) & !1;
    (w.max(256), h.max(256))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_sender_name_strips_non_ascii_and_win32_separators() {
        assert_eq!(
            sanitize_sender_name("  Canto - Lyrics  ", "Canto - Default"),
            "Canto - Lyrics"
        );
        assert_eq!(
            sanitize_sender_name("歌匣\\歌词/1:2", "Canto - Lyrics"),
            "12"
        );
        assert_eq!(
            sanitize_sender_name("中文名称", "Canto - Stage"),
            "Canto - Stage"
        );
        let long = "A".repeat(200);
        assert_eq!(sanitize_sender_name(&long, "fallback").len(), 128);
    }

    #[test]
    fn sanitize_dimensions_clamps_and_even_aligns() {
        assert_eq!(sanitize_dimensions(1920, 1080), (1920, 1080));
        assert_eq!(sanitize_dimensions(5120, 1440), (5120, 1440));
        assert_eq!(sanitize_dimensions(1080, 1920), (1080, 1920));
        assert_eq!(sanitize_dimensions(1921, 1081), (1920, 1080));
        assert_eq!(sanitize_dimensions(100, 9999), (256, 3840));
    }
}
