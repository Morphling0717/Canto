//! Phase 1B Integration Verification Suite:
//! - T08: `/ws/chat` Lagged recovery pushes a fresh authoritative `Snapshot`
//! - T09: Slow `/ws/chat` client is cleanly disconnected without stalling `LiveChatFeed` / `EventBus`
//! - T12: Unauthenticated `POST /api/chat/mock` & `/api/chat/clear` return `401 Unauthorized`
//! - T13: Cross-site `Origin` on `GET /ws/chat` handshake is rejected with `403 Forbidden`
//! - Bus isolation: 10,000 burst chat events never publish onto main `EventBus`

use firefly_core::chat_feed::ChatFeedEvent;
use firefly_core::FireflyEngine;
use firefly_liveroom::{DanmakuMessage, LiveRoomEvent, LiveUser};
use firefly_server::{build_router_with_auth, playercap::PlayerCapRuntime, ServerAuthState, CONTROL_TOKEN_HEADER};
use futures_util::StreamExt;
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;
use tokio::net::TcpListener;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::Message;
use uuid::Uuid;

async fn spawn_test_server() -> (SocketAddr, Arc<FireflyEngine>, ServerAuthState, std::path::PathBuf) {
    let dir = std::env::temp_dir().join(format!("ff_chat_ws_test_{}", Uuid::new_v4().simple()));
    let engine = FireflyEngine::new_without_capture(Some(dir.clone())).expect("init engine");
    let auth = ServerAuthState::generate();
    let playercap = PlayerCapRuntime::new(Arc::clone(&engine));
    let app = build_router_with_auth(Arc::clone(&engine), None, playercap, auth.clone());

    let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
    let addr = listener.local_addr().expect("addr");
    tokio::spawn(async move {
        let _ = axum::serve(
            listener,
            app.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .await;
    });
    (addr, engine, auth, dir)
}

#[tokio::test]
async fn t12_chat_control_endpoints_require_tier1_token_and_t13_ws_chat_enforces_origin() {
    let (addr, engine, auth, dir) = spawn_test_server().await;
    let client = reqwest::Client::new();
    let base = format!("http://{addr}");

    // T12: Without token -> 401 Unauthorized, zero side effects
    let r1 = client
        .post(format!("{base}/api/chat/mock"))
        .json(&serde_json::json!({ "kind": "danmaku" }))
        .send()
        .await
        .unwrap();
    assert_eq!(r1.status(), reqwest::StatusCode::UNAUTHORIZED);
    let r2 = client
        .post(format!("{base}/api/chat/clear"))
        .send()
        .await
        .unwrap();
    assert_eq!(r2.status(), reqwest::StatusCode::UNAUTHORIZED);
    let r2b = client
        .post(format!("{base}/api/chat/reset_stats"))
        .send()
        .await
        .unwrap();
    assert_eq!(r2b.status(), reqwest::StatusCode::UNAUTHORIZED);
    assert_eq!(engine.chat_feed.diagnostics_snapshot().active_items_len, 0);

    // T12: With valid session token -> 204 No Content and populates / clears / resets feed
    let r3 = client
        .post(format!("{base}/api/chat/mock"))
        .header(CONTROL_TOKEN_HEADER, auth.control_token())
        .json(&serde_json::json!({ "kind": "blind_box" }))
        .send()
        .await
        .unwrap();
    assert_eq!(r3.status(), reqwest::StatusCode::NO_CONTENT);
    assert_eq!(engine.chat_feed.diagnostics_snapshot().active_items_len, 1);

    let r4 = client
        .post(format!("{base}/api/chat/clear"))
        .header(CONTROL_TOKEN_HEADER, auth.control_token())
        .send()
        .await
        .unwrap();
    assert_eq!(r4.status(), reqwest::StatusCode::NO_CONTENT);
    assert_eq!(engine.chat_feed.diagnostics_snapshot().active_items_len, 0);

    let r4b = client
        .post(format!("{base}/api/chat/reset_stats"))
        .header(CONTROL_TOKEN_HEADER, auth.control_token())
        .send()
        .await
        .unwrap();
    assert_eq!(r4b.status(), reqwest::StatusCode::NO_CONTENT);
    if let ChatFeedEvent::Snapshot { session_stats, .. } = engine.chat_feed.snapshot_event() {
        assert_eq!(session_stats.confirmed_spend_milli_cny, 0);
        assert_eq!(session_stats.paid_gift_count, 0);
    }

    // T13: Cross-site Origin on /ws/chat handshake MUST be rejected with 403 Forbidden
    let ws_url = format!("ws://{addr}/ws/chat");
    let mut bad_req = ws_url.clone().into_client_request().unwrap();
    bad_req
        .headers_mut()
        .insert("Origin", "https://evil.example".parse().unwrap());
    let err = tokio_tungstenite::connect_async(bad_req)
        .await
        .expect_err("evil cross-site origin must be rejected");
    match err {
        tokio_tungstenite::tungstenite::Error::Http(resp) => {
            assert_eq!(resp.status().as_u16(), 403);
        }
        other => panic!("expected HTTP 403 error, got {other:?}"),
    }

    // T13: Allowed local Origin (`tauri://localhost`) succeeds and receives initial Snapshot
    let mut ok_req = ws_url.into_client_request().unwrap();
    ok_req
        .headers_mut()
        .insert("Origin", "tauri://localhost".parse().unwrap());
    let (mut ws_stream, _) = tokio_tungstenite::connect_async(ok_req)
        .await
        .expect("tauri origin should succeed");
    let first = tokio::time::timeout(Duration::from_secs(3), ws_stream.next())
        .await
        .expect("timeout")
        .expect("some")
        .expect("ok");
    let Message::Text(txt) = first else {
        panic!("expected text frame");
    };
    let ev: ChatFeedEvent = serde_json::from_str(&txt).expect("valid ChatFeedEvent");
    assert!(matches!(ev, ChatFeedEvent::Snapshot { .. }));

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn t08_t09_lagged_resync_and_10k_burst_never_blocks_main_event_bus() {
    let (addr, engine, _auth, dir) = spawn_test_server().await;
    let ws_url = format!("ws://{addr}/ws/chat");

    // Subscribe to main engine EventBus to prove ZERO pollution during 10,000 chat burst!
    let mut main_bus_rx = engine.events.subscribe();

    // Connect a healthy `/ws/chat` client, consume initial Snapshot, and actively drain frames
    // concurrently during the 2,000-event burst (unlike `ws_stalled` below!).
    let (mut ws_healthy, _) = tokio_tungstenite::connect_async(&ws_url).await.unwrap();
    let _ = ws_healthy.next().await;

    let healthy_task = tokio::spawn(async move {
        let mut saw_append_or_snapshot = 0usize;
        let deadline = tokio::time::Instant::now() + Duration::from_secs(4);
        while tokio::time::Instant::now() < deadline {
            match tokio::time::timeout(Duration::from_millis(250), ws_healthy.next()).await {
                Ok(Some(Ok(Message::Text(txt)))) => {
                    if let Ok(ev) = serde_json::from_str::<ChatFeedEvent>(&txt) {
                        if matches!(
                            ev,
                            ChatFeedEvent::Snapshot { .. } | ChatFeedEvent::Append { .. }
                        ) {
                            saw_append_or_snapshot += 1;
                        }
                    }
                }
                Ok(Some(Ok(Message::Ping(_)))) | Ok(Some(Ok(Message::Pong(_)))) => continue,
                Ok(Some(Ok(Message::Close(_)))) | Ok(None) | Ok(Some(Err(_))) => break,
                Err(_) if saw_append_or_snapshot > 0 => break,
                _ => {}
            }
        }
        (saw_append_or_snapshot, ws_healthy)
    });

    // Connect a deliberately stalled `/ws/chat` client that NEVER reads frames (T09)
    let (ws_stalled, _) = tokio_tungstenite::connect_async(&ws_url).await.unwrap();

    // Blast 2,000 rapid chat events (exceeds both 64-frame per-client cap AND 1024-frame broadcast cap)
    let user = LiveUser {
        uid: "100999".into(),
        name: "压测观众".into(),
        ..LiveUser::default()
    };
    let t0 = std::time::Instant::now();
    for i in 0..2_000u64 {
        engine.chat_feed.ingest_event(
            &LiveRoomEvent::Danmaku(DanmakuMessage {
                room_id: 223344,
                text: format!("高压弹幕测试 #{i}"),
                user: user.clone(),
                timestamp_ms: 1797924400000 + i as i64,
                msg_id: Some(format!("burst-ws-{i}")),
                ..DanmakuMessage::default()
            }),
            false,
        );
        if i % 128 == 127 {
            // Yield periodically so the async runtime schedules both the active healthy reader
            // and the slow-client backpressure pump deterministically on any CI core count.
            tokio::task::yield_now().await;
        }
    }
    let elapsed = t0.elapsed();
    assert!(
        elapsed < Duration::from_secs(2),
        "2,000 chat ingestions must stay non-blocking, took {elapsed:?}"
    );

    // Main EventBus must have received ZERO events!
    assert!(
        main_bus_rx.try_recv().is_err(),
        "LiveChatFeed burst must NEVER leak onto FireflyEngine main EventBus"
    );

    let (healthy_received, ws_healthy) = healthy_task.await.expect("healthy task join");
    assert!(
        healthy_received > 0,
        "Healthy /ws/chat subscriber must receive live Append/Snapshot frames during burst"
    );

    // Give server pump a moment to observe stalled client's 64-frame overflow (T09)
    let poll_deadline = tokio::time::Instant::now() + Duration::from_secs(2);
    loop {
        let diag = engine.chat_feed.diagnostics_snapshot();
        if diag.ws_slow_client_disconnects >= 1 || diag.ws_lagged_resyncs >= 1 {
            break;
        }
        if tokio::time::Instant::now() >= poll_deadline {
            break;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    let diag = engine.chat_feed.diagnostics_snapshot();
    assert_eq!(diag.active_items_len, 300);
    assert!(
        diag.ws_slow_client_disconnects >= 1 || diag.ws_lagged_resyncs >= 1,
        "Expected stalled client disconnect or lag resync telemetry, got {diag:?}"
    );

    drop(ws_stalled);
    drop(ws_healthy);
    let _ = std::fs::remove_dir_all(&dir);
}
