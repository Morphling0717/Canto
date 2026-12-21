pub mod auth;
pub mod playercap;
pub mod proxy;
pub mod remote;
pub mod routes;
pub mod ws;

#[cfg(test)]
mod tests;

pub(crate) use auth::ensure_json_utf8_charset;
pub use auth::{
    ServerAuthState, CONTROL_TOKEN_HEADER, FOCUS_TOKEN_FILE, FOCUS_TOKEN_HEADER,
    REDACTED_OBS_PASSWORD,
};

use axum::Router;
use firefly_core::FireflyEngine;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;

/// Build the 3-tier Axum router with a fresh random `ServerAuthState`.
pub fn build_router(engine: Arc<FireflyEngine>, static_dist_dir: Option<PathBuf>) -> Router {
    let playercap_rt = playercap::PlayerCapRuntime::new(Arc::clone(&engine));
    build_router_with_playercap(engine, static_dist_dir, playercap_rt)
}

/// Build the 3-tier Axum router with a caller-shared `PlayerCapRuntime` and fresh auth tokens.
pub fn build_router_with_playercap(
    engine: Arc<FireflyEngine>,
    static_dist_dir: Option<PathBuf>,
    playercap_rt: Arc<playercap::PlayerCapRuntime>,
) -> Router {
    let auth = ServerAuthState::generate();
    build_router_with_auth(engine, static_dist_dir, playercap_rt, auth)
}

/// Build the 3-tier Axum router with explicit `ServerAuthState` (used by `spawn_server*` & tests).
pub fn build_router_with_auth(
    engine: Arc<FireflyEngine>,
    static_dist_dir: Option<PathBuf>,
    playercap_rt: Arc<playercap::PlayerCapRuntime>,
    auth: ServerAuthState,
) -> Router {
    routes::compose_router(engine, static_dist_dir, playercap_rt, auth)
}

/// Spawn the Axum HTTP + WebSocket + Media Proxy server in the background.
pub fn spawn_server(
    engine: Arc<FireflyEngine>,
    port: u16,
    allow_lan: bool,
    static_dist_dir: Option<PathBuf>,
) -> tokio::task::JoinHandle<()> {
    let playercap_rt = playercap::PlayerCapRuntime::new(Arc::clone(&engine));
    spawn_server_with_playercap(engine, port, allow_lan, static_dist_dir, playercap_rt)
}

/// Spawn the Axum HTTP + WebSocket + Media Proxy server alongside a caller-shared `PlayerCapRuntime`
/// so desktop shells (Tauri) can query live PlayerCap v4 server metrics directly via IPC.
pub fn spawn_server_with_playercap(
    engine: Arc<FireflyEngine>,
    port: u16,
    allow_lan: bool,
    static_dist_dir: Option<PathBuf>,
    playercap_rt: Arc<playercap::PlayerCapRuntime>,
) -> tokio::task::JoinHandle<()> {
    let remote_hub = remote::RemoteHub::new(engine.data_dir().to_path_buf(), port, allow_lan);
    spawn_server_with_remote(engine, port, allow_lan, static_dist_dir, playercap_rt, remote_hub)
}

/// Spawn the Axum HTTP + WebSocket + Media Proxy server sharing both `PlayerCapRuntime` and
/// `RemoteHub` with the desktop Tauri shell (for live pairing QR, device management, mDNS & UDP).
pub fn spawn_server_with_remote(
    engine: Arc<FireflyEngine>,
    port: u16,
    allow_lan: bool,
    static_dist_dir: Option<PathBuf>,
    playercap_rt: Arc<playercap::PlayerCapRuntime>,
    remote_hub: Arc<remote::RemoteHub>,
) -> tokio::task::JoinHandle<()> {
    spawn_server_with_remote_and_ready(
        engine,
        port,
        allow_lan,
        static_dist_dir,
        playercap_rt,
        remote_hub,
        None,
    )
}

/// Same as [`spawn_server_with_remote`], plus an optional oneshot channel signaled with `true`
/// immediately after `TcpListener::bind` succeeds (or `false` if binding fails).
pub fn spawn_server_with_remote_and_ready(
    engine: Arc<FireflyEngine>,
    port: u16,
    allow_lan: bool,
    static_dist_dir: Option<PathBuf>,
    playercap_rt: Arc<playercap::PlayerCapRuntime>,
    remote_hub: Arc<remote::RemoteHub>,
    ready_tx: Option<tokio::sync::oneshot::Sender<bool>>,
) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        let _pc_supervisor = playercap::spawn_playercap_supervisor(Arc::clone(&playercap_rt));

        remote_hub.set_runtime_network(port, allow_lan);
        if allow_lan {
            remote_hub.start_mdns();
            let _udp_handle = remote_hub.spawn_udp_discovery();
        }

        let auth = ServerAuthState::generate().with_remote_hub(Arc::clone(&remote_hub));
        let host = if allow_lan {
            [0, 0, 0, 0]
        } else {
            [127, 0, 0, 1]
        };
        let addr = SocketAddr::from((host, port));
        let app = build_router_with_auth(
            Arc::clone(&engine),
            static_dist_dir,
            playercap_rt,
            auth.clone(),
        );

        match tokio::net::TcpListener::bind(addr).await {
            Ok(listener) => {
                // Record active port & local focus token ONLY after binding succeeds so
                // single-instance focus signals never target an unrelated app on a conflicted port
                // and cannot be forged by browser JS or LAN peers.
                let data_dir = engine.data_dir();
                let _ = write_file_atomic(&data_dir.join("runtime_port"), port.to_string().as_bytes());
                let _ = write_file_atomic(
                    &data_dir.join(FOCUS_TOKEN_FILE),
                    auth.focus_token().as_bytes(),
                );
                tracing::info!("Canto local server listening on http://{addr}");
                if let Some(tx) = ready_tx {
                    let _ = tx.send(true);
                }
                if let Err(err) = axum::serve(
                    listener,
                    app.into_make_service_with_connect_info::<SocketAddr>(),
                )
                .await
                {
                    tracing::error!(%err, "Axum server exited with error");
                }
            }
            Err(err) => {
                tracing::error!(%err, %addr, "Failed to bind Canto server port");
                if let Some(tx) = ready_tx {
                    let _ = tx.send(false);
                }
                engine.emit_toast(
                    "error",
                    "本地 OBS / API 服务端口被占用",
                    format!("端口 {port} 启动失败（{err}），请关闭占用该端口的程序后重启歌匣"),
                );
            }
        }
    })
}

fn write_file_atomic(path: &std::path::Path, bytes: &[u8]) -> std::io::Result<()> {
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, bytes)?;
    match std::fs::rename(&tmp, path) {
        Ok(()) => Ok(()),
        Err(_) => {
            // On Windows, `rename` may fail if another reader transiently holds the destination;
            // fall back to direct write and clean up the temporary file.
            let res = std::fs::write(path, bytes);
            let _ = std::fs::remove_file(&tmp);
            res
        }
    }
}
