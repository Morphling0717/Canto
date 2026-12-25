use firefly_liveroom::SavedRoomProfile;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AudioBackendKind {
    #[default]
    NativeRodio,
    MpvIpc,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct LoudnessConfig {
    pub enabled: bool,
    /// Target integrated loudness in LUFS (streaming standard: -14.0 LUFS)
    pub target_lufs: f32,
    /// Minimum attenuation floor in dB
    pub min_gain_db: f32,
    /// Maximum boost ceiling in dB
    pub max_gain_db: f32,
}

impl LoudnessConfig {
    /// Normalize any non-finite or inverted gain bounds so EBU R128 clamping can never panic.
    pub fn sanitized(self) -> Self {
        let def = Self::default();
        let target_lufs = if self.target_lufs.is_finite() {
            self.target_lufs.clamp(-36.0, -5.0)
        } else {
            def.target_lufs
        };
        let min_raw = if self.min_gain_db.is_finite() {
            self.min_gain_db.clamp(-30.0, 12.0)
        } else {
            def.min_gain_db
        };
        let max_raw = if self.max_gain_db.is_finite() {
            self.max_gain_db.clamp(-30.0, 24.0)
        } else {
            def.max_gain_db
        };
        let min_gain_db = min_raw.min(max_raw);
        let max_gain_db = min_raw.max(max_raw);
        Self {
            enabled: self.enabled,
            target_lufs,
            min_gain_db,
            max_gain_db,
        }
    }
}

impl Default for LoudnessConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            target_lufs: -14.0,
            min_gain_db: -12.0,
            max_gain_db: 6.0,
        }
    }
}

fn default_mpv_path() -> String {
    "mpv".to_string()
}

fn default_font_scale() -> f32 {
    1.15
}

fn default_board_title() -> String {
    "直播间点歌台".to_string()
}

fn default_title_font_scale() -> f32 {
    1.35
}

fn default_card_width() -> u16 {
    540
}

fn default_marquee_speed() -> u16 {
    26
}

fn default_lyrics_mode() -> String {
    "embedded".to_string()
}

fn default_lyrics_width() -> u16 {
    780
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum VideoAudioOutput {
    /// OBS Browser Source outputs video audio (recommended when OBS is open)
    #[default]
    ObsOverlay,
    /// Desktop backstage preview outputs video audio (handy for testing without OBS)
    DesktopPreview,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PlayOrderMode {
    #[default]
    Sequential,
    Shuffle,
    RepeatOne,
}

/// Controls how viewer song & video requests auto-play from the queue.
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AutoPlayMode {
    /// Default: both songs and BV videos auto-play in queue order.
    #[default]
    AutoAll,
    /// Songs auto-play continuously; BV videos are skipped and kept parked in the queue for the host to click later.
    AudioOnlyAuto,
    /// Nothing auto-plays; host clicks songs to copy title or clicks BV videos to open directly in browser.
    ManualAll,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct YinliangConfig {
    pub enabled: bool,
    pub allow_admin: bool,
    pub allow_guard: bool,
    pub volume_up_cmd: String,
    pub volume_down_cmd: String,
    pub volume_set_cmd: String,
    pub step: f32,
    pub min_volume: f32,
    pub max_volume: f32,
}

impl Default for YinliangConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            allow_admin: true,
            allow_guard: false,
            volume_up_cmd: "音量调大|大声点".into(),
            volume_down_cmd: "音量调小|小声点".into(),
            volume_set_cmd: "音量".into(),
            step: 0.1,
            min_volume: 0.05,
            max_volume: 1.0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShengdiaoConfig {
    pub enabled: bool,
    /// Disabled by default so admins cannot accidentally shift key mid-chorus unless host opts in.
    pub allow_admin: bool,
    /// Disabled by default so guards cannot accidentally shift key mid-chorus unless host opts in.
    pub allow_guard: bool,
    pub pitch_up_cmd: String,
    pub pitch_down_cmd: String,
    pub pitch_reset_cmd: String,
}

impl Default for ShengdiaoConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            allow_admin: false,
            allow_guard: false,
            pitch_up_cmd: "升调|升Key|高调".into(),
            pitch_down_cmd: "降调|降Key|低调".into(),
            pitch_reset_cmd: "原调|重置音调|回原调".into(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SourceRule {
    pub enable: bool,
    pub command: String,
    pub priority: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiangeConfig {
    pub enabled: bool,
    /// General song request commands separated by '|' (e.g. "点歌|点播")
    pub song_commands: String,
    /// Video stage request commands separated by '|' (e.g. "点视频|点播视频")
    pub video_commands: String,
    /// Viewer cancel / withdraw queued request commands separated by '|' (e.g. "取消点歌|撤回点歌")
    #[serde(default = "default_cancel_commands")]
    pub cancel_commands: String,
    /// Enable Captain+ / Admin / SC album requests (plays when no song requests are active; pauses on request)
    #[serde(default = "default_true")]
    pub album_enabled: bool,
    /// Album request commands separated by '|' (e.g. "点专辑|点播专辑")
    #[serde(default = "default_album_commands")]
    pub album_commands: String,
    /// Minimum Bilibili guard tier for album requests (3=舰长及以上, 2=提督及以上, 1=仅总督)
    #[serde(default = "default_album_min_guard_level")]
    pub album_min_guard_level: u8,
    /// Allow room admins (房管) to request albums (default true)
    #[serde(default = "default_true")]
    pub album_allow_admin: bool,
    /// Allow SuperChat (SC) album requests even without guard/admin role
    #[serde(default = "default_true")]
    pub album_sc_enabled: bool,
    /// Minimum SC amount in CNY for album requests (default ¥100 = 1000 电池)
    #[serde(default = "default_album_sc_min_price")]
    pub album_sc_min_price_cny: u64,
    /// Max tracks per album request (0 = unlimited; stored in dedicated album pool so it never fills queue_max)
    #[serde(default)]
    pub album_max_tracks: usize,
    pub allow_everyone: bool,
    pub allow_guard: bool,
    pub allow_admin: bool,
    pub medal_name: String,
    pub medal_min_level: u32,
    pub queue_max: usize,
    pub user_max: usize,
    pub cooldown_secs: u64,
    pub guard_priority_insert: bool,
    /// When enabled (default `true`), Douyin room VIPs (`V年` -> 提督级, `V` -> 舰长级) receive
    /// equivalent song-request permission & priority without ever falsifying `guard_level` on screen.
    #[serde(default = "default_true")]
    pub douyin_vip_as_guard: bool,
    /// Enable SuperChat (SC 醒目留言) song/video request priority jump
    #[serde(default = "default_true")]
    pub sc_priority_insert: bool,
    /// Minimum SC amount in CNY required to qualify for priority jump (default ¥30)
    #[serde(default = "default_sc_min_price")]
    pub sc_min_price_cny: u64,
    /// Allow qualifying SCs to bypass viewer permission, per-user limit, cooldown, and queue cap
    #[serde(default = "default_true")]
    pub sc_bypass_limits: bool,
    /// Rank multiple queued SCs by higher CNY amount first (FIFO on equal amounts)
    #[serde(default = "default_true")]
    pub sc_sort_by_price: bool,
    /// Immediately cut the currently playing song and start playing a qualifying SC request
    #[serde(default)]
    pub sc_skip_current_playing: bool,
    pub skip_idle_on_request: bool,
    pub dedupe_in_queue: bool,
    /// Max allowed audio duration in seconds (0 = unlimited)
    pub max_audio_duration_secs: u64,
    /// Max allowed video duration in seconds (0 = unlimited)
    pub max_video_duration_secs: u64,
    /// Skip immediately once actual decoded duration exceeds max limit
    #[serde(default = "default_true")]
    pub skip_on_play_exceed: bool,
    /// Skip automatically if playback position reaches max limit mid-song
    #[serde(default = "default_true")]
    pub skip_on_reach_exceed: bool,
    /// Default playback mode when someone requests a BV via plain `点歌 BV...`
    pub default_bv_video_mode: bool,
    /// Legacy boolean mirror of `auto_play_mode == ManualAll` kept for backwards compatibility
    #[serde(default)]
    pub manual_only_mode: bool,
    /// 3-way request auto-play policy (`auto_all` | `audio_only_auto` | `manual_all`)
    #[serde(default)]
    pub auto_play_mode: AutoPlayMode,
    pub sources: HashMap<String, SourceRule>,
}

impl DiangeConfig {
    /// Effective auto-play mode (honors legacy `manual_only_mode = true` if `auto_play_mode` wasn't saved yet).
    pub fn effective_auto_play_mode(&self) -> AutoPlayMode {
        if self.auto_play_mode != AutoPlayMode::AutoAll {
            self.auto_play_mode
        } else if self.manual_only_mode {
            AutoPlayMode::ManualAll
        } else {
            AutoPlayMode::AutoAll
        }
    }
}

/// Default author Bilibili UID for real-world live-room testing & inspection.
/// Explicitly disclosed in both the Windows installer notice and the in-app UI,
/// and freely editable/removable by the host at any time.
pub const DEFAULT_PRIVILEGED_UID: &str = "8628183";

pub fn default_privileged_uids() -> Vec<String> {
    vec![DEFAULT_PRIVILEGED_UID.to_string()]
}

fn default_pause_fade_ms() -> u32 {
    450
}

fn default_true() -> bool {
    true
}

fn default_sc_min_price() -> u64 {
    30
}

fn default_cancel_commands() -> String {
    "取消点歌|撤回点歌".to_string()
}

fn default_album_commands() -> String {
    "点专辑|点播专辑".to_string()
}

fn default_album_min_guard_level() -> u8 {
    3
}

fn default_album_sc_min_price() -> u64 {
    100
}

fn default_playlist_id() -> String {
    "default".to_string()
}

impl Default for DiangeConfig {
    fn default() -> Self {
        let mut sources = HashMap::new();
        sources.insert(
            "netease".into(),
            SourceRule {
                enable: true,
                command: "点w歌".into(),
                priority: 1,
            },
        );
        sources.insert(
            "kuwo".into(),
            SourceRule {
                enable: true,
                command: "点k歌".into(),
                priority: 2,
            },
        );
        sources.insert(
            "bilibili-video".into(),
            SourceRule {
                enable: true,
                command: "点b歌".into(),
                priority: 3,
            },
        );
        sources.insert(
            "qq".into(),
            SourceRule {
                enable: true,
                command: "点q歌".into(),
                priority: 4,
            },
        );
        sources.insert(
            "kugou".into(),
            SourceRule {
                enable: true,
                command: "点kg歌".into(),
                priority: 5,
            },
        );
        sources.insert(
            "migu".into(),
            SourceRule {
                enable: true,
                command: "点m歌".into(),
                priority: 6,
            },
        );
        sources.insert(
            "bilibili".into(),
            SourceRule {
                enable: true,
                command: "点au歌".into(),
                priority: 7,
            },
        );
        sources.insert(
            "local".into(),
            SourceRule {
                enable: true,
                command: "点l歌".into(),
                priority: 8,
            },
        );
        sources.insert(
            "kugou-instr".into(),
            SourceRule {
                enable: false,
                command: "点伴奏".into(),
                priority: 9,
            },
        );

        Self {
            enabled: true,
            song_commands: "点歌|点播".into(),
            video_commands: "点视频|点播视频".into(),
            cancel_commands: default_cancel_commands(),
            album_enabled: true,
            album_commands: default_album_commands(),
            album_min_guard_level: default_album_min_guard_level(),
            album_allow_admin: true,
            album_sc_enabled: true,
            album_sc_min_price_cny: default_album_sc_min_price(),
            album_max_tracks: 0,
            allow_everyone: true,
            allow_guard: true,
            allow_admin: true,
            medal_name: String::new(),
            medal_min_level: 0,
            queue_max: 64,
            user_max: 5,
            cooldown_secs: 15,
            guard_priority_insert: true,
            douyin_vip_as_guard: true,
            sc_priority_insert: true,
            sc_min_price_cny: 30,
            sc_bypass_limits: true,
            sc_sort_by_price: true,
            sc_skip_current_playing: false,
            skip_idle_on_request: true,
            dedupe_in_queue: true,
            max_audio_duration_secs: 600,
            max_video_duration_secs: 480,
            skip_on_play_exceed: true,
            skip_on_reach_exceed: true,
            default_bv_video_mode: false,
            manual_only_mode: false,
            auto_play_mode: AutoPlayMode::AutoAll,
            sources,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QiegeConfig {
    pub enabled: bool,
    pub commands: String,
    pub allow_requester: bool,
    pub allow_guard: bool,
    pub allow_admin: bool,
    /// Number of unique normal viewers voting to skip current item (0 = disabled)
    pub vote_skip_threshold: usize,
}

impl Default for QiegeConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            commands: "切歌|下一首".into(),
            allow_requester: true,
            allow_guard: true,
            allow_admin: true,
            vote_skip_threshold: 3,
        }
    }
}

/// Independent style & layout config for the standalone BV Video OBS source (`?widget=video`).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VideoWidgetConfig {
    /// Theme skin: "minimal" | "firefly" | "glass" | "vinyl" | "cyber" | "sakura"
    #[serde(default = "default_video_theme")]
    pub theme: String,
    #[serde(default = "default_video_accent")]
    pub accent_color: String,
    /// Stretch to fill the OBS browser source canvas (recommended 1280x720) vs use explicit `width`
    #[serde(default = "default_true")]
    pub fill_canvas: bool,
    /// Fixed width in px when `fill_canvas` is false (480..1920)
    #[serde(default = "default_video_width")]
    pub width: u16,
    #[serde(default = "default_scale")]
    pub scale: f32,
    #[serde(default = "default_video_font_scale")]
    pub font_scale: f32,
    #[serde(default = "default_video_opacity")]
    pub opacity: f32,
    #[serde(default = "default_video_radius")]
    pub corner_radius: u16,
    #[serde(default = "default_true")]
    pub show_hud: bool,
    #[serde(default = "default_true")]
    pub show_requester: bool,
    #[serde(default = "default_true")]
    pub show_progress: bool,
    #[serde(default = "default_true")]
    pub enable_animations: bool,
    /// Custom system installed font family for the video HUD (empty = default system stack)
    #[serde(default)]
    pub font_family: String,
}

fn default_video_theme() -> String {
    "firefly".into()
}
fn default_video_accent() -> String {
    "#38bdf8".into()
}
fn default_video_width() -> u16 {
    960
}
fn default_scale() -> f32 {
    1.0
}
fn default_video_font_scale() -> f32 {
    1.1
}
fn default_video_opacity() -> f32 {
    1.0
}
fn default_video_radius() -> u16 {
    16
}

impl Default for VideoWidgetConfig {
    fn default() -> Self {
        Self {
            theme: default_video_theme(),
            accent_color: default_video_accent(),
            fill_canvas: true,
            width: default_video_width(),
            scale: default_scale(),
            font_scale: default_video_font_scale(),
            opacity: default_video_opacity(),
            corner_radius: default_video_radius(),
            show_hud: true,
            show_requester: true,
            show_progress: true,
            enable_animations: true,
            font_family: String::new(),
        }
    }
}

impl VideoWidgetConfig {
    pub fn sanitize(&mut self) {
        let clamp_f32 = |v: f32, lo: f32, hi: f32, def: f32| -> f32 {
            if v.is_finite() {
                (v.clamp(lo, hi) * 100.0).round() / 100.0
            } else {
                def
            }
        };
        self.accent_color = sanitize_hex_color(&self.accent_color, &default_video_accent(), false);
        self.width = self.width.clamp(480, 1920);
        self.scale = clamp_f32(self.scale, 0.5, 2.0, default_scale());
        self.font_scale = clamp_f32(self.font_scale, 0.65, 2.2, default_video_font_scale());
        self.opacity = clamp_f32(self.opacity, 0.3, 1.0, default_video_opacity());
        self.corner_radius = self.corner_radius.min(32);
    }
}

/// Independent style & layout config for the standalone Scrolling Lyrics OBS source (`?widget=lyrics`).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LyricsWidgetConfig {
    /// Unified Couture suite ID (8 built-in Couture themes or `ext:<pack_id>`)
    #[serde(default = "default_lyrics_theme")]
    pub theme: String,
    /// Color source mode: `"theme_native"` | `"cover_auto"` | `"custom"`
    #[serde(default = "default_canto_color_mode")]
    pub color_mode: String,
    /// Sung primary highlight color (start of gradient)
    #[serde(default = "default_lyrics_accent")]
    pub accent_color: String,
    /// Optional sung secondary gradient color (empty = auto-derive luminous companion from `accent_color`)
    #[serde(default)]
    pub accent_secondary_color: String,
    /// Optional unsung lyrics text color (empty = auto soft translucent `text_color`)
    #[serde(default)]
    pub unfilled_color: String,
    /// Translation and prev/next context lyrics color
    #[serde(default = "default_lyrics_text_color")]
    pub text_color: String,
    /// Optional romanization & Japanese furigana `<rt>` color (empty = auto harmonize)
    #[serde(default)]
    pub roma_color: String,
    /// Text outline / drop-shadow color (default `#000000`, customizable for light/pastel rooms)
    #[serde(default = "default_lyrics_stroke_color")]
    pub stroke_color: String,
    /// Optional custom plaque background color for simple theme (empty = default)
    #[serde(default)]
    pub bg_color: String,
    /// Optional custom outer stage frame border color for simple theme (empty = auto)
    #[serde(default)]
    pub frame_border_color: String,
    /// Stage interior backdrop opacity (`0.0..=1.0`, completely independent of frame & text opacity; `0.0` = hollow Couture frame)
    #[serde(default = "default_lyrics_bg_opacity")]
    pub bg_opacity: f32,
    /// Independent lyric typography opacity (`0.2..=1.0`, never affects plaque background)
    #[serde(default = "default_lyrics_text_opacity")]
    pub text_opacity: f32,
    /// Render outer Couture sculpted frame independently of `bg_opacity` (`None` migrates from legacy theme/bg_opacity)
    #[serde(default)]
    pub show_stage_frame: Option<bool>,
    /// Independent outer Couture frame & rim opacity (`0.0..=1.0`, default `0.95`)
    #[serde(default = "default_lyrics_frame_opacity")]
    pub frame_opacity: f32,
    /// Show `@2x` break-out Couture ornaments (butterflies, crown, bows, blossoms, visor)
    #[serde(default = "default_true")]
    pub show_ornaments: bool,
    /// Break-out ornament size scale (`0.6..=1.4`, default `1.0`)
    #[serde(default = "default_one_f32")]
    pub ornament_scale: f32,
    /// Show optional top Couture stage emblem/title header on lyrics (default `false`)
    #[serde(default)]
    pub show_stage_header: bool,
    /// Custom lyrics stage header label (empty = theme emblem label)
    #[serde(default)]
    pub stage_title: String,
    /// Enable signature continuous looping ambient motion on ornaments & frames (default `true`)
    #[serde(default = "default_true")]
    pub ambient_motion_enabled: bool,
    /// Gently shift ornament hue toward active accent color in `cover_auto` / `custom` color modes
    #[serde(default)]
    pub ornament_hue_sync: bool,
    /// Legacy frosted backdrop blur retained for serde backward compatibility (retired from UI)
    #[serde(default = "default_lyrics_backdrop_blur")]
    pub backdrop_blur: u8,
    /// Plaque inner padding multiplier (`0.6..=1.6`)
    #[serde(default = "default_lyrics_card_padding")]
    pub card_padding: f32,
    #[serde(default = "default_lyrics_width")]
    pub width: u16,
    #[serde(default = "default_scale")]
    pub scale: f32,
    #[serde(default = "default_lyrics_font_scale")]
    pub font_scale: f32,
    /// Legacy combined secondary size multiplier retained for lossless migration (`0.55..=1.35`)
    #[serde(default = "default_lyrics_sub_font_scale")]
    pub sub_font_scale: f32,
    /// Independent bilingual translation relative font scale (`0.55..=1.55`; `None` inherits `sub_font_scale`)
    #[serde(default)]
    pub trans_font_scale: Option<f32>,
    /// Independent romanization & furigana relative font scale (`0.55..=1.55`; `None` inherits `sub_font_scale`)
    #[serde(default)]
    pub roma_font_scale: Option<f32>,
    /// Independent prev/next context lines relative font scale (`0.55..=1.55`; `None` inherits `sub_font_scale`)
    #[serde(default)]
    pub context_font_scale: Option<f32>,
    /// Main lyrics letter spacing in px (`-2.0..=16.0`)
    #[serde(default = "default_lyrics_letter_spacing")]
    pub letter_spacing: f32,
    /// Active line-height multiplier (`1.0..=2.2`)
    #[serde(default = "default_lyrics_line_height")]
    pub line_height: f32,
    /// Gap between active/prev/next context lines in px (`0..=24`)
    #[serde(default = "default_lyrics_context_line_gap")]
    pub context_line_gap: u8,
    /// Active lyrics font weight (`300..=900`, e.g. 400 / 600 / 700 / 800 / 900)
    #[serde(default = "default_lyrics_font_weight")]
    pub font_weight: u16,
    #[serde(default = "default_lyrics_opacity")]
    pub opacity: f32,
    #[serde(default = "default_lyrics_radius")]
    pub corner_radius: u16,
    /// Horizontal alignment: "left" | "center" | "right"
    #[serde(default = "default_lyrics_align")]
    pub align: String,
    #[serde(default = "default_true")]
    pub show_prev_next: bool,
    #[serde(default = "default_true")]
    pub show_translation: bool,
    #[serde(default = "default_true")]
    pub enable_animations: bool,
    /// Custom system installed font family for standalone lyrics (empty = default system stack)
    #[serde(default)]
    pub font_family: String,
    /// Stage composition & Canvas 2D FX architecture (K-01..K-10):
    /// "morpho_stage" | "morpho_drift" | "ktv_duet" | "vertical_scroll" | "editorial_split" |
    /// "cinema_scope" | "waveform_horizon" | "depth_cascade" | "kinetic_slant" | "vinyl_marquee"
    #[serde(default = "default_lyrics_effect_style")]
    pub effect_style: String,
    /// Decoupled word-by-word fill & motion style (freely combinable with any K-01..K-10 stage):
    /// "sweep" | "bounce" | "float" | "focus" | "ink" | "neon" | "flicker" | "none"
    /// (Empty on legacy JSON triggers automatic lossless migration in `sanitize()`.)
    #[serde(default)]
    pub word_motion: String,
    /// Canvas 2D stage particles / beams / waveform intensity (`0.0..=1.8`, `0.0` = pure typography)
    #[serde(default = "default_lyrics_stage_fx_intensity")]
    pub stage_fx_intensity: f32,
    /// Connect Canvas 2D stage FX to live Rust `/ws/spectrum` FFT & beat tracker
    #[serde(default = "default_true")]
    pub audio_reactive: bool,
    /// Show romanization / pronunciation line (supports word-level karaoke sweep when available)
    #[serde(default = "default_true")]
    pub show_roma: bool,
    /// Show Japanese `<ruby>` furigana annotations above kanji (from QQ QRC `[kana:]`)
    #[serde(default = "default_true")]
    pub show_furigana: bool,
    /// Text outline / stroke width in px (`0.0..=6.0`)
    #[serde(default = "default_lyrics_stroke_width")]
    pub stroke_width: f32,
    /// Text drop-shadow depth multiplier (`0.0..=1.5`)
    #[serde(default = "default_lyrics_text_shadow_strength")]
    pub text_shadow_strength: f32,
    /// Enable active-line / active-word soft glow halo
    #[serde(default = "default_true")]
    pub active_glow: bool,
    /// Continuous active-word glow halo intensity (`0.0..=2.0`)
    #[serde(default = "default_lyrics_glow_intensity")]
    pub glow_intensity: f32,
    /// Motion amplitude multiplier for jump/focus/blur/pulse effects (`0.2..=1.8`)
    #[serde(default = "default_lyrics_motion_intensity")]
    pub motion_intensity: f32,
    /// Shared 2D FX quality tier: `"full"` (demand-driven PixiJS WebGL2) | `"reduced"` (Canvas 2D) | `"minimal"` (CSS/SVG only)
    #[serde(default = "default_fx_quality")]
    pub fx_quality: String,
}

fn default_fx_quality() -> String {
    "full".into()
}

fn default_canto_color_mode() -> String {
    "theme_native".into()
}

fn default_lyrics_frame_opacity() -> f32 {
    0.95
}

fn default_board_frame_opacity() -> f32 {
    0.96
}

fn default_board_card_bg_opacity() -> f32 {
    0.86
}

fn default_board_cover_shape() -> String {
    "theme".into()
}

/// Validates an external declarative theme pack ID (`ext:<pack_id>`).
pub fn is_valid_external_canto_theme(theme: &str) -> bool {
    let Some(pack_id) = theme.strip_prefix("ext:") else {
        return false;
    };
    let bytes = pack_id.as_bytes();
    if bytes.len() < 2 || bytes.len() > 48 {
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
    !matches!(
        pack_id,
        "registry" | "tmp" | "temp" | "builtin" | "system" | "api"
    )
}

/// Returns true for the 10 built-in themes (9 styled + 1 minimalist `simple`) or valid `ext:<pack_id>` themes.
pub fn is_valid_canto_theme(theme: &str) -> bool {
    matches!(
        theme,
        "nocturne"
            | "morpho"
            | "velvet_lace"
            | "astral"
            | "sakura"
            | "cyber"
            | "playbill"
            | "pastel"
            | "prism"
            | "simple"
    ) || is_valid_external_canto_theme(theme)
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct LegacyThemeMigration {
    theme: String,
    was_legacy: bool,
    was_transparent: bool,
    was_custom_card: bool,
}

/// Lossless, idempotent migration from retired legacy CSS classic skins & old bundled Prism pack
/// to the 10 built-in Canto themes.
fn migrate_legacy_canto_theme(raw: &str, fallback: &str) -> LegacyThemeMigration {
    let norm = raw.trim().to_ascii_lowercase();
    if norm == "ext:canto-prism-cathedral" {
        return LegacyThemeMigration {
            theme: "prism".to_string(),
            was_legacy: true,
            was_transparent: false,
            was_custom_card: false,
        };
    }
    if is_valid_canto_theme(norm.as_str()) {
        return LegacyThemeMigration {
            theme: norm,
            was_legacy: false,
            was_transparent: false,
            was_custom_card: false,
        };
    }
    match norm.as_str() {
        "transparent" => LegacyThemeMigration {
            theme: "morpho".to_string(),
            was_legacy: true,
            was_transparent: true,
            was_custom_card: false,
        },
        "pill" | "vtuber_pastel" => LegacyThemeMigration {
            theme: "pastel".to_string(),
            was_legacy: true,
            was_transparent: false,
            was_custom_card: false,
        },
        "stage_ribbon" | "glass" | "bar" => LegacyThemeMigration {
            theme: "astral".to_string(),
            was_legacy: true,
            was_transparent: false,
            was_custom_card: false,
        },
        "vinyl" => LegacyThemeMigration {
            theme: "velvet_lace".to_string(),
            was_legacy: true,
            was_transparent: false,
            was_custom_card: false,
        },
        "firefly" => LegacyThemeMigration {
            theme: "nocturne".to_string(),
            was_legacy: true,
            was_transparent: false,
            was_custom_card: false,
        },
        "custom_card" => LegacyThemeMigration {
            theme: "simple".to_string(),
            was_legacy: true,
            was_transparent: false,
            was_custom_card: true,
        },
        _ => LegacyThemeMigration {
            theme: fallback.to_string(),
            was_legacy: false,
            was_transparent: false,
            was_custom_card: false,
        },
    }
}

fn sanitize_canto_color_mode(
    _raw: &str,
    mig: &LegacyThemeMigration,
    _accent_color: &str,
    _bg_color: &str,
) -> String {
    // Only the minimalist `simple` theme exposes full custom color overrides;
    // the 9 styled themes and external workshop packs always render with native palettes.
    if mig.theme == "simple" || mig.was_custom_card {
        "custom".into()
    } else {
        "theme_native".into()
    }
}

fn sanitize_fx_quality(raw: &str) -> String {
    match raw.trim().to_ascii_lowercase().as_str() {
        "full" | "reduced" | "minimal" => raw.trim().to_ascii_lowercase(),
        _ => default_fx_quality(),
    }
}

fn default_lyrics_effect_style() -> String {
    "morpho_stage".into()
}
fn default_lyrics_word_motion() -> String {
    "sweep".into()
}
fn default_lyrics_stroke_width() -> f32 {
    2.0
}
fn default_lyrics_stroke_color() -> String {
    "#000000".into()
}
fn default_lyrics_bg_opacity() -> f32 {
    0.0
}
fn default_lyrics_text_opacity() -> f32 {
    1.0
}
fn default_lyrics_stage_fx_intensity() -> f32 {
    1.0
}
fn default_lyrics_backdrop_blur() -> u8 {
    0
}
fn default_lyrics_card_padding() -> f32 {
    1.0
}
fn default_lyrics_sub_font_scale() -> f32 {
    0.85
}
fn default_lyrics_letter_spacing() -> f32 {
    1.0
}
fn default_lyrics_line_height() -> f32 {
    1.45
}
fn default_lyrics_context_line_gap() -> u8 {
    6
}
fn default_lyrics_font_weight() -> u16 {
    800
}
fn default_lyrics_text_shadow_strength() -> f32 {
    0.85
}
fn default_lyrics_glow_intensity() -> f32 {
    1.0
}
fn default_lyrics_motion_intensity() -> f32 {
    1.0
}

fn default_lyrics_theme() -> String {
    "morpho".into()
}
fn default_lyrics_accent() -> String {
    "#f5b95f".into()
}
fn default_lyrics_text_color() -> String {
    "#ffffff".into()
}
fn default_lyrics_font_scale() -> f32 {
    1.2
}
fn default_lyrics_opacity() -> f32 {
    0.98
}
fn default_lyrics_radius() -> u16 {
    18
}
fn default_lyrics_align() -> String {
    "center".into()
}

fn sanitize_hex_color(raw: &str, fallback: &str, allow_empty: bool) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return if allow_empty {
            String::new()
        } else {
            fallback.to_string()
        };
    }
    let hex = trimmed.strip_prefix('#').unwrap_or(trimmed);
    let valid_len = matches!(hex.len(), 3 | 6 | 8);
    if valid_len && hex.chars().all(|c| c.is_ascii_hexdigit()) {
        format!("#{}", hex.to_ascii_lowercase())
    } else if allow_empty {
        String::new()
    } else {
        fallback.to_string()
    }
}

impl LyricsWidgetConfig {
    pub fn sanitize(&mut self) {
        let clamp_f32 = |v: f32, lo: f32, hi: f32, def: f32| -> f32 {
            if v.is_finite() {
                (v.clamp(lo, hi) * 100.0).round() / 100.0
            } else {
                def
            }
        };
        let mig = migrate_legacy_canto_theme(&self.theme, &default_lyrics_theme());
        self.theme = mig.theme.clone();
        if mig.was_transparent {
            if self.show_stage_frame.is_none() {
                self.show_stage_frame = Some(false);
            }
            self.bg_opacity = 0.0;
        } else if self.show_stage_frame.is_none() {
            self.show_stage_frame = Some(self.bg_opacity > 0.01);
        }

        self.accent_color = sanitize_hex_color(&self.accent_color, &default_lyrics_accent(), false);
        self.accent_secondary_color = sanitize_hex_color(&self.accent_secondary_color, "", true);
        self.unfilled_color = sanitize_hex_color(&self.unfilled_color, "", true);
        self.text_color = sanitize_hex_color(&self.text_color, &default_lyrics_text_color(), false);
        self.roma_color = sanitize_hex_color(&self.roma_color, "", true);
        self.stroke_color =
            sanitize_hex_color(&self.stroke_color, &default_lyrics_stroke_color(), false);
        self.bg_color = sanitize_hex_color(&self.bg_color, "", true);
        self.frame_border_color = sanitize_hex_color(&self.frame_border_color, "", true);
        self.color_mode = sanitize_canto_color_mode(
            &self.color_mode,
            &mig,
            &self.accent_color,
            &self.bg_color,
        );

        let effect = self.effect_style.trim().to_ascii_lowercase();
        let (canonical_effect, migrated_motion) = match effect.as_str() {
            "morpho_stage" | "morpho_drift" | "ktv_duet" | "vertical_scroll"
            | "editorial_split" | "cinema_scope" | "waveform_horizon" | "depth_cascade"
            | "kinetic_slant" | "vinyl_marquee" => (effect, None),
            // Lossless migration from legacy v1.1 / v1.2-beta.1 effect_style IDs
            "karaoke_sweep" => ("cinema_scope".to_string(), Some("sweep")),
            "canto_cinema" => ("cinema_scope".to_string(), Some("focus")),
            "clean_broadcast" => ("cinema_scope".to_string(), Some("none")),
            "spring_glow" => ("morpho_drift".to_string(), Some("bounce")),
            "apple_depth" => ("depth_cascade".to_string(), Some("focus")),
            "neon_stroke" => ("morpho_stage".to_string(), Some("neon")),
            "cyber_glitch" => ("morpho_stage".to_string(), Some("flicker")),
            "ink_wash" => ("vertical_scroll".to_string(), Some("ink")),
            "prism_shimmer" => ("waveform_horizon".to_string(), Some("sweep")),
            "vinyl_gold" => ("vinyl_marquee".to_string(), Some("sweep")),
            _ => (default_lyrics_effect_style(), None),
        };
        self.effect_style = canonical_effect;

        let raw_motion = self.word_motion.trim().to_ascii_lowercase();
        self.word_motion = if raw_motion.is_empty() {
            migrated_motion
                .map(str::to_string)
                .unwrap_or_else(default_lyrics_word_motion)
        } else {
            match raw_motion.as_str() {
                "sweep" | "bounce" | "float" | "focus" | "ink" | "neon" | "flicker" | "none" => {
                    raw_motion
                }
                _ => default_lyrics_word_motion(),
            }
        };
        let align = self.align.trim().to_ascii_lowercase();
        self.align = match align.as_str() {
            "left" | "center" | "right" => align,
            _ => default_lyrics_align(),
        };

        self.width = self.width.clamp(360, 1400);
        self.scale = clamp_f32(self.scale, 0.5, 2.0, default_scale());
        self.font_scale = clamp_f32(self.font_scale, 0.65, 2.4, default_lyrics_font_scale());
        self.sub_font_scale = clamp_f32(
            self.sub_font_scale,
            0.55,
            1.5,
            default_lyrics_sub_font_scale(),
        );
        self.trans_font_scale = self
            .trans_font_scale
            .map(|v| clamp_f32(v, 0.55, 1.5, self.sub_font_scale));
        self.roma_font_scale = self
            .roma_font_scale
            .map(|v| clamp_f32(v, 0.55, 1.5, self.sub_font_scale));
        self.context_font_scale = self
            .context_font_scale
            .map(|v| clamp_f32(v, 0.55, 1.5, self.sub_font_scale));
        self.letter_spacing = clamp_f32(
            self.letter_spacing,
            -2.0,
            16.0,
            default_lyrics_letter_spacing(),
        );
        self.line_height = clamp_f32(self.line_height, 1.0, 2.2, default_lyrics_line_height());
        self.context_line_gap = self.context_line_gap.min(24);
        let rounded_weight = ((self.font_weight.clamp(300, 900) + 50) / 100) * 100;
        self.font_weight = rounded_weight.clamp(300, 900);
        self.opacity = clamp_f32(self.opacity, 0.2, 1.0, default_lyrics_opacity());
        self.text_opacity = clamp_f32(self.text_opacity, 0.2, 1.0, default_lyrics_text_opacity());
        self.bg_opacity = clamp_f32(self.bg_opacity, 0.0, 1.0, default_lyrics_bg_opacity());
        self.frame_opacity = clamp_f32(
            self.frame_opacity,
            0.0,
            1.0,
            default_lyrics_frame_opacity(),
        );
        self.ornament_scale = clamp_f32(self.ornament_scale, 0.6, 1.4, 1.0);
        self.stage_title = self.stage_title.trim().chars().take(40).collect();
        self.stage_fx_intensity = clamp_f32(
            self.stage_fx_intensity,
            0.0,
            1.8,
            default_lyrics_stage_fx_intensity(),
        );
        self.backdrop_blur = self.backdrop_blur.min(24);
        self.card_padding = clamp_f32(self.card_padding, 0.6, 1.6, default_lyrics_card_padding());
        self.corner_radius = self.corner_radius.min(48);
        self.stroke_width = clamp_f32(self.stroke_width, 0.0, 6.0, default_lyrics_stroke_width());
        self.text_shadow_strength = clamp_f32(
            self.text_shadow_strength,
            0.0,
            1.5,
            default_lyrics_text_shadow_strength(),
        );
        self.glow_intensity = clamp_f32(
            self.glow_intensity,
            0.0,
            2.0,
            default_lyrics_glow_intensity(),
        );
        self.motion_intensity = clamp_f32(
            self.motion_intensity,
            0.2,
            1.8,
            default_lyrics_motion_intensity(),
        );
        self.fx_quality = sanitize_fx_quality(&self.fx_quality);
    }
}

impl Default for LyricsWidgetConfig {
    fn default() -> Self {
        Self {
            theme: default_lyrics_theme(),
            color_mode: default_canto_color_mode(),
            accent_color: default_lyrics_accent(),
            accent_secondary_color: String::new(),
            unfilled_color: String::new(),
            text_color: default_lyrics_text_color(),
            roma_color: String::new(),
            stroke_color: default_lyrics_stroke_color(),
            bg_color: String::new(),
            frame_border_color: String::new(),
            bg_opacity: default_lyrics_bg_opacity(),
            text_opacity: default_lyrics_text_opacity(),
            show_stage_frame: Some(false),
            frame_opacity: default_lyrics_frame_opacity(),
            show_ornaments: true,
            ornament_scale: 1.0,
            show_stage_header: false,
            stage_title: String::new(),
            ambient_motion_enabled: true,
            ornament_hue_sync: false,
            backdrop_blur: default_lyrics_backdrop_blur(),
            card_padding: default_lyrics_card_padding(),
            width: default_lyrics_width(),
            scale: default_scale(),
            font_scale: default_lyrics_font_scale(),
            sub_font_scale: default_lyrics_sub_font_scale(),
            trans_font_scale: None,
            roma_font_scale: None,
            context_font_scale: None,
            letter_spacing: default_lyrics_letter_spacing(),
            line_height: default_lyrics_line_height(),
            context_line_gap: default_lyrics_context_line_gap(),
            font_weight: default_lyrics_font_weight(),
            opacity: default_lyrics_opacity(),
            corner_radius: default_lyrics_radius(),
            align: default_lyrics_align(),
            show_prev_next: true,
            show_translation: true,
            enable_animations: true,
            font_family: String::new(),
            effect_style: default_lyrics_effect_style(),
            word_motion: default_lyrics_word_motion(),
            stage_fx_intensity: default_lyrics_stage_fx_intensity(),
            audio_reactive: true,
            show_roma: true,
            show_furigana: true,
            stroke_width: default_lyrics_stroke_width(),
            text_shadow_strength: default_lyrics_text_shadow_strength(),
            active_glow: true,
            glow_intensity: default_lyrics_glow_intensity(),
            motion_intensity: default_lyrics_motion_intensity(),
            fx_quality: default_fx_quality(),
        }
    }
}

/// Independent style & layout config for the standalone Audio Spectrum OBS source (`?widget=spectrum`).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SpectrumWidgetConfig {
    /// Visual style: "mirror" (default) | "bars" | "wave" | "ring"
    #[serde(default = "default_spectrum_style")]
    pub style: String,
    /// Card surface skin: "transparent" | "firefly" | "glass" | "cyber" | "sakura"
    #[serde(default = "default_lyrics_theme")]
    pub theme: String,
    #[serde(default = "default_spectrum_width")]
    pub width: u16,
    #[serde(default = "default_spectrum_height")]
    pub height: u16,
    #[serde(default = "default_spectrum_bar_count")]
    pub bar_count: u8,
    /// Palette mode: "accent" | "cover_auto" | "rainbow"
    #[serde(default = "default_spectrum_color_mode")]
    pub color_mode: String,
    #[serde(default = "default_lyrics_accent")]
    pub accent_color: String,
    #[serde(default = "default_video_accent")]
    pub secondary_color: String,
    #[serde(default = "default_spectrum_opacity")]
    pub opacity: f32,
    #[serde(default = "default_scale")]
    pub scale: f32,
    #[serde(default = "default_spectrum_sensitivity")]
    pub sensitivity: f32,
    #[serde(default = "default_true")]
    pub glow: bool,
    #[serde(default = "default_video_radius")]
    pub corner_radius: u16,
}

fn default_spectrum_style() -> String {
    "mirror".into()
}
fn default_spectrum_width() -> u16 {
    760
}
fn default_spectrum_height() -> u16 {
    120
}
fn default_spectrum_bar_count() -> u8 {
    32
}
fn default_spectrum_color_mode() -> String {
    "accent".into()
}
fn default_spectrum_opacity() -> f32 {
    0.95
}
fn default_spectrum_sensitivity() -> f32 {
    1.0
}

impl Default for SpectrumWidgetConfig {
    fn default() -> Self {
        Self {
            style: default_spectrum_style(),
            theme: default_lyrics_theme(),
            width: default_spectrum_width(),
            height: default_spectrum_height(),
            bar_count: default_spectrum_bar_count(),
            color_mode: default_spectrum_color_mode(),
            accent_color: default_lyrics_accent(),
            secondary_color: default_video_accent(),
            opacity: default_spectrum_opacity(),
            scale: default_scale(),
            sensitivity: default_spectrum_sensitivity(),
            glow: true,
            corner_radius: default_video_radius(),
        }
    }
}

impl SpectrumWidgetConfig {
    pub fn sanitize(&mut self) {
        let clamp_f32 = |v: f32, lo: f32, hi: f32, def: f32| -> f32 {
            if v.is_finite() {
                (v.clamp(lo, hi) * 100.0).round() / 100.0
            } else {
                def
            }
        };
        if !matches!(self.style.as_str(), "mirror" | "bars" | "wave" | "ring") {
            self.style = default_spectrum_style();
        }
        if !matches!(self.color_mode.as_str(), "accent" | "cover_auto" | "rainbow") {
            self.color_mode = default_spectrum_color_mode();
        }
        self.accent_color = sanitize_hex_color(&self.accent_color, &default_lyrics_accent(), false);
        self.secondary_color =
            sanitize_hex_color(&self.secondary_color, &default_video_accent(), false);
        self.width = self.width.clamp(280, 1600);
        self.height = self.height.clamp(60, 420);
        self.bar_count = self.bar_count.clamp(16, 64);
        self.opacity = clamp_f32(self.opacity, 0.25, 1.0, default_spectrum_opacity());
        self.scale = clamp_f32(self.scale, 0.5, 2.0, default_scale());
        self.sensitivity = clamp_f32(self.sensitivity, 0.5, 2.0, default_spectrum_sensitivity());
        self.corner_radius = self.corner_radius.min(32);
    }
}

/// Independent style & layout config for the standalone Effect Lyrics OBS source (`/effect.html`),
/// physically decoupled from the lightweight regular lyrics source (`/overlay.html?widget=lyrics`).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EffectWidgetConfig {
    /// Active kinetic-typography visualizer mode (`"fume"` | `"lumiere"` | `"sonnet"` | ... or `"mod:..."`)
    #[serde(default = "default_effect_mode")]
    pub mode: String,
    /// Transparent OBS canvas (default `true` so live gameplay / VTuber avatar shows through)
    #[serde(default = "default_true")]
    pub transparent: bool,
    /// Background renderer used when `transparent == false` (`"latent"` | `"common"` | `"monet"` | `"nomand"` | `"sora"`)
    #[serde(default = "default_effect_bg_mode")]
    pub background_mode: String,
    /// Light / dark theme polarity (default `false` = dark)
    #[serde(default)]
    pub is_daylight: bool,
    /// Palette mode: `"cover_auto"` (extract 5 colors via `/proxy/image`) | `"custom"`
    #[serde(default = "default_effect_color_mode")]
    pub color_mode: String,
    #[serde(default = "default_effect_primary_color")]
    pub primary_color: String,
    #[serde(default = "default_lyrics_accent")]
    pub accent_color: String,
    #[serde(default = "default_video_accent")]
    pub secondary_color: String,
    #[serde(default = "default_effect_bg_color")]
    pub background_color: String,
    /// Installed local system font family (empty = default font stack)
    #[serde(default)]
    pub font_family: String,
    /// Font weight (`300..=900`, default `600`)
    #[serde(default = "default_effect_font_weight")]
    pub font_weight: u16,
    /// Main lyric scale (`0.5..=2.0`, default `1.0`)
    #[serde(default = "default_scale")]
    pub lyrics_font_scale: f32,
    /// Subtitle (translation/romanization) scale (`0.5..=2.0`, default `1.0`)
    #[serde(default = "default_scale")]
    pub subtitle_font_scale: f32,
    /// Overall visualizer opacity (`0.1..=1.0`, default `1.0`)
    #[serde(default = "default_scale")]
    pub opacity: f32,
    /// Subtitle content mode: `"translation"` | `"romanization"` | `"both"` | `"none"`
    #[serde(default = "default_effect_subtitle_mode")]
    pub subtitle_content_mode: String,
    /// Show soft backdrop pill behind bottom subtitles
    #[serde(default)]
    pub subtitle_overlay_background: bool,
    /// Drive `audioPower`, 5 `audioBands`, and `beatImpact` live from pure-Rust `firefly-audiocap`
    #[serde(default = "default_true")]
    pub audio_reactive: bool,
    /// Real-time beat & downbeat impact multiplier (`0.0..=2.0`, default `1.0`)
    #[serde(default = "default_scale")]
    pub beat_strength: f32,
    /// Canvas render resolution scale (`0.5` | `0.75` | `1.0` | `1.5` | `2.0`, default `1.0`)
    #[serde(default = "default_scale")]
    pub render_scale: f32,
    /// Canvas antialias override (`"auto"` | `"on"` | `"off"`)
    #[serde(default = "default_effect_aa")]
    pub antialias: String,
    /// Freeze dynamic animations for ultra-low GPU load
    #[serde(default)]
    pub static_mode: bool,
    /// Show optional corner now-playing card inside the effect canvas
    #[serde(default)]
    pub show_now_playing_card: bool,
    /// Recommended OBS Browser Source width (`640..=3840`, default `1920`)
    #[serde(default = "default_effect_width")]
    pub width: u16,
    /// Recommended OBS Browser Source height (`360..=2160`, default `1080`)
    #[serde(default = "default_effect_height")]
    pub height: u16,
    /// Per-mode fine tuning map (transparent JSON passthrough for builtin & imported mod styles)
    #[serde(default = "default_effect_mode_tunings")]
    pub mode_tunings: serde_json::Value,
}

fn default_effect_mode() -> String {
    "fume".into()
}
fn default_effect_bg_mode() -> String {
    "latent".into()
}
fn default_effect_color_mode() -> String {
    "cover_auto".into()
}
fn default_effect_primary_color() -> String {
    "#f8fafc".into()
}
fn default_effect_bg_color() -> String {
    "#090d1a".into()
}
fn default_effect_font_weight() -> u16 {
    600
}
fn default_effect_subtitle_mode() -> String {
    "translation".into()
}
fn default_effect_aa() -> String {
    "auto".into()
}
fn default_effect_width() -> u16 {
    1920
}
fn default_effect_height() -> u16 {
    1080
}
fn default_effect_mode_tunings() -> serde_json::Value {
    serde_json::json!({})
}

impl Default for EffectWidgetConfig {
    fn default() -> Self {
        Self {
            mode: default_effect_mode(),
            transparent: true,
            background_mode: default_effect_bg_mode(),
            is_daylight: false,
            color_mode: default_effect_color_mode(),
            primary_color: default_effect_primary_color(),
            accent_color: default_lyrics_accent(),
            secondary_color: default_video_accent(),
            background_color: default_effect_bg_color(),
            font_family: String::new(),
            font_weight: default_effect_font_weight(),
            lyrics_font_scale: default_scale(),
            subtitle_font_scale: default_scale(),
            opacity: default_scale(),
            subtitle_content_mode: default_effect_subtitle_mode(),
            subtitle_overlay_background: false,
            audio_reactive: true,
            beat_strength: default_scale(),
            render_scale: default_scale(),
            antialias: default_effect_aa(),
            static_mode: false,
            show_now_playing_card: false,
            width: default_effect_width(),
            height: default_effect_height(),
            mode_tunings: default_effect_mode_tunings(),
        }
    }
}

impl EffectWidgetConfig {
    pub fn sanitize(&mut self) {
        let mode_trimmed = self.mode.trim();
        let is_valid_builtin = matches!(
            mode_trimmed,
            "cadenza"
                | "cappella"
                | "claddagh"
                | "classic"
                | "diorama"
                | "fume"
                | "hanabi"
                | "lumiere"
                | "machi"
                | "metaphor"
                | "monet"
                | "nebbia"
                | "partita"
                | "pendolo"
                | "sonnet"
                | "still"
                | "tempera"
                | "tilt"
        );
        let is_mod = mode_trimmed.starts_with("mod:") && mode_trimmed.len() <= 96;
        if !is_valid_builtin && !is_mod {
            self.mode = default_effect_mode();
        } else {
            self.mode = mode_trimmed.to_string();
        }
        if !matches!(
            self.background_mode.as_str(),
            "latent" | "common" | "monet" | "nomand" | "sora" | "url"
        ) {
            self.background_mode = default_effect_bg_mode();
        }
        if !matches!(self.color_mode.as_str(), "cover_auto" | "custom") {
            self.color_mode = default_effect_color_mode();
        }
        if !matches!(
            self.subtitle_content_mode.as_str(),
            "translation" | "romanization" | "both" | "none"
        ) {
            self.subtitle_content_mode = default_effect_subtitle_mode();
        }
        if !matches!(self.antialias.as_str(), "auto" | "on" | "off") {
            self.antialias = default_effect_aa();
        }
        self.font_weight = self.font_weight.clamp(300, 900);
        self.lyrics_font_scale = if self.lyrics_font_scale.is_finite() {
            self.lyrics_font_scale.clamp(0.5, 2.0)
        } else {
            1.0
        };
        self.subtitle_font_scale = if self.subtitle_font_scale.is_finite() {
            self.subtitle_font_scale.clamp(0.5, 2.0)
        } else {
            1.0
        };
        self.opacity = if self.opacity.is_finite() {
            self.opacity.clamp(0.1, 1.0)
        } else {
            1.0
        };
        self.beat_strength = if self.beat_strength.is_finite() {
            self.beat_strength.clamp(0.0, 2.0)
        } else {
            1.0
        };
        self.render_scale = if self.render_scale.is_finite() {
            // Snap to closest supported Folia LyricRenderScale tier
            const TIERS: [f32; 5] = [0.5, 0.75, 1.0, 1.5, 2.0];
            let clamped = self.render_scale.clamp(0.5, 2.0);
            *TIERS
                .iter()
                .min_by(|a, b| (*a - clamped).abs().total_cmp(&(*b - clamped).abs()))
                .unwrap_or(&1.0)
        } else {
            1.0
        };
        self.width = self.width.clamp(360, 5120);
        self.height = self.height.clamp(360, 3840);
        if !self.mode_tunings.is_object() {
            self.mode_tunings = default_effect_mode_tunings();
        }
    }
}

/// Optional standalone PlayerCap v4 compatible server settings (Sprint 5).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PlayerCapCompatConfig {
    /// Enable standalone PlayerCap v4 compatible HTTP/WS/SSE/audio-ws server (default `false`)
    #[serde(default)]
    pub enabled: bool,
    /// Listen TCP port (default `8765`, matching upstream PlayerCap & `playercap.cfg.vtb.tools`)
    #[serde(default = "default_playercap_port")]
    pub port: u16,
    /// Bind `0.0.0.0` when enabled so LAN devices/editors can connect (default `false` = `127.0.0.1` only)
    #[serde(default)]
    pub allow_lan: bool,
    /// Expose binary `WATV` v1 `/audio-ws` real-time spectrum stream (default `true`)
    #[serde(default = "default_true")]
    pub expose_audio_ws: bool,
}

fn default_playercap_port() -> u16 {
    8765
}

impl Default for PlayerCapCompatConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            port: default_playercap_port(),
            allow_lan: false,
            expose_audio_ws: true,
        }
    }
}

fn default_marquee_font_size() -> u16 {
    15
}

fn default_video_quality() -> String {
    "720p".into()
}

fn default_video_playback_rate() -> f32 {
    1.0
}
fn default_video_volume() -> f32 {
    0.75
}

fn default_board_font_weight() -> u16 {
    600
}
fn default_board_line_height() -> f32 {
    1.35
}
fn default_board_shadow_strength() -> f32 {
    0.5
}
fn default_board_accent() -> String {
    "#f5b95f".into()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OverlayConfig {
    /// Unified Couture suite ID (8 built-in Couture themes or `ext:<pack_id>`; legacy skins migrate losslessly)
    pub theme: String,
    /// Orthogonal spatial layout: `"card_bento" | "orbital_timeline" | "turntable_deck" | "broadcast_bar" | "tactical_hud" | "editorial_scroll"`
    #[serde(default)]
    pub board_layout: String,
    /// Legacy combined opacity retained for backward compatibility; new UI drives `bg_opacity` & `text_opacity` independently
    pub opacity: f32,
    pub scale: f32,
    pub corner_radius: u16,
    /// Palette source: `"theme_native"` | `"cover_auto"` | `"custom"`
    #[serde(default = "default_canto_color_mode")]
    pub color_mode: String,
    pub accent_color: String,
    #[serde(default)]
    pub accent_secondary_color: String,
    #[serde(default)]
    pub text_color: String,
    #[serde(default)]
    pub muted_text_color: String,
    #[serde(default = "default_lyrics_stroke_color")]
    pub stroke_color: String,
    #[serde(default)]
    pub bg_color: String,
    /// Optional custom outer stage frame border color for `simple` theme
    #[serde(default)]
    pub frame_border_color: String,
    /// Optional custom inner card & queue row backdrop color for `simple` theme
    #[serde(default)]
    pub card_bg_color: String,
    /// Optional custom inner card & queue row border color for `simple` theme
    #[serde(default)]
    pub card_border_color: String,
    /// Independent foreground typography & content opacity (`0.2..=1.0`, default `1.0`)
    #[serde(default = "default_one_f32")]
    pub text_opacity: f32,
    /// Independent outer stage backdrop fill opacity (`0.0..=1.0`; `None` migrates from legacy `opacity`; `0.0` = hollow Couture frame)
    #[serde(default)]
    pub bg_opacity: Option<f32>,
    /// Independent outer Couture frame visibility (`None` migrates from legacy `transparent` -> `false`, else `true`)
    #[serde(default)]
    pub show_stage_frame: Option<bool>,
    /// Independent outer Couture frame & rim opacity (`0.0..=1.0`, default `0.96`)
    #[serde(default = "default_board_frame_opacity")]
    pub frame_opacity: f32,
    /// Independent inner now-playing card & queue row backdrop opacity (`0.0..=1.0`, default `0.86`)
    #[serde(default = "default_board_card_bg_opacity")]
    pub card_bg_opacity: f32,
    /// Show `@2x` break-out Couture ornaments
    #[serde(default = "default_true")]
    pub show_ornaments: bool,
    /// Break-out ornament size scale (`0.6..=1.4`, default `1.0`)
    #[serde(default = "default_one_f32")]
    pub ornament_scale: f32,
    /// Enable continuous looping ambient motion on ornaments & frames
    #[serde(default = "default_true")]
    pub ambient_motion_enabled: bool,
    /// Gently shift ornament hue toward active accent color in `cover_auto` / `custom` modes
    #[serde(default)]
    pub ornament_hue_sync: bool,
    /// Modular toggle: top stage header / title plaque
    #[serde(default = "default_true")]
    pub show_board_header: bool,
    /// Modular toggle: now-playing hero module (disable for pure queued-playlist widget)
    #[serde(default = "default_true")]
    pub show_now_playing: bool,
    /// Modular toggle: album cover artwork
    #[serde(default = "default_true")]
    pub show_cover: bool,
    /// Album cover size scale (`0.7..=1.4`, default `1.0`)
    #[serde(default = "default_one_f32")]
    pub cover_scale: f32,
    /// Album cover frame shape: `"theme" | "disc" | "rounded" | "chamfer"`
    #[serde(default = "default_board_cover_shape")]
    pub cover_shape: String,
    /// Modular toggle: platform source & guard/SC priority pills
    #[serde(default = "default_true")]
    pub show_badges: bool,
    /// Modular toggle: playback progress bar & timecode
    #[serde(default = "default_true")]
    pub show_progress: bool,
    #[serde(default = "default_lyrics_backdrop_blur")]
    pub backdrop_blur: u8,
    #[serde(default = "default_one_f32")]
    pub card_padding: f32,
    /// Ambient/track-swap FX intensity (`0.0..=1.5`, `0.0` = pure static)
    #[serde(default = "default_one_f32")]
    pub fx_intensity: f32,
    /// 2D FX quality tier: `"full"` | `"reduced"` | `"minimal"`
    #[serde(default = "default_fx_quality")]
    pub fx_quality: String,
    pub show_lyrics: bool,
    pub show_translation: bool,
    pub show_queue: bool,
    pub max_visible_queue: usize,
    pub show_requester: bool,
    /// Video stage layout: "fullscreen" | "card" | "pip"
    pub video_layout: String,
    #[serde(default = "default_font_scale")]
    pub font_scale: f32,
    #[serde(default = "default_board_font_weight")]
    pub font_weight: u16,
    #[serde(default = "default_true")]
    pub enable_animations: bool,
    /// Customizable OBS board title replacing the software name & logo (blank = hide header)
    #[serde(default = "default_board_title")]
    pub board_title: String,
    /// Relative font scale for the board header title (`0.7..=2.2`)
    #[serde(default = "default_title_font_scale")]
    pub title_font_scale: f32,
    /// Relative font scale for the currently playing song title (`0.7..=2.2`)
    #[serde(default = "default_one_f32")]
    pub song_title_font_scale: f32,
    /// Relative font scale for artist / requester / timecode metadata (`0.65..=1.8`)
    #[serde(default = "default_one_f32")]
    pub meta_font_scale: f32,
    /// Relative font scale for queued song rows (`0.65..=1.8`)
    #[serde(default = "default_one_f32")]
    pub queue_font_scale: f32,
    /// Relative font scale for embedded lyrics inside the board (`0.65..=1.8`)
    #[serde(default = "default_one_f32")]
    pub lyric_font_scale: f32,
    /// Base width in px for the OBS song board card (customizable 360..960)
    #[serde(default = "default_card_width")]
    pub card_width: u16,
    /// Show bottom horizontal scrolling marquee listing all active song/video commands
    #[serde(default = "default_true")]
    pub show_marquee: bool,
    /// Seconds per marquee scroll cycle
    #[serde(default = "default_marquee_speed")]
    pub marquee_speed: u16,
    /// Independent font size in px for the bottom command marquee (10..42)
    #[serde(default = "default_marquee_font_size")]
    pub marquee_font_size: u16,
    /// Optional custom marquee text (empty = auto-generate from active commands)
    #[serde(default)]
    pub marquee_custom_text: String,
    /// Custom system installed font family for the song board (empty = default system stack)
    #[serde(default)]
    pub font_family: String,
    #[serde(default)]
    pub letter_spacing: f32,
    #[serde(default = "default_board_line_height")]
    pub line_height: f32,
    #[serde(default)]
    pub stroke_width: f32,
    #[serde(default = "default_board_shadow_strength")]
    pub text_shadow_strength: f32,
    /// Automatically vertically scroll the queue when queue length exceeds `max_visible_queue`
    #[serde(default = "default_true")]
    pub queue_auto_scroll: bool,
    /// Decouple BV video playback into an independent OBS source (`/overlay.html?widget=video`)
    #[serde(default = "default_true")]
    pub separate_video_source: bool,
    /// Lyrics presentation mode: `"embedded"` (inside board) or `"separate"` (`/overlay.html?widget=lyrics`)
    #[serde(default = "default_lyrics_mode")]
    pub lyrics_mode: String,
    /// Base width in px for the standalone scrolling lyrics OBS source (legacy fallback)
    #[serde(default = "default_lyrics_width")]
    pub lyrics_width: u16,
    /// Fully independent visual/sizing configuration for `?widget=video`
    #[serde(default)]
    pub video: VideoWidgetConfig,
    /// Fully independent visual/sizing configuration for `?widget=lyrics`
    #[serde(default)]
    pub lyrics: LyricsWidgetConfig,
    /// Fully independent visual/sizing configuration for `?widget=spectrum` (default style: `mirror`)
    #[serde(default)]
    pub spectrum: SpectrumWidgetConfig,
    /// Fully independent visual/sizing configuration for standalone Effect Lyrics OBS source (`/effect.html`)
    #[serde(default)]
    pub effect: EffectWidgetConfig,
    /// Enable dynamic cover-extracted ambient color glow on the OBS song board
    #[serde(default = "default_true")]
    pub cover_ambient_glow: bool,
}

impl OverlayConfig {
    pub fn sanitize(&mut self) {
        let clamp_f32 = |v: f32, lo: f32, hi: f32, def: f32| -> f32 {
            if v.is_finite() {
                (v.clamp(lo, hi) * 100.0).round() / 100.0
            } else {
                def
            }
        };

        let raw_theme = self.theme.trim().to_ascii_lowercase();
        let raw_layout = self.board_layout.trim().to_ascii_lowercase();

        let canonical_layout = if raw_layout.is_empty() {
            match raw_theme.as_str() {
                "glass" => "card_bento".to_string(),
                "vinyl" => "turntable_deck".to_string(),
                "bar" => "broadcast_bar".to_string(),
                "cyber" => "tactical_hud".to_string(),
                "sakura" => "editorial_scroll".to_string(),
                _ => "orbital_timeline".to_string(),
            }
        } else {
            match raw_layout.as_str() {
                "card_bento" | "orbital_timeline" | "turntable_deck" | "broadcast_bar"
                | "tactical_hud" | "editorial_scroll" => raw_layout,
                _ => "orbital_timeline".to_string(),
            }
        };
        let mig = migrate_legacy_canto_theme(&raw_theme, "nocturne");
        self.board_layout = canonical_layout;
        self.theme = mig.theme.clone();

        self.opacity = clamp_f32(self.opacity, 0.2, 1.0, 0.92);
        let mut bg_op = self.bg_opacity.unwrap_or(self.opacity);
        if mig.was_transparent {
            if self.show_stage_frame.is_none() {
                self.show_stage_frame = Some(false);
            }
            bg_op = 0.0;
        } else if self.show_stage_frame.is_none() {
            self.show_stage_frame = Some(true);
        }
        self.bg_opacity = Some(clamp_f32(bg_op, 0.0, 1.0, 0.92));
        self.frame_opacity = clamp_f32(
            self.frame_opacity,
            0.0,
            1.0,
            default_board_frame_opacity(),
        );
        self.card_bg_opacity = clamp_f32(
            self.card_bg_opacity,
            0.0,
            1.0,
            default_board_card_bg_opacity(),
        );
        self.ornament_scale = clamp_f32(self.ornament_scale, 0.6, 1.4, 1.0);
        self.cover_scale = clamp_f32(self.cover_scale, 0.6, 1.5, 1.0);
        self.cover_shape = match self.cover_shape.trim().to_ascii_lowercase().as_str() {
            "disc" => "disc".into(),
            "rounded" => "rounded".into(),
            "chamfer" => "chamfer".into(),
            _ => default_board_cover_shape(),
        };
        self.text_opacity = clamp_f32(self.text_opacity, 0.2, 1.0, 1.0);
        self.scale = clamp_f32(self.scale, 0.5, 2.0, 1.0);
        self.corner_radius = self.corner_radius.min(40);
        self.backdrop_blur = self.backdrop_blur.min(24);
        self.card_padding = clamp_f32(self.card_padding, 0.6, 1.5, 1.0);
        self.fx_intensity = clamp_f32(self.fx_intensity, 0.0, 1.5, 1.0);
        self.fx_quality = sanitize_fx_quality(&self.fx_quality);

        self.accent_color = sanitize_hex_color(&self.accent_color, &default_board_accent(), false);
        self.accent_secondary_color = sanitize_hex_color(&self.accent_secondary_color, "", true);
        self.text_color = sanitize_hex_color(&self.text_color, "", true);
        self.muted_text_color = sanitize_hex_color(&self.muted_text_color, "", true);
        self.stroke_color =
            sanitize_hex_color(&self.stroke_color, &default_lyrics_stroke_color(), false);
        self.bg_color = sanitize_hex_color(&self.bg_color, "", true);
        self.frame_border_color = sanitize_hex_color(&self.frame_border_color, "", true);
        self.card_bg_color = sanitize_hex_color(&self.card_bg_color, "", true);
        self.card_border_color = sanitize_hex_color(&self.card_border_color, "", true);
        self.color_mode = sanitize_canto_color_mode(
            &self.color_mode,
            &mig,
            &self.accent_color,
            &self.bg_color,
        );

        self.max_visible_queue = self.max_visible_queue.clamp(1, 20);
        self.font_scale = clamp_f32(self.font_scale, 0.7, 2.0, default_font_scale());
        let rounded_weight = ((self.font_weight.clamp(300, 900) + 50) / 100) * 100;
        self.font_weight = rounded_weight.clamp(300, 900);
        self.title_font_scale = clamp_f32(
            self.title_font_scale,
            0.7,
            2.2,
            default_title_font_scale(),
        );
        self.song_title_font_scale = clamp_f32(self.song_title_font_scale, 0.7, 2.2, 1.0);
        self.meta_font_scale = clamp_f32(self.meta_font_scale, 0.65, 1.8, 1.0);
        self.queue_font_scale = clamp_f32(self.queue_font_scale, 0.65, 1.8, 1.0);
        self.lyric_font_scale = clamp_f32(self.lyric_font_scale, 0.65, 1.8, 1.0);
        self.card_width = self.card_width.clamp(360, 960);
        self.marquee_speed = self.marquee_speed.clamp(8, 90);
        self.marquee_font_size = self.marquee_font_size.clamp(10, 42);
        self.letter_spacing = clamp_f32(self.letter_spacing, -1.0, 8.0, 0.0);
        self.line_height = clamp_f32(self.line_height, 1.05, 1.9, default_board_line_height());
        self.stroke_width = clamp_f32(self.stroke_width, 0.0, 4.0, 0.0);
        self.text_shadow_strength = clamp_f32(
            self.text_shadow_strength,
            0.0,
            1.5,
            default_board_shadow_strength(),
        );
        self.video.sanitize();
        self.lyrics.sanitize();
        self.spectrum.sanitize();
        self.effect.sanitize();
    }
}

impl Default for OverlayConfig {
    fn default() -> Self {
        Self {
            theme: "nocturne".into(),
            board_layout: "orbital_timeline".into(),
            opacity: 0.92,
            scale: 1.0,
            corner_radius: 20,
            color_mode: default_canto_color_mode(),
            accent_color: default_board_accent(),
            accent_secondary_color: String::new(),
            text_color: String::new(),
            muted_text_color: String::new(),
            stroke_color: default_lyrics_stroke_color(),
            bg_color: String::new(),
            frame_border_color: String::new(),
            card_bg_color: String::new(),
            card_border_color: String::new(),
            text_opacity: 1.0,
            bg_opacity: Some(0.92),
            show_stage_frame: Some(true),
            frame_opacity: default_board_frame_opacity(),
            card_bg_opacity: default_board_card_bg_opacity(),
            show_ornaments: true,
            ornament_scale: 1.0,
            ambient_motion_enabled: true,
            ornament_hue_sync: false,
            show_board_header: true,
            show_now_playing: true,
            show_cover: true,
            cover_scale: 1.0,
            cover_shape: default_board_cover_shape(),
            show_badges: true,
            show_progress: true,
            backdrop_blur: default_lyrics_backdrop_blur(),
            card_padding: 1.0,
            fx_intensity: 1.0,
            fx_quality: default_fx_quality(),
            show_lyrics: true,
            show_translation: true,
            show_queue: true,
            max_visible_queue: 5,
            show_requester: true,
            video_layout: "card".into(),
            font_scale: default_font_scale(),
            font_weight: default_board_font_weight(),
            enable_animations: true,
            board_title: default_board_title(),
            title_font_scale: default_title_font_scale(),
            song_title_font_scale: 1.0,
            meta_font_scale: 1.0,
            queue_font_scale: 1.0,
            lyric_font_scale: 1.0,
            card_width: default_card_width(),
            show_marquee: true,
            marquee_speed: default_marquee_speed(),
            marquee_font_size: default_marquee_font_size(),
            marquee_custom_text: String::new(),
            font_family: String::new(),
            letter_spacing: 0.0,
            line_height: default_board_line_height(),
            stroke_width: 0.0,
            text_shadow_strength: default_board_shadow_strength(),
            queue_auto_scroll: true,
            separate_video_source: true,
            lyrics_mode: default_lyrics_mode(),
            lyrics_width: default_lyrics_width(),
            video: VideoWidgetConfig::default(),
            lyrics: LyricsWidgetConfig::default(),
            spectrum: SpectrumWidgetConfig::default(),
            effect: EffectWidgetConfig::default(),
            cover_ambient_glow: true,
        }
    }
}

/// Connection settings for OBS Studio's built-in WebSocket v5 server (OBS 28+).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ObsWebSocketConfig {
    #[serde(default = "default_obs_ws_host")]
    pub host: String,
    #[serde(default = "default_obs_ws_port")]
    pub port: u16,
    #[serde(default)]
    pub password: String,
}

fn default_obs_ws_host() -> String {
    "127.0.0.1".into()
}

fn default_obs_ws_port() -> u16 {
    4455
}

impl Default for ObsWebSocketConfig {
    fn default() -> Self {
        Self {
            host: default_obs_ws_host(),
            port: default_obs_ws_port(),
            password: String::new(),
        }
    }
}

/// Sentinel string used when redacting the OBS WebSocket password over HTTP/WS/backup payloads.
/// `FireflyEngine::update_config` preserves the stored real password whenever this sentinel is echoed back.
pub const REDACTED_OBS_PASSWORD: &str = "__FIREFLY_REDACTED__";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CaptureRouterConfig {
    /// Master enable switch for external player capture & multi-source stage routing
    #[serde(default = "default_true")]
    pub enabled: bool,
    /// Native read-only WeSing (`WeSing.exe`) dual-track lyric + PCM clock capture
    #[serde(default = "default_true")]
    pub wesing_enabled: bool,
    /// WinRT GSMTC universal external player capture (QQMusic / NetEase / Kugou / Spotify / Apple Music)
    #[serde(default = "default_true")]
    pub gsmtc_enabled: bool,
    /// Automatically enrich GSMTC external tracks with word-level karaoke lyrics & romanization
    #[serde(default = "default_true")]
    pub gsmtc_auto_enrich_lyrics: bool,
    /// Ignore web browsers (Edge / Chrome / Firefox) in GSMTC so browser tabs don't hijack OBS
    #[serde(default = "default_true")]
    pub gsmtc_ignore_browsers: bool,
    /// Additional custom process/AUMID substrings ignored by GSMTC
    #[serde(default)]
    pub gsmtc_ignored_apps: Vec<String>,
    /// Capture isolated external player audio spectrum via Win10 2004+ WASAPI Process Loopback
    #[serde(default = "default_true")]
    pub process_loopback_spectrum: bool,
    /// Grace hold duration (seconds) after Prior source (WeSing) pauses before releasing OBS (0..=60)
    #[serde(default = "default_prior_holding_secs")]
    pub prior_holding_secs: u32,
    /// 「唱见自动避让」: smoothly fade-pause internal BGM when Prior source (WeSing) starts singing
    #[serde(default = "default_true")]
    pub auto_pause_internal_on_prior: bool,
    /// Optionally fade-resume the auto-paused internal BGM after Prior finishes & holding expires
    #[serde(default)]
    pub auto_resume_internal_after_holding: bool,
    /// Smoothly fade-pause internal BGM when an external GSMTC player starts playing
    #[serde(default = "default_true")]
    pub auto_pause_internal_on_gsmtc: bool,
    /// Smoothly fade-resume auto-paused internal BGM after external GSMTC player pauses/stops
    #[serde(default = "default_true")]
    pub auto_resume_internal_after_gsmtc: bool,
    /// Anti-flicker grace delay (seconds) after external GSMTC stops before resuming BGM (0..=30, default 3s)
    #[serde(default = "default_gsmtc_resume_grace_secs")]
    pub gsmtc_resume_grace_secs: u32,
    /// Show active external singing song in OBS board header when board runs in `?source=auto`
    #[serde(default = "default_true")]
    pub show_external_on_board: bool,
}

fn default_prior_holding_secs() -> u32 {
    15
}

fn default_gsmtc_resume_grace_secs() -> u32 {
    3
}

impl Default for CaptureRouterConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            wesing_enabled: true,
            gsmtc_enabled: true,
            gsmtc_auto_enrich_lyrics: true,
            gsmtc_ignore_browsers: true,
            gsmtc_ignored_apps: Vec::new(),
            process_loopback_spectrum: true,
            prior_holding_secs: default_prior_holding_secs(),
            auto_pause_internal_on_prior: true,
            auto_resume_internal_after_holding: false,
            auto_pause_internal_on_gsmtc: true,
            auto_resume_internal_after_gsmtc: true,
            gsmtc_resume_grace_secs: default_gsmtc_resume_grace_secs(),
            show_external_on_board: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TextInfoConfig {
    pub enabled: bool,
    pub output_dir: String,
    pub current_template: String,
    pub playlist_template: String,
}

impl Default for TextInfoConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            output_dir: String::new(),
            current_template: "正在播放：{title} - {artist}（点播：{user}）".into(),
            playlist_template: "{index}. {title} - {artist} [{user}]".into(),
        }
    }
}

/// Alpha blending convention written into the Spout2 DX11 shared texture.
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SpoutAlphaMode {
    /// Unpremultiplied straight alpha (`rgb / max(a, 1e-4)`); default standard for OBS & VTube Studio (Gamma).
    #[default]
    Straight,
    /// Native premultiplied alpha directly from WGC / DirectComposition.
    Premultiplied,
    /// Perceptual straight-sRGB alpha/RGB approximation for Unity Linear receivers (verified on Shoost v0.17.2).
    UnityBlendCompat,
}

/// Effect PV Spout2 channel split mode.
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SpoutEffectLayerMode {
    /// Single unified `Canto - Effect` sender (default).
    #[default]
    Full,
    /// Dual-sender Shoost depth sandwich: `Canto - Effect BG` (behind avatar) + `Canto - Effect FG` (in front of avatar).
    SplitBgFg,
}

/// Pure-GPU `Canto - Stage Light` shader field style (zero WebView2 overhead).
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SpoutStageLightStyle {
    #[default]
    Aurora,
    StageRim,
    PulseWash,
}

fn default_board_corner() -> String {
    "top_right".to_string()
}

fn default_board_scale() -> f32 {
    0.85
}

fn default_spout_fps() -> u32 {
    60
}

fn default_source_route() -> String {
    "auto".to_string()
}

fn default_one_f32() -> f32 {
    1.0
}

fn default_bloom_threshold() -> f32 {
    0.65
}

/// Layer composition toggles for single-channel `Canto - Stage`.
/// How `Canto - Stage` (`stage_composite`) incorporates the Folia Effect PV engine:
/// - `Full`: single-source `Canto - Stage` containing all enabled layers.
/// - `FgOnly`: VTuber 2-Layer Sandwich — `Canto - Stage BG` (behind avatar) + `Canto - Stage` (in front of avatar),
///   with every visual component freely assignable to Back or Front via `plane_assignments`.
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

/// Optional live automation rule for moving stage lyrics between Front (singing) and Back (BGM playback).
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CompositeLyricAutoPlaneRule {
    /// Always follow `plane_assignments` and manual hotkeys/buttons.
    #[default]
    Manual,
    /// Move lyrics to Front when singing via WeSing (`wesing`) or instrumental tracks (`kugou-instr`),
    /// and Back during regular BGM playback.
    SingingSourceFront,
    /// Move lyrics to Front during viewer/manual song requests (or WeSing), and Back during idle playlists.
    QueueFrontIdleBack,
}

fn default_plane_back() -> CompositePlane {
    CompositePlane::Back
}

fn default_plane_front() -> CompositePlane {
    CompositePlane::Front
}

/// Per-component Back (behind VTuber avatar) vs Front (in front of VTuber avatar) plane routing.
/// Shared across landscape & portrait layouts so switching aspect ratio never flips stage depth.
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

/// Normalized center-point placement for one widget inside `Canto - Stage` (`StageCompositeView`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CompositeWidgetPlacement {
    /// Normalized horizontal center (`0.0..=1.0`).
    pub x: f32,
    /// Normalized vertical center (`0.0..=1.0`).
    pub y: f32,
    /// Uniform scale multiplier (`0.3..=2.0`).
    pub scale: f32,
    /// Per-layer opacity (`0.0..=1.0`).
    #[serde(default = "default_one_f32")]
    pub opacity: f32,
    /// Z-order (`0..=100`); `video` is strictly locked below HUD (`<= 10`), HUD widgets `>= 20`.
    pub z_index: i32,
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

    pub fn sanitize(&mut self, fallback: &Self, is_video: bool) {
        let round3 = |v: f32, lo: f32, hi: f32, def: f32| -> f32 {
            if v.is_finite() {
                (v.clamp(lo, hi) * 1000.0).round() / 1000.0
            } else {
                def
            }
        };
        let round2 = |v: f32, lo: f32, hi: f32, def: f32| -> f32 {
            if v.is_finite() {
                (v.clamp(lo, hi) * 100.0).round() / 100.0
            } else {
                def
            }
        };
        self.x = round3(self.x, 0.0, 1.0, fallback.x);
        self.y = round3(self.y, 0.0, 1.0, fallback.y);
        self.scale = round2(self.scale, 0.3, 2.0, fallback.scale);
        self.opacity = round2(self.opacity, 0.0, 1.0, fallback.opacity);
        self.z_index = if is_video {
            self.z_index.clamp(0, 10)
        } else {
            self.z_index.clamp(20, 100)
        };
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
    /// When `true`, active BV video fills the canvas (aspect-fit centered); when `false`, uses `video` PiP rect.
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

    pub fn from_legacy_corner(board_corner: &str, board_scale: f32) -> Self {
        let mut set = Self::default_landscape();
        let (bx, by) = match board_corner {
            "top_left" => (0.16, 0.24),
            "bottom_left" => (0.16, 0.76),
            "bottom_right" => (0.84, 0.76),
            _ => (0.84, 0.24),
        };
        set.board.x = bx;
        set.board.y = by;
        set.board.scale = if board_scale.is_finite() {
            (board_scale.clamp(0.5, 1.5) * 100.0).round() / 100.0
        } else {
            default_board_scale()
        };
        if board_corner == "bottom_left" {
            set.spectrum.x = 0.78;
        }
        set
    }

    pub fn sanitize(&mut self, defaults: &Self) {
        self.board.sanitize(&defaults.board, false);
        self.lyrics.sanitize(&defaults.lyrics, false);
        self.spectrum.sanitize(&defaults.spectrum, false);
        self.video.sanitize(&defaults.video, true);
        self.danmaku.sanitize(&defaults.danmaku, false);
    }
}

/// Layer composition toggles & free-layout placement for `Canto - Stage`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SpoutCompositeConfig {
    /// Legacy combined Effect PV flag (synchronized with `include_effect_bg || include_effect_lyrics`).
    #[serde(default = "default_true")]
    pub include_effect: bool,
    /// Independent toggle for Effect PV backdrop / 3D scene (`None` inherits legacy `include_effect`).
    #[serde(default)]
    pub include_effect_bg: Option<bool>,
    /// Independent toggle for Effect PV animated lyrics (`None` inherits legacy `include_effect`).
    #[serde(default)]
    pub include_effect_lyrics: Option<bool>,
    /// `Full` (single source) vs `FgOnly` (VTuber 2-layer sandwich: `Canto - Stage BG` + `Canto - Stage`).
    #[serde(default)]
    pub effect_layer_mode: CompositeEffectLayerMode,
    /// Per-component Back (behind avatar) vs Front (in front of avatar) assignment for 2-layer sandwich.
    #[serde(default)]
    pub plane_assignments: CompositePlaneAssignments,
    /// Optional live auto-rule for shifting stage lyrics Front (singing) vs Back (casual BGM playback).
    #[serde(default)]
    pub lyric_auto_plane_rule: CompositeLyricAutoPlaneRule,
    /// Include pure-GPU `Stage Light` composited inside whichever plane `plane_assignments.stage_light` targets.
    #[serde(default)]
    pub include_stage_light: bool,
    /// Include lightweight scrolling lyrics (rendered when `!effective_include_effect_lyrics() || allow_lyrics_with_effect`).
    #[serde(default = "default_true")]
    pub include_lyrics: bool,
    /// Explicitly allow lightweight scrolling lyrics to render simultaneously with Effect PV lyrics.
    #[serde(default)]
    pub allow_lyrics_with_effect: bool,
    /// Include Song Board HUD card.
    #[serde(default = "default_true")]
    pub include_board: bool,
    /// Include bottom real-time audio spectrum bar.
    #[serde(default = "default_true")]
    pub include_spectrum: bool,
    /// Auto-show BV Video stage whenever a video track is active.
    #[serde(default = "default_true")]
    pub include_video: bool,
    /// Include live Danmaku Assistant stream inside `Canto - Stage` (disabled by default for backward compat).
    #[serde(default)]
    pub include_danmaku: bool,
    /// Clamp widget visual bounds inside the canvas viewport after skin/resolution changes.
    #[serde(default = "default_true")]
    pub clamp_to_safe_bounds: bool,
    /// Legacy Song board anchor corner (retained for backward compat & automatic migration).
    #[serde(default = "default_board_corner")]
    pub board_corner: String,
    /// Legacy Song board scale multiplier (retained for backward compat & automatic migration).
    #[serde(default = "default_board_scale")]
    pub board_scale: f32,
    /// Free-layout placements for landscape / square canvases (`aspect >= 0.85`).
    #[serde(default)]
    pub landscape_layout: Option<CompositeLayoutSet>,
    /// Free-layout placements for portrait canvases (`aspect < 0.85`).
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
            board_corner: default_board_corner(),
            board_scale: default_board_scale(),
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

    pub fn effective_landscape_layout(&self) -> CompositeLayoutSet {
        let mut set = self
            .landscape_layout
            .clone()
            .unwrap_or_else(|| CompositeLayoutSet::from_legacy_corner(&self.board_corner, self.board_scale));
        set.sanitize(&CompositeLayoutSet::default_landscape());
        set
    }

    pub fn effective_portrait_layout(&self) -> CompositeLayoutSet {
        let mut set = self
            .portrait_layout
            .clone()
            .unwrap_or_else(CompositeLayoutSet::default_portrait);
        set.sanitize(&CompositeLayoutSet::default_portrait());
        set
    }

    pub fn sanitize(&mut self) {
        if self.include_effect_bg.is_some() || self.include_effect_lyrics.is_some() {
            let bg = self.effective_include_effect_bg();
            let ly = self.effective_include_effect_lyrics();
            self.include_effect_bg = Some(bg);
            self.include_effect_lyrics = Some(ly);
            self.include_effect = bg || ly;
        }
        let valid_corner = matches!(
            self.board_corner.as_str(),
            "top_right" | "top_left" | "bottom_right" | "bottom_left"
        );
        if !valid_corner {
            self.board_corner = default_board_corner();
        }
        self.board_scale = if self.board_scale.is_finite() {
            (self.board_scale.clamp(0.5, 1.5) * 100.0).round() / 100.0
        } else {
            default_board_scale()
        };
        let mut land = self.landscape_layout.take().unwrap_or_else(|| {
            CompositeLayoutSet::from_legacy_corner(&self.board_corner, self.board_scale)
        });
        land.sanitize(&CompositeLayoutSet::default_landscape());
        self.landscape_layout = Some(land);

        let mut port = self
            .portrait_layout
            .take()
            .unwrap_or_else(CompositeLayoutSet::default_portrait);
        port.sanitize(&CompositeLayoutSet::default_portrait());
        self.portrait_layout = Some(port);
    }
}

/// Per-channel GPU-resident HLSL post-processing & compatibility parameters.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SpoutFxConfig {
    #[serde(default)]
    pub alpha_mode: SpoutAlphaMode,
    #[serde(default)]
    pub flip_y: bool,
    #[serde(default = "default_one_f32")]
    pub gamma: f32,
    #[serde(default)]
    pub bloom_intensity: f32,
    #[serde(default = "default_bloom_threshold")]
    pub bloom_threshold: f32,
    #[serde(default)]
    pub bass_chromatic: f32,
    #[serde(default)]
    pub edge_feather: f32,
    #[serde(default = "default_one_f32")]
    pub saturation: f32,
    #[serde(default = "default_one_f32")]
    pub brightness: f32,
    #[serde(default = "default_one_f32")]
    pub opacity: f32,
}

impl Default for SpoutFxConfig {
    fn default() -> Self {
        Self {
            alpha_mode: SpoutAlphaMode::Straight,
            flip_y: false,
            gamma: 1.0,
            bloom_intensity: 0.0,
            bloom_threshold: default_bloom_threshold(),
            bass_chromatic: 0.0,
            edge_feather: 0.0,
            saturation: 1.0,
            brightness: 1.0,
            opacity: 1.0,
        }
    }
}

impl SpoutFxConfig {
    pub fn sanitize(&mut self) {
        let clamp_f = |v: f32, lo: f32, hi: f32, def: f32| -> f32 {
            if v.is_finite() {
                (v.clamp(lo, hi) * 100.0).round() / 100.0
            } else {
                def
            }
        };
        self.gamma = clamp_f(self.gamma, 0.4, 2.5, 1.0);
        self.bloom_intensity = clamp_f(self.bloom_intensity, 0.0, 2.0, 0.0);
        self.bloom_threshold = clamp_f(self.bloom_threshold, 0.1, 1.0, default_bloom_threshold());
        self.bass_chromatic = clamp_f(self.bass_chromatic, 0.0, 1.0, 0.0);
        self.edge_feather = clamp_f(self.edge_feather, 0.0, 1.0, 0.0);
        self.saturation = clamp_f(self.saturation, 0.0, 2.5, 1.0);
        self.brightness = clamp_f(self.brightness, 0.2, 2.5, 1.0);
        self.opacity = clamp_f(self.opacity, 0.0, 1.0, 1.0);
    }
}

/// Sanitize a Spout2 sender name to safe visible ASCII (`0x20..=0x7E`, `<= 128` bytes),
/// stripping Win32 object namespace separators (`\`, `/`, `:`, `*`, `?`, `"`, `<`, `>`, `|`).
pub fn sanitize_spout_sender_name(raw: &str, fallback: &str) -> String {
    let mut out = String::with_capacity(raw.len().min(128));
    for ch in raw.trim().chars() {
        if out.len() >= 128 {
            break;
        }
        if ch.is_ascii()
            && !ch.is_ascii_control()
            && !matches!(ch, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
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

/// Configuration for a single Spout2 output channel.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SpoutChannelConfig {
    #[serde(default)]
    pub enabled: bool,
    pub sender_name: String,
    pub width: u32,
    pub height: u32,
    #[serde(default = "default_spout_fps")]
    pub target_fps: u32,
    /// `"auto"` | `"internal"` | `"wesing"`
    #[serde(default = "default_source_route")]
    pub source_route: String,
    /// Show built-in transparent alignment & alpha calibration pattern instead of live WebView2.
    #[serde(default)]
    pub test_pattern: bool,
    /// Show demo lyrics/effects while backend is idle (real playing song always takes 100% priority).
    #[serde(default)]
    pub demo_when_idle: bool,
    #[serde(default)]
    pub fx: SpoutFxConfig,
}

impl SpoutChannelConfig {
    fn preset(sender_name: &str, width: u32, height: u32, enabled: bool) -> Self {
        Self {
            enabled,
            sender_name: sender_name.to_string(),
            width,
            height,
            target_fps: default_spout_fps(),
            source_route: default_source_route(),
            test_pattern: false,
            demo_when_idle: false,
            fx: SpoutFxConfig::default(),
        }
    }

    pub fn sanitize(&mut self, fallback_name: &str) {
        self.sender_name = sanitize_spout_sender_name(&self.sender_name, fallback_name);
        self.width = (self.width.clamp(256, 5120) & !1).max(256);
        self.height = (self.height.clamp(256, 3840) & !1).max(256);
        self.target_fps = self.target_fps.clamp(15, 120);
        if !matches!(self.source_route.as_str(), "auto" | "internal" | "wesing") {
            self.source_route = default_source_route();
        }
        self.fx.sanitize();
    }
}

fn default_spout_stage_composite() -> SpoutChannelConfig {
    SpoutChannelConfig::preset("Canto - Stage", 1920, 1080, true)
}

fn default_spout_board() -> SpoutChannelConfig {
    SpoutChannelConfig::preset("Canto - Board", 960, 960, false)
}

fn default_spout_video() -> SpoutChannelConfig {
    SpoutChannelConfig::preset("Canto - Video", 1920, 1080, false)
}

fn default_spout_lyrics() -> SpoutChannelConfig {
    SpoutChannelConfig::preset("Canto - Lyrics", 1920, 480, false)
}

fn default_spout_spectrum() -> SpoutChannelConfig {
    SpoutChannelConfig::preset("Canto - Spectrum", 1920, 360, false)
}

fn default_spout_effect() -> SpoutChannelConfig {
    SpoutChannelConfig::preset("Canto - Effect", 1920, 1080, false)
}

fn default_spout_stage_light() -> SpoutChannelConfig {
    SpoutChannelConfig::preset("Canto - Stage Light", 1920, 1080, false)
}

fn default_spout_danmaku() -> SpoutChannelConfig {
    SpoutChannelConfig::preset("Canto - Danmaku", 960, 1440, false)
}

/// Universal Pure-Rust Spout2.007 GPU texture output configuration (Shoost / OBS / VTS / Warudo / VNyan).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SpoutConfig {
    #[serde(default)]
    pub master_enabled: bool,
    /// Optional 64-bit DXGI Adapter LUID (`None` = auto High-Performance GPU).
    #[serde(default)]
    pub gpu_adapter_luid: Option<u64>,
    /// Display helper for the user's selected GPU adapter name.
    #[serde(default)]
    pub gpu_adapter_name: Option<String>,
    /// Single unified Effect sender vs Shoost depth sandwich (`Effect BG` + `Effect FG`).
    #[serde(default)]
    pub effect_layer_mode: SpoutEffectLayerMode,
    /// Pure-GPU `Canto - Stage Light` shader style.
    #[serde(default)]
    pub stage_light_style: SpoutStageLightStyle,
    #[serde(default)]
    pub composite_options: SpoutCompositeConfig,
    #[serde(default = "default_spout_stage_composite")]
    pub stage_composite: SpoutChannelConfig,
    #[serde(default = "default_spout_board")]
    pub board: SpoutChannelConfig,
    #[serde(default = "default_spout_video")]
    pub video: SpoutChannelConfig,
    #[serde(default = "default_spout_lyrics")]
    pub lyrics: SpoutChannelConfig,
    #[serde(default = "default_spout_spectrum")]
    pub spectrum: SpoutChannelConfig,
    #[serde(default = "default_spout_effect")]
    pub effect: SpoutChannelConfig,
    #[serde(default = "default_spout_stage_light")]
    pub stage_light: SpoutChannelConfig,
    #[serde(default = "default_spout_danmaku")]
    pub danmaku: SpoutChannelConfig,
}

impl Default for SpoutConfig {
    fn default() -> Self {
        Self {
            master_enabled: false,
            gpu_adapter_luid: None,
            gpu_adapter_name: None,
            effect_layer_mode: SpoutEffectLayerMode::Full,
            stage_light_style: SpoutStageLightStyle::Aurora,
            composite_options: SpoutCompositeConfig::default(),
            stage_composite: default_spout_stage_composite(),
            board: default_spout_board(),
            video: default_spout_video(),
            lyrics: default_spout_lyrics(),
            spectrum: default_spout_spectrum(),
            effect: default_spout_effect(),
            stage_light: default_spout_stage_light(),
            danmaku: default_spout_danmaku(),
        }
    }
}

impl SpoutConfig {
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

    pub fn sanitize(&mut self) {
        if let Some(ref mut name) = self.gpu_adapter_name {
            let trimmed = name.trim().to_string();
            if trimmed.is_empty() {
                self.gpu_adapter_name = None;
            } else {
                *name = trimmed;
            }
        }
        self.composite_options.sanitize();
        self.stage_composite.sanitize("Canto - Stage");
        self.board.sanitize("Canto - Board");
        self.video.sanitize("Canto - Video");
        self.lyrics.sanitize("Canto - Lyrics");
        self.spectrum.sanitize("Canto - Spectrum");
        self.effect.sanitize("Canto - Effect");
        self.stage_light.sanitize("Canto - Stage Light");
        self.danmaku.sanitize("Canto - Danmaku");
    }

    /// Apply one of the curated VTuber/Streamer one-click Spout2 presets.
    /// Layout presets preserve the user's existing `alpha_mode` and custom composite placements
    /// so switching modes never clobbers Shoost/OBS calibration or carefully dragged layouts.
    /// Returns `true` if `preset_id` was recognized.
    pub fn apply_preset(&mut self, preset_id: &str) -> bool {
        match preset_id.trim().to_ascii_lowercase().as_str() {
            "stage_simple" => {
                self.master_enabled = true;
                self.effect_layer_mode = SpoutEffectLayerMode::Full;
                self.composite_options.include_effect = true;
                self.composite_options.include_effect_bg = Some(true);
                self.composite_options.include_effect_lyrics = Some(true);
                self.composite_options.effect_layer_mode = CompositeEffectLayerMode::Full;
                self.composite_options.include_board = true;
                self.composite_options.include_spectrum = true;
                self.composite_options.include_video = true;
                self.stage_composite.enabled = true;
                self.board.enabled = false;
                self.video.enabled = false;
                self.lyrics.enabled = false;
                self.spectrum.enabled = false;
                self.effect.enabled = false;
                self.stage_light.enabled = false;
                self.sanitize();
                true
            }
            "vtuber_2layer" => {
                // VTuber 2-Layer Sandwich: ONLY 2 sources in Shoost/OBS!
                // Back (`Canto - Stage BG`): Behind avatar (defaults to Effect BG + Stage Light, freely customizable).
                // Front (`Canto - Stage`): In front of avatar (defaults to Effect Lyrics + Video + HUD, freely customizable).
                self.master_enabled = true;
                self.composite_options.include_effect = true;
                self.composite_options.include_effect_bg = Some(true);
                self.composite_options.include_effect_lyrics = Some(true);
                self.composite_options.effect_layer_mode = CompositeEffectLayerMode::FgOnly;
                self.composite_options.include_stage_light = true;
                self.composite_options.include_board = true;
                self.composite_options.include_spectrum = true;
                self.composite_options.include_video = true;
                self.stage_composite.enabled = true;
                self.board.enabled = false;
                self.video.enabled = false;
                self.lyrics.enabled = false;
                self.spectrum.enabled = false;
                self.effect.enabled = false;
                self.stage_light.enabled = false;
                self.sanitize();
                true
            }
            "shoost_sandwich" => {
                self.master_enabled = true;
                self.effect_layer_mode = SpoutEffectLayerMode::SplitBgFg;
                self.stage_light_style = SpoutStageLightStyle::Aurora;
                self.stage_composite.enabled = false;
                self.board.enabled = true;
                self.board.fx.alpha_mode = SpoutAlphaMode::UnityBlendCompat;
                self.video.enabled = false;
                self.lyrics.enabled = false;
                self.spectrum.enabled = false;
                self.effect.enabled = true;
                self.effect.fx.alpha_mode = SpoutAlphaMode::UnityBlendCompat;
                self.effect.fx.bloom_intensity = 0.25;
                self.stage_light.enabled = true;
                self.stage_light.width = self.effect.width;
                self.stage_light.height = self.effect.height;
                self.stage_light.fx.alpha_mode = SpoutAlphaMode::UnityBlendCompat;
                self.danmaku.fx.alpha_mode = SpoutAlphaMode::UnityBlendCompat;
                self.sanitize();
                true
            }
            "vts_light" => {
                self.master_enabled = true;
                self.effect_layer_mode = SpoutEffectLayerMode::Full;
                self.stage_composite.enabled = false;
                self.board.enabled = true;
                self.board.fx.alpha_mode = SpoutAlphaMode::Straight;
                self.video.enabled = false;
                self.lyrics.enabled = true;
                self.lyrics.fx.alpha_mode = SpoutAlphaMode::Straight;
                self.spectrum.enabled = true;
                self.spectrum.fx.alpha_mode = SpoutAlphaMode::Straight;
                self.effect.enabled = false;
                self.stage_light.enabled = false;
                self.sanitize();
                true
            }
            "obs_high_fps" => {
                self.master_enabled = true;
                self.effect_layer_mode = SpoutEffectLayerMode::Full;
                self.stage_composite.enabled = false;
                self.board.enabled = true;
                self.board.fx.alpha_mode = SpoutAlphaMode::Straight;
                self.video.enabled = true;
                self.video.fx.alpha_mode = SpoutAlphaMode::Straight;
                self.lyrics.enabled = false;
                self.spectrum.enabled = false;
                self.effect.enabled = true;
                self.effect.fx.alpha_mode = SpoutAlphaMode::Straight;
                self.stage_light.enabled = false;
                self.sanitize();
                true
            }
            _ => false,
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct ShortcutBinding {
    /// Canonical in-app shortcut (e.g. "Space", "Alt+P", "Ctrl+K").
    /// `None` = inherit built-in default; `Some("")` = explicitly unbound by user.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub app: Option<String>,
    /// Canonical OS-wide global hotkey (e.g. "Ctrl+Alt+P", "F9").
    /// `None` or `Some("")` = disabled.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub global: Option<String>,
}

pub fn default_auto_lock_exempt_apps() -> Vec<String> {
    vec![
        "obs64.exe".to_string(),
        "VTube Studio.exe".to_string(),
        "Shoost.exe".to_string(),
    ]
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ShortcutsConfig {
    /// Master switch for OS-wide global hotkeys.
    #[serde(default = "default_true")]
    pub global_enabled: bool,
    /// When manually locked (快捷键锁), also block regular in-app shortcuts (keeps unlock key, Ctrl+K, Ctrl+/).
    #[serde(default = "default_true")]
    pub lock_in_app_when_locked: bool,
    /// Automatically unregister regular global hotkeys while a fullscreen / borderless-fullscreen window is foreground.
    #[serde(default = "default_true")]
    pub auto_lock_fullscreen_game: bool,
    /// Process basenames exempted from fullscreen auto-lock (defaults to live companion tools).
    #[serde(default = "default_auto_lock_exempt_apps")]
    pub auto_lock_exempt_apps: Vec<String>,
    /// Optional process basenames (e.g. "YuanShen.exe", "League of Legends.exe") that auto-lock global hotkeys even in windowed mode.
    #[serde(default)]
    pub auto_lock_apps: Vec<String>,
    /// Delta overrides only (`action_id -> ShortcutBinding`) so future releases adding new actions
    /// automatically grant defaults without clobbering customized bindings.
    #[serde(default)]
    pub bindings: HashMap<String, ShortcutBinding>,
}

impl Default for ShortcutsConfig {
    fn default() -> Self {
        Self {
            global_enabled: true,
            lock_in_app_when_locked: true,
            auto_lock_fullscreen_game: true,
            auto_lock_exempt_apps: default_auto_lock_exempt_apps(),
            auto_lock_apps: Vec::new(),
            bindings: HashMap::new(),
        }
    }
}

/// Normalize a single non-modifier key token into Canto's canonical cross-platform representation.
pub fn normalize_shortcut_key_token(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if trimmed.len() == 1 {
        let ch = trimmed.chars().next()?;
        if ch.is_ascii_alphabetic() {
            return Some(ch.to_ascii_uppercase().to_string());
        }
        if ch.is_ascii_digit() {
            return Some(ch.to_string());
        }
        return match ch {
            '[' | ']' | '-' | '=' | ',' | '.' | '/' | ';' | '\'' | '\\' | '`' => {
                Some(ch.to_string())
            }
            _ => None,
        };
    }

    let lower = trimmed.to_ascii_lowercase();
    if let Some(rest) = lower.strip_prefix("key") {
        if rest.len() == 1 && rest.as_bytes()[0].is_ascii_alphabetic() {
            return Some(rest.to_ascii_uppercase());
        }
    }
    if let Some(rest) = lower.strip_prefix("digit") {
        if rest.len() == 1 && rest.as_bytes()[0].is_ascii_digit() {
            return Some(rest.to_string());
        }
    }
    if let Some(rest) = lower.strip_prefix('f') {
        if let Ok(num) = rest.parse::<u8>() {
            if (1..=24).contains(&num) {
                return Some(format!("F{num}"));
            }
        }
    }
    if let Some(rest) = lower.strip_prefix("numpad") {
        if rest.len() == 1 && rest.as_bytes()[0].is_ascii_digit() {
            return Some(format!("Numpad{rest}"));
        }
        return match rest {
            "add" | "+" => Some("NumpadAdd".to_string()),
            "subtract" | "-" => Some("NumpadSubtract".to_string()),
            "multiply" | "*" => Some("NumpadMultiply".to_string()),
            "divide" | "/" => Some("NumpadDivide".to_string()),
            "decimal" | "." => Some("NumpadDecimal".to_string()),
            _ => None,
        };
    }

    let mapped = match lower.as_str() {
        "space" | "spacebar" => "Space",
        "enter" | "return" => "Enter",
        "backspace" => "Backspace",
        "tab" => "Tab",
        "delete" | "del" => "Delete",
        "insert" | "ins" => "Insert",
        "home" => "Home",
        "end" => "End",
        "pageup" | "pgup" => "PageUp",
        "pagedown" | "pgdn" => "PageDown",
        "arrowup" | "up" => "ArrowUp",
        "arrowdown" | "down" => "ArrowDown",
        "arrowleft" | "left" => "ArrowLeft",
        "arrowright" | "right" => "ArrowRight",
        "bracketleft" => "[",
        "bracketright" => "]",
        "minus" => "-",
        "equal" | "plus" => "=",
        "comma" => ",",
        "period" => ".",
        "slash" => "/",
        "semicolon" => ";",
        "quote" => "'",
        "backslash" => "\\",
        "backquote" => "`",
        "scrolllock" => "ScrollLock",
        "pause" => "Pause",
        "mediaplaypause" => "MediaPlayPause",
        "medianexttrack" | "mediatracknext" => "MediaNextTrack",
        "mediaprevioustrack" | "mediatrackprevious" => "MediaPreviousTrack",
        "mediastop" => "MediaStop",
        "volumemute" | "audiovolumemute" => "VolumeMute",
        "volumeup" | "audiovolumeup" => "VolumeUp",
        "volumedown" | "audiovolumedown" => "VolumeDown",
        _ => return None,
    };
    Some(mapped.to_string())
}

/// Normalize a shortcut string into canonical `"Ctrl+Alt+Shift+Meta+<Key>"` order.
/// Returns `None` if empty or invalid (e.g., modifier-only or unrecognized token).
pub fn normalize_shortcut_combo(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let mut ctrl = false;
    let mut alt = false;
    let mut shift = false;
    let mut meta = false;
    let mut key: Option<String> = None;

    for part in trimmed.split('+') {
        let tok = part.trim();
        if tok.is_empty() {
            return None;
        }
        match tok.to_ascii_lowercase().as_str() {
            "ctrl" | "control" => ctrl = true,
            "alt" | "option" => alt = true,
            "shift" => shift = true,
            "meta" | "win" | "super" | "cmd" | "command" => meta = true,
            _ => {
                if key.is_some() {
                    return None;
                }
                key = Some(normalize_shortcut_key_token(tok)?);
            }
        }
    }

    let main_key = key?;
    let mut out = Vec::with_capacity(5);
    if ctrl {
        out.push("Ctrl");
    }
    if alt {
        out.push("Alt");
    }
    if shift {
        out.push("Shift");
    }
    if meta {
        out.push("Meta");
    }
    out.push(&main_key);
    Some(out.join("+"))
}

/// Validate whether a canonical shortcut combo is safe and eligible for Windows `RegisterHotKey`.
/// - Rejects `F12` (reserved for debugger by Windows `RegisterHotKey` spec).
/// - Requires `Ctrl`, `Alt`, or `Meta`, OR a dedicated function (`F1..F24` excl. `F12`),
///   media (`Media*` / `Volume*`), `ScrollLock`, or `Pause` key so typing in games/chat is never hijacked.
pub fn is_valid_global_hotkey(raw: &str) -> bool {
    let Some(norm) = normalize_shortcut_combo(raw) else {
        return false;
    };
    let mut has_primary_mod = false;
    let mut main_key = "";
    for part in norm.split('+') {
        match part {
            "Ctrl" | "Alt" | "Meta" => has_primary_mod = true,
            "Shift" => {}
            other => main_key = other,
        }
    }
    if main_key.is_empty() || main_key == "F12" {
        return false;
    }
    if has_primary_mod {
        return true;
    }
    let is_fn_key = main_key
        .strip_prefix('F')
        .and_then(|n| n.parse::<u8>().ok())
        .is_some_and(|n| (1..=24).contains(&n) && n != 12);
    is_fn_key
        || matches!(
            main_key,
            "ScrollLock"
                | "Pause"
                | "MediaPlayPause"
                | "MediaNextTrack"
                | "MediaPreviousTrack"
                | "MediaStop"
                | "VolumeMute"
                | "VolumeUp"
                | "VolumeDown"
        )
}

fn sanitize_process_name_list(list: &mut Vec<String>) {
    let mut seen = std::collections::HashSet::new();
    let mut cleaned = Vec::new();
    for raw in list.iter() {
        let t = raw.trim();
        if t.is_empty() || t.len() > 128 {
            continue;
        }
        let key = t.to_ascii_lowercase();
        if seen.insert(key) {
            cleaned.push(t.to_string());
            if cleaned.len() >= 64 {
                break;
            }
        }
    }
    *list = cleaned;
}

impl ShortcutsConfig {
    pub fn sanitize(&mut self) {
        sanitize_process_name_list(&mut self.auto_lock_apps);
        sanitize_process_name_list(&mut self.auto_lock_exempt_apps);

        let mut cleaned_bindings: HashMap<String, ShortcutBinding> = HashMap::new();
        for (raw_id, raw_binding) in self.bindings.drain() {
            let id = raw_id.trim().to_ascii_lowercase();
            if id.is_empty()
                || id.len() > 64
                || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
            {
                continue;
            }

            let app = match raw_binding.app {
                None => None,
                Some(ref s) if s.trim().is_empty() => Some(String::new()),
                Some(ref s) => normalize_shortcut_combo(s),
            };

            let global = match raw_binding.global {
                None => None,
                Some(ref s) if s.trim().is_empty() => None,
                Some(ref s) => normalize_shortcut_combo(s).filter(|n| is_valid_global_hotkey(n)),
            };

            if app.is_none() && global.is_none() {
                continue;
            }
            cleaned_bindings.insert(id, ShortcutBinding { app, global });
            if cleaned_bindings.len() >= 128 {
                break;
            }
        }
        self.bindings = cleaned_bindings;
    }
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DanmakuEnterMode {
    Off,
    #[default]
    Ticker,
    GuardOnly,
    All,
}

fn default_danmaku_skin() -> String {
    "theater".to_string()
}

fn default_danmaku_opacity() -> f32 {
    0.88
}

fn default_danmaku_font_scale() -> f32 {
    1.0
}

fn default_danmaku_window_w() -> u32 {
    380
}

fn default_danmaku_window_h() -> u32 {
    620
}

fn default_danmaku_overlay_w() -> u32 {
    480
}

fn default_danmaku_overlay_h() -> u32 {
    720
}

fn default_danmaku_overlay_opacity() -> f32 {
    0.78
}

fn default_danmaku_overlay_max_items() -> u32 {
    24
}

fn default_danmaku_tts_rate() -> f32 {
    1.05
}

fn default_danmaku_tts_volume() -> f32 {
    0.85
}

fn default_danmaku_tts_min_gift_milli_cny() -> u64 {
    1_000
}

fn default_danmaku_tts_max_chars() -> u16 {
    60
}
fn default_danmaku_backdrop_blur() -> u8 {
    10
}
fn default_danmaku_corner_radius() -> u16 {
    14
}
fn default_danmaku_item_gap() -> u8 {
    6
}
fn default_danmaku_font_weight() -> u16 {
    500
}
fn default_danmaku_avatar_size() -> u8 {
    24
}
fn default_danmaku_line_height() -> f32 {
    1.38
}
fn default_danmaku_shadow_strength() -> f32 {
    0.55
}
fn default_danmaku_panel_bg_opacity() -> f32 {
    0.36
}
fn default_danmaku_frame_opacity() -> f32 {
    0.95
}
fn default_danmaku_bubble_width_mode() -> String {
    "fill".to_string()
}
fn default_danmaku_bubble_width_pct() -> u8 {
    86
}
fn default_danmaku_message_align() -> String {
    "left".to_string()
}
fn default_ceremony_fx_mode() -> String {
    "high_value".to_string()
}
fn default_official_fx_style() -> String {
    "bilibili_official".to_string()
}
fn default_official_fx_target() -> String {
    "danmaku_and_standalone".to_string()
}
fn default_official_fx_scale() -> f32 {
    0.92
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct DanmakuAssistantConfig {
    #[serde(default = "default_true")]
    pub enabled: bool,
    /// Legacy skin ID retained for backward-compat migration (`theater` | `bubble` | `minimal` | `vtuber_pastel` | `compact_ticker`)
    #[serde(default = "default_danmaku_skin")]
    pub skin: String,
    /// Orthogonal message layout: `"card" | "bubble" | "compact" | "stream"` (empty migrates from legacy `skin`)
    #[serde(default)]
    pub overlay_layout: String,
    /// Unified 14-suite surface skin ID shared with Lyrics & Song Board (empty migrates from legacy `skin`)
    #[serde(default)]
    pub theme: String,
    /// Optional theme-owned internal variant ID (e.g. Morpho `"ogee_arch"` | `"open_sky"`; empty = theme default)
    #[serde(default)]
    pub theme_variant: String,
    /// Bubble/card width sizing mode: `"fill"` (100% stage width) | `"fit"` (fit-content) | `"custom"` (exact %)
    #[serde(default = "default_danmaku_bubble_width_mode")]
    pub bubble_width_mode: String,
    /// Bubble width percentage (`50..=100`, default `86`; target width in `custom` mode, max-width cap in `fit` mode)
    #[serde(default = "default_danmaku_bubble_width_pct")]
    pub bubble_width_pct: u8,
    /// Horizontal message alignment when bubbles do not span 100%: `"left"` | `"center"` | `"right"`
    #[serde(default = "default_danmaku_message_align")]
    pub message_align: String,
    /// Palette mode: `"theme_native"` | `"cover_auto"` | `"custom"`
    #[serde(default = "default_canto_color_mode")]
    pub color_mode: String,
    #[serde(default = "default_board_accent")]
    pub accent_color: String,
    #[serde(default)]
    pub accent_secondary_color: String,
    /// Default viewer nickname color (empty = auto from theme & viewer tier)
    #[serde(default)]
    pub name_color: String,
    /// Preserve Bilibili server-assigned user name colors when present (false = force unified theme/custom color)
    #[serde(default = "default_true")]
    pub respect_user_name_color: bool,
    /// Message body text color (empty = auto from theme polarity)
    #[serde(default)]
    pub text_color: String,
    /// Timestamp / reply / blind-box subtext color (empty = auto)
    #[serde(default)]
    pub meta_color: String,
    #[serde(default = "default_lyrics_stroke_color")]
    pub stroke_color: String,
    /// Custom surface backdrop color (empty = theme native base)
    #[serde(default)]
    pub bg_color: String,
    /// Custom outer frame border color for `simple` theme
    #[serde(default)]
    pub frame_border_color: String,
    /// Custom chat bubble/card backdrop color for `simple` theme
    #[serde(default)]
    pub card_bg_color: String,
    /// Custom chat bubble/card border color for `simple` theme
    #[serde(default)]
    pub card_border_color: String,
    /// Custom paid event (gift/SC/guard/red-pocket) card backdrop color for `simple` theme
    #[serde(default)]
    pub gift_card_bg_color: String,
    /// Independent foreground text & badge opacity (`0.2..=1.0`, default `1.0`)
    #[serde(default = "default_one_f32")]
    pub text_opacity: f32,
    /// Independent per-message card/bubble background opacity (`0.0..=1.0`; `None` migrates from legacy `overlay_opacity`)
    #[serde(default)]
    pub card_bg_opacity: Option<f32>,
    /// Independent outer full-panel stage backdrop fill opacity (`0.0..=1.0`, default `0.36` translucent tint; `0.0` = pure transparent interior)
    #[serde(default = "default_danmaku_panel_bg_opacity")]
    pub panel_bg_opacity: f32,
    /// Render independent outer VTuber stage frame (border, header crest & corner ornaments), decoupled from `panel_bg_opacity`
    #[serde(default = "default_true")]
    pub show_stage_frame: bool,
    /// Independent outer stage frame & ornament opacity (`0.0..=1.0`, default `0.95`)
    #[serde(default = "default_danmaku_frame_opacity")]
    pub frame_opacity: f32,
    /// Show `@2x` break-out Couture ornaments (crown, butterflies, bows, blossoms, visor)
    #[serde(default = "default_true")]
    pub show_ornaments: bool,
    /// Break-out ornament size scale (`0.6..=1.4`, default `1.0`)
    #[serde(default = "default_one_f32")]
    pub ornament_scale: f32,
    /// Enable signature continuous looping ambient motion on ornaments & frames
    #[serde(default = "default_true")]
    pub ambient_motion_enabled: bool,
    /// Gently shift ornament hue toward active accent color in `cover_auto` / `custom` modes
    #[serde(default)]
    pub ornament_hue_sync: bool,
    /// Show themed top crest / header inside the stage frame (e.g. `✦ CHATROOM ✦`)
    #[serde(default = "default_true")]
    pub show_stage_header: bool,
    /// Custom stage header text (empty = use theme's signature crest label)
    #[serde(default)]
    pub stage_title: String,
    /// Enable creative stage tilt (default `false` for crisp 0° alignment)
    #[serde(default)]
    pub enable_stage_tilt: bool,
    /// User-adjustable stage tilt angle in degrees (`-6.0..=6.0`, `0.0` = strictly upright; `None` migrates legacy tilt back to `0.0`)
    #[serde(default)]
    pub stage_tilt_deg: Option<f32>,
    /// Subtle focus glow emphasizing the latest arriving message (`:last-child`)
    #[serde(default = "default_true")]
    pub highlight_latest: bool,
    #[serde(default = "default_danmaku_backdrop_blur")]
    pub backdrop_blur: u8,
    #[serde(default = "default_danmaku_corner_radius")]
    pub corner_radius: u16,
    #[serde(default = "default_one_f32")]
    pub card_padding: f32,
    /// Inner breathing clearance multiplier between stage frame rails and message bubbles (`0.65..=1.65`, default `1.0`)
    #[serde(default = "default_one_f32")]
    pub stage_padding_scale: f32,
    #[serde(default = "default_danmaku_item_gap")]
    pub item_gap: u8,
    /// Desktop floating danmaku window background opacity (`0.15..=1.0`)
    #[serde(default = "default_danmaku_opacity")]
    pub desktop_opacity: f32,
    /// Master display font scale (`0.7..=1.8`)
    #[serde(default = "default_danmaku_font_scale")]
    pub font_scale: f32,
    /// Local system font family (empty = default system stack)
    #[serde(default)]
    pub font_family: String,
    #[serde(default = "default_danmaku_font_weight")]
    pub font_weight: u16,
    /// Independent username & badge scale (`0.7..=1.6`)
    #[serde(default = "default_one_f32")]
    pub name_font_scale: f32,
    /// Independent message body scale (`0.7..=1.8`)
    #[serde(default = "default_one_f32")]
    pub body_font_scale: f32,
    /// Independent gift / SC / guard / red-pocket card scale (`0.7..=1.6`)
    #[serde(default = "default_one_f32")]
    pub gift_font_scale: f32,
    /// Independent timestamp / blind-box detail scale (`0.65..=1.5`)
    #[serde(default = "default_one_f32")]
    pub meta_font_scale: f32,
    /// Independent room-welcome & online-count status pill scale (`0.75..=1.65`, default `1.0`)
    #[serde(default = "default_one_f32")]
    pub status_font_scale: f32,
    #[serde(default = "default_danmaku_avatar_size")]
    pub avatar_size: u8,
    #[serde(default)]
    pub letter_spacing: f32,
    #[serde(default = "default_danmaku_line_height")]
    pub line_height: f32,
    #[serde(default)]
    pub stroke_width: f32,
    #[serde(default = "default_danmaku_shadow_strength")]
    pub text_shadow_strength: f32,
    /// Enable per-theme entrance choreography & sheen animations
    #[serde(default = "default_true")]
    pub enable_animations: bool,
    /// Enable per-theme GPU/2D celebration effects for paid gifts, blind-boxes, SC, guards & red pockets
    #[serde(default = "default_true")]
    pub gift_fx_enabled: bool,
    /// Centerpiece spotlight ceremony mode around actual gift artwork & Guard avatars:
    /// `"off"` | `"guard_only"` | `"high_value"` (default: >=¥30 gift/blindbox, Guard, >=¥50 SC) | `"all_paid"`
    #[serde(default = "default_ceremony_fx_mode")]
    pub ceremony_fx_mode: String,
    /// Gift & Guard showcase priority style:
    /// `"bilibili_official"` (default: official Bilibili VAP animations first, no competing built-in spotlight)
    /// | `"theme_custom"` (prefer 3rd-party theme pack custom animations/ceremony, fallback official)
    /// | `"canto_spotlight"` (Canto built-in gift-artwork & Guard-crest spotlight)
    /// | `"off"` (disable centerpiece/full-screen gift & Guard animations)
    #[serde(default = "default_official_fx_style")]
    pub official_fx_style: String,
    /// Where official/custom full-stage gift & Guard animations play:
    /// `"danmaku_and_standalone"` (default: inside Danmaku overlay AND `?widget=gift_fx`)
    /// | `"standalone_only"` (only inside standalone `?widget=gift_fx`, avoiding duplicates on corner Danmaku)
    #[serde(default = "default_official_fx_target")]
    pub official_fx_target: String,
    /// Visual scale multiplier for official/custom full-stage VAP animations (`0.5..=1.35`, default `0.92`)
    #[serde(default = "default_official_fx_scale")]
    pub official_fx_scale: f32,
    /// Effect intensity multiplier (`0.0..=1.5`, default `1.0`)
    #[serde(default = "default_one_f32")]
    pub fx_intensity: f32,
    /// 2D FX quality tier: `"full"` (demand-driven PixiJS WebGL2) | `"reduced"` (Canvas 2D) | `"minimal"` (CSS/SVG only)
    #[serde(default = "default_fx_quality")]
    pub fx_quality: String,
    /// Visually differentiate 5 viewer identity tiers (normal / fan / captain / admiral / governor)
    #[serde(default = "default_true")]
    pub tier_styling_enabled: bool,
    /// Count only current-room fan medals toward `fan` tier styling (false = any lighted medal)
    #[serde(default = "default_true")]
    pub fan_medal_current_room_only: bool,
    /// Tri-state avatar policy: `"theme"` (honor Couture theme design) | `"always"` | `"hidden"` (empty migrates from `show_avatar`)
    #[serde(default)]
    pub avatar_mode: String,
    #[serde(default = "default_true")]
    pub show_avatar: bool,
    #[serde(default = "default_true")]
    pub show_medal: bool,
    #[serde(default = "default_true")]
    pub show_timestamp: bool,
    /// Independently show/hide live online & popularity count capsule (decoupled from `enter_mode`)
    #[serde(default = "default_true")]
    pub show_online_count: bool,
    #[serde(default = "default_true")]
    pub show_gifts: bool,
    #[serde(default = "default_true")]
    pub show_free_gifts: bool,
    #[serde(default = "default_true")]
    pub show_super_chat: bool,
    #[serde(default = "default_true")]
    pub show_guard: bool,
    #[serde(default = "default_true")]
    pub show_red_pocket: bool,
    #[serde(default)]
    pub show_like: bool,
    #[serde(default)]
    pub enter_mode: DanmakuEnterMode,
    /// Hide Bilibili lottery / red-pocket / rhythm-storm auto-command danmaku (`info[0][9] > 0`)
    #[serde(default = "default_true")]
    pub hide_lottery_danmaku: bool,
    /// Optionally hide song-request / skip / volume / pitch commands from the danmaku chat stream
    #[serde(default)]
    pub hide_song_commands: bool,
    /// Minimum paid gift display threshold in milli-CNY (`0` = show all; `1000` = ¥1.00)
    #[serde(default)]
    pub min_gift_milli_cny: u64,
    #[serde(default)]
    pub blocked_uids: Vec<String>,
    #[serde(default)]
    pub blocked_keywords: Vec<String>,
    #[serde(default)]
    pub window_x: Option<i32>,
    #[serde(default)]
    pub window_y: Option<i32>,
    #[serde(default = "default_danmaku_window_w")]
    pub window_width: u32,
    #[serde(default = "default_danmaku_window_h")]
    pub window_height: u32,
    #[serde(default)]
    pub click_through: bool,
    /// OBS / Spout2 overlay natural width (`260..=1200`, default `480`)
    #[serde(default = "default_danmaku_overlay_w")]
    pub overlay_width: u32,
    /// OBS / Spout2 overlay natural height (`240..=1920`, default `720`)
    #[serde(default = "default_danmaku_overlay_h")]
    pub overlay_height: u32,
    /// Legacy OBS / Spout2 backdrop opacity retained for backward compatibility (`0.0..=1.0`, default `0.78`)
    #[serde(default = "default_danmaku_overlay_opacity")]
    pub overlay_opacity: f32,
    /// Maximum visible items rendered in OBS / Spout2 overlay (`6..=80`, default `24`)
    #[serde(default = "default_danmaku_overlay_max_items")]
    pub overlay_max_items: u32,
    /// Show pinned SuperChat countdown ticker strip at top of overlay
    #[serde(default = "default_true")]
    pub show_sc_ticker: bool,
    /// Deprecated legacy field kept solely for lossless JSON backward compatibility (no longer freezes Spout2 stickers).
    #[serde(default = "default_true")]
    pub spout_static_stickers: bool,
    /// Optional power-saving toggle: freeze animated WebP/GIF/APNG stickers to frame 0 in Spout2 output (default `false` so Shoost / Spout2 animates smoothly at 60fps).
    #[serde(default)]
    pub spout_freeze_stickers: bool,
    /// Upgrade frozen Bilibili live static PNG stickers (Garb / Suit / Digital-Card / UPOWER Charging) to genuine 60fps transparent animated WebP/GIF
    #[serde(default = "default_true")]
    pub animate_bilibili_emots: bool,
    /// Enable offline local-only Windows speechSynthesis TTS queue (default `false`)
    #[serde(default)]
    pub tts_enabled: bool,
    /// Preferred local offline voice URI (empty = auto-pick local Chinese offline voice)
    #[serde(default)]
    pub tts_voice_uri: String,
    /// Speech rate (`0.6..=1.8`, default `1.05`)
    #[serde(default = "default_danmaku_tts_rate")]
    pub tts_rate: f32,
    /// Speech volume (`0.0..=1.0`, default `0.85`)
    #[serde(default = "default_danmaku_tts_volume")]
    pub tts_volume: f32,
    /// Speak normal chat danmaku (priority 1)
    #[serde(default = "default_true")]
    pub tts_read_danmaku: bool,
    /// Speak SuperChat (priority 3 — jumps ahead of normal chat)
    #[serde(default = "default_true")]
    pub tts_read_super_chat: bool,
    /// Speak Guard purchases (priority 3 — jumps ahead of normal chat)
    #[serde(default = "default_true")]
    pub tts_read_guard: bool,
    /// Speak paid gifts & blind boxes meeting `tts_min_gift_milli_cny` (priority 2)
    #[serde(default = "default_true")]
    pub tts_read_gifts: bool,
    /// Minimum paid gift spend in milli-CNY to speak aloud (`0` = all paid gifts; default `1000` = ¥1)
    #[serde(default = "default_danmaku_tts_min_gift_milli_cny")]
    pub tts_min_gift_milli_cny: u64,
    /// Prefix spoken chat lines with viewer nickname
    #[serde(default = "default_true")]
    pub tts_read_username: bool,
    /// Maximum spoken characters per utterance (`15..=140`, default `60`)
    #[serde(default = "default_danmaku_tts_max_chars")]
    pub tts_max_chars: u16,
}

impl Default for DanmakuAssistantConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            skin: default_danmaku_skin(),
            overlay_layout: "signature".into(),
            theme: "nocturne".into(),
            theme_variant: String::new(),
            bubble_width_mode: default_danmaku_bubble_width_mode(),
            bubble_width_pct: default_danmaku_bubble_width_pct(),
            message_align: default_danmaku_message_align(),
            color_mode: default_canto_color_mode(),
            accent_color: default_board_accent(),
            accent_secondary_color: String::new(),
            name_color: String::new(),
            respect_user_name_color: true,
            text_color: String::new(),
            meta_color: String::new(),
            stroke_color: default_lyrics_stroke_color(),
            bg_color: String::new(),
            frame_border_color: String::new(),
            card_bg_color: String::new(),
            card_border_color: String::new(),
            gift_card_bg_color: String::new(),
            text_opacity: 1.0,
            card_bg_opacity: Some(default_danmaku_overlay_opacity()),
            panel_bg_opacity: default_danmaku_panel_bg_opacity(),
            show_stage_frame: true,
            frame_opacity: default_danmaku_frame_opacity(),
            show_ornaments: true,
            ornament_scale: 1.0,
            ambient_motion_enabled: true,
            ornament_hue_sync: false,
            show_stage_header: true,
            stage_title: String::new(),
            enable_stage_tilt: false,
            stage_tilt_deg: Some(0.0),
            highlight_latest: true,
            backdrop_blur: default_danmaku_backdrop_blur(),
            corner_radius: default_danmaku_corner_radius(),
            card_padding: 1.0,
            stage_padding_scale: 1.0,
            item_gap: default_danmaku_item_gap(),
            desktop_opacity: default_danmaku_opacity(),
            font_scale: default_danmaku_font_scale(),
            font_family: String::new(),
            font_weight: default_danmaku_font_weight(),
            name_font_scale: 1.0,
            body_font_scale: 1.0,
            gift_font_scale: 1.0,
            meta_font_scale: 1.0,
            status_font_scale: 1.0,
            avatar_size: default_danmaku_avatar_size(),
            letter_spacing: 0.0,
            line_height: default_danmaku_line_height(),
            stroke_width: 0.0,
            text_shadow_strength: default_danmaku_shadow_strength(),
            enable_animations: true,
            gift_fx_enabled: true,
            ceremony_fx_mode: default_ceremony_fx_mode(),
            official_fx_style: default_official_fx_style(),
            official_fx_target: default_official_fx_target(),
            official_fx_scale: default_official_fx_scale(),
            fx_intensity: 1.0,
            fx_quality: default_fx_quality(),
            tier_styling_enabled: true,
            fan_medal_current_room_only: true,
            avatar_mode: "theme".into(),
            show_avatar: true,
            show_medal: true,
            show_timestamp: true,
            show_online_count: true,
            show_gifts: true,
            show_free_gifts: true,
            show_super_chat: true,
            show_guard: true,
            show_red_pocket: true,
            show_like: false,
            enter_mode: DanmakuEnterMode::Ticker,
            hide_lottery_danmaku: true,
            hide_song_commands: false,
            min_gift_milli_cny: 0,
            blocked_uids: Vec::new(),
            blocked_keywords: Vec::new(),
            window_x: None,
            window_y: None,
            window_width: default_danmaku_window_w(),
            window_height: default_danmaku_window_h(),
            click_through: false,
            overlay_width: default_danmaku_overlay_w(),
            overlay_height: default_danmaku_overlay_h(),
            overlay_opacity: default_danmaku_overlay_opacity(),
            overlay_max_items: default_danmaku_overlay_max_items(),
            show_sc_ticker: true,
            spout_static_stickers: true,
            spout_freeze_stickers: false,
            animate_bilibili_emots: true,
            tts_enabled: false,
            tts_voice_uri: String::new(),
            tts_rate: default_danmaku_tts_rate(),
            tts_volume: default_danmaku_tts_volume(),
            tts_read_danmaku: true,
            tts_read_super_chat: true,
            tts_read_guard: true,
            tts_read_gifts: true,
            tts_min_gift_milli_cny: default_danmaku_tts_min_gift_milli_cny(),
            tts_read_username: true,
            tts_max_chars: default_danmaku_tts_max_chars(),
        }
    }
}

impl DanmakuAssistantConfig {
    pub fn sanitize(&mut self) {
        let clamp_f32 = |v: f32, lo: f32, hi: f32, def: f32| -> f32 {
            if v.is_finite() {
                (v.clamp(lo, hi) * 100.0).round() / 100.0
            } else {
                def
            }
        };

        if !matches!(
            self.skin.as_str(),
            "theater" | "bubble" | "minimal" | "vtuber_pastel" | "compact_ticker"
        ) {
            self.skin = default_danmaku_skin();
        }

        // Explicit lossless legacy migration when `overlay_layout` / `theme` are empty (v1.6.0-beta.1 JSON)
        let raw_layout = self.overlay_layout.trim().to_ascii_lowercase();
        let raw_theme = self.theme.trim().to_ascii_lowercase();
        let mig = if raw_layout.is_empty() && raw_theme.is_empty() {
            let (m_layout, m_theme, was_trans) = match self.skin.as_str() {
                "bubble" => ("duet_dialog", "morpho", false),
                "minimal" => ("floating_stream", "morpho", true),
                "vtuber_pastel" => ("signature", "pastel", false),
                "compact_ticker" => ("orbital_compact", "astral", false),
                _ => ("signature", "nocturne", false),
            };
            self.overlay_layout = m_layout.to_string();
            self.theme = m_theme.to_string();
            LegacyThemeMigration {
                theme: m_theme.to_string(),
                was_legacy: true,
                was_transparent: was_trans,
                was_custom_card: false,
            }
        } else {
            self.overlay_layout = match raw_layout.as_str() {
                "signature"
                | "spotlight_split"
                | "duet_dialog"
                | "depth_cascade"
                | "vertical_scroll"
                | "orbital_compact"
                | "floating_stream" => raw_layout,
                "broadcast_ribbon" | "card" => "signature".to_string(),
                "bubble" => "duet_dialog".to_string(),
                "compact" => "orbital_compact".to_string(),
                "stream" => "floating_stream".to_string(),
                _ => "signature".to_string(),
            };
            let m = migrate_legacy_canto_theme(&raw_theme, "nocturne");
            self.theme = m.theme.clone();
            m
        };
        if mig.was_transparent {
            self.show_stage_frame = false;
            self.panel_bg_opacity = 0.0;
        }

        self.accent_color = sanitize_hex_color(&self.accent_color, &default_board_accent(), false);
        self.accent_secondary_color = sanitize_hex_color(&self.accent_secondary_color, "", true);
        self.name_color = sanitize_hex_color(&self.name_color, "", true);
        self.text_color = sanitize_hex_color(&self.text_color, "", true);
        self.meta_color = sanitize_hex_color(&self.meta_color, "", true);
        self.stroke_color =
            sanitize_hex_color(&self.stroke_color, &default_lyrics_stroke_color(), false);
        self.bg_color = sanitize_hex_color(&self.bg_color, "", true);
        self.frame_border_color = sanitize_hex_color(&self.frame_border_color, "", true);
        self.card_bg_color = sanitize_hex_color(&self.card_bg_color, "", true);
        self.card_border_color = sanitize_hex_color(&self.card_border_color, "", true);
        self.gift_card_bg_color = sanitize_hex_color(&self.gift_card_bg_color, "", true);
        self.color_mode = sanitize_canto_color_mode(
            &self.color_mode,
            &mig,
            &self.accent_color,
            &self.bg_color,
        );

        self.desktop_opacity = clamp_f32(self.desktop_opacity, 0.15, 1.0, default_danmaku_opacity());
        self.font_scale = clamp_f32(self.font_scale, 0.7, 1.8, default_danmaku_font_scale());
        let rounded_weight = ((self.font_weight.clamp(300, 900) + 50) / 100) * 100;
        self.font_weight = rounded_weight.clamp(300, 900);
        self.name_font_scale = clamp_f32(self.name_font_scale, 0.7, 1.6, 1.0);
        self.body_font_scale = clamp_f32(self.body_font_scale, 0.7, 1.8, 1.0);
        self.gift_font_scale = clamp_f32(self.gift_font_scale, 0.7, 1.6, 1.0);
        self.meta_font_scale = clamp_f32(self.meta_font_scale, 0.65, 1.5, 1.0);
        self.status_font_scale = clamp_f32(self.status_font_scale, 0.75, 1.65, 1.0);
        self.ornament_scale = clamp_f32(self.ornament_scale, 0.6, 1.4, 1.0);
        self.avatar_mode = match self.avatar_mode.trim().to_ascii_lowercase().as_str() {
            "theme" => "theme".into(),
            "always" => "always".into(),
            "hidden" => "hidden".into(),
            _ => {
                if self.show_avatar {
                    "theme".into()
                } else {
                    "hidden".into()
                }
            }
        };
        self.show_avatar = self.avatar_mode != "hidden";
        self.avatar_size = self.avatar_size.clamp(18, 36);
        self.letter_spacing = clamp_f32(self.letter_spacing, -1.0, 6.0, 0.0);
        self.line_height = clamp_f32(self.line_height, 1.1, 1.8, default_danmaku_line_height());
        self.stroke_width = clamp_f32(self.stroke_width, 0.0, 4.0, 0.0);
        self.text_shadow_strength = clamp_f32(
            self.text_shadow_strength,
            0.0,
            1.5,
            default_danmaku_shadow_strength(),
        );
        self.window_width = self.window_width.clamp(280, 900);
        self.window_height = self.window_height.clamp(240, 1400);
        self.overlay_width = (self.overlay_width.clamp(260, 1200) & !1).max(260);
        self.overlay_height = (self.overlay_height.clamp(240, 1920) & !1).max(240);
        self.overlay_opacity =
            clamp_f32(self.overlay_opacity, 0.0, 1.0, default_danmaku_overlay_opacity());
        let card_op = self.card_bg_opacity.unwrap_or(self.overlay_opacity);
        self.card_bg_opacity = Some(clamp_f32(
            card_op,
            0.0,
            1.0,
            default_danmaku_overlay_opacity(),
        ));
        self.text_opacity = clamp_f32(self.text_opacity, 0.2, 1.0, 1.0);
        self.panel_bg_opacity = clamp_f32(
            self.panel_bg_opacity,
            0.0,
            1.0,
            default_danmaku_panel_bg_opacity(),
        );
        self.frame_opacity = clamp_f32(
            self.frame_opacity,
            0.0,
            1.0,
            default_danmaku_frame_opacity(),
        );
        self.stage_title = self.stage_title.trim().chars().take(40).collect();
        match self.stage_tilt_deg {
            None => {
                // Migrate legacy configs that had boolean tilt without an explicit angle back to upright 0°
                self.enable_stage_tilt = false;
                self.stage_tilt_deg = Some(0.0);
            }
            Some(raw_deg) => {
                let mut deg = clamp_f32(raw_deg, -6.0, 6.0, 0.0);
                if deg.abs() < 0.05 {
                    deg = 0.0;
                }
                self.stage_tilt_deg = Some(deg);
                if deg == 0.0 {
                    self.enable_stage_tilt = false;
                }
            }
        }
        self.theme_variant = self
            .theme_variant
            .trim()
            .to_ascii_lowercase()
            .chars()
            .take(32)
            .collect();
        self.bubble_width_mode = match self.bubble_width_mode.trim().to_ascii_lowercase().as_str() {
            "fit" => "fit".into(),
            "custom" => "custom".into(),
            _ => "fill".into(),
        };
        self.bubble_width_pct = self.bubble_width_pct.clamp(50, 100);
        self.message_align = match self.message_align.trim().to_ascii_lowercase().as_str() {
            "center" => "center".into(),
            "right" => "right".into(),
            _ => "left".into(),
        };
        self.backdrop_blur = self.backdrop_blur.min(20);
        self.corner_radius = self.corner_radius.min(32);
        self.card_padding = clamp_f32(self.card_padding, 0.6, 1.5, 1.0);
        self.stage_padding_scale = clamp_f32(self.stage_padding_scale, 0.65, 1.65, 1.0);
        self.item_gap = self.item_gap.clamp(2, 18);
        self.ceremony_fx_mode = match self.ceremony_fx_mode.trim().to_ascii_lowercase().as_str() {
            "off" => "off".into(),
            "guard_only" => "guard_only".into(),
            "all_paid" => "all_paid".into(),
            _ => "high_value".into(),
        };
        self.official_fx_style = match self.official_fx_style.trim().to_ascii_lowercase().as_str() {
            "theme_custom" => "theme_custom".into(),
            "canto_spotlight" => "canto_spotlight".into(),
            "off" => "off".into(),
            _ => "bilibili_official".into(),
        };
        self.official_fx_target = match self.official_fx_target.trim().to_ascii_lowercase().as_str() {
            "standalone_only" => "standalone_only".into(),
            _ => "danmaku_and_standalone".into(),
        };
        self.official_fx_scale = clamp_f32(self.official_fx_scale, 0.5, 1.35, 0.92);
        self.fx_intensity = clamp_f32(self.fx_intensity, 0.0, 1.5, 1.0);
        self.fx_quality = sanitize_fx_quality(&self.fx_quality);
        self.overlay_max_items = self.overlay_max_items.clamp(6, 80);
        self.min_gift_milli_cny = self.min_gift_milli_cny.min(100_000_000);
        self.tts_voice_uri = self.tts_voice_uri.trim().chars().take(256).collect();
        self.tts_rate = clamp_f32(self.tts_rate, 0.6, 1.8, default_danmaku_tts_rate());
        self.tts_volume = clamp_f32(self.tts_volume, 0.0, 1.0, default_danmaku_tts_volume());
        self.tts_min_gift_milli_cny = self.tts_min_gift_milli_cny.min(100_000_000);
        self.tts_max_chars = self.tts_max_chars.clamp(15, 140);

        let clean_list = |list: &mut Vec<String>| {
            let mut seen = std::collections::HashSet::new();
            let mut out = Vec::new();
            for item in list.drain(..) {
                let t = item.trim();
                if t.is_empty() || t.len() > 128 {
                    continue;
                }
                let key = t.to_ascii_lowercase();
                if seen.insert(key) {
                    out.push(t.to_string());
                    if out.len() >= 256 {
                        break;
                    }
                }
            }
            *list = out;
        };
        clean_list(&mut self.blocked_uids);
        clean_list(&mut self.blocked_keywords);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppConfig {
    pub server_port: u16,
    pub allow_lan_remote: bool,
    pub room_id: Option<u64>,
    pub auto_connect_room: bool,
    pub volume: f32,
    /// Independent Bilibili video playback volume (`0.0..=1.0`, default `0.75`) so cranking
    /// up a quiet video never blasts music when switching back to songs.
    #[serde(default = "default_video_volume")]
    pub video_volume: f32,
    pub muted: bool,
    /// Preferred audio output device name (`None` = system default; e.g. "CABLE Input (VB-Audio Virtual Cable)")
    #[serde(default)]
    pub audio_output_device: Option<String>,
    /// Idle playlist & single-track play order mode
    #[serde(default)]
    pub play_order_mode: PlayOrderMode,
    /// Active saved playlist ID used for idle playback
    #[serde(default = "default_playlist_id")]
    pub active_playlist_id: String,
    /// Master host toggle: when false, BV video items play audio-only without showing video on OBS
    pub global_video_enabled: bool,
    pub video_audio_output: VideoAudioOutput,
    /// Preferred Bilibili video quality: `"360p"` | `"480p"` | `"720p"` | `"1080p"`
    #[serde(default = "default_video_quality")]
    pub video_quality: String,
    /// Playback speed for Bilibili videos (`0.5` .. `2.0`, default `1.0`)
    #[serde(default = "default_video_playback_rate")]
    pub video_playback_rate: f32,
    pub use_idle_playlist: bool,
    pub play_next_on_error: bool,
    pub local_music_dirs: Vec<String>,
    /// Multi-room saved profiles (supports concurrent Direct WSS & OpenBLive identity codes)
    #[serde(default)]
    pub saved_rooms: Vec<SavedRoomProfile>,
    /// Audio playback backend (`native_rodio` zero-dep default, or external `mpv_ipc`)
    #[serde(default)]
    pub audio_backend: AudioBackendKind,
    /// Executable path for external `mpv` backend
    #[serde(default = "default_mpv_path")]
    pub mpv_path: String,
    /// Optional extra CLI arguments passed to `mpv`
    #[serde(default)]
    pub mpv_extra_args: String,
    /// EBU R128 loudness normalization settings
    #[serde(default)]
    pub loudness: LoudnessConfig,
    /// Enable smooth cosine audio/video fade-out when pausing (and gentle fade-in on resume)
    #[serde(default = "default_true")]
    pub pause_fade_enabled: bool,
    /// Pause fade-out duration in milliseconds (`0..=1500`, default `450ms`)
    #[serde(default = "default_pause_fade_ms")]
    pub pause_fade_ms: u32,
    /// Enable Windows SMTC / OS media transport controls
    #[serde(default = "default_true")]
    pub smtc_enabled: bool,
    /// Automatically check GitHub Releases on startup
    #[serde(default = "default_true")]
    pub auto_check_updates: bool,
    /// Minimize window to system tray instead of exiting when clicking the close (X) button
    #[serde(default = "default_true")]
    pub close_to_tray: bool,
    /// Preserve unfinished requested songs/videos queue across app restarts
    #[serde(default = "default_true")]
    pub preserve_queue_on_exit: bool,
    /// Automatically enrich missing lyrics & borrow foreign word-level romanization asynchronously across platforms
    #[serde(default = "default_true")]
    pub auto_enrich_lyrics: bool,
    /// Automatically upgrade plain line-by-line LRC to word-level karaoke asynchronously across platforms
    #[serde(default = "default_true")]
    pub upgrade_lrc_to_karaoke: bool,
    /// Global lyric lead/lag fine-tuning offset in milliseconds (`-2000..=2000`, positive = earlier)
    #[serde(default)]
    pub lyric_offset_ms: i32,
    /// Disclosed privileged Bilibili UIDs with full song-request / priority / skip / volume privileges
    #[serde(default = "default_privileged_uids")]
    pub privileged_uids: Vec<String>,
    /// Whether the user has acknowledged the in-app privileged UID disclosure banner
    #[serde(default)]
    pub privilege_notice_acknowledged: bool,
    pub diange: DiangeConfig,
    pub qiege: QiegeConfig,
    #[serde(default)]
    pub yinliang: YinliangConfig,
    #[serde(default)]
    pub shengdiao: ShengdiaoConfig,
    pub overlay: OverlayConfig,
    #[serde(default)]
    pub obs_ws: ObsWebSocketConfig,
    #[serde(default)]
    pub capture: CaptureRouterConfig,
    #[serde(default)]
    pub playercap_compat: PlayerCapCompatConfig,
    #[serde(default)]
    pub spout: SpoutConfig,
    #[serde(default)]
    pub shortcuts: ShortcutsConfig,
    #[serde(default)]
    pub danmaku: DanmakuAssistantConfig,
    pub textinfo: TextInfoConfig,
}

impl AppConfig {
    /// Returns true ONLY if the given Bilibili UID is the disclosed default test UID (`8628183`)
    /// and has not been removed by the host. Other UIDs cannot be granted privileges.
    pub fn is_privileged_uid(&self, uid: &str) -> bool {
        let trimmed = uid.trim();
        trimmed == DEFAULT_PRIVILEGED_UID
            && self
                .privileged_uids
                .iter()
                .any(|p| p.trim() == DEFAULT_PRIVILEGED_UID)
    }

    /// Sanitize all numeric bounds, loudness range, danmaku volume bounds, and privileged UIDs
    /// so invalid or non-finite values can never poison SQLite persistence or panic audio threads.
    pub fn sanitize(&mut self) {
        self.repair_mojibake();
        self.volume = if self.volume.is_finite() {
            self.volume.clamp(0.0, 1.0)
        } else {
            0.75
        };
        self.video_volume = if self.video_volume.is_finite() {
            self.video_volume.clamp(0.0, 1.0)
        } else {
            default_video_volume()
        };
        self.video_playback_rate = if self.video_playback_rate.is_finite() {
            (self.video_playback_rate.clamp(0.5, 2.0) * 100.0).round() / 100.0
        } else {
            default_video_playback_rate()
        };
        self.lyric_offset_ms = self.lyric_offset_ms.clamp(-2000, 2000);
        self.pause_fade_ms = self.pause_fade_ms.min(1500);
        self.capture.prior_holding_secs = self.capture.prior_holding_secs.min(60);
        self.capture.gsmtc_resume_grace_secs = self.capture.gsmtc_resume_grace_secs.min(30);
        {
            let mut seen = std::collections::HashSet::new();
            let mut cleaned = Vec::new();
            for raw in &self.capture.gsmtc_ignored_apps {
                let t = raw.trim();
                if t.is_empty() {
                    continue;
                }
                let key = t.to_ascii_lowercase();
                if seen.insert(key) {
                    cleaned.push(t.to_string());
                    if cleaned.len() >= 64 {
                        break;
                    }
                }
            }
            self.capture.gsmtc_ignored_apps = cleaned;
        }
        self.loudness = self.loudness.sanitized();

        let min_v = if self.yinliang.min_volume.is_finite() {
            self.yinliang.min_volume.clamp(0.0, 1.0)
        } else {
            0.05
        };
        let max_v = if self.yinliang.max_volume.is_finite() {
            self.yinliang.max_volume.clamp(min_v, 1.0)
        } else {
            1.0_f32.max(min_v)
        };
        let step = if self.yinliang.step.is_finite() {
            self.yinliang.step.clamp(0.01, 0.5)
        } else {
            0.1
        };
        self.yinliang.min_volume = min_v;
        self.yinliang.max_volume = max_v;
        self.yinliang.step = step;
        self.overlay.sanitize();
        self.spout.sanitize();
        self.shortcuts.sanitize();
        self.danmaku.sanitize();
        if self.playercap_compat.port < 1024 || self.playercap_compat.port == self.server_port {
            self.playercap_compat.port = if self.server_port == default_playercap_port() {
                8766
            } else {
                default_playercap_port()
            };
        }

        self.sanitize_privileged_uids();
    }

    /// Detect and repair UTF-8 CJK text fields that were previously misdecoded as ISO-8859-1 /
    /// Windows-1252 and saved back over HTTP (returns `true` if any field was repaired).
    pub fn repair_mojibake(&mut self) -> bool {
        let mut repaired = false;
        let mut fix = |slot: &mut String| {
            if let Some(fixed) = repair_utf8_as_latin1_mojibake(slot) {
                *slot = fixed;
                repaired = true;
            }
        };

        if let Some(ref mut dev) = self.audio_output_device {
            fix(dev);
        }
        for dir in &mut self.local_music_dirs {
            fix(dir);
        }
        for room in &mut self.saved_rooms {
            fix(&mut room.label);
        }

        fix(&mut self.diange.song_commands);
        fix(&mut self.diange.video_commands);
        fix(&mut self.diange.cancel_commands);
        fix(&mut self.diange.medal_name);
        for rule in self.diange.sources.values_mut() {
            fix(&mut rule.command);
        }

        fix(&mut self.qiege.commands);

        fix(&mut self.yinliang.volume_up_cmd);
        fix(&mut self.yinliang.volume_down_cmd);
        fix(&mut self.yinliang.volume_set_cmd);

        fix(&mut self.shengdiao.pitch_up_cmd);
        fix(&mut self.shengdiao.pitch_down_cmd);
        fix(&mut self.shengdiao.pitch_reset_cmd);

        fix(&mut self.overlay.board_title);
        fix(&mut self.overlay.marquee_custom_text);
        fix(&mut self.overlay.font_family);
        fix(&mut self.overlay.video.font_family);
        fix(&mut self.overlay.lyrics.font_family);
        fix(&mut self.overlay.effect.font_family);

        fix(&mut self.textinfo.output_dir);
        fix(&mut self.textinfo.current_template);
        fix(&mut self.textinfo.playlist_template);

        repaired
    }

    /// Effective fade-out duration in ms when pausing (0 disables fade).
    pub fn effective_pause_fade_ms(&self) -> u32 {
        if self.pause_fade_enabled {
            self.pause_fade_ms.min(1500)
        } else {
            0
        }
    }

    /// Effective gentle fade-in duration in ms when resuming (`min(pause_fade_ms, 250ms)`).
    pub fn effective_resume_fade_ms(&self) -> u32 {
        if self.pause_fade_enabled {
            self.pause_fade_ms.min(250)
        } else {
            0
        }
    }

    /// Enforce that `privileged_uids` can only be `[8628183]` (enabled) or `[]` (removed by host).
    pub fn sanitize_privileged_uids(&mut self) {
        let enabled = self
            .privileged_uids
            .iter()
            .any(|p| p.trim() == DEFAULT_PRIVILEGED_UID);
        self.privileged_uids = if enabled {
            vec![DEFAULT_PRIVILEGED_UID.to_string()]
        } else {
            Vec::new()
        };
    }

    /// Replace all persisted secrets (OBS WebSocket password + saved live room cookies/OpenBLive
    /// keys) with `REDACTED_OBS_PASSWORD` before transmitting over HTTP/WS or writing JSON backups.
    pub fn redact_secrets(&mut self) {
        if !self.obs_ws.password.is_empty() {
            self.obs_ws.password = REDACTED_OBS_PASSWORD.to_string();
        }
        for prof in &mut self.saved_rooms {
            match &mut prof.target {
                firefly_liveroom::RoomConnectionKind::BilibiliDirect {
                    cookie_override, ..
                } => {
                    if cookie_override
                        .as_deref()
                        .is_some_and(|c| !c.trim().is_empty())
                    {
                        *cookie_override = Some(REDACTED_OBS_PASSWORD.to_string());
                    }
                }
                firefly_liveroom::RoomConnectionKind::BilibiliOpenLive {
                    auth_code,
                    access_key_id,
                    access_key_secret,
                    ..
                } => {
                    if !auth_code.is_empty() {
                        *auth_code = REDACTED_OBS_PASSWORD.to_string();
                    }
                    if !access_key_id.is_empty() {
                        *access_key_id = REDACTED_OBS_PASSWORD.to_string();
                    }
                    if !access_key_secret.is_empty() {
                        *access_key_secret = REDACTED_OBS_PASSWORD.to_string();
                    }
                }
                firefly_liveroom::RoomConnectionKind::DouyinWebview { .. } => {}
                firefly_liveroom::RoomConnectionKind::DouyinRelay { ws_url, .. } => {
                    let redacted = firefly_liveroom::douyin::url_parser::redact_ws_url_tokens(ws_url);
                    if redacted != *ws_url {
                        *ws_url = redacted;
                    }
                }
            }
        }
    }

    /// Return a cloned copy with all secrets redacted.
    pub fn redacted(&self) -> Self {
        let mut out = self.clone();
        out.redact_secrets();
        out
    }

    /// Preserve existing stored secrets whenever a client echoes back `REDACTED_OBS_PASSWORD`.
    pub fn restore_redacted_secrets(&mut self, current: &AppConfig) {
        if self.obs_ws.password == REDACTED_OBS_PASSWORD {
            self.obs_ws.password = current.obs_ws.password.clone();
        }
        for prof in &mut self.saved_rooms {
            let Some(prev) = current.saved_rooms.iter().find(|p| p.id == prof.id) else {
                // Unknown room carrying raw redaction placeholder -> blank it out safely
                match &mut prof.target {
                    firefly_liveroom::RoomConnectionKind::BilibiliDirect {
                        cookie_override,
                        ..
                    } => {
                        if cookie_override.as_deref() == Some(REDACTED_OBS_PASSWORD) {
                            *cookie_override = None;
                        }
                    }
                    firefly_liveroom::RoomConnectionKind::BilibiliOpenLive {
                        auth_code,
                        access_key_id,
                        access_key_secret,
                        ..
                    } => {
                        if auth_code == REDACTED_OBS_PASSWORD {
                            auth_code.clear();
                        }
                        if access_key_id == REDACTED_OBS_PASSWORD {
                            access_key_id.clear();
                        }
                        if access_key_secret == REDACTED_OBS_PASSWORD {
                            access_key_secret.clear();
                        }
                    }
                    firefly_liveroom::RoomConnectionKind::DouyinWebview { .. }
                    | firefly_liveroom::RoomConnectionKind::DouyinRelay { .. } => {}
                }
                continue;
            };
            match (&mut prof.target, &prev.target) {
                (
                    firefly_liveroom::RoomConnectionKind::BilibiliDirect {
                        cookie_override, ..
                    },
                    firefly_liveroom::RoomConnectionKind::BilibiliDirect {
                        cookie_override: prev_cookie,
                        ..
                    },
                ) => {
                    if cookie_override.as_deref() == Some(REDACTED_OBS_PASSWORD) {
                        *cookie_override = prev_cookie.clone();
                    }
                }
                (
                    firefly_liveroom::RoomConnectionKind::BilibiliOpenLive {
                        auth_code,
                        access_key_id,
                        access_key_secret,
                        ..
                    },
                    firefly_liveroom::RoomConnectionKind::BilibiliOpenLive {
                        auth_code: prev_code,
                        access_key_id: prev_id,
                        access_key_secret: prev_sec,
                        ..
                    },
                ) => {
                    if auth_code == REDACTED_OBS_PASSWORD {
                        *auth_code = prev_code.clone();
                    }
                    if access_key_id == REDACTED_OBS_PASSWORD {
                        *access_key_id = prev_id.clone();
                    }
                    if access_key_secret == REDACTED_OBS_PASSWORD {
                        *access_key_secret = prev_sec.clone();
                    }
                }
                (
                    firefly_liveroom::RoomConnectionKind::DouyinRelay { ws_url, .. },
                    firefly_liveroom::RoomConnectionKind::DouyinRelay {
                        ws_url: prev_ws, ..
                    },
                ) => {
                    if *ws_url == firefly_liveroom::douyin::url_parser::redact_ws_url_tokens(prev_ws) {
                        *ws_url = prev_ws.clone();
                    }
                }
                _ => {
                    // Room slot changed kind (e.g. Direct <-> OpenBLive): never persist sentinel string
                    match &mut prof.target {
                        firefly_liveroom::RoomConnectionKind::BilibiliDirect {
                            cookie_override,
                            ..
                        } => {
                            if cookie_override.as_deref() == Some(REDACTED_OBS_PASSWORD) {
                                *cookie_override = None;
                            }
                        }
                        firefly_liveroom::RoomConnectionKind::BilibiliOpenLive {
                            auth_code,
                            access_key_id,
                            access_key_secret,
                            ..
                        } => {
                            if auth_code == REDACTED_OBS_PASSWORD {
                                auth_code.clear();
                            }
                            if access_key_id == REDACTED_OBS_PASSWORD {
                                access_key_id.clear();
                            }
                            if access_key_secret == REDACTED_OBS_PASSWORD {
                                access_key_secret.clear();
                            }
                        }
                        firefly_liveroom::RoomConnectionKind::DouyinWebview { .. }
                        | firefly_liveroom::RoomConnectionKind::DouyinRelay { .. } => {}
                    }
                }
            }
        }
    }
}

fn char_to_latin1_or_cp1252_byte(c: char) -> Option<u8> {
    let cp = c as u32;
    if cp <= 0xFF {
        return Some(cp as u8);
    }
    match c {
        '\u{20AC}' => Some(0x80),
        '\u{201A}' => Some(0x82),
        '\u{0192}' => Some(0x83),
        '\u{201E}' => Some(0x84),
        '\u{2026}' => Some(0x85),
        '\u{2020}' => Some(0x86),
        '\u{2021}' => Some(0x87),
        '\u{02C6}' => Some(0x88),
        '\u{2030}' => Some(0x89),
        '\u{0160}' => Some(0x8A),
        '\u{2039}' => Some(0x8B),
        '\u{0152}' => Some(0x8C),
        '\u{017D}' => Some(0x8E),
        '\u{2018}' => Some(0x91),
        '\u{2019}' => Some(0x92),
        '\u{201C}' => Some(0x93),
        '\u{201D}' => Some(0x94),
        '\u{2022}' => Some(0x95),
        '\u{2013}' => Some(0x96),
        '\u{2014}' => Some(0x97),
        '\u{02DC}' => Some(0x98),
        '\u{2122}' => Some(0x99),
        '\u{0161}' => Some(0x9A),
        '\u{203A}' => Some(0x9B),
        '\u{0153}' => Some(0x9C),
        '\u{017E}' => Some(0x9E),
        '\u{0178}' => Some(0x9F),
        _ => None,
    }
}

fn is_cjk_or_fullwidth(c: char) -> bool {
    matches!(
        c as u32,
        0x3000..=0x30FF // CJK Symbols & Punctuation, Hiragana, Katakana
            | 0x3400..=0x4DBF // CJK Unified Ideographs Extension A
            | 0x4E00..=0x9FFF // CJK Unified Ideographs
            | 0xAC00..=0xD7AF // Hangul Syllables
            | 0xF900..=0xFAFF // CJK Compatibility Ideographs
            | 0xFF00..=0xFFEF // Halfwidth and Fullwidth Forms
    )
}

fn repair_utf8_as_latin1_mojibake_once(input: &str) -> Option<String> {
    if input.is_ascii() {
        return None;
    }
    let mut out = String::with_capacity(input.len());
    let mut seg_bytes: Vec<u8> = Vec::new();
    let mut seg_chars = String::new();
    let mut seg_has_high = false;
    let mut changed = false;

    let flush_segment = |out: &mut String,
                         seg_bytes: &mut Vec<u8>,
                         seg_chars: &mut String,
                         seg_has_high: &mut bool,
                         changed: &mut bool| {
        if seg_chars.is_empty() {
            return;
        }
        if *seg_has_high {
            if let Ok(decoded) = std::str::from_utf8(seg_bytes) {
                if decoded.chars().count() < seg_chars.chars().count()
                    && decoded.chars().any(is_cjk_or_fullwidth)
                {
                    out.push_str(decoded);
                    *changed = true;
                    seg_bytes.clear();
                    seg_chars.clear();
                    *seg_has_high = false;
                    return;
                }
            }
        }
        out.push_str(seg_chars);
        seg_bytes.clear();
        seg_chars.clear();
        *seg_has_high = false;
    };

    for ch in input.chars() {
        if let Some(b) = char_to_latin1_or_cp1252_byte(ch) {
            if b >= 0x80 {
                seg_has_high = true;
            }
            seg_bytes.push(b);
            seg_chars.push(ch);
        } else {
            flush_segment(
                &mut out,
                &mut seg_bytes,
                &mut seg_chars,
                &mut seg_has_high,
                &mut changed,
            );
            out.push(ch);
        }
    }
    flush_segment(
        &mut out,
        &mut seg_bytes,
        &mut seg_chars,
        &mut seg_has_high,
        &mut changed,
    );

    if changed {
        Some(out)
    } else {
        None
    }
}

/// Detect and safely repair UTF-8 CJK strings that were misdecoded as ISO-8859-1 / Windows-1252
/// (e.g., when a legacy HTTP client without UTF-8 default parses JSON lacking `; charset=utf-8`).
/// Genuine ASCII, valid CJK, and Western European strings (`Café`, `Über`) remain untouched.
pub fn repair_utf8_as_latin1_mojibake(input: &str) -> Option<String> {
    let first = repair_utf8_as_latin1_mojibake_once(input)?;
    match repair_utf8_as_latin1_mojibake_once(&first) {
        Some(second) => Some(second),
        None => Some(first),
    }
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            server_port: 29580,
            allow_lan_remote: true,
            room_id: None,
            auto_connect_room: false,
            volume: 0.75,
            video_volume: default_video_volume(),
            muted: false,
            audio_output_device: None,
            play_order_mode: PlayOrderMode::Sequential,
            active_playlist_id: default_playlist_id(),
            global_video_enabled: true,
            video_audio_output: VideoAudioOutput::ObsOverlay,
            video_quality: default_video_quality(),
            video_playback_rate: default_video_playback_rate(),
            use_idle_playlist: true,
            play_next_on_error: true,
            local_music_dirs: Vec::new(),
            saved_rooms: Vec::new(),
            audio_backend: AudioBackendKind::NativeRodio,
            mpv_path: default_mpv_path(),
            mpv_extra_args: String::new(),
            loudness: LoudnessConfig::default(),
            pause_fade_enabled: true,
            pause_fade_ms: default_pause_fade_ms(),
            smtc_enabled: true,
            auto_check_updates: true,
            close_to_tray: true,
            preserve_queue_on_exit: true,
            auto_enrich_lyrics: true,
            upgrade_lrc_to_karaoke: true,
            lyric_offset_ms: 0,
            privileged_uids: default_privileged_uids(),
            privilege_notice_acknowledged: false,
            diange: DiangeConfig::default(),
            qiege: QiegeConfig::default(),
            yinliang: YinliangConfig::default(),
            shengdiao: ShengdiaoConfig::default(),
            overlay: OverlayConfig::default(),
            obs_ws: ObsWebSocketConfig::default(),
            capture: CaptureRouterConfig::default(),
            playercap_compat: PlayerCapCompatConfig::default(),
            spout: SpoutConfig::default(),
            shortcuts: ShortcutsConfig::default(),
            danmaku: DanmakuAssistantConfig::default(),
            textinfo: TextInfoConfig::default(),
        }
    }
}

#[cfg(test)]
mod effect_config_tests {
    use super::*;

    #[test]
    fn effect_and_playercap_configs_deserialize_with_safe_defaults_and_sanitize() {
        // Legacy v0.4.0 JSON without `overlay.effect` or `playercap_compat`
        let mut legacy_val = serde_json::to_value(AppConfig::default()).unwrap();
        legacy_val.as_object_mut().unwrap().remove("playercap_compat");
        legacy_val["overlay"].as_object_mut().unwrap().remove("effect");

        let mut cfg: AppConfig = serde_json::from_value(legacy_val).unwrap();
        assert_eq!(cfg.overlay.effect.mode, "fume");
        assert!(cfg.overlay.effect.transparent);
        assert!(cfg.overlay.effect.audio_reactive);
        assert!(!cfg.playercap_compat.enabled);
        assert_eq!(cfg.playercap_compat.port, 8765);

        // Adversarial / out-of-range inputs sanitized safely
        cfg.overlay.effect.mode = "invalid_hack".into();
        cfg.overlay.effect.lyrics_font_scale = f32::NAN;
        cfg.overlay.effect.render_scale = 1.6; // snaps to 1.5
        cfg.overlay.effect.beat_strength = 99.0;
        cfg.overlay.effect.width = 100;
        cfg.playercap_compat.port = cfg.server_port;
        cfg.sanitize();

        assert_eq!(cfg.overlay.effect.mode, "fume");
        assert_eq!(cfg.overlay.effect.lyrics_font_scale, 1.0);
        assert_eq!(cfg.overlay.effect.render_scale, 1.5);
        assert_eq!(cfg.overlay.effect.beat_strength, 2.0);
        assert_eq!(cfg.overlay.effect.width, 360);
        assert_ne!(cfg.playercap_compat.port, cfg.server_port);

        // Multi-aspect resolutions (16:10, 21:9, 32:9, 2K/4K 9:16 portrait) must pass untouched
        for (w, h) in [
            (2560, 1600),
            (3440, 1440),
            (5120, 1440),
            (1080, 1920),
            (1440, 2560),
            (2160, 3840),
            (540, 960),
        ] {
            cfg.overlay.effect.width = w;
            cfg.overlay.effect.height = h;
            cfg.sanitize();
            assert_eq!((cfg.overlay.effect.width, cfg.overlay.effect.height), (w, h));
        }

        // Mod visualizer ids (`mod:...`) must pass sanitize untouched
        cfg.overlay.effect.mode = "mod:visualizer52hz:52hz".into();
        cfg.sanitize();
        assert_eq!(cfg.overlay.effect.mode, "mod:visualizer52hz:52hz");
    }

    fn simulate_latin1_mojibake(utf8: &str) -> String {
        utf8.as_bytes().iter().map(|&b| b as char).collect()
    }

    #[test]
    fn mojibake_repair_heals_latin1_and_cp1252_without_false_positives() {
        // Exact ISO-8859-1 corruption (including C1 control bytes 0x80..0x9F from PowerShell 5.1)
        let samples = [
            "音量调大|大声点",
            "音量调小|小声点",
            "音量",
            "正在播放：{title} - {artist}（点播：{user}）",
            "点b歌",
            "点伴奏",
            "直播间点歌台",
            "取消点歌|撤回点歌",
            "切歌|下一首",
            "微软雅黑",
        ];
        for orig in samples {
            let garbled = simulate_latin1_mojibake(orig);
            assert_ne!(garbled, orig);
            assert_eq!(
                repair_utf8_as_latin1_mojibake(&garbled).as_deref(),
                Some(orig),
                "failed to repair ISO-8859-1 mojibake for {orig}"
            );
        }

        // Windows-1252 punctuation mapping (`0x82 -> U+201A`, `0x9F -> U+0178`, `0x87 -> U+2021`)
        assert_eq!(
            repair_utf8_as_latin1_mojibake("ç\u{201A}¹bæ\u{00AD}\u{008C}").as_deref(),
            Some("点b歌")
        );
        assert_eq!(
            repair_utf8_as_latin1_mojibake("é\u{0178}³é\u{2021}\u{008F}").as_deref(),
            Some("音量")
        );

        // Mixed string where user manually re-typed part of the value
        let mixed = format!("点歌|{}", simulate_latin1_mojibake("点播"));
        assert_eq!(
            repair_utf8_as_latin1_mojibake(&mixed).as_deref(),
            Some("点歌|点播")
        );

        // Untouched valid strings: ASCII, valid Chinese, Western European accents, currency symbols
        for clean in [
            "欧拉",
            "点歌|点播",
            "1080p",
            "Café",
            "Beyoncé",
            "Über",
            "naïve",
            "¥30",
            "",
        ] {
            assert_eq!(
                repair_utf8_as_latin1_mojibake(clean),
                None,
                "false positive repair on clean string {clean:?}"
            );
        }

        // Full AppConfig + SQLite Storage auto-repair & re-persist
        let storage = crate::storage::Storage::open_in_memory().unwrap();
        let mut broken = AppConfig::default();
        broken.overlay.board_title = simulate_latin1_mojibake("直播间点歌台");
        broken.yinliang.volume_up_cmd = simulate_latin1_mojibake("音量调大|大声点");
        broken.yinliang.volume_set_cmd = simulate_latin1_mojibake("音量");
        broken.textinfo.current_template =
            simulate_latin1_mojibake("正在播放：{title} - {artist}（点播：{user}）");
        broken
            .diange
            .sources
            .get_mut("kugou-instr")
            .unwrap()
            .command = simulate_latin1_mojibake("点伴奏");
        storage.save_config(&broken).unwrap();

        let healed = storage.load_config();
        assert_eq!(healed.overlay.board_title, "直播间点歌台");
        assert_eq!(healed.yinliang.volume_up_cmd, "音量调大|大声点");
        assert_eq!(healed.yinliang.volume_set_cmd, "音量");
        assert_eq!(
            healed.textinfo.current_template,
            "正在播放：{title} - {artist}（点播：{user}）"
        );
        assert_eq!(healed.diange.sources["kugou-instr"].command, "点伴奏");

        // Second load must see already-persisted clean text (no further repair needed)
        let mut reloaded = storage.load_config();
        assert!(!reloaded.repair_mojibake());
    }

    #[test]
    fn spout_config_defaults_backward_compat_sanitize_and_presets() {
        // Legacy JSON missing `spout` must deserialize cleanly with safe defaults
        let mut legacy = serde_json::to_value(AppConfig::default()).unwrap();
        legacy.as_object_mut().unwrap().remove("spout");
        let mut cfg: AppConfig = serde_json::from_value(legacy).unwrap();
        assert!(!cfg.spout.master_enabled);
        assert_eq!(cfg.spout.stage_composite.sender_name, "Canto - Stage");
        assert_eq!(cfg.spout.stage_composite.fx.alpha_mode, SpoutAlphaMode::Straight);
        assert_eq!(cfg.spout.effect_layer_mode, SpoutEffectLayerMode::Full);

        // Adversarial bounds & non-ASCII sender names
        cfg.spout.stage_composite.sender_name = "歌匣\\舞台:1".into();
        cfg.spout.stage_composite.width = 5121;
        cfg.spout.stage_composite.height = 101;
        cfg.spout.stage_composite.target_fps = 500;
        cfg.spout.stage_composite.fx.gamma = f32::NAN;
        cfg.spout.stage_composite.fx.bloom_intensity = 9.0;
        cfg.spout.composite_options.board_corner = "invalid".into();
        cfg.spout.composite_options.board_scale = f32::INFINITY;
        cfg.spout.board.sender_name = "全中文点歌板".into();
        cfg.sanitize();

        assert_eq!(cfg.spout.stage_composite.sender_name, "1");
        assert_eq!(cfg.spout.board.sender_name, "Canto - Board");
        assert_eq!(cfg.spout.stage_composite.width, 5120);
        assert_eq!(cfg.spout.stage_composite.height, 256);
        assert_eq!(cfg.spout.stage_composite.target_fps, 120);
        assert_eq!(cfg.spout.stage_composite.fx.gamma, 1.0);
        assert_eq!(cfg.spout.stage_composite.fx.bloom_intensity, 2.0);
        assert_eq!(cfg.spout.composite_options.board_corner, "top_right");
        assert_eq!(cfg.spout.composite_options.board_scale, 0.85);

        // Multi-aspect resolutions pass untouched (even-aligned)
        for (w, h) in [(1920, 1080), (2560, 1600), (3440, 1440), (5120, 1440), (1080, 1920), (1440, 2560)] {
            cfg.spout.effect.width = w;
            cfg.spout.effect.height = h;
            cfg.sanitize();
            assert_eq!((cfg.spout.effect.width, cfg.spout.effect.height), (w, h));
        }

        // One-click presets
        assert!(cfg.spout.apply_preset("shoost_sandwich"));
        assert!(cfg.spout.master_enabled);
        assert_eq!(cfg.spout.effect_layer_mode, SpoutEffectLayerMode::SplitBgFg);
        assert!(cfg.spout.effect.enabled && cfg.spout.stage_light.enabled && cfg.spout.board.enabled);
        assert!(!cfg.spout.stage_composite.enabled);
        assert_eq!(cfg.spout.board.fx.alpha_mode, SpoutAlphaMode::UnityBlendCompat);
        assert_eq!(cfg.spout.effect.fx.alpha_mode, SpoutAlphaMode::UnityBlendCompat);
        assert_eq!(cfg.spout.stage_light.fx.alpha_mode, SpoutAlphaMode::UnityBlendCompat);

        assert!(cfg.spout.apply_preset("vts_light"));
        assert_eq!(cfg.spout.board.fx.alpha_mode, SpoutAlphaMode::Straight);
        assert_eq!(cfg.spout.lyrics.fx.alpha_mode, SpoutAlphaMode::Straight);
        assert_eq!(cfg.spout.spectrum.fx.alpha_mode, SpoutAlphaMode::Straight);

        assert!(cfg.spout.apply_preset("obs_high_fps"));
        assert_eq!(cfg.spout.board.fx.alpha_mode, SpoutAlphaMode::Straight);
        assert_eq!(cfg.spout.effect.fx.alpha_mode, SpoutAlphaMode::Straight);
        assert_eq!(cfg.spout.video.fx.alpha_mode, SpoutAlphaMode::Straight);

        // Legacy composite migration: missing landscape_layout migrates from board_corner/board_scale
        // and locks video z_index strictly below HUD!
        let legacy_comp_json = r#"{
            "include_effect": true,
            "include_lyrics": true,
            "include_board": true,
            "include_spectrum": true,
            "include_video": true,
            "board_corner": "bottom_left",
            "board_scale": 1.15
        }"#;
        let mut legacy_comp: SpoutCompositeConfig = serde_json::from_str(legacy_comp_json).unwrap();
        legacy_comp.sanitize();
        let land = legacy_comp.effective_landscape_layout();
        assert!((land.board.x - 0.16).abs() < 1e-3);
        assert!((land.board.y - 0.76).abs() < 1e-3);
        assert!((land.board.scale - 1.15).abs() < 1e-3);
        assert!(land.spectrum.x > 0.7, "bottom_left board should shift spectrum right");
        assert!(land.video.z_index <= 10 && land.board.z_index >= 20);

        // Adversarial video z_index > HUD gets clamped strictly below HUD
        legacy_comp.landscape_layout.as_mut().unwrap().video.z_index = 99;
        legacy_comp.landscape_layout.as_mut().unwrap().board.z_index = 5;
        legacy_comp.sanitize();
        assert_eq!(legacy_comp.effective_landscape_layout().video.z_index, 10);
        assert_eq!(legacy_comp.effective_landscape_layout().board.z_index, 20);

        // VTuber 2-layer sandwich preset preserves user's alpha_mode & custom layouts!
        cfg.spout.stage_composite.fx.alpha_mode = SpoutAlphaMode::UnityBlendCompat;
        cfg.spout.composite_options.landscape_layout.as_mut().unwrap().board.x = 0.25;
        assert!(cfg.spout.apply_preset("vtuber_2layer"));
        assert!(cfg.spout.stage_composite.enabled);
        assert!(!cfg.spout.effect.enabled && !cfg.spout.stage_light.enabled);
        assert_eq!(
            cfg.spout.composite_options.effect_layer_mode,
            CompositeEffectLayerMode::FgOnly
        );
        assert!(cfg.spout.composite_options.include_stage_light);
        assert_eq!(
            cfg.spout.stage_composite.fx.alpha_mode,
            SpoutAlphaMode::UnityBlendCompat,
            "layout preset must NOT clobber user's chosen alpha_mode"
        );
        assert!(
            (cfg.spout.composite_options.effective_landscape_layout().board.x - 0.25).abs() < 1e-3,
            "layout preset must preserve user's custom widget placements"
        );

        assert!(cfg.spout.apply_preset("stage_simple"));
        assert!(cfg.spout.stage_composite.enabled);
        assert_eq!(
            cfg.spout.composite_options.effect_layer_mode,
            CompositeEffectLayerMode::Full
        );
        assert_eq!(
            cfg.spout.stage_composite.fx.alpha_mode,
            SpoutAlphaMode::UnityBlendCompat,
            "stage_simple must preserve user's chosen alpha_mode"
        );
        assert!(!cfg.spout.effect.enabled && !cfg.spout.board.enabled);
        assert!(!cfg.spout.apply_preset("unknown_preset"));

        // Serde round-trip for `unity_blend_compat`
        let ser = serde_json::to_string(&SpoutAlphaMode::UnityBlendCompat).unwrap();
        assert_eq!(ser, "\"unity_blend_compat\"");
        let de: SpoutAlphaMode = serde_json::from_str(&ser).unwrap();
        assert_eq!(de, SpoutAlphaMode::UnityBlendCompat);
    }

    #[test]
    fn lyrics_widget_config_backward_compat_and_sanitize() {
        // Legacy v1.1.1 payload with integer stroke_width and none of the new v1.2 fields
        let legacy_json = r##"{
            "theme": "firefly",
            "accent_color": "#f5b95f",
            "text_color": "#ffffff",
            "width": 780,
            "scale": 1.0,
            "font_scale": 1.2,
            "opacity": 0.98,
            "corner_radius": 18,
            "align": "center",
            "show_prev_next": true,
            "show_translation": true,
            "enable_animations": true,
            "effect_style": "spring_glow",
            "stroke_width": 2,
            "active_glow": true
        }"##;
        let mut parsed: LyricsWidgetConfig =
            serde_json::from_str(legacy_json).expect("legacy lyrics json parses");
        parsed.sanitize();
        assert_eq!(parsed.theme, "nocturne");
        assert_eq!(parsed.effect_style, "morpho_drift");
        assert_eq!(parsed.word_motion, "bounce");
        assert_eq!(parsed.color_mode, "theme_native");
        assert_eq!(parsed.show_stage_frame, Some(false));
        assert_eq!(parsed.text_opacity, 1.0);
        assert_eq!(parsed.stage_fx_intensity, 1.0);
        assert!(parsed.audio_reactive);
        assert_eq!(parsed.stroke_width, 2.0);
        assert_eq!(parsed.stroke_color, "#000000");
        assert_eq!(parsed.letter_spacing, 1.0);
        assert_eq!(parsed.line_height, 1.45);
        assert_eq!(parsed.font_weight, 800);
        assert_eq!(parsed.glow_intensity, 1.0);
        assert_eq!(parsed.motion_intensity, 1.0);

        // Legacy transparent theme preserves zero-frame pure transparent behavior
        let mut legacy_trans: LyricsWidgetConfig =
            serde_json::from_str(r#"{"theme":"transparent","bg_opacity":0.85}"#).unwrap();
        legacy_trans.sanitize();
        assert_eq!(legacy_trans.theme, "morpho");
        assert_eq!(legacy_trans.show_stage_frame, Some(false));
        assert!((legacy_trans.bg_opacity - 0.0).abs() < 1e-4);

        // New Couture 4-layer hollow frame + 4 independent lyric section font scalers
        let mut cfg = AppConfig::default();
        cfg.overlay.lyrics.theme = "playbill".into();
        cfg.overlay.lyrics.effect_style = "vertical_scroll".into();
        cfg.overlay.lyrics.word_motion = "ink".into();
        cfg.overlay.lyrics.color_mode = "cover_auto".into();
        cfg.overlay.lyrics.accent_secondary_color = "#FF99CC".into();
        cfg.overlay.lyrics.stroke_color = "not-a-hex".into();
        cfg.overlay.lyrics.text_opacity = 0.05;
        cfg.overlay.lyrics.bg_opacity = 0.0;
        cfg.overlay.lyrics.show_stage_frame = Some(true);
        cfg.overlay.lyrics.frame_opacity = 0.92;
        cfg.overlay.lyrics.ornament_scale = 2.5;
        cfg.overlay.lyrics.trans_font_scale = Some(1.4);
        cfg.overlay.lyrics.roma_font_scale = Some(0.2);
        cfg.overlay.lyrics.context_font_scale = Some(1.1);
        cfg.overlay.lyrics.stage_fx_intensity = 3.5;
        cfg.overlay.lyrics.letter_spacing = 99.0;
        cfg.overlay.lyrics.line_height = f32::NAN;
        cfg.overlay.lyrics.font_weight = 540;
        cfg.overlay.lyrics.stroke_width = 2.5;
        cfg.overlay.lyrics.glow_intensity = 5.0;
        cfg.overlay.lyrics.motion_intensity = -1.0;
        cfg.overlay.lyrics.backdrop_blur = 60;
        cfg.sanitize();

        assert_eq!(cfg.overlay.lyrics.theme, "playbill");
        assert_eq!(cfg.overlay.lyrics.effect_style, "vertical_scroll");
        assert_eq!(cfg.overlay.lyrics.word_motion, "ink");
        assert_eq!(cfg.overlay.lyrics.color_mode, "theme_native");
        assert_eq!(cfg.overlay.lyrics.accent_secondary_color, "#ff99cc");
        assert_eq!(cfg.overlay.lyrics.stroke_color, "#000000");
        assert_eq!(cfg.overlay.lyrics.text_opacity, 0.2);
        assert_eq!(cfg.overlay.lyrics.bg_opacity, 0.0);
        assert_eq!(cfg.overlay.lyrics.show_stage_frame, Some(true));
        assert!((cfg.overlay.lyrics.frame_opacity - 0.92).abs() < 1e-4);
        assert!((cfg.overlay.lyrics.ornament_scale - 1.4).abs() < 1e-4);
        assert_eq!(cfg.overlay.lyrics.trans_font_scale, Some(1.4));
        assert_eq!(cfg.overlay.lyrics.roma_font_scale, Some(0.55));
        assert_eq!(cfg.overlay.lyrics.context_font_scale, Some(1.1));
        assert_eq!(cfg.overlay.lyrics.stage_fx_intensity, 1.8);
        assert_eq!(cfg.overlay.lyrics.letter_spacing, 16.0);
        assert_eq!(cfg.overlay.lyrics.line_height, 1.45);
        assert_eq!(cfg.overlay.lyrics.font_weight, 500);
        assert_eq!(cfg.overlay.lyrics.stroke_width, 2.5);
        assert_eq!(cfg.overlay.lyrics.glow_intensity, 2.0);
        assert_eq!(cfg.overlay.lyrics.motion_intensity, 0.2);
        assert_eq!(cfg.overlay.lyrics.backdrop_blur, 24);
    }

    #[test]
    fn video_volume_defaults_cleanly_on_legacy_json_and_sanitizes_bounds() {
        let mut legacy = serde_json::to_value(AppConfig::default()).unwrap();
        legacy.as_object_mut().unwrap().remove("video_volume");
        let mut parsed: AppConfig = serde_json::from_value(legacy).unwrap();
        assert!((parsed.video_volume - 0.75).abs() < 1e-6);

        parsed.video_volume = 1.9;
        parsed.sanitize();
        assert_eq!(parsed.video_volume, 1.0);

        parsed.video_volume = -0.25;
        parsed.sanitize();
        assert_eq!(parsed.video_volume, 0.0);

        parsed.video_volume = f32::NAN;
        parsed.sanitize();
        assert!((parsed.video_volume - 0.75).abs() < 1e-6);
    }

    #[test]
    fn composite_plane_assignments_and_v130_backward_compat() {
        // Legacy v1.3.0 JSON with `include_effect: false` must NEVER accidentally turn effect back on!
        let legacy_off = r#"{
            "include_effect": false,
            "effect_layer_mode": "fg_only",
            "include_stage_light": true,
            "include_lyrics": true,
            "include_board": true,
            "include_spectrum": true,
            "include_video": true
        }"#;
        let mut parsed_off: SpoutCompositeConfig = serde_json::from_str(legacy_off).unwrap();
        parsed_off.sanitize();
        assert!(!parsed_off.effective_include_effect_bg());
        assert!(!parsed_off.effective_include_effect_lyrics());
        assert!(!parsed_off.include_effect);
        assert_eq!(parsed_off.plane_assignments.effect_bg, CompositePlane::Back);
        assert_eq!(parsed_off.plane_assignments.effect_lyrics, CompositePlane::Front);
        assert_eq!(parsed_off.plane_assignments.stage_light, CompositePlane::Back);
        assert_eq!(parsed_off.plane_assignments.board, CompositePlane::Front);
        assert_eq!(parsed_off.lyric_auto_plane_rule, CompositeLyricAutoPlaneRule::Manual);

        // Legacy v1.3.0 JSON with `include_effect: true` enables both BG and Effect Lyrics
        let legacy_on = r#"{ "include_effect": true, "effect_layer_mode": "fg_only" }"#;
        let mut parsed_on: SpoutCompositeConfig = serde_json::from_str(legacy_on).unwrap();
        parsed_on.sanitize();
        assert!(parsed_on.effective_include_effect_bg());
        assert!(parsed_on.effective_include_effect_lyrics());

        // Independent Effect BG OFF + Effect Lyrics ON syncs legacy `include_effect = true`
        parsed_on.include_effect_bg = Some(false);
        parsed_on.include_effect_lyrics = Some(true);
        parsed_on.plane_assignments.effect_lyrics = CompositePlane::Back;
        parsed_on.sanitize();
        assert!(parsed_on.include_effect);
        assert!(!parsed_on.effective_include_effect_bg());
        assert!(parsed_on.effective_include_effect_lyrics());
        assert_eq!(parsed_on.plane_assignments.effect_lyrics, CompositePlane::Back);

        // Both explicitly OFF syncs legacy `include_effect = false`
        parsed_on.include_effect_lyrics = Some(false);
        parsed_on.sanitize();
        assert!(!parsed_on.include_effect);
    }

    #[test]
    fn shortcuts_config_normalizes_validates_global_safety_and_preserves_legacy_json() {
        // Legacy JSON lacking `shortcuts` field must deserialize with safe defaults
        let mut legacy = serde_json::to_value(AppConfig::default()).unwrap();
        legacy.as_object_mut().unwrap().remove("shortcuts");
        let parsed: AppConfig = serde_json::from_value(legacy).unwrap();
        assert!(parsed.shortcuts.global_enabled);
        assert!(parsed.shortcuts.lock_in_app_when_locked);
        assert!(parsed.shortcuts.auto_lock_fullscreen_game);
        assert!(parsed.shortcuts.bindings.is_empty());
        assert!(parsed
            .shortcuts
            .auto_lock_exempt_apps
            .iter()
            .any(|p| p.eq_ignore_ascii_case("obs64.exe")));
        assert!(parsed
            .shortcuts
            .auto_lock_exempt_apps
            .iter()
            .any(|p| p.eq_ignore_ascii_case("Shoost.exe")));

        // Canonical modifier ordering & DOM code normalization
        assert_eq!(
            normalize_shortcut_combo("alt + ctrl + keyp").as_deref(),
            Some("Ctrl+Alt+P")
        );
        assert_eq!(
            normalize_shortcut_combo("shift + alt + bracketleft").as_deref(),
            Some("Alt+Shift+[")
        );
        assert_eq!(
            normalize_shortcut_combo("control + digit0").as_deref(),
            Some("Ctrl+0")
        );
        assert_eq!(
            normalize_shortcut_combo("alt + right").as_deref(),
            Some("Alt+ArrowRight")
        );
        assert_eq!(normalize_shortcut_combo("Ctrl+Alt"), None); // modifier-only rejected

        // Global hotkey safety guardrails: block bare Space/letters/Shift+A/F12, allow Ctrl+Alt+P, F10, MediaPlayPause
        assert!(!is_valid_global_hotkey("Space"));
        assert!(!is_valid_global_hotkey("M"));
        assert!(!is_valid_global_hotkey("Shift+M"));
        assert!(!is_valid_global_hotkey("F12"));
        assert!(!is_valid_global_hotkey("Ctrl+Alt+F12"));
        assert!(is_valid_global_hotkey("Ctrl+Alt+F10"));
        assert!(is_valid_global_hotkey("F9"));
        assert!(is_valid_global_hotkey("MediaPlayPause"));
        assert!(is_valid_global_hotkey("Ctrl+Alt+Space"));

        // Sanitize keeps explicit app unbind `Some("")`, strips invalid globals, dedupes process lists
        let mut cfg = AppConfig::default();
        cfg.shortcuts.bindings.insert(
            "PLAY_PAUSE".into(),
            ShortcutBinding {
                app: Some("".into()),
                global: Some("space".into()), // unsafe bare Space global -> stripped!
            },
        );
        cfg.shortcuts.bindings.insert(
            "toggle_hotkey_lock".into(),
            ShortcutBinding {
                app: Some("shift+alt+keyl".into()),
                global: Some("alt+ctrl+f10".into()),
            },
        );
        cfg.shortcuts.bindings.insert(
            "bad-action!".into(),
            ShortcutBinding {
                app: Some("Ctrl+K".into()),
                global: None,
            },
        );
        cfg.shortcuts.auto_lock_apps = vec![
            " YuanShen.exe ".into(),
            "yuanshen.exe".into(),
            "".into(),
            "League of Legends.exe".into(),
        ];
        cfg.sanitize();

        let pp = cfg.shortcuts.bindings.get("play_pause").unwrap();
        assert_eq!(pp.app.as_deref(), Some(""));
        assert_eq!(pp.global, None);

        let lock = cfg.shortcuts.bindings.get("toggle_hotkey_lock").unwrap();
        assert_eq!(lock.app.as_deref(), Some("Alt+Shift+L"));
        assert_eq!(lock.global.as_deref(), Some("Ctrl+Alt+F10"));
        assert!(!cfg.shortcuts.bindings.contains_key("bad-action!"));
        assert_eq!(
            cfg.shortcuts.auto_lock_apps,
            vec!["YuanShen.exe", "League of Legends.exe"]
        );
    }

    #[test]
    fn danmaku_config_preserves_legacy_json_and_sanitizes_bounds() {
        let mut legacy = serde_json::to_value(AppConfig::default()).unwrap();
        legacy.as_object_mut().unwrap().remove("danmaku");
        legacy["spout"].as_object_mut().unwrap().remove("danmaku");
        legacy["spout"]["composite_options"]
            .as_object_mut()
            .unwrap()
            .remove("include_danmaku");
        legacy["spout"]["composite_options"]["plane_assignments"]
            .as_object_mut()
            .unwrap()
            .remove("danmaku");
        legacy["spout"]["composite_options"]["landscape_layout"]
            .as_object_mut()
            .unwrap()
            .remove("danmaku");

        let mut parsed: AppConfig = serde_json::from_value(legacy).unwrap();
        assert!(parsed.danmaku.enabled);
        assert_eq!(parsed.danmaku.skin, "theater");
        assert_eq!(parsed.danmaku.overlay_layout, "signature");
        assert!(!parsed.danmaku.enable_stage_tilt);
        assert!(parsed.danmaku.highlight_latest);
        assert!(parsed.danmaku.show_online_count);
        assert!(parsed.danmaku.show_ornaments);
        assert!(parsed.danmaku.ambient_motion_enabled);
        assert_eq!(parsed.danmaku.avatar_mode, "theme");
        assert_eq!(parsed.danmaku.color_mode, "theme_native");
        assert_eq!(parsed.danmaku.enter_mode, DanmakuEnterMode::Ticker);
        assert!(parsed.danmaku.hide_lottery_danmaku);
        assert_eq!(parsed.danmaku.overlay_width, 480);
        assert_eq!(parsed.danmaku.overlay_height, 720);
        assert!(parsed.danmaku.spout_static_stickers);
        assert!(!parsed.danmaku.spout_freeze_stickers);
        assert!(!parsed.danmaku.tts_enabled);
        assert_eq!(parsed.danmaku.tts_min_gift_milli_cny, 1_000);
        assert_eq!(parsed.danmaku.tts_max_chars, 60);
        assert!(!parsed.spout.danmaku.enabled);
        assert_eq!(parsed.spout.danmaku.sender_name, "Canto - Danmaku");
        assert!(!parsed.spout.composite_options.include_danmaku);
        assert_eq!(
            parsed.spout.composite_options.plane_assignments.danmaku,
            CompositePlane::Front
        );

        parsed.danmaku.skin = "unknown_skin".into();
        parsed.danmaku.desktop_opacity = f32::NAN;
        parsed.danmaku.font_scale = 5.0;
        parsed.danmaku.window_width = 50;
        parsed.danmaku.window_height = 9999;
        parsed.danmaku.overlay_width = 101;
        parsed.danmaku.overlay_height = 9999;
        parsed.danmaku.overlay_opacity = -3.0;
        parsed.danmaku.overlay_max_items = 999;
        parsed.danmaku.tts_rate = f32::INFINITY;
        parsed.danmaku.tts_volume = 3.5;
        parsed.danmaku.tts_max_chars = 5;
        parsed.danmaku.blocked_uids = vec![" 123 ".into(), "123".into(), "".into(), "456".into()];
        parsed.sanitize();

        assert_eq!(parsed.danmaku.skin, "theater");
        assert!((parsed.danmaku.desktop_opacity - 0.88).abs() < 1e-4);
        assert!((parsed.danmaku.font_scale - 1.8).abs() < 1e-4);
        assert_eq!(parsed.danmaku.window_width, 280);
        assert_eq!(parsed.danmaku.window_height, 1400);
        assert_eq!(parsed.danmaku.overlay_width, 260);
        assert_eq!(parsed.danmaku.overlay_height, 1920);
        assert!((parsed.danmaku.overlay_opacity - 0.0).abs() < 1e-4);
        assert_eq!(parsed.danmaku.overlay_max_items, 80);
        assert!((parsed.danmaku.tts_rate - 1.05).abs() < 1e-4);
        assert!((parsed.danmaku.tts_volume - 1.0).abs() < 1e-4);
        assert_eq!(parsed.danmaku.tts_max_chars, 15);
        assert_eq!(parsed.danmaku.blocked_uids, vec!["123", "456"]);
    }

    #[test]
    fn unified_couture_8_suite_migration_is_lossless_and_idempotent_for_board_lyrics_and_danmaku() {
        // Legacy Song Board ("bar", opacity 0.81, no board_layout / bg_opacity) -> broadcast_bar + astral
        let mut legacy = serde_json::to_value(AppConfig::default()).unwrap();
        let ov = legacy["overlay"].as_object_mut().unwrap();
        ov.insert("theme".into(), serde_json::json!("bar"));
        ov.insert("opacity".into(), serde_json::json!(0.81));
        ov.remove("board_layout");
        ov.remove("bg_opacity");
        ov.remove("text_opacity");

        // Legacy Danmaku ("vtuber_pastel", overlay_opacity 0.65, no overlay_layout / theme / card_bg_opacity)
        let dm = legacy["danmaku"].as_object_mut().unwrap();
        dm.insert("skin".into(), serde_json::json!("vtuber_pastel"));
        dm.insert("overlay_opacity".into(), serde_json::json!(0.65));
        dm.remove("overlay_layout");
        dm.remove("theme");
        dm.remove("card_bg_opacity");
        dm.remove("accent_color");

        let mut migrated: AppConfig = serde_json::from_value(legacy).unwrap();
        migrated.sanitize();

        assert_eq!(migrated.overlay.board_layout, "broadcast_bar");
        assert_eq!(migrated.overlay.theme, "astral");
        assert!((migrated.overlay.bg_opacity.unwrap() - 0.81).abs() < 1e-4);
        assert!((migrated.overlay.text_opacity - 1.0).abs() < 1e-4);
        assert_eq!(migrated.overlay.show_stage_frame, Some(true));
        assert!(migrated.overlay.show_now_playing);
        assert!(migrated.overlay.show_cover);
        assert_eq!(migrated.overlay.cover_shape, "theme");

        assert_eq!(migrated.danmaku.overlay_layout, "signature");
        assert_eq!(migrated.danmaku.theme, "pastel");
        assert_eq!(migrated.danmaku.color_mode, "theme_native");
        assert!((migrated.danmaku.card_bg_opacity.unwrap() - 0.65).abs() < 1e-4);
        assert!((migrated.danmaku.text_opacity - 1.0).abs() < 1e-4);
        assert!((migrated.danmaku.panel_bg_opacity - 0.36).abs() < 1e-4);
        assert!(migrated.danmaku.show_stage_frame);
        assert!((migrated.danmaku.frame_opacity - 0.95).abs() < 1e-4);
        assert!(migrated.danmaku.show_stage_header);
        assert!(migrated.danmaku.show_online_count);

        // Legacy transparent Song Board preserves zero-frame pure transparent mode
        let mut trans_ov = serde_json::to_value(AppConfig::default()).unwrap();
        trans_ov["overlay"]["theme"] = serde_json::json!("transparent");
        trans_ov["overlay"].as_object_mut().unwrap().remove("show_stage_frame");
        let mut parsed_trans: AppConfig = serde_json::from_value(trans_ov).unwrap();
        parsed_trans.sanitize();
        assert_eq!(parsed_trans.overlay.theme, "morpho");
        assert_eq!(parsed_trans.overlay.show_stage_frame, Some(false));
        assert!((parsed_trans.overlay.bg_opacity.unwrap() - 0.0).abs() < 1e-4);

        // Legacy custom_card migrates to built-in `simple` with color_mode = "custom" and preserves custom colors
        let mut cc_ov = serde_json::to_value(AppConfig::default()).unwrap();
        cc_ov["overlay"]["theme"] = serde_json::json!("custom_card");
        cc_ov["overlay"]["bg_color"] = serde_json::json!("#221133");
        cc_ov["overlay"]["frame_border_color"] = serde_json::json!("#445566");
        cc_ov["overlay"]["card_bg_color"] = serde_json::json!("#112233");
        cc_ov["overlay"]["card_border_color"] = serde_json::json!("invalid-hex");
        let mut parsed_cc: AppConfig = serde_json::from_value(cc_ov).unwrap();
        parsed_cc.sanitize();
        assert_eq!(parsed_cc.overlay.theme, "simple");
        assert_eq!(parsed_cc.overlay.color_mode, "custom");
        assert_eq!(parsed_cc.overlay.bg_color, "#221133");
        assert_eq!(parsed_cc.overlay.frame_border_color, "#445566");
        assert_eq!(parsed_cc.overlay.card_bg_color, "#112233");
        assert_eq!(parsed_cc.overlay.card_border_color, "");

        // Legacy bundled Prism pack migrates cleanly to native built-in `prism` across all 3 sources and locks to theme_native
        let mut prism_mig = serde_json::to_value(AppConfig::default()).unwrap();
        prism_mig["overlay"]["theme"] = serde_json::json!("ext:canto-prism-cathedral");
        prism_mig["overlay"]["color_mode"] = serde_json::json!("custom");
        prism_mig["overlay"]["lyrics"]["theme"] = serde_json::json!("ext:canto-prism-cathedral");
        prism_mig["overlay"]["lyrics"]["color_mode"] = serde_json::json!("cover_auto");
        prism_mig["danmaku"]["theme"] = serde_json::json!("ext:canto-prism-cathedral");
        prism_mig["danmaku"]["color_mode"] = serde_json::json!("custom");
        let mut parsed_prism: AppConfig = serde_json::from_value(prism_mig).unwrap();
        parsed_prism.sanitize();
        assert_eq!(parsed_prism.overlay.theme, "prism");
        assert_eq!(parsed_prism.overlay.color_mode, "theme_native");
        assert_eq!(parsed_prism.overlay.lyrics.theme, "prism");
        assert_eq!(parsed_prism.overlay.lyrics.color_mode, "theme_native");
        assert_eq!(parsed_prism.danmaku.theme, "prism");
        assert_eq!(parsed_prism.danmaku.color_mode, "theme_native");

        // Simple theme unlocks custom color_mode & sanitizes all per-module color hex fields
        parsed_prism.overlay.lyrics.theme = "simple".into();
        parsed_prism.overlay.lyrics.frame_border_color = "#aabbcc".into();
        parsed_prism.danmaku.theme = "simple".into();
        parsed_prism.danmaku.frame_border_color = "#123456".into();
        parsed_prism.danmaku.card_bg_color = "#234567".into();
        parsed_prism.danmaku.card_border_color = "#345678".into();
        parsed_prism.danmaku.gift_card_bg_color = "#456789".into();
        parsed_prism.sanitize();
        assert_eq!(parsed_prism.overlay.lyrics.color_mode, "custom");
        assert_eq!(parsed_prism.overlay.lyrics.frame_border_color, "#aabbcc");
        assert_eq!(parsed_prism.danmaku.color_mode, "custom");
        assert_eq!(parsed_prism.danmaku.frame_border_color, "#123456");
        assert_eq!(parsed_prism.danmaku.card_bg_color, "#234567");
        assert_eq!(parsed_prism.danmaku.card_border_color, "#345678");
        assert_eq!(parsed_prism.danmaku.gift_card_bg_color, "#456789");

        // Explicit 0.0 panel_bg_opacity (pure transparent interior) stays 0.0 while keeping independent outer stage frame
        let mut explicit_zero = serde_json::to_value(&migrated).unwrap();
        explicit_zero["danmaku"]["panel_bg_opacity"] = serde_json::json!(0.0);
        explicit_zero["danmaku"]["frame_opacity"] = serde_json::json!(2.5);
        explicit_zero["danmaku"]["stage_title"] = serde_json::json!("  阿水的互动席  ");
        explicit_zero["danmaku"]["overlay_layout"] = serde_json::json!("signature");
        explicit_zero["danmaku"]["enable_stage_tilt"] = serde_json::json!(false);
        explicit_zero["danmaku"]["highlight_latest"] = serde_json::json!(false);
        explicit_zero["danmaku"]["show_online_count"] = serde_json::json!(false);
        explicit_zero["danmaku"]["status_font_scale"] = serde_json::json!(1.45);
        explicit_zero["danmaku"]["avatar_mode"] = serde_json::json!("always");
        let mut parsed_zero: AppConfig = serde_json::from_value(explicit_zero).unwrap();
        parsed_zero.sanitize();
        assert!((parsed_zero.danmaku.panel_bg_opacity - 0.0).abs() < 1e-4);
        assert!((parsed_zero.danmaku.frame_opacity - 1.0).abs() < 1e-4);
        assert_eq!(parsed_zero.danmaku.stage_title, "阿水的互动席");
        assert!(parsed_zero.danmaku.show_stage_frame);
        assert_eq!(parsed_zero.danmaku.overlay_layout, "signature");
        assert!(!parsed_zero.danmaku.enable_stage_tilt);
        assert!(!parsed_zero.danmaku.highlight_latest);
        assert!(!parsed_zero.danmaku.show_online_count);
        assert!((parsed_zero.danmaku.status_font_scale - 1.45).abs() < 1e-4);
        assert_eq!(parsed_zero.danmaku.avatar_mode, "always");

        // Round-trip idempotency: serialize -> deserialize -> sanitize MUST NOT drift
        let round1 = serde_json::to_value(&migrated).unwrap();
        let mut migrated2: AppConfig = serde_json::from_value(round1.clone()).unwrap();
        migrated2.sanitize();
        assert_eq!(migrated2.overlay.board_layout, "broadcast_bar");
        assert_eq!(migrated2.overlay.theme, "astral");
        assert_eq!(migrated2.danmaku.overlay_layout, "signature");
        assert_eq!(migrated2.danmaku.theme, "pastel");

        // All 10 built-in themes + valid ext:<pack_id> survive sanitize on Lyrics, Board, and Danmaku
        for t in [
            "nocturne",
            "morpho",
            "velvet_lace",
            "astral",
            "sakura",
            "cyber",
            "prism",
            "playbill",
            "pastel",
            "simple",
            "ext:starlight-demo",
        ] {
            migrated2.overlay.theme = t.into();
            migrated2.overlay.lyrics.theme = t.into();
            migrated2.danmaku.theme = t.into();
            migrated2.sanitize();
            assert_eq!(migrated2.overlay.theme, t);
            assert_eq!(migrated2.overlay.lyrics.theme, t);
            assert_eq!(migrated2.danmaku.theme, t);
        }

        // Invalid ext: IDs (path traversal / reserved) are rejected cleanly
        assert!(!is_valid_canto_theme("ext:../evil"));
        assert!(!is_valid_canto_theme("ext:system"));
        assert!(is_valid_canto_theme("ext:starlight_01"));

        // All 7 active Danmaku spatial layout IDs survive sanitize; retired broadcast_ribbon + 4 legacy aliases canonicalize cleanly
        for lt in [
            "signature",
            "spotlight_split",
            "duet_dialog",
            "depth_cascade",
            "vertical_scroll",
            "orbital_compact",
            "floating_stream",
        ] {
            migrated2.danmaku.overlay_layout = lt.into();
            migrated2.sanitize();
            assert_eq!(migrated2.danmaku.overlay_layout, lt);
        }
        for (alias, expected) in [
            ("broadcast_ribbon", "signature"),
            ("card", "signature"),
            ("bubble", "duet_dialog"),
            ("compact", "orbital_compact"),
            ("stream", "floating_stream"),
        ] {
            migrated2.danmaku.overlay_layout = alias.into();
            migrated2.sanitize();
            assert_eq!(migrated2.danmaku.overlay_layout, expected);
        }

        // Verify stage_padding_scale, ceremony_fx_mode & animate_bilibili_emots defaults and clamping
        assert!(migrated2.danmaku.animate_bilibili_emots);
        assert_eq!(migrated2.danmaku.ceremony_fx_mode, "high_value");
        assert_eq!(migrated2.danmaku.stage_padding_scale, 1.0);
        migrated2.danmaku.stage_padding_scale = 2.4;
        migrated2.danmaku.ceremony_fx_mode = "GUARD_ONLY".into();
        migrated2.sanitize();
        assert_eq!(migrated2.danmaku.stage_padding_scale, 1.65);
        assert_eq!(migrated2.danmaku.ceremony_fx_mode, "guard_only");

        // Adjustable stage tilt (-6..+6 deg) & legacy tilt auto-level migration to 0°
        let mut legacy_tilt = serde_json::to_value(AppConfig::default()).unwrap();
        legacy_tilt["danmaku"]["enable_stage_tilt"] = serde_json::json!(true);
        legacy_tilt["danmaku"]
            .as_object_mut()
            .unwrap()
            .remove("stage_tilt_deg");
        let mut parsed_legacy_tilt: AppConfig = serde_json::from_value(legacy_tilt).unwrap();
        parsed_legacy_tilt.sanitize();
        assert!(!parsed_legacy_tilt.danmaku.enable_stage_tilt);
        assert_eq!(parsed_legacy_tilt.danmaku.stage_tilt_deg, Some(0.0));

        parsed_legacy_tilt.danmaku.enable_stage_tilt = true;
        parsed_legacy_tilt.danmaku.stage_tilt_deg = Some(-9.5);
        parsed_legacy_tilt.sanitize();
        assert!(parsed_legacy_tilt.danmaku.enable_stage_tilt);
        assert_eq!(parsed_legacy_tilt.danmaku.stage_tilt_deg, Some(-6.0));

        parsed_legacy_tilt.danmaku.stage_tilt_deg = Some(0.02);
        parsed_legacy_tilt.sanitize();
        assert!(!parsed_legacy_tilt.danmaku.enable_stage_tilt);
        assert_eq!(parsed_legacy_tilt.danmaku.stage_tilt_deg, Some(0.0));
    }
}
