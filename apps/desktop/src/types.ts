export type MediaKind = "audio" | "video";
export type PlaybackMode = "audio_only" | "video_stage";
export type RequestPriority =
  | "normal"
  | "medal"
  | "captain"
  | "guard"
  | "admiral"
  | "governor"
  | "admin"
  | "gift"
  | "host"
  | "developer";

export type LivePlatform = "bilibili" | "douyin";
export type DouyinVipTier = "monthly" | "yearly";

export interface PriorityBadgeMeta {
  label: string;
  shortLabel: string;
  className: string;
}

export function getDouyinVipBadge(
  tier: DouyinVipTier | string | null | undefined,
): { label: string; longLabel: string; className: string } | null {
  if (tier === "yearly") {
    return {
      label: "V年",
      longLabel: "V年 会员",
      className: "canto-tone-violet",
    };
  }
  if (tier === "monthly") {
    return {
      label: "V",
      longLabel: "V 会员",
      className: "canto-tone-amber",
    };
  }
  return null;
}

export function getPlatformBadge(
  platform: LivePlatform | string | null | undefined,
): { label: string; shortLabel: string; className: string } {
  if (platform === "douyin") {
    return {
      label: "抖音",
      shortLabel: "抖",
      className: "canto-tone-cyan",
    };
  }
  return {
    label: "B站",
    shortLabel: "B",
    className: "canto-tone-sky",
  };
}

export function getPriorityBadge(
  priority: RequestPriority | string | undefined,
  scPriceCny?: number | null,
  requester?: Partial<Pick<LiveUser, "platform" | "douyin_vip">> | null,
): PriorityBadgeMeta | null {
  const isDouyin = requester?.platform === "douyin";
  switch (priority) {
    case "developer":
      return {
        label: "开发者优先",
        shortLabel: "开发者",
        className: "canto-tone-violet font-semibold",
      };
    case "host":
      return {
        label: "主播优先",
        shortLabel: "主播",
        className: "canto-tone-amber font-semibold",
      };
    case "gift":
      return {
        label: scPriceCny ? `SC ¥${scPriceCny} 插队` : "SC 插队",
        shortLabel: scPriceCny ? `SC ¥${scPriceCny}` : "SC",
        className: "canto-tone-amber font-semibold",
      };
    case "admin":
      return {
        label: "房管优先",
        shortLabel: "房管",
        className: "canto-tone-sky font-medium",
      };
    case "governor":
      return {
        label: "总督优先",
        shortLabel: "总督",
        className: "canto-tone-rose font-semibold",
      };
    case "admiral":
      if (isDouyin) {
        return {
          label: "V年 会员优先",
          shortLabel: "V年",
          className: "canto-tone-violet font-medium",
        };
      }
      return {
        label: "提督优先",
        shortLabel: "提督",
        className: "canto-tone-violet font-medium",
      };
    case "captain":
    case "guard":
      if (isDouyin) {
        return {
          label: "V 会员优先",
          shortLabel: "V 会员",
          className: "canto-tone-amber font-medium",
        };
      }
      return {
        label: "舰长优先",
        shortLabel: "舰长",
        className: "canto-tone-rose font-medium",
      };
    case "medal":
      return {
        label: "灯牌优先",
        shortLabel: "灯牌",
        className: "canto-tone-emerald font-medium",
      };
    default:
      return null;
  }
}

export function getGuardBadge(guardLevel: number): { label: string; className: string } | null {
  if (guardLevel === 1) {
    return {
      label: "总督",
      className: "canto-tone-rose",
    };
  }
  if (guardLevel === 2) {
    return {
      label: "提督",
      className: "canto-tone-violet",
    };
  }
  if (guardLevel === 3) {
    return {
      label: "舰长",
      className: "canto-tone-rose",
    };
  }
  return null;
}
export type PlayerStatus = "idle" | "loading" | "playing" | "paused" | "error";
export type ConnectionState = "disconnected" | "connecting" | "connected" | "reconnecting";
export type BlacklistKind = "keyword" | "title" | "user_uid" | "bvid";
export type VideoAudioOutput = "obs_overlay" | "desktop_preview";
export type PlayOrderMode = "sequential" | "shuffle" | "repeat_one";
export type AutoPlayMode = "auto_all" | "audio_only_auto" | "manual_all";
export type AudioBackendKind = "native_rodio" | "mpv_ipc";

export interface LoudnessConfig {
  enabled: boolean;
  target_lufs: number;
  min_gain_db: number;
  max_gain_db: number;
}

export interface MpvProbeResult {
  available: boolean;
  version?: string | null;
  path: string;
  message: string;
}

export type UpdateStage =
  | "idle"
  | "checking"
  | "available"
  | "downloading"
  | "verifying"
  | "ready"
  | "error";

export interface UpdateCheckResult {
  current_version: string;
  latest_version?: string | null;
  has_update: boolean;
  release_name?: string | null;
  release_notes?: string | null;
  html_url?: string | null;
  asset_download_url?: string | null;
  published_at?: string | null;
  checked_at_ms: number;
  status_message: string;
  source?: "china_mirror" | "github" | string;
  verified?: boolean;
  can_download?: boolean;
  stage?: UpdateStage;
  installer_file_name?: string | null;
  installer_size?: number;
  installer_sha256?: string | null;
  downloaded_bytes?: number;
  total_bytes?: number;
  percent?: number;
  speed_bytes_per_sec?: number;
  error?: string | null;
}

export type RoomConnectionKind =
  | {
      kind: "bilibili_direct";
      room_id: number;
      cookie_override?: string | null;
    }
  | {
      kind: "bilibili_open_live";
      auth_code: string;
      access_key_id: string;
      access_key_secret: string;
      app_id: number;
      endpoint?: string | null;
    }
  | {
      kind: "douyin_webview";
      web_rid: string;
      input_room?: string;
      background_timer_keepalive?: boolean;
    }
  | {
      kind: "douyin_relay";
      ws_url: string;
      web_rid?: string | null;
      allow_lan?: boolean;
    };

export interface DouyinRoomIdentity {
  input_room: string;
  web_rid: string;
  internal_room_id?: string | null;
  slot_room_code: number;
}

export interface DouyinCollectorDiagnostics {
  slot_id: string;
  collector_kind: string;
  collector_version: string;
  decoder_version: string;
  webview2_runtime_version?: string | null;
  room_identity: DouyinRoomIdentity;
  state: ConnectionState;
  room_live_status?: number | null;
  auth_required_hint?: string | null;
  ws_opened_at_ms?: number | null;
  last_frame_at_ms?: number | null;
  rx_ws_frames: number;
  rx_binary_frames: number;
  rx_text_frames: number;
  decoded_messages: number;
  push_frame_decode_errors: number;
  gzip_decompress_errors: number;
  response_decode_errors: number;
  unknown_method_count: number;
  reconnect_count: number;
  last_reconnect_reason?: string | null;
  is_muted: boolean;
  mute_guard_triggered: number;
  is_document_playing_audio: boolean;
  video_paused: boolean;
  gift_catalog_size: number;
  working_set_mb?: number | null;
  process_cpu_ms?: number | null;
  browser_profile_mode?: string | null;
}

export interface SavedRoomProfile {
  id: string;
  label: string;
  auto_connect: boolean;
  target: RoomConnectionKind;
}

export interface RoomStatusInfo {
  id: string;
  label: string;
  kind:
    | "bilibili_direct"
    | "bilibili_open_live"
    | "douyin_webview"
    | "douyin_relay"
    | string;
  platform?: LivePlatform;
  room_id?: number | null;
  display_room_id?: string | null;
  state: ConnectionState;
  message?: string | null;
}

export interface AudioDeviceInfo {
  name: string;
  is_default: boolean;
}

export interface SavedPlaylist {
  id: string;
  name: string;
  items: QueueItem[];
  source_uri?: string | null;
  auto_daily_sync?: boolean;
  last_synced_date?: string | null;
  updated_at_ms?: number;
}

export interface YinliangConfig {
  enabled: boolean;
  allow_admin: boolean;
  allow_guard: boolean;
  volume_up_cmd: string;
  volume_down_cmd: string;
  volume_set_cmd: string;
  step: number;
  min_volume: number;
  max_volume: number;
}

export interface ShengdiaoConfig {
  enabled: boolean;
  allow_admin: boolean;
  allow_guard: boolean;
  pitch_up_cmd: string;
  pitch_down_cmd: string;
  pitch_reset_cmd: string;
}

export const DEFAULT_SHENGDIAO_CONFIG: ShengdiaoConfig = {
  enabled: true,
  allow_admin: false,
  allow_guard: false,
  pitch_up_cmd: "升调|升Key|高调",
  pitch_down_cmd: "降调|降Key|低调",
  pitch_reset_cmd: "原调|重置音调|回原调",
};

export type PitchCapability =
  | { status: "supported" }
  | { status: "unsupported"; reason: string };

export interface PitchStateResponse {
  semitones: number;
  preserve_formants: boolean;
  capability: PitchCapability;
}

export interface Picture {
  url: string;
}

export interface MediaMeta {
  provider: string;
  identifier: string;
}

export interface MediaInfo {
  title: string;
  artist: string;
  artists: string[];
  album: string;
  cover: Picture;
  duration_secs?: number | null;
  media_kind: MediaKind;
  meta: MediaMeta;
}

export interface LyricWord {
  start: number;
  duration: number;
  text: string;
}

export interface FuriganaSegment {
  text: string;
  ruby?: string | null;
}

export interface LyricLine {
  time: number;
  end_time?: number | null;
  text: string;
  words?: LyricWord[];
  roma_words?: LyricWord[];
  furigana?: FuriganaSegment[];
}

export interface Lyrics {
  lang: string;
  lines: LyricLine[];
}

export interface LyricContext {
  now: LyricLine;
  index: number;
  total: number;
  prev: LyricLine[];
  next: LyricLine[];
}

export interface FanMedal {
  name: string;
  level: number;
  is_lighted?: boolean;
  is_current_room?: boolean;
  room_id?: number | null;
  anchor_uid?: number | null;
}

export interface LiveUser {
  platform?: LivePlatform;
  uid: string;
  name: string;
  is_anchor?: boolean;
  is_admin: boolean;
  guard_level: number;
  douyin_vip?: DouyinVipTier | null;
  medal?: FanMedal | null;
  avatar_url?: string | null;
  wealth_level?: number;
  name_color?: string | null;
}

export interface DanmakuMessage {
  room_id: number;
  text: string;
  user: LiveUser;
  timestamp_ms: number;
  sc_price_cny?: number | null;
}

export type PlaylistTrackOrigin = "legacy" | "manual" | "synced";

export interface PlaylistRefreshResult {
  total: number;
  synced_count: number;
  added_from_remote: number;
  preserved_manual_count: number;
}

export interface QueueItem {
  id: string;
  media: MediaInfo;
  requester: LiveUser;
  playback_mode: PlaybackMode;
  priority: RequestPriority;
  requested_at_ms: number;
  is_idle: boolean;
  source_playlist_id?: string | null;
  source_playlist_item_id?: string | null;
  is_album?: boolean;
  album_request_title?: string | null;
  sc_price_cny?: number | null;
  playlist_origin?: PlaylistTrackOrigin;
}

export interface PausedAlbumTrack {
  item: QueueItem;
  position_secs: number;
}

export interface BlacklistEntry {
  id: string;
  kind: BlacklistKind;
  value: string;
  exact: boolean;
  reason: string;
}

export const REDACTED_OBS_PASSWORD = "__FIREFLY_REDACTED__";

export type LyricMatchStatus =
  | "idle"
  | "searching"
  | "native"
  | "auto_matched"
  | "cross_version_fallback"
  | "manual_locked"
  | "pure_music"
  | "empty";

export interface LyricCandidateSummary {
  provider: string;
  identifier: string;
  title: string;
  artist: string;
  album: string;
  duration_secs?: number | null;
  has_word_timings: boolean;
  has_translation: boolean;
  has_roma: boolean;
  has_furigana: boolean;
  preview_line: string;
  access_key?: string | null;
  synced_lrc?: string | null;
}

export interface NowPlaying {
  item: QueueItem;
  effective_mode: PlaybackMode;
  stream_token?: string | null;
  proxy_url?: string | null;
  duration_secs: number;
  position_secs: number;
  position_at_ms?: number;
  source_label?: string | null;
  video_quality_label?: string | null;
  initial_seek_secs?: number;
  measured_lufs?: number | null;
  loudness_gain_db?: number | null;
  lyrics: Lyrics[];
  lyric_now?: LyricContext | null;
  lyric_trans?: LyricLine | null;
  lyric_roma?: LyricLine | null;
  lyric_match_status?: LyricMatchStatus;
  lyric_matched_provider?: string | null;
  lyrics_manually_locked?: boolean;
  track_lyric_offset_ms?: number;
}

export interface SourceRule {
  enable: boolean;
  command: string;
  priority: number;
}

export interface DiangeConfig {
  enabled: boolean;
  song_commands: string;
  video_commands: string;
  cancel_commands?: string;
  album_enabled?: boolean;
  album_commands?: string;
  album_min_guard_level?: number;
  album_allow_admin?: boolean;
  album_sc_enabled?: boolean;
  album_sc_min_price_cny?: number;
  album_max_tracks?: number;
  allow_everyone: boolean;
  allow_guard: boolean;
  allow_admin: boolean;
  medal_name: string;
  medal_min_level: number;
  queue_max: number;
  user_max: number;
  cooldown_secs: number;
  guard_priority_insert: boolean;
  douyin_vip_as_guard?: boolean;
  sc_priority_insert?: boolean;
  sc_min_price_cny?: number;
  sc_bypass_limits?: boolean;
  sc_sort_by_price?: boolean;
  sc_skip_current_playing?: boolean;
  skip_idle_on_request: boolean;
  dedupe_in_queue: boolean;
  max_audio_duration_secs: number;
  max_video_duration_secs: number;
  skip_on_play_exceed: boolean;
  skip_on_reach_exceed: boolean;
  default_bv_video_mode: boolean;
  manual_only_mode?: boolean;
  auto_play_mode?: AutoPlayMode;
  sources: Record<string, SourceRule>;
}

export function getAutoPlayMode(diange: DiangeConfig): AutoPlayMode {
  if (diange.auto_play_mode && diange.auto_play_mode !== "auto_all") {
    return diange.auto_play_mode;
  }
  if (diange.manual_only_mode) {
    return "manual_all";
  }
  return diange.auto_play_mode ?? "auto_all";
}

export interface QiegeConfig {
  enabled: boolean;
  commands: string;
  allow_requester: boolean;
  allow_guard: boolean;
  allow_admin: boolean;
  vote_skip_threshold: number;
}

export interface VideoWidgetConfig {
  theme: "minimal" | "firefly" | "glass" | "vinyl" | "cyber" | "sakura" | string;
  accent_color: string;
  fill_canvas: boolean;
  width: number;
  scale: number;
  font_scale: number;
  opacity: number;
  corner_radius: number;
  show_hud: boolean;
  show_requester: boolean;
  show_progress: boolean;
  enable_animations: boolean;
  font_family?: string;
}

export type LyricEffectStyle =
  | "morpho_stage"
  | "morpho_drift"
  | "ktv_duet"
  | "vertical_scroll"
  | "editorial_split"
  | "cinema_scope"
  | "waveform_horizon"
  | "depth_cascade"
  | "kinetic_slant"
  | "vinyl_marquee";

export type LyricWordMotion =
  | "sweep"
  | "bounce"
  | "float"
  | "focus"
  | "ink"
  | "neon"
  | "flicker"
  | "none";

export type BuiltinCantoThemeId =
  | "nocturne"
  | "morpho"
  | "velvet_lace"
  | "astral"
  | "sakura"
  | "cyber"
  | "playbill"
  | "pastel"
  | "prism"
  | "simple";

export type ExternalCantoThemeId = `ext:${string}`;

export type CantoThemeId = BuiltinCantoThemeId | ExternalCantoThemeId;
export type LyricThemeSkin = CantoThemeId;
export type FxQualityTier = "full" | "reduced" | "minimal";
export type BoardLayoutId =
  | "card_bento"
  | "orbital_timeline"
  | "turntable_deck"
  | "broadcast_bar"
  | "tactical_hud"
  | "editorial_scroll";
export type BoardCoverShape = "theme" | "disc" | "rounded" | "chamfer";
export type CanonicalDanmakuLayoutId =
  | "signature"
  | "spotlight_split"
  | "duet_dialog"
  | "depth_cascade"
  | "vertical_scroll"
  | "orbital_compact"
  | "floating_stream";
export type DanmakuLayoutId =
  | CanonicalDanmakuLayoutId
  | "broadcast_ribbon"
  | "card"
  | "bubble"
  | "compact"
  | "stream";
export type DanmakuAvatarMode = "theme" | "always" | "hidden";

export type CantoColorMode = "theme_native" | "cover_auto" | "custom";
export type LyricColorMode = CantoColorMode;

export interface LyricsWidgetConfig {
  theme: LyricThemeSkin | string;
  color_mode?: CantoColorMode | string;
  accent_color: string;
  accent_secondary_color?: string;
  unfilled_color?: string;
  text_color: string;
  roma_color?: string;
  stroke_color?: string;
  bg_color?: string;
  frame_border_color?: string;
  bg_opacity?: number;
  text_opacity?: number;
  show_stage_frame?: boolean | null;
  frame_opacity?: number;
  show_ornaments?: boolean;
  ornament_scale?: number;
  show_stage_header?: boolean;
  stage_title?: string;
  ambient_motion_enabled?: boolean;
  ornament_hue_sync?: boolean;
  backdrop_blur?: number;
  card_padding?: number;
  width: number;
  scale: number;
  font_scale: number;
  sub_font_scale?: number;
  trans_font_scale?: number | null;
  roma_font_scale?: number | null;
  context_font_scale?: number | null;
  letter_spacing?: number;
  line_height?: number;
  context_line_gap?: number;
  font_weight?: number;
  opacity: number;
  corner_radius: number;
  align: "left" | "center" | "right" | string;
  show_prev_next: boolean;
  show_translation: boolean;
  enable_animations: boolean;
  font_family?: string;
  effect_style?: LyricEffectStyle | string;
  word_motion?: LyricWordMotion | string;
  stage_fx_intensity?: number;
  audio_reactive?: boolean;
  show_roma?: boolean;
  show_furigana?: boolean;
  stroke_width?: number;
  text_shadow_strength?: number;
  active_glow?: boolean;
  glow_intensity?: number;
  motion_intensity?: number;
  fx_quality?: FxQualityTier | string;
}

export type SpectrumStyle = "mirror" | "bars" | "wave" | "ring";
export type SpectrumColorMode = "accent" | "cover_auto" | "rainbow";

export interface SpectrumWidgetConfig {
  style: SpectrumStyle | string;
  theme: "transparent" | "firefly" | "glass" | "cyber" | "sakura" | string;
  width: number;
  height: number;
  bar_count: number;
  color_mode: SpectrumColorMode | string;
  accent_color: string;
  secondary_color: string;
  opacity: number;
  scale: number;
  sensitivity: number;
  glow: boolean;
  corner_radius: number;
}

export interface SpectrumFrame {
  ts_ms: number;
  bands: number[];
  rms: number;
  peak_l: number;
  peak_r: number;
  active: boolean;
  bass?: number;
  low_mid?: number;
  mid?: number;
  vocal?: number;
  treble?: number;
  beat_pulse?: number;
  downbeat_pulse?: number;
  beat_seq?: number;
  downbeat_seq?: number;
  vocal_onset_seq?: number;
}

export interface EffectWidgetConfig {
  mode: string;
  transparent: boolean;
  background_mode: "latent" | "common" | "monet" | "nomand" | "sora" | "url" | string;
  is_daylight: boolean;
  color_mode: "cover_auto" | "custom" | string;
  primary_color: string;
  accent_color: string;
  secondary_color: string;
  background_color: string;
  font_family: string;
  font_weight: number;
  lyrics_font_scale: number;
  subtitle_font_scale: number;
  opacity: number;
  subtitle_content_mode: "translation" | "romanization" | "both" | "none" | string;
  subtitle_overlay_background: boolean;
  audio_reactive: boolean;
  beat_strength: number;
  render_scale: 0.5 | 0.75 | 1 | 1.5 | 2 | number;
  antialias: "auto" | "on" | "off" | string;
  static_mode: boolean;
  show_now_playing_card: boolean;
  width: number;
  height: number;
  mode_tunings: Record<string, unknown>;
}

export interface PlayerCapCompatConfig {
  enabled: boolean;
  port: number;
  allow_lan: boolean;
  expose_audio_ws: boolean;
}

export interface PlayerCapRuntimeStatus {
  enabled: boolean;
  running: boolean;
  port: number;
  allow_lan: boolean;
  expose_audio_ws: boolean;
  ws_clients: number;
  audio_ws_clients: number;
  active_player: string;
  error?: string | null;
}

export interface EffectModInfo {
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  client: string;
  preview?: string | null;
  enabled: boolean;
  revision: number;
  installed_at_ms: number;
  file_count: number;
  total_bytes: number;
  folium_api: number;
  content_sha256?: string;
  approved_sha256?: string | null;
  needs_reapproval?: boolean;
  error?: string | null;
}

export interface ThemePackTokens {
  accent: string;
  secondary: string;
  bg_color: string;
  text_color: string;
  muted_color: string;
  stroke_color: string;
  card_bg: string;
  border_color: string;
  header_bg?: string | null;
  header_text?: string | null;
  monument_bg?: string | null;
  monument_border?: string | null;
  monument_text?: string | null;
  governor_bg?: string | null;
  governor_text?: string | null;
  governor_border?: string | null;
  amount_bg?: string | null;
  amount_text?: string | null;
  karaoke_fill?: string | null;
  karaoke_glow?: string | null;
}

export interface ThemePackOrnaments {
  frame_svg?: string | null;
  top_crest?: string | null;
  top_left_corner?: string | null;
  top_right_ornament?: string | null;
  bottom_garland?: string | null;
  badge_icon?: string | null;
}

export interface ThemePackVariant {
  id: string;
  label: string;
  description?: string;
  frameless?: boolean;
}

export type ThemePackLayerPlane = "backdrop" | "frame" | "ambient" | "breakout";
export type ThemePackLayerAnchor =
  | "top-center"
  | "bottom-center"
  | "top-left"
  | "top-right"
  | "bottom-left"
  | "bottom-right"
  | "center-left"
  | "center-right"
  | "center"
  | "inset"
  | "stretch";

export interface ThemePackLayer {
  id: string;
  plane: ThemePackLayerPlane | string;
  src?: string | null;
  targets: string[];
  orientations: string[];
  layouts: string[];
  variants: string[];
  anchor: ThemePackLayerAnchor | string;
  x?: string | null;
  y?: string | null;
  inset?: string | null;
  width?: string | null;
  height?: string | null;
  flip_x?: boolean;
  flip_y?: boolean;
  rotate_deg?: number;
  opacity?: number;
  blend_mode?: string;
  object_fit?: string;
  motion?: string | null;
  class_name?: string | null;
}

export interface ThemePackNineSlice {
  src: string;
  slice: string;
  width: string;
  inset?: string;
  repeat?: string;
}

export interface ThemePackComponents {
  nine_slice_frame?: ThemePackNineSlice | null;
  card_ornament?: string | null;
  governor_crest?: string | null;
  admiral_badge?: string | null;
  captain_badge?: string | null;
  fan_badge?: string | null;
  gift_seal?: string | null;
  super_chat_seal?: string | null;
  guard_seal?: string | null;
  blind_box_seal?: string | null;
  red_pocket_seal?: string | null;
  board_hero_ornament?: string | null;
  vinyl_center_label?: string | null;
}

export interface ThemePackTypography {
  display_font?: string | null;
  body_font?: string | null;
  mono_font?: string | null;
}

export interface ThemePackFxProfile {
  sprites: string[];
  custom_sprites?: string[];
  choreography: string;
  colors?: string[];
  shockwave_ring?: boolean;
  gravity_scale?: number;
  speed_scale?: number;
  size_scale?: number;
}

export interface ThemePackStageMask {
  portrait?: string | null;
  handscroll?: string | null;
  landscape?: string | null;
}

export interface ThemePackCeremonyAnimation {
  kind: "vap" | "webm_alpha" | "image" | string;
  video?: string | null;
  layout?: string | null;
  image?: string | null;
  duration_ms?: number | null;
}

export interface ThemePackCeremonyAnimations {
  guard_captain?: ThemePackCeremonyAnimation | null;
  guard_admiral?: ThemePackCeremonyAnimation | null;
  guard_governor?: ThemePackCeremonyAnimation | null;
  gift_high_value?: ThemePackCeremonyAnimation | null;
  gift_map?: Record<string, ThemePackCeremonyAnimation>;
}

export interface ThemePackCeremony {
  prefer_custom?: boolean;
  gift_halo_asset?: string | null;
  guard_halo_asset?: string | null;
  gift_burst_webp?: string | null;
  guard_burst_webp?: string | null;
  sc_burst_webp?: string | null;
  animations?: ThemePackCeremonyAnimations | null;
}

export interface ThemePackInfo {
  id: string;
  theme_id: `ext:${string}` | string;
  api_version?: number;
  render_mode?: string;
  name: string;
  subtitle?: string;
  version: string;
  author: string;
  license?: string;
  description: string;
  emblem_label?: string;
  polarity: "dark" | "light" | string;
  base_suite: BuiltinCantoThemeId | "canvas" | string;
  targets: string[];
  ambient_preset: string;
  tokens: ThemePackTokens;
  ornaments: ThemePackOrnaments;
  variants?: ThemePackVariant[];
  layers?: ThemePackLayer[];
  components?: ThemePackComponents;
  typography?: ThemePackTypography;
  fx?: ThemePackFxProfile | null;
  stage_mask?: ThemePackStageMask | null;
  ceremony?: ThemePackCeremony | null;
  scoped_css: string;
  enabled: boolean;
  revision: number;
  installed_at_ms: number;
  file_count: number;
  total_bytes: number;
  total_pixels: number;
  content_sha256: string;
  has_dev_source?: boolean;
  dev_source_dir?: string | null;
  error?: string | null;
}

export type FoliumSettingLocalized = string | Record<string, string>;

export interface FoliumSettingOption {
  value: string;
  label: FoliumSettingLocalized;
}

export interface FoliumSettingField {
  key: string;
  type: "number" | "boolean" | "select" | "string" | "color" | string;
  label: FoliumSettingLocalized;
  description?: FoliumSettingLocalized;
  min?: number;
  max?: number;
  step?: number;
  options?: FoliumSettingOption[];
  defaultValue?: unknown;
}

export interface FoliumModVisualizerDescriptor {
  mode: string;
  modId: string;
  modName: string;
  visualizerId: string;
  label: string;
  order: number;
  settings: FoliumSettingField[];
}

export interface OverlayConfig {
  theme: CantoThemeId | "bar" | string;
  board_layout?: BoardLayoutId | string;
  opacity: number;
  scale: number;
  corner_radius: number;
  color_mode?: CantoColorMode | string;
  accent_color: string;
  accent_secondary_color?: string;
  text_color?: string;
  muted_text_color?: string;
  stroke_color?: string;
  bg_color?: string;
  frame_border_color?: string;
  card_bg_color?: string;
  card_border_color?: string;
  text_opacity?: number;
  bg_opacity?: number | null;
  show_stage_frame?: boolean | null;
  frame_opacity?: number;
  card_bg_opacity?: number;
  show_ornaments?: boolean;
  ornament_scale?: number;
  ambient_motion_enabled?: boolean;
  ornament_hue_sync?: boolean;
  show_board_header?: boolean;
  show_now_playing?: boolean;
  show_cover?: boolean;
  cover_scale?: number;
  cover_shape?: BoardCoverShape | string;
  show_badges?: boolean;
  show_progress?: boolean;
  backdrop_blur?: number;
  card_padding?: number;
  fx_intensity?: number;
  fx_quality?: FxQualityTier | string;
  show_lyrics: boolean;
  show_translation: boolean;
  show_queue: boolean;
  max_visible_queue: number;
  show_requester: boolean;
  video_layout: "fullscreen" | "card" | "pip" | string;
  font_scale?: number;
  font_weight?: number;
  enable_animations?: boolean;
  board_title?: string;
  title_font_scale?: number;
  song_title_font_scale?: number;
  meta_font_scale?: number;
  queue_font_scale?: number;
  lyric_font_scale?: number;
  card_width?: number;
  show_marquee?: boolean;
  marquee_speed?: number;
  marquee_font_size?: number;
  marquee_custom_text?: string;
  font_family?: string;
  letter_spacing?: number;
  line_height?: number;
  stroke_width?: number;
  text_shadow_strength?: number;
  queue_auto_scroll?: boolean;
  separate_video_source?: boolean;
  lyrics_mode?: "embedded" | "separate" | string;
  lyrics_width?: number;
  video?: VideoWidgetConfig;
  lyrics?: LyricsWidgetConfig;
  spectrum?: SpectrumWidgetConfig;
  effect?: EffectWidgetConfig;
  cover_ambient_glow?: boolean;
}

export interface ResolvedOverlayBoardConfig {
  board_layout: BoardLayoutId;
  theme: CantoThemeId;
  color_mode: CantoColorMode;
  accent_color: string;
  accent_secondary_color: string;
  text_color: string;
  muted_text_color: string;
  stroke_color: string;
  bg_color: string;
  frame_border_color: string;
  card_bg_color: string;
  card_border_color: string;
  text_opacity: number;
  bg_opacity: number;
  show_stage_frame: boolean;
  frame_opacity: number;
  card_bg_opacity: number;
  show_ornaments: boolean;
  ornament_scale: number;
  ambient_motion_enabled: boolean;
  ornament_hue_sync: boolean;
  show_board_header: boolean;
  show_now_playing: boolean;
  show_cover: boolean;
  cover_scale: number;
  cover_shape: BoardCoverShape;
  show_badges: boolean;
  show_progress: boolean;
  backdrop_blur: number;
  card_padding: number;
  fx_intensity: number;
  fx_quality: FxQualityTier;
  font_scale: number;
  font_weight: number;
  title_font_scale: number;
  song_title_font_scale: number;
  meta_font_scale: number;
  queue_font_scale: number;
  lyric_font_scale: number;
  letter_spacing: number;
  line_height: number;
  stroke_width: number;
  text_shadow_strength: number;
  corner_radius: number;
  card_width: number;
  scale: number;
}

export const DEFAULT_VIDEO_WIDGET: VideoWidgetConfig = {
  theme: "firefly",
  accent_color: "#38bdf8",
  fill_canvas: true,
  width: 960,
  scale: 1.0,
  font_scale: 1.1,
  opacity: 1.0,
  corner_radius: 16,
  show_hud: true,
  show_requester: true,
  show_progress: true,
  enable_animations: true,
  font_family: "",
};

export const DEFAULT_LYRICS_WIDGET: LyricsWidgetConfig = {
  theme: "morpho",
  color_mode: "theme_native",
  accent_color: "#f5b95f",
  accent_secondary_color: "",
  unfilled_color: "",
  text_color: "#ffffff",
  roma_color: "",
  stroke_color: "#000000",
  bg_color: "",
  frame_border_color: "",
  bg_opacity: 0.0,
  text_opacity: 1.0,
  show_stage_frame: false,
  frame_opacity: 0.95,
  show_ornaments: true,
  ornament_scale: 1.0,
  show_stage_header: false,
  stage_title: "",
  ambient_motion_enabled: true,
  ornament_hue_sync: false,
  backdrop_blur: 0,
  card_padding: 1.0,
  width: 780,
  scale: 1.0,
  font_scale: 1.2,
  sub_font_scale: 0.85,
  trans_font_scale: null,
  roma_font_scale: null,
  context_font_scale: null,
  letter_spacing: 1.0,
  line_height: 1.45,
  context_line_gap: 6,
  font_weight: 800,
  opacity: 1.0,
  corner_radius: 18,
  align: "center",
  show_prev_next: true,
  show_translation: true,
  enable_animations: true,
  font_family: "",
  effect_style: "morpho_stage",
  word_motion: "sweep",
  stage_fx_intensity: 1.0,
  audio_reactive: true,
  show_roma: true,
  show_furigana: true,
  stroke_width: 2.0,
  text_shadow_strength: 0.85,
  active_glow: true,
  glow_intensity: 1.0,
  motion_intensity: 1.0,
  fx_quality: "full",
};

const VALID_LYRIC_STAGE_STYLES = new Set<string>([
  "morpho_stage",
  "morpho_drift",
  "ktv_duet",
  "vertical_scroll",
  "editorial_split",
  "cinema_scope",
  "waveform_horizon",
  "depth_cascade",
  "kinetic_slant",
  "vinyl_marquee",
]);

const VALID_LYRIC_WORD_MOTIONS = new Set<string>([
  "sweep",
  "bounce",
  "float",
  "focus",
  "ink",
  "neon",
  "flicker",
  "none",
]);

/** Lossless frontend normalization mirroring Rust `LyricsWidgetConfig::sanitize()`. */
export function normalizeLyricsStyleAndMotion(raw: Partial<LyricsWidgetConfig> | undefined): {
  effectStyle: LyricEffectStyle;
  wordMotion: LyricWordMotion;
} {
  const eff = (raw?.effect_style ?? "").trim().toLowerCase();
  let effectStyle: LyricEffectStyle = "morpho_stage";
  let migratedMotion: LyricWordMotion | null = null;

  if (VALID_LYRIC_STAGE_STYLES.has(eff)) {
    effectStyle = eff as LyricEffectStyle;
  } else {
    switch (eff) {
      case "karaoke_sweep":
        effectStyle = "cinema_scope";
        migratedMotion = "sweep";
        break;
      case "canto_cinema":
        effectStyle = "cinema_scope";
        migratedMotion = "focus";
        break;
      case "clean_broadcast":
        effectStyle = "cinema_scope";
        migratedMotion = "none";
        break;
      case "spring_glow":
        effectStyle = "morpho_drift";
        migratedMotion = "bounce";
        break;
      case "apple_depth":
        effectStyle = "depth_cascade";
        migratedMotion = "focus";
        break;
      case "neon_stroke":
        effectStyle = "morpho_stage";
        migratedMotion = "neon";
        break;
      case "cyber_glitch":
        effectStyle = "morpho_stage";
        migratedMotion = "flicker";
        break;
      case "ink_wash":
        effectStyle = "vertical_scroll";
        migratedMotion = "ink";
        break;
      case "prism_shimmer":
        effectStyle = "waveform_horizon";
        migratedMotion = "sweep";
        break;
      case "vinyl_gold":
        effectStyle = "vinyl_marquee";
        migratedMotion = "sweep";
        break;
      default:
        effectStyle = "morpho_stage";
        break;
    }
  }

  const rawMotion = (raw?.word_motion ?? "").trim().toLowerCase();
  const wordMotion: LyricWordMotion = VALID_LYRIC_WORD_MOTIONS.has(rawMotion)
    ? (rawMotion as LyricWordMotion)
    : migratedMotion ?? "sweep";

  return { effectStyle, wordMotion };
}

export const DEFAULT_SPECTRUM_WIDGET: SpectrumWidgetConfig = {
  style: "mirror",
  theme: "transparent",
  width: 760,
  height: 120,
  bar_count: 32,
  color_mode: "accent",
  accent_color: "#f5b95f",
  secondary_color: "#38bdf8",
  opacity: 0.95,
  scale: 1.0,
  sensitivity: 1.0,
  glow: true,
  corner_radius: 16,
};

export function resolveVideoWidget(overlay: OverlayConfig): VideoWidgetConfig {
  return {
    ...DEFAULT_VIDEO_WIDGET,
    ...(overlay.video ?? {}),
  };
}

export function resolveLyricsWidget(overlay: OverlayConfig): LyricsWidgetConfig {
  const raw: Partial<LyricsWidgetConfig> = overlay.lyrics ?? {};
  const rawTheme = (raw.theme ?? "").trim().toLowerCase();
  const wasTransparent = rawTheme === "transparent";
  const merged: LyricsWidgetConfig = {
    ...DEFAULT_LYRICS_WIDGET,
    width: overlay.lyrics?.width ?? overlay.lyrics_width ?? DEFAULT_LYRICS_WIDGET.width,
    ...raw,
  };
  const { effectStyle, wordMotion } = normalizeLyricsStyleAndMotion(overlay.lyrics);
  merged.effect_style = effectStyle;
  merged.word_motion = wordMotion;
  if (wasTransparent) {
    merged.theme = "morpho";
    if (raw.show_stage_frame == null) merged.show_stage_frame = false;
    merged.bg_opacity = 0;
  } else if (raw.show_stage_frame == null) {
    merged.show_stage_frame = (merged.bg_opacity ?? 0) > 0.01;
  }
  const sub = typeof merged.sub_font_scale === "number" ? merged.sub_font_scale : 0.85;
  merged.trans_font_scale =
    typeof raw.trans_font_scale === "number" ? raw.trans_font_scale : sub;
  merged.roma_font_scale =
    typeof raw.roma_font_scale === "number" ? raw.roma_font_scale : sub;
  merged.context_font_scale =
    typeof raw.context_font_scale === "number" ? raw.context_font_scale : sub;
  return merged;
}

export const DEFAULT_EFFECT_WIDGET: EffectWidgetConfig = {
  mode: "fume",
  transparent: true,
  background_mode: "latent",
  is_daylight: false,
  color_mode: "cover_auto",
  primary_color: "#f8fafc",
  accent_color: "#f5b95f",
  secondary_color: "#38bdf8",
  background_color: "#090d1a",
  font_family: "",
  font_weight: 600,
  lyrics_font_scale: 1.0,
  subtitle_font_scale: 1.0,
  opacity: 1.0,
  subtitle_content_mode: "translation",
  subtitle_overlay_background: false,
  audio_reactive: true,
  beat_strength: 1.0,
  render_scale: 1.0,
  antialias: "auto",
  static_mode: false,
  show_now_playing_card: false,
  width: 1920,
  height: 1080,
  mode_tunings: {},
};

export function resolveEffectWidget(overlay: OverlayConfig): EffectWidgetConfig {
  return {
    ...DEFAULT_EFFECT_WIDGET,
    ...(overlay.effect ?? {}),
    mode_tunings:
      overlay.effect?.mode_tunings && typeof overlay.effect.mode_tunings === "object"
        ? overlay.effect.mode_tunings
        : {},
  };
}

export const DEFAULT_PLAYERCAP_COMPAT: PlayerCapCompatConfig = {
  enabled: false,
  port: 8765,
  allow_lan: false,
  expose_audio_ws: true,
};

export function resolveSpectrumWidget(overlay: OverlayConfig): SpectrumWidgetConfig {
  return {
    ...DEFAULT_SPECTRUM_WIDGET,
    ...(overlay.spectrum ?? {}),
  };
}

export interface ObsWebSocketConfig {
  host: string;
  port: number;
  password: string;
}

export interface ObsProbeStatus {
  obs_running: boolean;
  obs_process_name?: string | null;
  ws_reachable: boolean;
  ws_authenticated: boolean;
  auth_required: boolean;
  obs_version?: string | null;
  obs_ws_version?: string | null;
  current_scene?: string | null;
  scenes: string[];
  existing_firefly_sources: string[];
  canvas_width?: number | null;
  canvas_height?: number | null;
  message: string;
}

export interface ObsInjectResult {
  scene_name: string;
  created: string[];
  updated: string[];
  refreshed: string[];
  message: string;
}

export type StageSourceKind = "internal" | "we_sing" | "gsmtc";
export type CapturePhase = "idle" | "loading" | "playing" | "paused";
export type ObsSourceParam = "auto" | "internal" | "wesing";

export type StageRoutingState =
  | { state: "idle" }
  | { state: "active" }
  | { state: "holding"; remaining_ms: number };

export type CapturePermissionState =
  | { state: "ok" }
  | { state: "needs_elevation"; target_exe: string }
  | { state: "unsupported_platform" };

export interface CaptureSourceStatus {
  kind: "we_sing" | "gsmtc" | string;
  id: string;
  label: string;
  enabled: boolean;
  phase: CapturePhase;
  permission: CapturePermissionState;
  active_title?: string | null;
  active_artist?: string | null;
  audio_pid?: number | null;
  message?: string | null;
}

export interface StageOutputView {
  source: StageSourceKind;
  source_id: string;
  source_label: string;
  routing_state: StageRoutingState;
  status: PlayerStatus;
  track_key: string;
  title: string;
  artist: string;
  album: string;
  cover_url: string;
  requester_name?: string | null;
  duration_secs: number;
  position_secs: number;
  position_at_ms?: number;
  playback_rate?: number;
  lyrics: Lyrics[];
  lyric_now?: LyricContext | null;
  lyric_trans?: LyricLine | null;
  lyric_roma?: LyricLine | null;
  lyric_match_status?: LyricMatchStatus;
  lyric_matched_provider?: string | null;
  lyrics_manually_locked?: boolean;
  track_lyric_offset_ms?: number;
  audio_pid?: number | null;
}

export interface CaptureOverview {
  active_source: StageSourceKind;
  active_source_id: string;
  active_source_label: string;
  routing_state: StageRoutingState;
  internal_ducked_by_prior: boolean;
  internal_ducked_by_external?: boolean;
  ducked_by_label?: string | null;
  wasapi_helper_active: boolean;
  wasapi_helper_pid?: number | null;
  sources: CaptureSourceStatus[];
}

export interface CaptureRouterConfig {
  enabled: boolean;
  wesing_enabled: boolean;
  gsmtc_enabled: boolean;
  gsmtc_auto_enrich_lyrics: boolean;
  gsmtc_ignore_browsers: boolean;
  gsmtc_ignored_apps: string[];
  process_loopback_spectrum: boolean;
  prior_holding_secs: number;
  auto_pause_internal_on_prior: boolean;
  auto_resume_internal_after_holding: boolean;
  auto_pause_internal_on_gsmtc: boolean;
  auto_resume_internal_after_gsmtc: boolean;
  gsmtc_resume_grace_secs: number;
  show_external_on_board: boolean;
}

export const DEFAULT_CAPTURE_ROUTER_CONFIG: CaptureRouterConfig = {
  enabled: true,
  wesing_enabled: true,
  gsmtc_enabled: true,
  gsmtc_auto_enrich_lyrics: true,
  gsmtc_ignore_browsers: true,
  gsmtc_ignored_apps: [],
  process_loopback_spectrum: true,
  prior_holding_secs: 15,
  auto_pause_internal_on_prior: true,
  auto_resume_internal_after_holding: false,
  auto_pause_internal_on_gsmtc: true,
  auto_resume_internal_after_gsmtc: true,
  gsmtc_resume_grace_secs: 3,
  show_external_on_board: true,
};

export function resolveCaptureConfig(cfg?: AppConfig | null): CaptureRouterConfig {
  return {
    ...DEFAULT_CAPTURE_ROUTER_CONFIG,
    ...(cfg?.capture ?? {}),
  };
}

/** Adapt a routed `StageOutputView` (Internal / WeSing / GSMTC) into `NowPlaying` for `LyricStage` & OBS widgets. */
export function stageOutputToNowPlaying(view: StageOutputView): NowPlaying {
  const providerKey = view.source === "we_sing" ? "wesing" : view.source_id;
  return {
    item: {
      id: `stage:${view.source_id}:${view.track_key}`,
      media: {
        title: view.title,
        artist: view.artist,
        artists: view.artist ? [view.artist] : [],
        album: view.album || view.source_label,
        cover: { url: view.cover_url || "" },
        duration_secs: view.duration_secs > 0 ? Math.round(view.duration_secs) : null,
        media_kind: "audio",
        meta: {
          provider: providerKey,
          identifier: view.track_key,
        },
      },
      requester: {
        uid: "stage",
        name: view.requester_name ?? "",
        is_admin: false,
        guard_level: 0,
      },
      playback_mode: "audio_only",
      priority: "normal",
      requested_at_ms: view.position_at_ms ?? Date.now(),
      is_idle: false,
    },
    effective_mode: "audio_only",
    stream_token: null,
    proxy_url: null,
    duration_secs: view.duration_secs,
    position_secs: view.position_secs,
    position_at_ms: view.position_at_ms ?? Date.now(),
    source_label: view.source_label,
    lyrics: view.lyrics ?? [],
    lyric_now: view.lyric_now ?? null,
    lyric_trans: view.lyric_trans ?? null,
    lyric_roma: view.lyric_roma ?? null,
    lyric_match_status: view.lyric_match_status,
    lyric_matched_provider: view.lyric_matched_provider ?? null,
    lyrics_manually_locked: view.lyrics_manually_locked ?? false,
    track_lyric_offset_ms: view.track_lyric_offset_ms ?? 0,
  };
}

export interface TextInfoConfig {
  enabled: boolean;
  output_dir: string;
  current_template: string;
  playlist_template: string;
}

export interface ShortcutBinding {
  /** Canonical in-app shortcut (e.g. "Space", "Alt+P"); undefined = default, "" = unbound. */
  app?: string;
  /** Canonical OS-wide global hotkey (e.g. "Ctrl+Alt+P"); undefined or "" = disabled. */
  global?: string;
}

export interface ShortcutsConfig {
  global_enabled: boolean;
  lock_in_app_when_locked: boolean;
  auto_lock_fullscreen_game: boolean;
  auto_lock_exempt_apps: string[];
  auto_lock_apps: string[];
  bindings: Record<string, ShortcutBinding>;
}

export const DEFAULT_AUTO_LOCK_EXEMPT_APPS = [
  "obs64.exe",
  "VTube Studio.exe",
  "Shoost.exe",
];

export const DEFAULT_SHORTCUTS_CONFIG: ShortcutsConfig = {
  global_enabled: true,
  lock_in_app_when_locked: true,
  auto_lock_fullscreen_game: true,
  auto_lock_exempt_apps: [...DEFAULT_AUTO_LOCK_EXEMPT_APPS],
  auto_lock_apps: [],
  bindings: {},
};

export type GlobalHotkeyItemState = "ok" | "conflict" | "locked" | "suspended" | "invalid";

export interface GlobalHotkeyEntryStatus {
  action_id: string;
  combo: string;
  state: GlobalHotkeyItemState;
  message?: string | null;
}

export interface DiagnosticsExportResult {
  path: string;
  file_name: string;
  size_bytes: number;
  included_files: string[];
}

export interface GlobalHotkeyStatusSnapshot {
  supported: boolean;
  is_elevated?: boolean;
  global_enabled: boolean;
  suspended: boolean;
  manual_locked: boolean;
  auto_locked_app?: string | null;
  auto_lock_bypassed: boolean;
  effective_locked: boolean;
  registered_count: number;
  conflict_count: number;
  entries: GlobalHotkeyEntryStatus[];
}

export interface RunningAppCandidate {
  process_name: string;
  window_title: string;
}

export interface HotkeyTriggeredPayload {
  action_id: string;
  from_global: boolean;
}

export interface AppConfig {
  server_port: number;
  allow_lan_remote: boolean;
  room_id?: number | null;
  auto_connect_room: boolean;
  volume: number;
  video_volume?: number;
  muted: boolean;
  pause_fade_enabled?: boolean;
  pause_fade_ms?: number;
  audio_output_device?: string | null;
  play_order_mode: PlayOrderMode;
  active_playlist_id: string;
  global_video_enabled: boolean;
  video_audio_output: VideoAudioOutput;
  video_quality?: "360p" | "480p" | "720p" | "1080p" | string;
  video_playback_rate?: number;
  use_idle_playlist: boolean;
  play_next_on_error: boolean;
  local_music_dirs: string[];
  saved_rooms: SavedRoomProfile[];
  audio_backend: AudioBackendKind;
  mpv_path: string;
  mpv_extra_args: string;
  loudness: LoudnessConfig;
  smtc_enabled: boolean;
  auto_check_updates: boolean;
  close_to_tray?: boolean;
  preserve_queue_on_exit?: boolean;
  auto_enrich_lyrics?: boolean;
  upgrade_lrc_to_karaoke?: boolean;
  lyric_offset_ms?: number;
  privileged_uids?: string[];
  privilege_notice_acknowledged?: boolean;
  diange: DiangeConfig;
  qiege: QiegeConfig;
  yinliang: YinliangConfig;
  shengdiao?: ShengdiaoConfig;
  overlay: OverlayConfig;
  obs_ws?: ObsWebSocketConfig;
  capture?: CaptureRouterConfig;
  playercap_compat?: PlayerCapCompatConfig;
  spout?: SpoutConfig;
  shortcuts?: ShortcutsConfig;
  danmaku?: DanmakuAssistantConfig;
  textinfo: TextInfoConfig;
}

export type SpoutAlphaMode = "straight" | "premultiplied" | "unity_blend_compat";
export type SpoutEffectLayerMode = "full" | "split_bg_fg";
export type SpoutStageLightStyle = "aurora" | "stage_rim" | "pulse_wash";
export type SpoutBoardCorner = "top_right" | "top_left" | "bottom_right" | "bottom_left";
export type CompositeEffectLayerMode = "full" | "fg_only";
export type CompositePlane = "back" | "front";
export type CompositeLyricAutoPlaneRule =
  | "manual"
  | "singing_source_front"
  | "queue_front_idle_back";

export interface CompositePlaneAssignments {
  effect_bg: CompositePlane;
  effect_lyrics: CompositePlane;
  stage_light: CompositePlane;
  board: CompositePlane;
  lyrics: CompositePlane;
  spectrum: CompositePlane;
  video: CompositePlane;
  danmaku: CompositePlane;
}

export const DEFAULT_COMPOSITE_PLANE_ASSIGNMENTS: CompositePlaneAssignments = {
  effect_bg: "back",
  effect_lyrics: "front",
  stage_light: "back",
  board: "front",
  lyrics: "front",
  spectrum: "front",
  video: "front",
  danmaku: "front",
};

export interface CompositeWidgetPlacement {
  x: number;
  y: number;
  scale: number;
  opacity: number;
  z_index: number;
}

export interface CompositeLayoutSet {
  board: CompositeWidgetPlacement;
  lyrics: CompositeWidgetPlacement;
  spectrum: CompositeWidgetPlacement;
  video: CompositeWidgetPlacement;
  danmaku: CompositeWidgetPlacement;
  video_fullscreen: boolean;
}

export interface SpoutCompositeConfig {
  include_effect: boolean;
  include_effect_bg?: boolean | null;
  include_effect_lyrics?: boolean | null;
  effect_layer_mode?: CompositeEffectLayerMode;
  plane_assignments?: Partial<CompositePlaneAssignments> | null;
  lyric_auto_plane_rule?: CompositeLyricAutoPlaneRule;
  include_stage_light?: boolean;
  include_lyrics: boolean;
  allow_lyrics_with_effect?: boolean;
  include_board: boolean;
  include_spectrum: boolean;
  include_video: boolean;
  include_danmaku?: boolean;
  clamp_to_safe_bounds?: boolean;
  board_corner: SpoutBoardCorner | string;
  board_scale: number;
  landscape_layout?: CompositeLayoutSet | null;
  portrait_layout?: CompositeLayoutSet | null;
}

export function effectiveIncludeEffectBg(cfg?: Partial<SpoutCompositeConfig> | null): boolean {
  if (typeof cfg?.include_effect_bg === "boolean") return cfg.include_effect_bg;
  return cfg?.include_effect !== false;
}

export function effectiveIncludeEffectLyrics(cfg?: Partial<SpoutCompositeConfig> | null): boolean {
  if (typeof cfg?.include_effect_lyrics === "boolean") return cfg.include_effect_lyrics;
  return cfg?.include_effect !== false;
}

export function resolveCompositePlaneAssignments(
  cfg?: Partial<SpoutCompositeConfig> | null,
): CompositePlaneAssignments {
  const raw = cfg?.plane_assignments;
  const pick = (v: unknown, def: CompositePlane): CompositePlane =>
    v === "back" || v === "front" ? v : def;
  return {
    effect_bg: pick(raw?.effect_bg, DEFAULT_COMPOSITE_PLANE_ASSIGNMENTS.effect_bg),
    effect_lyrics: pick(raw?.effect_lyrics, DEFAULT_COMPOSITE_PLANE_ASSIGNMENTS.effect_lyrics),
    stage_light: pick(raw?.stage_light, DEFAULT_COMPOSITE_PLANE_ASSIGNMENTS.stage_light),
    board: pick(raw?.board, DEFAULT_COMPOSITE_PLANE_ASSIGNMENTS.board),
    lyrics: pick(raw?.lyrics, DEFAULT_COMPOSITE_PLANE_ASSIGNMENTS.lyrics),
    spectrum: pick(raw?.spectrum, DEFAULT_COMPOSITE_PLANE_ASSIGNMENTS.spectrum),
    video: pick(raw?.video, DEFAULT_COMPOSITE_PLANE_ASSIGNMENTS.video),
    danmaku: pick(raw?.danmaku, DEFAULT_COMPOSITE_PLANE_ASSIGNMENTS.danmaku),
  };
}

export function resolveStageBgSenderName(frontSenderName?: string | null): string {
  const base = (frontSenderName ?? "").trim() || "Canto - Stage";
  return `${base} BG`;
}

export interface SpoutFxConfig {
  alpha_mode: SpoutAlphaMode;
  flip_y: boolean;
  gamma: number;
  bloom_intensity: number;
  bloom_threshold: number;
  bass_chromatic: number;
  edge_feather: number;
  saturation: number;
  brightness: number;
  opacity: number;
}

export interface SpoutChannelConfig {
  enabled: boolean;
  sender_name: string;
  width: number;
  height: number;
  target_fps: number;
  source_route: ObsSourceParam | string;
  test_pattern: boolean;
  demo_when_idle: boolean;
  fx: SpoutFxConfig;
}

export interface SpoutConfig {
  master_enabled: boolean;
  gpu_adapter_luid?: number | null;
  gpu_adapter_name?: string | null;
  effect_layer_mode: SpoutEffectLayerMode;
  stage_light_style: SpoutStageLightStyle;
  composite_options: SpoutCompositeConfig;
  stage_composite: SpoutChannelConfig;
  board: SpoutChannelConfig;
  video: SpoutChannelConfig;
  lyrics: SpoutChannelConfig;
  spectrum: SpoutChannelConfig;
  effect: SpoutChannelConfig;
  stage_light: SpoutChannelConfig;
  danmaku: SpoutChannelConfig;
}

export interface SpoutGpuAdapterInfo {
  name: string;
  luid: number;
  luid_hex: string;
  dedicated_vram_mb: number;
  vendor_id: number;
  device_id: number;
  is_high_performance_default: boolean;
}

export interface ExternalSpoutSenderInfo {
  name: string;
  width: number;
  height: number;
  format: number;
  share_handle_hex: string;
  description: string;
  partner_id: number;
  adapter_luid?: number | null;
  adapter_name?: string | null;
  compatible_with_active_gpu?: boolean | null;
  probe_error?: string | null;
}

export interface SpoutChannelStatus {
  channel_id: string;
  sender_name: string;
  enabled: boolean;
  running: boolean;
  width: number;
  height: number;
  fps: number;
  frames_published: number;
  uses_webview: boolean;
  reused_effect_surface: boolean;
  last_error?: string | null;
}

export interface SpoutStatusSnapshot {
  supported: boolean;
  master_enabled: boolean;
  running: boolean;
  active_adapter?: SpoutGpuAdapterInfo | null;
  active_webview_count: number;
  active_sender_count: number;
  is_elevated_admin: boolean;
  framecount_registry_enabled?: boolean | null;
  channels: SpoutChannelStatus[];
  last_error?: string | null;
}

export const DEFAULT_SPOUT_FX: SpoutFxConfig = {
  alpha_mode: "straight",
  flip_y: false,
  gamma: 1.0,
  bloom_intensity: 0.0,
  bloom_threshold: 0.65,
  bass_chromatic: 0.0,
  edge_feather: 0.0,
  saturation: 1.0,
  brightness: 1.0,
  opacity: 1.0,
};

export const DEFAULT_LANDSCAPE_COMPOSITE_LAYOUT: CompositeLayoutSet = {
  board: { x: 0.84, y: 0.24, scale: 0.85, opacity: 1.0, z_index: 40 },
  lyrics: { x: 0.5, y: 0.78, scale: 1.0, opacity: 1.0, z_index: 25 },
  spectrum: { x: 0.22, y: 0.9, scale: 0.72, opacity: 1.0, z_index: 30 },
  video: { x: 0.5, y: 0.5, scale: 1.0, opacity: 1.0, z_index: 10 },
  danmaku: { x: 0.15, y: 0.5, scale: 0.9, opacity: 1.0, z_index: 35 },
  video_fullscreen: true,
};

export const DEFAULT_PORTRAIT_COMPOSITE_LAYOUT: CompositeLayoutSet = {
  board: { x: 0.5, y: 0.16, scale: 0.82, opacity: 1.0, z_index: 40 },
  lyrics: { x: 0.5, y: 0.76, scale: 0.92, opacity: 1.0, z_index: 25 },
  spectrum: { x: 0.5, y: 0.88, scale: 0.78, opacity: 1.0, z_index: 30 },
  video: { x: 0.5, y: 0.46, scale: 0.92, opacity: 1.0, z_index: 10 },
  danmaku: { x: 0.5, y: 0.56, scale: 0.88, opacity: 1.0, z_index: 35 },
  video_fullscreen: false,
};

export function cloneCompositeLayout(src: CompositeLayoutSet): CompositeLayoutSet {
  return {
    board: { ...src.board },
    lyrics: { ...src.lyrics },
    spectrum: { ...src.spectrum },
    video: { ...src.video },
    danmaku: { ...(src.danmaku ?? DEFAULT_LANDSCAPE_COMPOSITE_LAYOUT.danmaku!) },
    video_fullscreen: Boolean(src.video_fullscreen),
  };
}

export function migrateLegacyCompositeLandscape(
  boardCorner?: string,
  boardScale?: number,
): CompositeLayoutSet {
  const base = cloneCompositeLayout(DEFAULT_LANDSCAPE_COMPOSITE_LAYOUT);
  const corner = boardCorner || "top_right";
  const posMap: Record<string, [number, number]> = {
    top_left: [0.16, 0.24],
    bottom_left: [0.16, 0.76],
    bottom_right: [0.84, 0.76],
    top_right: [0.84, 0.24],
  };
  const [bx, by] = posMap[corner] ?? posMap.top_right;
  base.board.x = bx;
  base.board.y = by;
  if (typeof boardScale === "number" && Number.isFinite(boardScale)) {
    base.board.scale = Math.max(0.5, Math.min(1.5, boardScale));
  }
  if (corner === "bottom_left") {
    base.spectrum.x = 0.78;
  }
  return base;
}

export function resolveCompositeLayout(
  cfg: Partial<SpoutCompositeConfig> | null | undefined,
  width: number,
  height: number,
): { isPortrait: boolean; layout: CompositeLayoutSet } {
  const isPortrait = width / Math.max(1, height) < 0.85;
  const fallback = isPortrait
    ? cloneCompositeLayout(DEFAULT_PORTRAIT_COMPOSITE_LAYOUT)
    : migrateLegacyCompositeLandscape(cfg?.board_corner, cfg?.board_scale);
  const raw = isPortrait ? cfg?.portrait_layout : cfg?.landscape_layout;
  const mergeP = (
    p: Partial<CompositeWidgetPlacement> | undefined,
    def: CompositeWidgetPlacement,
    isVideo: boolean,
  ): CompositeWidgetPlacement => {
    const x = typeof p?.x === "number" && Number.isFinite(p.x) ? Math.max(0, Math.min(1, p.x)) : def.x;
    const y = typeof p?.y === "number" && Number.isFinite(p.y) ? Math.max(0, Math.min(1, p.y)) : def.y;
    const scale =
      typeof p?.scale === "number" && Number.isFinite(p.scale)
        ? Math.max(0.3, Math.min(2.0, p.scale))
        : def.scale;
    const opacity =
      typeof p?.opacity === "number" && Number.isFinite(p.opacity)
        ? Math.max(0, Math.min(1, p.opacity))
        : def.opacity;
    const rawZ = typeof p?.z_index === "number" && Number.isFinite(p.z_index) ? Math.round(p.z_index) : def.z_index;
    const z_index = isVideo ? Math.max(0, Math.min(10, rawZ)) : Math.max(20, Math.min(100, rawZ));
    return { x, y, scale, opacity, z_index };
  };
  return {
    isPortrait,
    layout: {
      board: mergeP(raw?.board, fallback.board, false),
      lyrics: mergeP(raw?.lyrics, fallback.lyrics, false),
      spectrum: mergeP(raw?.spectrum, fallback.spectrum, false),
      video: mergeP(raw?.video, fallback.video, true),
      danmaku: mergeP(raw?.danmaku, fallback.danmaku!, false),
      video_fullscreen: raw?.video_fullscreen ?? fallback.video_fullscreen,
    },
  };
}

/**
 * Exact canonical aspect-preserving destination rect `[left, top, width, height]` in `[0..1]` canvas
 * coordinates (matches Rust `firefly_spout::compute_aspect_fit_dst_rect` bit-for-bit!).
 */
export function computeAspectFitDstRect(
  canvasW: number,
  canvasH: number,
  srcW: number,
  srcH: number,
  placement: CompositeWidgetPlacement,
  fullscreen: boolean,
  clampToSafeBounds: boolean,
): [number, number, number, number] {
  const cw = Math.max(1, canvasW);
  const ch = Math.max(1, canvasH);
  const sw = Math.max(1, srcW);
  const sh = Math.max(1, srcH);
  const srcAspect = Math.max(0.1, Math.min(10, sw / sh));

  if (fullscreen) {
    const canvasAspect = cw / ch;
    const [normW, normH] =
      srcAspect > canvasAspect
        ? [1.0, Math.max(0.05, Math.min(1.0, canvasAspect / srcAspect))]
        : [Math.max(0.05, Math.min(1.0, srcAspect / canvasAspect)), 1.0];
    return [(1 - normW) * 0.5, (1 - normH) * 0.5, normW, normH];
  }

  const scale = Number.isFinite(placement.scale) ? Math.max(0.3, Math.min(2.0, placement.scale)) : 1.0;
  const fitW = cw >= ch ? 0.56 * cw : 0.92 * cw;
  const fitH = 0.56 * ch;
  let boxW = Math.min(fitW * scale, fitH * scale * srcAspect);
  let boxH = boxW / srcAspect;
  if (boxW > cw) {
    boxW = cw;
    boxH = boxW / srcAspect;
  }
  if (boxH > ch) {
    boxH = ch;
    boxW = boxH * srcAspect;
  }
  const normW = Math.max(0.05, Math.min(1.0, boxW / cw));
  const normH = Math.max(0.05, Math.min(1.0, boxH / ch));
  const cx = Number.isFinite(placement.x) ? Math.max(0, Math.min(1, placement.x)) : 0.5;
  const cy = Number.isFinite(placement.y) ? Math.max(0, Math.min(1, placement.y)) : 0.5;
  let left = cx - normW * 0.5;
  let top = cy - normH * 0.5;
  if (clampToSafeBounds) {
    left = Math.max(0, Math.min(Math.max(0, 1 - normW), left));
    top = Math.max(0, Math.min(Math.max(0, 1 - normH), top));
  }
  return [left, top, normW, normH];
}

export const DEFAULT_SPOUT_COMPOSITE: SpoutCompositeConfig = {
  include_effect: true,
  include_effect_bg: true,
  include_effect_lyrics: true,
  effect_layer_mode: "full",
  plane_assignments: { ...DEFAULT_COMPOSITE_PLANE_ASSIGNMENTS },
  lyric_auto_plane_rule: "manual",
  include_stage_light: false,
  include_lyrics: true,
  allow_lyrics_with_effect: false,
  include_board: true,
  include_spectrum: true,
  include_video: true,
  include_danmaku: false,
  clamp_to_safe_bounds: true,
  board_corner: "top_right",
  board_scale: 0.85,
  landscape_layout: cloneCompositeLayout(DEFAULT_LANDSCAPE_COMPOSITE_LAYOUT),
  portrait_layout: cloneCompositeLayout(DEFAULT_PORTRAIT_COMPOSITE_LAYOUT),
};

function makeDefaultSpoutChannel(
  sender_name: string,
  width: number,
  height: number,
  enabled: boolean,
): SpoutChannelConfig {
  return {
    enabled,
    sender_name,
    width,
    height,
    target_fps: 60,
    source_route: "auto",
    test_pattern: false,
    demo_when_idle: false,
    fx: { ...DEFAULT_SPOUT_FX },
  };
}

export const DEFAULT_SPOUT_CONFIG: SpoutConfig = {
  master_enabled: false,
  gpu_adapter_luid: null,
  gpu_adapter_name: null,
  effect_layer_mode: "full",
  stage_light_style: "aurora",
  composite_options: { ...DEFAULT_SPOUT_COMPOSITE },
  stage_composite: makeDefaultSpoutChannel("Canto - Stage", 1920, 1080, true),
  board: makeDefaultSpoutChannel("Canto - Board", 960, 960, false),
  video: makeDefaultSpoutChannel("Canto - Video", 1920, 1080, false),
  lyrics: makeDefaultSpoutChannel("Canto - Lyrics", 1920, 480, false),
  spectrum: makeDefaultSpoutChannel("Canto - Spectrum", 1920, 360, false),
  effect: makeDefaultSpoutChannel("Canto - Effect", 1920, 1080, false),
  stage_light: makeDefaultSpoutChannel("Canto - Stage Light", 1280, 720, false),
  danmaku: makeDefaultSpoutChannel("Canto - Danmaku", 960, 1440, false),
};

export function resolveSpoutConfig(raw?: Partial<SpoutConfig> | null): SpoutConfig {
  const mergeCh = (
    fallback: SpoutChannelConfig,
    ch?: Partial<SpoutChannelConfig> | null,
  ): SpoutChannelConfig => ({
    ...fallback,
    ...(ch ?? {}),
    fx: { ...DEFAULT_SPOUT_FX, ...(ch?.fx ?? {}) },
  });
  const rawComp = raw?.composite_options;
  const effBg = effectiveIncludeEffectBg(rawComp);
  const effLy = effectiveIncludeEffectLyrics(rawComp);
  const rawRule = rawComp?.lyric_auto_plane_rule;
  const mergedRule: CompositeLyricAutoPlaneRule =
    rawRule === "singing_source_front" || rawRule === "queue_front_idle_back"
      ? rawRule
      : "manual";
  const mergedComp: SpoutCompositeConfig = {
    ...DEFAULT_SPOUT_COMPOSITE,
    ...(rawComp ?? {}),
    include_effect: effBg || effLy,
    include_effect_bg: effBg,
    include_effect_lyrics: effLy,
    effect_layer_mode: rawComp?.effect_layer_mode === "fg_only" ? "fg_only" : "full",
    plane_assignments: resolveCompositePlaneAssignments(rawComp),
    lyric_auto_plane_rule: mergedRule,
    include_stage_light: Boolean(rawComp?.include_stage_light ?? false),
    include_danmaku: Boolean(rawComp?.include_danmaku ?? false),
    allow_lyrics_with_effect: Boolean(rawComp?.allow_lyrics_with_effect ?? false),
    clamp_to_safe_bounds: rawComp?.clamp_to_safe_bounds !== false,
    landscape_layout: resolveCompositeLayout(rawComp, 1920, 1080).layout,
    portrait_layout: resolveCompositeLayout(rawComp, 1080, 1920).layout,
  };
  return {
    ...DEFAULT_SPOUT_CONFIG,
    ...(raw ?? {}),
    composite_options: mergedComp,
    stage_composite: mergeCh(DEFAULT_SPOUT_CONFIG.stage_composite, raw?.stage_composite),
    board: mergeCh(DEFAULT_SPOUT_CONFIG.board, raw?.board),
    video: mergeCh(DEFAULT_SPOUT_CONFIG.video, raw?.video),
    lyrics: mergeCh(DEFAULT_SPOUT_CONFIG.lyrics, raw?.lyrics),
    spectrum: mergeCh(DEFAULT_SPOUT_CONFIG.spectrum, raw?.spectrum),
    effect: mergeCh(DEFAULT_SPOUT_CONFIG.effect, raw?.effect),
    stage_light: mergeCh(DEFAULT_SPOUT_CONFIG.stage_light, raw?.stage_light),
    danmaku: mergeCh(DEFAULT_SPOUT_CONFIG.danmaku!, raw?.danmaku),
  };
}

export interface ToastNotice {
  id: string;
  level: "info" | "success" | "warning" | "error" | string;
  title: string;
  detail: string;
  timestamp_ms: number;
}

export interface StageSnapshot {
  status: PlayerStatus;
  now_playing?: NowPlaying | null;
  queue: QueueItem[];
  album_queue?: QueueItem[];
  paused_album_track?: PausedAlbumTrack | null;
  developer_priority_override?: RequestPriority | null;
  idle_playlist: QueueItem[];
  saved_playlists: SavedPlaylist[];
  active_playlist_id: string;
  history: QueueItem[];
  blacklist: BlacklistEntry[];
  recent_danmaku: DanmakuMessage[];
  room_id?: number | null;
  room_state: ConnectionState;
  room_message?: string | null;
  rooms: RoomStatusInfo[];
  active_audio_backend: AudioBackendKind;
  pitch_semitones?: number;
  pitch_preserve_formants?: boolean;
  pitch_capability?: PitchCapability;
  effective_lyric_plane?: CompositePlane;
  lyric_plane_overridden?: boolean;
  last_update_check?: UpdateCheckResult | null;
  vote_skip_count: number;
  stage_output?: StageOutputView | null;
  wesing_output?: StageOutputView | null;
  capture?: CaptureOverview | null;
  config: AppConfig;
}

export interface ProviderAuthStatus {
  provider: string;
  display_name: string;
  supports_qr_login: boolean;
  qr_channels?: string[];
  supports_cookie: boolean;
  supports_video: boolean;
  logged_in: boolean;
  nickname?: string | null;
}

export interface QrLoginSession {
  provider: string;
  url: string;
  key: string;
  channel?: string | null;
  image_data_url?: string | null;
}

export interface QrLoginPollResult {
  status: "pending" | "scanned" | "success" | "expired" | "error";
  message: string;
  nickname?: string | null;
}

export interface DesktopLyricsStatus {
  visible: boolean;
  click_through: boolean;
}

export interface DesktopDanmakuStatus {
  visible: boolean;
  click_through: boolean;
}

export type DanmakuEnterMode = "off" | "ticker" | "guard_only" | "all";
export type DanmakuSkinId = "theater" | "bubble" | "minimal" | "vtuber_pastel" | "compact_ticker";
export type DanmakuBubbleWidthMode = "fill" | "fit" | "custom";
export type DanmakuMessageAlign = "left" | "center" | "right";
export type DanmakuCeremonyFxMode = "off" | "guard_only" | "high_value" | "all_paid";
export type DanmakuOfficialFxStyle =
  | "bilibili_official"
  | "theme_custom"
  | "canto_spotlight"
  | "off";
export type DanmakuOfficialFxTarget = "danmaku_and_standalone" | "standalone_only";

export interface DanmakuAssistantConfig {
  enabled: boolean;
  skin: DanmakuSkinId | string;
  overlay_layout?: DanmakuLayoutId | string;
  theme?: CantoThemeId | string;
  theme_variant?: string;
  bubble_width_mode?: DanmakuBubbleWidthMode | string;
  bubble_width_pct?: number;
  message_align?: DanmakuMessageAlign | string;
  color_mode?: CantoColorMode | string;
  accent_color?: string;
  accent_secondary_color?: string;
  name_color?: string;
  respect_user_name_color?: boolean;
  text_color?: string;
  meta_color?: string;
  stroke_color?: string;
  bg_color?: string;
  frame_border_color?: string;
  card_bg_color?: string;
  card_border_color?: string;
  gift_card_bg_color?: string;
  text_opacity?: number;
  card_bg_opacity?: number | null;
  panel_bg_opacity?: number;
  show_stage_frame?: boolean;
  frame_opacity?: number;
  show_ornaments?: boolean;
  ornament_scale?: number;
  ambient_motion_enabled?: boolean;
  ornament_hue_sync?: boolean;
  show_stage_header?: boolean;
  stage_title?: string;
  enable_stage_tilt?: boolean;
  stage_tilt_deg?: number | null;
  highlight_latest?: boolean;
  backdrop_blur?: number;
  corner_radius?: number;
  card_padding?: number;
  stage_padding_scale?: number;
  item_gap?: number;
  desktop_opacity: number;
  font_scale: number;
  font_family?: string;
  font_weight?: number;
  name_font_scale?: number;
  body_font_scale?: number;
  gift_font_scale?: number;
  meta_font_scale?: number;
  status_font_scale?: number;
  avatar_size?: number;
  letter_spacing?: number;
  line_height?: number;
  stroke_width?: number;
  text_shadow_strength?: number;
  enable_animations?: boolean;
  gift_fx_enabled?: boolean;
  ceremony_fx_mode?: DanmakuCeremonyFxMode | string;
  official_fx_style?: DanmakuOfficialFxStyle | string;
  official_fx_target?: DanmakuOfficialFxTarget | string;
  official_fx_scale?: number;
  fx_intensity?: number;
  fx_quality?: FxQualityTier | string;
  tier_styling_enabled?: boolean;
  fan_medal_current_room_only?: boolean;
  avatar_mode?: DanmakuAvatarMode | string;
  show_avatar: boolean;
  show_medal: boolean;
  show_timestamp: boolean;
  show_online_count?: boolean;
  show_gifts: boolean;
  show_free_gifts: boolean;
  show_super_chat: boolean;
  show_guard: boolean;
  show_red_pocket: boolean;
  show_like: boolean;
  enter_mode: DanmakuEnterMode;
  hide_lottery_danmaku: boolean;
  hide_song_commands: boolean;
  min_gift_milli_cny: number;
  blocked_uids: string[];
  blocked_keywords: string[];
  window_x?: number | null;
  window_y?: number | null;
  window_width: number;
  window_height: number;
  click_through: boolean;
  overlay_width?: number;
  overlay_height?: number;
  overlay_opacity?: number;
  overlay_max_items?: number;
  show_sc_ticker?: boolean;
  spout_static_stickers?: boolean;
  spout_freeze_stickers?: boolean;
  animate_bilibili_emots?: boolean;
  tts_enabled?: boolean;
  tts_voice_uri?: string;
  tts_rate?: number;
  tts_volume?: number;
  tts_read_danmaku?: boolean;
  tts_read_super_chat?: boolean;
  tts_read_guard?: boolean;
  tts_read_gifts?: boolean;
  tts_min_gift_milli_cny?: number;
  tts_read_username?: boolean;
  tts_max_chars?: number;
}

export const DEFAULT_DANMAKU_CONFIG: DanmakuAssistantConfig = {
  enabled: true,
  skin: "theater",
  overlay_layout: "signature",
  theme: "nocturne",
  color_mode: "theme_native",
  desktop_opacity: 0.88,
  font_scale: 1.0,
  avatar_mode: "theme",
  show_avatar: true,
  show_medal: true,
  show_timestamp: true,
  show_online_count: true,
  show_ornaments: true,
  ornament_scale: 1.0,
  ambient_motion_enabled: true,
  ornament_hue_sync: false,
  status_font_scale: 1.0,
  enable_stage_tilt: false,
  stage_tilt_deg: 0,
  show_gifts: true,
  show_free_gifts: true,
  show_super_chat: true,
  show_guard: true,
  show_red_pocket: true,
  show_like: false,
  enter_mode: "ticker",
  hide_lottery_danmaku: true,
  hide_song_commands: false,
  min_gift_milli_cny: 0,
  blocked_uids: [],
  blocked_keywords: [],
  window_x: null,
  window_y: null,
  window_width: 380,
  window_height: 620,
  click_through: false,
  overlay_width: 480,
  overlay_height: 720,
  overlay_opacity: 0.78,
  overlay_max_items: 24,
  show_sc_ticker: true,
  spout_static_stickers: true,
  spout_freeze_stickers: false,
  animate_bilibili_emots: true,
  stage_padding_scale: 1.0,
  ceremony_fx_mode: "high_value",
  official_fx_style: "bilibili_official",
  official_fx_target: "danmaku_and_standalone",
  official_fx_scale: 0.92,
  tts_enabled: false,
  tts_voice_uri: "",
  tts_rate: 1.05,
  tts_volume: 0.85,
  tts_read_danmaku: true,
  tts_read_super_chat: true,
  tts_read_guard: true,
  tts_read_gifts: true,
  tts_min_gift_milli_cny: 1000,
  tts_read_username: true,
  tts_max_chars: 60,
};

export type ResolvedDanmakuConfig = Required<
  Omit<
    DanmakuAssistantConfig,
    | "window_x"
    | "window_y"
    | "card_bg_opacity"
    | "overlay_layout"
    | "theme"
    | "fx_quality"
    | "color_mode"
    | "bubble_width_mode"
    | "message_align"
    | "avatar_mode"
    | "stage_tilt_deg"
    | "ceremony_fx_mode"
    | "official_fx_style"
    | "official_fx_target"
  >
> & {
  window_x?: number | null;
  window_y?: number | null;
  overlay_layout: DanmakuLayoutId;
  theme: CantoThemeId;
  theme_variant: string;
  bubble_width_mode: DanmakuBubbleWidthMode;
  bubble_width_pct: number;
  message_align: DanmakuMessageAlign;
  avatar_mode: DanmakuAvatarMode;
  stage_tilt_deg: number;
  stage_padding_scale: number;
  ceremony_fx_mode: DanmakuCeremonyFxMode;
  official_fx_style: DanmakuOfficialFxStyle;
  official_fx_target: DanmakuOfficialFxTarget;
  official_fx_scale: number;
  spout_freeze_stickers: boolean;
  animate_bilibili_emots: boolean;
  color_mode: CantoColorMode;
  card_bg_opacity: number;
  fx_quality: FxQualityTier;
};

export function resolveDanmakuConfig(
  raw?: Partial<DanmakuAssistantConfig> | null,
): Required<
  Pick<
    DanmakuAssistantConfig,
    | "enabled"
    | "skin"
    | "desktop_opacity"
    | "font_scale"
    | "show_avatar"
    | "show_medal"
    | "show_timestamp"
    | "show_gifts"
    | "show_free_gifts"
    | "show_super_chat"
    | "show_guard"
    | "show_red_pocket"
    | "show_like"
    | "enter_mode"
    | "hide_lottery_danmaku"
    | "hide_song_commands"
    | "min_gift_milli_cny"
    | "blocked_uids"
    | "blocked_keywords"
    | "window_width"
    | "window_height"
    | "click_through"
    | "overlay_width"
    | "overlay_height"
    | "overlay_opacity"
    | "overlay_max_items"
    | "show_sc_ticker"
    | "spout_static_stickers"
    | "spout_freeze_stickers"
    | "tts_enabled"
    | "tts_voice_uri"
    | "tts_rate"
    | "tts_volume"
    | "tts_read_danmaku"
    | "tts_read_super_chat"
    | "tts_read_guard"
    | "tts_read_gifts"
    | "tts_min_gift_milli_cny"
    | "tts_read_username"
    | "tts_max_chars"
  >
> &
  DanmakuAssistantConfig {
  return {
    ...DEFAULT_DANMAKU_CONFIG,
    ...(raw ?? {}),
    overlay_width: raw?.overlay_width ?? 480,
    overlay_height: raw?.overlay_height ?? 720,
    overlay_opacity: raw?.overlay_opacity ?? 0.78,
    overlay_max_items: raw?.overlay_max_items ?? 24,
    show_sc_ticker: raw?.show_sc_ticker ?? true,
    spout_static_stickers: raw?.spout_static_stickers ?? true,
    spout_freeze_stickers: raw?.spout_freeze_stickers ?? false,
    tts_enabled: raw?.tts_enabled ?? false,
    tts_voice_uri: raw?.tts_voice_uri ?? "",
    tts_rate: raw?.tts_rate ?? 1.05,
    tts_volume: raw?.tts_volume ?? 0.85,
    tts_read_danmaku: raw?.tts_read_danmaku ?? true,
    tts_read_super_chat: raw?.tts_read_super_chat ?? true,
    tts_read_guard: raw?.tts_read_guard ?? true,
    tts_read_gifts: raw?.tts_read_gifts ?? true,
    tts_min_gift_milli_cny: raw?.tts_min_gift_milli_cny ?? 1000,
    tts_read_username: raw?.tts_read_username ?? true,
    tts_max_chars: raw?.tts_max_chars ?? 60,
  };
}

export type CurrencyStatus = "paid" | "free" | "unknown" | "unsupported";
export type PriceConfidence = "verified" | "estimated" | "unknown";

export interface MonetarySummary {
  confirmed_spend_milli_cny?: number | null;
  estimated_spend_milli_cny?: number | null;
  listed_value_milli_cny?: number | null;
  free_coin: number;
  currency_status: CurrencyStatus;
  confidence: PriceConfidence;
  raw_unit?: string | null;
  raw_amount?: number | null;
  pricing_rule?: string | null;
  valuation_basis?: string | null;
}

export interface BlindGiftInfo {
  config_id: number;
  original_gift_id: number;
  original_gift_name: string;
  gift_action: string;
  cost_milli_cny?: number | null;
  unboxed_value_milli_cny?: number | null;
  net_profit_milli_cny?: number | null;
}

export interface DanmakuEmot {
  token: string;
  url: string;
  animated_url?: string | null;
  static_url?: string | null;
  label?: string | null;
  width?: number;
  height?: number;
  is_dynamic?: boolean;
}

export type RedPocketPhase = "new" | "start";
export type InteractAction = "enter" | "follow" | "share" | "special_follow" | "mutual_follow";

interface ChatFeedItemBase {
  id: string;
  seq: number;
  platform?: LivePlatform;
  slot_id?: string;
  room_id: number;
  timestamp_ms: number;
  user?: LiveUser | null;
}

export type ChatFeedItem =
  | (ChatFeedItemBase & {
      kind: "danmaku";
      text: string;
      emots?: DanmakuEmot[];
      sticker?: DanmakuEmot | null;
      reply_uname?: string | null;
      reply_uname_color?: string | null;
      color?: number | null;
      is_lottery_danmaku?: boolean;
      msg_id?: string | null;
    })
  | (ChatFeedItemBase & {
      kind: "gift";
      gift_id: number;
      gift_name: string;
      action: string;
      num: number;
      gift_icon?: string | null;
      gift_webp?: string | null;
      official_effect_id?: number | null;
      secondary_effect_id?: number | null;
      batch_combo_id?: string | null;
      money: MonetarySummary;
      blind_gift?: BlindGiftInfo | null;
      is_combo_settled?: boolean;
      tts_announce?: boolean;
    })
  | (ChatFeedItemBase & {
      kind: "super_chat";
      sc_id: number;
      message: string;
      price_cny: number;
      duration_secs: number;
      start_time_ms: number;
      end_time_ms: number;
      bg_color?: string | null;
      bg_bottom_color?: string | null;
      bg_price_color?: string | null;
      money: MonetarySummary;
    })
  | (ChatFeedItemBase & {
      kind: "guard";
      guard_level: number;
      gift_name: string;
      num: number;
      unit: string;
      toast_msg?: string | null;
      is_toast_authoritative: boolean;
      order_id?: string | null;
      money: MonetarySummary;
    })
  | (ChatFeedItemBase & {
      kind: "red_pocket";
      lot_id: number;
      phase: RedPocketPhase;
      gift_name: string;
      num: number;
      duration_secs: number;
      money: MonetarySummary;
    })
  | (ChatFeedItemBase & {
      kind: "interact";
      action: InteractAction;
    })
  | (ChatFeedItemBase & {
      kind: "entry_effect";
      copy_writing: string;
      privilege_type: number;
    })
  | (ChatFeedItemBase & {
      kind: "like";
      like_text: string;
    })
  | (ChatFeedItemBase & {
      kind: "system_notice";
      level: string;
      message: string;
    });

export interface ActiveSuperChat {
  sc_id: number;
  item_id: string;
  room_id: number;
  user: LiveUser;
  message: string;
  price_cny: number;
  duration_secs: number;
  start_time_ms: number;
  end_time_ms: number;
  bg_color?: string | null;
  bg_bottom_color?: string | null;
  bg_price_color?: string | null;
  money: MonetarySummary;
}

export interface ChatSessionStats {
  danmaku_count: number;
  paid_gift_count: number;
  free_gift_count: number;
  unknown_currency_gift_count: number;
  super_chat_count: number;
  guard_count: number;
  red_pocket_count: number;
  enter_count: number;
  like_click_count: number;
  confirmed_spend_milli_cny: number;
  estimated_spend_milli_cny: number;
  blind_box_net_profit_milli_cny: number;
  free_coin_total: number;
  bilibili_confirmed_milli_cny?: number;
  douyin_diamonds_total?: number;
  douyin_estimated_ref_milli_cny?: number;
}

export interface ChatRoomRuntimeState {
  room_id?: number | null;
  is_live?: boolean | null;
  title?: string | null;
  area_name?: string | null;
  online_rank_count?: number | null;
  watched_count?: number | null;
  watched_text?: string | null;
  like_total?: number | null;
  active_platforms?: LivePlatform[];
  bilibili_online?: number | null;
  douyin_online?: number | null;
  online_seat_total?: number | null;
}

export type ChatFeedEvent =
  | {
      type: "snapshot";
      room_generation: number;
      seq: number;
      items: ChatFeedItem[];
      active_super_chats: ActiveSuperChat[];
      latest_ticker?: ChatFeedItem | null;
      room_state: ChatRoomRuntimeState;
      session_stats: ChatSessionStats;
      config: DanmakuAssistantConfig;
    }
  | {
      type: "append";
      room_generation: number;
      seq: number;
      item: ChatFeedItem;
      session_stats: ChatSessionStats;
    }
  | {
      type: "upsert";
      room_generation: number;
      seq: number;
      item: ChatFeedItem;
      session_stats: ChatSessionStats;
    }
  | {
      type: "ticker";
      room_generation: number;
      seq: number;
      item: ChatFeedItem;
    }
  | {
      type: "delete_sc";
      room_generation: number;
      seq: number;
      sc_ids: number[];
    }
  | {
      type: "stats_updated";
      room_generation: number;
      seq: number;
      room_state: ChatRoomRuntimeState;
      session_stats: ChatSessionStats;
    }
  | {
      type: "config_updated";
      room_generation: number;
      seq: number;
      config: DanmakuAssistantConfig;
    }
  | {
      type: "cleared";
      room_generation: number;
      seq: number;
    };

export interface NetworkInterfaceInfo {
  name: string;
  description: string;
  ip: string;
  is_wifi: boolean;
  has_gateway: boolean;
  is_virtual: boolean;
  recommended: boolean;
}

export interface RemoteDeviceView {
  id: string;
  name: string;
  platform: "ios" | "android" | "harmonyos" | "other" | string;
  created_at_ms: number;
  last_seen_at_ms: number;
  last_ip?: string | null;
  online: boolean;
  active_connections: number;
}

export interface RemotePairingInfo {
  allow_lan_remote: boolean;
  lan_listener_active: boolean;
  server_port: number;
  mdns_host: string;
  mdns_active: boolean;
  preferred_ip: string;
  interfaces: NetworkInterfaceInfo[];
  pair_code: string;
  pair_expires_at_ms: number;
  firewall_allowed?: boolean | null;
  apk_cached: boolean;
  apk_mirror_url?: string | null;
  devices: RemoteDeviceView[];
}

export interface PairExchangeResult {
  device_id: string;
  device_token: string;
  device_name: string;
  platform: string;
  mdns_host: string;
  lan_ips: string[];
  port: number;
}

export interface RemoteDiscoverInfo {
  app: string;
  version: string;
  protocol_version: number;
  mdns_host: string;
  preferred_ip: string;
  lan_ips: string[];
  port: number;
  apk_available: boolean;
  apk_download_path?: string | null;
}

export interface FireflyBackupBundle {
  format_version: number;
  app_version: string;
  exported_at_ms: number;
  config: AppConfig;
  saved_playlists: SavedPlaylist[];
  blacklist: BlacklistEntry[];
}

export type EngineEvent =
  | { event: "snapshot"; data: StageSnapshot }
  | { event: "status_changed"; data: PlayerStatus }
  | { event: "now_playing_changed"; data: NowPlaying | null }
  | {
      event: "progress_tick";
      data: {
        position_secs: number;
        duration_secs: number;
        lyric_now?: LyricContext | null;
        lyric_trans?: LyricLine | null;
        lyric_roma?: LyricLine | null;
        server_ts_ms?: number;
        is_paused?: boolean;
        playback_rate?: number;
      };
    }
  | { event: "queue_updated"; data: QueueItem[] }
  | { event: "danmaku_received"; data: DanmakuMessage }
  | {
      event: "room_status_changed";
      data: {
        room_id?: number | null;
        state: ConnectionState;
        message?: string | null;
      };
    }
  | { event: "rooms_updated"; data: RoomStatusInfo[] }
  | { event: "config_updated"; data: AppConfig }
  | { event: "update_checked"; data: UpdateCheckResult }
  | { event: "video_seek"; data: { track_id: string; position_secs: number } }
  | { event: "video_playback_rate_changed"; data: number }
  | {
      event: "pitch_changed";
      data: {
        semitones: number;
        preserve_formants: boolean;
        capability: PitchCapability;
      };
    }
  | {
      event: "stage_lyric_plane_changed";
      data: {
        effective_plane: CompositePlane;
        overridden: boolean;
      };
    }
  | {
      event: "stage_output_changed";
      data: {
        auto_view?: StageOutputView | null;
        wesing_view?: StageOutputView | null;
        capture: CaptureOverview;
      };
    }
  | {
      event: "stage_progress_tick";
      data: {
        source: StageSourceKind;
        source_id: string;
        position_secs: number;
        duration_secs: number;
        lyric_now?: LyricContext | null;
        lyric_trans?: LyricLine | null;
        lyric_roma?: LyricLine | null;
        server_ts_ms?: number;
        is_paused?: boolean;
        playback_rate?: number;
      };
    }
  | { event: "toast"; data: ToastNotice };

export function formatTime(secs?: number | null): string {
  if (!secs || !Number.isFinite(secs) || secs < 0) return "00:00";
  const total = Math.floor(secs);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function providerBadge(
  provider: string,
  sourceLabel?: string | null,
): { label: string; color: string } {
  switch (provider) {
    case "netease":
      return { label: "网易云", color: "canto-tone-rose" };
    case "qq":
      return { label: "QQ音乐", color: "canto-tone-emerald" };
    case "kuwo":
      return { label: "酷我", color: "canto-tone-amber" };
    case "kugou":
      return { label: "酷狗", color: "canto-tone-sky" };
    case "kugou-instr":
      return { label: "酷狗伴奏", color: "canto-tone-violet" };
    case "migu":
      return { label: "咪咕", color: "canto-tone-violet" };
    case "bilibili-video":
      return { label: "B站 BV", color: "canto-tone-sky" };
    case "bilibili":
      return { label: "B站音频", color: "canto-tone-sky" };
    case "local":
      return { label: "本地", color: "canto-tone-amber" };
    case "manual":
      return { label: "手动点歌", color: "canto-tone-violet" };
    case "wesing":
      return { label: "全民K歌", color: "canto-tone-amber" };
    case "gsmtc:apple_music":
      return { label: "Apple Music", color: "canto-tone-rose" };
    case "gsmtc:qqmusic":
      return { label: "QQ音乐 · 外源", color: "canto-tone-emerald" };
    case "gsmtc:netease":
      return { label: "网易云 · 外源", color: "canto-tone-rose" };
    case "gsmtc:kugou":
      return { label: "酷狗 · 外源", color: "canto-tone-sky" };
    case "gsmtc:kuwo":
      return { label: "酷我 · 外源", color: "canto-tone-amber" };
    case "gsmtc:spotify":
      return { label: "Spotify", color: "canto-tone-emerald" };
    case "gsmtc:soda":
      return { label: "汽水音乐", color: "canto-tone-sky" };
    default:
      if (provider.startsWith("gsmtc:")) {
        return {
          label: sourceLabel?.trim() || "外部播放器",
          color: "canto-tone-sky",
        };
      }
      return { label: sourceLabel?.trim() || provider, color: "canto-tone-neutral" };
  }
}

function extractBilibiliVideoBaseUrl(item: QueueItem): string | null {
  const id = (item.media.meta.identifier || "").trim();
  const provider = item.media.meta.provider;

  if (provider === "bilibili-video" && id) {
    if (/^(BV[0-9A-Za-z]{10}|av\d+)(\?p=\d+)?$/i.test(id)) {
      return `https://www.bilibili.com/video/${id}`;
    }
  }
  // Also catch BV/av IDs routed via Bilibili music zone (`bilibili`) or manual raw entry
  const idMatch = id.match(/^(BV[0-9A-Za-z]{10}(?:\?p=\d+)?|av\d+(?:\?p=\d+)?)$/i);
  if (idMatch) {
    return `https://www.bilibili.com/video/${idMatch[1]}`;
  }
  const titleBv = item.media.title.match(/\b(BV[0-9A-Za-z]{10})\b/i);
  if (titleBv && (provider === "manual" || provider === "bilibili-video")) {
    return `https://www.bilibili.com/video/${titleBv[1]}`;
  }
  return null;
}

/**
 * Extract a direct Bilibili video browser URL (`https://www.bilibili.com/video/BV...`)
 * if this queue item represents a BV/av video request, or `null` for normal songs.
 * When `resumeAtSecs >= 1`, appends `?t=N` (or `&t=N` if `?p=N` is already present)
 * so the browser opens directly at the current playback timestamp.
 */
export function extractBilibiliVideoUrl(
  item: QueueItem,
  resumeAtSecs?: number | null,
): string | null {
  const base = extractBilibiliVideoBaseUrl(item);
  if (!base) return null;
  const secs =
    typeof resumeAtSecs === "number" && Number.isFinite(resumeAtSecs)
      ? Math.floor(resumeAtSecs)
      : 0;
  if (secs >= 1) {
    const sep = base.includes("?") ? "&" : "?";
    return `${base}${sep}t=${secs}`;
  }
  return base;
}

export interface PlaylistTrackLocation {
  playlistId: string;
  playlistName: string;
  itemId: string;
  index: number;
}

/**
 * Locate the currently playing track inside `saved_playlists` using exact backend provenance
 * (`source_playlist_id` + `source_playlist_item_id`) first, then active playlist, then all playlists.
 */
export function locateNowPlayingInPlaylists(
  snapshot: StageSnapshot | null | undefined,
): PlaylistTrackLocation | null {
  const item = snapshot?.now_playing?.item;
  const playlists = snapshot?.saved_playlists ?? [];
  if (!item || playlists.length === 0) return null;

  const matchesMeta = (x: QueueItem) =>
    x.media.meta.provider === item.media.meta.provider &&
    x.media.meta.identifier === item.media.meta.identifier;

  if (item.source_playlist_id) {
    const pl = playlists.find((p) => p.id === item.source_playlist_id);
    if (pl) {
      if (item.source_playlist_item_id) {
        const idx = pl.items.findIndex((x) => x.id === item.source_playlist_item_id);
        if (idx >= 0) {
          return {
            playlistId: pl.id,
            playlistName: pl.name,
            itemId: pl.items[idx].id,
            index: idx,
          };
        }
      }
      const idxByMeta = pl.items.findIndex(matchesMeta);
      if (idxByMeta >= 0) {
        return {
          playlistId: pl.id,
          playlistName: pl.name,
          itemId: pl.items[idxByMeta].id,
          index: idxByMeta,
        };
      }
    }
  }

  if (snapshot?.active_playlist_id) {
    const activePl = playlists.find((p) => p.id === snapshot.active_playlist_id);
    if (activePl) {
      const idx = activePl.items.findIndex(matchesMeta);
      if (idx >= 0) {
        return {
          playlistId: activePl.id,
          playlistName: activePl.name,
          itemId: activePl.items[idx].id,
          index: idx,
        };
      }
    }
  }

  for (const pl of playlists) {
    const idx = pl.items.findIndex(matchesMeta);
    if (idx >= 0) {
      return {
        playlistId: pl.id,
        playlistName: pl.name,
        itemId: pl.items[idx].id,
        index: idx,
      };
    }
  }

  const normTitle = item.media.title.trim().toLowerCase();
  const normArtist = item.media.artist.trim().toLowerCase();
  if (normTitle) {
    for (const pl of playlists) {
      const idx = pl.items.findIndex(
        (x) =>
          x.media.title.trim().toLowerCase() === normTitle &&
          (!normArtist || x.media.artist.trim().toLowerCase() === normArtist),
      );
      if (idx >= 0) {
        return {
          playlistId: pl.id,
          playlistName: pl.name,
          itemId: pl.items[idx].id,
          index: idx,
        };
      }
    }
  }

  return null;
}
