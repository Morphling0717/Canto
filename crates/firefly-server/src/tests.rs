use crate::auth::{CONTROL_TOKEN_HEADER, FOCUS_TOKEN_HEADER, REDACTED_OBS_PASSWORD};
use crate::{build_router, build_router_with_auth, playercap, ServerAuthState};
use firefly_core::config::AppConfig;
use firefly_core::FireflyEngine;
use futures_util::{SinkExt, StreamExt};
use std::net::SocketAddr;
use std::sync::Arc;
use tokio_tungstenite::connect_async;

async fn spawn_test_server(
    engine: Arc<FireflyEngine>,
    dist_dir: Option<std::path::PathBuf>,
) -> (SocketAddr, ServerAuthState, tokio::task::JoinHandle<()>) {
    let auth = ServerAuthState::generate();
    let pc_rt = playercap::PlayerCapRuntime::new(Arc::clone(&engine));
    let app = build_router_with_auth(engine, dist_dir, pc_rt, auth.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind ephemeral port");
    let addr = listener.local_addr().unwrap();
    let handle = tokio::spawn(async move {
        let _ = axum::serve(
            listener,
            app.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .await;
    });
    (addr, auth, handle)
}

#[tokio::test]
async fn stress_ws_spectrum_concurrent_clients_danmaku_burst_and_ssrf_guard() {
    let tmp_dir = std::env::temp_dir().join(format!(
        "firefly_server_stress_{}",
        uuid::Uuid::new_v4().simple()
    ));
    let engine =
        FireflyEngine::new_without_capture(Some(tmp_dir.clone())).expect("init temp engine");
    let (addr, _auth, server_task) = spawn_test_server(Arc::clone(&engine), None).await;

    let base_http = format!("http://{addr}");
    let ws_spec_url = format!("ws://{addr}/ws/spectrum");
    let ws_evt_url = format!("ws://{addr}/ws");
    let http = reqwest::Client::new();

    // 1. Concurrent /ws/spectrum stress: 12 simultaneous subscribers + live PCM injection
    let mut ws_clients = Vec::new();
    for _ in 0..12 {
        let (mut ws, _) = connect_async(&ws_spec_url)
            .await
            .expect("connect /ws/spectrum");
        let first = tokio::time::timeout(std::time::Duration::from_secs(2), ws.next())
            .await
            .expect("initial frame timeout")
            .expect("initial frame some")
            .expect("initial frame ok");
        assert!(first.is_text());
        ws_clients.push(ws);
    }

    tokio::time::sleep(std::time::Duration::from_millis(40)).await;
    assert_eq!(engine.spectrum.subscriber_count(), 12);

    let sr = 48_000u32;
    let mut pcm = Vec::with_capacity(2048);
    for i in 0..1024 {
        let t = i as f32 / sr as f32;
        let s = 0.25 * (std::f32::consts::TAU * 440.0 * t).sin()
            + 0.15 * (std::f32::consts::TAU * 1800.0 * t).sin();
        pcm.push(s);
        pcm.push(s);
    }
    for _ in 0..6 {
        engine.spectrum.push_pcm(sr, 2, &pcm);
        tokio::time::sleep(std::time::Duration::from_millis(35)).await;
    }

    for ws in &mut ws_clients {
        let mut got_active = false;
        for _ in 0..8 {
            if let Ok(Some(Ok(tokio_tungstenite::tungstenite::Message::Text(txt)))) =
                tokio::time::timeout(std::time::Duration::from_millis(400), ws.next()).await
            {
                let parsed: firefly_audiocap::SpectrumFrame =
                    serde_json::from_str(&txt).expect("valid spectrum json");
                if parsed.active && parsed.rms > 0 {
                    got_active = true;
                    break;
                }
            }
        }
        assert!(
            got_active,
            "every /ws/spectrum subscriber must receive live active frames"
        );
    }

    for mut ws in ws_clients {
        let _ = ws.close(None).await;
    }
    let mut cleaned = false;
    for _ in 0..25 {
        if engine.spectrum.subscriber_count() == 0 {
            cleaned = true;
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(30)).await;
    }
    assert!(
        cleaned,
        "all 12 /ws/spectrum subscribers should decrement cleanly to 0, got {}",
        engine.spectrum.subscriber_count()
    );

    // 2. Concurrent /ws events + 60 rapid engine danmaku + 25 concurrent /api/snapshot burst
    let (mut ev_ws, _) = connect_async(&ws_evt_url).await.expect("connect /ws");
    let init_ev = tokio::time::timeout(std::time::Duration::from_secs(2), ev_ws.next())
        .await
        .expect("init ws event")
        .expect("some")
        .expect("ok");
    assert!(init_ev.is_text());

    let mut tasks = Vec::new();
    for i in 0..60 {
        let eng = Arc::clone(&engine);
        tasks.push(tokio::spawn(async move {
            eng.inject_mock_danmaku(
                format!("压测观众{i}"),
                false,
                0,
                format!("普通弹幕消息 #{i}"),
            );
        }));
    }
    for _ in 0..25 {
        let c = http.clone();
        let u = format!("{base_http}/api/snapshot");
        tasks.push(tokio::spawn(async move {
            let res = c.get(u).send().await.expect("snapshot req");
            assert_eq!(res.status(), reqwest::StatusCode::OK);
        }));
    }
    for t in tasks {
        t.await.unwrap();
    }
    tokio::time::sleep(std::time::Duration::from_millis(120)).await;
    let snap = engine.snapshot();
    assert!(
        snap.recent_danmaku.len() <= 200 && snap.recent_danmaku.len() >= 60,
        "danmaku ring should remain bounded and preserve burst (len={})",
        snap.recent_danmaku.len()
    );
    let _ = ev_ws.close(None).await;

    // 3. Concurrent /proxy/image SSRF attack blast (100% blocked!)
    let ssrf_targets = [
        "http://127.0.0.1:29580/api/snapshot",
        "http://localhost:29580/api/snapshot",
        "http://169.254.169.254/latest/meta-data/",
        "http://10.0.0.1/secret.png",
        "http://192.168.1.1/admin.png",
        "http://172.16.0.1/internal.png",
        "http://[::1]:29580/api/snapshot",
        "http://[::ffff:127.0.0.1]/x.png",
        "http://0.0.0.0/x.png",
        "file:///C:/Windows/win.ini",
        "ftp://example.com/a.png",
        "javascript:alert(1)",
    ];
    for target in ssrf_targets {
        let res = http
            .get(format!("{base_http}/proxy/image"))
            .query(&[("url", target)])
            .send()
            .await
            .expect("ssrf probe req");
        assert!(
            res.status() == reqwest::StatusCode::FORBIDDEN
                || res.status() == reqwest::StatusCode::BAD_REQUEST,
            "SSRF target {target} must be rejected with 400/403, got {}",
            res.status()
        );
    }

    server_task.abort();
    let _ = std::fs::remove_dir_all(&tmp_dir);
}

#[tokio::test]
async fn server_enforces_three_tier_auth_host_sanitization_and_ws_isolation() {
    let tmp_dir = std::env::temp_dir().join(format!(
        "firefly_server_sec_{}",
        uuid::Uuid::new_v4().simple()
    ));
    let engine =
        FireflyEngine::new_without_capture(Some(tmp_dir.clone())).expect("init temp engine");
    let mut cfg = engine.snapshot().config;
    cfg.obs_ws.password = "super_secret_obs_pw_123".into();
    cfg.obs_ws.host = "192.168.1.99".into();
    cfg.mpv_path = r"C:\Tools\mpv.exe".into();
    cfg.local_music_dirs = vec![r"C:\Users\Streamer\Music".into()];
    cfg.textinfo.output_dir = r"C:\Users\Streamer\ObsText".into();
    cfg.volume = 0.72;
    engine.update_config(cfg).unwrap();

    let (addr, auth, server_task) = spawn_test_server(Arc::clone(&engine), None).await;
    let base_http = format!("http://{addr}");
    let http = reqwest::Client::new();

    // 1. Tier 0 /api/snapshot redacts OBS password AND strips host paths / host metadata
    let snap_res: serde_json::Value = http
        .get(format!("{base_http}/api/snapshot"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(
        snap_res["config"]["obs_ws"]["password"].as_str(),
        Some(REDACTED_OBS_PASSWORD)
    );
    assert_eq!(snap_res["config"]["obs_ws"]["host"].as_str(), Some(""));
    assert_eq!(snap_res["config"]["mpv_path"].as_str(), Some(""));
    assert_eq!(
        snap_res["config"]["local_music_dirs"].as_array().map(|a| a.len()),
        Some(0)
    );
    assert_eq!(
        snap_res["config"]["textinfo"]["output_dir"].as_str(),
        Some("")
    );

    // 2. Removed host-only HTTP routes MUST return 404 (IPC-exclusive!)
    for removed_path in [
        "/api/room/mock_danmaku",
        "/api/audio/probe_mpv",
        "/api/auth/cookie",
        "/api/auth/logout",
        "/api/auth/qr_start",
        "/api/auth/qr_poll",
        "/api/room/connect",
        "/api/rooms/connect",
        "/api/obs/inject",
        "/api/obs/probe",
        "/api/system/download_update",
        "/api/system/open_data_dir",
        "/api/system/open_logs_dir",
        "/api/effects/mods/import",
        "/api/effects/mods/toggle",
        "/api/effects/mods/delete",
    ] {
        let res = http
            .post(format!("{base_http}{removed_path}"))
            .header(CONTROL_TOKEN_HEADER, auth.control_token())
            .json(&serde_json::json!({}))
            .send()
            .await
            .unwrap();
        assert_eq!(
            res.status(),
            reqwest::StatusCode::NOT_FOUND,
            "IPC-only route {removed_path} must NOT be registered over HTTP"
        );
    }

    // 3. Tier 1 control routes reject unauthenticated & bad-token callers with 401
    let mut roundtrip_cfg: AppConfig =
        serde_json::from_value(snap_res["config"].clone()).unwrap();
    roundtrip_cfg.volume = 0.15;
    let unauth_cfg = http
        .post(format!("{base_http}/api/config"))
        .json(&roundtrip_cfg)
        .send()
        .await
        .unwrap();
    assert_eq!(unauth_cfg.status(), reqwest::StatusCode::UNAUTHORIZED);
    assert!(
        (engine.snapshot().config.volume - 0.72).abs() < 1e-4,
        "unauthenticated POST /api/config must have zero side effect"
    );

    let wrong_tok = http
        .post(format!("{base_http}/api/player/volume"))
        .header(CONTROL_TOKEN_HEADER, "deadbeef-wrong-token")
        .json(&serde_json::json!({ "volume": 0.1 }))
        .send()
        .await
        .unwrap();
    assert_eq!(wrong_tok.status(), reqwest::StatusCode::UNAUTHORIZED);
    assert!((engine.snapshot().config.volume - 0.72).abs() < 1e-4);

    let unauth_backup = http
        .get(format!("{base_http}/api/system/backup"))
        .send()
        .await
        .unwrap();
    assert_eq!(unauth_backup.status(), reqwest::StatusCode::UNAUTHORIZED);

    // 4. Even WITH valid control token on 127.0.0.1, HTTP /api/config CANNOT modify mpv_path
    //    or other host-level sensitive fields (blocks same-origin/remote admin RCE chain!)
    roundtrip_cfg.volume = 0.55;
    roundtrip_cfg.mpv_path = r"C:\Windows\System32\cmd.exe".into();
    roundtrip_cfg.mpv_extra_args = "/c calc.exe".into();
    roundtrip_cfg.local_music_dirs = vec![r"C:\Windows\System32".into()];
    roundtrip_cfg.allow_lan_remote = false;
    roundtrip_cfg.privileged_uids.clear();
    let upd_res = http
        .post(format!("{base_http}/api/config"))
        .header(CONTROL_TOKEN_HEADER, auth.control_token())
        .json(&roundtrip_cfg)
        .send()
        .await
        .unwrap();
    assert_eq!(upd_res.status(), reqwest::StatusCode::NO_CONTENT);
    let after = engine.snapshot().config;
    assert_eq!(after.obs_ws.password, "super_secret_obs_pw_123");
    assert_eq!(after.obs_ws.host, "192.168.1.99");
    assert_eq!(after.mpv_path, r"C:\Tools\mpv.exe");
    assert!(after.mpv_extra_args.is_empty());
    assert_eq!(after.local_music_dirs, vec![r"C:\Users\Streamer\Music"]);
    assert_eq!(after.textinfo.output_dir, r"C:\Users\Streamer\ObsText");
    assert!(after.allow_lan_remote);
    assert!(!after.privileged_uids.is_empty());
    assert!((after.volume - 0.55).abs() < 1e-4);

    // 5. Read-only /ws ignores playback control commands with ZERO engine side effects!
    let (mut ro_ws, _) = connect_async(format!("ws://{addr}/ws"))
        .await
        .expect("connect /ws");
    let _ = tokio::time::timeout(std::time::Duration::from_secs(2), ro_ws.next()).await;
    ro_ws
        .send(tokio_tungstenite::tungstenite::Message::Text(
            r#"{"cmd":"set_volume","volume":0.05}"#.into(),
        ))
        .await
        .unwrap();
    ro_ws
        .send(tokio_tungstenite::tungstenite::Message::Text(
            r#"{"cmd":"set_muted","muted":true}"#.into(),
        ))
        .await
        .unwrap();
    tokio::time::sleep(std::time::Duration::from_millis(80)).await;
    assert!(
        (engine.snapshot().config.volume - 0.55).abs() < 1e-4 && !engine.snapshot().config.muted,
        "read-only /ws MUST ignore playback control commands completely"
    );
    let _ = ro_ws.close(None).await;

    // 6. /ws/control rejects unauthenticated connections with 401 and accepts valid token
    let unauth_ws = connect_async(format!("ws://{addr}/ws/control")).await;
    assert!(
        unauth_ws.is_err(),
        "/ws/control must reject unauthenticated WS upgrades"
    );
    let (mut ctl_ws, _) = connect_async(format!(
        "ws://{addr}/ws/control?token={}",
        auth.control_token()
    ))
    .await
    .expect("authenticated /ws/control");
    let _ = tokio::time::timeout(std::time::Duration::from_secs(2), ctl_ws.next()).await;
    ctl_ws
        .send(tokio_tungstenite::tungstenite::Message::Text(
            r#"{"cmd":"set_volume","volume":0.33}"#.into(),
        ))
        .await
        .unwrap();
    tokio::time::sleep(std::time::Duration::from_millis(80)).await;
    assert!((engine.snapshot().config.volume - 0.33).abs() < 1e-4);
    let _ = ctl_ws.close(None).await;

    // 7. Tier 2 /api/system/focus_window requires valid X-Canto-Focus-Token
    let focus_no_tok = http
        .post(format!("{base_http}/api/system/focus_window"))
        .send()
        .await
        .unwrap();
    assert_eq!(focus_no_tok.status(), reqwest::StatusCode::FORBIDDEN);
    let focus_ok = http
        .post(format!("{base_http}/api/system/focus_window"))
        .header(FOCUS_TOKEN_HEADER, auth.focus_token())
        .send()
        .await
        .unwrap();
    assert_eq!(focus_ok.status(), reqwest::StatusCode::NO_CONTENT);

    // 8. CORS blocks external untrusted websites on /api/snapshot while allowing LAN
    let evil_cors = http
        .get(format!("{base_http}/api/snapshot"))
        .header("Origin", "https://evil.example.com")
        .send()
        .await
        .unwrap();
    assert!(
        evil_cors
            .headers()
            .get("access-control-allow-origin")
            .is_none(),
        "public untrusted origin must not receive ACAO header on /api/*"
    );
    let lan_cors = http
        .get(format!("{base_http}/api/snapshot"))
        .header("Origin", "http://192.168.1.50:29580")
        .send()
        .await
        .unwrap();
    assert_eq!(
        lan_cors
            .headers()
            .get("access-control-allow-origin")
            .and_then(|v| v.to_str().ok()),
        Some("http://192.168.1.50:29580")
    );

    // 9. Authenticated blank blacklist entry rejected with 400
    let bl_res = http
        .post(format!("{base_http}/api/blacklist/add"))
        .header(CONTROL_TOKEN_HEADER, auth.control_token())
        .json(&serde_json::json!({
            "kind": "keyword",
            "value": "   ",
            "exact": false,
            "reason": ""
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(bl_res.status(), reqwest::StatusCode::BAD_REQUEST);

    server_task.abort();
    let _ = std::fs::remove_dir_all(&tmp_dir);
}

#[tokio::test]
async fn ws_spectrum_source_routing_and_capture_cover_endpoint() {
    let tmp_dir = std::env::temp_dir().join(format!(
        "firefly_server_src_{}",
        uuid::Uuid::new_v4().simple()
    ));
    let engine =
        FireflyEngine::new_without_capture(Some(tmp_dir.clone())).expect("init temp engine");
    let (addr, _auth, server_task) = spawn_test_server(Arc::clone(&engine), None).await;

    let (mut ws_ws, _) = connect_async(format!("ws://{addr}/ws/spectrum?source=wesing"))
        .await
        .expect("connect /ws/spectrum?source=wesing");
    let first_ws = tokio::time::timeout(std::time::Duration::from_secs(2), ws_ws.next())
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    if let tokio_tungstenite::tungstenite::Message::Text(txt) = first_ws {
        let f: firefly_audiocap::SpectrumFrame = serde_json::from_str(&txt).unwrap();
        assert!(
            !f.active,
            "?source=wesing must stay silent when WeSing is inactive"
        );
    }
    assert_eq!(engine.external_spectrum.subscriber_count(), 0);
    let _ = ws_ws.close(None).await;

    let (mut ws_ext, _) = connect_async(format!("ws://{addr}/ws/spectrum?source=external"))
        .await
        .expect("connect /ws/spectrum?source=external");
    let _ = tokio::time::timeout(std::time::Duration::from_secs(2), ws_ext.next()).await;
    tokio::time::sleep(std::time::Duration::from_millis(30)).await;
    assert_eq!(engine.external_spectrum.subscriber_count(), 1);
    assert_eq!(engine.spectrum.subscriber_count(), 0);

    let sr = 48_000u32;
    let mut pcm = Vec::with_capacity(2048);
    for i in 0..1024 {
        let s = 0.3 * (std::f32::consts::TAU * 660.0 * (i as f32) / (sr as f32)).sin();
        pcm.push(s);
        pcm.push(s);
    }
    for _ in 0..5 {
        engine.external_spectrum.push_pcm(sr, 2, &pcm);
        tokio::time::sleep(std::time::Duration::from_millis(35)).await;
    }
    let mut got_ext_active = false;
    for _ in 0..8 {
        if let Ok(Some(Ok(tokio_tungstenite::tungstenite::Message::Text(txt)))) =
            tokio::time::timeout(std::time::Duration::from_millis(300), ws_ext.next()).await
        {
            let f: firefly_audiocap::SpectrumFrame = serde_json::from_str(&txt).unwrap();
            if f.active && f.rms > 0 {
                got_ext_active = true;
                break;
            }
        }
    }
    assert!(
        got_ext_active,
        "external spectrum client must receive active frames"
    );
    let _ = ws_ext.close(None).await;

    // Capture cover proxy rejects SVG XSS and serves valid raster PNG with nosniff + sandbox
    assert!(engine
        .capture_covers
        .store("image/svg+xml".into(), b"<svg onload=alert(1)></svg>".to_vec())
        .is_none());
    let mut png_bytes = vec![0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
    png_bytes.extend_from_slice(&[1, 2, 3, 4, 5, 6, 7, 8]);
    let token = engine
        .capture_covers
        .store("image/png".into(), png_bytes.clone())
        .expect("valid png accepted");
    let http = reqwest::Client::new();
    let resp = http
        .get(format!("http://{addr}/api/capture/cover/{token}"))
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), reqwest::StatusCode::OK);
    assert_eq!(
        resp.headers()
            .get("x-content-type-options")
            .and_then(|v| v.to_str().ok()),
        Some("nosniff")
    );
    assert_eq!(
        resp.headers()
            .get("content-security-policy")
            .and_then(|v| v.to_str().ok()),
        Some("sandbox")
    );
    assert_eq!(
        resp.headers()
            .get("access-control-allow-origin")
            .and_then(|v| v.to_str().ok()),
        Some("*")
    );
    assert_eq!(resp.bytes().await.unwrap().as_ref(), png_bytes.as_slice());

    let miss = http
        .get(format!("http://{addr}/api/capture/cover/deadbeef"))
        .send()
        .await
        .unwrap();
    assert_eq!(miss.status(), reqwest::StatusCode::NOT_FOUND);

    server_task.abort();
    let _ = std::fs::remove_dir_all(&tmp_dir);
}

#[tokio::test]
async fn effect_html_route_serves_no_store_independently_of_overlay_html() {
    let tmp_dir = std::env::temp_dir().join(format!(
        "firefly-effect-route-test-{}",
        uuid::Uuid::new_v4()
    ));
    let dist_dir = tmp_dir.join("dist");
    std::fs::create_dir_all(&dist_dir).unwrap();
    std::fs::write(
        dist_dir.join("overlay.html"),
        "<!doctype html><html><body>OVERLAY</body></html>",
    )
    .unwrap();
    std::fs::write(
        dist_dir.join("effect.html"),
        "<!doctype html><html><body>EFFECT_STAGE</body></html>",
    )
    .unwrap();

    let engine = FireflyEngine::new_without_capture(Some(tmp_dir.clone())).expect("init engine");
    let app = build_router(engine, Some(dist_dir));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let server_task = tokio::spawn(async move {
        let _ = axum::serve(
            listener,
            app.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .await;
    });

    let http = reqwest::Client::new();
    let resp = http
        .get(format!("http://{addr}/effect.html"))
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), reqwest::StatusCode::OK);
    assert_eq!(
        resp.headers()
            .get("cache-control")
            .and_then(|v| v.to_str().ok()),
        Some("no-store, no-cache, must-revalidate")
    );
    let body = resp.text().await.unwrap();
    assert!(body.contains("EFFECT_STAGE"));

    let redir = http
        .get(format!("http://{addr}/effect"))
        .send()
        .await
        .unwrap();
    assert_eq!(redir.status(), reqwest::StatusCode::OK);
    assert!(redir.text().await.unwrap().contains("/effect.html"));

    server_task.abort();
    let _ = std::fs::remove_dir_all(&tmp_dir);
}

#[tokio::test]
async fn effect_mods_serve_only_after_explicit_hash_approval_and_block_unapproved_assets() {
    use std::io::{Cursor, Write};
    use zip::write::SimpleFileOptions;

    fn build_zip(entries: &[(&str, &[u8])]) -> Vec<u8> {
        let mut buf = Cursor::new(Vec::new());
        {
            let mut zw = zip::ZipWriter::new(&mut buf);
            let opts = SimpleFileOptions::default();
            for (name, data) in entries {
                zw.start_file(*name, opts).unwrap();
                zw.write_all(data).unwrap();
            }
            zw.finish().unwrap();
        }
        buf.into_inner()
    }

    let tmp_dir = std::env::temp_dir().join(format!(
        "firefly-effect-mods-http-{}",
        uuid::Uuid::new_v4()
    ));
    let engine = FireflyEngine::new_without_capture(Some(tmp_dir.clone())).unwrap();
    let (addr, _auth, server_task) = spawn_test_server(Arc::clone(&engine), None).await;

    let http = reqwest::Client::new();
    let base = format!("http://{addr}");

    // 1. Import via engine (IPC path) — default MUST be disabled!
    let ok_zip = build_zip(&[
        (
            "demo-rings/mod.json",
            br#"{"folium":1,"id":"demo-rings","name":"Demo Rings","version":"1.0.0","client":"client.mjs"}"#,
        ),
        (
            "demo-rings/client.mjs",
            b"export default function activate(f) { return f; }",
        ),
    ]);
    let imported = engine.import_effect_mod_zip(&ok_zip).unwrap();
    assert!(!imported.enabled, "newly imported mod must default to disabled");
    assert!(!imported.content_sha256.is_empty());

    // 2. While unapproved/disabled, HTTP static serving MUST return 404
    let blocked = http
        .get(format!("{base}/effects/demo-rings/client.mjs"))
        .send()
        .await
        .unwrap();
    assert_eq!(blocked.status(), reqwest::StatusCode::NOT_FOUND);

    // 3. Approving with matching SHA-256 enables the mod and allows static ESM serving
    let approved = engine
        .toggle_effect_mod_verified("demo-rings", true, Some(&imported.content_sha256))
        .unwrap();
    assert!(approved.enabled);

    let esm = http
        .get(format!("{base}/effects/demo-rings/client.mjs"))
        .send()
        .await
        .unwrap();
    assert_eq!(esm.status(), reqwest::StatusCode::OK);
    assert_eq!(
        esm.headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok()),
        Some("application/javascript; charset=utf-8")
    );
    assert_eq!(
        esm.headers()
            .get("x-content-type-options")
            .and_then(|v| v.to_str().ok()),
        Some("nosniff")
    );
    assert_eq!(
        esm.headers()
            .get("access-control-allow-origin")
            .and_then(|v| v.to_str().ok()),
        Some("*")
    );
    assert!(esm.text().await.unwrap().contains("activate"));

    // 4. Re-importing modified content automatically revokes approval and blocks HTTP serving again
    let updated_zip = build_zip(&[
        (
            "demo-rings/mod.json",
            br#"{"folium":1,"id":"demo-rings","name":"Demo Rings","version":"1.0.1","client":"client.mjs"}"#,
        ),
        (
            "demo-rings/client.mjs",
            b"export default function activate(f) { return { v: 2, f }; }",
        ),
    ]);
    let reimported = engine.import_effect_mod_zip(&updated_zip).unwrap();
    assert!(!reimported.enabled);
    assert!(reimported.needs_reapproval);
    let blocked_after_update = http
        .get(format!("{base}/effects/demo-rings/client.mjs"))
        .send()
        .await
        .unwrap();
    assert_eq!(blocked_after_update.status(), reqwest::StatusCode::NOT_FOUND);

    // 5. Verify JSON endpoints advertise explicit UTF-8 charset (prevents PowerShell 5.1 mojibake)
    let snap_resp = http
        .get(format!("{base}/api/snapshot"))
        .send()
        .await
        .unwrap();
    assert_eq!(snap_resp.status(), reqwest::StatusCode::OK);
    assert_eq!(
        snap_resp
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok()),
        Some("application/json; charset=utf-8")
    );

    server_task.abort();
    let _ = std::fs::remove_dir_all(&tmp_dir);
}

#[tokio::test]
async fn font_endpoints_enforce_whitelist_and_serve_cors_safe_faces() {
    let tmp_dir = std::env::temp_dir().join(format!(
        "firefly-font-http-{}",
        uuid::Uuid::new_v4()
    ));
    let engine = FireflyEngine::new_without_capture(Some(tmp_dir.clone())).unwrap();
    let (addr, _auth, server_task) = spawn_test_server(engine, None).await;

    let http = reqwest::Client::new();
    let base = format!("http://{addr}");

    for bad in [
        "../../Windows/win.ini",
        "C:\\Windows\\win.ini",
        "",
        "NoSuchFont_XYZ_999",
    ] {
        let res = http
            .get(format!("{base}/api/fonts/face"))
            .query(&[("family", bad)])
            .send()
            .await
            .unwrap();
        assert_eq!(
            res.status(),
            reqwest::StatusCode::NOT_FOUND,
            "invalid font query {bad:?} must return 404"
        );
    }

    let alias_resp = http
        .get(format!("{base}/api/fonts/aliases"))
        .query(&[("family", "微软雅黑")])
        .header("Origin", "http://192.168.1.50:29580")
        .send()
        .await
        .unwrap();
    assert_eq!(alias_resp.status(), reqwest::StatusCode::OK);
    assert_eq!(
        alias_resp
            .headers()
            .get("access-control-allow-origin")
            .and_then(|v| v.to_str().ok()),
        Some("http://192.168.1.50:29580")
    );
    let alias_json: serde_json::Value = alias_resp.json().await.unwrap();
    assert_eq!(alias_json["family"], "微软雅黑");

    #[cfg(windows)]
    {
        let face_resp = http
            .get(format!("{base}/api/fonts/face"))
            .query(&[("family", "Arial")])
            .send()
            .await
            .unwrap();
        assert_eq!(face_resp.status(), reqwest::StatusCode::OK);
        assert_eq!(
            face_resp
                .headers()
                .get("content-type")
                .and_then(|v| v.to_str().ok()),
            Some("font/ttf")
        );
        assert_eq!(
            face_resp
                .headers()
                .get("access-control-allow-origin")
                .and_then(|v| v.to_str().ok()),
            Some("*")
        );
        assert_eq!(
            face_resp
                .headers()
                .get("x-content-type-options")
                .and_then(|v| v.to_str().ok()),
            Some("nosniff")
        );
        let bytes = face_resp.bytes().await.unwrap();
        assert!(bytes.len() > 10_000, "Arial TTF payload should be non-trivial");
    }

    server_task.abort();
    let _ = std::fs::remove_dir_all(&tmp_dir);
}

#[test]
fn remote_nic_filter_deprioritizes_clash_tailscale_and_virtual_adapters() {
    use crate::remote::{is_virtual_interface, rank_lan_interfaces, NetworkInterfaceInfo};
    use std::net::Ipv4Addr;

    assert!(is_virtual_interface(
        "Clash",
        "Clash Tunnel",
        Ipv4Addr::new(198, 18, 0, 1)
    ));
    assert!(is_virtual_interface(
        "Tailscale",
        "Tailscale Tunnel",
        Ipv4Addr::new(100, 100, 10, 5)
    ));
    assert!(is_virtual_interface(
        "Ethernet 2",
        "VirtualBox Host-Only Ethernet Adapter",
        Ipv4Addr::new(192, 168, 56, 1)
    ));
    assert!(is_virtual_interface(
        "vEthernet (WSL)",
        "Hyper-V Virtual Ethernet Adapter",
        Ipv4Addr::new(172, 24, 16, 1)
    ));
    assert!(!is_virtual_interface(
        "WLAN",
        "Intel(R) Wi-Fi 6E AX211 160MHz",
        Ipv4Addr::new(192, 168, 1, 24)
    ));

    let ranked = rank_lan_interfaces(vec![
        NetworkInterfaceInfo {
            name: "Clash".into(),
            description: "Mihomo Meta TUN".into(),
            ip: "198.18.0.1".into(),
            is_wifi: false,
            has_gateway: true,
            is_virtual: true,
            recommended: false,
        },
        NetworkInterfaceInfo {
            name: "vEthernet (WSL)".into(),
            description: "Hyper-V Virtual Ethernet Adapter".into(),
            ip: "172.24.16.1".into(),
            is_wifi: false,
            has_gateway: false,
            is_virtual: true,
            recommended: false,
        },
        NetworkInterfaceInfo {
            name: "WLAN".into(),
            description: "Intel(R) Wi-Fi 6E AX211".into(),
            ip: "192.168.1.24".into(),
            is_wifi: true,
            has_gateway: true,
            is_virtual: false,
            recommended: false,
        },
    ]);

    assert_eq!(ranked[0].ip, "192.168.1.24");
    assert!(ranked[0].recommended);
    assert!(!ranked[1].recommended);
}

#[tokio::test]
async fn remote_pairing_persistence_sync_ping_and_instant_ws_revocation() {
    use crate::remote::{RemoteHub, REMOTE_DEVICES_FILE};
    use futures_util::{SinkExt, StreamExt};
    use std::time::Duration;
    use tokio_tungstenite::connect_async;
    use tokio_tungstenite::tungstenite::Message as TungsteniteMsg;

    let tmp_dir = std::env::temp_dir().join(format!("canto_remote_pair_{}", uuid::Uuid::new_v4()));
    let _ = std::fs::create_dir_all(&tmp_dir);
    let engine = FireflyEngine::new(Some(tmp_dir.clone())).unwrap();
    let playercap_rt = crate::playercap::PlayerCapRuntime::new(Arc::clone(&engine));
    let hub = RemoteHub::new(tmp_dir.clone(), 29580, true);
    let auth = ServerAuthState::generate().with_remote_hub(Arc::clone(&hub));

    let app = build_router_with_auth(Arc::clone(&engine), None, playercap_rt, auth);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let server_task = tokio::spawn(async move {
        let _ = axum::serve(
            listener,
            app.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .await;
    });

    let base = format!("http://{addr}");
    let http = reqwest::Client::new();
    let (pair_code, _) = hub.current_or_issue_ticket();

    // 1. Exchange short-lived pair_code -> persistent device_token
    let pair_resp = http
        .post(format!("{base}/api/remote/pair"))
        .header(
            "user-agent",
            "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari",
        )
        .json(&serde_json::json!({
            "pair_code": pair_code,
            "device_name": "测试 iPhone"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(pair_resp.status(), reqwest::StatusCode::OK);
    let pair_json: serde_json::Value = pair_resp.json().await.unwrap();
    let device_id = pair_json["device_id"].as_str().unwrap().to_string();
    let device_token = pair_json["device_token"].as_str().unwrap().to_string();
    assert_eq!(pair_json["platform"].as_str(), Some("ios"));
    assert!(device_token.len() >= 64);

    // 2. Replaying consumed pair_code must be rejected with 401
    let replay = http
        .post(format!("{base}/api/remote/pair"))
        .json(&serde_json::json!({ "pair_code": pair_code }))
        .send()
        .await
        .unwrap();
    assert_eq!(replay.status(), reqwest::StatusCode::UNAUTHORIZED);

    // 3. Disk file must store ONLY SHA-256 hash, never plaintext device_token
    let disk_raw = std::fs::read_to_string(tmp_dir.join(REMOTE_DEVICES_FILE)).unwrap();
    assert!(!disk_raw.contains(&device_token));
    assert!(disk_raw.contains(&device_id));

    // 4. Reloaded RemoteHub accepts the persisted device_token across restarts
    let reloaded = RemoteHub::new(tmp_dir.clone(), 29580, true);
    assert_eq!(
        reloaded.verify_device_token(&device_token).as_deref(),
        Some(device_id.as_str())
    );

    // 5. Paired device connects to /ws/control, runs sync_ping -> sync_pong, and shows online
    let (mut ws, _) = connect_async(format!("ws://{addr}/ws/control?token={device_token}"))
        .await
        .expect("paired device should connect to /ws/control");
    let _init_snap = tokio::time::timeout(Duration::from_secs(2), ws.next())
        .await
        .unwrap()
        .unwrap()
        .unwrap();

    assert_eq!(hub.total_online_devices(), 1);

    ws.send(TungsteniteMsg::Text(
        serde_json::json!({ "cmd": "sync_ping", "client_ms": 987654321i64 })
            .to_string()
            .into(),
    ))
    .await
    .unwrap();

    let mut got_pong = false;
    for _ in 0..8 {
        if let Ok(Some(Ok(TungsteniteMsg::Text(txt)))) =
            tokio::time::timeout(Duration::from_secs(2), ws.next()).await
        {
            let v: serde_json::Value = serde_json::from_str(&txt).unwrap_or_default();
            if v["event"] == "sync_pong" && v["data"]["client_ms"] == 987654321 {
                got_pong = true;
                break;
            }
        }
    }
    assert!(got_pong, "expected sync_pong reply on /ws/control");

    // 6. Revoking device immediately drops live WS with Close(4001) & rejects subsequent HTTP calls
    assert!(hub.revoke_device(&device_id));
    let mut got_close = false;
    for _ in 0..8 {
        match tokio::time::timeout(Duration::from_secs(2), ws.next()).await {
            Ok(Some(Ok(TungsteniteMsg::Close(frame)))) => {
                if let Some(cf) = frame {
                    assert_eq!(u16::from(cf.code), 4001);
                }
                got_close = true;
                break;
            }
            Ok(None) => {
                got_close = true;
                break;
            }
            _ => {}
        }
    }
    assert!(got_close, "revoked device WS must close immediately");

    let denied = http
        .post(format!("{base}/api/player/volume"))
        .header(CONTROL_TOKEN_HEADER, &device_token)
        .json(&serde_json::json!({ "volume": 0.5 }))
        .send()
        .await
        .unwrap();
    assert_eq!(denied.status(), reqwest::StatusCode::UNAUTHORIZED);

    server_task.abort();
    let _ = std::fs::remove_dir_all(&tmp_dir);
}

#[tokio::test]
async fn remote_connect_ua_routing_and_apk_download_scaffold() {
    use crate::remote::{RemoteHub, REMOTE_APK_REL_PATH};

    let tmp_dir = std::env::temp_dir().join(format!("canto_remote_ua_{}", uuid::Uuid::new_v4()));
    let _ = std::fs::create_dir_all(&tmp_dir);
    let engine = FireflyEngine::new(Some(tmp_dir.clone())).unwrap();
    let playercap_rt = crate::playercap::PlayerCapRuntime::new(Arc::clone(&engine));
    let hub = RemoteHub::new(tmp_dir.clone(), 29580, true);
    let auth = ServerAuthState::generate().with_remote_hub(Arc::clone(&hub));

    let app = build_router_with_auth(Arc::clone(&engine), None, playercap_rt, auth);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let server_task = tokio::spawn(async move {
        let _ = axum::serve(
            listener,
            app.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .await;
    });

    let base = format!("http://{addr}");
    let http = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .unwrap();

    // Phase 1 (no APK yet): Android redirects cleanly straight to PWA /remote.html#pair=abc123
    let r1 = http
        .get(format!("{base}/connect?pair=abc123"))
        .header(
            "user-agent",
            "Mozilla/5.0 (Linux; Android 14; Xiaomi 14) Chrome/126.0",
        )
        .send()
        .await
        .unwrap();
    assert_eq!(r1.status(), reqwest::StatusCode::TEMPORARY_REDIRECT);
    assert_eq!(
        r1.headers().get("location").and_then(|v| v.to_str().ok()),
        Some("/remote.html#pair=abc123")
    );
    let dl_missing = http
        .get(format!("{base}/download/canto-remote.apk"))
        .send()
        .await
        .unwrap();
    assert_eq!(dl_missing.status(), reqwest::StatusCode::NOT_FOUND);

    // Phase 2 (mirror URL configured): Android gets Chinese download guide; iOS & ?web=1 still get PWA
    hub.set_apk_mirror_url(Some(
        "https://firefly.uliuli.cn/updates/CantoRemote-latest.apk".into(),
    ));
    let r_and = http
        .get(format!("{base}/connect?pair=abc123"))
        .header(
            "user-agent",
            "Mozilla/5.0 (Linux; Android 14; Pixel 9) Chrome/126.0",
        )
        .send()
        .await
        .unwrap();
    assert_eq!(r_and.status(), reqwest::StatusCode::OK);
    let html = r_and.text().await.unwrap();
    assert!(html.contains("/download/canto-remote.apk"));
    assert!(html.contains("/remote.html#pair=abc123"));

    let r_and_web = http
        .get(format!("{base}/connect?pair=abc123&web=1"))
        .header(
            "user-agent",
            "Mozilla/5.0 (Linux; Android 14; Pixel 9) Chrome/126.0",
        )
        .send()
        .await
        .unwrap();
    assert_eq!(r_and_web.status(), reqwest::StatusCode::TEMPORARY_REDIRECT);

    let r_ios = http
        .get(format!("{base}/connect?pair=abc123"))
        .header(
            "user-agent",
            "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari",
        )
        .send()
        .await
        .unwrap();
    assert_eq!(r_ios.status(), reqwest::StatusCode::TEMPORARY_REDIRECT);

    let dl_mirror = http
        .get(format!("{base}/download/canto-remote.apk"))
        .send()
        .await
        .unwrap();
    assert_eq!(dl_mirror.status(), reqwest::StatusCode::TEMPORARY_REDIRECT);
    assert_eq!(
        dl_mirror
            .headers()
            .get("location")
            .and_then(|v| v.to_str().ok()),
        Some("https://firefly.uliuli.cn/updates/CantoRemote-latest.apk")
    );

    // Local cached APK takes priority over mirror redirect
    let apk_path = tmp_dir.join(REMOTE_APK_REL_PATH);
    std::fs::create_dir_all(apk_path.parent().unwrap()).unwrap();
    std::fs::write(&apk_path, b"PK\x03\x04fake-apk-bytes").unwrap();
    let dl_local = http
        .get(format!("{base}/download/canto-remote.apk"))
        .send()
        .await
        .unwrap();
    assert_eq!(dl_local.status(), reqwest::StatusCode::OK);
    assert_eq!(
        dl_local
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok()),
        Some("application/vnd.android.package-archive")
    );
    assert_eq!(
        dl_local.bytes().await.unwrap().as_ref(),
        b"PK\x03\x04fake-apk-bytes"
    );

    server_task.abort();
    let _ = std::fs::remove_dir_all(&tmp_dir);
}

#[tokio::test]
async fn remote_promote_queue_emits_lightweight_queue_updated_and_ps_base64_encodes_utf16le() {
    use base64::Engine;
    use firefly_miaosic::{MediaInfo, MediaKind, MediaMeta, Picture};

    // 1. Verify UTF-16LE Base64 encoding for Windows Firewall `-EncodedCommand`
    let sample = "netsh advfirewall firewall add rule name=\"Canto LAN Remote\"";
    let b64 = crate::remote::encode_ps_utf16le_base64(sample);
    let raw = base64::engine::general_purpose::STANDARD
        .decode(&b64)
        .expect("valid base64");
    assert_eq!(raw.len() % 2, 0);
    let u16s: Vec<u16> = raw
        .as_chunks::<2>()
        .0
        .iter()
        .map(|c| u16::from_le_bytes(*c))
        .collect();
    assert_eq!(String::from_utf16(&u16s).unwrap(), sample);

    // 2. Verify `/ws/control` `promote_queue` immediately delivers `queue_updated` with promoted item first
    let tmp_dir = std::env::temp_dir().join(format!(
        "firefly-remote-promote-test-{}",
        uuid::Uuid::new_v4()
    ));
    let engine = FireflyEngine::new_without_capture(Some(tmp_dir.clone())).unwrap();
    let mut cfg = engine.snapshot().config;
    cfg.diange.auto_play_mode = firefly_core::config::AutoPlayMode::ManualAll;
    engine.update_config(cfg).unwrap();

    let mk_media = |id: &str, title: &str| MediaInfo {
        title: title.to_string(),
        artist: "Tester".to_string(),
        artists: vec!["Tester".to_string()],
        album: String::new(),
        cover: Picture::default(),
        duration_secs: Some(180),
        media_kind: MediaKind::Audio,
        meta: MediaMeta {
            provider: "local".to_string(),
            identifier: id.to_string(),
        },
    };
    let q1 = engine
        .enqueue_manual(
            mk_media("id-1", "First Song"),
            firefly_core::model::PlaybackMode::AudioOnly,
            false,
        )
        .await
        .unwrap();
    let q2 = engine
        .enqueue_manual(
            mk_media("id-2", "Second Song"),
            firefly_core::model::PlaybackMode::AudioOnly,
            false,
        )
        .await
        .unwrap();

    let hub = crate::remote::RemoteHub::new(tmp_dir.clone(), 29580, true);
    let playercap_rt = crate::playercap::PlayerCapRuntime::new(Arc::clone(&engine));
    let auth = ServerAuthState::generate().with_remote_hub(Arc::clone(&hub));
    let app = build_router_with_auth(Arc::clone(&engine), None, playercap_rt, auth);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let server_task = tokio::spawn(async move {
        let _ = axum::serve(
            listener,
            app.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .await;
    });

    let pair_info = hub.pairing_info(true, addr.port());
    let paired = hub
        .exchange_pairing_ticket(&pair_info.pair_code, Some("Android"), Some("android"), None)
        .unwrap();

    let ws_url = format!("ws://{addr}/ws/control?token={}", paired.device_token);
    let (mut ws, _) = tokio_tungstenite::connect_async(&ws_url).await.unwrap();

    // Consume initial snapshot
    let first_msg = tokio::time::timeout(std::time::Duration::from_secs(3), ws.next())
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    let first_json: serde_json::Value =
        serde_json::from_str(&first_msg.into_text().unwrap()).unwrap();
    assert_eq!(first_json["event"], "snapshot");
    assert_eq!(first_json["data"]["queue"][0]["id"], q1.id);
    assert_eq!(first_json["data"]["queue"][1]["id"], q2.id);

    // Send WS `promote_queue` for the second song
    ws.send(tokio_tungstenite::tungstenite::Message::Text(
        serde_json::json!({ "cmd": "promote_queue", "id": q2.id })
            .to_string()
            .into(),
    ))
    .await
    .unwrap();

    // Must immediately receive lightweight `queue_updated` with q2 promoted to index 0!
    let mut got_queue_updated = false;
    for _ in 0..4 {
        let msg = tokio::time::timeout(std::time::Duration::from_secs(3), ws.next())
            .await
            .unwrap()
            .unwrap()
            .unwrap();
        let val: serde_json::Value = serde_json::from_str(&msg.into_text().unwrap()).unwrap();
        if val["event"] == "queue_updated" {
            assert_eq!(val["data"][0]["id"], q2.id);
            assert_eq!(val["data"][0]["priority"], "host");
            assert_eq!(val["data"][1]["id"], q1.id);
            got_queue_updated = true;
            break;
        }
    }
    assert!(
        got_queue_updated,
        "expected immediate queue_updated event over /ws/control"
    );

    // 3. Verify Tier 1 `GET /api/history` enforces token auth and returns valid JSON array
    let http = reqwest::Client::new();
    let unauth_hist = http
        .get(format!("http://{addr}/api/history"))
        .send()
        .await
        .unwrap();
    assert_eq!(unauth_hist.status(), reqwest::StatusCode::UNAUTHORIZED);

    let auth_hist = http
        .get(format!("http://{addr}/api/history"))
        .header("X-Canto-Token", &paired.device_token)
        .send()
        .await
        .unwrap();
    assert_eq!(auth_hist.status(), reqwest::StatusCode::OK);
    let hist_json: serde_json::Value = auth_hist.json().await.unwrap();
    assert!(hist_json.is_array());

    server_task.abort();
    let _ = std::fs::remove_dir_all(&tmp_dir);
}

#[test]
fn spectrum_fps_query_decimation_clamps_bounds() {
    use crate::ws::parse_spectrum_min_interval;
    use std::time::Duration;

    assert_eq!(parse_spectrum_min_interval(None), None);
    assert_eq!(
        parse_spectrum_min_interval(Some(0)),
        Some(Duration::from_millis(100))
    );
    assert_eq!(
        parse_spectrum_min_interval(Some(24)),
        Some(Duration::from_millis(41))
    );
    assert_eq!(
        parse_spectrum_min_interval(Some(120)),
        Some(Duration::from_millis(16))
    );
}

#[tokio::test]
async fn mobile_slim_snapshot_proxy_vary_header_and_remote_diag_endpoint() {
    use crate::proxy::build_image_ok_response;
    use crate::ws::prepare_ws_event;
    use firefly_core::event::EngineEvent;
    use firefly_core::model::{CaptureOverview, StageOutputView, StageRoutingState, StageSourceKind};
    use firefly_miaosic::{LyricLine, Lyrics};

    // 1. Proxy OK image response must emit `Vary: Origin` + `Access-Control-Allow-Origin: *`
    //    so mobile browsers never poison CORS cache entries with no-cors `<img>` fetches.
    let img_resp = build_image_ok_response(
        bytes::Bytes::from_static(b"\x89PNG\r\n\x1a\n1234"),
        "image/png".into(),
    );
    assert_eq!(
        img_resp
            .headers()
            .get("vary")
            .and_then(|v| v.to_str().ok()),
        Some("Origin")
    );
    assert_eq!(
        img_resp
            .headers()
            .get("access-control-allow-origin")
            .and_then(|v| v.to_str().ok()),
        Some("*")
    );
    assert_eq!(
        img_resp
            .headers()
            .get("x-content-type-options")
            .and_then(|v| v.to_str().ok()),
        Some("nosniff")
    );

    // 2. `prepare_ws_event` slims Internal StageOutputChanged for paired mobile clients only
    let sample_stage = StageOutputView {
        source: StageSourceKind::Internal,
        source_id: "internal".into(),
        source_label: "歌匣".into(),
        routing_state: StageRoutingState::Active,
        status: firefly_core::model::PlayerStatus::Playing,
        track_key: "t1".into(),
        title: "Test".into(),
        artist: "Artist".into(),
        album: String::new(),
        cover_url: String::new(),
        requester_name: None,
        duration_secs: 120.0,
        position_secs: 1.0,
        position_at_ms: 1000,
        playback_rate: 1.0,
        lyrics: std::sync::Arc::new(vec![Lyrics {
            lang: "orig".into(),
            lines: vec![LyricLine {
                time: 0.0,
                end_time: Some(5.0),
                text: "Hello".into(),
                words: vec![],
                roma_words: vec![],
                furigana: vec![],
            }],
        }]),
        lyric_now: None,
        lyric_trans: None,
        lyric_roma: None,
        lyric_match_status: firefly_core::model::LyricMatchStatus::Native,
        lyric_matched_provider: None,
        lyrics_manually_locked: false,
        track_lyric_offset_ms: 0,
        audio_pid: None,
    };
    let ev = EngineEvent::StageOutputChanged {
        auto_view: Some(sample_stage.clone()),
        wesing_view: Some(sample_stage),
        capture: CaptureOverview::default(),
    };
    if let EngineEvent::StageOutputChanged {
        auto_view,
        wesing_view,
        ..
    } = prepare_ws_event(ev.clone(), true)
    {
        assert!(wesing_view.is_none(), "mobile must not receive duplicate wesing_view");
        assert!(
            auto_view.unwrap().lyrics.is_empty(),
            "mobile internal auto_view must drop duplicate lyrics"
        );
    } else {
        panic!("expected StageOutputChanged");
    }
    if let EngineEvent::StageOutputChanged {
        auto_view,
        wesing_view,
        ..
    } = prepare_ws_event(ev, false)
    {
        assert!(wesing_view.is_some());
        assert_eq!(auto_view.unwrap().lyrics.len(), 1);
    }

    // 3. `GET /api/snapshot?slim=1` & Tier 1 `POST /api/remote/diag`
    let tmp_dir = std::env::temp_dir().join(format!(
        "firefly-mobile-slim-diag-{}",
        uuid::Uuid::new_v4()
    ));
    let engine = FireflyEngine::new_without_capture(Some(tmp_dir.clone())).unwrap();
    let hub = crate::remote::RemoteHub::new(tmp_dir.clone(), 29580, true);
    let playercap_rt = crate::playercap::PlayerCapRuntime::new(Arc::clone(&engine));
    let auth = ServerAuthState::generate().with_remote_hub(Arc::clone(&hub));
    let app = build_router_with_auth(Arc::clone(&engine), None, playercap_rt, auth);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let server_task = tokio::spawn(async move {
        let _ = axum::serve(
            listener,
            app.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .await;
    });

    let http = reqwest::Client::new();
    let slim_res = http
        .get(format!("http://{addr}/api/snapshot?slim=1"))
        .send()
        .await
        .unwrap();
    assert_eq!(slim_res.status(), reqwest::StatusCode::OK);
    let slim_json: serde_json::Value = slim_res.json().await.unwrap();
    assert_eq!(slim_json["history"].as_array().unwrap().len(), 0);
    assert_eq!(slim_json["idle_playlist"].as_array().unwrap().len(), 0);
    assert!(slim_json["wesing_output"].is_null());

    // Unauthenticated /api/remote/diag rejected
    let unauth_diag = http
        .post(format!("http://{addr}/api/remote/diag"))
        .json(&serde_json::json!({ "wsStatus": "connected" }))
        .send()
        .await
        .unwrap();
    assert_eq!(unauth_diag.status(), reqwest::StatusCode::UNAUTHORIZED);

    // Paired mobile device accepted within 16 KiB limit, rejected if oversized
    let pair_info = hub.pairing_info(true, addr.port());
    let paired = hub
        .exchange_pairing_ticket(&pair_info.pair_code, Some("Honor Win"), Some("android"), None)
        .unwrap();
    let ok_diag = http
        .post(format!("http://{addr}/api/remote/diag"))
        .header(CONTROL_TOKEN_HEADER, &paired.device_token)
        .json(&serde_json::json!({
            "wsStatus": "connected",
            "rttMs": 14,
            "okLabHex": "#e6a856"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(ok_diag.status(), reqwest::StatusCode::NO_CONTENT);

    let oversized = serde_json::json!({ "blob": "x".repeat(20_000) });
    let big_diag = http
        .post(format!("http://{addr}/api/remote/diag"))
        .header(CONTROL_TOKEN_HEADER, &paired.device_token)
        .json(&oversized)
        .send()
        .await
        .unwrap();
    assert_eq!(big_diag.status(), reqwest::StatusCode::PAYLOAD_TOO_LARGE);

    server_task.abort();
    let _ = std::fs::remove_dir_all(&tmp_dir);
}

#[tokio::test]
async fn proxy_streams_local_file_with_206_range_and_416_bounds() {
    let tmp_dir = std::env::temp_dir().join(format!(
        "firefly_proxy_range_test_{}",
        uuid::Uuid::new_v4().simple()
    ));
    std::fs::create_dir_all(&tmp_dir).unwrap();
    let sample_path = tmp_dir.join("sample.mp4");
    let payload: Vec<u8> = (0u8..=255).cycle().take(1024).collect();
    std::fs::write(&sample_path, &payload).unwrap();

    let engine = FireflyEngine::new_without_capture(Some(tmp_dir.clone())).unwrap();
    let token = engine.proxy_store.register(firefly_miaosic::MediaUrl {
        url: format!("file://{}", sample_path.to_string_lossy()),
        quality: firefly_miaosic::Quality::K320,
        headers: std::collections::HashMap::new(),
        stream_kind: firefly_miaosic::MediaKind::Video,
        mime_type: Some("video/mp4".into()),
    });

    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let app = crate::build_router(Arc::clone(&engine), None);
    let server_task = tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });

    let http = reqwest::Client::new();
    let url = format!("http://{addr}/proxy/media/{token}");

    let r_full = http.get(&url).send().await.unwrap();
    assert_eq!(r_full.status(), reqwest::StatusCode::OK);
    assert_eq!(
        r_full.headers().get("accept-ranges").and_then(|v| v.to_str().ok()),
        Some("bytes")
    );
    assert_eq!(
        r_full.headers().get("content-type").and_then(|v| v.to_str().ok()),
        Some("video/mp4")
    );
    assert_eq!(r_full.bytes().await.unwrap().as_ref(), payload.as_slice());

    let r_part = http
        .get(&url)
        .header("Range", "bytes=100-199")
        .send()
        .await
        .unwrap();
    assert_eq!(r_part.status(), reqwest::StatusCode::PARTIAL_CONTENT);
    assert_eq!(
        r_part.headers().get("content-range").and_then(|v| v.to_str().ok()),
        Some("bytes 100-199/1024")
    );
    assert_eq!(r_part.bytes().await.unwrap().as_ref(), &payload[100..=199]);

    let r_oob = http
        .get(&url)
        .header("Range", "bytes=9999-10000")
        .send()
        .await
        .unwrap();
    assert_eq!(r_oob.status(), reqwest::StatusCode::RANGE_NOT_SATISFIABLE);

    server_task.abort();
    engine.prepare_shutdown();
    let _ = std::fs::remove_dir_all(&tmp_dir);
}
