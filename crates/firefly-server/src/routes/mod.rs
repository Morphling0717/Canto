//! 3-tier HTTP/WS route composition:
//! - Tier 0 (`obs_readonly`): OBS & Dual-PC LAN read-only rendering surface (no token required).
//! - Tier 1 (`control`): Session-token authenticated remote control surface (`require_control_token`).
//! - Tier 2 (`local_ipc`): Loopback + local focus-token wakeup surface for single-instance desktop UX.

pub mod control;
pub mod local_ipc;
pub mod obs_readonly;

use crate::auth::{
    ensure_json_utf8_charset, is_allowed_cors_origin, require_control_token, ServerAuthState,
};
use crate::playercap::PlayerCapRuntime;
use axum::Router;
use firefly_core::FireflyEngine;
use std::path::PathBuf;
use std::sync::Arc;
use tower_http::cors::{AllowOrigin, Any, CorsLayer};

pub fn compose_router(
    engine: Arc<FireflyEngine>,
    static_dist_dir: Option<PathBuf>,
    playercap_rt: Arc<PlayerCapRuntime>,
    auth: ServerAuthState,
) -> Router {
    let cors = CorsLayer::new()
        .allow_origin(AllowOrigin::predicate(is_allowed_cors_origin))
        .allow_methods(Any)
        .allow_headers(Any);

    let tier0_obs = obs_readonly::router(static_dist_dir, playercap_rt);
    let tier1_control = control::router().layer(axum::middleware::from_fn_with_state(
        auth.clone(),
        require_control_token,
    ));
    let tier2_local = local_ipc::router(auth);

    Router::new()
        .merge(tier1_control)
        .merge(tier2_local)
        .merge(tier0_obs)
        .layer(axum::middleware::from_fn(ensure_json_utf8_charset))
        .layer(cors)
        .with_state(engine)
}
