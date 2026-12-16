use serde::{Deserialize, Serialize};

/// Alpha blending convention written into the Spout2 DX11 shared texture.
///
/// Spout2's `SharedTextureInfo` has no alpha-mode metadata field, so the sender
/// and receiver must agree on the blending convention:
/// - `Premultiplied`: WGC / DirectComposition native output (no unpremultiply step;
///   also physically lossless for additive GPU bloom halos).
/// - `Straight`: shader-unpremultiplied `rgb / max(a, 1e-4)` for receivers using
///   standard `SrcAlpha / InvSrcAlpha` blending (e.g. OBS `Default` or standard Unity shaders).
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum SpoutAlphaMode {
    #[default]
    Straight,
    Premultiplied,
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

/// Layer composition toggles for single-channel `Canto - Stage`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SpoutCompositeConfig {
    pub include_effect: bool,
    pub include_lyrics: bool,
    pub include_board: bool,
    pub include_spectrum: bool,
    pub include_video: bool,
    pub board_corner: String,
    pub board_scale: f32,
}

impl Default for SpoutCompositeConfig {
    fn default() -> Self {
        Self {
            include_effect: true,
            include_lyrics: true,
            include_board: true,
            include_spectrum: true,
            include_video: true,
            board_corner: "top_right".to_string(),
            board_scale: 0.85,
        }
    }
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
            board: SpoutChannelRuntimeConfig::preset("Canto - Board", 640, 820, false),
            video: SpoutChannelRuntimeConfig::preset("Canto - Video", 1920, 1080, false),
            lyrics: SpoutChannelRuntimeConfig::preset("Canto - Lyrics", 1280, 320, false),
            spectrum: SpoutChannelRuntimeConfig::preset("Canto - Spectrum", 1280, 240, false),
            effect: SpoutChannelRuntimeConfig::preset("Canto - Effect", 1920, 1080, false),
            stage_light: SpoutChannelRuntimeConfig::preset("Canto - Stage Light", 1920, 1080, false),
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
