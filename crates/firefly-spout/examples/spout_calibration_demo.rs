//! Phase 1 Live Shoost / VTube Studio / OBS Spout2 Calibration Demo.
//!
//! Publishes TWO live 60fps transparent calibration Spout2 senders side-by-side:
//! - `Canto - Test Straight` (Straight Alpha)
//! - `Canto - Test Premul`   (Premultiplied Alpha)
//!
//! Run on Windows:
//!   cargo run -p firefly-spout --example spout_calibration_demo -- --width 1920 --height 1080 --fps 60

#[cfg(not(windows))]
fn main() {
    eprintln!("spout_calibration_demo is only supported on Windows.");
}

#[cfg(windows)]
fn main() -> anyhow::Result<()> {
    use firefly_spout::gpu_fx::{enumerate_gpu_adapters, probe_active_spout_senders, FxShaderPipeline, GpuContext};
    use firefly_spout::protocol::{is_process_elevated, read_registry_framecount_enabled, SpoutSender};
    use firefly_spout::types::{CalibrationParams, FrameCountPolicy, SpoutAlphaMode};
    use std::time::{Duration, Instant};

    let args: Vec<String> = std::env::args().collect();
    let mut width = 1920u32;
    let mut height = 1080u32;
    let mut fps = 60u32;
    let mut flip_y = false;
    let mut duration_secs: Option<u64> = None;
    let mut adapter_idx: Option<usize> = None;

    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--width" if i + 1 < args.len() => {
                width = args[i + 1].parse().unwrap_or(width);
                i += 2;
            }
            "--height" if i + 1 < args.len() => {
                height = args[i + 1].parse().unwrap_or(height);
                i += 2;
            }
            "--fps" if i + 1 < args.len() => {
                fps = args[i + 1].parse().unwrap_or(fps).clamp(15, 120);
                i += 2;
            }
            "--adapter" if i + 1 < args.len() => {
                adapter_idx = args[i + 1].parse().ok();
                i += 2;
            }
            "--duration" if i + 1 < args.len() => {
                duration_secs = args[i + 1].parse().ok();
                i += 2;
            }
            "--flip-y" => {
                flip_y = true;
                i += 1;
            }
            _ => i += 1,
        }
    }

    println!("============================================================");
    println!("  Canto Phase 1 Spout2.007.018 Calibration Demo");
    println!("============================================================");
    println!("Elevated (Admin): {}", is_process_elevated());
    println!(
        "Registry Framecount: {:?}",
        read_registry_framecount_enabled()
    );

    let adapters = enumerate_gpu_adapters()?;
    println!("\nDetected Hardware DXGI GPUs:");
    for (idx, ad) in adapters.iter().enumerate() {
        println!(
            "  [{idx}] {} | LUID={} | VRAM={} MB{}",
            ad.name,
            ad.luid_hex,
            ad.dedicated_vram_mb,
            if ad.is_high_performance_default {
                " [High-Perf Default]"
            } else {
                ""
            }
        );
    }

    let preferred_luid = adapter_idx
        .and_then(|idx| adapters.get(idx))
        .map(|a| a.luid);
    let gpu = GpuContext::new(preferred_luid)?;
    println!(
        "\nActive Spout2 GPU: {} (LUID={})",
        gpu.adapter_info().name,
        gpu.adapter_info().luid_hex
    );

    let existing = probe_active_spout_senders(Some(&gpu));
    if !existing.is_empty() {
        println!("\nExisting Active Spout2 Senders on Machine:");
        for s in &existing {
            println!(
                "  - {} ({}x{}, fmt={}, compat={:?}, gpu={:?}, err={:?})",
                s.name,
                s.width,
                s.height,
                s.format,
                s.compatible_with_active_gpu,
                s.adapter_name,
                s.probe_error
            );
        }
    }

    let fx = FxShaderPipeline::new(gpu.device())?;
    let tex_straight = gpu.create_render_texture(width, height)?;
    let tex_premul = gpu.create_render_texture(width, height)?;

    let mut sender_straight = SpoutSender::create(
        gpu.device().clone(),
        gpu.context().clone(),
        "Canto - Test Straight",
        width,
        height,
        FrameCountPolicy::FromRegistry,
    )?;
    let mut sender_premul = SpoutSender::create(
        gpu.device().clone(),
        gpu.context().clone(),
        "Canto - Test Premul",
        width,
        height,
        FrameCountPolicy::FromRegistry,
    )?;

    println!("\nBroadcasting 2 transparent calibration Spout2 sources at {width}x{height} @ {fps}fps:");
    println!("  1) {} (Straight Alpha)", sender_straight.name());
    println!("  2) {} (Premultiplied Alpha)", sender_premul.name());
    println!("Compare BOTH side-by-side in Shoost / VTube Studio / OBS to verify:");
    println!("  - Top-left R/G/B/W swatches (correct color order)");
    println!("  - Top amber UP triangle + bottom cyan bar (correct Y orientation)");
    println!("  - Alpha gradient strip & orbiting glow orb (zero dark fringe = right Alpha mode)");
    println!("Press Ctrl+C to stop.\n");

    let start = Instant::now();
    let frame_period = Duration::from_secs_f64(1.0 / (fps as f64));
    let mut frame_num = 0u64;
    let mut last_report = Instant::now();
    let mut frames_since_report = 0u64;

    loop {
        let frame_start = Instant::now();
        let t = start.elapsed().as_secs_f32();
        if let Some(max_s) = duration_secs {
            if t >= max_s as f32 {
                break;
            }
        }

        fx.render_calibration(
            gpu.device(),
            gpu.context(),
            &tex_straight,
            CalibrationParams {
                alpha_mode: SpoutAlphaMode::Straight,
                flip_y,
                gamma: 1.0,
                time_secs: t,
            },
        )?;
        sender_straight.send_texture(&tex_straight)?;

        fx.render_calibration(
            gpu.device(),
            gpu.context(),
            &tex_premul,
            CalibrationParams {
                alpha_mode: SpoutAlphaMode::Premultiplied,
                flip_y,
                gamma: 1.0,
                time_secs: t,
            },
        )?;
        sender_premul.send_texture(&tex_premul)?;

        frame_num += 1;
        frames_since_report += 1;
        if last_report.elapsed() >= Duration::from_secs(5) {
            let actual_fps = frames_since_report as f64 / last_report.elapsed().as_secs_f64();
            println!("[frame #{frame_num}] live fps = {actual_fps:.1}");
            frames_since_report = 0;
            last_report = Instant::now();
        }

        let elapsed = frame_start.elapsed();
        if elapsed < frame_period {
            std::thread::sleep(frame_period - elapsed);
        }
    }

    println!("Calibration demo finished cleanly.");
    Ok(())
}
