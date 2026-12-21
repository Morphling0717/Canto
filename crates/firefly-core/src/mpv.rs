//! Optional external `mpv` JSON IPC audio player backend (Windows Named Pipe & Unix Socket).
//! Supports hardware-friendly decoding, custom HTTP headers, output device routing,
//! and FFmpeg `loudnorm` EBU R128 loudness normalization.

use crate::config::LoudnessConfig;
use crate::player::PlayerBackendEvent;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::sync::mpsc as tokio_mpsc;

static MPV_RUBBERBAND_CACHE: OnceLock<Mutex<HashMap<String, bool>>> = OnceLock::new();

/// Probe (and cache per executable path) whether `mpv` was compiled with the `rubberband` audio filter.
pub fn probe_mpv_rubberband(mpv_path: &str) -> bool {
    let bin = if mpv_path.trim().is_empty() {
        "mpv"
    } else {
        mpv_path.trim()
    };
    let cache = MPV_RUBBERBAND_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    if let Some(&cached) = cache.lock().get(bin) {
        return cached;
    }

    let mut cmd = Command::new(bin);
    cmd.arg("--af=help")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let supported = match cmd.output() {
        Ok(out) if out.status.success() => {
            let stdout = String::from_utf8_lossy(&out.stdout);
            stdout.lines().any(|line| {
                line.split_whitespace()
                    .next()
                    .is_some_and(|tok| tok.eq_ignore_ascii_case("rubberband"))
            })
        }
        _ => false,
    };

    cache.lock().insert(bin.to_string(), supported);
    supported
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MpvProbeResult {
    pub available: bool,
    pub version: Option<String>,
    pub path: String,
    pub message: String,
}

/// Probe whether `mpv` is installed and executable at `mpv_path` (defaults to `"mpv"` in PATH).
pub fn probe_mpv(mpv_path: &str) -> MpvProbeResult {
    let bin = if mpv_path.trim().is_empty() {
        "mpv"
    } else {
        mpv_path.trim()
    };

    let mut cmd = Command::new(bin);
    cmd.arg("--version")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    match cmd.output() {
        Ok(out) if out.status.success() => {
            let stdout = String::from_utf8_lossy(&out.stdout);
            let first_line = stdout.lines().next().unwrap_or("mpv").trim().to_string();
            MpvProbeResult {
                available: true,
                version: Some(first_line.clone()),
                path: bin.to_string(),
                message: format!("已就绪：{first_line}"),
            }
        }
        Ok(out) => MpvProbeResult {
            available: false,
            version: None,
            path: bin.to_string(),
            message: format!("mpv 执行失败（退出码 {:?}）", out.status.code()),
        },
        Err(e) => MpvProbeResult {
            available: false,
            version: None,
            path: bin.to_string(),
            message: format!("未找到 mpv 可执行文件（{bin}）：{e}"),
        },
    }
}

enum MpvCommand {
    PlayFile {
        track_id: String,
        path: PathBuf,
        volume: f32,
        loudness: LoudnessConfig,
        pitch_semitones: i8,
        preserve_formants: bool,
        start_paused: bool,
        initial_seek: Option<Duration>,
    },
    Pause {
        fade_ms: u32,
    },
    Resume {
        fade_ms: u32,
    },
    Stop,
    SetVolume(f32),
    SetPitch {
        semitones: i8,
        preserve_formants: bool,
    },
    Seek(Duration),
    SetOutputDevice(Option<String>),
    UpdateLoudness(LoudnessConfig),
    Shutdown,
}

struct AliveGuard(Arc<AtomicBool>);
impl Drop for AliveGuard {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

pub struct MpvIpcPlayer {
    cmd_tx: tokio_mpsc::UnboundedSender<MpvCommand>,
    child: Arc<Mutex<Option<Child>>>,
    alive: Arc<AtomicBool>,
    rubberband_available: bool,
}

impl MpvIpcPlayer {
    pub fn spawn(
        mpv_path: String,
        extra_args: String,
        initial_device: Option<String>,
        initial_loudness: LoudnessConfig,
        event_tx: tokio_mpsc::UnboundedSender<PlayerBackendEvent>,
        rt_handle: &tokio::runtime::Handle,
    ) -> anyhow::Result<Self> {
        let bin = if mpv_path.trim().is_empty() {
            "mpv".to_string()
        } else {
            mpv_path.trim().to_string()
        };
        let rubberband_available = probe_mpv_rubberband(&bin);

        let ipc_addr = make_ipc_endpoint();
        let mut cmd = Command::new(&bin);
        cmd.args([
            "--idle=yes",
            "--no-video",
            "--no-terminal",
            "--force-window=no",
            "--keep-open=no",
            "--audio-display=no",
            &format!("--input-ipc-server={ipc_addr}"),
        ]);
        if let Some(dev) = initial_device.as_deref().filter(|s| !s.trim().is_empty()) {
            cmd.arg(format!("--audio-device={dev}"));
        }
        let init_af = build_mpv_af_chain(&initial_loudness, 0, true, rubberband_available);
        if !init_af.is_empty() {
            cmd.arg(format!("--af={init_af}"));
        }
        for arg in extra_args.split_whitespace() {
            cmd.arg(arg);
        }
        cmd.stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let child_proc = cmd
            .spawn()
            .map_err(|e| anyhow::anyhow!("启动 mpv 进程失败 ({bin}): {e}"))?;
        let child = Arc::new(Mutex::new(Some(child_proc)));
        let child_for_task = Arc::clone(&child);
        let alive = Arc::new(AtomicBool::new(true));
        let alive_for_task = Arc::clone(&alive);

        let (cmd_tx, cmd_rx) = tokio_mpsc::unbounded_channel();
        rt_handle.spawn(async move {
            mpv_ipc_loop(
                ipc_addr,
                cmd_rx,
                event_tx,
                child_for_task,
                alive_for_task,
                initial_loudness,
                rubberband_available,
            )
            .await;
        });

        Ok(Self {
            cmd_tx,
            child,
            alive,
            rubberband_available,
        })
    }

    pub fn is_alive(&self) -> bool {
        self.alive.load(Ordering::Acquire) && !self.cmd_tx.is_closed()
    }

    pub fn supports_rubberband(&self) -> bool {
        self.rubberband_available
    }

    #[allow(clippy::too_many_arguments)]
    pub fn play_file_at(
        &self,
        track_id: String,
        path: PathBuf,
        volume: f32,
        loudness: LoudnessConfig,
        pitch_semitones: i8,
        preserve_formants: bool,
        start_paused: bool,
        initial_seek: Option<Duration>,
    ) -> bool {
        if !self.is_alive() {
            return false;
        }
        self.cmd_tx
            .send(MpvCommand::PlayFile {
                track_id,
                path,
                volume,
                loudness,
                pitch_semitones: pitch_semitones.clamp(-6, 6),
                preserve_formants,
                start_paused,
                initial_seek,
            })
            .is_ok()
    }

    pub fn set_pitch(&self, semitones: i8, preserve_formants: bool) {
        let _ = self.cmd_tx.send(MpvCommand::SetPitch {
            semitones: semitones.clamp(-6, 6),
            preserve_formants,
        });
    }

    pub fn pause(&self) {
        self.pause_with_fade(0);
    }

    pub fn pause_with_fade(&self, fade_ms: u32) {
        let _ = self.cmd_tx.send(MpvCommand::Pause {
            fade_ms: fade_ms.min(1500),
        });
    }

    pub fn resume(&self) {
        self.resume_with_fade(0);
    }

    pub fn resume_with_fade(&self, fade_ms: u32) {
        let _ = self.cmd_tx.send(MpvCommand::Resume {
            fade_ms: fade_ms.min(1500),
        });
    }

    pub fn stop(&self) {
        let _ = self.cmd_tx.send(MpvCommand::Stop);
    }

    pub fn set_volume(&self, volume: f32) {
        let _ = self.cmd_tx.send(MpvCommand::SetVolume(volume.clamp(0.0, 1.5)));
    }

    pub fn seek(&self, pos: Duration) {
        let _ = self.cmd_tx.send(MpvCommand::Seek(pos));
    }

    pub fn set_output_device(&self, device_name: Option<String>) {
        let _ = self.cmd_tx.send(MpvCommand::SetOutputDevice(device_name));
    }

    pub fn update_loudness(&self, loudness: LoudnessConfig) {
        let _ = self.cmd_tx.send(MpvCommand::UpdateLoudness(loudness));
    }

    pub fn shutdown(&self) {
        self.alive.store(false, Ordering::Release);
        let _ = self.cmd_tx.send(MpvCommand::Shutdown);
        if let Some(mut c) = self.child.lock().take() {
            let _ = c.kill();
            let _ = c.wait();
        }
    }
}

impl Drop for MpvIpcPlayer {
    fn drop(&mut self) {
        self.shutdown();
    }
}

pub fn build_mpv_loudnorm_filter(cfg: &LoudnessConfig) -> String {
    let target = cfg.target_lufs.clamp(-24.0, -5.0);
    format!("lavfi=[loudnorm=I={target:.1}:TP=-1.5:LRA=11]")
}

/// Build the unified `mpv --af` audio filter chain combining optional EBU R128 `loudnorm`
/// and labeled `@pitch:rubberband` key shift (only inserted when `pitch_semitones != 0` and
/// `rubberband_available == true`, ensuring zero overhead at `0 Key`).
pub fn build_mpv_af_chain(
    loudness: &LoudnessConfig,
    pitch_semitones: i8,
    preserve_formants: bool,
    rubberband_available: bool,
) -> String {
    let mut parts: Vec<String> = Vec::with_capacity(2);
    let safe_loud = loudness.sanitized();
    if safe_loud.enabled {
        parts.push(build_mpv_loudnorm_filter(&safe_loud));
    }
    let semi = pitch_semitones.clamp(-6, 6);
    if semi != 0 && rubberband_available {
        let scale = firefly_pitch::semitones_to_ratio(semi as f64);
        let formant = if preserve_formants {
            "preserved"
        } else {
            "shifted"
        };
        parts.push(format!(
            "@pitch:rubberband=pitch-scale={scale:.6}:formant={formant}"
        ));
    }
    parts.join(",")
}

fn make_ipc_endpoint() -> String {
    let suffix = uuid::Uuid::new_v4().simple().to_string();
    #[cfg(windows)]
    {
        format!(r"\\.\pipe\firefly-stage-mpv-{}", &suffix[..12])
    }
    #[cfg(not(windows))]
    {
        format!("/tmp/firefly-stage-mpv-{}.sock", &suffix[..12])
    }
}

async fn send_ipc_json<W: AsyncWriteExt + Unpin>(
    writer: &mut W,
    payload: serde_json::Value,
) -> std::io::Result<()> {
    let mut line = serde_json::to_string(&payload).unwrap_or_default();
    line.push('\n');
    writer.write_all(line.as_bytes()).await?;
    writer.flush().await
}

#[cfg(windows)]
async fn connect_ipc(
    endpoint: &str,
) -> anyhow::Result<tokio::net::windows::named_pipe::NamedPipeClient> {
    use tokio::net::windows::named_pipe::ClientOptions;
    let deadline = Instant::now() + Duration::from_secs(4);
    loop {
        match ClientOptions::new().open(endpoint) {
            Ok(client) => return Ok(client),
            Err(e) if Instant::now() < deadline => {
                let _ = e;
                tokio::time::sleep(Duration::from_millis(80)).await;
            }
            Err(e) => return Err(anyhow::anyhow!("连接 mpv Named Pipe 失败: {e}")),
        }
    }
}

#[cfg(unix)]
async fn connect_ipc(endpoint: &str) -> anyhow::Result<tokio::net::UnixStream> {
    let deadline = Instant::now() + Duration::from_secs(4);
    loop {
        match tokio::net::UnixStream::connect(endpoint).await {
            Ok(stream) => return Ok(stream),
            Err(_) if Instant::now() < deadline => {
                tokio::time::sleep(Duration::from_millis(80)).await;
            }
            Err(e) => return Err(anyhow::anyhow!("连接 mpv Unix Socket 失败: {e}")),
        }
    }
}

struct MpvFadeState {
    is_out: bool,
    start_vol_pct: f32,
    target_vol_pct: f32,
    started_at: Instant,
    duration: Duration,
}

async fn mpv_ipc_loop(
    ipc_addr: String,
    mut cmd_rx: tokio_mpsc::UnboundedReceiver<MpvCommand>,
    event_tx: tokio_mpsc::UnboundedSender<PlayerBackendEvent>,
    child: Arc<Mutex<Option<Child>>>,
    alive: Arc<AtomicBool>,
    initial_loudness: LoudnessConfig,
    rubberband_available: bool,
) {
    let _alive_guard = AliveGuard(alive);
    let stream = match connect_ipc(&ipc_addr).await {
        Ok(s) => s,
        Err(err) => {
            tracing::error!(%err, "Failed to establish mpv IPC connection; terminating child process");
            while let Ok(pending) = cmd_rx.try_recv() {
                if let MpvCommand::PlayFile { track_id, .. } = pending {
                    let _ = event_tx.send(PlayerBackendEvent::Error {
                        track_id,
                        message: "无法建立 mpv IPC 管道连接，已自动中止".into(),
                    });
                }
            }
            if let Some(mut c) = child.lock().take() {
                let _ = c.kill();
                let _ = c.wait();
            }
            #[cfg(not(windows))]
            {
                let _ = std::fs::remove_file(&ipc_addr);
            }
            return;
        }
    };

    let (reader, mut writer) = tokio::io::split(stream);
    let mut lines = BufReader::new(reader).lines();

    // Observe `time-pos` (id 1) and `duration` (id 2)
    let _ = send_ipc_json(
        &mut writer,
        serde_json::json!({ "command": ["observe_property", 1, "time-pos"] }),
    )
    .await;
    let _ = send_ipc_json(
        &mut writer,
        serde_json::json!({ "command": ["observe_property", 2, "duration"] }),
    )
    .await;

    let mut current_track_id: Option<String> = None;
    let mut current_duration: Option<f64> = None;
    let mut current_loudness = initial_loudness.sanitized();
    let mut current_pitch_semitones: i8 = 0;
    let mut current_preserve_formants: bool = true;
    let mut pitch_filter_active: bool = false;
    let mut last_pos_emit = Instant::now();
    let mut target_vol_pct: f32 = 75.0;
    let mut current_vol_pct: f32 = 75.0;
    let mut is_paused = false;
    let mut current_pos_secs: f64 = 0.0;
    let mut active_fade: Option<MpvFadeState> = None;
    let mut pending_loads: usize = 0;
    let mut pending_seek_guard: Option<(Instant, f64)> = None;
    let mut fade_ticker = tokio::time::interval(Duration::from_millis(20));
    fade_ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

    loop {
        tokio::select! {
            _ = fade_ticker.tick(), if active_fade.is_some() => {
                if let Some(fade) = active_fade.as_ref() {
                    let frac = (fade.started_at.elapsed().as_secs_f32()
                        / fade.duration.as_secs_f32().max(0.001))
                    .clamp(0.0, 1.0);
                    let curve = if fade.is_out {
                        0.5 * (1.0 + (std::f32::consts::PI * frac).cos())
                    } else {
                        0.5 * (1.0 - (std::f32::consts::PI * frac).cos())
                    };
                    let next_pct = if fade.is_out {
                        (fade.start_vol_pct * curve).clamp(0.0, 150.0)
                    } else {
                        (fade.start_vol_pct + (fade.target_vol_pct - fade.start_vol_pct) * curve)
                            .clamp(0.0, 150.0)
                    };
                    current_vol_pct = next_pct;
                    let _ = send_ipc_json(&mut writer, serde_json::json!({
                        "command": ["set_property", "volume", next_pct]
                    })).await;

                    if frac >= 1.0 {
                        let finished_out = fade.is_out;
                        active_fade = None;
                        if finished_out {
                            current_vol_pct = 0.0;
                            is_paused = true;
                            let _ = send_ipc_json(&mut writer, serde_json::json!({
                                "command": ["set_property", "pause", true]
                            })).await;
                            // Emit exact resting position after fade-out completes so resume stays synced
                            if let Some(tid) = current_track_id.clone() {
                                let _ = event_tx.send(PlayerBackendEvent::Position {
                                    track_id: tid,
                                    position_secs: current_pos_secs,
                                });
                            }
                        } else {
                            current_vol_pct = target_vol_pct;
                        }
                    }
                }
            }
            cmd = cmd_rx.recv() => {
                match cmd {
                    Some(MpvCommand::PlayFile {
                        track_id,
                        path,
                        volume,
                        loudness,
                        pitch_semitones,
                        preserve_formants,
                        start_paused,
                        initial_seek,
                    }) => {
                        active_fade = None;
                        pending_seek_guard = None;
                        current_track_id = Some(track_id);
                        current_duration = None;
                        let start_secs = initial_seek
                            .map(|d| d.as_secs_f64())
                            .filter(|&s| s.is_finite() && s > 0.1)
                            .unwrap_or(0.0);
                        current_pos_secs = start_secs;
                        pending_loads = pending_loads.saturating_add(1);
                        target_vol_pct = (volume * 100.0).clamp(0.0, 150.0);
                        current_vol_pct = if start_paused { 0.0 } else { target_vol_pct };
                        is_paused = start_paused;
                        current_loudness = loudness.sanitized();
                        current_pitch_semitones = pitch_semitones.clamp(-6, 6);
                        current_preserve_formants = preserve_formants;
                        pitch_filter_active =
                            current_pitch_semitones != 0 && rubberband_available;
                        let af = build_mpv_af_chain(
                            &current_loudness,
                            current_pitch_semitones,
                            current_preserve_formants,
                            rubberband_available,
                        );
                        let _ = send_ipc_json(&mut writer, serde_json::json!({
                            "command": ["set_property", "af", af]
                        })).await;
                        let _ = send_ipc_json(&mut writer, serde_json::json!({
                            "command": ["set_property", "volume", current_vol_pct]
                        })).await;
                        let _ = send_ipc_json(&mut writer, serde_json::json!({
                            "command": ["set_property", "pause", start_paused]
                        })).await;
                        let start_prop = if start_secs > 0.1 {
                            format!("{start_secs:.3}")
                        } else {
                            "none".to_string()
                        };
                        let _ = send_ipc_json(&mut writer, serde_json::json!({
                            "command": ["set_property", "start", start_prop]
                        })).await;
                        if send_ipc_json(&mut writer, serde_json::json!({
                            "command": ["loadfile", path.to_string_lossy(), "replace"]
                        }))
                        .await
                        .is_err()
                        {
                            if let Some(tid) = current_track_id.take() {
                                let _ = event_tx.send(PlayerBackendEvent::Error {
                                    track_id: tid,
                                    message: "外部 mpv 管道已断开，无法加载曲目".into(),
                                });
                            }
                            break;
                        }
                    }
                    Some(MpvCommand::Pause { fade_ms }) => {
                        if fade_ms == 0 || is_paused || current_vol_pct <= 0.1 {
                            active_fade = None;
                            is_paused = true;
                            current_vol_pct = 0.0;
                            let _ = send_ipc_json(&mut writer, serde_json::json!({
                                "command": ["set_property", "pause", true]
                            })).await;
                        } else {
                            active_fade = Some(MpvFadeState {
                                is_out: true,
                                start_vol_pct: current_vol_pct,
                                target_vol_pct: 0.0,
                                started_at: Instant::now(),
                                duration: Duration::from_millis(fade_ms as u64),
                            });
                        }
                    }
                    Some(MpvCommand::Resume { fade_ms }) => {
                        let was_paused = is_paused;
                        is_paused = false;
                        if fade_ms == 0 || target_vol_pct <= 0.1 {
                            active_fade = None;
                            current_vol_pct = target_vol_pct;
                            let _ = send_ipc_json(&mut writer, serde_json::json!({
                                "command": ["set_property", "volume", target_vol_pct]
                            })).await;
                            let _ = send_ipc_json(&mut writer, serde_json::json!({
                                "command": ["set_property", "pause", false]
                            })).await;
                        } else {
                            if was_paused {
                                current_vol_pct = 0.0;
                                let _ = send_ipc_json(&mut writer, serde_json::json!({
                                    "command": ["set_property", "volume", 0.0]
                                })).await;
                                let _ = send_ipc_json(&mut writer, serde_json::json!({
                                    "command": ["set_property", "pause", false]
                                })).await;
                            }
                            active_fade = Some(MpvFadeState {
                                is_out: false,
                                start_vol_pct: current_vol_pct,
                                target_vol_pct,
                                started_at: Instant::now(),
                                duration: Duration::from_millis(fade_ms as u64),
                            });
                        }
                    }
                    Some(MpvCommand::Stop) => {
                        active_fade = None;
                        pending_seek_guard = None;
                        current_track_id = None;
                        // Keep `pending_loads` intact: any in-flight `loadfile` still emits
                        // `start-file` on mpv's IPC pipeline and must be matched cleanly so a
                        // subsequent `PlayFile` never inherits stale events from the stopped load!
                        is_paused = false;
                        let _ = send_ipc_json(&mut writer, serde_json::json!({
                            "command": ["stop"]
                        })).await;
                    }
                    Some(MpvCommand::SetVolume(vol)) => {
                        target_vol_pct = (vol * 100.0).clamp(0.0, 150.0);
                        if let Some(fade) = active_fade.as_mut() {
                            if !fade.is_out {
                                fade.target_vol_pct = target_vol_pct;
                            }
                        } else if !is_paused {
                            current_vol_pct = target_vol_pct;
                            let _ = send_ipc_json(&mut writer, serde_json::json!({
                                "command": ["set_property", "volume", target_vol_pct]
                            })).await;
                        }
                    }
                    Some(MpvCommand::SetPitch {
                        semitones,
                        preserve_formants,
                    }) => {
                        let next_semi = semitones.clamp(-6, 6);
                        let formant_changed = preserve_formants != current_preserve_formants;
                        current_pitch_semitones = next_semi;
                        current_preserve_formants = preserve_formants;
                        if !rubberband_available {
                            continue;
                        }
                        if pitch_filter_active && next_semi != 0 && !formant_changed {
                            // Fast live pitch update via `af-command` without tearing down the filter graph!
                            let scale = firefly_pitch::semitones_to_ratio(next_semi as f64);
                            let _ = send_ipc_json(
                                &mut writer,
                                serde_json::json!({
                                    "command": ["af-command", "pitch", "set-pitch", format!("{scale:.6}")]
                                }),
                            )
                            .await;
                        } else {
                            pitch_filter_active = next_semi != 0;
                            let af = build_mpv_af_chain(
                                &current_loudness,
                                current_pitch_semitones,
                                current_preserve_formants,
                                rubberband_available,
                            );
                            let _ = send_ipc_json(
                                &mut writer,
                                serde_json::json!({
                                    "command": ["set_property", "af", af]
                                }),
                            )
                            .await;
                        }
                    }
                    Some(MpvCommand::Seek(pos)) => {
                        let target_secs = pos.as_secs_f64();
                        current_pos_secs = target_secs;
                        pending_seek_guard = Some((Instant::now(), target_secs));
                        last_pos_emit = Instant::now();
                        let _ = send_ipc_json(&mut writer, serde_json::json!({
                            "command": ["seek", target_secs, "absolute+exact"]
                        })).await;
                    }
                    Some(MpvCommand::SetOutputDevice(dev)) => {
                        let val = dev.unwrap_or_else(|| "auto".into());
                        let _ = send_ipc_json(&mut writer, serde_json::json!({
                            "command": ["set_property", "audio-device", val]
                        })).await;
                    }
                    Some(MpvCommand::UpdateLoudness(loudness)) => {
                        current_loudness = loudness.sanitized();
                        pitch_filter_active =
                            current_pitch_semitones != 0 && rubberband_available;
                        let af = build_mpv_af_chain(
                            &current_loudness,
                            current_pitch_semitones,
                            current_preserve_formants,
                            rubberband_available,
                        );
                        let _ = send_ipc_json(&mut writer, serde_json::json!({
                            "command": ["set_property", "af", af]
                        })).await;
                    }
                    Some(MpvCommand::Shutdown) | None => {
                        let _ = send_ipc_json(&mut writer, serde_json::json!({
                            "command": ["quit"]
                        })).await;
                        break;
                    }
                }
            }
            line = lines.next_line() => {
                match line {
                    Ok(Some(raw)) => {
                        if let Ok(json) = serde_json::from_str::<serde_json::Value>(&raw) {
                            let ev = json["event"].as_str().unwrap_or_default();
                            match ev {
                                "start-file" => {
                                    pending_loads = pending_loads.saturating_sub(1);
                                }
                                "playback-restart" => {
                                    if pending_loads == 0 && pending_seek_guard.is_some() {
                                        pending_seek_guard = None;
                                        last_pos_emit = Instant::now() - Duration::from_millis(250);
                                    }
                                }
                                "property-change" => {
                                    let name = json["name"].as_str().unwrap_or_default();
                                    if name == "duration" {
                                        if let Some(d) = json["data"].as_f64().filter(|&v| v > 0.0 && v.is_finite()) {
                                            current_duration = Some(d);
                                            if pending_loads == 0 {
                                                if let Some(tid) = current_track_id.clone() {
                                                    let _ = event_tx.send(PlayerBackendEvent::Started {
                                                        track_id: tid,
                                                        duration_secs: Some(d),
                                                        loudness: None,
                                                    });
                                                }
                                            }
                                        }
                                    } else if name == "time-pos" {
                                        if let Some(pos) = json["data"].as_f64().filter(|&v| v >= 0.0 && v.is_finite()) {
                                            if let Some((seek_at, target)) = pending_seek_guard {
                                                if seek_at.elapsed() < Duration::from_millis(900)
                                                    && (pos - target).abs() > 0.85
                                                {
                                                    continue;
                                                }
                                                pending_seek_guard = None;
                                                last_pos_emit = Instant::now() - Duration::from_millis(250);
                                            }
                                            if pending_loads == 0 {
                                                current_pos_secs = pos;
                                            }
                                            if pending_loads == 0
                                                && !is_paused
                                                && !active_fade.as_ref().is_some_and(|f| f.is_out)
                                                && last_pos_emit.elapsed() >= Duration::from_millis(240)
                                            {
                                                last_pos_emit = Instant::now();
                                                if let Some(tid) = current_track_id.clone() {
                                                    let _ = event_tx.send(PlayerBackendEvent::Position {
                                                        track_id: tid,
                                                        position_secs: pos,
                                                    });
                                                }
                                            }
                                        }
                                    }
                                }
                                "file-loaded" => {
                                    if pending_loads == 0 {
                                        if let Some(tid) = current_track_id.clone() {
                                            let _ = event_tx.send(PlayerBackendEvent::Started {
                                                track_id: tid,
                                                duration_secs: current_duration,
                                                loudness: None,
                                            });
                                        }
                                    }
                                }
                                "end-file" => {
                                    let reason = json["reason"].as_str().unwrap_or_default();
                                    // Ignore stale `end-file` events emitted while replacing with a newer track
                                    if pending_loads > 0 || reason == "stop" || reason == "redirect" {
                                        continue;
                                    }
                                    if let Some(tid) = current_track_id.clone() {
                                        if reason == "eof" {
                                            current_track_id = None;
                                            active_fade = None;
                                            pending_seek_guard = None;
                                            let _ = event_tx.send(PlayerBackendEvent::Finished { track_id: tid });
                                        } else if reason == "error" {
                                            current_track_id = None;
                                            active_fade = None;
                                            pending_seek_guard = None;
                                            let _ = event_tx.send(PlayerBackendEvent::Error {
                                                track_id: tid,
                                                message: "mpv 解码/播放此曲目出错".into(),
                                            });
                                        }
                                    }
                                }
                                _ => {}
                            }
                        }
                    }
                    Ok(None) | Err(_) => {
                        if let Some(tid) = current_track_id.take() {
                            let _ = event_tx.send(PlayerBackendEvent::Error {
                                track_id: tid,
                                message: "外部 mpv 进程异常退出，请检查 mpv 路径或参数".into(),
                            });
                        }
                        break;
                    }
                }
            }
        }
    }

    if let Some(mut c) = child.lock().take() {
        let _ = c.kill();
        let _ = c.wait();
    }
    #[cfg(not(windows))]
    {
        let _ = std::fs::remove_file(&ipc_addr);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_valid_mpv_loudnorm_filter() {
        let cfg = LoudnessConfig {
            enabled: true,
            target_lufs: -14.0,
            min_gain_db: -12.0,
            max_gain_db: 6.0,
        };
        assert_eq!(
            build_mpv_loudnorm_filter(&cfg),
            "lavfi=[loudnorm=I=-14.0:TP=-1.5:LRA=11]"
        );
    }

    #[test]
    fn builds_combined_mpv_af_chain_for_loudness_and_pitch() {
        let loud_on = LoudnessConfig {
            enabled: true,
            target_lufs: -14.0,
            min_gain_db: -12.0,
            max_gain_db: 6.0,
        };
        let loud_off = LoudnessConfig {
            enabled: false,
            ..loud_on
        };

        assert_eq!(build_mpv_af_chain(&loud_off, 0, true, true), "");
        assert_eq!(
            build_mpv_af_chain(&loud_on, 0, true, true),
            "lavfi=[loudnorm=I=-14.0:TP=-1.5:LRA=11]"
        );
        // Rubberband unavailable omits @pitch gracefully
        assert_eq!(
            build_mpv_af_chain(&loud_on, 3, true, false),
            "lavfi=[loudnorm=I=-14.0:TP=-1.5:LRA=11]"
        );
        // Combined loudness + pitch with formant preserved
        let both = build_mpv_af_chain(&loud_on, 2, true, true);
        assert!(both.starts_with("lavfi=[loudnorm=I=-14.0:TP=-1.5:LRA=11],@pitch:rubberband=pitch-scale=1.122462:formant=preserved"));
        // Pitch only with formant shifted
        let shifted = build_mpv_af_chain(&loud_off, -3, false, true);
        assert_eq!(
            shifted,
            "@pitch:rubberband=pitch-scale=0.840896:formant=shifted"
        );
    }

    #[test]
    fn dead_mpv_ipc_reports_not_alive_and_rejects_play_file() {
        let (cmd_tx, cmd_rx) = tokio_mpsc::unbounded_channel();
        let alive = Arc::new(AtomicBool::new(true));
        let player = MpvIpcPlayer {
            cmd_tx,
            child: Arc::new(Mutex::new(None)),
            alive: Arc::clone(&alive),
            rubberband_available: false,
        };
        assert!(player.is_alive());
        // Simulate mpv_ipc_loop exiting abnormally (AliveGuard drops + cmd_rx drops)
        {
            let _guard = AliveGuard(Arc::clone(&alive));
            drop(cmd_rx);
        }
        assert!(!player.is_alive());
        let accepted = player.play_file_at(
            "t1".into(),
            PathBuf::from("dummy.mp3"),
            0.8,
            LoudnessConfig::default(),
            0,
            true,
            false,
            None,
        );
        assert!(!accepted, "Dead mpv IPC must return false so AudioController can recover/fallback");
    }
}
