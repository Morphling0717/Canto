//! One-click local redacted diagnostics ZIP exporter.
//!
//! Privacy invariants:
//! 1. Configuration export uses an explicit **field whitelist** (`SanitizedConfigSummary`) rather
//!    than serializing raw `AppConfig` and stripping keys, so future secret fields can never leak.
//! 2. Log tails, crash text summaries, and runtime error strings pass through
//!    `redact_diagnostic_text`, stripping cookies, auth tokens, passwords, URL query strings,
//!    and OS username paths (`C:\Users\<name>\...`).
//! 3. Raw binary `.dmp` memory dumps are NEVER embedded in the ZIP (only filename + byte size).
//! 4. Saved strictly to local disk (`<data_dir>/diagnostics/`); never uploaded automatically.

use crate::hotkeys::GlobalHotkeyStatusSnapshot;
use anyhow::{Context, Result};
use firefly_core::chat_feed::ChatFeedDiagnosticsSnapshot;
use firefly_core::config::AppConfig;
use firefly_liveroom::LiveRoomDiagnosticsSnapshot;
use firefly_spout::SpoutStatusSnapshot;
use regex::Regex;
use serde::Serialize;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

const MAX_LOG_FILES: usize = 3;
const MAX_LOG_TAIL_BYTES: u64 = 256 * 1024;
const MAX_CRASH_TXT_FILES: usize = 3;
const MAX_CRASH_TXT_BYTES: u64 = 128 * 1024;

#[derive(Debug, Clone, Serialize)]
pub struct DiagnosticsExportResult {
    pub path: String,
    pub file_name: String,
    pub size_bytes: u64,
    pub included_files: Vec<String>,
}

/// Explicit non-secret configuration whitelist. Never add tokens, cookies, passwords,
/// personal file paths, or room/account identifiers here.
#[derive(Debug, Clone, Serialize)]
pub struct SanitizedConfigSummary {
    pub server_port: u16,
    pub allow_lan_remote: bool,
    pub audio_backend: String,
    pub audio_output_device_custom: bool,
    pub loudness_enabled: bool,
    pub loudness_target_lufs: f32,
    pub global_video_enabled: bool,
    pub video_quality: String,
    pub smtc_enabled: bool,
    pub close_to_tray: bool,
    pub preserve_queue_on_exit: bool,
    pub auto_check_updates: bool,
    pub play_order_mode: String,
    pub lyric_offset_ms: i32,
    pub diange_enabled: bool,
    pub auto_play_mode: String,
    pub capture_enabled: bool,
    pub wesing_enabled: bool,
    pub gsmtc_enabled: bool,
    pub overlay_theme: String,
    pub overlay_lyrics_mode: String,
    pub overlay_effect_mode: String,
    pub overlay_effect_transparent: bool,
    pub spout_master_enabled: bool,
    pub spout_enabled_channels: Vec<&'static str>,
    pub spout_effect_layer_mode: String,
    pub shortcuts_global_enabled: bool,
    pub shortcuts_auto_lock_fullscreen: bool,
    pub shortcuts_override_count: usize,
    pub saved_room_profile_count: usize,
    pub local_music_dir_count: usize,
    pub obs_ws_configured: bool,
    pub danmaku_enabled: bool,
    pub danmaku_skin: String,
    pub danmaku_enter_mode: String,
}

impl SanitizedConfigSummary {
    pub fn from_config(cfg: &AppConfig) -> Self {
        let mut spout_channels = Vec::new();
        if cfg.spout.stage_composite.enabled {
            spout_channels.push("stage_composite");
        }
        if cfg.spout.effect.enabled {
            spout_channels.push("effect");
        }
        if cfg.spout.board.enabled {
            spout_channels.push("board");
        }
        if cfg.spout.lyrics.enabled {
            spout_channels.push("lyrics");
        }
        if cfg.spout.spectrum.enabled {
            spout_channels.push("spectrum");
        }
        if cfg.spout.video.enabled {
            spout_channels.push("video");
        }
        if cfg.spout.stage_light.enabled {
            spout_channels.push("stage_light");
        }
        if cfg.spout.danmaku.enabled {
            spout_channels.push("danmaku");
        }

        Self {
            server_port: cfg.server_port,
            allow_lan_remote: cfg.allow_lan_remote,
            audio_backend: format!("{:?}", cfg.audio_backend),
            audio_output_device_custom: cfg
                .audio_output_device
                .as_deref()
                .is_some_and(|s| !s.trim().is_empty()),
            loudness_enabled: cfg.loudness.enabled,
            loudness_target_lufs: cfg.loudness.target_lufs,
            global_video_enabled: cfg.global_video_enabled,
            video_quality: cfg.video_quality.clone(),
            smtc_enabled: cfg.smtc_enabled,
            close_to_tray: cfg.close_to_tray,
            preserve_queue_on_exit: cfg.preserve_queue_on_exit,
            auto_check_updates: cfg.auto_check_updates,
            play_order_mode: format!("{:?}", cfg.play_order_mode),
            lyric_offset_ms: cfg.lyric_offset_ms,
            diange_enabled: cfg.diange.enabled,
            auto_play_mode: format!("{:?}", cfg.diange.effective_auto_play_mode()),
            capture_enabled: cfg.capture.enabled,
            wesing_enabled: cfg.capture.wesing_enabled,
            gsmtc_enabled: cfg.capture.gsmtc_enabled,
            overlay_theme: cfg.overlay.theme.clone(),
            overlay_lyrics_mode: cfg.overlay.lyrics_mode.clone(),
            overlay_effect_mode: cfg.overlay.effect.mode.clone(),
            overlay_effect_transparent: cfg.overlay.effect.transparent,
            spout_master_enabled: cfg.spout.master_enabled,
            spout_enabled_channels: spout_channels,
            spout_effect_layer_mode: format!("{:?}", cfg.spout.composite_options.effect_layer_mode),
            shortcuts_global_enabled: cfg.shortcuts.global_enabled,
            shortcuts_auto_lock_fullscreen: cfg.shortcuts.auto_lock_fullscreen_game,
            shortcuts_override_count: cfg.shortcuts.bindings.len(),
            saved_room_profile_count: cfg.saved_rooms.len(),
            local_music_dir_count: cfg.local_music_dirs.len(),
            obs_ws_configured: !cfg.obs_ws.host.trim().is_empty() && cfg.obs_ws.port > 0,
            danmaku_enabled: cfg.danmaku.enabled,
            danmaku_skin: cfg.danmaku.skin.clone(),
            danmaku_enter_mode: format!("{:?}", cfg.danmaku.enter_mode),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
struct CrashDumpMeta {
    file_name: String,
    size_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
struct DiagnosticsSummary {
    generated_at_utc: String,
    app_version: String,
    os: &'static str,
    arch: &'static str,
    is_elevated: bool,
    config_summary: SanitizedConfigSummary,
    audio_devices: Vec<String>,
    spout_status: SpoutStatusSnapshot,
    hotkey_status: GlobalHotkeyStatusSnapshot,
    queue_len: usize,
    saved_playlists_count: usize,
    liveroom_diagnostics: LiveRoomDiagnosticsSnapshot,
    chat_feed_diagnostics: ChatFeedDiagnosticsSnapshot,
    crash_dumps_present: Vec<CrashDumpMeta>,
}

fn redaction_rules() -> &'static Vec<(Regex, &'static str)> {
    static RULES: OnceLock<Vec<(Regex, &'static str)>> = OnceLock::new();
    RULES.get_or_init(|| {
        vec![
            (
                Regex::new(r"(?i)(authorization\s*[:=]\s*)(?:bearer\s+|basic\s+)?[^\s\x22',;\r\n]+")
                    .expect("valid auth header regex"),
                "${1}[REDACTED]",
            ),
            (
                Regex::new(r"(?i)\b(bearer\s+)[A-Za-z0-9._~+/=-]{8,}")
                    .expect("valid bearer regex"),
                "${1}[REDACTED]",
            ),
            (
                Regex::new(
                    r"(?i)\b(SESSDATA|bili_jct|DedeUserID(?:__ckMd5)?|MUSIC_U|__csrf|qm_keyst|qqmusic_key|access_token|refresh_token|auth_token|session_token|control_token|api_key|app_secret|client_secret|obs_password|password|passwd|secret|cookie|set-cookie)\s*([:=])\s*[^\s\x22',;&\r\n]+",
                )
                .expect("valid secret kv regex"),
                "${1}${2}[REDACTED]",
            ),
            (
                Regex::new(r"(https?://[^\s\x22'<>?#]+)\?[^\s\x22'<>#\r\n]+")
                    .expect("valid url query regex"),
                "${1}?[REDACTED_QUERY]",
            ),
            (
                Regex::new(r"(?i)([A-Za-z]:[/\\]Users[/\\])([^/\\\s\x22':;]+)")
                    .expect("valid windows user path regex"),
                "${1}[USER]",
            ),
            (
                Regex::new(r"(?i)(/(?:home|Users)/)([^/\s\x22':;]+)")
                    .expect("valid unix home path regex"),
                "${1}[USER]",
            ),
        ]
    })
}

/// Strip cookies, auth tokens, passwords, URL query strings, and OS user profile names
/// from free-form diagnostic text (logs, crash summaries, error messages).
pub fn redact_diagnostic_text(input: &str) -> String {
    let mut out = input.to_string();
    for (re, replacement) in redaction_rules() {
        out = re.replace_all(&out, *replacement).into_owned();
    }
    out
}

fn read_tail_utf8_lossy(path: &Path, max_bytes: u64) -> Result<String> {
    let mut file = File::open(path)?;
    let len = file.metadata()?.len();
    let mut prefix = String::new();
    if len > max_bytes {
        file.seek(SeekFrom::Start(len - max_bytes))?;
        prefix = format!(
            "[... truncated {} earlier bytes; showing tail {} bytes ...]\n",
            len - max_bytes,
            max_bytes
        );
    }
    let mut buf = Vec::new();
    file.read_to_end(&mut buf)?;
    let body = String::from_utf8_lossy(&buf);
    Ok(format!("{prefix}{body}"))
}

fn collect_recent_files(dir: &Path, exts: &[&str], limit: usize) -> Vec<PathBuf> {
    let Ok(rd) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut items: Vec<(std::time::SystemTime, PathBuf)> = rd
        .flatten()
        .filter_map(|ent| {
            let path = ent.path();
            if !path.is_file() {
                return None;
            }
            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| e.to_ascii_lowercase())
                .unwrap_or_default();
            if !exts.iter().any(|allowed| *allowed == ext) {
                return None;
            }
            let mtime = ent
                .metadata()
                .ok()
                .and_then(|m| m.modified().ok())
                .unwrap_or(std::time::UNIX_EPOCH);
            Some((mtime, path))
        })
        .collect();
    items.sort_by_key(|b| std::cmp::Reverse(b.0));
    items.into_iter().take(limit).map(|(_, p)| p).collect()
}

pub struct DiagnosticsBuildInput<'a> {
    pub data_dir: &'a Path,
    pub logs_dir: &'a Path,
    pub app_version: &'a str,
    pub config: &'a AppConfig,
    pub audio_devices: Vec<String>,
    pub spout_status: SpoutStatusSnapshot,
    pub hotkey_status: GlobalHotkeyStatusSnapshot,
    pub queue_len: usize,
    pub saved_playlists_count: usize,
    pub liveroom_diagnostics: LiveRoomDiagnosticsSnapshot,
    pub chat_feed_diagnostics: ChatFeedDiagnosticsSnapshot,
}

/// Build a redacted local diagnostics ZIP under `<data_dir>/diagnostics/`.
pub fn build_diagnostics_zip(input: DiagnosticsBuildInput<'_>) -> Result<DiagnosticsExportResult> {
    let out_dir = input.data_dir.join("diagnostics");
    std::fs::create_dir_all(&out_dir).context("创建诊断包输出目录失败")?;

    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
    let file_name = format!("canto-diagnostics-{stamp}.zip");
    let zip_path = out_dir.join(&file_name);
    let tmp_path = out_dir.join(format!("{file_name}.tmp"));

    let mut spout_sanitized = input.spout_status;
    spout_sanitized.last_error = spout_sanitized
        .last_error
        .map(|s| redact_diagnostic_text(&s));
    for ch in &mut spout_sanitized.channels {
        ch.last_error = ch.last_error.take().map(|s| redact_diagnostic_text(&s));
    }

    let mut hotkey_sanitized = input.hotkey_status;
    hotkey_sanitized.auto_locked_app = hotkey_sanitized
        .auto_locked_app
        .map(|s| redact_diagnostic_text(&s));
    for e in &mut hotkey_sanitized.entries {
        e.message = e.message.take().map(|s| redact_diagnostic_text(&s));
    }

    let crashes_dir = input.data_dir.join("crashes");
    let crash_dumps_present: Vec<CrashDumpMeta> = collect_recent_files(&crashes_dir, &["dmp"], 10)
        .into_iter()
        .filter_map(|p| {
            let name = p.file_name()?.to_string_lossy().into_owned();
            let size = std::fs::metadata(&p).ok()?.len();
            Some(CrashDumpMeta {
                file_name: name,
                size_bytes: size,
            })
        })
        .collect();

    let summary = DiagnosticsSummary {
        generated_at_utc: chrono::Utc::now().to_rfc3339(),
        app_version: input.app_version.to_string(),
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        is_elevated: {
            #[cfg(target_os = "windows")]
            {
                firefly_spout::is_process_elevated()
            }
            #[cfg(not(target_os = "windows"))]
            {
                false
            }
        },
        config_summary: SanitizedConfigSummary::from_config(input.config),
        audio_devices: input
            .audio_devices
            .into_iter()
            .map(|d| redact_diagnostic_text(&d))
            .collect(),
        spout_status: spout_sanitized,
        hotkey_status: hotkey_sanitized,
        queue_len: input.queue_len,
        saved_playlists_count: input.saved_playlists_count,
        liveroom_diagnostics: input.liveroom_diagnostics,
        chat_feed_diagnostics: input.chat_feed_diagnostics,
        crash_dumps_present,
    };

    let mut included_files = Vec::new();
    let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

    {
        let file = File::create(&tmp_path).context("创建诊断包临时文件失败")?;
        let mut zip = ZipWriter::new(file);

        let readme = concat!(
            "歌匣 · Canto 本地脱敏诊断包\n",
            "==========================\n",
            "1. 本压缩包仅保存在你的本地磁盘，软件不会自动上传任何数据。\n",
            "2. 配置摘要采用白名单字段导出，不含 Cookie、Token、密码、直播间号或本地曲库路径。\n",
            "3. 日志与崩溃文本摘要已自动脱敏常见凭据、URL 查询参数与系统用户名路径。\n",
            "4. 原始 .dmp 内存转储文件未打包在内，你可自由打开核查或直接删除本压缩包。\n"
        );
        zip.start_file("README.txt", opts)?;
        zip.write_all(readme.as_bytes())?;
        included_files.push("README.txt".to_string());

        let summary_json = serde_json::to_string_pretty(&summary)?;
        zip.start_file("summary.json", opts)?;
        zip.write_all(summary_json.as_bytes())?;
        included_files.push("summary.json".to_string());

        for log_path in collect_recent_files(input.logs_dir, &["log", "txt"], MAX_LOG_FILES) {
            if let Some(fname) = log_path.file_name().map(|s| s.to_string_lossy().into_owned()) {
                if let Ok(raw) = read_tail_utf8_lossy(&log_path, MAX_LOG_TAIL_BYTES) {
                    let clean = redact_diagnostic_text(&raw);
                    let entry = format!("logs/{fname}");
                    zip.start_file(&entry, opts)?;
                    zip.write_all(clean.as_bytes())?;
                    included_files.push(entry);
                }
            }
        }

        for crash_path in
            collect_recent_files(&crashes_dir, &["txt", "log"], MAX_CRASH_TXT_FILES)
        {
            if let Some(fname) = crash_path
                .file_name()
                .map(|s| s.to_string_lossy().into_owned())
            {
                if let Ok(raw) = read_tail_utf8_lossy(&crash_path, MAX_CRASH_TXT_BYTES) {
                    let clean = redact_diagnostic_text(&raw);
                    let entry = format!("crashes/{fname}");
                    zip.start_file(&entry, opts)?;
                    zip.write_all(clean.as_bytes())?;
                    included_files.push(entry);
                }
            }
        }

        zip.finish()?;
    }

    std::fs::rename(&tmp_path, &zip_path).context("写入最终诊断包失败")?;
    let size_bytes = std::fs::metadata(&zip_path).map(|m| m.len()).unwrap_or(0);

    Ok(DiagnosticsExportResult {
        path: zip_path.to_string_lossy().into_owned(),
        file_name,
        size_bytes,
        included_files,
    })
}

/// Reveal the exported file in the OS file manager (Windows Explorer `/select`).
pub fn reveal_file_in_os(path: &Path) {
    #[cfg(target_os = "windows")]
    {
        let _ = std::process::Command::new("explorer")
            .arg(format!("/select,{}", path.display()))
            .spawn();
    }
    #[cfg(not(target_os = "windows"))]
    {
        if let Some(parent) = path.parent() {
            let _ = firefly_core::logging::open_directory_in_os(parent);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hotkeys::GlobalHotkeyStatusSnapshot;
    use firefly_core::config::AppConfig;
    use firefly_spout::SpoutStatusSnapshot;
    use std::io::Read;

    #[test]
    fn redactor_strips_cookies_tokens_queries_and_user_paths() {
        let sample = concat!(
            "HTTP req Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.secretpayload.sig\n",
            "Cookie: SESSDATA=abc123%2Csecret; bili_jct=csrf987654; MUSIC_U=netease_tok_42\n",
            "GET https://api.bilibili.com/x/player/playurl?bvid=BV1xx&token=leakme99&qn=80\n",
            "Local track failed: C:\\Users\\AliceStream\\Music\\private.flac\n",
            "OBS config password=SuperSecretObsPw!\n",
            "Safe log line: Spout2 sender Canto - Lyrics started at 1920x1080 60fps\n"
        );
        let clean = redact_diagnostic_text(sample);
        for forbidden in [
            "eyJhbGciOiJIUzI1NiJ9",
            "secretpayload",
            "abc123",
            "csrf987654",
            "netease_tok_42",
            "leakme99",
            "AliceStream",
            "SuperSecretObsPw",
        ] {
            assert!(
                !clean.contains(forbidden),
                "Redacted diagnostic text leaked sensitive token '{forbidden}':\n{clean}"
            );
        }
        assert!(clean.contains("https://api.bilibili.com/x/player/playurl?[REDACTED_QUERY]"));
        assert!(clean.contains("C:\\Users\\[USER]\\Music\\private.flac"));
        assert!(clean.contains("Spout2 sender Canto - Lyrics started at 1920x1080 60fps"));
    }

    #[test]
    fn diagnostics_zip_uses_config_whitelist_redacts_logs_and_excludes_raw_minidumps() {
        let tmp = std::env::temp_dir().join(format!(
            "canto_diag_test_{}_{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)
        ));
        let logs_dir = tmp.join("logs");
        let crashes_dir = tmp.join("crashes");
        std::fs::create_dir_all(&logs_dir).unwrap();
        std::fs::create_dir_all(&crashes_dir).unwrap();

        std::fs::write(
            logs_dir.join("canto.2026-12-22.log"),
            "INFO start\nWARN failed SESSDATA=secret_bili_cookie Authorization: Bearer live_tok_999 path=C:\\Users\\BobUser\\AppData\\Local\n",
        )
        .unwrap();
        std::fs::write(
            crashes_dir.join("crash-20261222.txt"),
            "Crash at C:\\Users\\BobUser\\Canto.exe query=https://example.com/a?access_token=crash_tok\n",
        )
        .unwrap();
        std::fs::write(
            crashes_dir.join("crash-20261222.dmp"),
            b"RAW_MINIDUMP_BINARY_SHOULD_NEVER_BE_ZIPPED",
        )
        .unwrap();

        let mut cfg = AppConfig::default();
        cfg.obs_ws.password = "obs_secret_pw_12345".into();
        cfg.local_music_dirs = vec!["C:\\Users\\BobUser\\SecretSongs".into()];

        let hotkey_status = GlobalHotkeyStatusSnapshot {
            supported: true,
            is_elevated: false,
            global_enabled: true,
            suspended: false,
            manual_locked: false,
            auto_locked_app: None,
            auto_lock_bypassed: false,
            effective_locked: false,
            registered_count: 14,
            conflict_count: 0,
            entries: Vec::new(),
        };

        let spout_status = SpoutStatusSnapshot {
            supported: true,
            master_enabled: false,
            running: false,
            active_adapter: None,
            active_webview_count: 0,
            active_sender_count: 0,
            is_elevated_admin: false,
            framecount_registry_enabled: Some(true),
            channels: Vec::new(),
            last_error: None,
        };

        let result = build_diagnostics_zip(DiagnosticsBuildInput {
            data_dir: &tmp,
            logs_dir: &logs_dir,
            app_version: "1.5.0",
            config: &cfg,
            audio_devices: vec!["Speakers (Realtek)".into()],
            spout_status,
            hotkey_status,
            queue_len: 3,
            saved_playlists_count: 2,
            liveroom_diagnostics: LiveRoomDiagnosticsSnapshot {
                rx_packets: 120,
                parsed_events: 118,
                unknown_cmd_total: 2,
                ..Default::default()
            },
            chat_feed_diagnostics: ChatFeedDiagnosticsSnapshot {
                room_generation: 1,
                current_seq: 42,
                active_items_len: 10,
                active_sc_len: 1,
                active_combos_len: 0,
                active_red_pockets_len: 0,
                guard_reconcile_len: 0,
                ws_subscriber_count: 1,
                total_ingested: 42,
                total_dropped_filtered: 0,
                ws_slow_client_disconnects: 0,
                ws_lagged_resyncs: 0,
            },
        })
        .expect("build_diagnostics_zip should succeed");

        assert!(Path::new(&result.path).is_file());
        assert!(result.size_bytes > 0);
        assert!(result.included_files.iter().any(|f| f == "summary.json"));
        assert!(result
            .included_files
            .iter()
            .any(|f| f == "logs/canto.2026-12-22.log"));
        assert!(result
            .included_files
            .iter()
            .any(|f| f == "crashes/crash-20261222.txt"));
        assert!(
            !result.included_files.iter().any(|f| f.ends_with(".dmp")),
            "Raw binary .dmp files must NEVER be embedded in diagnostics ZIP"
        );

        let file = File::open(&result.path).unwrap();
        let mut archive = zip::ZipArchive::new(file).unwrap();
        let mut combined_text = String::new();
        for i in 0..archive.len() {
            let mut entry = archive.by_index(i).unwrap();
            assert!(!entry.name().ends_with(".dmp"));
            let mut content = String::new();
            entry.read_to_string(&mut content).unwrap();
            if entry.name() == "summary.json" {
                let parsed: serde_json::Value =
                    serde_json::from_str(&content).expect("summary.json must be valid JSON");
                assert_eq!(parsed["app_version"], "1.5.0");
                assert_eq!(parsed["config_summary"]["local_music_dir_count"], 1);
                assert_eq!(parsed["crash_dumps_present"][0]["file_name"], "crash-20261222.dmp");
            }
            combined_text.push_str(&content);
        }

        for secret in [
            "obs_secret_pw_12345",
            "secret_bili_cookie",
            "live_tok_999",
            "BobUser",
            "SecretSongs",
            "crash_tok",
            "RAW_MINIDUMP_BINARY_SHOULD_NEVER_BE_ZIPPED",
        ] {
            assert!(
                !combined_text.contains(secret),
                "Exported diagnostics ZIP leaked secret '{secret}'"
            );
        }

        let _ = std::fs::remove_dir_all(&tmp);
    }
}
