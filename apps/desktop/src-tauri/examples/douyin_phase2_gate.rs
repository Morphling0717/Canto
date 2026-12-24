//! Phase 2 Live Verification Gate harness (`cargo run -p firefly-stage-desktop --features custom-protocol --example douyin_phase2_gate -- <live_web_rid>`).
//!
//! Runs against the REAL `TauriDouyinWebviewDriver` + REAL Windows `ICoreWebView2_8` on an isolated
//! temp data directory (never touches `%APPDATA%\FireflyStage`), verifying all Phase 2 gate scenarios:
//! - Scenario 1: Guest mode connect & `20003` login notice separation
//! - Scenario 2: Zero credential leakage in logs / diagnostics / `.jsonl`
//! - Scenario 3: Live room event capture (danmaku, emotes, gifts, likes, follows, enters, stats) + unknown radar
//! - Scenario 4: Offline / non-existent room (`000000001`) clean stop without infinite reconnect
//! - Scenario 5: Page reload (`window.location.reload()`) mute preservation & live stream recovery
//! - Scenario 6: Real WSS abnormal disconnect (via CDP `Network.emulateNetworkConditions`) + bounded 2s backoff recovery
//! - Scenario 7: Background hidden sustained run + A/B `--keepalive` memory / frame-gap / CPU comparison
//! - Scenario 8: Foreground companion window show/hide with 100% hardware mute continuity
//! - Scenario 9: Post-WSS `<video>` decoding pause survival & before/after CPU comparison
//! - Scenario 10: Zero Douyin companion process when idle / Bilibili-only & clean destroy on disconnect
//! - Scenario 11: Deterministic `.jsonl` replay (identical event sequence across runs)

use firefly_liveroom::douyin::relay_and_recorder::{
    load_jsonl_records, replay_jsonl_file, DouyinJsonlRecorder,
};
use firefly_liveroom::{
    ConnectionState, DouyinGiftCatalog, DouyinRoomIdentity, DouyinWebviewContext,
    DouyinWebviewDriver, DouyinWebviewTarget, LiveRoomEvent, LiveRoomTelemetry,
};
use firefly_stage_desktop_lib::douyin_webview::TauriDouyinWebviewDriver;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri::Manager;
use tokio::sync::{broadcast, watch};

fn main() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .with_writer(std::io::stderr)
        .try_init();

    let args: Vec<String> = std::env::args().collect();
    let live_web_rid = args
        .get(1)
        .cloned()
        .unwrap_or_else(|| std::env::var("CANTO_GATE_ROOM").unwrap_or_default());
    let keepalive_mode = args.iter().any(|a| a == "--keepalive");
    let ab_only = args.iter().any(|a| a == "--ab-only");
    let hold_secs: u64 = args
        .iter()
        .position(|a| a == "--duration")
        .and_then(|i| args.get(i + 1))
        .and_then(|s| s.parse().ok())
        .unwrap_or(24);
    let jsonl_out = args
        .iter()
        .position(|a| a == "--jsonl")
        .and_then(|i| args.get(i + 1))
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            std::env::temp_dir().join(format!(
                "canto_phase2_gate_{}.jsonl",
                chrono::Utc::now().timestamp_millis()
            ))
        });

    if live_web_rid.trim().is_empty() {
        eprintln!(
            "Usage: douyin_phase2_gate <live_web_rid> [--keepalive] [--ab-only] [--duration <secs>] [--jsonl <path>]"
        );
        std::process::exit(2);
    }

    let tmp_data_dir = std::env::temp_dir().join(format!(
        "canto_douyin_gate_profile_{}",
        chrono::Utc::now().timestamp_millis()
    ));
    let _ = std::fs::create_dir_all(&tmp_data_dir);

    let rt = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .expect("tokio runtime");
    let rt_handle = rt.handle().clone();

    let tmp_dir_cleanup = tmp_data_dir.clone();

    tauri::Builder::default()
        .setup(move |app| {
            let app_handle = app.handle().clone();
            let driver = Arc::new(TauriDouyinWebviewDriver::new(
                app_handle.clone(),
                tmp_data_dir.clone(),
            ));

            let driver_task = Arc::clone(&driver);
            let rt_clone = rt_handle.clone();
            let app_for_task = app_handle.clone();
            rt_handle.spawn(async move {
                // Scenario 10: Before any Douyin room connects, zero companion windows / diagnostics exist
                let idle_diags = driver_task.diagnostics(None);
                assert!(
                    idle_diags.is_empty(),
                    "Expected zero Douyin diagnostics before connect"
                );

                let (tx, mut rx) = broadcast::channel::<LiveRoomEvent>(4096);
                let telemetry = Arc::new(LiveRoomTelemetry::new());
                let gifts = DouyinGiftCatalog::new();
                let (stop_tx, stop_rx) = watch::channel(false);
                let slot_gen = Arc::new(AtomicU64::new(1));
                let shared_room_id = Arc::new(AtomicU64::new(0));
                let recorder = Arc::new(
                    DouyinJsonlRecorder::open(&jsonl_out).expect("open jsonl recorder"),
                );

                // Count received events & identity coverage in background
                let event_counts = Arc::new(parking_lot::Mutex::new(HashMap::<String, u64>::new()));
                let login_notices = Arc::new(parking_lot::Mutex::new(Vec::<String>::new()));
                let status_history = Arc::new(parking_lot::Mutex::new(Vec::<String>::new()));
                let identity_stats = Arc::new(parking_lot::Mutex::new(HashMap::<String, u64>::new()));
                let ec_clone = Arc::clone(&event_counts);
                let ln_clone = Arc::clone(&login_notices);
                let sh_clone = Arc::clone(&status_history);
                let id_clone = Arc::clone(&identity_stats);
                let counter_task = tokio::spawn(async move {
                    while let Ok(ev) = rx.recv().await {
                        let record_user = |u: &firefly_liveroom::LiveUser| {
                            let mut m = id_clone.lock();
                            if u.medal.is_some() {
                                *m.entry("with_medal".into()).or_insert(0) += 1;
                            }
                            if u.douyin_vip.is_some() {
                                *m.entry("with_douyin_vip".into()).or_insert(0) += 1;
                            }
                            if u.wealth_level > 0 {
                                *m.entry("with_wealth_level".into()).or_insert(0) += 1;
                            }
                            if u.guard_level != 0 {
                                *m.entry("non_zero_guard_violation".into()).or_insert(0) += 1;
                            }
                        };
                        let k = match &ev {
                            LiveRoomEvent::Danmaku(d) => {
                                record_user(&d.user);
                                if !d.emots.is_empty() || d.sticker.is_some() {
                                    *id_clone.lock().entry("danmaku_with_emots".into()).or_insert(0) += 1;
                                }
                                "danmaku"
                            }
                            LiveRoomEvent::Gift(g) => {
                                record_user(&g.user);
                                "gift"
                            }
                            LiveRoomEvent::Interact(i) => {
                                record_user(&i.user);
                                match i.action {
                                    firefly_liveroom::InteractAction::Enter => "enter",
                                    firefly_liveroom::InteractAction::Follow => "follow",
                                    firefly_liveroom::InteractAction::Share => "share",
                                    _ => "interact_other",
                                }
                            }
                            LiveRoomEvent::LikeClick(l) => {
                                record_user(&l.user);
                                "like"
                            }
                            LiveRoomEvent::RoomStats(_) => "room_stats",
                            LiveRoomEvent::RoomLiveState(_) => "live_state",
                            LiveRoomEvent::LoginNotice { message, .. } => {
                                ln_clone.lock().push(message.clone());
                                "login_notice"
                            }
                            LiveRoomEvent::StatusChanged { state, message, .. } => {
                                sh_clone.lock().push(format!(
                                    "{state:?}: {}",
                                    message.as_deref().unwrap_or("")
                                ));
                                "status_changed"
                            }
                            _ => "other",
                        };
                        *ec_clone.lock().entry(k.to_string()).or_insert(0) += 1;
                    }
                });

                let ident = DouyinRoomIdentity::from_web_rid(&live_web_rid, &live_web_rid);
                let handle = driver_task.spawn_webview_collector(
                    &rt_clone,
                    DouyinWebviewTarget {
                        slot_id: "gate_live".into(),
                        identity: ident,
                        background_timer_keepalive: keepalive_mode,
                    },
                    DouyinWebviewContext {
                        tx: tx.clone(),
                        telemetry: Arc::clone(&telemetry),
                        douyin_gifts: gifts.clone(),
                        stop_rx,
                        slot_gen: Arc::clone(&slot_gen),
                        my_gen: 1,
                        shared_room_id,
                        recorder: Some(Arc::clone(&recorder)),
                    },
                );

                // Phase A (Scenarios 1, 3, 7, 9): Hidden live capture + frame-gap, CPU & video-pause tracking
                let mut frames_at_pause: Option<u64> = None;
                let mut cpu_at_start: Option<(i64, u64)> = None;
                let mut cpu_at_pause: Option<(i64, u64)> = None;
                let mut cpu_at_end: Option<(i64, u64)> = None;
                let mut max_frame_gap_ms: i64 = 0;
                let mut prev_last_frame_ms: Option<i64> = None;
                let mut mem_samples_mb: Vec<f64> = Vec::new();
                for sec in 0..hold_secs {
                    tokio::time::sleep(Duration::from_secs(1)).await;
                    let now_wall = chrono::Utc::now().timestamp_millis();
                    if let Some(d) = driver_task.diagnostics(Some("gate_live")).into_iter().next() {
                        if let Some(mb) = d.working_set_mb {
                            mem_samples_mb.push(mb);
                        }
                        if let Some(cpu_ms) = d.process_cpu_ms {
                            if cpu_at_start.is_none() && d.rx_binary_frames > 0 {
                                cpu_at_start = Some((now_wall, cpu_ms));
                            }
                            cpu_at_end = Some((now_wall, cpu_ms));
                            if d.video_paused && cpu_at_pause.is_none() {
                                cpu_at_pause = Some((now_wall, cpu_ms));
                            }
                        }
                        if let Some(cur_ms) = d.last_frame_at_ms {
                            if let Some(prev_ms) = prev_last_frame_ms {
                                if cur_ms > prev_ms {
                                    let gap = cur_ms - prev_ms;
                                    if gap > max_frame_gap_ms {
                                        max_frame_gap_ms = gap;
                                    }
                                }
                            }
                            prev_last_frame_ms = Some(cur_ms);
                        }
                        if d.video_paused && frames_at_pause.is_none() {
                            frames_at_pause = Some(d.rx_binary_frames);
                        }
                        if d.state == ConnectionState::Disconnected && sec > 6 {
                            break;
                        }
                    }
                }
                let calc_cpu_pct = |a: Option<(i64, u64)>, b: Option<(i64, u64)>| -> Option<f64> {
                    let ((t1, c1), (t2, c2)) = (a?, b?);
                    let dt = t2 - t1;
                    if dt <= 500 {
                        return None;
                    }
                    let dc = c2.saturating_sub(c1) as f64;
                    Some(((dc / dt as f64) * 1000.0).round() / 10.0) // 100% = 1 full core
                };
                let cpu_pct_before_pause = calc_cpu_pct(cpu_at_start, cpu_at_pause);
                let cpu_pct_after_pause = calc_cpu_pct(cpu_at_pause, cpu_at_end);
                let cpu_pct_overall = calc_cpu_pct(cpu_at_start, cpu_at_end);
                let diag_after_hidden = driver_task
                    .diagnostics(Some("gate_live"))
                    .into_iter()
                    .next();

                let mut show_ok = false;
                let mut hide_ok = false;
                let mut diag_while_visible = None;
                let mut diag_after_rehide = None;
                let mut reload_ok = false;
                let mut frames_before_reload = 0u64;
                let mut frames_after_reload = 0u64;
                let mut muted_after_reload = false;
                let mut ws_drop_recovered = false;
                let mut diag_after_ws_drop = None;
                let mut offline_stopped_cleanly = false;
                let mut offline_diag = None;

                if !ab_only {
                    // Phase B (Scenario 8): Show companion window visibly, verify mute holds, then hide again
                    show_ok = driver_task.show_companion_window(Some("gate_live")).is_ok();
                    tokio::time::sleep(Duration::from_secs(2)).await;
                    diag_while_visible = driver_task
                        .diagnostics(Some("gate_live"))
                        .into_iter()
                        .next();
                    hide_ok = driver_task.hide_companion_window(Some("gate_live")).is_ok();
                    tokio::time::sleep(Duration::from_secs(4)).await;
                    diag_after_rehide = driver_task
                        .diagnostics(Some("gate_live"))
                        .into_iter()
                        .next();

                    // Phase C (Scenario 5): Real page reload (`window.location.reload()`) -> verify mute + seamless WSS rebuild
                    if let Some(d_pre) = driver_task.diagnostics(Some("gate_live")).into_iter().next() {
                        frames_before_reload = d_pre.rx_binary_frames;
                    }
                    if let Some(win) = app_for_task.get_webview_window("douyin-collector-gate_live") {
                        reload_ok = win.eval("window.location.reload()").is_ok();
                    }
                    for _ in 0..14 {
                        tokio::time::sleep(Duration::from_secs(1)).await;
                        if let Some(d_post) = driver_task.diagnostics(Some("gate_live")).into_iter().next() {
                            frames_after_reload = d_post.rx_binary_frames;
                            muted_after_reload = d_post.is_muted && d_post.mute_guard_triggered == 0;
                            if d_post.rx_binary_frames >= frames_before_reload + 5 {
                                break;
                            }
                        }
                    }

                    // Phase D (Scenario 6): Simulate genuine network drop via CDP Network.emulateNetworkConditions(offline=true)
                    // Wait for WsClosed + grace period + bounded 2s backoff -> fresh muted WebView2 window recovery!
                    let recon_before = driver_task
                        .diagnostics(Some("gate_live"))
                        .into_iter()
                        .next()
                        .map(|d| d.reconnect_count)
                        .unwrap_or(0);
                    let frames_before_drop = driver_task
                        .diagnostics(Some("gate_live"))
                        .into_iter()
                        .next()
                        .map(|d| d.rx_binary_frames)
                        .unwrap_or(0);
                    if let Some(win) = app_for_task.get_webview_window("douyin-collector-gate_live") {
                        set_cdp_offline(&win, true);
                    }
                    for _ in 0..42 {
                        tokio::time::sleep(Duration::from_secs(1)).await;
                        if let Some(d) = driver_task.diagnostics(Some("gate_live")).into_iter().next() {
                            if d.reconnect_count > recon_before
                                && d.state == ConnectionState::Connected
                                && d.rx_binary_frames > frames_before_drop
                                && d.is_muted
                            {
                                ws_drop_recovered = true;
                                break;
                            }
                        }
                    }
                    diag_after_ws_drop = driver_task
                        .diagnostics(Some("gate_live"))
                        .into_iter()
                        .next();
                }

                // Disconnect live slot & verify clean window teardown (Scenario 10)
                let _ = stop_tx.send(true);
                slot_gen.fetch_add(1, Ordering::AcqRel);
                let _ = tokio::time::timeout(Duration::from_secs(5), handle).await;
                tokio::time::sleep(Duration::from_millis(500)).await;
                let diags_after_disconnect = driver_task.diagnostics(None);

                if !ab_only {
                    // Phase E (Scenario 4): Offline / non-existent room MUST exit cleanly without infinite reconnect loop
                    let (off_stop_tx, off_stop_rx) = watch::channel(false);
                    let off_gen = Arc::new(AtomicU64::new(1));
                    let off_shared_id = Arc::new(AtomicU64::new(0));
                    let off_ident = DouyinRoomIdentity::from_web_rid("000000001", "000000001");
                    let off_handle = driver_task.spawn_webview_collector(
                        &rt_clone,
                        DouyinWebviewTarget {
                            slot_id: "gate_offline".into(),
                            identity: off_ident,
                            background_timer_keepalive: false,
                        },
                        DouyinWebviewContext {
                            tx: tx.clone(),
                            telemetry: Arc::clone(&telemetry),
                            douyin_gifts: gifts.clone(),
                            stop_rx: off_stop_rx,
                            slot_gen: Arc::clone(&off_gen),
                            my_gen: 1,
                            shared_room_id: off_shared_id,
                            recorder: None,
                        },
                    );
                    for _ in 0..14 {
                        tokio::time::sleep(Duration::from_secs(1)).await;
                        if off_handle.is_finished() {
                            offline_stopped_cleanly = true;
                            break;
                        }
                    }
                    offline_diag = driver_task
                        .diagnostics(Some("gate_offline"))
                        .into_iter()
                        .next();
                    let _ = off_stop_tx.send(true);
                    off_gen.fetch_add(1, Ordering::AcqRel);
                    let _ = tokio::time::timeout(Duration::from_secs(4), off_handle).await;
                }
                let diags_final_len = driver_task.diagnostics(None).len();

                counter_task.abort();

                // Audit recorded JSONL for zero credential leakage & deterministic replay (Scenario 2 & 11)
                let jsonl_raw = std::fs::read_to_string(&jsonl_out).unwrap_or_default();
                let forbidden_secrets = [
                    "sessionid=",
                    "ttwid=",
                    "passport_csrf_token",
                    "Authorization:",
                    "odin_tt=",
                ];
                let leaked_secrets: Vec<&str> = forbidden_secrets
                    .iter()
                    .copied()
                    .filter(|s| jsonl_raw.contains(s))
                    .collect();

                let records = load_jsonl_records(&jsonl_out).unwrap_or_default();
                let (rtx1, mut rrx1) = broadcast::channel(4096);
                let (rtx2, mut rrx2) = broadcast::channel(4096);
                let replay_n1 = replay_jsonl_file(&jsonl_out, &rtx1, 0.0).await.unwrap_or(0);
                let replay_n2 = replay_jsonl_file(&jsonl_out, &rtx2, 0.0).await.unwrap_or(0);
                let mut seq1 = Vec::new();
                while let Ok(ev) = rrx1.try_recv() {
                    seq1.push(serde_json::to_string(&ev).unwrap_or_default());
                }
                let mut seq2 = Vec::new();
                while let Ok(ev) = rrx2.try_recv() {
                    seq2.push(serde_json::to_string(&ev).unwrap_or_default());
                }
                let deterministic_replay =
                    replay_n1 == records.len() && replay_n1 == replay_n2 && seq1 == seq2;

                let mem_min = mem_samples_mb.iter().copied().reduce(f64::min);
                let mem_max = mem_samples_mb.iter().copied().reduce(f64::max);

                let report = serde_json::json!({
                    "live_web_rid": live_web_rid,
                    "keepalive_mode": keepalive_mode,
                    "hold_secs": hold_secs,
                    "jsonl_path": jsonl_out,
                    "recorded_events_count": records.len(),
                    "leaked_secrets": leaked_secrets,
                    "deterministic_replay": deterministic_replay,
                    "event_counts": *event_counts.lock(),
                    "identity_stats": *identity_stats.lock(),
                    "login_notices": *login_notices.lock(),
                    "status_history": *status_history.lock(),
                    "frames_at_video_pause": frames_at_pause,
                    "cpu_pct_before_video_pause": cpu_pct_before_pause,
                    "cpu_pct_after_video_pause": cpu_pct_after_pause,
                    "cpu_pct_overall": cpu_pct_overall,
                    "max_frame_gap_ms": max_frame_gap_ms,
                    "mem_min_mb": mem_min,
                    "mem_max_mb": mem_max,
                    "show_window_ok": show_ok,
                    "hide_window_ok": hide_ok,
                    "reload_ok": reload_ok,
                    "frames_before_reload": frames_before_reload,
                    "frames_after_reload": frames_after_reload,
                    "muted_after_reload": muted_after_reload,
                    "ws_drop_recovered": ws_drop_recovered,
                    "diag_after_hidden": diag_after_hidden,
                    "diag_while_visible": diag_while_visible,
                    "diag_after_rehide": diag_after_rehide,
                    "diag_after_ws_drop": diag_after_ws_drop,
                    "diags_after_disconnect_len": diags_after_disconnect.len(),
                    "offline_stopped_cleanly": offline_stopped_cleanly,
                    "offline_diag": offline_diag,
                    "diags_final_len": diags_final_len,
                    "telemetry": telemetry.snapshot(),
                });
                println!("PHASE2_GATE_REPORT_BEGIN");
                println!("{}", serde_json::to_string_pretty(&report).unwrap());
                println!("PHASE2_GATE_REPORT_END");

                driver_task.shutdown();
                let _ = std::fs::remove_dir_all(&tmp_dir_cleanup);
                app_handle.exit(0);
            });

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("run douyin_phase2_gate");
}

#[cfg(target_os = "windows")]
fn set_cdp_offline(win: &tauri::WebviewWindow, offline: bool) {
    use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
    use windows::core::HSTRING;

    let payload = if offline {
        r#"{"offline":true,"latency":0,"downloadThroughput":0,"uploadThroughput":0}"#
    } else {
        r#"{"offline":false,"latency":0,"downloadThroughput":-1,"uploadThroughput":-1}"#
    };
    let _ = win.with_webview(move |wv| unsafe {
        if let Ok(core) = wv.controller().CoreWebView2() {
            let cb = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|_, _| Ok(())));
            let _ = core.CallDevToolsProtocolMethod(
                &HSTRING::from("Network.emulateNetworkConditions"),
                &HSTRING::from(payload),
                &cb,
            );
        }
    });
}

#[cfg(not(target_os = "windows"))]
fn set_cdp_offline(_win: &tauri::WebviewWindow, _offline: bool) {}
