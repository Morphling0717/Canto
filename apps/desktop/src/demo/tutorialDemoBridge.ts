import {
  DEFAULT_CAPTURE_ROUTER_CONFIG,
  DEFAULT_COMPOSITE_PLANE_ASSIGNMENTS,
  DEFAULT_EFFECT_WIDGET,
  DEFAULT_LANDSCAPE_COMPOSITE_LAYOUT,
  DEFAULT_LYRICS_WIDGET,
  DEFAULT_PLAYERCAP_COMPAT,
  DEFAULT_PORTRAIT_COMPOSITE_LAYOUT,
  DEFAULT_SHENGDIAO_CONFIG,
  DEFAULT_SHORTCUTS_CONFIG,
  DEFAULT_SPECTRUM_WIDGET,
  DEFAULT_SPOUT_CONFIG,
  DEFAULT_VIDEO_WIDGET,
  cloneCompositeLayout,
  resolveSpoutConfig,
  type AppConfig,
  type AudioDeviceInfo,
  type CompositePlane,
  type DanmakuMessage,
  type DesktopLyricsStatus,
  type EngineEvent,
  type ExternalSpoutSenderInfo,
  type GlobalHotkeyStatusSnapshot,
  type LyricCandidateSummary,
  type LyricLine,
  type Lyrics,
  type MediaInfo,
  type NowPlaying,
  type ObsInjectResult,
  type ObsProbeStatus,
  type PitchStateResponse,
  type PlaybackMode,
  type PlayerCapRuntimeStatus,
  type PlayOrderMode,
  type ProviderAuthStatus,
  type QrLoginPollResult,
  type QrLoginSession,
  type QueueItem,
  type RemotePairingInfo,
  type RunningAppCandidate,
  type SavedPlaylist,
  type SavedRoomProfile,
  type SpoutConfig,
  type SpoutGpuAdapterInfo,
  type SpoutStatusSnapshot,
  type StageSnapshot,
  type ToastNotice,
  type UpdateCheckResult,
} from "../types";
import { SHORTCUT_CATALOG } from "../utils/shortcuts";

function makeSvgCover(
  title: string,
  subtitle: string,
  c1: string,
  c2: string,
  accent: string,
): string {
  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${c1}"/>
      <stop offset="100%" stop-color="${c2}"/>
    </linearGradient>
    <radialGradient id="glow" cx="72%" cy="28%" r="60%">
      <stop offset="0%" stop-color="${accent}" stop-opacity="0.58"/>
      <stop offset="100%" stop-color="${accent}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="512" height="512" fill="url(#bg)"/>
  <rect width="512" height="512" fill="url(#glow)"/>
  <circle cx="384" cy="140" r="142" fill="none" stroke="${accent}" stroke-opacity="0.24" stroke-width="2"/>
  <circle cx="384" cy="140" r="102" fill="none" stroke="#ffffff" stroke-opacity="0.16" stroke-width="1.5"/>
  <circle cx="384" cy="140" r="56" fill="${accent}" fill-opacity="0.18"/>
  <rect x="34" y="34" width="444" height="444" rx="28" fill="none" stroke="#ffffff" stroke-opacity="0.16" stroke-width="1.5"/>
  <text x="54" y="96" font-family="sans-serif" font-size="18" letter-spacing="5" fill="${accent}" font-weight="700">CANTO STAGE</text>
  <text x="54" y="396" font-family="Microsoft YaHei, PingFang SC, sans-serif" font-size="48" fill="#ffffff" font-weight="800">${esc(title)}</text>
  <text x="54" y="442" font-family="Microsoft YaHei, PingFang SC, sans-serif" font-size="22" fill="#ffffff" fill-opacity="0.78">${esc(subtitle)}</text>
</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

const COVER_QINGTIAN = makeSvgCover("晴天", "周杰伦 · 叶惠美", "#14213d", "#0b1222", "#f5b95f");
const COVER_YEQU = makeSvgCover("夜曲", "周杰伦 · 十一月的萧邦", "#1e1b3a", "#0d0c1c", "#a78bfa");
const COVER_DAOGXIANG = makeSvgCover("稻香", "周杰伦 · 魔杰座", "#1b3326", "#0b1a13", "#34d399");
const COVER_YOASOBI = makeSvgCover("夜に駆ける", "YOASOBI · THE BOOK", "#3a1230", "#140b24", "#fb7185");
const COVER_HANABI = makeSvgCover("打上花火", "DAOKO × 米津玄師", "#102347", "#090f24", "#38bdf8");
const COVER_FUJI = makeSvgCover("富士山下", "陈奕迅 · What's Going On", "#2c1d18", "#110d0b", "#fb923c");
const COVER_QIFENGLE = makeSvgCover("起风了", "买辣椒也用券", "#13303d", "#09161e", "#2dd4bf");
const COVER_VIDEO = makeSvgCover("晴天 LIVE", "B站 4K60 现场版", "#0f2238", "#0a101d", "#38bdf8");

const DEMO_QINGTIAN_LINES: LyricLine[] = [
  { time: 30.0, end_time: 34.0, text: "故事的小黄花 从出生那年就飘着" },
  { time: 34.0, end_time: 38.0, text: "童年的荡秋千 随记忆一直晃到现在" },
  {
    time: 38.0,
    end_time: 43.2,
    text: "吹着前奏望着天空 我想起花瓣试着掉落",
    words: [
      { start: 38.0, duration: 0.32, text: "吹" },
      { start: 38.32, duration: 0.25, text: "着" },
      { start: 38.57, duration: 0.35, text: "前" },
      { start: 38.92, duration: 0.38, text: "奏" },
      { start: 39.3, duration: 0.32, text: "望" },
      { start: 39.62, duration: 0.25, text: "着" },
      { start: 39.87, duration: 0.35, text: "天" },
      { start: 40.22, duration: 0.45, text: "空 " },
      { start: 40.67, duration: 0.28, text: "我" },
      { start: 40.95, duration: 0.28, text: "想" },
      { start: 41.23, duration: 0.3, text: "起" },
      { start: 41.53, duration: 0.35, text: "花" },
      { start: 41.88, duration: 0.35, text: "瓣" },
      { start: 42.23, duration: 0.3, text: "试" },
      { start: 42.53, duration: 0.25, text: "着" },
      { start: 42.78, duration: 0.22, text: "掉" },
      { start: 43.0, duration: 0.22, text: "落" },
    ],
  },
  { time: 43.5, end_time: 48.0, text: "为你翘课的那一天 花落的那一天" },
  { time: 48.0, end_time: 52.0, text: "教室的那一间 我怎么看不见" },
];

const DEMO_MEDIA_CATALOG: Record<string, MediaInfo> = {
  qingtian: {
    title: "晴天",
    artist: "周杰伦",
    artists: ["周杰伦"],
    album: "叶惠美",
    cover: { url: COVER_QINGTIAN },
    duration_secs: 269,
    media_kind: "audio",
    meta: { provider: "qq", identifier: "0039MnYb0qxYhV" },
  },
  qingtian_live: {
    title: "晴天 (Live 演唱会版)",
    artist: "周杰伦",
    artists: ["周杰伦"],
    album: "地表最强世界巡回演唱会",
    cover: { url: COVER_YEQU },
    duration_secs: 284,
    media_kind: "audio",
    meta: { provider: "netease", identifier: "18601699" },
  },
  qingtian_ktv: {
    title: "晴天 (KTV 伴奏版)",
    artist: "周杰伦",
    artists: ["周杰伦"],
    album: "叶惠美 · 唱见伴奏",
    cover: { url: COVER_DAOGXIANG },
    duration_secs: 268,
    media_kind: "audio",
    meta: { provider: "kugou", identifier: "kg_qt_ktv_01" },
  },
  yequ: {
    title: "夜曲",
    artist: "周杰伦",
    artists: ["周杰伦"],
    album: "十一月的萧邦",
    cover: { url: COVER_YEQU },
    duration_secs: 226,
    media_kind: "audio",
    meta: { provider: "netease", identifier: "186016" },
  },
  daoxiang: {
    title: "稻香",
    artist: "周杰伦",
    artists: ["周杰伦"],
    album: "魔杰座",
    cover: { url: COVER_DAOGXIANG },
    duration_secs: 223,
    media_kind: "audio",
    meta: { provider: "qq", identifier: "003aAYrm3GE0Ac" },
  },
  yoasobi: {
    title: "夜に駆ける (Into The Night)",
    artist: "YOASOBI",
    artists: ["YOASOBI"],
    album: "THE BOOK",
    cover: { url: COVER_YOASOBI },
    duration_secs: 261,
    media_kind: "audio",
    meta: { provider: "qq", identifier: "000akynZ2Rbro5" },
  },
  hanabi: {
    title: "打上花火",
    artist: "DAOKO / 米津玄師",
    artists: ["DAOKO", "米津玄師"],
    album: "打上花火",
    cover: { url: COVER_HANABI },
    duration_secs: 289,
    media_kind: "audio",
    meta: { provider: "qq", identifier: "0029w4B022H0uK" },
  },
  fuji: {
    title: "富士山下",
    artist: "陈奕迅",
    artists: ["陈奕迅"],
    album: "What's Going On...?",
    cover: { url: COVER_FUJI },
    duration_secs: 259,
    media_kind: "audio",
    meta: { provider: "kuwo", identifier: "324244" },
  },
  qifengle: {
    title: "起风了",
    artist: "买辣椒也用券",
    artists: ["买辣椒也用券"],
    album: "起风了",
    cover: { url: COVER_QIFENGLE },
    duration_secs: 325,
    media_kind: "audio",
    meta: { provider: "kugou", identifier: "918824" },
  },
  bv_video: {
    title: "【4K60FPS】周杰伦 - 晴天 Live 现场版",
    artist: "音乐现场档案",
    artists: ["音乐现场档案"],
    album: "Bilibili",
    cover: { url: COVER_VIDEO },
    duration_secs: 120,
    media_kind: "video",
    meta: { provider: "bilibili-video", identifier: "BV1GJ411x7h7" },
  },
};

function makeQueueItem(
  id: string,
  media: MediaInfo,
  opts?: Partial<QueueItem>,
): QueueItem {
  return {
    id,
    media,
    requester: opts?.requester ?? {
      uid: "10086",
      name: "点歌观众",
      is_admin: false,
      guard_level: 0,
    },
    playback_mode: opts?.playback_mode ?? (media.media_kind === "video" ? "video_stage" : "audio_only"),
    priority: opts?.priority ?? "normal",
    requested_at_ms: Date.now(),
    is_idle: opts?.is_idle ?? false,
    source_playlist_id: opts?.source_playlist_id ?? null,
    source_playlist_item_id: opts?.source_playlist_item_id ?? null,
    sc_price_cny: opts?.sc_price_cny ?? null,
  };
}

function makeDefaultConfig(fresh: boolean): AppConfig {
  return {
    server_port: 29580,
    allow_lan_remote: true,
    room_id: fresh ? null : 123456,
    auto_connect_room: true,
    volume: 0.72,
    video_volume: 0.45,
    muted: false,
    pause_fade_enabled: true,
    pause_fade_ms: 240,
    audio_output_device: null,
    play_order_mode: "sequential",
    active_playlist_id: "pl_evening",
    global_video_enabled: true,
    video_audio_output: "desktop_preview",
    video_quality: "1080p",
    video_playback_rate: 1.0,
    use_idle_playlist: true,
    play_next_on_error: true,
    local_music_dirs: ["D:\\Music\\直播伴奏库"],
    saved_rooms: fresh
      ? []
      : [
          {
            id: "room_demo_main",
            label: "我的直播间",
            auto_connect: true,
            target: {
              kind: "bilibili_direct",
              room_id: 123456,
              cookie_override: null,
            },
          },
        ],
    audio_backend: "native_rodio",
    mpv_path: "",
    mpv_extra_args: "",
    loudness: { enabled: true, target_lufs: -14, min_gain_db: -12, max_gain_db: 6 },
    smtc_enabled: true,
    auto_check_updates: false,
    close_to_tray: true,
    preserve_queue_on_exit: true,
    auto_enrich_lyrics: true,
    upgrade_lrc_to_karaoke: true,
    lyric_offset_ms: 0,
    privileged_uids: [],
    privilege_notice_acknowledged: true,
    diange: {
      enabled: true,
      song_commands: "点歌|来一首",
      video_commands: "点视频|看视频",
      cancel_commands: "取消点歌",
      album_enabled: true,
      album_commands: "点专辑",
      album_min_guard_level: 3,
      album_allow_admin: true,
      album_sc_enabled: true,
      album_sc_min_price_cny: 30,
      album_max_tracks: 12,
      allow_everyone: true,
      allow_guard: true,
      allow_admin: true,
      medal_name: "",
      medal_min_level: 0,
      queue_max: 30,
      user_max: 2,
      cooldown_secs: 30,
      guard_priority_insert: true,
      sc_priority_insert: true,
      sc_min_price_cny: 30,
      sc_bypass_limits: true,
      sc_sort_by_price: true,
      sc_skip_current_playing: false,
      skip_idle_on_request: true,
      dedupe_in_queue: true,
      max_audio_duration_secs: 600,
      max_video_duration_secs: 900,
      skip_on_play_exceed: true,
      skip_on_reach_exceed: false,
      default_bv_video_mode: true,
      manual_only_mode: false,
      auto_play_mode: "auto_all",
      sources: {
        qq: { enable: true, command: "QQ点歌", priority: 1 },
        netease: { enable: true, command: "网易点歌", priority: 2 },
        kuwo: { enable: true, command: "酷我点歌", priority: 3 },
        kugou: { enable: true, command: "酷狗点歌", priority: 4 },
        "bilibili-video": { enable: true, command: "B站点歌", priority: 5 },
      },
    },
    qiege: {
      enabled: true,
      commands: "切歌|下一首",
      allow_requester: true,
      allow_guard: true,
      allow_admin: true,
      vote_skip_threshold: 3,
    },
    yinliang: {
      enabled: true,
      allow_admin: true,
      allow_guard: true,
      volume_up_cmd: "大声点|音量加",
      volume_down_cmd: "小声点|音量减",
      volume_set_cmd: "音量",
      step: 10,
      min_volume: 10,
      max_volume: 100,
    },
    shengdiao: { ...DEFAULT_SHENGDIAO_CONFIG },
    overlay: {
      theme: "firefly",
      opacity: 0.94,
      scale: 1.0,
      corner_radius: 18,
      accent_color: "#f5b95f",
      show_lyrics: true,
      show_translation: true,
      show_queue: true,
      max_visible_queue: 5,
      show_requester: true,
      video_layout: "fullscreen",
      font_scale: 1.0,
      enable_animations: true,
      board_title: "歌匣点歌台",
      title_font_scale: 1.0,
      card_width: 440,
      show_marquee: true,
      marquee_speed: 1.0,
      marquee_font_size: 13,
      marquee_custom_text: "发送「点歌 歌名」即可点歌 · 舰长与 SC 优先插队",
      font_family: "",
      queue_auto_scroll: true,
      separate_video_source: true,
      lyrics_mode: "separate",
      lyrics_width: 820,
      video: { ...DEFAULT_VIDEO_WIDGET },
      lyrics: { ...DEFAULT_LYRICS_WIDGET, effect_style: "morpho_stage", word_motion: "sweep" },
      spectrum: { ...DEFAULT_SPECTRUM_WIDGET },
      effect: { ...DEFAULT_EFFECT_WIDGET, mode: "fume" },
      cover_ambient_glow: true,
    },
    obs_ws: { host: "127.0.0.1", port: 4455, password: "" },
    capture: { ...DEFAULT_CAPTURE_ROUTER_CONFIG },
    playercap_compat: { ...DEFAULT_PLAYERCAP_COMPAT },
    spout: resolveSpoutConfig({
      ...DEFAULT_SPOUT_CONFIG,
      master_enabled: false,
      composite_options: {
        ...DEFAULT_SPOUT_CONFIG.composite_options,
        plane_assignments: { ...DEFAULT_COMPOSITE_PLANE_ASSIGNMENTS },
        landscape_layout: cloneCompositeLayout(DEFAULT_LANDSCAPE_COMPOSITE_LAYOUT),
        portrait_layout: cloneCompositeLayout(DEFAULT_PORTRAIT_COMPOSITE_LAYOUT),
      },
    }),
    shortcuts: { ...DEFAULT_SHORTCUTS_CONFIG, bindings: {} },
    textinfo: {
      enabled: false,
      output_dir: "",
      current_template: "{{title}} - {{artist}}",
      playlist_template: "{{index}}. {{title}}",
    },
  };
}

function makeNowPlayingAudio(
  item: QueueItem,
  posSecs = 39.6,
  lyricsLines: LyricLine[] = DEMO_QINGTIAN_LINES,
): NowPlaying {
  const lyrics: Lyrics[] = [{ lang: "zh", lines: lyricsLines }];
  return {
    item,
    effective_mode: "audio_only",
    duration_secs: item.media.duration_secs ?? 269,
    position_secs: posSecs,
    position_at_ms: Date.now(),
    source_label: "QQ音乐",
    measured_lufs: -13.4,
    loudness_gain_db: -0.6,
    lyrics,
    lyric_now: {
      now: lyricsLines[2] ?? lyricsLines[0],
      index: 2,
      total: lyricsLines.length,
      prev: lyricsLines.slice(0, 2),
      next: lyricsLines.slice(3),
    },
    lyric_trans: null,
    lyric_roma: null,
    lyric_match_status: "native",
    lyric_matched_provider: "qq",
    lyrics_manually_locked: false,
    track_lyric_offset_ms: 0,
  };
}

function makeNowPlayingVideo(item: QueueItem, posSecs = 36.0): NowPlaying {
  return {
    item,
    effective_mode: "video_stage",
    proxy_url: "/__tutorial_demo_video.mp4",
    duration_secs: item.media.duration_secs ?? 120,
    position_secs: posSecs,
    position_at_ms: Date.now(),
    source_label: "B站 BV",
    video_quality_label: "1080P 高清",
    lyrics: [],
    lyric_now: null,
    lyric_match_status: "idle",
  };
}

function makePlaylists(): SavedPlaylist[] {
  const eveningItems: QueueItem[] = [
    makeQueueItem("pl_e_1", DEMO_MEDIA_CATALOG.qingtian, {
      is_idle: true,
      source_playlist_id: "pl_evening",
      source_playlist_item_id: "pl_e_1",
      requester: { uid: "0", name: "闲时歌单", is_admin: false, guard_level: 0 },
    }),
    makeQueueItem("pl_e_2", DEMO_MEDIA_CATALOG.hanabi, {
      is_idle: true,
      source_playlist_id: "pl_evening",
      source_playlist_item_id: "pl_e_2",
      requester: { uid: "0", name: "闲时歌单", is_admin: false, guard_level: 0 },
    }),
    makeQueueItem("pl_e_3", DEMO_MEDIA_CATALOG.fuji, {
      is_idle: true,
      source_playlist_id: "pl_evening",
      source_playlist_item_id: "pl_e_3",
      requester: { uid: "0", name: "闲时歌单", is_admin: false, guard_level: 0 },
    }),
    makeQueueItem("pl_e_4", DEMO_MEDIA_CATALOG.qifengle, {
      is_idle: true,
      source_playlist_id: "pl_evening",
      source_playlist_item_id: "pl_e_4",
      requester: { uid: "0", name: "闲时歌单", is_admin: false, guard_level: 0 },
    }),
    makeQueueItem("pl_e_5", DEMO_MEDIA_CATALOG.daoxiang, {
      is_idle: true,
      source_playlist_id: "pl_evening",
      source_playlist_item_id: "pl_e_5",
      requester: { uid: "0", name: "闲时歌单", is_admin: false, guard_level: 0 },
    }),
  ];
  const animeItems: QueueItem[] = [
    makeQueueItem("pl_a_1", DEMO_MEDIA_CATALOG.yoasobi, {
      is_idle: true,
      source_playlist_id: "pl_anime",
      source_playlist_item_id: "pl_a_1",
      requester: { uid: "0", name: "日系燃曲", is_admin: false, guard_level: 0 },
    }),
    makeQueueItem("pl_a_2", DEMO_MEDIA_CATALOG.hanabi, {
      is_idle: true,
      source_playlist_id: "pl_anime",
      source_playlist_item_id: "pl_a_2",
      requester: { uid: "0", name: "日系燃曲", is_admin: false, guard_level: 0 },
    }),
  ];
  return [
    {
      id: "pl_evening",
      name: "夜播暖场歌单",
      items: eveningItems,
      source_uri: "https://music.163.com/playlist?id=2829816518",
      auto_daily_sync: false,
      updated_at_ms: Date.now() - 3600_000,
    },
    {
      id: "pl_anime",
      name: "日系 ACG 歌回库",
      items: animeItems,
      source_uri: null,
      auto_daily_sync: false,
      updated_at_ms: Date.now() - 86400_000,
    },
  ];
}

function makeInitialSnapshot(scene: string): StageSnapshot {
  const isFresh = scene === "fresh";
  const isVideo = scene === "video";
  const playlists = makePlaylists();
  const cfg = makeDefaultConfig(isFresh);

  const playingItem = isVideo
    ? makeQueueItem("np_video_1", DEMO_MEDIA_CATALOG.bv_video, {
        requester: { uid: "2008", name: "晚风不打烊", is_admin: false, guard_level: 3 },
        priority: "captain",
      })
    : makeQueueItem("pl_e_1", DEMO_MEDIA_CATALOG.qingtian, {
        is_idle: true,
        source_playlist_id: "pl_evening",
        source_playlist_item_id: "pl_e_1",
        requester: { uid: "0", name: "闲时歌单", is_admin: false, guard_level: 0 },
      });

  const queue: QueueItem[] = isFresh
    ? []
    : [
        makeQueueItem("q_demo_1", DEMO_MEDIA_CATALOG.hanabi, {
          requester: { uid: "3001", name: "星尘舰长", is_admin: false, guard_level: 3 },
          priority: "captain",
        }),
        makeQueueItem("q_demo_2", DEMO_MEDIA_CATALOG.daoxiang, {
          requester: { uid: "3002", name: "一杯乌龙茶", is_admin: false, guard_level: 0 },
          priority: "normal",
        }),
        makeQueueItem("q_demo_3", DEMO_MEDIA_CATALOG.fuji, {
          requester: { uid: "3003", name: "深夜听歌人", is_admin: false, guard_level: 0 },
          priority: "normal",
        }),
      ];

  return {
    status: isFresh ? "idle" : "playing",
    now_playing: isFresh
      ? null
      : isVideo
      ? makeNowPlayingVideo(playingItem, 36.0)
      : makeNowPlayingAudio(playingItem, 39.6),
    queue,
    album_queue: [],
    paused_album_track: null,
    developer_priority_override: null,
    idle_playlist: playlists[0].items,
    saved_playlists: playlists,
    active_playlist_id: "pl_evening",
    history: isFresh
      ? []
      : [
          makeQueueItem("h_1", DEMO_MEDIA_CATALOG.qifengle, {
            requester: { uid: "3008", name: "晚安月亮", is_admin: false, guard_level: 0 },
          }),
        ],
    blacklist: [],
    recent_danmaku: isFresh
      ? []
      : [
          {
            room_id: 123456,
            text: "主播晚上好！今天歌单氛围太棒了",
            user: { uid: "3001", name: "星尘舰长", is_admin: false, guard_level: 3 },
            timestamp_ms: Date.now() - 42_000,
          },
          {
            room_id: 123456,
            text: "点歌 打上花火",
            user: { uid: "3001", name: "星尘舰长", is_admin: false, guard_level: 3 },
            timestamp_ms: Date.now() - 18_000,
          },
        ],
    room_id: isFresh ? null : 123456,
    room_state: isFresh ? "disconnected" : "connected",
    room_message: isFresh ? "等待连接直播间" : "已连接 B站直播间 #123456",
    rooms: isFresh
      ? []
      : [
          {
            id: "room_demo_main",
            label: "我的直播间",
            kind: "bilibili_direct",
            room_id: 123456,
            state: "connected",
            message: "弹幕实时接收中",
          },
        ],
    active_audio_backend: "native_rodio",
    pitch_semitones: 0,
    pitch_preserve_formants: true,
    pitch_capability: { status: "supported" },
    effective_lyric_plane: "front",
    lyric_plane_overridden: false,
    last_update_check: null,
    vote_skip_count: 0,
    stage_output: null,
    wesing_output: null,
    capture: {
      active_source: "internal",
      active_source_id: "internal",
      active_source_label: "歌匣内置播放",
      routing_state: { state: "active" },
      internal_ducked_by_prior: false,
      wasapi_helper_active: false,
      sources: [
        {
          kind: "we_sing",
          id: "we_sing",
          label: "全民K歌伴奏接管",
          enabled: true,
          phase: "idle",
          permission: { state: "ok" },
          message: "待命中 · 开启全民K歌后自动无缝切换歌词",
        },
        {
          kind: "gsmtc",
          id: "gsmtc",
          label: "网易云 / QQ / 汽水外源",
          enabled: true,
          phase: "idle",
          permission: { state: "ok" },
          message: "待命中",
        },
      ],
    },
    config: cfg,
  };
}

export interface TutorialDemoController {
  resetScene: (scene?: "default" | "fresh" | "video") => void;
  getSnapshot: () => StageSnapshot;
}

declare global {
  interface Window {
    __TAURI_INTERNALS__?: Record<string, unknown>;
    __CANTO_TUTORIAL_DEMO__?: TutorialDemoController;
  }
}

export function installTutorialDemoBridge(): void {
  if (typeof window === "undefined") return;

  const params = new URLSearchParams(window.location.search);
  const initialScene = params.get("demo_scene") || "default";

  let snapshot: StageSnapshot = makeInitialSnapshot(initialScene);
  let desktopLyrics: DesktopLyricsStatus = { visible: false, click_through: false };
  let manualHotkeyLocked = false;
  let hotkeysSuspended = false;
  let obsProbeCount = 0;

  let authStatuses: ProviderAuthStatus[] = [
    {
      provider: "bilibili-video",
      display_name: "B站视频 / BV号",
      supports_qr_login: true,
      supports_cookie: true,
      supports_video: true,
      logged_in: true,
      nickname: "星尘歌回站",
    },
    {
      provider: "qq",
      display_name: "QQ音乐",
      supports_qr_login: true,
      qr_channels: ["qq", "wx"],
      supports_cookie: true,
      supports_video: false,
      logged_in: true,
      nickname: "演示唱见号",
    },
    {
      provider: "netease",
      display_name: "网易云音乐",
      supports_qr_login: true,
      supports_cookie: true,
      supports_video: false,
      logged_in: false,
      nickname: null,
    },
    {
      provider: "kugou",
      display_name: "酷狗音乐",
      supports_qr_login: true,
      supports_cookie: true,
      supports_video: false,
      logged_in: false,
      nickname: null,
    },
    {
      provider: "kuwo",
      display_name: "酷我音乐",
      supports_qr_login: false,
      supports_cookie: false,
      supports_video: false,
      logged_in: true,
      nickname: "免登可用",
    },
  ];

  const mockGpuAdapters: SpoutGpuAdapterInfo[] = [
    {
      name: "NVIDIA GeForce RTX 4070",
      luid: 48120,
      luid_hex: "0x0000BBF8",
      dedicated_vram_mb: 12288,
      vendor_id: 0x10de,
      device_id: 0x2786,
      is_high_performance_default: true,
    },
    {
      name: "Intel(R) UHD Graphics 770",
      luid: 51204,
      luid_hex: "0x0000C804",
      dedicated_vram_mb: 128,
      vendor_id: 0x8086,
      device_id: 0x4680,
      is_high_performance_default: false,
    },
  ];

  let remotePairing: RemotePairingInfo = {
    allow_lan_remote: true,
    lan_listener_active: true,
    server_port: 29580,
    mdns_host: "canto-studio.local",
    mdns_active: true,
    preferred_ip: "192.168.10.28",
    interfaces: [
      {
        name: "WLAN",
        description: "Intel(R) Wi-Fi 6E AX211 160MHz",
        ip: "192.168.10.28",
        is_wifi: true,
        has_gateway: true,
        is_virtual: false,
        recommended: true,
      },
      {
        name: "以太网",
        description: "Realtek PCIe 2.5GbE Family Controller",
        ip: "192.168.10.35",
        is_wifi: false,
        has_gateway: true,
        is_virtual: false,
        recommended: false,
      },
    ],
    pair_code: "CANTO-8492",
    pair_expires_at_ms: Date.now() + 295_000,
    firewall_allowed: true,
    apk_cached: true,
    apk_mirror_url: "https://firefly.uliuli.cn/updates/canto-remote.apk",
    devices: [
      {
        id: "dev_iphone_15",
        name: "主播的 iPhone 15 Pro",
        platform: "ios",
        created_at_ms: Date.now() - 7200_000,
        last_seen_at_ms: Date.now() - 8_000,
        last_ip: "192.168.10.64",
        online: true,
        active_connections: 1,
      },
      {
        id: "dev_ipad_stage",
        name: "谱架 iPad Air（提词专用）",
        platform: "ios",
        created_at_ms: Date.now() - 86400_000,
        last_seen_at_ms: Date.now() - 12_000,
        last_ip: "192.168.10.71",
        online: true,
        active_connections: 1,
      },
    ],
  };

  // Callback & Event Bus mimicking Tauri v2 internals
  let nextCbId = 100;
  const callbacks = new Map<number, { fn: (payload: unknown) => void; once: boolean }>();
  const listeners = new Map<string, Set<number>>();

  const emitTauriEvent = (eventName: string, payload: unknown) => {
    const ids = listeners.get(eventName);
    if (!ids) return;
    for (const id of Array.from(ids)) {
      const cb = callbacks.get(id);
      if (cb) {
        cb.fn({ event: eventName, id, payload });
        if (cb.once) {
          callbacks.delete(id);
          ids.delete(id);
        }
      }
    }
  };

  const emitEngine = (ev: EngineEvent) => emitTauriEvent("firefly://event", ev);

  const emitToast = (level: ToastNotice["level"], title: string, detail = "") => {
    emitEngine({
      event: "toast",
      data: {
        id: `demo_toast_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        level,
        title,
        detail,
        timestamp_ms: Date.now(),
      },
    });
  };

  const broadcastSnapshot = () => {
    emitEngine({ event: "snapshot", data: structuredClone(snapshot) });
  };

  const buildSpoutStatus = (): SpoutStatusSnapshot => {
    const sc = resolveSpoutConfig(snapshot.config.spout);
    const master = sc.master_enabled;
    const is2Layer = sc.composite_options.effect_layer_mode === "fg_only";
    const channels = [
      {
        channel_id: "stage_composite",
        sender_name: sc.stage_composite.sender_name,
        enabled: sc.stage_composite.enabled,
        running: master && sc.stage_composite.enabled,
        width: sc.stage_composite.width,
        height: sc.stage_composite.height,
        fps: master && sc.stage_composite.enabled ? 60 : 0,
        frames_published: master && sc.stage_composite.enabled ? 3640 : 0,
        uses_webview: true,
        reused_effect_surface: false,
        last_error: null,
      },
      ...(is2Layer && sc.stage_composite.enabled
        ? [
            {
              channel_id: "stage_composite_bg",
              sender_name: `${sc.stage_composite.sender_name} BG`,
              enabled: true,
              running: master,
              width: sc.stage_composite.width,
              height: sc.stage_composite.height,
              fps: master ? 60 : 0,
              frames_published: master ? 3640 : 0,
              uses_webview: true,
              reused_effect_surface: true,
              last_error: null,
            },
          ]
        : []),
      {
        channel_id: "effect",
        sender_name: sc.effect.sender_name,
        enabled: sc.effect.enabled,
        running: master && sc.effect.enabled,
        width: sc.effect.width,
        height: sc.effect.height,
        fps: master && sc.effect.enabled ? 60 : 0,
        frames_published: master && sc.effect.enabled ? 2420 : 0,
        uses_webview: true,
        reused_effect_surface: false,
        last_error: null,
      },
      {
        channel_id: "stage_light",
        sender_name: sc.stage_light.sender_name,
        enabled: sc.stage_light.enabled,
        running: master && sc.stage_light.enabled,
        width: sc.stage_light.width,
        height: sc.stage_light.height,
        fps: master && sc.stage_light.enabled ? 60 : 0,
        frames_published: master && sc.stage_light.enabled ? 2420 : 0,
        uses_webview: false,
        reused_effect_surface: false,
        last_error: null,
      },
      {
        channel_id: "board",
        sender_name: sc.board.sender_name,
        enabled: sc.board.enabled,
        running: master && sc.board.enabled,
        width: sc.board.width,
        height: sc.board.height,
        fps: master && sc.board.enabled ? 60 : 0,
        frames_published: master && sc.board.enabled ? 1820 : 0,
        uses_webview: true,
        reused_effect_surface: false,
        last_error: null,
      },
      {
        channel_id: "lyrics",
        sender_name: sc.lyrics.sender_name,
        enabled: sc.lyrics.enabled,
        running: master && sc.lyrics.enabled,
        width: sc.lyrics.width,
        height: sc.lyrics.height,
        fps: master && sc.lyrics.enabled ? 60 : 0,
        frames_published: master && sc.lyrics.enabled ? 1820 : 0,
        uses_webview: true,
        reused_effect_surface: false,
        last_error: null,
      },
      {
        channel_id: "spectrum",
        sender_name: sc.spectrum.sender_name,
        enabled: sc.spectrum.enabled,
        running: master && sc.spectrum.enabled,
        width: sc.spectrum.width,
        height: sc.spectrum.height,
        fps: master && sc.spectrum.enabled ? 60 : 0,
        frames_published: master && sc.spectrum.enabled ? 1820 : 0,
        uses_webview: true,
        reused_effect_surface: false,
        last_error: null,
      },
      {
        channel_id: "video",
        sender_name: sc.video.sender_name,
        enabled: sc.video.enabled,
        running: master && sc.video.enabled,
        width: sc.video.width,
        height: sc.video.height,
        fps: master && sc.video.enabled ? 60 : 0,
        frames_published: master && sc.video.enabled ? 1820 : 0,
        uses_webview: true,
        reused_effect_surface: false,
        last_error: null,
      },
    ];
    const runningChannels = channels.filter((c) => c.running);
    return {
      supported: true,
      master_enabled: master,
      running: master && runningChannels.length > 0,
      active_adapter: mockGpuAdapters[0],
      active_webview_count: runningChannels.filter((c) => c.uses_webview && !c.reused_effect_surface)
        .length,
      active_sender_count: runningChannels.length,
      is_elevated_admin: false,
      framecount_registry_enabled: true,
      channels,
      last_error: null,
    };
  };

  const buildActiveSpoutSenders = (): ExternalSpoutSenderInfo[] => {
    const st = buildSpoutStatus();
    const list: ExternalSpoutSenderInfo[] = st.channels
      .filter((c) => c.running)
      .map((c, idx) => ({
        name: c.sender_name,
        width: c.width,
        height: c.height,
        format: 87,
        share_handle_hex: `0x4000${(100 + idx).toString(16)}`,
        description: "Canto Spout2 GPU Shared Texture",
        partner_id: 0x40000000,
        adapter_luid: mockGpuAdapters[0].luid,
        adapter_name: mockGpuAdapters[0].name,
        compatible_with_active_gpu: true,
        probe_error: null,
      }));
    list.push({
      name: "VTube Studio",
      width: 1920,
      height: 1080,
      format: 87,
      share_handle_hex: "0x40009a10",
      description: "VTube Studio Spout2 Out",
      partner_id: 0x40000000,
      adapter_luid: mockGpuAdapters[0].luid,
      adapter_name: mockGpuAdapters[0].name,
      compatible_with_active_gpu: true,
      probe_error: null,
    });
    return list;
  };

  const buildHotkeyStatus = (): GlobalHotkeyStatusSnapshot => {
    const sc = snapshot.config.shortcuts ?? DEFAULT_SHORTCUTS_CONFIG;
    const entries = SHORTCUT_CATALOG.map((def) => {
      const combo = sc.bindings?.[def.id]?.global ?? "";
      if (!combo) return null;
      const isExempt = def.id === "toggle_hotkey_lock";
      const state = hotkeysSuspended
        ? "suspended"
        : manualHotkeyLocked && !isExempt
        ? "locked"
        : sc.global_enabled || isExempt
        ? "ok"
        : "locked";
      return {
        action_id: def.id,
        combo,
        state: state as "ok" | "conflict" | "locked" | "suspended" | "invalid",
        message: null,
      };
    }).filter((x): x is NonNullable<typeof x> => x !== null);

    return {
      supported: true,
      global_enabled: sc.global_enabled,
      suspended: hotkeysSuspended,
      manual_locked: manualHotkeyLocked,
      auto_locked_app: null,
      auto_lock_bypassed: false,
      effective_locked: manualHotkeyLocked,
      registered_count: entries.filter((e) => e.state === "ok").length,
      conflict_count: 0,
      entries,
    };
  };

  const emitHotkeyStatus = () => {
    emitTauriEvent("firefly://hotkeys-status", buildHotkeyStatus());
  };

  const applySpoutPreset = (preset: string) => {
    const sc = resolveSpoutConfig(snapshot.config.spout);
    sc.master_enabled = true;
    sc.stage_composite.enabled = false;
    sc.effect.enabled = false;
    sc.stage_light.enabled = false;
    sc.board.enabled = false;
    sc.lyrics.enabled = false;
    sc.spectrum.enabled = false;
    sc.video.enabled = false;

    if (preset === "vtuber_2layer") {
      sc.stage_composite.enabled = true;
      sc.composite_options.effect_layer_mode = "fg_only";
      sc.composite_options.include_effect = true;
      sc.composite_options.include_effect_bg = true;
      sc.composite_options.include_effect_lyrics = true;
      sc.composite_options.include_stage_light = true;
      sc.composite_options.include_board = true;
      sc.composite_options.include_lyrics = true;
      sc.composite_options.plane_assignments = {
        effect_bg: "back",
        effect_lyrics: "front",
        stage_light: "back",
        board: "front",
        lyrics: "front",
        spectrum: "front",
        video: "front",
        danmaku: "front",
      };
    } else if (preset === "stage_simple") {
      sc.stage_composite.enabled = true;
      sc.composite_options.effect_layer_mode = "full";
    } else if (preset === "shoost_sandwich") {
      sc.effect.enabled = true;
      sc.effect_layer_mode = "split_bg_fg";
      sc.stage_light.enabled = true;
      sc.board.enabled = true;
    } else if (preset === "vts_light") {
      sc.board.enabled = true;
      sc.lyrics.enabled = true;
      sc.spectrum.enabled = true;
    } else if (preset === "obs_high_fps") {
      sc.effect.enabled = true;
      sc.effect_layer_mode = "full";
      sc.board.enabled = true;
      sc.video.enabled = true;
    }
    snapshot.config.spout = sc;
    emitEngine({ event: "config_updated", data: structuredClone(snapshot.config) });
    return buildSpoutStatus();
  };

  const invokeHandler = async (cmd: string, args: Record<string, unknown> = {}): Promise<unknown> => {
    switch (cmd) {
      // Tauri core plugins
      case "plugin:event|listen": {
        const eventName = String(args.event ?? "");
        const handler = Number(args.handler ?? 0);
        if (!listeners.has(eventName)) listeners.set(eventName, new Set());
        listeners.get(eventName)!.add(handler);
        return handler;
      }
      case "plugin:event|unlisten": {
        const eventName = String(args.event ?? "");
        const eventId = Number(args.eventId ?? 0);
        listeners.get(eventName)?.delete(eventId);
        callbacks.delete(eventId);
        return null;
      }
      case "plugin:window|is_maximized":
        return false;
      case "plugin:window|minimize":
      case "plugin:window|toggle_maximize":
      case "plugin:window|close":
      case "plugin:window|start_dragging":
        return null;

      // Snapshot & Config
      case "get_snapshot":
        return structuredClone(snapshot);

      case "update_config": {
        const nextCfg = args.config as AppConfig;
        snapshot.config = structuredClone(nextCfg);
        emitEngine({ event: "config_updated", data: structuredClone(snapshot.config) });
        emitHotkeyStatus();
        return null;
      }

      // Rooms & Auth
      case "connect_room_profile": {
        const profile = args.profile as SavedRoomProfile;
        const rid =
          profile.target.kind === "bilibili_direct" ? profile.target.room_id : 123456;
        snapshot.config.saved_rooms = [
          ...snapshot.config.saved_rooms.filter((r) => r.id !== profile.id),
          profile,
        ];
        snapshot.room_id = rid;
        snapshot.room_state = "connected";
        snapshot.room_message = `已连接 B站直播间 #${rid}`;
        snapshot.rooms = [
          ...snapshot.rooms.filter((r) => r.id !== profile.id),
          {
            id: profile.id,
            label: profile.label,
            kind: profile.target.kind,
            room_id: rid,
            state: "connected",
            message: "弹幕实时接收中",
          },
        ];
        broadcastSnapshot();
        emitToast("success", "直播间已接入", `正在监听 B站直播间 #${rid} 的点歌弹幕`);
        return null;
      }

      case "connect_room": {
        const rid = Number(args.roomId ?? 123456);
        snapshot.room_id = rid;
        snapshot.room_state = "connected";
        snapshot.rooms = [
          {
            id: `room_${rid}`,
            label: `直播间 ${rid}`,
            kind: "bilibili_direct",
            room_id: rid,
            state: "connected",
            message: "弹幕实时接收中",
          },
        ];
        broadcastSnapshot();
        return null;
      }

      case "disconnect_room_slot": {
        const slotId = String(args.slotId ?? "");
        snapshot.rooms = snapshot.rooms.map((r) =>
          r.id === slotId ? { ...r, state: "disconnected", message: "已断开" } : r,
        );
        if (snapshot.rooms.every((r) => r.state !== "connected")) {
          snapshot.room_state = "disconnected";
        }
        broadcastSnapshot();
        return null;
      }

      case "remove_room_profile": {
        const slotId = String(args.slotId ?? "");
        snapshot.config.saved_rooms = snapshot.config.saved_rooms.filter((r) => r.id !== slotId);
        snapshot.rooms = snapshot.rooms.filter((r) => r.id !== slotId);
        if (snapshot.rooms.length === 0) snapshot.room_state = "disconnected";
        broadcastSnapshot();
        return null;
      }

      case "get_auth_statuses":
        return structuredClone(authStatuses);

      case "qr_login_start": {
        const provider = String(args.provider ?? "netease");
        const sess: QrLoginSession = {
          provider,
          url: `https://canto.demo/qr-login/${provider}?ticket=demo-2026`,
          key: `demo_qr_${provider}`,
          channel: (args.channel as string | null) ?? null,
          image_data_url: null,
        };
        return sess;
      }

      case "qr_login_poll":
        return { status: "pending", message: "请使用手机 App 扫码确认登录" } as QrLoginPollResult;

      case "logout_provider": {
        const provider = String(args.provider ?? "");
        authStatuses = authStatuses.map((s) =>
          s.provider === provider ? { ...s, logged_in: false, nickname: null } : s,
        );
        return null;
      }

      // OBS WebSocket
      case "probe_obs": {
        obsProbeCount += 1;
        const providedPw = typeof args.password === "string" ? args.password.trim() : "";
        const requireFirstAuth = initialScene === "obs_fresh" && !providedPw;
        const status: ObsProbeStatus = requireFirstAuth
          ? {
              obs_running: true,
              obs_process_name: "obs64.exe",
              ws_reachable: true,
              ws_authenticated: false,
              auth_required: true,
              obs_version: "32.0.1",
              obs_ws_version: "5.5.4",
              current_scene: null,
              scenes: [],
              existing_firefly_sources: [],
              canvas_width: 1920,
              canvas_height: 1080,
              message: "检测到 OBS 32.0.1，请输入 OBS WebSocket 密码后点「连接 OBS」",
            }
          : {
              obs_running: true,
              obs_process_name: "obs64.exe",
              ws_reachable: true,
              ws_authenticated: true,
              auth_required: false,
              obs_version: "32.0.1",
              obs_ws_version: "5.5.4",
              current_scene: "歌回主场景",
              scenes: ["歌回主场景", "杂谈闲聊场景", "游戏互动场景"],
              existing_firefly_sources: obsProbeCount > 2 ? ["Canto - 点歌板", "Canto - 逐字歌词"] : [],
              canvas_width: 1920,
              canvas_height: 1080,
              message: "已连接 OBS Studio 32.0.1（1920×1080 画布）",
            };
        return status;
      }

      case "inject_obs_sources": {
        const scene = String(args.sceneName || "歌回主场景");
        const widgets = (args.widgets as string[]) ?? ["board", "lyrics", "effect"];
        const names = widgets.map((w) => `Canto - ${w}`);
        const res: ObsInjectResult = {
          scene_name: scene,
          created: names,
          updated: [],
          refreshed: [],
          message: `已自动在「${scene}」创建 ${names.length} 个透明浏览器源`,
        };
        emitToast("success", "OBS 透明源已一键建好", res.message);
        return res;
      }

      case "refresh_obs_sources":
        return ["Canto - 点歌板", "Canto - 逐字歌词"];

      // Spout2
      case "get_spout_status":
        return buildSpoutStatus();

      case "apply_spout_config": {
        const spout = args.spout as SpoutConfig;
        snapshot.config.spout = resolveSpoutConfig(spout);
        emitEngine({ event: "config_updated", data: structuredClone(snapshot.config) });
        return buildSpoutStatus();
      }

      case "apply_spout_preset":
        return applySpoutPreset(String(args.preset ?? "vtuber_2layer"));

      case "list_spout_gpu_adapters":
        return structuredClone(mockGpuAdapters);

      case "list_active_spout_senders":
        return buildActiveSpoutSenders();

      case "notify_spout_layout_editing":
      case "open_windows_graphics_settings":
        return null;

      case "toggle_stage_lyric_plane": {
        const requested = (args.plane as CompositePlane | null) ?? null;
        const nextPlane: CompositePlane =
          requested ?? (snapshot.effective_lyric_plane === "front" ? "back" : "front");
        snapshot.effective_lyric_plane = nextPlane;
        snapshot.lyric_plane_overridden = true;
        emitEngine({
          event: "stage_lyric_plane_changed",
          data: { effective_plane: nextPlane, overridden: true },
        });
        emitToast(
          "info",
          nextPlane === "front" ? "歌词已移至皮套前（前景层）" : "歌词已移至皮套后（背景层）",
          "已同步更新 Spout2 双层舞台",
        );
        return { effective_plane: nextPlane, overridden: true };
      }

      // Search & Queue & Danmaku
      case "search_media": {
        const kw = String(args.keyword ?? "").trim().toLowerCase();
        const all = [
          DEMO_MEDIA_CATALOG.qingtian,
          DEMO_MEDIA_CATALOG.qingtian_live,
          DEMO_MEDIA_CATALOG.qingtian_ktv,
          DEMO_MEDIA_CATALOG.yequ,
          DEMO_MEDIA_CATALOG.bv_video,
          DEMO_MEDIA_CATALOG.daoxiang,
          DEMO_MEDIA_CATALOG.hanabi,
          DEMO_MEDIA_CATALOG.yoasobi,
          DEMO_MEDIA_CATALOG.fuji,
          DEMO_MEDIA_CATALOG.qifengle,
        ];
        if (!kw) return all.slice(0, 6);
        const matched = all.filter(
          (m) =>
            m.title.toLowerCase().includes(kw) ||
            m.artist.toLowerCase().includes(kw) ||
            m.album.toLowerCase().includes(kw),
        );
        if (matched.length >= 4) return matched;
        // Pad with related demo tracks so the search drawer always looks rich and realistic
        const extra = all.filter((m) => !matched.includes(m)).slice(0, Math.max(0, 5 - matched.length));
        return [...matched, ...extra];
      }

      case "enqueue_media": {
        const media = args.media as MediaInfo;
        const mode = (args.mode as PlaybackMode) || "audio_only";
        const playNow = Boolean(args.playNow);
        const item = makeQueueItem(`q_${Date.now().toString(36)}`, media, {
          playback_mode: mode,
          priority: "host",
          requester: { uid: "host", name: "主播点播", is_admin: true, guard_level: 0 },
        });
        if (playNow) {
          snapshot.status = "playing";
          snapshot.now_playing =
            mode === "video_stage" ? makeNowPlayingVideo(item, 12) : makeNowPlayingAudio(item, 39.6);
        } else {
          snapshot.queue = [...snapshot.queue, item];
        }
        broadcastSnapshot();
        emitToast("success", playNow ? "正在立即播放" : "已加入待播队列", `${media.title} — ${media.artist}`);
        return item;
      }

      case "inject_mock_danmaku": {
        const username = String(args.username ?? "演示观众");
        const isAdmin = Boolean(args.isAdmin);
        const guardLevel = Number(args.guardLevel ?? 0);
        const text = String(args.text ?? "");
        const scPrice = (args.scPriceCny as number | null) ?? null;
        const dm: DanmakuMessage = {
          room_id: snapshot.room_id ?? 123456,
          text,
          user: { uid: `u_${Date.now()}`, name: username, is_admin: isAdmin, guard_level: guardLevel },
          timestamp_ms: Date.now(),
          sc_price_cny: scPrice,
        };
        snapshot.recent_danmaku = [...snapshot.recent_danmaku.slice(-24), dm];

        if (/^(点歌|点视频|来一首)\s+/.test(text)) {
          const songKw = text.replace(/^(点歌|点视频|来一首)\s+/, "").trim();
          const media =
            songKw.includes("夜曲")
              ? DEMO_MEDIA_CATALOG.yequ
              : songKw.includes("晴天")
              ? DEMO_MEDIA_CATALOG.qingtian
              : songKw.includes("稻香")
              ? DEMO_MEDIA_CATALOG.daoxiang
              : songKw.startsWith("BV")
              ? DEMO_MEDIA_CATALOG.bv_video
              : DEMO_MEDIA_CATALOG.yoasobi;
          const isSc = typeof scPrice === "number" && scPrice > 0;
          const priority = isSc ? "gift" : guardLevel === 3 ? "captain" : "normal";
          const newItem = makeQueueItem(`q_dm_${Date.now().toString(36)}`, media, {
            requester: dm.user,
            priority,
            sc_price_cny: scPrice,
          });
          if (isSc) {
            snapshot.queue = [newItem, ...snapshot.queue];
          } else {
            snapshot.queue = [...snapshot.queue, newItem];
          }
          emitToast(
            "success",
            isSc ? `SC ¥${scPrice} 已自动插队置顶` : "收到弹幕点歌",
            `${username} 点播《${media.title}》`,
          );
        }
        broadcastSnapshot();
        return null;
      }

      case "promote_queue_item": {
        const id = String(args.itemId ?? "");
        const idx = snapshot.queue.findIndex((x) => x.id === id);
        if (idx > 0) {
          const [item] = snapshot.queue.splice(idx, 1);
          snapshot.queue.unshift(item);
          broadcastSnapshot();
          emitToast("info", "已置顶到队首", item.media.title);
        }
        return null;
      }

      case "remove_queue_item": {
        const id = String(args.itemId ?? "");
        snapshot.queue = snapshot.queue.filter((x) => x.id !== id);
        broadcastSnapshot();
        return null;
      }

      case "reorder_queue": {
        const from = Number(args.from ?? 0);
        const to = Number(args.to ?? 0);
        if (from >= 0 && to >= 0 && from < snapshot.queue.length && to < snapshot.queue.length) {
          const [item] = snapshot.queue.splice(from, 1);
          snapshot.queue.splice(to, 0, item);
          broadcastSnapshot();
        }
        return null;
      }

      case "play_queue_item": {
        const id = String(args.itemId ?? "");
        const idx = snapshot.queue.findIndex((x) => x.id === id);
        if (idx >= 0) {
          const [item] = snapshot.queue.splice(idx, 1);
          snapshot.status = "playing";
          snapshot.pitch_semitones = 0;
          snapshot.now_playing =
            item.playback_mode === "video_stage"
              ? makeNowPlayingVideo(item, 10)
              : makeNowPlayingAudio(item, 39.6);
          broadcastSnapshot();
        }
        return null;
      }

      case "play_next": {
        const nextItem = snapshot.queue.shift() ?? snapshot.idle_playlist[1] ?? snapshot.idle_playlist[0];
        if (nextItem) {
          snapshot.status = "playing";
          snapshot.pitch_semitones = 0;
          snapshot.now_playing =
            nextItem.playback_mode === "video_stage"
              ? makeNowPlayingVideo(nextItem, 10)
              : makeNowPlayingAudio(nextItem, 39.6);
          broadcastSnapshot();
        }
        return null;
      }

      case "toggle_pause": {
        snapshot.status = snapshot.status === "playing" ? "paused" : "playing";
        broadcastSnapshot();
        return null;
      }

      case "stop_playback": {
        snapshot.status = "idle";
        snapshot.now_playing = null;
        broadcastSnapshot();
        return null;
      }

      case "seek_playback": {
        const secs = Number(args.secs ?? 0);
        if (snapshot.now_playing) {
          const clamped = Math.max(0, Math.min(snapshot.now_playing.duration_secs, secs));
          snapshot.now_playing.position_secs = clamped;
          snapshot.now_playing.position_at_ms = Date.now();
          if (snapshot.now_playing.effective_mode === "video_stage") {
            emitEngine({
              event: "video_seek",
              data: {
                track_id: snapshot.now_playing.item.id,
                position_secs: clamped,
              },
            });
          }
          broadcastSnapshot();
        }
        return null;
      }

      case "set_volume": {
        snapshot.config.volume = Math.max(0, Math.min(1, Number(args.volume ?? 0.7)));
        emitEngine({ event: "config_updated", data: structuredClone(snapshot.config) });
        return null;
      }

      case "set_video_volume": {
        snapshot.config.video_volume = Math.max(0, Math.min(1, Number(args.volume ?? 0.45)));
        emitEngine({ event: "config_updated", data: structuredClone(snapshot.config) });
        return null;
      }

      case "set_muted": {
        snapshot.config.muted = Boolean(args.muted);
        emitEngine({ event: "config_updated", data: structuredClone(snapshot.config) });
        return null;
      }

      case "set_video_playback_rate": {
        const rate = Number(args.rate ?? 1);
        snapshot.config.video_playback_rate = rate;
        emitEngine({ event: "video_playback_rate_changed", data: rate });
        emitEngine({ event: "config_updated", data: structuredClone(snapshot.config) });
        return null;
      }

      case "set_video_quality": {
        snapshot.config.video_quality = String(args.quality ?? "1080p");
        emitEngine({ event: "config_updated", data: structuredClone(snapshot.config) });
        return null;
      }

      case "set_play_order_mode": {
        snapshot.config.play_order_mode = args.mode as PlayOrderMode;
        emitEngine({ event: "config_updated", data: structuredClone(snapshot.config) });
        return null;
      }

      case "open_external_url": {
        emitToast("info", "已在默认浏览器打开续播", String(args.url ?? ""));
        return null;
      }

      // Playlists
      case "create_playlist": {
        const name = String(args.name ?? "新歌单").trim() || "新歌单";
        const srcIds = Array.isArray(args.sourcePlaylistIds)
          ? (args.sourcePlaylistIds as string[])
          : [];
        const seeded = [];
        const seen = new Set<string>();
        for (const sid of srcIds) {
          const srcPl = snapshot.saved_playlists.find((p) => p.id === sid);
          if (!srcPl) continue;
          for (const it of srcPl.items) {
            const key = `${it.media.meta.provider}:${it.media.meta.identifier}`;
            if (seen.has(key)) continue;
            seen.add(key);
            seeded.push({ ...it, id: `cpy_${Date.now()}_${seeded.length}`, playlist_origin: "manual" as const });
          }
        }
        const created: SavedPlaylist = {
          id: `pl_${Date.now().toString(36)}`,
          name,
          items: seeded,
          updated_at_ms: Date.now(),
        };
        snapshot.saved_playlists = [...snapshot.saved_playlists, created];
        broadcastSnapshot();
        emitToast("success", "已新建盒匣歌单", name);
        return created;
      }

      case "reorder_playlists": {
        const ids = Array.isArray(args.orderedIds) ? (args.orderedIds as string[]) : [];
        const byId = new Map(snapshot.saved_playlists.map((p) => [p.id, p]));
        const next: SavedPlaylist[] = [];
        for (const id of ids) {
          const pl = byId.get(id);
          if (pl) {
            next.push(pl);
            byId.delete(id);
          }
        }
        for (const rem of byId.values()) next.push(rem);
        snapshot.saved_playlists = next;
        broadcastSnapshot();
        return null;
      }

      case "duplicate_playlist_as_local": {
        const pid = String(args.playlistId ?? "");
        const idx = snapshot.saved_playlists.findIndex((p) => p.id === pid);
        if (idx >= 0) {
          const src = snapshot.saved_playlists[idx];
          const copy: SavedPlaylist = {
            id: `pl_${Date.now().toString(36)}`,
            name: `${src.name}（本地副本）`,
            items: src.items.map((it, i) => ({
              ...it,
              id: `dup_${Date.now()}_${i}`,
              playlist_origin: "manual" as const,
            })),
            updated_at_ms: Date.now(),
          };
          const next = [...snapshot.saved_playlists];
          next.splice(idx + 1, 0, copy);
          snapshot.saved_playlists = next;
          broadcastSnapshot();
          return copy;
        }
        return null;
      }

      case "detach_playlist_source": {
        const pid = String(args.playlistId ?? "");
        snapshot.saved_playlists = snapshot.saved_playlists.map((p) =>
          p.id === pid
            ? {
                ...p,
                source_uri: null,
                auto_daily_sync: false,
                items: p.items.map((it) => ({ ...it, playlist_origin: "manual" as const })),
              }
            : p,
        );
        broadcastSnapshot();
        return null;
      }

      case "import_playlist_to": {
        const plId = (args.playlistId as string | null) ?? snapshot.active_playlist_id;
        const target = snapshot.saved_playlists.find((p) => p.id === plId) ?? snapshot.saved_playlists[0];
        if (target) {
          const added = [
            makeQueueItem(`imp_${Date.now()}_1`, DEMO_MEDIA_CATALOG.yequ, {
              is_idle: true,
              source_playlist_id: target.id,
            }),
            makeQueueItem(`imp_${Date.now()}_2`, DEMO_MEDIA_CATALOG.yoasobi, {
              is_idle: true,
              source_playlist_id: target.id,
            }),
          ];
          target.items = [...target.items, ...added];
          if (target.id === snapshot.active_playlist_id) {
            snapshot.idle_playlist = target.items;
          }
          broadcastSnapshot();
          emitToast("success", "歌单导入完成", `已向「${target.name}」导入 2 首歌曲`);
          return added.length;
        }
        return 0;
      }

      case "refresh_playlist": {
        const plId = String(args.playlistId ?? "");
        const overwrite = Boolean(args.overwrite);
        const target = snapshot.saved_playlists.find((p) => p.id === plId);
        if (!target) {
          return { total: 0, synced_count: 0, added_from_remote: 0, preserved_manual_count: 0 };
        }
        const manualCount = target.items.filter((it) => it.playlist_origin === "manual").length;
        if (overwrite) {
          target.items = target.items.filter((it) => it.playlist_origin !== "manual");
          broadcastSnapshot();
          return {
            total: target.items.length,
            synced_count: target.items.length,
            added_from_remote: 0,
            preserved_manual_count: 0,
          };
        }
        return {
          total: target.items.length,
          synced_count: Math.max(0, target.items.length - manualCount),
          added_from_remote: 0,
          preserved_manual_count: manualCount,
        };
      }

      case "set_active_playlist": {
        const id = String(args.playlistId ?? "");
        const pl = snapshot.saved_playlists.find((p) => p.id === id);
        if (pl) {
          snapshot.active_playlist_id = id;
          snapshot.config.active_playlist_id = id;
          snapshot.idle_playlist = pl.items;
          broadcastSnapshot();
        }
        return null;
      }

      case "play_playlist_item": {
        const plId = String(args.playlistId ?? "");
        const itemId = String(args.itemId ?? "");
        const pl = snapshot.saved_playlists.find((p) => p.id === plId);
        const item = pl?.items.find((x) => x.id === itemId);
        if (item) {
          snapshot.status = "playing";
          snapshot.now_playing = makeNowPlayingAudio(item, 39.6);
          broadcastSnapshot();
        }
        return null;
      }

      // Pitch & Lyrics & Desktop Teleprompter
      case "set_pitch": {
        const semitones = Math.max(-6, Math.min(6, Math.round(Number(args.semitones ?? 0))));
        const preserve =
          typeof args.preserveFormants === "boolean"
            ? args.preserveFormants
            : snapshot.pitch_preserve_formants ?? true;
        snapshot.pitch_semitones = semitones;
        snapshot.pitch_preserve_formants = preserve;
        const resp: PitchStateResponse = {
          semitones,
          preserve_formants: preserve,
          capability: { status: "supported" },
        };
        emitEngine({ event: "pitch_changed", data: resp });
        return resp;
      }

      case "adjust_pitch": {
        const delta = Number(args.delta ?? 0);
        const next = Math.max(-6, Math.min(6, (snapshot.pitch_semitones ?? 0) + delta));
        snapshot.pitch_semitones = next;
        const resp: PitchStateResponse = {
          semitones: next,
          preserve_formants: snapshot.pitch_preserve_formants ?? true,
          capability: { status: "supported" },
        };
        emitEngine({ event: "pitch_changed", data: resp });
        return resp;
      }

      case "reset_pitch": {
        snapshot.pitch_semitones = 0;
        const resp: PitchStateResponse = {
          semitones: 0,
          preserve_formants: snapshot.pitch_preserve_formants ?? true,
          capability: { status: "supported" },
        };
        emitEngine({ event: "pitch_changed", data: resp });
        return resp;
      }

      case "search_lyric_candidates": {
        const cands: LyricCandidateSummary[] = [
          {
            provider: "qq",
            identifier: "qq_0039MnYb0qxYhV",
            title: "晴天 (原版逐字 QRC)",
            artist: "周杰伦",
            album: "叶惠美",
            duration_secs: 269,
            has_word_timings: true,
            has_translation: false,
            has_roma: false,
            has_furigana: false,
            preview_line: "故事的小黄花 从出生那年就飘着",
          },
          {
            provider: "netease",
            identifier: "wy_186016",
            title: "晴天 (YRC 逐字版)",
            artist: "周杰伦",
            album: "叶惠美",
            duration_secs: 269,
            has_word_timings: true,
            has_translation: false,
            has_roma: false,
            has_furigana: false,
            preview_line: "吹着前奏望着天空 我想起花瓣试着掉落",
          },
          {
            provider: "kugou",
            identifier: "kg_qingtian_ktv",
            title: "晴天 (KRC 唱见伴奏版)",
            artist: "周杰伦",
            album: "叶惠美 (KTV)",
            duration_secs: 268,
            has_word_timings: true,
            has_translation: false,
            has_roma: false,
            has_furigana: false,
            preview_line: "为你翘课的那一天 花落的那一天",
          },
        ];
        return cands;
      }

      case "apply_lyric_candidate": {
        const cand = args.candidate as LyricCandidateSummary;
        if (snapshot.now_playing) {
          snapshot.now_playing.lyric_match_status = "manual_locked";
          snapshot.now_playing.lyric_matched_provider = cand.provider;
          snapshot.now_playing.lyrics_manually_locked = true;
          broadcastSnapshot();
          emitToast("success", "已切换歌词源并锁定", `${cand.title}`);
        }
        return null;
      }

      case "set_track_lyric_offset_ms": {
        const offsetMs = Number(args.offsetMs ?? 0);
        if (snapshot.now_playing) {
          snapshot.now_playing.track_lyric_offset_ms = offsetMs;
          broadcastSnapshot();
        }
        return offsetMs;
      }

      case "get_desktop_lyrics_state":
        return { ...desktopLyrics };

      case "toggle_desktop_lyrics": {
        desktopLyrics = { ...desktopLyrics, visible: !desktopLyrics.visible };
        emitTauriEvent("firefly://desktop-lyrics-state", { ...desktopLyrics });
        emitToast(
          "info",
          desktopLyrics.visible ? "已呼出透明桌面提词窗" : "已隐藏桌面提词窗",
          desktopLyrics.visible ? "支持置顶悬浮与一键鼠标穿透防误触" : "",
        );
        return { ...desktopLyrics };
      }

      case "set_desktop_lyrics_click_through": {
        desktopLyrics = { ...desktopLyrics, click_through: Boolean(args.ignore) };
        emitTauriEvent("firefly://desktop-lyrics-state", { ...desktopLyrics });
        emitToast(
          "info",
          desktopLyrics.click_through ? "已锁定桌面提词窗 · 鼠标穿透防误触" : "已解锁桌面提词窗",
          desktopLyrics.click_through ? "现在点击游戏或 OBS 都不会误拖歌词窗" : "",
        );
        return { ...desktopLyrics };
      }

      // Remote & Devices & System
      case "get_remote_pairing_info":
        return structuredClone(remotePairing);

      case "refresh_remote_pairing_code": {
        remotePairing = {
          ...remotePairing,
          pair_code: `CANTO-${Math.floor(1000 + Math.random() * 8999)}`,
          pair_expires_at_ms: Date.now() + 300_000,
        };
        return structuredClone(remotePairing);
      }

      case "set_remote_preferred_ip": {
        remotePairing = { ...remotePairing, preferred_ip: String(args.ip ?? "192.168.10.28") };
        return structuredClone(remotePairing);
      }

      case "revoke_remote_device": {
        const id = String(args.deviceId ?? "");
        remotePairing.devices = remotePairing.devices.filter((d) => d.id !== id);
        return true;
      }

      case "list_audio_devices":
        return [
          { name: "扬声器 (Realtek High Definition Audio)", is_default: true },
          { name: "耳机 (HyperX Cloud Alpha Wireless)", is_default: false },
          { name: "CABLE Input (VB-Audio Virtual Cable)", is_default: false },
        ] as AudioDeviceInfo[];

      case "list_system_fonts":
        return ["Microsoft YaHei", "PingFang SC", "Noto Sans SC", "Source Han Serif SC", "HarmonyOS Sans SC"];

      case "list_effect_mods":
        return [];

      case "get_playercap_status":
        return {
          enabled: false,
          running: false,
          port: 8765,
          allow_lan: false,
          expose_audio_ws: true,
          ws_clients: 0,
          audio_ws_clients: 0,
          active_player: "none",
          error: null,
        } as PlayerCapRuntimeStatus;

      // Global Hotkeys & Game Avoidance
      case "get_global_hotkey_status":
        return buildHotkeyStatus();

      case "set_global_hotkeys_suspended": {
        hotkeysSuspended = Boolean(args.suspended);
        emitHotkeyStatus();
        return null;
      }

      case "set_hotkey_lock": {
        manualHotkeyLocked = Boolean(args.locked);
        const st = buildHotkeyStatus();
        emitHotkeyStatus();
        return st;
      }

      case "toggle_hotkey_lock": {
        manualHotkeyLocked = !manualHotkeyLocked;
        const st = buildHotkeyStatus();
        emitHotkeyStatus();
        return st;
      }

      case "list_running_window_apps":
        return [
          { process_name: "Valorant-Win64-Shipping.exe", window_title: "VALORANT" },
          { process_name: "YuanShen.exe", window_title: "原神" },
          { process_name: "r5apex.exe", window_title: "Apex Legends" },
          { process_name: "obs64.exe", window_title: "OBS Studio 31.0.1" },
          { process_name: "Shoost.exe", window_title: "Shoost" },
        ] as RunningAppCandidate[];

      case "check_for_updates":
        return {
          current_version: "1.3.0",
          latest_version: "1.3.0",
          has_update: false,
          checked_at_ms: Date.now(),
          status_message: "当前已是最新版本",
        } as UpdateCheckResult;

      case "report_video_progress": {
        const pos = Number(args.positionSecs ?? args.position_secs ?? NaN);
        if (snapshot.now_playing && snapshot.now_playing.effective_mode === "video_stage" && Number.isFinite(pos) && pos >= 0) {
          snapshot.now_playing.position_secs = Math.min(snapshot.now_playing.duration_secs, pos);
          snapshot.now_playing.position_at_ms = Date.now();
        }
        return null;
      }
      case "report_video_ended":
        return null;

      default:
        return null;
    }
  };

  window.__TAURI_INTERNALS__ = {
    metadata: {
      currentWindow: { label: "main" },
      currentWebview: { label: "main" },
    },
    transformCallback(fn: (payload: unknown) => void, once = false): number {
      const id = nextCbId++;
      callbacks.set(id, { fn, once });
      return id;
    },
    unregisterCallback(id: number): void {
      callbacks.delete(id);
    },
    invoke: invokeHandler,
    convertFileSrc: (filePath: string) => filePath,
  };

  window.__CANTO_TUTORIAL_DEMO__ = {
    resetScene(scene = "default") {
      snapshot = makeInitialSnapshot(scene);
      manualHotkeyLocked = false;
      hotkeysSuspended = false;
      desktopLyrics = { visible: false, click_through: false };
      broadcastSnapshot();
      emitHotkeyStatus();
    },
    getSnapshot: () => structuredClone(snapshot),
  };

  // Gentle live lyric progress ticker in demo mode so progress bars & karaoke feel alive
  window.setInterval(() => {
    if (snapshot.status === "playing" && snapshot.now_playing) {
      const np = snapshot.now_playing;
      np.position_secs = np.position_secs + 0.25;
      if (np.position_secs >= 43.2 && np.effective_mode === "audio_only") {
        np.position_secs = 38.0;
      } else if (np.position_secs >= np.duration_secs) {
        np.position_secs = 0;
      }
      np.position_at_ms = Date.now();
      emitEngine({
        event: "progress_tick",
        data: {
          position_secs: np.position_secs,
          duration_secs: np.duration_secs,
          lyric_now: np.lyric_now,
          lyric_trans: np.lyric_trans,
          lyric_roma: np.lyric_roma,
          server_ts_ms: Date.now(),
          is_paused: false,
          playback_rate: snapshot.config.video_playback_rate ?? 1,
        },
      });
    }
  }, 250);
}
