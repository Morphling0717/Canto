//! Live Spout2 Dual-Layer Tutorial Feeder (`Canto - Stage` + `Canto - Stage BG`).
//!
//! Used strictly during local tutorial capture in real Shoost / OBS so the real
//! `Spout捕获` dropdown shows authentic `Canto - Stage` (foreground lyrics & song board)
//! and `Canto - Stage BG` (live GPU ambient stage light) without touching user config.
//!
//! Run on Windows:
//!   cargo run -p firefly-spout --example tutorial_spout_feeder -- --fg-bgra target/tutorial-tmp/canto_stage_fg.bgra --duration 240

#[cfg(not(windows))]
fn main() {
    eprintln!("tutorial_spout_feeder is only supported on Windows.");
}

#[cfg(windows)]
fn main() -> anyhow::Result<()> {
    use anyhow::Context;
    use firefly_spout::gpu_fx::{FxShaderPipeline, GpuContext, StageLightRenderParams};
    use firefly_spout::protocol::{SpoutSender, SPOUT_DEFAULT_DXGI_FORMAT};
    use firefly_spout::types::{
        FrameCountPolicy, PostFxParams, SpoutAlphaMode, SpoutStageLightStyle,
    };
    use std::time::{Duration, Instant};
    use windows::Win32::Graphics::Direct3D11::{
        ID3D11Texture2D, D3D11_BIND_SHADER_RESOURCE, D3D11_SUBRESOURCE_DATA,
        D3D11_TEXTURE2D_DESC, D3D11_USAGE_IMMUTABLE,
    };
    use windows::Win32::Graphics::Dxgi::Common::DXGI_SAMPLE_DESC;

    let args: Vec<String> = std::env::args().collect();
    let mut fg_bgra_path: Option<String> = None;
    let mut width = 1920u32;
    let mut height = 1080u32;
    let mut fps = 60u32;
    let mut duration_secs = 240u64;

    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--fg-bgra" if i + 1 < args.len() => {
                fg_bgra_path = Some(args[i + 1].clone());
                i += 2;
            }
            "--width" if i + 1 < args.len() => {
                width = args[i + 1].parse().unwrap_or(width);
                i += 2;
            }
            "--height" if i + 1 < args.len() => {
                height = args[i + 1].parse().unwrap_or(height);
                i += 2;
            }
            "--fps" if i + 1 < args.len() => {
                fps = args[i + 1].parse().unwrap_or(fps).clamp(15, 60);
                i += 2;
            }
            "--duration" if i + 1 < args.len() => {
                duration_secs = args[i + 1].parse().unwrap_or(duration_secs);
                i += 2;
            }
            _ => i += 1,
        }
    }

    let expected_bytes = (width as usize) * (height as usize) * 4;
    let fg_bytes = if let Some(path) = fg_bgra_path {
        let raw = std::fs::read(&path)
            .with_context(|| format!("failed to read foreground BGRA file: {path}"))?;
        anyhow::ensure!(
            raw.len() == expected_bytes,
            "unexpected BGRA byte length: got {}, expected {} ({}x{}x4)",
            raw.len(),
            expected_bytes,
            width,
            height
        );
        raw
    } else {
        vec![0u8; expected_bytes]
    };

    let gpu = GpuContext::new(None)?;
    let fx = FxShaderPipeline::new(gpu.device())?;

    // Upload premultiplied BGRA foreground overlay frame once onto GPU
    let fg_src_desc = D3D11_TEXTURE2D_DESC {
        Width: width,
        Height: height,
        MipLevels: 1,
        ArraySize: 1,
        Format: SPOUT_DEFAULT_DXGI_FORMAT,
        SampleDesc: DXGI_SAMPLE_DESC {
            Count: 1,
            Quality: 0,
        },
        Usage: D3D11_USAGE_IMMUTABLE,
        BindFlags: D3D11_BIND_SHADER_RESOURCE.0 as u32,
        CPUAccessFlags: 0,
        MiscFlags: 0,
    };
    let init_data = D3D11_SUBRESOURCE_DATA {
        pSysMem: fg_bytes.as_ptr().cast(),
        SysMemPitch: width * 4,
        SysMemSlicePitch: 0,
    };
    let mut fg_src_tex: Option<ID3D11Texture2D> = None;
    unsafe {
        gpu.device()
            .CreateTexture2D(&fg_src_desc, Some(&init_data), Some(&mut fg_src_tex))?;
    }
    let fg_src_tex = fg_src_tex.context("CreateTexture2D returned None for foreground texture")?;

    let fg_out_tex = gpu.create_render_texture(width, height)?;
    let bg_out_tex = gpu.create_render_texture(width, height)?;

    // Run Canto's authentic UnityBlendCompat Post-FX once for razor-sharp Shoost alpha blending
    fx.render_post_fx(
        gpu.device(),
        gpu.context(),
        &fg_src_tex,
        &fg_out_tex,
        PostFxParams {
            alpha_mode: SpoutAlphaMode::UnityBlendCompat,
            ..PostFxParams::default()
        },
    )?;

    let mut sender_bg = SpoutSender::create(
        gpu.device().clone(),
        gpu.context().clone(),
        "Canto - Stage BG",
        width,
        height,
        FrameCountPolicy::FromRegistry,
    )?;
    let mut sender_fg = SpoutSender::create(
        gpu.device().clone(),
        gpu.context().clone(),
        "Canto - Stage",
        width,
        height,
        FrameCountPolicy::FromRegistry,
    )?;

    println!(
        "READY | GPU={} | Senders: [{}], [{}] ({}x{} @ {}fps)",
        gpu.adapter_info().name,
        sender_fg.name(),
        sender_bg.name(),
        width,
        height,
        fps
    );

    let start = Instant::now();
    let frame_period = Duration::from_secs_f64(1.0 / (fps as f64));
    while start.elapsed().as_secs() < duration_secs {
        let t0 = Instant::now();
        let t = start.elapsed().as_secs_f32();
        let beat = ((t * 1.8).sin() * 0.5 + 0.5).powf(2.2);
        let slow = (t * 0.65).cos() * 0.5 + 0.5;

        fx.render_stage_light(
            gpu.device(),
            gpu.context(),
            &bg_out_tex,
            StageLightRenderParams {
                style: SpoutStageLightStyle::Aurora,
                time_secs: t,
                palette: [
                    [0.96, 0.72, 0.37],
                    [0.22, 0.74, 0.97],
                    [0.65, 0.55, 0.98],
                ],
                bass: 0.42 + beat * 0.45,
                mid: 0.36 + slow * 0.32,
                vocal: 0.45 + beat * 0.25,
                treble: 0.30 + slow * 0.28,
                rms: 0.42 + beat * 0.28,
                beat_pulse: beat,
                downbeat_pulse: (beat * slow).min(1.0),
                fx: PostFxParams {
                    alpha_mode: SpoutAlphaMode::UnityBlendCompat,
                    ..PostFxParams::default()
                },
            },
        )?;

        sender_bg.send_texture(&bg_out_tex)?;
        sender_fg.send_texture(&fg_out_tex)?;

        let elapsed = t0.elapsed();
        if elapsed < frame_period {
            std::thread::sleep(frame_period - elapsed);
        }
    }

    println!("DONE | tutorial_spout_feeder stopped cleanly.");
    Ok(())
}
