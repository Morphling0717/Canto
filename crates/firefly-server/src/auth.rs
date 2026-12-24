//! Session authentication, loopback/CORS policy, HTTP snapshot minimization,
//! and host-config sanitization for Canto's 3-tier HTTP/WS server.

use crate::remote::RemoteHub;
use axum::extract::{ConnectInfo, State};
use axum::http::{header, Extensions, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Json};
use firefly_core::config::AppConfig;
use firefly_core::event::EngineEvent;
use firefly_core::model::StageSnapshot;
use rand::RngCore;
use std::net::{IpAddr, SocketAddr};
use std::sync::Arc;
use url::{Host, Url};

/// HTTP header carrying the per-session control capability token for Tier 1 routes.
pub const CONTROL_TOKEN_HEADER: &str = "x-canto-token";
/// HTTP header carrying the per-session local-IPC focus token for Tier 2 routes.
pub const FOCUS_TOKEN_HEADER: &str = "x-canto-focus-token";
/// Filename inside `{data_dir}` storing the active local focus token for single-instance wakeup.
pub const FOCUS_TOKEN_FILE: &str = "runtime_focus_token";

/// Placeholder sentinel returned over HTTP/WS instead of the plaintext OBS WebSocket password.
pub use firefly_core::config::REDACTED_OBS_PASSWORD;

/// Authenticated caller identity attached to Tier 1 request extensions by `require_control_token`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ControlCaller {
    Session,
    Device(String),
}

/// Per-server-session authentication material.
///
/// Never logged or exposed to OBS Renderer pages (`/overlay.html`, `/effect.html`).
/// Supports both the ephemeral per-session `control_token` and persistent SHA-256 paired
/// mobile remote device tokens managed by `RemoteHub`.
#[derive(Clone)]
pub struct ServerAuthState {
    control_token: Arc<String>,
    focus_token: Arc<String>,
    remote_hub: Option<Arc<RemoteHub>>,
}

impl std::fmt::Debug for ServerAuthState {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ServerAuthState")
            .field("control_token", &"<redacted>")
            .field("focus_token", &"<redacted>")
            .field("has_remote_hub", &self.remote_hub.is_some())
            .finish()
    }
}

impl ServerAuthState {
    /// Generate fresh 256-bit cryptographically random session tokens via OS CSPRNG.
    pub fn generate() -> Self {
        Self {
            control_token: Arc::new(random_hex_256()),
            focus_token: Arc::new(random_hex_256()),
            remote_hub: None,
        }
    }

    /// Attach a `RemoteHub` so paired mobile device tokens are accepted alongside the session token.
    pub fn with_remote_hub(mut self, hub: Arc<RemoteHub>) -> Self {
        self.remote_hub = Some(hub);
        self
    }

    pub fn remote_hub(&self) -> Option<&Arc<RemoteHub>> {
        self.remote_hub.as_ref()
    }

    /// Return the session control token (for in-memory handoff or automated tests; never log).
    pub fn control_token(&self) -> &str {
        &self.control_token
    }

    /// Return the local single-instance focus token (written to `{data_dir}/runtime_focus_token`).
    pub fn focus_token(&self) -> &str {
        &self.focus_token
    }

    /// Verify a candidate control token in constant time and resolve its caller identity.
    pub fn verify_control_token_identity(&self, candidate: &str) -> Option<ControlCaller> {
        let trimmed = candidate.trim();
        if constant_time_eq(self.control_token.as_bytes(), trimmed.as_bytes()) {
            return Some(ControlCaller::Session);
        }
        if let Some(ref hub) = self.remote_hub {
            if let Some(device_id) = hub.verify_device_token(trimmed) {
                return Some(ControlCaller::Device(device_id));
            }
        }
        None
    }

    /// Verify a candidate control token in constant time.
    pub fn verify_control_token(&self, candidate: &str) -> bool {
        self.verify_control_token_identity(candidate).is_some()
    }

    /// Verify a candidate single-instance focus token in constant time.
    pub fn verify_focus_token(&self, candidate: &str) -> bool {
        constant_time_eq(self.focus_token.as_bytes(), candidate.trim().as_bytes())
    }
}

fn random_hex_256() -> String {
    let mut bytes = [0u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    hex::encode(bytes)
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

/// Extract a control token from `X-Canto-Token`, `Authorization: Bearer ...`, or `?token=...`.
pub fn extract_control_token(headers: &HeaderMap, raw_query: Option<&str>) -> Option<String> {
    if let Some(val) = headers.get(CONTROL_TOKEN_HEADER).and_then(|v| v.to_str().ok()) {
        let trimmed = val.trim();
        if !trimmed.is_empty() {
            return Some(trimmed.to_string());
        }
    }
    if let Some(auth) = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
    {
        let trimmed = auth.trim();
        if trimmed.len() > 7 && trimmed[..7].eq_ignore_ascii_case("bearer ") {
            let tok = trimmed[7..].trim();
            if !tok.is_empty() {
                return Some(tok.to_string());
            }
        }
    }
    if let Some(query) = raw_query {
        for (k, v) in url::form_urlencoded::parse(query.as_bytes()) {
            if k == "token" {
                let trimmed = v.trim();
                if !trimmed.is_empty() {
                    return Some(trimmed.to_string());
                }
            }
        }
    }
    None
}

/// Axum middleware enforcing Tier 1 (`Remote Controller`) token authentication.
pub async fn require_control_token(
    State(auth): State<ServerAuthState>,
    mut req: axum::extract::Request,
    next: axum::middleware::Next,
) -> axum::response::Response {
    let candidate = extract_control_token(req.headers(), req.uri().query());
    if let Some(caller) = candidate
        .as_deref()
        .and_then(|tok| auth.verify_control_token_identity(tok))
    {
        if let ControlCaller::Device(ref dev_id) = caller {
            if let Some(hub) = auth.remote_hub() {
                let peer_ip = req
                    .extensions()
                    .get::<ConnectInfo<SocketAddr>>()
                    .map(|ConnectInfo(sa)| sa.ip().to_string());
                hub.touch_device_seen(dev_id, peer_ip);
            }
        }
        req.extensions_mut().insert(caller);
        if let Some(hub) = auth.remote_hub() {
            req.extensions_mut().insert(Arc::clone(hub));
        }
        return next.run(req).await;
    }
    (
        StatusCode::UNAUTHORIZED,
        Json(serde_json::json!({
            "error": "安全限制：需要有效的播控会话令牌（X-Canto-Token）"
        })),
    )
        .into_response()
}

/// Ensure all `application/json` responses explicitly advertise `charset=utf-8` so legacy HTTP
/// clients (such as Windows PowerShell 5.1 `Invoke-RestMethod`) never fall back to ISO-8859-1
/// and corrupt non-ASCII UTF-8 strings into mojibake.
pub(crate) async fn ensure_json_utf8_charset(
    req: axum::extract::Request,
    next: axum::middleware::Next,
) -> axum::response::Response {
    let mut resp = next.run(req).await;
    if let Some(ct) = resp.headers().get(header::CONTENT_TYPE) {
        if let Ok(ct_str) = ct.to_str() {
            if ct_str.trim().eq_ignore_ascii_case("application/json") {
                resp.headers_mut().insert(
                    header::CONTENT_TYPE,
                    HeaderValue::from_static("application/json; charset=utf-8"),
                );
            }
        }
    }
    resp
}

/// Redact secrets AND strip host-only filesystem paths / connection metadata from configs
/// exposed over HTTP (`/api/snapshot`, `/ws`, `/api/system/backup`) so OBS and LAN peers
/// never see host paths, Windows usernames, room credentials, or OBS WebSocket targets.
pub fn redact_config_for_http(cfg: &mut AppConfig) {
    cfg.redact_secrets();
    cfg.mpv_path.clear();
    cfg.mpv_extra_args.clear();
    cfg.local_music_dirs.clear();
    cfg.textinfo.output_dir.clear();
    cfg.obs_ws.host.clear();
    cfg.saved_rooms.clear();
}

pub fn redact_snapshot(mut snap: StageSnapshot) -> StageSnapshot {
    redact_config_for_http(&mut snap.config);
    snap
}

pub fn redact_event(ev: EngineEvent) -> EngineEvent {
    match ev {
        EngineEvent::Snapshot(s) => EngineEvent::Snapshot(redact_snapshot(s)),
        EngineEvent::ConfigUpdated(mut c) => {
            redact_config_for_http(&mut c);
            EngineEvent::ConfigUpdated(c)
        }
        other => other,
    }
}

/// Enforce host-security invariants on ANY config or backup submitted over HTTP (even loopback!):
/// host paths, executable launch arguments, OBS/room credentials, bind settings, PlayerCap
/// server config, and developer debug settings may ONLY be changed via native Tauri IPC.
pub fn sanitize_http_config(cfg: &mut AppConfig, current: &AppConfig) {
    cfg.restore_redacted_secrets(current);
    cfg.audio_backend = current.audio_backend;
    cfg.mpv_path = current.mpv_path.clone();
    cfg.mpv_extra_args = current.mpv_extra_args.clone();
    cfg.textinfo.output_dir = current.textinfo.output_dir.clone();
    cfg.local_music_dirs = current.local_music_dirs.clone();
    cfg.obs_ws = current.obs_ws.clone();
    cfg.saved_rooms = current.saved_rooms.clone();
    cfg.server_port = current.server_port;
    cfg.allow_lan_remote = current.allow_lan_remote;
    cfg.playercap_compat = current.playercap_compat.clone();
    cfg.privileged_uids = current.privileged_uids.clone();
    cfg.privilege_notice_acknowledged = current.privilege_notice_acknowledged;
}

pub fn is_loopback_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => v4.is_loopback(),
        IpAddr::V6(v6) => {
            v6.is_loopback() || v6.to_ipv4_mapped().is_some_and(|v4| v4.is_loopback())
        }
    }
}

pub fn is_loopback_peer(ext: &Extensions) -> bool {
    ext.get::<ConnectInfo<SocketAddr>>()
        .map(|ConnectInfo(sa)| is_loopback_ip(sa.ip()))
        .unwrap_or(false)
}

pub fn is_lan_or_loopback_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => v4.is_loopback() || v4.is_private() || v4.is_link_local(),
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return v4.is_loopback() || v4.is_private() || v4.is_link_local();
            }
            let segs = v6.segments();
            v6.is_loopback()
                || (segs[0] & 0xfe00) == 0xfc00
                || (segs[0] & 0xffc0) == 0xfe80
        }
    }
}

/// Restrict browser CORS to local/Tauri/LAN/same-host origins on API endpoints while allowing
/// media/image/font/effect renderer routes (which return explicit `ACAO: *` for OBS Canvas).
pub fn is_allowed_cors_origin(origin: &HeaderValue, req: &axum::http::request::Parts) -> bool {
    let path = req.uri.path();
    if path.starts_with("/proxy/")
        || path.starts_with("/api/capture/cover/")
        || path.starts_with("/api/fonts/")
        || path.starts_with("/effects/")
        || path.starts_with("/custom-emotes/")
        || path == "/overlay.html"
        || path == "/overlay"
        || path == "/effect.html"
        || path == "/effect"
    {
        return true;
    }
    is_allowed_ws_origin(origin, req.headers.get(header::HOST))
}

/// Strict Origin validation for WebSocket handshakes (such as `GET /ws/chat`, where browsers skip
/// CORS preflight). Allows loopback, Tauri (`tauri://localhost` / `http://tauri.localhost`),
/// private LAN hosts, and exact same-Host origins; rejects arbitrary public websites with `403`.
pub fn is_allowed_ws_origin(origin: &HeaderValue, host_header: Option<&HeaderValue>) -> bool {
    let Ok(origin_str) = origin.to_str() else {
        return false;
    };
    let Ok(parsed) = Url::parse(origin_str) else {
        return false;
    };
    match parsed.scheme() {
        "tauri" => return parsed.host_str() == Some("localhost"),
        "http" | "https" => {}
        _ => return false,
    }
    if let Some(req_host) = host_header.and_then(|v| v.to_str().ok()) {
        let req_host_only = req_host
            .strip_prefix('[')
            .and_then(|s| s.split(']').next())
            .unwrap_or_else(|| req_host.split(':').next().unwrap_or(req_host));
        if parsed
            .host_str()
            .is_some_and(|h| h.eq_ignore_ascii_case(req_host_only))
        {
            return true;
        }
    }
    match parsed.host() {
        Some(Host::Ipv4(v4)) => is_lan_or_loopback_ip(IpAddr::V4(v4)),
        Some(Host::Ipv6(v6)) => is_lan_or_loopback_ip(IpAddr::V6(v6)),
        Some(Host::Domain(dom)) => {
            let lower = dom.trim_end_matches('.').to_ascii_lowercase();
            lower == "localhost"
                || lower == "tauri.localhost"
                || lower.ends_with(".localhost")
                || lower.ends_with(".local")
        }
        None => false,
    }
}
