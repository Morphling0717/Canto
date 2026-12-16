//! Real Two-OS-Process Spout2.007 Cross-Process Synchronization & Non-Tearing Gate.
//!
//! Spawns a **completely separate Windows OS child process** (own `ID3D11Device`, own WDDM queue,
//! own `OpenSharedResource` handle) to hammer-read a live `1280x720` Spout2 shared texture while
//! the parent process blasts 320 full-screen shader-rasterized frames with concurrent GPU load.
//!
//! Verifies:
//! 1. **0 torn frames** (top, middle, bottom, and every 64th scanline match the exact same frame)
//! 2. **0 black / uninitialized frames**
//! 3. **0 cross-process `SpoutAccessMutex` deadlocks or timeouts**
//! 4. **Stalled-receiver isolation**: a hung external receiver holding Channel A's `SpoutAccessMutex`
//!    causes `try_lock_mutex_timeout(SPOUT_BATCH_MUTEX_WAIT_MS)` to bail in ~8ms without stalling
//!    sibling Channel B.

#![cfg(windows)]

use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use firefly_spout::gpu_fx::{
    FxShaderPipeline, GpuContext, GpuRenderTarget, StageLightRenderParams, UvCropRect,
};
use firefly_spout::protocol::{
    SpoutFrameSync, SpoutReceiver, SpoutSender, SPOUT_BATCH_MUTEX_WAIT_MS,
};
use firefly_spout::{FrameCountPolicy, PostFxParams, SpoutAlphaMode, SpoutStageLightStyle};

const FRAME_W: u32 = 1280;
const FRAME_H: u32 = 720;
const DEFAULT_TOTAL_FRAMES: u32 = 320;

fn configured_total_frames() -> u32 {
    std::env::var("CANTO_SPOUT_XPROC_FRAMES")
        .ok()
        .and_then(|s| s.parse::<u32>().ok())
        .filter(|&n| n >= 60)
        .unwrap_or(DEFAULT_TOTAL_FRAMES)
}

fn frame_color_u8(frame_idx: u32) -> [u8; 4] {
    // Every consecutive frame jumps strongly across all 3 RGB channels (>= 53 delta) and stays
    // strictly away from black (40..=254), making any partial scanline/tile tear unmistakable.
    let r = ((frame_idx.wrapping_mul(53).wrapping_add(41)) % 215 + 40) as u8;
    let g = ((frame_idx.wrapping_mul(97).wrapping_add(83)) % 215 + 40) as u8;
    let b = ((frame_idx.wrapping_mul(131).wrapping_add(17)) % 215 + 40) as u8;
    [b, g, r, 255] // BGRA order
}

#[test]
fn cross_process_spout2_320_frames_zero_tear_and_zero_black() {
    let pid = std::process::id();
    let nonce = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .subsec_nanos();
    let sender_name = format!("CantoXProcSync_{pid}_{nonce}");
    let ready_flag = std::env::temp_dir().join(format!("canto_xproc_ready_{pid}_{nonce}.flag"));
    let done_flag = std::env::temp_dir().join(format!("canto_xproc_done_{pid}_{nonce}.flag"));
    let _ = std::fs::remove_file(&ready_flag);
    let _ = std::fs::remove_file(&done_flag);

    let gpu = GpuContext::new(None).expect("parent GpuContext::new");
    let gpu_luid = gpu.adapter_info().luid;
    let fx = FxShaderPipeline::new(gpu.device()).expect("parent FxShaderPipeline::new");

    let mut sender = SpoutSender::create(
        gpu.device().clone(),
        gpu.context().clone(),
        &sender_name,
        FRAME_W,
        FRAME_H,
        FrameCountPolicy::ForceEnabled,
    )
    .expect("parent SpoutSender::create");

    let mut src_rt: Option<GpuRenderTarget> = None;
    let mut load_rt: Option<GpuRenderTarget> = None;
    GpuRenderTarget::ensure(gpu.device(), &mut src_rt, FRAME_W, FRAME_H).unwrap();
    GpuRenderTarget::ensure(gpu.device(), &mut load_rt, FRAME_W, FRAME_H).unwrap();
    let src_rt = src_rt.unwrap();
    let load_rt = load_rt.unwrap();

    // Publish frame 0 before spawning child so receiver never sees an initial blank clear.
    let init_bgra = frame_color_u8(1);
    let init_rgba = [
        init_bgra[2] as f32 / 255.0,
        init_bgra[1] as f32 / 255.0,
        init_bgra[0] as f32 / 255.0,
        1.0,
    ];
    unsafe {
        gpu.context().ClearRenderTargetView(&src_rt.rtv, &init_rgba);
    }
    let identity_fx = PostFxParams {
        alpha_mode: SpoutAlphaMode::Straight,
        ..PostFxParams::default()
    };
    assert!(sender
        .render_into_shared(FRAME_W, FRAME_H, |_, rtv| {
            fx.render_post_fx_srv_to_rtv(
                gpu.device(),
                gpu.context(),
                &src_rt.srv,
                UvCropRect::full(FRAME_W, FRAME_H),
                (FRAME_W, FRAME_H),
                rtv,
                (FRAME_W, FRAME_H),
                identity_fx,
                0.0,
                0.0,
                None,
            )
        })
        .expect("initial frame publish"));

    // Spawn REAL independent Windows child OS process to read the shared texture!
    let exe = std::env::current_exe().expect("current_exe");
    let mut child = Command::new(exe)
        .arg("--exact")
        .arg("cross_process_spout2_receiver_child")
        .arg("--ignored")
        .arg("--nocapture")
        .env("CANTO_SPOUT_XPROC_SENDER", sender.name())
        .env("CANTO_SPOUT_XPROC_LUID", gpu_luid.to_string())
        .env("CANTO_SPOUT_XPROC_READY", &ready_flag)
        .env("CANTO_SPOUT_XPROC_DONE", &done_flag)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn child receiver OS process");

    // Wait up to 10s for child OS process to initialize D3D11 + connect SpoutReceiver
    let ready_deadline = Instant::now() + Duration::from_secs(10);
    while !ready_flag.exists() {
        if let Some(status) = child.try_wait().expect("child try_wait") {
            let out = child.wait_with_output().unwrap();
            panic!(
                "Child receiver exited prematurely ({status}):\nSTDOUT:\n{}\nSTDERR:\n{}",
                String::from_utf8_lossy(&out.stdout),
                String::from_utf8_lossy(&out.stderr)
            );
        }
        assert!(
            Instant::now() < ready_deadline,
            "Timed out waiting for child OS receiver process to connect"
        );
        std::thread::sleep(Duration::from_millis(15));
    }

    let total_frames = configured_total_frames();
    // Blast full-screen shader-rasterized frames with concurrent GPU load!
    let mut published = 0u32;
    let mut mutex_skips = 0u32;
    let burst_start = Instant::now();
    for frame_idx in 2..=(total_frames + 1) {
        let bgra = frame_color_u8(frame_idx);
        let rgba = [
            bgra[2] as f32 / 255.0,
            bgra[1] as f32 / 255.0,
            bgra[0] as f32 / 255.0,
            1.0,
        ];

        // Queue heavy concurrent GPU shader work on a scratch 720p RT to stress WDDM scheduling!
        let _ = fx.render_stage_light_to_rtv(
            gpu.context(),
            &load_rt.rtv,
            FRAME_W,
            FRAME_H,
            StageLightRenderParams {
                style: SpoutStageLightStyle::Aurora,
                time_secs: frame_idx as f32 * 0.016,
                palette: [[0.95, 0.45, 0.25], [0.25, 0.72, 0.98], [0.75, 0.35, 0.95]],
                bass: 0.7,
                mid: 0.5,
                vocal: 0.6,
                treble: 0.4,
                rms: 0.65,
                beat_pulse: 0.8,
                downbeat_pulse: 0.4,
                fx: PostFxParams::default(),
            },
        );
        unsafe {
            gpu.context().ClearRenderTargetView(&src_rt.rtv, &rgba);
        }

        // Exercise the exact production pre-locked external-mutex + DONOTFLUSH fence path!
        if sender.try_lock_mutex_timeout(SPOUT_BATCH_MUTEX_WAIT_MS * 4) {
            let commit = sender
                .begin_render_into_shared_prelocked(|_, rtv| {
                    fx.render_post_fx_srv_to_rtv(
                        gpu.device(),
                        gpu.context(),
                        &src_rt.srv,
                        UvCropRect::full(FRAME_W, FRAME_H),
                        (FRAME_W, FRAME_H),
                        rtv,
                        (FRAME_W, FRAME_H),
                        identity_fx,
                        0.0,
                        0.0,
                        None,
                    )
                })
                .expect("render_post_fx_srv_to_rtv");
            assert!(
                commit.finish(),
                "GPU event query must complete cleanly on frame {frame_idx}"
            );
            published += 1;
        } else {
            mutex_skips += 1;
        }
        // Small 2ms pacing so the separate child process can readback a high number of distinct frames
        std::thread::sleep(Duration::from_millis(2));
    }
    let burst_ms = burst_start.elapsed().as_millis();

    // Signal child OS process that all 320 frames have been sent
    std::fs::write(&done_flag, b"done").expect("write done flag");

    let output = child.wait_with_output().expect("wait child receiver");
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    let _ = std::fs::remove_file(&ready_flag);
    let _ = std::fs::remove_file(&done_flag);

    println!(
        "[XProc Parent] published={published}/{total_frames} skips={mutex_skips} elapsed={burst_ms}ms\n[XProc Child STDOUT]\n{stdout}"
    );
    assert!(
        output.status.success(),
        "Cross-process child receiver FAILED ({}):\nSTDOUT:\n{stdout}\nSTDERR:\n{stderr}",
        output.status
    );
    let min_expected = (total_frames * 7) / 8;
    assert!(
        published >= min_expected,
        "Expected >={min_expected} published frames under cross-process contention (got {published}, skips={mutex_skips})"
    );
}

#[test]
#[ignore = "Child OS process helper invoked by cross_process_spout2_320_frames_zero_tear_and_zero_black"]
fn cross_process_spout2_receiver_child() {
    let Ok(sender_name) = std::env::var("CANTO_SPOUT_XPROC_SENDER") else {
        return;
    };
    let luid: Option<u64> = std::env::var("CANTO_SPOUT_XPROC_LUID")
        .ok()
        .and_then(|s| s.parse().ok());
    let ready_flag = PathBuf::from(std::env::var("CANTO_SPOUT_XPROC_READY").unwrap());
    let done_flag = PathBuf::from(std::env::var("CANTO_SPOUT_XPROC_DONE").unwrap());

    let gpu = GpuContext::new(luid).expect("child GpuContext::new");
    let mut rx = SpoutReceiver::connect(
        gpu.device().clone(),
        gpu.context().clone(),
        &sender_name,
        FrameCountPolicy::ForceEnabled,
    )
    .expect("child SpoutReceiver::connect");

    assert_eq!(rx.dimensions(), (FRAME_W, FRAME_H));
    std::fs::write(&ready_flag, b"ready").expect("child write ready flag");

    let mut frames_received = 0u32;
    let mut distinct_frames = 0u32;
    let mut last_color: Option<[u8; 4]> = None;
    let mut torn_frames = 0u32;
    let mut black_frames = 0u32;
    let mut mutex_errors = 0u32;
    let mut first_tear_detail: Option<String> = None;

    let mut done_seen_at: Option<Instant> = None;
    let hard_deadline =
        Instant::now() + Duration::from_secs(20 + (configured_total_frames() as u64) / 20);

    // Sample grid: 4 corners + center + edges + every 64th scanline center
    let mut sample_coords: Vec<(u32, u32)> = vec![
        (4, 4),
        (FRAME_W / 2, 4),
        (FRAME_W - 5, 4),
        (4, FRAME_H / 2),
        (FRAME_W / 2, FRAME_H / 2),
        (FRAME_W - 5, FRAME_H / 2),
        (4, FRAME_H - 5),
        (FRAME_W / 2, FRAME_H - 5),
        (FRAME_W - 5, FRAME_H - 5),
    ];
    for y in (32..FRAME_H).step_by(64) {
        sample_coords.push((FRAME_W / 2, y));
    }

    loop {
        if Instant::now() >= hard_deadline {
            break;
        }
        if done_seen_at.is_none() && done_flag.exists() {
            done_seen_at = Some(Instant::now());
        }
        if let Some(t) = done_seen_at {
            if t.elapsed() >= Duration::from_millis(80) {
                break;
            }
        }

        match rx.receive_bgra_bytes() {
            Ok(Some(bgra)) => {
                frames_received += 1;
                let px = |x: u32, y: u32| -> [u8; 4] {
                    let off = ((y * FRAME_W + x) * 4) as usize;
                    [bgra[off], bgra[off + 1], bgra[off + 2], bgra[off + 3]]
                };

                let ref_px = px(4, 4);
                // Check non-black / initialized (all valid frames have RGB in 40..=254, A=255)
                if ref_px[3] < 250 || ref_px[0] < 36 || ref_px[1] < 36 || ref_px[2] < 36 {
                    black_frames += 1;
                }

                // Check zero tearing across every sampled corner, edge, and scanline!
                let mut frame_torn = false;
                for &(sx, sy) in &sample_coords {
                    let cur = px(sx, sy);
                    let diff = (cur[0].abs_diff(ref_px[0]))
                        .max(cur[1].abs_diff(ref_px[1]))
                        .max(cur[2].abs_diff(ref_px[2]))
                        .max(cur[3].abs_diff(ref_px[3]));
                    if diff > 1 {
                        frame_torn = true;
                        if first_tear_detail.is_none() {
                            first_tear_detail = Some(format!(
                                "frame#{frames_received} (4,4)={ref_px:?} vs ({sx},{sy})={cur:?}"
                            ));
                        }
                        break;
                    }
                }
                if frame_torn {
                    torn_frames += 1;
                }

                if last_color != Some(ref_px) {
                    distinct_frames += 1;
                    last_color = Some(ref_px);
                }
            }
            Ok(None) => {
                std::thread::yield_now();
            }
            Err(_) => {
                mutex_errors += 1;
            }
        }
    }

    println!(
        "[XProc Child] pid={} received={frames_received} distinct={distinct_frames} torn={torn_frames} black={black_frames} mutex_err={mutex_errors}",
        std::process::id()
    );

    assert_eq!(
        torn_frames, 0,
        "Cross-process tearing detected! detail={first_tear_detail:?}"
    );
    assert_eq!(black_frames, 0, "Cross-process black/uninitialized frame detected!");
    assert_eq!(mutex_errors, 0, "Cross-process SpoutAccessMutex timeout/error detected!");
    assert!(
        frames_received >= 40,
        "Child OS process received too few frames ({frames_received})"
    );
    assert!(
        distinct_frames >= 25,
        "Child OS process saw too few distinct frame updates ({distinct_frames})"
    );
}

#[test]
fn stalled_receiver_mutex_does_not_block_sibling_channel() {
    let pid = std::process::id();
    let nonce = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .subsec_nanos();
    let name_a = format!("CantoStallA_{pid}_{nonce}");
    let name_b = format!("CantoStallB_{pid}_{nonce}");

    let gpu = GpuContext::new(None).expect("GpuContext::new");
    let sender_a = SpoutSender::create(
        gpu.device().clone(),
        gpu.context().clone(),
        &name_a,
        256,
        256,
        FrameCountPolicy::ForceEnabled,
    )
    .expect("sender_a");
    let mut sender_b = SpoutSender::create(
        gpu.device().clone(),
        gpu.context().clone(),
        &name_b,
        256,
        256,
        FrameCountPolicy::ForceEnabled,
    )
    .expect("sender_b");

    // Hold Channel A's SpoutAccessMutex from a separate thread (Win32 mutexes are thread-reentrant,
    // so simulating a hung receiver MUST happen on another OS thread!).
    let name_a_owned = sender_a.name().to_string();
    let (locked_tx, locked_rx) = std::sync::mpsc::channel();
    let (release_tx, release_rx) = std::sync::mpsc::channel();
    let stall_thread = std::thread::spawn(move || {
        let sync = SpoutFrameSync::open_for_receiver(&name_a_owned, FrameCountPolicy::ForceEnabled);
        assert!(sync.lock_texture(), "stall thread must acquire Channel A mutex");
        let _ = locked_tx.send(());
        let _ = release_rx.recv_timeout(Duration::from_secs(2));
        sync.unlock_texture();
    });

    locked_rx.recv_timeout(Duration::from_secs(2)).unwrap();

    // 1. Channel A short batch timeout (~8ms) must bail cleanly well under 67ms!
    let t0 = Instant::now();
    let locked_a = sender_a.try_lock_mutex_timeout(SPOUT_BATCH_MUTEX_WAIT_MS);
    let wait_ms = t0.elapsed().as_millis();
    assert!(!locked_a, "Channel A mutex must time out while held by stalled receiver");
    assert!(
        wait_ms <= 35,
        "Short batch timeout should bail near 8ms (not 67ms!), waited {wait_ms}ms"
    );
    assert_eq!(
        sender_a.mutex_stall_skips(),
        1,
        "Stalled channel must record mutex_stall_skips telemetry cleanly"
    );

    // 2. Sibling Channel B must lock & publish immediately with zero stall!
    let t1 = Instant::now();
    assert!(
        sender_b.try_lock_mutex_timeout(SPOUT_BATCH_MUTEX_WAIT_MS),
        "Sibling Channel B must not be affected by stalled Channel A"
    );
    let commit = sender_b.begin_clear_transparent_prelocked();
    assert!(commit.finish());
    let sib_ms = t1.elapsed().as_millis();
    assert!(
        sib_ms < 25,
        "Sibling Channel B publish must stay fast (got {sib_ms}ms)"
    );

    let _ = release_tx.send(());
    let _ = stall_thread.join();
}

#[test]
fn abandoned_receiver_mutex_recovers_cleanly_without_deadlock() {
    let pid = std::process::id();
    let nonce = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .subsec_nanos();
    let name = format!("CantoAbandoned_{pid}_{nonce}");

    let gpu = GpuContext::new(None).expect("GpuContext::new");
    let mut sender = SpoutSender::create(
        gpu.device().clone(),
        gpu.context().clone(),
        &name,
        256,
        256,
        FrameCountPolicy::ForceEnabled,
    )
    .expect("sender");

    // Simulate a crashed external receiver: another OS thread acquires `SpoutAccessMutex`
    // and terminates WITHOUT releasing it -> Win32 marks the mutex `WAIT_ABANDONED`.
    let name_owned = sender.name().to_string();
    let crash_thread = std::thread::spawn(move || {
        let sync = SpoutFrameSync::open_for_receiver(&name_owned, FrameCountPolicy::ForceEnabled);
        assert!(sync.lock_texture(), "crashing receiver acquires mutex");
        // Intentionally drop handle / exit thread WITHOUT calling `unlock_texture()`!
    });
    crash_thread.join().unwrap();

    // Sender MUST reclaim the abandoned mutex immediately (`WAIT_ABANDONED`), finish GPU work,
    // and release it back into a healthy state for future receivers!
    assert!(
        sender.try_lock_mutex_timeout(SPOUT_BATCH_MUTEX_WAIT_MS),
        "Sender must reclaim WAIT_ABANDONED mutex after receiver crash"
    );
    let commit = sender.begin_clear_transparent_prelocked();
    assert!(commit.finish());
    assert_eq!(sender.mutex_stall_skips(), 0);

    // Subsequent receiver must connect and read a fresh frame with zero deadlock
    let rx_gpu = GpuContext::new(Some(gpu.adapter_info().luid)).expect("rx gpu");
    let mut rx = SpoutReceiver::connect(
        rx_gpu.device().clone(),
        rx_gpu.context().clone(),
        sender.name(),
        FrameCountPolicy::ForceEnabled,
    )
    .expect("reconnected receiver");
    let bgra = rx
        .receive_bgra_bytes()
        .expect("receive after recovery")
        .expect("fresh frame after recovery");
    assert_eq!(bgra.len(), 256 * 256 * 4);
}
