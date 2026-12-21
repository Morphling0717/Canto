//! Tier 0 public bootstrap & pairing exchange routes for Canto Mobile Remote:
//! - `GET /connect`: User-Agent aware entry point (routes Android to APK guide when an APK
//!   is cached/published in Phase 2, or directly to `/remote.html#pair=<code>` for iOS/HarmonyOS/Web).
//! - `GET /download/canto-remote.apk`: streams local cached APK or redirects to configured mirror URL.
//! - `GET /remote` & `GET /remote.html`: serves the isolated PWA mobile remote entry with `no-store`.
//! - `GET /remote-manifest.json`: serves the PWA Web App Manifest (`display: "standalone"`).
//! - `GET /api/remote/discover`: non-sensitive service metadata for LAN discovery.
//! - `POST /api/remote/pair`: exchanges a short-lived QR `pair_code` for a persistent `device_token`.

use crate::remote::{ApkTarget, PairExchangeError, RemoteHub};
use axum::body::Body;
use axum::extract::{ConnectInfo, Query, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{Html, IntoResponse, Json, Redirect, Response};
use axum::routing::{get, post};
use axum::Router;
use firefly_core::FireflyEngine;
use serde::Deserialize;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;

#[derive(Debug, Deserialize)]
struct ConnectQuery {
    #[serde(default)]
    pair: Option<String>,
    #[serde(default)]
    web: Option<String>,
}

#[derive(Debug, Deserialize)]
struct PairRequest {
    pair_code: String,
    #[serde(default)]
    device_name: Option<String>,
    #[serde(default)]
    platform: Option<String>,
}

pub fn router(
    static_dist_dir: Option<PathBuf>,
    remote_hub: Arc<RemoteHub>,
) -> Router<Arc<FireflyEngine>> {
    let hub_connect = Arc::clone(&remote_hub);
    let hub_apk = Arc::clone(&remote_hub);
    let hub_discover = Arc::clone(&remote_hub);
    let hub_pair = Arc::clone(&remote_hub);
    let remote_html_path = static_dist_dir.as_ref().map(|d| d.join("remote.html"));
    let remote_html_path_alias = remote_html_path.clone();

    Router::new()
        .route(
            "/connect",
            get(move |headers: HeaderMap, Query(q): Query<ConnectQuery>| {
                let hub = Arc::clone(&hub_connect);
                async move { handle_connect(hub, headers, q) }
            }),
        )
        .route(
            "/download/canto-remote.apk",
            get(move || {
                let hub = Arc::clone(&hub_apk);
                async move { handle_download_apk(hub).await }
            }),
        )
        .route(
            "/remote",
            get(move || {
                let path = remote_html_path_alias.clone();
                async move { serve_remote_html(path).await }
            }),
        )
        .route(
            "/remote.html",
            get(move || {
                let path = remote_html_path.clone();
                async move { serve_remote_html(path).await }
            }),
        )
        .route("/remote-manifest.json", get(serve_remote_manifest))
        .route(
            "/api/remote/discover",
            get(move || {
                let hub = Arc::clone(&hub_discover);
                async move {
                    let info = tokio::task::spawn_blocking(move || hub.discover_info())
                        .await
                        .unwrap_or_else(|_| crate::remote::RemoteDiscoverInfo {
                            app: "Canto".to_string(),
                            version: env!("CARGO_PKG_VERSION").to_string(),
                            protocol_version: crate::remote::REMOTE_PROTOCOL_VERSION,
                            mdns_host: crate::remote::REMOTE_MDNS_HOST.to_string(),
                            preferred_ip: "127.0.0.1".to_string(),
                            lan_ips: Vec::new(),
                            port: 0,
                            apk_available: false,
                            apk_download_path: None,
                        });
                    Json(info)
                }
            }),
        )
        .route(
            "/api/remote/pair",
            post(
                move |State(engine): State<Arc<FireflyEngine>>,
                      ext: axum::http::Extensions,
                      headers: HeaderMap,
                      Json(req): Json<PairRequest>| {
                    let hub = Arc::clone(&hub_pair);
                    async move { handle_pair_exchange(engine, hub, ext, headers, req).await }
                },
            ),
        )
}

fn is_android_ua(ua: &str) -> bool {
    let lower = ua.to_ascii_lowercase();
    lower.contains("android") && !lower.contains("harmonyos next") && !lower.contains("openharmony")
}

fn sanitize_pair_param(raw: Option<&str>) -> String {
    raw.unwrap_or("")
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .take(64)
        .collect()
}

fn handle_connect(hub: Arc<RemoteHub>, headers: HeaderMap, q: ConnectQuery) -> Response {
    let pair = sanitize_pair_param(q.pair.as_deref());
    let force_web = q.web.as_deref() == Some("1") || q.web.as_deref() == Some("true");
    let ua = headers
        .get(header::USER_AGENT)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");

    let web_target = if pair.is_empty() {
        "/remote.html".to_string()
    } else {
        format!("/remote.html#pair={pair}")
    };

    if !force_web && is_android_ua(ua) {
        if let Some(apk_target) = hub.apk_download_target() {
            let source_badge = match apk_target {
                ApkTarget::LocalFile(_) => "局域网缓存秒传 · 零公网流量",
                ApkTarget::MirrorUrl(_) => "官方高速镜像直连 · 零应用商店",
            };
            let html = render_android_download_landing(&web_target, source_badge, &pair);
            return (
                [(header::CACHE_CONTROL, HeaderValue::from_static("no-store"))],
                Html(html),
            )
                .into_response();
        }
    }

    let mut resp = Redirect::temporary(&web_target).into_response();
    resp.headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    resp
}

async fn handle_download_apk(hub: Arc<RemoteHub>) -> Response {
    match hub.apk_download_target() {
        Some(ApkTarget::LocalFile(path)) => match tokio::fs::read(&path).await {
            Ok(bytes) => Response::builder()
                .status(StatusCode::OK)
                .header(
                    header::CONTENT_TYPE,
                    "application/vnd.android.package-archive",
                )
                .header(
                    header::CONTENT_DISPOSITION,
                    "attachment; filename=\"CantoRemote.apk\"",
                )
                .header(header::CONTENT_LENGTH, bytes.len())
                .header(header::CACHE_CONTROL, "no-store")
                .body(Body::from(bytes))
                .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response()),
            Err(_) => (StatusCode::NOT_FOUND, "APK file unreadable").into_response(),
        },
        Some(ApkTarget::MirrorUrl(url)) => Redirect::temporary(&url).into_response(),
        None => (
            StatusCode::NOT_FOUND,
            "Android native remote APK is not published yet; please use /remote.html",
        )
            .into_response(),
    }
}

async fn serve_remote_html(path: Option<PathBuf>) -> Response {
    if let Some(p) = path {
        if let Ok(html) = tokio::fs::read_to_string(&p).await {
            return (
                [(header::CACHE_CONTROL, HeaderValue::from_static("no-store"))],
                Html(html),
            )
                .into_response();
        }
    }
    (
        StatusCode::SERVICE_UNAVAILABLE,
        Html(
            "<!doctype html><meta charset=\"utf-8\"><title>歌匣 · Canto 手机遥控</title>\
             <body style=\"background:#090b0e;color:#f4f1ea;font-family:sans-serif;padding:32px;text-align:center\">\
             <h2>歌匣手机遥控前端尚未构建</h2><p>请运行 <code>pnpm --dir apps/desktop build</code> 后重试。</p></body>",
        ),
    )
        .into_response()
}

async fn serve_remote_manifest() -> Response {
    let manifest = serde_json::json!({
        "name": "歌匣 · Canto 遥控台",
        "short_name": "歌匣遥控",
        "description": "歌匣 · Canto 局域网剧场无线遥控器与低延迟提词台",
        "start_url": "/remote.html",
        "scope": "/",
        "display": "standalone",
        "orientation": "any",
        "background_color": "#090b0e",
        "theme_color": "#090b0e",
        "icons": [
            {
                "src": "/canto-mark.svg",
                "sizes": "any",
                "type": "image/svg+xml",
                "purpose": "any"
            },
            {
                "src": "/apple-touch-icon.png",
                "sizes": "256x256",
                "type": "image/png",
                "purpose": "any"
            },
            {
                "src": "/apple-touch-icon.png",
                "sizes": "256x256",
                "type": "image/png",
                "purpose": "maskable"
            }
        ]
    });
    (
        [
            (
                header::CONTENT_TYPE,
                HeaderValue::from_static("application/manifest+json; charset=utf-8"),
            ),
            (header::CACHE_CONTROL, HeaderValue::from_static("no-cache")),
        ],
        Json(manifest),
    )
        .into_response()
}

fn infer_platform_from_ua(ua: &str) -> &'static str {
    let lower = ua.to_ascii_lowercase();
    if lower.contains("harmonyos") || lower.contains("openharmony") {
        "harmony"
    } else if lower.contains("iphone")
        || lower.contains("ipad")
        || lower.contains("ipod")
        || (lower.contains("macintosh") && lower.contains("mobile/"))
    {
        "ios"
    } else if lower.contains("android") {
        "android"
    } else if lower.contains("windows") || lower.contains("macintosh") {
        "desktop"
    } else {
        "other"
    }
}

fn infer_name_from_ua(ua: &str, platform: &str) -> String {
    let lower = ua.to_ascii_lowercase();
    if lower.contains("ipad") {
        return "iPad · Safari".to_string();
    }
    if lower.contains("iphone") {
        return "iPhone · Safari".to_string();
    }
    if platform == "harmony" {
        return "鸿蒙手机 · 浏览器".to_string();
    }
    if platform == "android" {
        if lower.contains("micromessenger") {
            return "Android · 微信".to_string();
        }
        if lower.contains("edg") {
            return "Android · Edge".to_string();
        }
        return "Android · Chrome".to_string();
    }
    "无线遥控终端".to_string()
}

async fn handle_pair_exchange(
    engine: Arc<FireflyEngine>,
    hub: Arc<RemoteHub>,
    ext: axum::http::Extensions,
    headers: HeaderMap,
    req: PairRequest,
) -> Response {
    let ua = headers
        .get(header::USER_AGENT)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    let platform = req
        .platform
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| infer_platform_from_ua(ua))
        .to_string();
    let inferred_name = infer_name_from_ua(ua, &platform);
    let device_name = req
        .device_name
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(&inferred_name)
        .to_string();
    let peer_ip = ext
        .get::<ConnectInfo<SocketAddr>>()
        .map(|ConnectInfo(sa)| sa.ip().to_string());
    let pair_code = req.pair_code;

    let res = tokio::task::spawn_blocking(move || {
        hub.exchange_pairing_ticket(&pair_code, Some(&device_name), Some(&platform), peer_ip)
    })
    .await
    .unwrap_or(Err(PairExchangeError::InvalidOrExpired));

    match res {
        Ok(res) => {
            engine.emit_toast(
                "success",
                "手机遥控台已配对",
                format!("「{}」已接入局域网无线遥控", res.device_name),
            );
            (StatusCode::OK, Json(res)).into_response()
        }
        Err(PairExchangeError::RateLimited) => (
            StatusCode::TOO_MANY_REQUESTS,
            Json(serde_json::json!({
                "error": "配对尝试过于频繁，请 1 分钟后再试"
            })),
        )
            .into_response(),
        Err(PairExchangeError::InvalidOrExpired) => (
            StatusCode::UNAUTHORIZED,
            Json(serde_json::json!({
                "error": "配对码已失效或已被使用，请在电脑端刷新二维码后重新扫码"
            })),
        )
            .into_response(),
    }
}

fn render_android_download_landing(web_target: &str, source_badge: &str, pair_code: &str) -> String {
    let pair_box = if pair_code.is_empty() {
        String::new()
    } else {
        format!(
            r#"<div class="pair-box"><span>当前一次性配对码</span><strong>{pair_code}</strong></div>"#
        )
    };
    format!(
        r#"<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <title>歌匣 · Canto 无线遥控台</title>
  <style>
    body {{ margin:0; min-height:100vh; display:flex; align-items:center; justify-content:center; padding:24px; background:#090b0e; color:#f4f1ea; font-family:-apple-system,BlinkMacSystemFont,"Microsoft YaHei UI",sans-serif; }}
    .card {{ width:100%; max-width:420px; background:#111419; border:1px solid rgba(244,241,234,0.12); border-radius:24px; padding:28px 24px; box-shadow:0 24px 60px rgba(0,0,0,0.55); }}
    .badge {{ display:inline-block; font-size:11px; color:#dfb05b; background:rgba(223,176,91,0.14); border:1px solid rgba(223,176,91,0.35); padding:4px 10px; border-radius:999px; margin-bottom:14px; }}
    h1 {{ margin:0 0 8px; font-size:22px; }}
    p {{ margin:0 0 18px; color:#b0ada5; font-size:13px; line-height:1.65; }}
    .pair-box {{ display:flex; align-items:center; justify-content:space-between; padding:10px 14px; margin-bottom:14px; border-radius:12px; background:rgba(223,176,91,0.12); border:1px solid rgba(223,176,91,0.32); font-size:12px; color:#d8cfb9; }}
    .pair-box strong {{ font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:15px; letter-spacing:0.08em; color:#f4f1ea; user-select:all; }}
    .btn-primary {{ display:block; text-align:center; background:#f4f1ea; color:#090b0e; font-weight:700; text-decoration:none; padding:14px 18px; border-radius:14px; font-size:15px; margin-bottom:12px; }}
    .btn-ghost {{ display:block; text-align:center; background:rgba(244,241,234,0.06); color:#f4f1ea; border:1px solid rgba(244,241,234,0.16); text-decoration:none; padding:12px 18px; border-radius:14px; font-size:14px; }}
    .tip {{ margin-top:18px; padding:12px 14px; border-radius:12px; background:rgba(223,176,91,0.08); border:1px solid rgba(223,176,91,0.22); font-size:12px; color:#d8cfb9; line-height:1.6; }}
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">{source_badge}</div>
    <h1>歌匣 · Canto 手机遥控台</h1>
    <p>检测到当前为 Android 设备。推荐安装轻量原生遥控端（支持线性马达震动、息屏保活与音量键盲操），也可以免安装直接打开网页遥控台。</p>
    {pair_box}
    <a class="btn-primary" href="/download/canto-remote.apk">下载原生 Android 遥控端 (.apk)</a>
    <a class="btn-ghost" href="{web_target}">暂不安装，直接使用网页版遥控台</a>
    <div class="tip">
      <strong>安装小提示：</strong>因走局域网/官方镜像直下，国产安卓系统若弹出“未知来源 / 未备案风险提示”，点击「了解风险 → 仍要安装」即可。
    </div>
  </div>
</body>
</html>"#
    )
}
