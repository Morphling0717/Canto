//! Tier 2 — Local OS Single-Instance Wakeup Surface.
//!
//! Strictly requires BOTH loopback peer IP AND the per-session `X-Canto-Focus-Token`
//! read from `{data_dir}/runtime_focus_token` (unreadable from browser JS or LAN peers).

use crate::auth::{is_loopback_peer, ServerAuthState, FOCUS_TOKEN_HEADER};
use axum::extract::State;
use axum::http::{Extensions, HeaderMap, StatusCode};
use axum::response::IntoResponse;
use axum::routing::post;
use axum::Router;
use firefly_core::FireflyEngine;
use std::sync::Arc;

pub fn router(auth: ServerAuthState) -> Router<Arc<FireflyEngine>> {
    Router::new().route(
        "/api/system/focus_window",
        post(
            move |ext: Extensions, headers: HeaderMap, State(engine): State<Arc<FireflyEngine>>| {
                let auth = auth.clone();
                async move { api_focus_window(ext, headers, engine, auth).await }
            },
        ),
    )
}

async fn api_focus_window(
    ext: Extensions,
    headers: HeaderMap,
    engine: Arc<FireflyEngine>,
    auth: ServerAuthState,
) -> impl IntoResponse {
    if !is_loopback_peer(&ext) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let valid_token = headers
        .get(FOCUS_TOKEN_HEADER)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|tok| auth.verify_focus_token(tok));
    if !valid_token {
        return StatusCode::FORBIDDEN.into_response();
    }
    engine.request_focus_main_window();
    StatusCode::NO_CONTENT.into_response()
}
