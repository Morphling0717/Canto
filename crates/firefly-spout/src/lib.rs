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
    compute_aspect_fit_dst_rect, sanitize_dimensions, sanitize_sender_name, CalibrationParams,
    CompositeEffectLayerMode, CompositeLayoutSet, CompositeLyricAutoPlaneRule, CompositePlane,
    CompositePlaneAssignments, CompositeWidgetPlacement, ExternalSpoutSenderInfo,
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
        let gpu = if !adapters.is_empty() {
            assert!(adapters[0].is_high_performance_default);
            assert_ne!(adapters[0].luid, 0);
            let g = GpuContext::new(Some(adapters[0].luid)).expect("create GpuContext by LUID");
            assert_eq!(g.adapter_info().luid, adapters[0].luid);
            g
        } else {
            // Headless Windows CI runner (WARP software adapter only)
            GpuContext::new(None).expect("create WARP fallback GpuContext")
        };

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

        let vis = |buf: &[u8]| buf.as_chunks::<4>().0.iter().filter(|p| p[3] >= 4).count();
        assert!(
            vis(&b_bloom) > vis(&b_plain) + 400,
            "Dual-Kawase Bloom must expand luminous glow halos beyond base silhouette (plain={}, bloom={})",
            vis(&b_plain),
            vis(&b_bloom)
        );

        // Verify RGB chromatic separation produced non-neutral colored fringes near the white swatch edge
        let chroma_fringe_px = b_chroma
            .as_chunks::<4>()
            .0
            .iter()
            .zip(b_plain.as_chunks::<4>().0.iter())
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
                .as_chunks::<4>()
                .0
                .iter()
                .filter(|p| p[3] >= 16 && (p[0] > 20 || p[1] > 20 || p[2] > 20))
                .count();
            let soft_trans_px = frame
                .as_chunks::<4>()
                .0
                .iter()
                .filter(|p| p[3] < 80)
                .count();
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

    #[test]
    fn hud_atlas_bin_packer_7ch_1080p_and_4k_invariants() {
        use crate::manager::{
            is_split_bg_fg_special_mode, pack_hud_atlas_bins, AtlasPackInput, HUD_ATLAS_GUTTER,
            MAX_HUD_ATLAS_DIM,
        };

        // 1. Default 7-ch 1080p HiDPI HUD widgets MUST pack tightly into 1 bin <= 4096x4096 with >=4px gutter
        let bins_1080 = pack_hud_atlas_bins(
            vec![
                AtlasPackInput { id: "stage_composite".into(), width: 1920, height: 1080 },
                AtlasPackInput { id: "board".into(), width: 960, height: 960 },
                AtlasPackInput { id: "lyrics".into(), width: 1920, height: 480 },
                AtlasPackInput { id: "spectrum".into(), width: 1920, height: 360 },
            ],
            MAX_HUD_ATLAS_DIM,
            HUD_ATLAS_GUTTER,
        );
        assert_eq!(bins_1080.len(), 1, "All 4 1080p HUD widgets must pack into 1 atlas bin");
        let b0 = &bins_1080[0];
        assert!(b0.width <= MAX_HUD_ATLAS_DIM && b0.height <= MAX_HUD_ATLAS_DIM);
        assert_eq!(b0.tiles.len(), 4);
        for (i, a) in b0.tiles.iter().enumerate() {
            assert!(a.x + a.width <= b0.width && a.y + a.height <= b0.height);
            for b in b0.tiles.iter().skip(i + 1) {
                let sep_x = a.x + a.width + HUD_ATLAS_GUTTER <= b.x
                    || b.x + b.width + HUD_ATLAS_GUTTER <= a.x;
                let sep_y = a.y + a.height + HUD_ATLAS_GUTTER <= b.y
                    || b.y + b.height + HUD_ATLAS_GUTTER <= a.y;
                assert!(
                    sep_x || sep_y,
                    "Tiles {} and {} violated {}px safety gutter",
                    a.id,
                    b.id,
                    HUD_ATLAS_GUTTER
                );
            }
        }

        // 2. 4K Stage + HiDPI Board + Lyrics + Spectrum STILL packs into 1 bin <= 4096x4096
        let bins_4k = pack_hud_atlas_bins(
            vec![
                AtlasPackInput { id: "stage_composite".into(), width: 3840, height: 2160 },
                AtlasPackInput { id: "board".into(), width: 960, height: 960 },
                AtlasPackInput { id: "lyrics".into(), width: 1920, height: 480 },
                AtlasPackInput { id: "spectrum".into(), width: 1920, height: 360 },
            ],
            MAX_HUD_ATLAS_DIM,
            HUD_ATLAS_GUTTER,
        );
        assert_eq!(bins_4k.len(), 1);
        assert!(bins_4k[0].width <= MAX_HUD_ATLAS_DIM && bins_4k[0].height <= MAX_HUD_ATLAS_DIM);

        // 3. Dual 4K HUD channels cleanly spill into 2 bins without exceeding 4096x4096
        let bins_dual_4k = pack_hud_atlas_bins(
            vec![
                AtlasPackInput { id: "stage_composite".into(), width: 3840, height: 2160 },
                AtlasPackInput { id: "lyrics".into(), width: 3840, height: 2160 },
            ],
            MAX_HUD_ATLAS_DIM,
            HUD_ATLAS_GUTTER,
        );
        assert_eq!(bins_dual_4k.len(), 2);

        // 4. SplitBgFg special-mode guard accuracy
        assert!(is_split_bg_fg_special_mode("machi"));
        assert!(is_split_bg_fg_special_mode("metaphor"));
        assert!(is_split_bg_fg_special_mode("nebbia"));
        assert!(is_split_bg_fg_special_mode("still"));
        assert!(!is_split_bg_fg_special_mode("classic"));
        assert!(!is_split_bg_fg_special_mode("partita"));
        assert!(!is_split_bg_fg_special_mode("diorama"));
    }

    #[test]
    fn token_bucket_pacer_matches_144hz_165hz_240hz_bresenham_cadence() {
        use crate::webview_capture::TokenBucketPacer;
        use std::time::{Duration, Instant};

        for (monitor_hz, target_fps) in [
            (60.0f64, 60u32),
            (120.0, 60),
            (144.0, 60),
            (165.0, 60),
            (180.0, 60),
            (240.0, 60),
            (144.0, 30),
            (165.0, 120),
        ] {
            let mut pacer = TokenBucketPacer::new();
            let t0 = Instant::now();
            let vsync_s = 1.0 / monitor_hz;
            let total_secs = 5.0;
            let steps = (total_secs * monitor_hz).round() as usize;
            let mut accepted = 0u32;

            for i in 0..steps {
                let now = t0 + Duration::from_secs_f64((i as f64) * vsync_s);
                if pacer.try_consume(now, target_fps) {
                    accepted += 1;
                }
            }
            let actual_fps = (accepted as f64) / total_secs;
            assert!(
                (actual_fps - (target_fps as f64)).abs() <= 0.8,
                "Monitor {monitor_hz}Hz -> target {target_fps}fps produced {actual_fps:.2}fps (expected ~{target_fps})"
            );
        }
    }

    #[test]
    fn atlas_uv_crop_isolation_zero_bleed_under_max_bloom_and_chromatic() {
        use crate::gpu_fx::{GpuRenderTarget, UvCropRect};

        let gpu = GpuContext::new(None).unwrap();
        let fx = FxShaderPipeline::new(gpu.device()).unwrap();

        // Build a 520x256 packed atlas:
        // - Left tile (0..256, 0..256): pure transparent (0,0,0,0)
        // - 4px transparent gutter (256..260)
        // - Right tile (260..516, 0..256): blazing solid white (255,255,255,255)
        let (atlas_w, atlas_h) = (520u32, 256u32);
        let mut pixels = vec![0u8; (atlas_w * atlas_h * 4) as usize];
        for y in 0..256u32 {
            for x in 260..516u32 {
                let off = ((y * atlas_w + x) * 4) as usize;
                pixels[off] = 255;
                pixels[off + 1] = 255;
                pixels[off + 2] = 255;
                pixels[off + 3] = 255;
            }
        }
        let atlas_rt = GpuRenderTarget::new(gpu.device(), atlas_w, atlas_h).unwrap();
        unsafe {
            gpu.context().UpdateSubresource(
                &atlas_rt.tex,
                0,
                None,
                pixels.as_ptr() as *const std::ffi::c_void,
                atlas_w * 4,
                0,
            );
        }

        let name = unique_name("AtlasIsolate");
        let mut sender = SpoutSender::create(
            gpu.device().clone(),
            gpu.context().clone(),
            &name,
            256,
            256,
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

        let mut scratch = BloomScratch::default();
        let extreme_fx = PostFxParams {
            alpha_mode: SpoutAlphaMode::Straight,
            bloom_intensity: 2.0,
            bloom_threshold: 0.05,
            bass_chromatic: 1.0,
            edge_feather: 0.0,
            ..PostFxParams::default()
        };

        // 1. Render LEFT transparent tile directly into shared_rtv under MAX Bloom + MAX Chromatic
        let left_crop = UvCropRect::from_pixels(0, 0, 256, 256, atlas_w, atlas_h);
        sender
            .render_into_shared(256, 256, |_, rtv| {
                fx.render_post_fx_srv_to_rtv(
                    gpu.device(),
                    gpu.context(),
                    &atlas_rt.srv,
                    left_crop,
                    (atlas_w, atlas_h),
                    rtv,
                    (256, 256),
                    extreme_fx,
                    1.0,
                    1.0,
                    Some(&mut scratch),
                )
            })
            .unwrap();

        let left_bytes = rx.receive_bgra_bytes().unwrap().unwrap();
        let leaked_px = left_bytes
            .as_chunks::<4>()
            .0
            .iter()
            .filter(|p| p[0] != 0 || p[1] != 0 || p[2] != 0 || p[3] != 0)
            .count();
        assert_eq!(
            leaked_px, 0,
            "Left atlas tile MUST have 0 leaked pixels from adjacent white tile even at max Bloom+Chromatic (leaked={leaked_px})"
        );

        // 2. Render RIGHT bright tile directly into shared_rtv -> must be solid opaque white!
        let right_crop = UvCropRect::from_pixels(260, 0, 256, 256, atlas_w, atlas_h);
        sender
            .render_into_shared(256, 256, |_, rtv| {
                fx.render_post_fx_srv_to_rtv(
                    gpu.device(),
                    gpu.context(),
                    &atlas_rt.srv,
                    right_crop,
                    (atlas_w, atlas_h),
                    rtv,
                    (256, 256),
                    PostFxParams::default(),
                    0.0,
                    0.0,
                    None,
                )
            })
            .unwrap();
        let right_bytes = rx.receive_bgra_bytes().unwrap().unwrap();
        let bright_px = right_bytes
            .as_chunks::<4>()
            .0
            .iter()
            .filter(|p| p[0] >= 250 && p[1] >= 250 && p[2] >= 250 && p[3] >= 250)
            .count();
        assert_eq!(bright_px, 256 * 256);

        // 3. Test DMA hardware subregion fast-path (`copy_subregion_to_shared`) on RIGHT tile!
        sender
            .copy_subregion_to_shared(&atlas_rt.tex, 260, 0, 256, 256)
            .unwrap();
        let dma_bytes = rx.receive_bgra_bytes().unwrap().unwrap();
        assert_eq!(dma_bytes, right_bytes);

        // 4. Test `clear_transparent()` -> every pixel returns to 0!
        sender.clear_transparent().unwrap();
        let cleared = rx.receive_bgra_bytes().unwrap().unwrap();
        assert!(cleared.iter().all(|&b| b == 0));
    }

    #[test]
    fn fused_multi_composite_postfx_matches_legacy_multipass_bit_exact() {
        use crate::gpu_fx::{GpuRenderTarget, UvCropRect};

        let gpu = GpuContext::new(None).unwrap();
        let fx = FxShaderPipeline::new(gpu.device()).unwrap();
        let (w, h) = (256u32, 256u32);

        let make_layer = |fill: [u8; 4]| -> GpuRenderTarget {
            let rt = GpuRenderTarget::new(gpu.device(), w, h).unwrap();
            let mut buf = vec![0u8; (w * h * 4) as usize];
            for px in buf.as_chunks_mut::<4>().0 {
                px.copy_from_slice(&fill);
            }
            unsafe {
                gpu.context().UpdateSubresource(
                    &rt.tex,
                    0,
                    None,
                    buf.as_ptr() as *const std::ffi::c_void,
                    w * 4,
                    0,
                );
            }
            rt
        };

        // Premultiplied BGRA layers: translucent cyan + translucent amber + translucent magenta
        let l0 = make_layer([120, 100, 20, 140]);
        let l1 = make_layer([30, 90, 128, 128]);
        let l2 = make_layer([100, 20, 110, 110]);

        let params = PostFxParams {
            alpha_mode: SpoutAlphaMode::Straight,
            flip_y: true,
            gamma: 1.15,
            saturation: 1.25,
            brightness: 1.1,
            opacity: 0.9,
            edge_feather: 0.35,
            ..PostFxParams::default()
        };

        // Legacy multi-pass reference: compose(l0, l1) -> t1, compose(t1, l2) -> t2, post_fx(t2) -> ref_tex
        let t1 = gpu.create_render_texture(w, h).unwrap();
        let t2 = gpu.create_render_texture(w, h).unwrap();
        let ref_tex = gpu.create_render_texture(w, h).unwrap();
        fx.render_composite(gpu.device(), gpu.context(), &l0.tex, &l1.tex, &t1)
            .unwrap();
        fx.render_composite(gpu.device(), gpu.context(), &t1, &l2.tex, &t2)
            .unwrap();
        fx.render_post_fx(gpu.device(), gpu.context(), &t2, &ref_tex, params)
            .unwrap();

        let name = unique_name("FusedParity");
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

        sender.send_texture(&ref_tex).unwrap();
        let ref_bytes = rx.receive_bgra_bytes().unwrap().unwrap();

        // New single-pass fused composite + Post-FX rendered directly into `sender.shared_rtv`!
        let full = UvCropRect::full(w, h);
        sender
            .render_into_shared(w, h, |_, rtv| {
                fx.render_multi_composite_post_fx_to_rtv(
                    gpu.context(),
                    &[(&l0.srv, full), (&l1.srv, full), (&l2.srv, full)],
                    rtv,
                    (w, h),
                    params,
                    false,
                )
            })
            .unwrap();
        let fused_bytes = rx.receive_bgra_bytes().unwrap().unwrap();

        let max_diff = ref_bytes
            .iter()
            .zip(fused_bytes.iter())
            .map(|(a, b)| a.abs_diff(*b))
            .max()
            .unwrap_or(0);
        let non_zero_px = fused_bytes
            .as_chunks::<4>()
            .0
            .iter()
            .filter(|p| p[3] > 100 && (p[0] > 40 || p[1] > 40 || p[2] > 40))
            .count();
        assert!(
            non_zero_px > 20_000,
            "Fused composite output must be visibly non-zero (got {non_zero_px})"
        );
        assert!(
            max_diff <= 1,
            "Fused single-pass composite+PostFX must match multi-pass reference within <=1/255 (max_diff={max_diff})"
        );
    }

    #[test]
    fn unity_blend_compat_all_four_shaders_holdout_and_boundary_continuity() {
        use crate::gpu_fx::{GpuRenderTarget, StageLightRenderParams, UvCropRect};

        fn srgb_to_lin(x: f32) -> f32 {
            let x = x.clamp(0.0, 1.0);
            if x <= 0.04045 {
                x / 12.92
            } else {
                ((x + 0.055) / 1.055).powf(2.4)
            }
        }
        fn lin_to_srgb(x: f32) -> f32 {
            let x = x.clamp(0.0, 1.0);
            if x <= 0.0031308 {
                12.92 * x
            } else {
                1.055 * x.powf(1.0 / 2.4) - 0.055
            }
        }
        fn blend_srgb(fg: [u8; 3], a: u8, bg: [u8; 3]) -> [f32; 3] {
            let af = a as f32 / 255.0;
            [0, 1, 2].map(|i| (fg[i] as f32 / 255.0) * af + (bg[i] as f32 / 255.0) * (1.0 - af))
        }
        fn blend_unity_linear(fg_bgra: [u8; 4], bg: [u8; 3]) -> [f32; 3] {
            let af = fg_bgra[3] as f32 / 255.0;
            let fg_rgb = [fg_bgra[2], fg_bgra[1], fg_bgra[0]];
            [0, 1, 2].map(|i| {
                lin_to_srgb(
                    srgb_to_lin(fg_rgb[i] as f32 / 255.0) * af
                        + srgb_to_lin(bg[i] as f32 / 255.0) * (1.0 - af),
                )
            })
        }
        fn max_ch_err_255(a: [f32; 3], b: [f32; 3]) -> f32 {
            [0, 1, 2]
                .into_iter()
                .map(|i| (a[i] - b[i]).abs() * 255.0)
                .fold(0.0_f32, f32::max)
        }

        let gpu = GpuContext::new(None).unwrap();
        let fx = FxShaderPipeline::new(gpu.device()).unwrap();

        // 1. POST_FX_PS_HLSL: pack test swatches (each 8px wide) across a 256x16 premultiplied strip
        // Cases: (label, straight_rgb, alpha_u8)
        let cases: &[(&str, [u8; 3], u8)] = &[
            ("transparent_0", [200, 100, 50], 0),
            ("opaque_white", [255, 255, 255], 255),
            ("opaque_cyan", [56, 189, 247], 255),
            ("opaque_amber", [245, 184, 94], 255),
            ("near_zero_a1", [10, 15, 30], 1),
            ("near_one_a254", [8, 13, 27], 254),
            ("stage_ribbon_center", [3, 2, 2], 230),
            ("stage_ribbon_wing", [4, 2, 2], 138),
            ("board_navy_89", [8, 13, 27], 227),
            ("board_glass_72", [15, 23, 42], 184),
            ("glass_white_sheen_11", [255, 255, 255], 28),
            ("playbill_ivory_95", [246, 240, 227], 242),
            ("playbill_edge_55", [246, 240, 227], 140),
            ("white_aa_50", [255, 255, 255], 128),
            ("drop_shadow_40", [0, 0, 0], 102),
            ("cyan_glow_35", [44, 222, 248], 89),
            ("sakura_pink_40", [244, 114, 182], 102),
        ];

        let (w, h) = (256u32, 16u32);
        let src = GpuRenderTarget::new(gpu.device(), w, h).unwrap();
        let mut src_buf = vec![0u8; (w * h * 4) as usize];
        for (idx, &(_, rgb, a)) in cases.iter().enumerate() {
            let af = a as f32 / 255.0;
            let pr = (rgb[0] as f32 * af).round() as u8;
            let pg = (rgb[1] as f32 * af).round() as u8;
            let pb = (rgb[2] as f32 * af).round() as u8;
            for y in 0..h {
                for x in (idx as u32 * 8)..((idx as u32 + 1) * 8) {
                    let o = ((y * w + x) * 4) as usize;
                    src_buf[o] = pb;
                    src_buf[o + 1] = pg;
                    src_buf[o + 2] = pr;
                    src_buf[o + 3] = a;
                }
            }
        }
        unsafe {
            gpu.context().UpdateSubresource(
                &src.tex,
                0,
                None,
                src_buf.as_ptr() as *const std::ffi::c_void,
                w * 4,
                0,
            );
        }

        let read_mode = |mode: SpoutAlphaMode| -> Vec<u8> {
            let name = unique_name(&format!("UbcPostFx_{}", mode.to_shader_mode()));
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
            let params = PostFxParams {
                alpha_mode: mode,
                ..PostFxParams::default()
            };
            assert!(!params.is_premultiplied_identity() || mode == SpoutAlphaMode::Premultiplied);
            let full = UvCropRect::full(w, h);
            sender
                .render_into_shared(w, h, |_, rtv| {
                    fx.render_post_fx_srv_to_rtv(
                        gpu.device(),
                        gpu.context(),
                        &src.srv,
                        full,
                        (w, h),
                        rtv,
                        (w, h),
                        params,
                        0.0,
                        0.0,
                        None,
                    )
                })
                .unwrap();
            rx.receive_bgra_bytes().unwrap().unwrap()
        };

        let straight_bytes = read_mode(SpoutAlphaMode::Straight);
        let compat_bytes = read_mode(SpoutAlphaMode::UnityBlendCompat);
        let sample_px = |buf: &[u8], idx: usize| -> [u8; 4] {
            let x = idx as u32 * 8 + 4;
            let y = h / 2;
            let o = ((y * w + x) * 4) as usize;
            [buf[o], buf[o + 1], buf[o + 2], buf[o + 3]]
        };

        // Exact transparent & opaque identity checks
        assert_eq!(sample_px(&compat_bytes, 0), [0, 0, 0, 0]);
        for opaque_idx in [1usize, 2, 3] {
            assert_eq!(
                sample_px(&compat_bytes, opaque_idx),
                sample_px(&straight_bytes, opaque_idx),
                "opaque case {} must be bit-identical",
                cases[opaque_idx].0
            );
        }

        // Boundary continuity checks (near a=0 and near a=1)
        let p_a1 = sample_px(&compat_bytes, 4);
        assert!(p_a1[3] <= 6, "near-zero alpha must stay smooth (got {})", p_a1[3]);
        let p_a254 = sample_px(&compat_bytes, 5);
        assert!(
            p_a254[3] >= 253,
            "near-opaque dark alpha must stay smooth (got {})",
            p_a254[3]
        );

        // Subtle 11% white glass sheen must NEVER collapse to alpha=0
        let p_sheen = sample_px(&compat_bytes, 10);
        assert!(
            p_sheen[3] >= 2 && p_sheen[3] <= 6,
            "11% white glass sheen should map to ~3/255 linear alpha (got {:?})",
            p_sheen
        );

        // Holdout backgrounds strictly disjoint from fitting anchors {0.0, 0.5, 1.0}
        let holdout_bgs: &[(&str, [u8; 3])] = &[
            ("dark_navy", [18, 24, 42]),
            ("mid_gray", [128, 128, 128]),
            ("avatar_skin", [230, 195, 175]),
            ("shoost_cyan", [150, 235, 230]),
            ("sat_purple", [130, 60, 210]),
            ("sat_blue", [35, 95, 230]),
        ];

        let mut raw_holdout_sum = 0.0_f32;
        let mut compat_holdout_sum = 0.0_f32;
        let mut holdout_n = 0u32;
        for (idx, &(label, rgb, a)) in cases.iter().enumerate().skip(6) {
            let raw_px = sample_px(&straight_bytes, idx);
            let cmp_px = sample_px(&compat_bytes, idx);
            let mut raw_max = 0.0_f32;
            let mut cmp_max = 0.0_f32;
            for &(_, bg) in holdout_bgs {
                let tgt = blend_srgb(rgb, a, bg);
                let er = max_ch_err_255(tgt, blend_unity_linear(raw_px, bg));
                let ec = max_ch_err_255(tgt, blend_unity_linear(cmp_px, bg));
                raw_max = raw_max.max(er);
                cmp_max = cmp_max.max(ec);
                raw_holdout_sum += er;
                compat_holdout_sum += ec;
                holdout_n += 1;
            }
            // All dark cards & shadows must drop dramatically on Holdout backgrounds
            if matches!(
                label,
                "stage_ribbon_center"
                    | "stage_ribbon_wing"
                    | "board_navy_89"
                    | "board_glass_72"
                    | "drop_shadow_40"
            ) {
                assert!(
                    cmp_max < raw_max * 0.35 && cmp_max < 15.0,
                    "Holdout failure on {label}: raw_max={raw_max:.1}, cmp_max={cmp_max:.1}"
                );
            }
        }
        let raw_avg = raw_holdout_sum / holdout_n as f32;
        let cmp_avg = compat_holdout_sum / holdout_n as f32;
        assert!(
            cmp_avg < raw_avg * 0.55,
            "Holdout average error must drop >45% (raw={raw_avg:.1}, compat={cmp_avg:.1})"
        );

        // 2. MULTI_COMPOSITE_POST_FX_PS_HLSL: verify `composite_only=true` never double-compensates,
        // and `composite_only=false` matches 2-pass `composite_only=true -> render_post_fx(UnityBlendCompat)`!
        let (cw, ch) = (128u32, 128u32);
        let mk_solid = |bgra: [u8; 4]| -> GpuRenderTarget {
            let rt = GpuRenderTarget::new(gpu.device(), cw, ch).unwrap();
            let mut b = vec![0u8; (cw * ch * 4) as usize];
            for px in b.as_chunks_mut::<4>().0 {
                px.copy_from_slice(&bgra);
            }
            unsafe {
                gpu.context().UpdateSubresource(
                    &rt.tex,
                    0,
                    None,
                    b.as_ptr() as *const std::ffi::c_void,
                    cw * 4,
                    0,
                );
            }
            rt
        };
        let l0 = mk_solid([22, 11, 7, 200]); // dark premul card
        let l1 = mk_solid([80, 90, 20, 110]); // translucent glow
        let full_c = UvCropRect::full(cw, ch);

        let comp_a = GpuRenderTarget::new(gpu.device(), cw, ch).unwrap();
        let comp_b = GpuRenderTarget::new(gpu.device(), cw, ch).unwrap();
        fx.render_multi_composite_post_fx_to_rtv(
            gpu.context(),
            &[(&l0.srv, full_c), (&l1.srv, full_c)],
            &comp_a.rtv,
            (cw, ch),
            PostFxParams {
                alpha_mode: SpoutAlphaMode::Straight,
                ..PostFxParams::default()
            },
            true,
        )
        .unwrap();
        fx.render_multi_composite_post_fx_to_rtv(
            gpu.context(),
            &[(&l0.srv, full_c), (&l1.srv, full_c)],
            &comp_b.rtv,
            (cw, ch),
            PostFxParams {
                alpha_mode: SpoutAlphaMode::UnityBlendCompat,
                ..PostFxParams::default()
            },
            true,
        )
        .unwrap();

        let name_mc = unique_name("UbcMultiComp");
        let mut s_mc = SpoutSender::create(
            gpu.device().clone(),
            gpu.context().clone(),
            &name_mc,
            cw,
            ch,
            FrameCountPolicy::ForceDisabled,
        )
        .unwrap();
        let rx_gpu2 = GpuContext::new(Some(gpu.adapter_info().luid)).unwrap();
        let mut rx_mc = SpoutReceiver::connect(
            rx_gpu2.device().clone(),
            rx_gpu2.context().clone(),
            s_mc.name(),
            FrameCountPolicy::ForceDisabled,
        )
        .unwrap();
        s_mc.send_texture(&comp_a.tex).unwrap();
        let comp_only_straight = rx_mc.receive_bgra_bytes().unwrap().unwrap();
        s_mc.send_texture(&comp_b.tex).unwrap();
        let comp_only_compat = rx_mc.receive_bgra_bytes().unwrap().unwrap();
        assert_eq!(
            comp_only_straight, comp_only_compat,
            "composite_only=true must NOT apply UnityBlendCompat prematurely"
        );

        // Compare 2-pass (comp_b -> POST_FX UnityBlendCompat) vs 1-pass fused (composite_only=false)
        let two_pass_tex = gpu.create_render_texture(cw, ch).unwrap();
        let compat_params = PostFxParams {
            alpha_mode: SpoutAlphaMode::UnityBlendCompat,
            ..PostFxParams::default()
        };
        fx.render_post_fx(gpu.device(), gpu.context(), &comp_b.tex, &two_pass_tex, compat_params)
            .unwrap();
        s_mc.send_texture(&two_pass_tex).unwrap();
        let two_pass_bytes = rx_mc.receive_bgra_bytes().unwrap().unwrap();

        s_mc.render_into_shared(cw, ch, |_, rtv| {
            fx.render_multi_composite_post_fx_to_rtv(
                gpu.context(),
                &[(&l0.srv, full_c), (&l1.srv, full_c)],
                rtv,
                (cw, ch),
                compat_params,
                false,
            )
        })
        .unwrap();
        let fused_compat_bytes = rx_mc.receive_bgra_bytes().unwrap().unwrap();
        let fused_max_diff = two_pass_bytes
            .iter()
            .zip(fused_compat_bytes.iter())
            .map(|(a, b)| a.abs_diff(*b))
            .max()
            .unwrap_or(0);
        assert!(
            fused_max_diff <= 1,
            "Fused UnityBlendCompat must match 2-pass within <=1/255 (got {fused_max_diff})"
        );

        // 3. CALIBRATION_PS_HLSL: opaque RGBW swatches bit-identical; gradient strip smoothly compensated
        let cal_s = gpu.create_render_texture(256, 256).unwrap();
        let cal_c = gpu.create_render_texture(256, 256).unwrap();
        fx.render_calibration(
            gpu.device(),
            gpu.context(),
            &cal_s,
            CalibrationParams {
                alpha_mode: SpoutAlphaMode::Straight,
                ..CalibrationParams::default()
            },
        )
        .unwrap();
        fx.render_calibration(
            gpu.device(),
            gpu.context(),
            &cal_c,
            CalibrationParams {
                alpha_mode: SpoutAlphaMode::UnityBlendCompat,
                ..CalibrationParams::default()
            },
        )
        .unwrap();
        let name_cal = unique_name("UbcCal");
        let mut s_cal = SpoutSender::create(
            gpu.device().clone(),
            gpu.context().clone(),
            &name_cal,
            256,
            256,
            FrameCountPolicy::ForceDisabled,
        )
        .unwrap();
        let mut rx_cal = SpoutReceiver::connect(
            rx_gpu2.device().clone(),
            rx_gpu2.context().clone(),
            s_cal.name(),
            FrameCountPolicy::ForceDisabled,
        )
        .unwrap();
        s_cal.send_texture(&cal_s).unwrap();
        let cal_s_bytes = rx_cal.receive_bgra_bytes().unwrap().unwrap();
        s_cal.send_texture(&cal_c).unwrap();
        let cal_c_bytes = rx_cal.receive_bgra_bytes().unwrap().unwrap();
        // Top-left opaque red swatch (uv.x=0.08 -> x=20, uv.y=0.09 -> y=23) must be bit-identical
        let o_red = ((23 * 256 + 20) * 4) as usize;
        assert_eq!(&cal_s_bytes[o_red..o_red + 4], &cal_c_bytes[o_red..o_red + 4]);
        // Upper-mid white alpha gradient at 50% (uv.x=0.50 -> x=128, uv.y=0.23 -> y=59):
        // Straight a~128 -> UnityBlendCompat white a~57 (much lower to counter Linear bloom on dark bg)
        let o_grad = ((59 * 256 + 128) * 4) as usize;
        assert!(
            cal_c_bytes[o_grad + 3] < cal_s_bytes[o_grad + 3] - 40,
            "Calibration white 50% gradient alpha should drop for Unity Linear (s={}, c={})",
            cal_s_bytes[o_grad + 3],
            cal_c_bytes[o_grad + 3]
        );

        // 4. STAGE_LIGHT_PS_HLSL: all 3 styles render cleanly with UnityBlendCompat
        let sl_rt = GpuRenderTarget::new(gpu.device(), 256, 256).unwrap();
        for style in [
            SpoutStageLightStyle::Aurora,
            SpoutStageLightStyle::StageRim,
            SpoutStageLightStyle::PulseWash,
        ] {
            fx.render_stage_light_to_rtv(
                gpu.context(),
                &sl_rt.rtv,
                256,
                256,
                StageLightRenderParams {
                    style,
                    time_secs: 1.5,
                    palette: [[0.22, 0.74, 0.97], [0.96, 0.72, 0.37], [0.96, 0.45, 0.71]],
                    bass: 0.7,
                    mid: 0.5,
                    vocal: 0.6,
                    treble: 0.5,
                    rms: 0.6,
                    beat_pulse: 0.8,
                    downbeat_pulse: 0.5,
                    fx: compat_params,
                },
            )
            .unwrap();
            s_cal.send_texture(&sl_rt.tex).unwrap();
            let sl_bytes = rx_cal.receive_bgra_bytes().unwrap().unwrap();
            let lit = sl_bytes
                .as_chunks::<4>()
                .0
                .iter()
                .filter(|p| p[3] > 20)
                .count();
            assert!(lit > 1000, "StageLight {style:?} UnityBlendCompat must emit visible light");
        }
    }

    #[test]
    fn unity_blend_compat_1080p_gpu_timing_overhead_is_negligible() {
        use crate::gpu_fx::{GpuRenderTarget, UvCropRect};
        use crate::protocol::{create_gpu_event_query, wait_gpu_event_query};
        use std::time::Instant;

        let gpu = GpuContext::new(None).unwrap();
        let fx = FxShaderPipeline::new(gpu.device()).unwrap();
        let (w, h) = (1920u32, 1080u32);
        let src = GpuRenderTarget::new(gpu.device(), w, h).unwrap();
        let dst = GpuRenderTarget::new(gpu.device(), w, h).unwrap();
        let q = create_gpu_event_query(gpu.device()).unwrap();

        // Fill with semi-transparent dark navy so UnityBlendCompat exercises the full regression path
        let mut buf = vec![0u8; (w * h * 4) as usize];
        for px in buf.as_chunks_mut::<4>().0 {
            px.copy_from_slice(&[24, 12, 7, 227]);
        }
        unsafe {
            gpu.context().UpdateSubresource(
                &src.tex,
                0,
                None,
                buf.as_ptr() as *const std::ffi::c_void,
                w * 4,
                0,
            );
        }

        let full = UvCropRect::full(w, h);
        let bench = |mode: SpoutAlphaMode| -> f64 {
            let params = PostFxParams {
                alpha_mode: mode,
                ..PostFxParams::default()
            };
            // Warmup 10 frames
            for _ in 0..10 {
                fx.render_post_fx_srv_to_rtv(
                    gpu.device(),
                    gpu.context(),
                    &src.srv,
                    full,
                    (w, h),
                    &dst.rtv,
                    (w, h),
                    params,
                    0.0,
                    0.0,
                    None,
                )
                .unwrap();
            }
            unsafe {
                gpu.context().End(&q);
                gpu.context().Flush();
            }
            assert!(wait_gpu_event_query(gpu.context(), &q));

            let batches = 12u32;
            let per_batch = 10u32;
            let t0 = Instant::now();
            for _ in 0..batches {
                for _ in 0..per_batch {
                    fx.render_post_fx_srv_to_rtv(
                        gpu.device(),
                        gpu.context(),
                        &src.srv,
                        full,
                        (w, h),
                        &dst.rtv,
                        (w, h),
                        params,
                        0.0,
                        0.0,
                        None,
                    )
                    .unwrap();
                }
                unsafe {
                    gpu.context().End(&q);
                    gpu.context().Flush();
                }
                assert!(wait_gpu_event_query(gpu.context(), &q));
            }
            t0.elapsed().as_secs_f64() * 1000.0 / ((batches * per_batch) as f64)
        };

        let is_software_warp = gpu.adapter_info().vendor_id == 0x1414;
        if is_software_warp {
            // On headless CI VMs running Microsoft Basic Render Driver (WARP), execute a single
            // functional render check rather than a sub-millisecond hardware GPU benchmark.
            let params = PostFxParams {
                alpha_mode: SpoutAlphaMode::UnityBlendCompat,
                ..PostFxParams::default()
            };
            fx.render_post_fx_srv_to_rtv(
                gpu.device(),
                gpu.context(),
                &src.srv,
                full,
                (w, h),
                &dst.rtv,
                (w, h),
                params,
                0.0,
                0.0,
                None,
            )
            .unwrap();
            unsafe {
                gpu.context().End(&q);
                gpu.context().Flush();
            }
            assert!(wait_gpu_event_query(gpu.context(), &q));
            return;
        }

        let straight_ms = bench(SpoutAlphaMode::Straight);
        let compat_ms = bench(SpoutAlphaMode::UnityBlendCompat);
        let delta_ms = compat_ms - straight_ms;
        eprintln!(
            "[GPU 1080p PostFX Timing] Straight={straight_ms:.4}ms/frame, UnityBlendCompat={compat_ms:.4}ms/frame, delta={delta_ms:+.4}ms/frame"
        );
        // Must remain well under 1.0ms/frame on 1080p hardware GPU
        assert!(
            compat_ms < 2.0 && delta_ms < 0.75,
            "1080p UnityBlendCompat overhead too high: straight={straight_ms:.4}ms, compat={compat_ms:.4}ms"
        );
    }

    #[test]
    fn five_slot_composite_dst_rect_opacity_and_stage_light_above_opaque_bg() {
        use super::gpu_fx::{CompositeLayerInput, GpuRenderTarget, UvCropRect};
        use super::types::{compute_aspect_fit_dst_rect, CompositeWidgetPlacement};

        // 1. Verify aspect-preserving PiP & fullscreen dst_rect math across 16:9, 9:16, 1:1, 21:9
        let pip_p = CompositeWidgetPlacement::new(0.75, 0.25, 1.0, 0.9, 10);
        for (cw, ch) in [(1920u32, 1080u32), (1080, 1920), (1080, 1080), (3440, 1440)] {
            let r_pip = compute_aspect_fit_dst_rect(cw, ch, 1920, 1080, &pip_p, false, true);
            assert!(r_pip[0] >= -1e-4 && r_pip[0] + r_pip[2] <= 1.0 + 1e-4);
            assert!(r_pip[1] >= -1e-4 && r_pip[1] + r_pip[3] <= 1.0 + 1e-4);
            let px_aspect = (r_pip[2] * cw as f32) / (r_pip[3] * ch as f32);
            assert!(
                (px_aspect - (16.0 / 9.0)).abs() < 0.02,
                "PiP on {cw}x{ch} distorted 16:9 ratio to {px_aspect:.3}"
            );

            let r_full = compute_aspect_fit_dst_rect(cw, ch, 1920, 1080, &pip_p, true, true);
            let full_aspect = (r_full[2] * cw as f32) / (r_full[3] * ch as f32);
            assert!(
                (full_aspect - (16.0 / 9.0)).abs() < 0.02,
                "Fullscreen on {cw}x{ch} distorted 16:9 ratio to {full_aspect:.3}"
            );
        }

        // 2. Real D3D11 5-slot shader test:
        //    Layer0: dark opaque Effect BG (full)
        //    Layer1: bright premultiplied Stage Light (ABOVE opaque BG -> must illuminate pixels!)
        //    Layer2: transparent Effect FG (empty outside top-left)
        //    Layer3: solid red PiP Video inside [0.5, 0.5, 0.5, 0.5] at 0.5 opacity
        //    Layer4: solid blue HUD badge inside [0.0, 0.0, 0.25, 0.25] at 1.0 opacity
        let gpu = GpuContext::new(None).expect("GpuContext");
        let fx = FxShaderPipeline::new(gpu.device()).expect("FxShaderPipeline");
        let (w, h) = (128u32, 128u32);
        let mk_solid = |bgra: [u8; 4]| -> GpuRenderTarget {
            let rt = GpuRenderTarget::new(gpu.device(), w, h).unwrap();
            let mut b = vec![0u8; (w * h * 4) as usize];
            for px in b.as_chunks_mut::<4>().0 {
                px.copy_from_slice(&bgra);
            }
            unsafe {
                gpu.context().UpdateSubresource(
                    &rt.tex,
                    0,
                    None,
                    b.as_ptr() as *const std::ffi::c_void,
                    w * 4,
                    0,
                );
            }
            rt
        };

        let bg_opaque = mk_solid([20, 20, 20, 255]); // opaque dark BG
        let sl_rt = GpuRenderTarget::new(gpu.device(), w, h).unwrap();
        fx.render_stage_light_to_rtv(
            gpu.context(),
            &sl_rt.rtv,
            w,
            h,
            StageLightRenderParams {
                style: SpoutStageLightStyle::PulseWash,
                time_secs: 0.4,
                palette: [[1.0, 0.85, 0.2], [0.2, 0.9, 1.0], [1.0, 0.3, 0.7]],
                bass: 0.9,
                mid: 0.8,
                vocal: 0.9,
                treble: 0.8,
                rms: 0.9,
                beat_pulse: 1.0,
                downbeat_pulse: 1.0,
                fx: PostFxParams {
                    alpha_mode: SpoutAlphaMode::Premultiplied,
                    ..PostFxParams::default()
                },
            },
        )
        .unwrap();
        let fg_empty = mk_solid([0, 0, 0, 0]);
        let pip_red = mk_solid([0, 0, 240, 255]); // solid red in BGRA
        let hud_blue = mk_solid([240, 0, 0, 255]); // solid blue in BGRA
        let full = UvCropRect::full(w, h);

        let name = unique_name("FiveSlotDstRect");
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

        let layers = [
            CompositeLayerInput::full(&bg_opaque.srv, full),
            CompositeLayerInput::full(&sl_rt.srv, full),
            CompositeLayerInput::full(&fg_empty.srv, full),
            CompositeLayerInput {
                srv: &pip_red.srv,
                src_crop: full,
                dst_rect: [0.5, 0.5, 0.5, 0.5],
                opacity: 0.5,
            },
            CompositeLayerInput {
                srv: &hud_blue.srv,
                src_crop: full,
                dst_rect: [0.0, 0.0, 0.25, 0.25],
                opacity: 1.0,
            },
        ];

        sender
            .render_into_shared(w, h, |_, rtv| {
                fx.render_multi_composite_layers_to_rtv(
                    gpu.context(),
                    &layers,
                    rtv,
                    (w, h),
                    PostFxParams {
                        alpha_mode: SpoutAlphaMode::Straight,
                        ..PostFxParams::default()
                    },
                    false,
                )
            })
            .unwrap();

        let bytes = rx.receive_bgra_bytes().unwrap().unwrap();
        let px_at = |x: u32, y: u32| -> [u8; 4] {
            let idx = ((y * w + x) * 4) as usize;
            [bytes[idx], bytes[idx + 1], bytes[idx + 2], bytes[idx + 3]]
        };

        // Top-left (16,16): inside HUD blue dst_rect -> solid blue (BGRA: B≈240, R≈0, A=255)
        let tl = px_at(16, 16);
        assert!(tl[0] >= 230 && tl[2] <= 10 && tl[3] == 255, "HUD Layer4 failed: {tl:?}");

        // Center (64,64): Stage Light ABOVE opaque dark BG -> noticeably brighter than raw [20,20,20]!
        let mid = px_at(64, 56);
        assert!(
            mid[0].max(mid[1]).max(mid[2]) > 45,
            "Stage Light composited ABOVE opaque Effect BG must visibly illuminate pixels, got {mid:?}"
        );

        // Bottom-right (96,96): inside red PiP rect at 0.5 opacity -> strong red contribution (R >= 115)
        let br = px_at(96, 96);
        assert!(br[2] >= 115 && br[3] == 255, "PiP Video Layer3 dst_rect failed: {br:?}");

        // Top-right (96,16): OUTSIDE both HUD blue and PiP red -> no red PiP smear!
        let tr = px_at(96, 16);
        assert!(tr[2] < br[2].saturating_sub(50), "PiP leaked outside dst_rect: tr={tr:?} vs br={br:?}");
    }

    /// P1 shader regression test:
    /// 1. Lowering `STAGE_LIGHT_PS_HLSL` opacity (`1.0 -> 0.25`) must smoothly reduce alpha without
    ///    blowing out RGB to clipped white (previously `light_rgb / (light_a * opacity)` caused 4x overexposure).
    /// 2. `POST_FX_PS_HLSL` in `Premultiplied` mode with active Bloom must preserve glow luminance
    ///    and hue instead of clamping 35% of bright glow energy.
    #[test]
    fn stage_light_low_opacity_never_blows_out_and_premul_bloom_preserves_glow() {
        use super::gpu_fx::{BloomScratch, GpuRenderTarget, StageLightRenderParams, UvCropRect};

        let gpu = GpuContext::new(None).expect("GpuContext");
        let rx_gpu = GpuContext::new(Some(gpu.adapter_info().luid)).expect("rx GpuContext");
        let fx = FxShaderPipeline::new(gpu.device()).expect("FxShaderPipeline");
        // Use 256x256 (matching `sanitize_dimensions` minimum width 256) so sender/receiver stride == w*4
        let (w, h) = (256u32, 256u32);

        let name_hi = unique_name("SL_Hi");
        let mut sender_hi = SpoutSender::create(
            gpu.device().clone(),
            gpu.context().clone(),
            &name_hi,
            w,
            h,
            FrameCountPolicy::ForceDisabled,
        )
        .unwrap();
        let mut rx_hi = SpoutReceiver::connect(
            rx_gpu.device().clone(),
            rx_gpu.context().clone(),
            sender_hi.name(),
            FrameCountPolicy::ForceDisabled,
        )
        .unwrap();

        let name_lo = unique_name("SL_Lo");
        let mut sender_lo = SpoutSender::create(
            gpu.device().clone(),
            gpu.context().clone(),
            &name_lo,
            w,
            h,
            FrameCountPolicy::ForceDisabled,
        )
        .unwrap();
        let mut rx_lo = SpoutReceiver::connect(
            rx_gpu.device().clone(),
            rx_gpu.context().clone(),
            sender_lo.name(),
            FrameCountPolicy::ForceDisabled,
        )
        .unwrap();

        let base_sl = StageLightRenderParams {
            style: SpoutStageLightStyle::Aurora,
            time_secs: 1.25,
            palette: [[0.85, 0.35, 0.15], [0.15, 0.55, 0.90], [0.70, 0.25, 0.85]],
            bass: 0.7,
            mid: 0.5,
            vocal: 0.6,
            treble: 0.4,
            rms: 0.5,
            beat_pulse: 0.6,
            downbeat_pulse: 0.4,
            fx: PostFxParams {
                opacity: 1.0,
                alpha_mode: SpoutAlphaMode::Straight,
                ..PostFxParams::default()
            },
        };
        sender_hi
            .render_into_shared(w, h, |_, rtv| {
                fx.render_stage_light_to_rtv(gpu.context(), rtv, w, h, base_sl)
            })
            .unwrap();

        let mut low_sl = base_sl;
        low_sl.fx.opacity = 0.25;
        sender_lo
            .render_into_shared(w, h, |_, rtv| {
                fx.render_stage_light_to_rtv(gpu.context(), rtv, w, h, low_sl)
            })
            .unwrap();

        let b_hi = rx_hi.receive_bgra_bytes().unwrap().unwrap();
        let b_lo = rx_lo.receive_bgra_bytes().unwrap().unwrap();

        let mut checked = 0usize;
        for (p_hi, p_lo) in b_hi
            .as_chunks::<4>()
            .0
            .iter()
            .zip(b_lo.as_chunks::<4>().0.iter())
        {
            if p_hi[3] >= 60 {
                checked += 1;
                // Alpha must scale down ~0.25x
                assert!(
                    p_lo[3] <= (p_hi[3] / 2).max(16),
                    "Low-opacity Stage Light alpha did not dim: hi={p_hi:?}, lo={p_lo:?}"
                );
                // Straight RGB must stay close to hi RGB — NEVER blown out +100 toward 255 white!
                for ch in 0..3 {
                    assert!(
                        p_lo[ch] <= p_hi[ch].saturating_add(16),
                        "Low-opacity Stage Light blew out channel {ch}: hi={p_hi:?}, lo={p_lo:?}"
                    );
                }
            }
        }
        assert!(checked > 200, "Expected sufficient lit Stage Light pixels, got {checked}");

        // 2. Premultiplied Post-FX Bloom preservation check on a bright amber square over transparent canvas
        let src = GpuRenderTarget::new(gpu.device(), w, h).unwrap();
        let mut src_bytes = vec![0u8; (w * h * 4) as usize];
        for y in 96..160 {
            for x in 96..160 {
                let idx = ((y * w + x) * 4) as usize;
                // BGRA premultiplied bright gold (B=60, G=190, R=255, A=255)
                src_bytes[idx..idx + 4].copy_from_slice(&[60, 190, 255, 255]);
            }
        }
        unsafe {
            gpu.context().UpdateSubresource(
                &src.tex,
                0,
                None,
                src_bytes.as_ptr() as *const std::ffi::c_void,
                w * 4,
                0,
            );
        }
        let mut scratch = BloomScratch::default();
        let name_bloom = unique_name("PremulBloom");
        let mut sender_bloom = SpoutSender::create(
            gpu.device().clone(),
            gpu.context().clone(),
            &name_bloom,
            w,
            h,
            FrameCountPolicy::ForceDisabled,
        )
        .unwrap();
        let mut rx_bloom = SpoutReceiver::connect(
            rx_gpu.device().clone(),
            rx_gpu.context().clone(),
            sender_bloom.name(),
            FrameCountPolicy::ForceDisabled,
        )
        .unwrap();
        let full = UvCropRect::full(w, h);
        sender_bloom
            .render_into_shared(w, h, |_, rtv| {
                fx.render_post_fx_srv_to_rtv(
                    gpu.device(),
                    gpu.context(),
                    &src.srv,
                    full,
                    (w, h),
                    rtv,
                    (w, h),
                    PostFxParams {
                        alpha_mode: SpoutAlphaMode::Premultiplied,
                        bloom_intensity: 1.6,
                        bloom_threshold: 0.40,
                        ..PostFxParams::default()
                    },
                    0.0,
                    0.0,
                    Some(&mut scratch),
                )
            })
            .unwrap();
        let bb = rx_bloom.receive_bgra_bytes().unwrap().unwrap();
        let px_b = |x: u32, y: u32| -> [u8; 4] {
            let idx = ((y * w + x) * 4) as usize;
            [bb[idx], bb[idx + 1], bb[idx + 2], bb[idx + 3]]
        };
        // Center pixel inside the square must remain solid bright gold
        let core = px_b(128, 128);
        assert!(core[2] == 255 && core[3] == 255, "Core square corrupted: {core:?}");
        // Halo pixel immediately outside the 96..160 square (x=94, y=128): src alpha == 0,
        // so ALL radiance comes from Dual-Kawase Bloom. Under the fixed shader, premultiplied R
        // preserves 100% of glow intensity while alpha stays at 0.65 * glow_peak (R > alpha!).
        let halo = px_b(94, 128);
        assert!(
            halo[2] > 40 && halo[2] > halo[0],
            "Expected warm golden bloom halo in Premultiplied mode at (94,128), got BGRA={halo:?}"
        );
        assert!(
            halo[2] > halo[3] + 15,
            "Premultiplied bloom halo RGB must preserve full radiance (> 0.65x alpha), got BGRA={halo:?}"
        );
    }
}
