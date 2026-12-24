//! Tier 0 — OBS Renderer & Dual-PC LAN Read-Only Surface.
//!
//! Strictly read-only endpoints required for single-PC and dual-PC OBS Browser Sources,
//! desktop floating lyrics, custom system fonts, anti-hotlink media/cover proxies, and
//! approved third-party visualizer assets.

use crate::auth::redact_snapshot;
use crate::playercap::PlayerCapRuntime;
use crate::{proxy, ws};
use axum::extract::{Path, Query, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{Html, IntoResponse, Json};
use axum::routing::get;
use axum::Router;
use firefly_core::FireflyEngine;
use serde::Deserialize;
use std::path::PathBuf;
use std::sync::Arc;
use tower_http::services::ServeDir;

pub fn router(
    static_dist_dir: Option<PathBuf>,
    playercap_rt: Arc<PlayerCapRuntime>,
) -> Router<Arc<FireflyEngine>> {
    let mut r = Router::new()
        .route("/ws", get(ws::ws_readonly_handler))
        .route("/ws/spectrum", get(ws::ws_spectrum_handler))
        .route("/ws/chat", get(ws::ws_chat_handler))
        .route("/proxy/media/{token}", get(proxy::proxy_media_handler))
        .route("/proxy/image", get(proxy::proxy_image_handler))
        .route("/api/capture/cover/{token}", get(api_capture_cover))
        .route("/api/snapshot", get(api_snapshot))
        .route("/api/system/fonts", get(api_system_fonts))
        .route("/api/fonts/aliases", get(api_font_aliases))
        .route("/api/fonts/face", get(api_font_face))
        .route(
            "/api/playercap/status",
            get({
                let pc_rt = Arc::clone(&playercap_rt);
                move || {
                    let rt = Arc::clone(&pc_rt);
                    async move { Json(rt.status()) }
                }
            }),
        )
        .route("/api/effects/mods", get(api_list_effect_mods))
        .route("/effects/{mod_id}/{*path}", get(api_serve_effect_mod_asset))
        .route("/api/theme-packs", get(api_list_theme_packs))
        .route(
            "/theme-packs/{pack_id}/{*path}",
            get(api_serve_theme_pack_asset),
        )
        .route("/custom-emotes/{filename}", get(api_serve_custom_emote))
        .route(
            "/api/danmaku/official-fx/catalog",
            get(api_official_fx_catalog),
        )
        .route(
            "/api/danmaku/official-fx/{effect_id}/layout.json",
            get(api_official_fx_layout),
        )
        .route(
            "/api/danmaku/official-fx/{effect_id}/video.mp4",
            get(api_official_fx_video),
        )
        .route("/overlay", get(serve_overlay_fallback))
        .route("/effect", get(serve_effect_fallback));

    if let Some(dir) = static_dist_dir {
        if dir.is_dir() {
            let overlay_html = dir.join("overlay.html");
            let effect_html = dir.join("effect.html");
            let serve_dir = ServeDir::new(dir).append_index_html_on_directories(true);
            r = r
                .route(
                    "/overlay.html",
                    get(move || async move {
                        match tokio::fs::read_to_string(&overlay_html).await {
                            Ok(html) => (
                                [(
                                    header::CACHE_CONTROL,
                                    "no-store, no-cache, must-revalidate",
                                )],
                                Html(html),
                            )
                                .into_response(),
                            Err(_) => {
                                (StatusCode::NOT_FOUND, "overlay.html not built").into_response()
                            }
                        }
                    }),
                )
                .route(
                    "/effect.html",
                    get(move || async move {
                        match tokio::fs::read_to_string(&effect_html).await {
                            Ok(html) => (
                                [(
                                    header::CACHE_CONTROL,
                                    "no-store, no-cache, must-revalidate",
                                )],
                                Html(html),
                            )
                                .into_response(),
                            Err(_) => {
                                (StatusCode::NOT_FOUND, "effect.html not built").into_response()
                            }
                        }
                    }),
                )
                .fallback_service(serve_dir);
        }
    }

    r
}

#[derive(Debug, Default, Deserialize)]
struct SnapshotQuery {
    #[serde(default)]
    slim: Option<String>,
}

async fn api_snapshot(
    State(engine): State<Arc<FireflyEngine>>,
    Query(q): Query<SnapshotQuery>,
) -> impl IntoResponse {
    let mut snap = redact_snapshot(engine.snapshot());
    if matches!(q.slim.as_deref(), Some("1") | Some("true")) {
        snap = ws::slim_snapshot_for_mobile(snap);
    }
    Json(snap)
}

async fn api_capture_cover(
    Path(token): Path<String>,
    State(engine): State<Arc<FireflyEngine>>,
) -> impl IntoResponse {
    if let Some((_stored_mime, bytes)) = engine.capture_covers.get(&token) {
        let Some(sniffed_mime) = firefly_core::sniff_raster_image_mime(&bytes) else {
            return (
                StatusCode::UNSUPPORTED_MEDIA_TYPE,
                "unsupported non-raster cover image",
            )
                .into_response();
        };
        (
            [
                (header::CONTENT_TYPE, sniffed_mime.to_string()),
                (header::CACHE_CONTROL, "public, max-age=300".to_string()),
                (header::X_CONTENT_TYPE_OPTIONS, "nosniff".to_string()),
                (header::CONTENT_SECURITY_POLICY, "sandbox".to_string()),
                (header::ACCESS_CONTROL_ALLOW_ORIGIN, "*".to_string()),
            ],
            bytes,
        )
            .into_response()
    } else {
        (StatusCode::NOT_FOUND, "capture cover not found").into_response()
    }
}

async fn api_system_fonts(State(engine): State<Arc<FireflyEngine>>) -> impl IntoResponse {
    let eng = Arc::clone(&engine);
    let fonts = tokio::task::spawn_blocking(move || eng.list_system_fonts())
        .await
        .unwrap_or_default();
    Json(fonts)
}

#[derive(Deserialize)]
struct FontFamilyQuery {
    family: String,
}

async fn api_font_aliases(Query(q): Query<FontFamilyQuery>) -> impl IntoResponse {
    let family = q.family;
    let info = tokio::task::spawn_blocking(move || firefly_core::fonts::resolve_font_info(&family))
        .await
        .unwrap_or_else(|_| firefly_core::fonts::FontResolutionInfo {
            family: String::new(),
            aliases: Vec::new(),
            has_file: false,
        });
    (
        StatusCode::OK,
        [(
            header::ACCESS_CONTROL_ALLOW_ORIGIN,
            HeaderValue::from_static("*"),
        )],
        Json(info),
    )
}

async fn api_font_face(Query(q): Query<FontFamilyQuery>) -> impl IntoResponse {
    let family = q.family;
    let resolved =
        tokio::task::spawn_blocking(move || firefly_core::fonts::resolve_system_font_file(&family))
            .await
            .ok()
            .flatten();
    let Some(font) = resolved else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Ok(bytes) = tokio::fs::read(&font.path).await else {
        return StatusCode::NOT_FOUND.into_response();
    };
    (
        StatusCode::OK,
        [
            (header::CONTENT_TYPE, HeaderValue::from_static(font.content_type)),
            (
                header::CACHE_CONTROL,
                HeaderValue::from_static("public, max-age=86400"),
            ),
            (
                header::X_CONTENT_TYPE_OPTIONS,
                HeaderValue::from_static("nosniff"),
            ),
            (
                header::ACCESS_CONTROL_ALLOW_ORIGIN,
                HeaderValue::from_static("*"),
            ),
        ],
        bytes,
    )
        .into_response()
}

async fn api_list_effect_mods(State(engine): State<Arc<FireflyEngine>>) -> impl IntoResponse {
    let eng = Arc::clone(&engine);
    let mods = tokio::task::spawn_blocking(move || eng.list_effect_mods())
        .await
        .unwrap_or_default();
    Json(mods)
}

async fn api_list_theme_packs(State(engine): State<Arc<FireflyEngine>>) -> impl IntoResponse {
    let eng = Arc::clone(&engine);
    let packs = tokio::task::spawn_blocking(move || eng.list_theme_packs_public())
        .await
        .unwrap_or_default();
    (
        StatusCode::OK,
        [(
            header::ACCESS_CONTROL_ALLOW_ORIGIN,
            HeaderValue::from_static("*"),
        )],
        Json(packs),
    )
}

async fn api_serve_theme_pack_asset(
    State(engine): State<Arc<FireflyEngine>>,
    Path((pack_id, rel_path)): Path<(String, String)>,
    req_headers: HeaderMap,
) -> impl IntoResponse {
    let eng = Arc::clone(&engine);
    let resolved =
        tokio::task::spawn_blocking(move || eng.resolve_theme_pack_file(&pack_id, &rel_path))
            .await
            .ok()
            .and_then(|r| r.ok());
    let Some((file_path, mime)) = resolved else {
        return (StatusCode::NOT_FOUND, "Theme pack asset not found").into_response();
    };
    if mime.starts_with("video/") {
        let range_ref = req_headers.get(header::RANGE).and_then(|r| r.to_str().ok());
        if let Some(path_str) = file_path.to_str() {
            return proxy::stream_local_media_file(path_str, range_ref).await;
        }
    }
    match tokio::fs::read(&file_path).await {
        Ok(bytes) => {
            let mut resp = (
                StatusCode::OK,
                [
                    (header::CONTENT_TYPE, mime),
                    (header::CACHE_CONTROL, "no-store, no-cache, must-revalidate"),
                    (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
                    (header::ACCESS_CONTROL_ALLOW_ORIGIN, "*"),
                ],
                bytes,
            )
                .into_response();
            if mime.starts_with("image/svg+xml") {
                resp.headers_mut().insert(
                    header::CONTENT_SECURITY_POLICY,
                    HeaderValue::from_static("sandbox"),
                );
            }
            resp
        }
        Err(_) => (StatusCode::NOT_FOUND, "Theme pack asset unreadable").into_response(),
    }
}

async fn api_serve_effect_mod_asset(
    State(engine): State<Arc<FireflyEngine>>,
    Path((mod_id, rel_path)): Path<(String, String)>,
) -> impl IntoResponse {
    let eng = Arc::clone(&engine);
    let resolved =
        tokio::task::spawn_blocking(move || eng.resolve_effect_mod_file(&mod_id, &rel_path))
            .await
            .ok()
            .and_then(|r| r.ok());
    let Some((file_path, mime)) = resolved else {
        return (StatusCode::NOT_FOUND, "Effect mod asset not found").into_response();
    };
    match tokio::fs::read(&file_path).await {
        Ok(bytes) => {
            let mut resp = (
                StatusCode::OK,
                [
                    (header::CONTENT_TYPE, mime),
                    (header::CACHE_CONTROL, "no-store, no-cache, must-revalidate"),
                    (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
                    (header::ACCESS_CONTROL_ALLOW_ORIGIN, "*"),
                ],
                bytes,
            )
                .into_response();
            if mime.starts_with("image/svg+xml") {
                resp.headers_mut().insert(
                    header::CONTENT_SECURITY_POLICY,
                    HeaderValue::from_static("sandbox"),
                );
            }
            resp
        }
        Err(_) => (StatusCode::NOT_FOUND, "Effect mod asset unreadable").into_response(),
    }
}

async fn api_serve_custom_emote(
    State(engine): State<Arc<FireflyEngine>>,
    Path(filename): Path<String>,
) -> impl IntoResponse {
    let Some(file_path) = engine.custom_emotes.resolve_file_path(&filename) else {
        return (StatusCode::NOT_FOUND, "Custom emote not found").into_response();
    };
    let Ok(bytes) = tokio::fs::read(&file_path).await else {
        return (StatusCode::NOT_FOUND, "Custom emote unreadable").into_response();
    };
    let Some(mime) = firefly_core::custom_emotes::sniff_raster_mime(&bytes) else {
        return (
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "Unsupported custom emote image format",
        )
            .into_response();
    };
    (
        StatusCode::OK,
        [
            (header::CONTENT_TYPE, HeaderValue::from_static(mime)),
            (
                header::CACHE_CONTROL,
                HeaderValue::from_static("no-cache, must-revalidate"),
            ),
            (
                header::X_CONTENT_TYPE_OPTIONS,
                HeaderValue::from_static("nosniff"),
            ),
            (
                header::ACCESS_CONTROL_ALLOW_ORIGIN,
                HeaderValue::from_static("*"),
            ),
        ],
        bytes,
    )
        .into_response()
}

async fn api_official_fx_catalog(
    State(engine): State<Arc<FireflyEngine>>,
) -> impl IntoResponse {
    let rid = engine.snapshot().room_id.unwrap_or(1);
    // Trigger non-blocking background refresh if stale (first-time Darkroom open before room connect)
    if engine.official_fx.catalog().needs_refresh() {
        let fx = Arc::clone(&engine.official_fx);
        let rt = tokio::runtime::Handle::current();
        tokio::spawn(async move {
            let _ = fx.catalog().refresh_for_room(rid, false).await;
            fx.catalog().spawn_enrich_missing_gift_names(&rt, rid);
        });
    } else if engine.official_fx.catalog().needs_name_enrichment() {
        let rt = tokio::runtime::Handle::current();
        engine
            .official_fx
            .catalog()
            .spawn_enrich_missing_gift_names(&rt, rid);
    }
    let items = engine.official_fx.list_catalog_summary_sync();
    (
        StatusCode::OK,
        [
            (header::CACHE_CONTROL, HeaderValue::from_static("no-cache")),
            (
                header::ACCESS_CONTROL_ALLOW_ORIGIN,
                HeaderValue::from_static("*"),
            ),
        ],
        Json(items),
    )
}

async fn api_official_fx_layout(
    State(engine): State<Arc<FireflyEngine>>,
    Path(effect_id): Path<u64>,
) -> impl IntoResponse {
    match engine.official_fx.ensure_layout_json(effect_id).await {
        Ok(bytes) => (
            StatusCode::OK,
            [
                (
                    header::CONTENT_TYPE,
                    HeaderValue::from_static("application/json; charset=utf-8"),
                ),
                (
                    header::CACHE_CONTROL,
                    HeaderValue::from_static("public, max-age=86400"),
                ),
                (
                    header::X_CONTENT_TYPE_OPTIONS,
                    HeaderValue::from_static("nosniff"),
                ),
                (
                    header::ACCESS_CONTROL_ALLOW_ORIGIN,
                    HeaderValue::from_static("*"),
                ),
            ],
            bytes,
        )
            .into_response(),
        Err(err) => {
            tracing::debug!(effect_id, %err, "Official VAP layout.json unavailable");
            (StatusCode::NOT_FOUND, "Official FX layout unavailable").into_response()
        }
    }
}

async fn api_official_fx_video(
    State(engine): State<Arc<FireflyEngine>>,
    Path(effect_id): Path<u64>,
    req_headers: HeaderMap,
) -> impl IntoResponse {
    let path = match engine.official_fx.ensure_video_mp4_path(effect_id).await {
        Ok(p) => p,
        Err(err) => {
            tracing::debug!(effect_id, %err, "Official VAP video.mp4 unavailable");
            return (StatusCode::NOT_FOUND, "Official FX video unavailable").into_response();
        }
    };
    let Some(path_str) = path.to_str() else {
        return (StatusCode::INTERNAL_SERVER_ERROR, "Invalid cached path").into_response();
    };
    let range_ref = req_headers.get(header::RANGE).and_then(|r| r.to_str().ok());
    proxy::stream_local_media_file(path_str, range_ref).await
}

async fn serve_overlay_fallback() -> Html<&'static str> {
    Html(
        r#"<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta http-equiv="refresh" content="0; url=/overlay.html" />
  <title>Canto OBS Overlay</title>
</head>
<body style="background:transparent;color:#f5b95f;font-family:sans-serif;padding:16px;">
  正在跳转到 歌匣 · Canto OBS 叠加层...
</body>
</html>"#,
    )
}

async fn serve_effect_fallback() -> Html<&'static str> {
    Html(
        r#"<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta http-equiv="refresh" content="0; url=/effect.html" />
  <title>Canto Effect Lyrics</title>
</head>
<body style="background:transparent;color:#f5b95f;font-family:sans-serif;padding:16px;">
  正在跳转到 歌匣 · Canto 特效字幕源...
</body>
</html>"#,
    )
}
