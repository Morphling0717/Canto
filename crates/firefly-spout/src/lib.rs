//! Pure-Rust Spout2.007.018 GPU texture sharing engine for 歌匣 · Canto.
//!
//! - On Windows: full DX11 shared-texture Spout2.007.018 protocol, multi-GPU LUID diagnostics,
//!   HLSL GPU-resident Post-FX, and (Phase 2+) offscreen transparent WebView2 + WGC capture.
//! - On non-Windows platforms: type-compatible no-op stub so cross-platform CI stays green.

pub mod manager;
pub mod types;

#[cfg(windows)]
pub mod gpu_fx;
#[cfg(windows)]
pub mod protocol;
#[cfg(windows)]
pub mod webview_capture;

pub use manager::SpoutManager;
pub use types::{
    sanitize_dimensions, sanitize_sender_name, CalibrationParams, ExternalSpoutSenderInfo,
    FrameCountPolicy, GpuAdapterInfo, PostFxParams, SpoutAlphaMode, SpoutChannelRuntimeConfig,
    SpoutChannelStatus, SpoutCompositeConfig, SpoutEffectLayerMode, SpoutRuntimeConfig,
    SpoutStageLightStyle, SpoutStatusSnapshot,
};

/// Platform-neutral diagnostic helpers callable from `firefly-core` / Tauri on all OSes.
pub fn is_supported() -> bool {
    cfg!(windows)
}

#[cfg(windows)]
pub fn list_gpu_adapters() -> anyhow::Result<Vec<GpuAdapterInfo>> {
    gpu_fx::enumerate_gpu_adapters()
}

#[cfg(not(windows))]
pub fn list_gpu_adapters() -> anyhow::Result<Vec<GpuAdapterInfo>> {
    Ok(Vec::new())
}

#[cfg(windows)]
pub fn list_active_spout_senders() -> Vec<String> {
    protocol::SpoutSenderNamesRegistry::open_or_create()
        .map(|r| r.list_senders())
        .unwrap_or_default()
}

#[cfg(not(windows))]
pub fn list_active_spout_senders() -> Vec<String> {
    Vec::new()
}

#[cfg(windows)]
pub fn read_framecount_registry_state() -> Option<bool> {
    protocol::read_registry_framecount_enabled()
}

#[cfg(not(windows))]
pub fn read_framecount_registry_state() -> Option<bool> {
    None
}

#[cfg(windows)]
pub fn is_process_elevated() -> bool {
    protocol::is_process_elevated()
}

#[cfg(not(windows))]
pub fn is_process_elevated() -> bool {
    false
}

#[cfg(all(test, windows))]
mod windows_tests {
    use super::gpu_fx::{
        enumerate_gpu_adapters, probe_active_spout_senders, BloomScratch, FxShaderPipeline,
        GpuContext, StageLightRenderParams,
    };
    use super::protocol::{
        get_shared_info, has_shared_info, read_sender_set_from_buffer, write_sender_set_to_buffer,
        SharedTextureInfo, SpoutFrameSync, SpoutReceiver, SpoutSender, SpoutSenderNamesRegistry,
        SPOUT_DEFAULT_DXGI_FORMAT, SPOUT_MAX_SENDER_NAME_LEN,
    };
    use super::types::{
        CalibrationParams, FrameCountPolicy, PostFxParams, SpoutAlphaMode, SpoutStageLightStyle,
    };
    use std::collections::BTreeSet;
    use std::mem::{offset_of, size_of};

    fn unique_name(tag: &str) -> String {
        format!("CantoTest_{}_{}", std::process::id(), tag)
    }

    #[test]
    fn shared_texture_info_layout_matches_spout2007() {
        assert_eq!(size_of::<SharedTextureInfo>(), 280);
        assert_eq!(offset_of!(SharedTextureInfo, share_handle), 0);
        assert_eq!(offset_of!(SharedTextureInfo, width), 4);
        assert_eq!(offset_of!(SharedTextureInfo, height), 8);
        assert_eq!(offset_of!(SharedTextureInfo, format), 12);
        assert_eq!(offset_of!(SharedTextureInfo, usage), 16);
        assert_eq!(offset_of!(SharedTextureInfo, description), 20);
        assert_eq!(offset_of!(SharedTextureInfo, partner_id), 276);

        let info = SharedTextureInfo::default();
        assert_eq!(info.partner_id, 0);
        assert_eq!(info.format, SPOUT_DEFAULT_DXGI_FORMAT.0 as u32);
    }

    #[test]
    fn sender_names_buffer_roundtrip_and_sentinel() {
        let mut buf = vec![0xAAu8; 4 * SPOUT_MAX_SENDER_NAME_LEN];
        let mut names = BTreeSet::new();
        names.insert("Canto - Stage".to_string());
        names.insert("Canto - Effect FG".to_string());

        write_sender_set_to_buffer(&names, &mut buf, 4);
        // Trailing slot after 2 entries must begin with NUL terminator
        assert_eq!(buf[2 * SPOUT_MAX_SENDER_NAME_LEN], 0);

        let parsed = read_sender_set_from_buffer(&buf, 4);
        assert_eq!(parsed, names);
    }

    #[test]
    fn sender_names_and_framecount_registry_modes() {
        let gpu = GpuContext::new(None).expect("DX11 hardware GPU required");
        let name_disabled = unique_name("FC_Disabled");
        let name_enabled = unique_name("FC_Enabled");
        let name_registry = unique_name("FC_Registry");

        // 1) ForceDisabled: semaphore MUST NOT be created; receiver must ALWAYS see new frames (never freeze)
        {
            let mut sender = SpoutSender::create(
                gpu.device().clone(),
                gpu.context().clone(),
                &name_disabled,
                320,
                240,
                FrameCountPolicy::ForceDisabled,
            )
            .expect("create disabled sender");
            assert!(!sender.is_frame_count_enabled());

            // Verify no dormant `_Count_Semaphore` was created!
            let rx_sync_forced =
                SpoutFrameSync::open_for_receiver(sender.name(), FrameCountPolicy::ForceEnabled);
            assert!(
                !rx_sync_forced.is_frame_count_enabled(),
                "Disabled sender must NOT create a dormant _Count_Semaphore"
            );

            let tex = gpu.create_render_texture(320, 240).unwrap();
            assert!(sender.send_texture(&tex).unwrap());

            let rx_gpu = GpuContext::new(Some(gpu.adapter_info().luid)).unwrap();
            let mut rx = SpoutReceiver::connect(
                rx_gpu.device().clone(),
                rx_gpu.context().clone(),
                sender.name(),
                FrameCountPolicy::ForceEnabled,
            )
            .expect("receiver connect to disabled sender");

            // Even if receiver has framecount enabled, polling twice without new send MUST NOT freeze
            assert!(rx.receive_bgra_bytes().unwrap().is_some());
            assert!(rx.receive_bgra_bytes().unwrap().is_some());
        }
        assert!(!has_shared_info(&name_disabled));

        // 2) ForceEnabled: Wait(0) + Release(2) signaling -> new frame true, repeat poll false, next send true
        {
            let mut sender = SpoutSender::create(
                gpu.device().clone(),
                gpu.context().clone(),
                &name_enabled,
                320,
                240,
                FrameCountPolicy::ForceEnabled,
            )
            .expect("create enabled sender");
            assert!(sender.is_frame_count_enabled());

            let tex = gpu.create_render_texture(320, 240).unwrap();
            assert!(sender.send_texture(&tex).unwrap());
            assert_eq!(sender.frame_count(), 1);

            let rx_gpu = GpuContext::new(Some(gpu.adapter_info().luid)).unwrap();
            let mut rx = SpoutReceiver::connect(
                rx_gpu.device().clone(),
                rx_gpu.context().clone(),
                sender.name(),
                FrameCountPolicy::ForceEnabled,
            )
            .expect("receiver connect to enabled sender");

            // First poll reads frame count 2 (initial 1 + 1 signal) -> Some
            assert!(rx.receive_bgra_bytes().unwrap().is_some());
            // Second poll without a new frame -> None (frame unchanged!)
            assert!(rx.receive_bgra_bytes().unwrap().is_none());
            // Send another frame -> receiver sees Some again!
            assert!(sender.send_texture(&tex).unwrap());
            assert_eq!(sender.frame_count(), 2);
            assert!(rx.receive_bgra_bytes().unwrap().is_some());
        }
        assert!(!has_shared_info(&name_enabled));

        // 3) FromRegistry: matches real HKCU\Software\Leading Edge\Spout\Framecount state
        {
            let expected = super::read_framecount_registry_state() == Some(true);
            let sender = SpoutSender::create(
                gpu.device().clone(),
                gpu.context().clone(),
                &name_registry,
                320,
                256,
                FrameCountPolicy::FromRegistry,
            )
            .expect("create registry-policy sender");
            assert_eq!(sender.is_frame_count_enabled(), expected);
            let info = get_shared_info(sender.name()).expect("SharedTextureInfo exists");
            assert_eq!(info.partner_id, 0);
            assert_eq!(info.width, 320);
            assert_eq!(info.height, 256);
        }
    }

    #[test]
    fn adapter_luid_probe_and_duplicate_name_increment() {
        let adapters = enumerate_gpu_adapters().expect("enumerate hardware GPUs");
        assert!(!adapters.is_empty(), "expected at least one hardware DXGI GPU");
        assert!(adapters[0].is_high_performance_default);
        assert_ne!(adapters[0].luid, 0);

        let gpu = GpuContext::new(Some(adapters[0].luid)).expect("create GpuContext by LUID");
        assert_eq!(gpu.adapter_info().luid, adapters[0].luid);

        let base_name = unique_name("Probe");
        let sender1 = SpoutSender::create(
            gpu.device().clone(),
            gpu.context().clone(),
            &base_name,
            400,
            300,
            FrameCountPolicy::ForceDisabled,
        )
        .unwrap();
        let sender2 = SpoutSender::create(
            gpu.device().clone(),
            gpu.context().clone(),
            &base_name,
            400,
            300,
            FrameCountPolicy::ForceDisabled,
        )
        .unwrap();
        assert_eq!(sender1.name(), base_name);
        assert_eq!(sender2.name(), format!("{base_name}_1"));

        let probed = probe_active_spout_senders(Some(&gpu));
        let found = probed
            .iter()
            .find(|s| s.name == sender1.name())
            .expect("sender1 must appear in active probe");
        assert_eq!(found.compatible_with_active_gpu, Some(true));
        assert_eq!(found.adapter_luid, Some(gpu.adapter_info().luid));
        assert_eq!(found.partner_id, 0);
        assert!(found.probe_error.is_none());

        // On dual-GPU machines (e.g. NVIDIA + Intel Optimus), verify real cross-GPU detection!
        if adapters.len() >= 2 {
            if let Ok(other_gpu) = GpuContext::new(Some(adapters[1].luid)) {
                let cross_probed = probe_active_spout_senders(Some(&other_gpu));
                let cross_hit = cross_probed
                    .iter()
                    .find(|s| s.name == sender1.name())
                    .expect("sender1 must still be discovered from other GPU");
                assert_eq!(cross_hit.compatible_with_active_gpu, Some(false));
                assert_eq!(cross_hit.adapter_luid, Some(adapters[0].luid));
                assert_eq!(cross_hit.adapter_name.as_deref(), Some(adapters[0].name.as_str()));
                assert!(cross_hit.probe_error.is_some());
            }
        }

        drop(sender2);
        drop(sender1);

        let reg = SpoutSenderNamesRegistry::open_or_create().unwrap();
        assert!(!reg.list_senders().iter().any(|n| n == &base_name));
    }

    #[test]
    fn gpu_calibration_post_fx_alpha_flip_and_hot_resize_roundtrip() {
        let sender_gpu = GpuContext::new(None).expect("sender GPU");
        let receiver_gpu =
            GpuContext::new(Some(sender_gpu.adapter_info().luid)).expect("receiver GPU");
        let fx = FxShaderPipeline::new(sender_gpu.device()).expect("compile HLSL shaders");

        let name = unique_name("Roundtrip");
        let w = 640u32;
        let h = 360u32;
        let mut sender = SpoutSender::create(
            sender_gpu.device().clone(),
            sender_gpu.context().clone(),
            &name,
            w,
            h,
            FrameCountPolicy::ForceEnabled,
        )
        .expect("create sender");

        let render_tex = sender_gpu.create_render_texture(w, h).unwrap();

        // 1) Render Straight Alpha calibration frame & verify on independent DX11 Receiver device
        fx.render_calibration(
            sender_gpu.device(),
            sender_gpu.context(),
            &render_tex,
            CalibrationParams {
                alpha_mode: SpoutAlphaMode::Straight,
                flip_y: false,
                gamma: 1.0,
                time_secs: 0.0,
            },
        )
        .unwrap();
        sender.send_texture(&render_tex).unwrap();

        let mut rx = SpoutReceiver::connect(
            receiver_gpu.device().clone(),
            receiver_gpu.context().clone(),
            sender.name(),
            FrameCountPolicy::ForceEnabled,
        )
        .expect("receiver connect");
        assert_eq!(rx.dimensions(), (w, h));

        let px_at = |buf: &[u8], width: u32, x: u32, y: u32| -> [u8; 4] {
            let i = ((y * width + x) * 4) as usize;
            [buf[i], buf[i + 1], buf[i + 2], buf[i + 3]] // B, G, R, A
        };

        let frame_straight = rx.receive_bgra_bytes().unwrap().expect("straight frame");

        // Transparent empty area near (u=0.80, v=0.80) must be pure (0,0,0,0)
        assert_eq!(
            px_at(&frame_straight, w, (w as f32 * 0.80) as u32, (h as f32 * 0.80) as u32),
            [0, 0, 0, 0],
            "background outside markers must be pure transparent"
        );

        // Top-left R / G / B swatches at v=0.095 -> verify BGRA byte order!
        let sw_y = (h as f32 * 0.095) as u32;
        let red = px_at(&frame_straight, w, (w as f32 * 0.085) as u32, sw_y);
        let green = px_at(&frame_straight, w, (w as f32 * 0.135) as u32, sw_y);
        let blue = px_at(&frame_straight, w, (w as f32 * 0.185) as u32, sw_y);
        assert_eq!(red, [0, 0, 255, 255], "BGRA red swatch mismatch");
        assert_eq!(green, [0, 255, 0, 255], "BGRA green swatch mismatch");
        assert_eq!(blue, [255, 0, 0, 255], "BGRA blue swatch mismatch");

        // White alpha gradient midpoint (u=0.50 -> a≈0.5, v=0.23):
        // Straight alpha must preserve RGB ≈ 255 while A ≈ 128!
        let mid_x = w / 2;
        let grad_y = (h as f32 * 0.23) as u32;
        let grad_straight = px_at(&frame_straight, w, mid_x, grad_y);
        assert!(grad_straight[0] >= 250 && grad_straight[1] >= 250 && grad_straight[2] >= 250);
        assert!((grad_straight[3] as i32 - 128).abs() <= 4);

        // 2) Render Premultiplied calibration frame -> midpoint RGB ≈ 128, A ≈ 128!
        fx.render_calibration(
            sender_gpu.device(),
            sender_gpu.context(),
            &render_tex,
            CalibrationParams {
                alpha_mode: SpoutAlphaMode::Premultiplied,
                flip_y: false,
                gamma: 1.0,
                time_secs: 0.0,
            },
        )
        .unwrap();
        sender.send_texture(&render_tex).unwrap();
        let frame_premul = rx.receive_bgra_bytes().unwrap().expect("premul frame");
        let grad_premul = px_at(&frame_premul, w, mid_x, grad_y);
        assert!((grad_premul[0] as i32 - 128).abs() <= 4);
        assert!((grad_premul[1] as i32 - 128).abs() <= 4);
        assert!((grad_premul[2] as i32 - 128).abs() <= 4);
        assert!((grad_premul[3] as i32 - 128).abs() <= 4);

        // 3) Run Post-FX shader to convert that Premultiplied texture back to Straight Alpha + Flip Y!
        let post_tex = sender_gpu.create_render_texture(w, h).unwrap();
        fx.render_post_fx(
            sender_gpu.device(),
            sender_gpu.context(),
            &render_tex,
            &post_tex,
            PostFxParams {
                alpha_mode: SpoutAlphaMode::Straight,
                flip_y: true,
                ..PostFxParams::default()
            },
        )
        .unwrap();
        sender.send_texture(&post_tex).unwrap();
        let frame_post = rx.receive_bgra_bytes().unwrap().expect("post_fx frame");
        // With flip_y=true, v=0.23 moves to v=1.0-0.23=0.77, and Straight unpremul restores RGB≈255!
        let flipped_grad = px_at(&frame_post, w, mid_x, (h as f32 * 0.77) as u32);
        assert!(
            flipped_grad[0] >= 245 && flipped_grad[1] >= 245 && flipped_grad[2] >= 245,
            "flipped_grad={flipped_grad:?} unflipped_pos={:?}",
            px_at(&frame_post, w, mid_x, grad_y)
        );
        assert!((flipped_grad[3] as i32 - 128).abs() <= 5);

        // 4) Hot resize to 9:16 portrait (360x640) -> receiver detects new shareHandle & dimensions!
        let portrait_tex = sender_gpu.create_render_texture(360, 640).unwrap();
        fx.render_calibration(
            sender_gpu.device(),
            sender_gpu.context(),
            &portrait_tex,
            CalibrationParams::default(),
        )
        .unwrap();
        sender.send_texture(&portrait_tex).unwrap();
        assert_eq!(sender.dimensions(), (360, 640));
        assert!(rx.refresh_if_resized().expect("refresh resized"));
        assert_eq!(rx.dimensions(), (360, 640));
        let portrait_bytes = rx.receive_bgra_bytes().unwrap().expect("portrait frame");
        assert_eq!(portrait_bytes.len(), 360 * 640 * 4);
    }

    #[test]
    fn gpu_compositor_porter_duff_src_over_blends_cleanly() {
        let gpu = GpuContext::new(None).unwrap();
        let fx = FxShaderPipeline::new(gpu.device()).unwrap();
        let (w, h) = (320u32, 256u32);

        // Render bottom = Premultiplied Calibration (upright), top = Premultiplied Calibration (flipped Y)
        let bottom = gpu.create_render_texture(w, h).unwrap();
        let top = gpu.create_render_texture(w, h).unwrap();
        let comp = gpu.create_render_texture(w, h).unwrap();
        let out_straight = gpu.create_render_texture(w, h).unwrap();

        fx.render_calibration(
            gpu.device(),
            gpu.context(),
            &bottom,
            CalibrationParams {
                alpha_mode: SpoutAlphaMode::Premultiplied,
                flip_y: false,
                ..CalibrationParams::default()
            },
        )
        .unwrap();
        fx.render_calibration(
            gpu.device(),
            gpu.context(),
            &top,
            CalibrationParams {
                alpha_mode: SpoutAlphaMode::Premultiplied,
                flip_y: true,
                ..CalibrationParams::default()
            },
        )
        .unwrap();
        fx.render_composite(gpu.device(), gpu.context(), &bottom, &top, &comp)
            .unwrap();
        fx.render_post_fx(
            gpu.device(),
            gpu.context(),
            &comp,
            &out_straight,
            PostFxParams {
                alpha_mode: SpoutAlphaMode::Straight,
                ..PostFxParams::default()
            },
        )
        .unwrap();

        let name = unique_name("CompTest");
        let mut sender = SpoutSender::create(
            gpu.device().clone(),
            gpu.context().clone(),
            &name,
            w,
            h,
            FrameCountPolicy::ForceDisabled,
        )
        .unwrap();
        sender.send_texture(&out_straight).unwrap();

        let rx_gpu = GpuContext::new(Some(gpu.adapter_info().luid)).unwrap();
        let mut rx = SpoutReceiver::connect(
            rx_gpu.device().clone(),
            rx_gpu.context().clone(),
            sender.name(),
            FrameCountPolicy::ForceDisabled,
        )
        .unwrap();
        let frame = rx.receive_bgra_bytes().unwrap().expect("composite frame");

        let px = |x: u32, y: u32| -> [u8; 4] {
            let i = ((y * w + x) * 4) as usize;
            [frame[i], frame[i + 1], frame[i + 2], frame[i + 3]]
        };
        // Bottom has G swatch near top-left (x=0.14, y=0.09); top (flipped) has alpha=0 there -> G shines through!
        let g_swatch = px((w as f32 * 0.14) as u32, (h as f32 * 0.09) as u32);
        assert!(g_swatch[1] >= 240 && g_swatch[3] >= 250, "g_swatch={g_swatch:?}");
        // Top (flipped) has G swatch near bottom-left (x=0.14, y=0.91); bottom has alpha=0 there -> top G shines!
        let flipped_g = px((w as f32 * 0.14) as u32, (h as f32 * 0.91) as u32);
        assert!(flipped_g[1] >= 240 && flipped_g[3] >= 250, "flipped_g={flipped_g:?}");
        // Pure empty area (x=0.20, y=0.40) stays alpha=0!
        let empty = px((w as f32 * 0.20) as u32, (h as f32 * 0.40) as u32);
        assert_eq!(empty[3], 0, "empty composite pixel must remain pure alpha=0, got {empty:?}");
    }

    #[test]
    fn gpu_dual_kawase_bloom_and_bass_rgb_split_render_cleanly() {
        let gpu = GpuContext::new(None).unwrap();
        let fx = FxShaderPipeline::new(gpu.device()).unwrap();
        let (w, h) = (320u32, 256u32);

        let src = gpu.create_render_texture(w, h).unwrap();
        let out_plain = gpu.create_render_texture(w, h).unwrap();
        let out_bloom = gpu.create_render_texture(w, h).unwrap();
        let out_chroma = gpu.create_render_texture(w, h).unwrap();
        let mut scratch = BloomScratch::default();

        fx.render_calibration(
            gpu.device(),
            gpu.context(),
            &src,
            CalibrationParams {
                alpha_mode: SpoutAlphaMode::Premultiplied,
                ..CalibrationParams::default()
            },
        )
        .unwrap();

        // 1) Plain Straight output (no bloom, no chroma)
        fx.render_post_fx_ex(
            gpu.device(),
            gpu.context(),
            &src,
            &out_plain,
            PostFxParams::default(),
            0.0,
            0.0,
            Some(&mut scratch),
        )
        .unwrap();

        // 2) Dual-Kawase Bloom (Straight Alpha — must raise alpha smoothly outside bright swatches!)
        fx.render_post_fx_ex(
            gpu.device(),
            gpu.context(),
            &src,
            &out_bloom,
            PostFxParams {
                bloom_intensity: 1.4,
                bloom_threshold: 0.45,
                alpha_mode: SpoutAlphaMode::Straight,
                ..PostFxParams::default()
            },
            0.0,
            0.0,
            Some(&mut scratch),
        )
        .unwrap();

        // 3) Radial Bass RGB Split (strong kick impulse)
        fx.render_post_fx_ex(
            gpu.device(),
            gpu.context(),
            &src,
            &out_chroma,
            PostFxParams {
                bass_chromatic: 1.0,
                alpha_mode: SpoutAlphaMode::Straight,
                ..PostFxParams::default()
            },
            0.95,
            1.0,
            Some(&mut scratch),
        )
        .unwrap();

        let name = unique_name("FxBloomChroma");
        let mut sender = SpoutSender::create(
            gpu.device().clone(),
            gpu.context().clone(),
            &name,
            w,
            h,
            FrameCountPolicy::ForceDisabled,
        )
        .unwrap();
        let rx_gpu = GpuContext::new(Some(gpu.adapter_info().luid)).unwrap();
        let mut rx = SpoutReceiver::connect(
            rx_gpu.device().clone(),
            rx_gpu.context().clone(),
            sender.name(),
            FrameCountPolicy::ForceDisabled,
        )
        .unwrap();

        sender.send_texture(&out_plain).unwrap();
        let b_plain = rx.receive_bgra_bytes().unwrap().unwrap();
        sender.send_texture(&out_bloom).unwrap();
        let b_bloom = rx.receive_bgra_bytes().unwrap().unwrap();
        sender.send_texture(&out_chroma).unwrap();
        let b_chroma = rx.receive_bgra_bytes().unwrap().unwrap();

        let vis = |buf: &[u8]| buf.chunks_exact(4).filter(|p| p[3] >= 4).count();
        assert!(
            vis(&b_bloom) > vis(&b_plain) + 400,
            "Dual-Kawase Bloom must expand luminous glow halos beyond base silhouette (plain={}, bloom={})",
            vis(&b_plain),
            vis(&b_bloom)
        );

        // Verify RGB chromatic separation produced non-neutral colored fringes near the white swatch edge
        let chroma_fringe_px = b_chroma
            .chunks_exact(4)
            .zip(b_plain.chunks_exact(4))
            .filter(|(c, p)| {
                let c_split = c[2].abs_diff(c[0]) > 40 && c[3] > 20;
                let p_neutral = p[2].abs_diff(p[0]) < 15;
                c_split && p_neutral
            })
            .count();
        assert!(
            chroma_fringe_px > 50,
            "Bass RGB Split must create measurable radial R/B channel separation (got {chroma_fringe_px} px)"
        );
    }

    #[test]
    fn gpu_pure_stage_light_all_three_styles_render_transparent_and_distinct() {
        let gpu = GpuContext::new(None).unwrap();
        let fx = FxShaderPipeline::new(gpu.device()).unwrap();
        let (w, h) = (320u32, 256u32);
        let tex = gpu.create_render_texture(w, h).unwrap();

        let name = unique_name("StageLight");
        let mut sender = SpoutSender::create(
            gpu.device().clone(),
            gpu.context().clone(),
            &name,
            w,
            h,
            FrameCountPolicy::ForceDisabled,
        )
        .unwrap();
        let rx_gpu = GpuContext::new(Some(gpu.adapter_info().luid)).unwrap();
        let mut rx = SpoutReceiver::connect(
            rx_gpu.device().clone(),
            rx_gpu.context().clone(),
            sender.name(),
            FrameCountPolicy::ForceDisabled,
        )
        .unwrap();

        let mut snapshots = Vec::new();
        for style in [
            SpoutStageLightStyle::Aurora,
            SpoutStageLightStyle::StageRim,
            SpoutStageLightStyle::PulseWash,
        ] {
            fx.render_stage_light(
                gpu.device(),
                gpu.context(),
                &tex,
                StageLightRenderParams {
                    style,
                    time_secs: 2.5,
                    bass: 0.8,
                    mid: 0.6,
                    vocal: 0.7,
                    treble: 0.75,
                    rms: 0.7,
                    beat_pulse: 0.9,
                    downbeat_pulse: 0.85,
                    ..StageLightRenderParams::default()
                },
            )
            .unwrap();
            sender.send_texture(&tex).unwrap();
            let frame = rx.receive_bgra_bytes().unwrap().unwrap();
            let lit_px = frame
                .chunks_exact(4)
                .filter(|p| p[3] >= 16 && (p[0] > 20 || p[1] > 20 || p[2] > 20))
                .count();
            let soft_trans_px = frame.chunks_exact(4).filter(|p| p[3] < 80).count();
            assert!(lit_px > 4_000, "{style:?} stage light looks blank ({lit_px})");
            assert!(
                soft_trans_px > 2_000,
                "{style:?} stage light must retain translucent/transparent framing ({soft_trans_px})"
            );
            snapshots.push(frame);
        }

        // All 3 lighting modes must be visually distinct from one another
        for (a, b) in [(0, 1), (1, 2), (0, 2)] {
            let diff: usize = snapshots[a]
                .iter()
                .zip(snapshots[b].iter())
                .filter(|(x, y)| x.abs_diff(**y) > 25)
                .count();
            assert!(diff > 10_000, "StageLight modes {a} vs {b} are too similar ({diff})");
        }
    }
}
