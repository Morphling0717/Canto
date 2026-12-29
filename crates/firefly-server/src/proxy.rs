use axum::body::Body;
use axum::extract::{Path, Query, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use bytes::Bytes;
use firefly_core::FireflyEngine;
use futures_util::StreamExt;
use parking_lot::Mutex;
use serde::Deserialize;
use std::collections::{HashMap, VecDeque};
use std::net::IpAddr;
use std::sync::{Arc, OnceLock};
use std::time::Duration;
use url::{Host, Url};

fn shared_proxy_client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        // IMPORTANT: Do NOT set a total `.timeout()` here!
        // HTML5 `<video>` streams a 5-60 min MP4 continuously over a single HTTP 206 response;
        // a total request timeout kills playback mid-video, whereas `.read_timeout(20s)` detects
        // half-open/stalled upstream CDN sockets cleanly without breaking long streaming responses.
        reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(15))
            .read_timeout(Duration::from_secs(20))
            .tcp_keepalive(Duration::from_secs(30))
            .build()
            .expect("build shared proxy client")
    })
}

fn guess_local_media_mime(path: &str) -> &'static str {
    match std::path::Path::new(path)
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("mp4") | Some("m4v") => "video/mp4",
        Some("webm") => "video/webm",
        Some("m4a") | Some("aac") => "audio/mp4",
        Some("flac") => "audio/flac",
        Some("ogg") | Some("opus") => "audio/ogg",
        Some("wav") => "audio/wav",
        _ => "audio/mpeg",
    }
}

pub(crate) async fn stream_local_media_file(local_path: &str, range_hdr: Option<&str>) -> Response {
    use tokio::io::{AsyncReadExt, AsyncSeekExt};

    let mut file = match tokio::fs::File::open(local_path).await {
        Ok(f) => f,
        Err(_) => return (StatusCode::NOT_FOUND, "Local file not found").into_response(),
    };
    let total = match file.metadata().await {
        Ok(m) => m.len(),
        Err(_) => return (StatusCode::NOT_FOUND, "Local file metadata error").into_response(),
    };
    if total == 0 {
        return Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, guess_local_media_mime(local_path))
            .header(header::CONTENT_LENGTH, "0")
            .header(header::ACCEPT_RANGES, "bytes")
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .body(Body::empty())
            .unwrap();
    }

    let (status, start, end) = if let Some(raw_range) = range_hdr {
        if let Some(spec) = raw_range.trim().strip_prefix("bytes=") {
            let mut parts = spec.split(',');
            let first = parts.next().unwrap_or("").trim();
            let mut bounds = first.splitn(2, '-');
            let s_str = bounds.next().unwrap_or("").trim();
            let e_str = bounds.next().unwrap_or("").trim();
            let parsed = if s_str.is_empty() {
                // Suffix range: bytes=-N
                e_str
                    .parse::<u64>()
                    .ok()
                    .filter(|&n| n > 0)
                    .map(|n| (total.saturating_sub(n), total - 1))
            } else if let Ok(s) = s_str.parse::<u64>() {
                let e = if e_str.is_empty() {
                    total - 1
                } else {
                    e_str.parse::<u64>().unwrap_or(total - 1).min(total - 1)
                };
                if s < total && s <= e {
                    Some((s, e))
                } else {
                    None
                }
            } else {
                None
            };
            match parsed {
                Some((s, e)) => (StatusCode::PARTIAL_CONTENT, s, e),
                None => {
                    return Response::builder()
                        .status(StatusCode::RANGE_NOT_SATISFIABLE)
                        .header(header::CONTENT_RANGE, format!("bytes */{total}"))
                        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                        .body(Body::empty())
                        .unwrap();
                }
            }
        } else {
            (StatusCode::OK, 0, total - 1)
        }
    } else {
        (StatusCode::OK, 0, total - 1)
    };

    if start > 0 && file.seek(std::io::SeekFrom::Start(start)).await.is_err() {
        return (StatusCode::INTERNAL_SERVER_ERROR, "Local file seek error").into_response();
    }
    let remaining = end - start + 1;
    let stream = futures_util::stream::unfold((file, remaining), |(mut f, rem)| async move {
        if rem == 0 {
            return None;
        }
        let to_read = (rem as usize).min(64 * 1024);
        let mut buf = vec![0u8; to_read];
        match f.read(&mut buf).await {
            Ok(0) => None,
            Ok(n) => {
                buf.truncate(n);
                Some((Ok::<Bytes, std::io::Error>(Bytes::from(buf)), (f, rem - n as u64)))
            }
            Err(err) => Some((Err(err), (f, 0))),
        }
    });

    let mut builder = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, guess_local_media_mime(local_path))
        .header(header::CONTENT_LENGTH, remaining.to_string())
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*");
    if status == StatusCode::PARTIAL_CONTENT {
        builder = builder.header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{total}"));
    }
    builder.body(Body::from_stream(stream)).unwrap()
}

/// Anti-hotlink Range-supporting streaming media proxy for Bilibili / NetEase / QQ streams.
/// Injects required `Referer`, `User-Agent`, and `Cookie` headers transparently so OBS `<video>`
/// and desktop preview never hit HTTP 403 or CORS errors!
pub async fn proxy_media_handler(
    State(engine): State<Arc<FireflyEngine>>,
    Path(token): Path<String>,
    req_headers: HeaderMap,
) -> Response {
    let Some(candidates) = engine.proxy_store.get_candidates(&token) else {
        return (StatusCode::NOT_FOUND, "Media proxy token expired or not found").into_response();
    };
    let Some(primary) = candidates.first() else {
        return (StatusCode::NOT_FOUND, "Media proxy candidate list is empty").into_response();
    };

    // Support local `file://` passthrough via streaming Range reader (zero full-file RAM buffering)
    if let Some(local_path) = primary.url.strip_prefix("file://") {
        let range_ref = req_headers.get(header::RANGE).and_then(|r| r.to_str().ok());
        return stream_local_media_file(local_path, range_ref).await;
    }

    let client = shared_proxy_client();
    let range_hdr = req_headers
        .get(header::RANGE)
        .and_then(|r| r.to_str().ok())
        .map(|s| s.to_string());

    let mut chosen_resp: Option<(reqwest::Response, Option<String>)> = None;
    let mut range_not_satisfiable_resp: Option<reqwest::Response> = None;
    let mut last_err_msg = String::new();

    for candidate in &candidates {
        let mut upstream_req = client.get(&candidate.url);
        for (k, v) in &candidate.headers {
            if range_hdr.is_some() && k.eq_ignore_ascii_case("range") {
                continue;
            }
            upstream_req = upstream_req.header(k, v);
        }
        if let Some(r) = &range_hdr {
            upstream_req = upstream_req.header(header::RANGE, r.as_str());
        }

        match upstream_req.send().await {
            Ok(resp) => {
                let code = resp.status().as_u16();
                if resp.status().is_success() || code == 206 || code == 304 {
                    chosen_resp = Some((resp, candidate.mime_type.clone()));
                    break;
                }
                if code == 416 {
                    range_not_satisfiable_resp = Some(resp);
                    break;
                }
                tracing::warn!(
                    status = code,
                    url = %candidate.url,
                    "Upstream media mirror returned non-2xx, trying fallback mirror if available"
                );
                last_err_msg = format!("Upstream HTTP {code}");
            }
            Err(err) => {
                tracing::warn!(%err, url = %candidate.url, "Upstream media proxy mirror failed, trying next");
                last_err_msg = err.to_string();
            }
        }
    }

    if chosen_resp.is_none() {
        if let Some(r416) = range_not_satisfiable_resp {
            let mut builder = Response::builder()
                .status(StatusCode::RANGE_NOT_SATISFIABLE)
                .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                .header(header::ACCEPT_RANGES, "bytes")
                .header(header::CACHE_CONTROL, "no-store");
            if let Some(cr) = r416.headers().get(header::CONTENT_RANGE) {
                builder = builder.header(header::CONTENT_RANGE, cr.clone());
            }
            return builder.body(Body::empty()).unwrap();
        }
    }

    let Some((upstream_resp, fallback_mime)) = chosen_resp else {
        return (
            StatusCode::BAD_GATEWAY,
            format!("Upstream error: {last_err_msg}"),
        )
            .into_response();
    };

    let status = StatusCode::from_u16(upstream_resp.status().as_u16())
        .unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);

    let mut builder = Response::builder()
        .status(status)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CACHE_CONTROL, "no-store");

    for h in [
        header::CONTENT_TYPE,
        header::CONTENT_LENGTH,
        header::CONTENT_RANGE,
    ] {
        if let Some(val) = upstream_resp.headers().get(&h) {
            builder = builder.header(h, val.clone());
        }
    }

    if upstream_resp.headers().get(header::CONTENT_TYPE).is_none() {
        if let Some(mime) = &fallback_mime {
            if let Ok(hv) = HeaderValue::from_str(mime) {
                builder = builder.header(header::CONTENT_TYPE, hv);
            }
        }
    }

    let stream = upstream_resp.bytes_stream();
    builder.body(Body::from_stream(stream)).unwrap()
}

// =========================================================================
// SSRF-Protected CORS Image Proxy (`/proxy/image?url=...`)
// Unlocks Canvas cover dominant-color extraction without CORS taint!
// =========================================================================

const MAX_IMAGE_PROXY_BYTES: usize = 10 * 1024 * 1024; // 10 MiB hard cap per image
const IMAGE_CACHE_MAX_SLOTS: usize = 32;
const IMAGE_CACHE_MAX_TOTAL_BYTES: usize = 64 * 1024 * 1024; // 64 MiB aggregate cache cap (large covers)
const SMALL_IMAGE_MAX_BYTES: usize = 512 * 1024; // <= 512 KiB avatars / animated emots / gift icons
const SMALL_IMAGE_CACHE_MAX_SLOTS: usize = 512;
const SMALL_IMAGE_CACHE_MAX_TOTAL_BYTES: usize = 32 * 1024 * 1024; // 32 MiB cap for small chat assets
const EMOTE_DISK_CACHE_MAX_BYTES: u64 = 128 * 1024 * 1024; // 128 MiB bounded on-demand disk cache for animated emotes
const MAX_CONCURRENT_IMAGE_FETCHES: usize = 16;
const MAX_IMAGE_REDIRECTS: usize = 3;

#[derive(Debug, Deserialize)]
pub struct ImageProxyQuery {
    pub url: String,
}

struct ImageCache {
    map: HashMap<String, (Bytes, String)>,
    order: VecDeque<String>,
    total_bytes: usize,
    max_slots: usize,
    max_total_bytes: usize,
}

impl ImageCache {
    fn new(max_slots: usize, max_total_bytes: usize) -> Self {
        Self {
            map: HashMap::new(),
            order: VecDeque::new(),
            total_bytes: 0,
            max_slots,
            max_total_bytes,
        }
    }

    fn get(&self, key: &str) -> Option<(Bytes, String)> {
        self.map.get(key).cloned()
    }

    fn insert(&mut self, key: String, val: (Bytes, String)) {
        let new_len = val.0.len();
        if let Some((old_bytes, _)) = self.map.remove(&key) {
            self.total_bytes = self.total_bytes.saturating_sub(old_bytes.len());
            self.order.retain(|k| k != &key);
        }
        self.order.push_back(key.clone());
        self.total_bytes = self.total_bytes.saturating_add(new_len);
        self.map.insert(key, val);
        while self.order.len() > self.max_slots
            || (self.total_bytes > self.max_total_bytes && self.order.len() > 1)
        {
            if let Some(oldest) = self.order.pop_front() {
                if let Some((evicted, _)) = self.map.remove(&oldest) {
                    self.total_bytes = self.total_bytes.saturating_sub(evicted.len());
                }
            }
        }
    }
}

fn shared_image_cache() -> &'static Mutex<ImageCache> {
    static CACHE: OnceLock<Mutex<ImageCache>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(ImageCache::new(IMAGE_CACHE_MAX_SLOTS, IMAGE_CACHE_MAX_TOTAL_BYTES)))
}

/// Dedicated 256-slot / 16 MiB cache bucket for small chat images (`<= 256 KiB`: avatars, emots,
/// stickers, gift icons) so high-traffic danmaku streams never evict album covers!
fn shared_small_image_cache() -> &'static Mutex<ImageCache> {
    static CACHE: OnceLock<Mutex<ImageCache>> = OnceLock::new();
    CACHE.get_or_init(|| {
        Mutex::new(ImageCache::new(
            SMALL_IMAGE_CACHE_MAX_SLOTS,
            SMALL_IMAGE_CACHE_MAX_TOTAL_BYTES,
        ))
    })
}

fn lookup_cached_image(key: &str) -> Option<(Bytes, String)> {
    shared_small_image_cache()
        .lock()
        .get(key)
        .or_else(|| shared_image_cache().lock().get(key))
}

fn store_cached_image(key: String, bytes: Bytes, mime: String) {
    if bytes.len() <= SMALL_IMAGE_MAX_BYTES {
        shared_small_image_cache().lock().insert(key, (bytes, mime));
    } else {
        shared_image_cache().lock().insert(key, (bytes, mime));
    }
}

fn shared_image_fetch_semaphore() -> &'static tokio::sync::Semaphore {
    static SEM: OnceLock<tokio::sync::Semaphore> = OnceLock::new();
    SEM.get_or_init(|| tokio::sync::Semaphore::new(MAX_CONCURRENT_IMAGE_FETCHES))
}

fn shared_in_flight_images() -> &'static Mutex<HashMap<String, Arc<tokio::sync::Notify>>> {
    static IN_FLIGHT: OnceLock<Mutex<HashMap<String, Arc<tokio::sync::Notify>>>> = OnceLock::new();
    IN_FLIGHT.get_or_init(|| Mutex::new(HashMap::new()))
}

struct InFlightImageGuard {
    key: String,
    notify: Arc<tokio::sync::Notify>,
}

impl Drop for InFlightImageGuard {
    fn drop(&mut self) {
        let mut map = shared_in_flight_images().lock();
        if map
            .get(&self.key)
            .is_some_and(|cur| Arc::ptr_eq(cur, &self.notify))
        {
            map.remove(&self.key);
        }
        drop(map);
        self.notify.notify_waiters();
    }
}

pub(crate) fn build_image_ok_response(bytes: Bytes, mime: String) -> Response {
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::VARY, "Origin")
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header(header::CONTENT_SECURITY_POLICY, "sandbox")
        .header(header::CACHE_CONTROL, "public, max-age=3600")
        .body(Body::from(bytes))
        .unwrap()
}

fn shared_image_client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(4))
            .timeout(Duration::from_secs(6))
            .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
            .build()
            .expect("build shared SSRF-safe image proxy client")
    })
}

/// Returns true if an IP address is loopback, private, link-local, CGNAT, multicast, unspecified,
/// reserved, or an IPv4-mapped IPv6 address wrapping any of the above.
pub fn is_forbidden_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let [a, b, c, _d] = v4.octets();
            v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_unspecified()
                || v4.is_broadcast()
                || v4.is_multicast()
                || a == 0
                || (a == 100 && (b & 0b1100_0000) == 64) // 100.64.0.0/10 CGNAT
                || (a == 192 && b == 0 && (c == 0 || c == 2))
                || (a == 198 && (b == 18 || b == 19))
                || (a == 198 && b == 51 && c == 100)
                || (a == 203 && b == 0 && c == 113)
                || a >= 240
        }
        IpAddr::V6(v6) => {
            if let Some(mapped_v4) = v6.to_ipv4_mapped() {
                return is_forbidden_ip(IpAddr::V4(mapped_v4));
            }
            let segs = v6.segments();
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || (segs[0] & 0xfe00) == 0xfc00 // fc00::/7 Unique Local
                || (segs[0] & 0xffc0) == 0xfe80 // fe80::/10 Link-Local
        }
    }
}

/// Pure syntactic + literal-IP SSRF validation for `/proxy/image?url=...`.
pub fn validate_image_proxy_url(raw: &str) -> std::result::Result<Url, &'static str> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 2048 {
        return Err("Invalid image URL length");
    }
    let parsed = Url::parse(trimmed).map_err(|_| "Malformed image URL")?;
    match parsed.scheme() {
        "http" | "https" => {}
        _ => return Err("Only http/https schemes are allowed"),
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("Embedded URL credentials are forbidden");
    }
    let Some(host) = parsed.host() else {
        return Err("Missing host");
    };
    match host {
        Host::Ipv4(v4) => {
            if is_forbidden_ip(IpAddr::V4(v4)) {
                return Err("Target IPv4 address is forbidden");
            }
        }
        Host::Ipv6(v6) => {
            if is_forbidden_ip(IpAddr::V6(v6)) {
                return Err("Target IPv6 address is forbidden");
            }
        }
        Host::Domain(dom) => {
            let lower = dom.trim_end_matches('.').to_ascii_lowercase();
            if lower.is_empty()
                || lower == "localhost"
                || lower.ends_with(".localhost")
                || lower.ends_with(".local")
                || lower.ends_with(".internal")
            {
                return Err("Local/internal hostnames are forbidden");
            }
        }
    }
    Ok(parsed)
}

async fn check_dns_ssrf(url: &Url) -> std::result::Result<(), &'static str> {
    let host = url.host_str().ok_or("Missing host")?;
    let port = url.port_or_known_default().unwrap_or(80);
    let addrs = tokio::net::lookup_host((host, port))
        .await
        .map_err(|_| "DNS lookup failed")?;
    let mut saw_any = false;
    for sa in addrs {
        saw_any = true;
        if is_forbidden_ip(sa.ip()) {
            return Err("Resolved IP address is private/loopback/link-local");
        }
    }
    if !saw_any {
        return Err("DNS returned no addresses");
    }
    Ok(())
}

fn sniff_image_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() >= 8 && &bytes[..8] == b"\x89PNG\r\n\x1a\n" {
        Some("image/png")
    } else if bytes.len() >= 3 && &bytes[..3] == b"\xFF\xD8\xFF" {
        Some("image/jpeg")
    } else if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else if bytes.len() >= 6 && (&bytes[..6] == b"GIF87a" || &bytes[..6] == b"GIF89a") {
        Some("image/gif")
    } else {
        None
    }
}

fn is_bilibili_cdn_host(host: &str) -> bool {
    let lower = host.trim_end_matches('.').to_ascii_lowercase();
    lower == "hdslb.com"
        || lower.ends_with(".hdslb.com")
        || lower == "bilibili.com"
        || lower.ends_with(".bilibili.com")
        || lower == "bilivideo.com"
        || lower.ends_with(".bilivideo.com")
}

fn is_douyin_cdn_host(host: &str) -> bool {
    let lower = host.trim_end_matches('.').to_ascii_lowercase();
    lower == "douyinpic.com"
        || lower.ends_with(".douyinpic.com")
        || lower == "byteimg.com"
        || lower.ends_with(".byteimg.com")
        || lower == "huoshanstatic.com"
        || lower.ends_with(".huoshanstatic.com")
        || lower == "bytednsdoc.com"
        || lower.ends_with(".bytednsdoc.com")
        || lower == "bytetos.com"
        || lower.ends_with(".bytetos.com")
}

fn is_bili_emote_disk_cache_eligible(url: &Url) -> bool {
    let host = url.host_str().unwrap_or("");
    let path = url.path();
    (is_bilibili_cdn_host(host)
        && (path.contains("/bfs/emote/")
            || path.contains("/bfs/garb/")
            || path.contains("/bfs/live/")))
        || (is_douyin_cdn_host(host)
            && (path.contains("/webcast/")
                || path.contains("emote")
                || path.contains("emoji")))
}

fn emote_disk_cache_hash(url_str: &str) -> String {
    use sha2::{Digest, Sha256};
    let mut hasher = Sha256::new();
    hasher.update(url_str.as_bytes());
    hex::encode(hasher.finalize())
}

async fn try_read_emote_disk_cache(data_dir: &std::path::Path, key_hash: &str) -> Option<(Bytes, String)> {
    let dir = data_dir.join("cache").join("emotes");
    for ext in ["webp", "gif", "png"] {
        let p = dir.join(format!("{key_hash}.{ext}"));
        if let Ok(raw) = tokio::fs::read(&p).await {
            if let Some(mime) = sniff_image_mime(&raw) {
                return Some((Bytes::from(raw), mime.to_string()));
            }
        }
    }
    None
}

fn spawn_persist_emote_disk_cache(
    data_dir: std::path::PathBuf,
    key_hash: String,
    mime: &'static str,
    bytes: Bytes,
) {
    static WRITE_COUNTER: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let ext = match mime {
        "image/webp" => "webp",
        "image/gif" => "gif",
        "image/png" => "png",
        _ => return,
    };
    tokio::task::spawn_blocking(move || {
        let dir = data_dir.join("cache").join("emotes");
        if std::fs::create_dir_all(&dir).is_err() {
            return;
        }
        let target = dir.join(format!("{key_hash}.{ext}"));
        if target.exists() {
            return;
        }
        let tmp = dir.join(format!("{key_hash}.{ext}.tmp"));
        if std::fs::write(&tmp, &bytes).is_ok() {
            let _ = std::fs::rename(&tmp, &target);
        } else {
            let _ = std::fs::remove_file(&tmp);
            return;
        }

        // Enforce 128 MiB bounded disk budget periodically (every 24 writes) via oldest-mtime eviction
        let n = WRITE_COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        if n.is_multiple_of(24) {
            let Ok(rd) = std::fs::read_dir(&dir) else {
                return;
            };
            let mut files: Vec<(std::path::PathBuf, u64, std::time::SystemTime)> = Vec::new();
            let mut total: u64 = 0;
            for ent in rd.flatten() {
                let p = ent.path();
                if !p.is_file() {
                    continue;
                }
                if let Ok(meta) = ent.metadata() {
                    let len = meta.len();
                    let mtime = meta.modified().unwrap_or(std::time::UNIX_EPOCH);
                    total = total.saturating_add(len);
                    files.push((p, len, mtime));
                }
            }
            if total > EMOTE_DISK_CACHE_MAX_BYTES {
                files.sort_by_key(|(_, _, mt)| *mt);
                let target_bytes = (EMOTE_DISK_CACHE_MAX_BYTES * 85) / 100;
                for (p, len, _) in files {
                    if total <= target_bytes {
                        break;
                    }
                    if std::fs::remove_file(&p).is_ok() {
                        total = total.saturating_sub(len);
                    }
                }
            }
        }
    });
}

/// SSRF-protected CORS image proxy with 10 MiB hard cap, redirect re-validation,
/// single-flight concurrent deduplication, `Vary: Origin`, 512-slot small-asset RAM bucket,
/// and 128 MiB on-demand local disk cache for animated Bilibili emoticons.
pub async fn proxy_image_handler(
    State(engine): State<Arc<FireflyEngine>>,
    Query(q): Query<ImageProxyQuery>,
) -> Response {
    let initial_url = match validate_image_proxy_url(&q.url) {
        Ok(u) => u,
        Err(reason) => return (StatusCode::BAD_REQUEST, reason).into_response(),
    };
    let cache_key = initial_url.as_str().to_string();

    if let Some((cached_bytes, cached_mime)) = lookup_cached_image(&cache_key) {
        return build_image_ok_response(cached_bytes, cached_mime);
    }

    let disk_eligible = is_bili_emote_disk_cache_eligible(&initial_url);
    let disk_hash = disk_eligible.then(|| emote_disk_cache_hash(&cache_key));
    if let Some(ref kh) = disk_hash {
        if let Some((disk_bytes, disk_mime)) = try_read_emote_disk_cache(&engine.data_dir(), kh).await {
            store_cached_image(cache_key, disk_bytes.clone(), disk_mime.clone());
            return build_image_ok_response(disk_bytes, disk_mime);
        }
    }

    // Single-flight dedup: if another caller (e.g. backdrop + pocket case + OKLab fetch) is already
    // downloading this exact cover URL, wait for it instead of firing duplicate upstream CDN requests!
    let _leader_guard = {
        let mut waited_once = false;
        loop {
            let waiter = {
                let mut map = shared_in_flight_images().lock();
                if let Some((cached_bytes, cached_mime)) = lookup_cached_image(&cache_key)
                {
                    return build_image_ok_response(cached_bytes, cached_mime);
                }
                if let Some(n) = map.get(&cache_key) {
                    if !waited_once {
                        Some(Arc::clone(n))
                    } else {
                        // Leader failed to populate cache; become leader on retry instead of looping
                        let notify = Arc::new(tokio::sync::Notify::new());
                        map.insert(cache_key.clone(), Arc::clone(&notify));
                        break InFlightImageGuard {
                            key: cache_key.clone(),
                            notify,
                        };
                    }
                } else {
                    let notify = Arc::new(tokio::sync::Notify::new());
                    map.insert(cache_key.clone(), Arc::clone(&notify));
                    break InFlightImageGuard {
                        key: cache_key.clone(),
                        notify,
                    };
                }
            };
            if let Some(notify) = waiter {
                waited_once = true;
                let _ = tokio::time::timeout(Duration::from_secs(12), notify.notified()).await;
                if let Some((cached_bytes, cached_mime)) = lookup_cached_image(&cache_key)
                {
                    return build_image_ok_response(cached_bytes, cached_mime);
                }
            }
        }
    };

    // T14: Bound concurrent upstream CDN fetches to 16 so avatar bursts never starve sockets.
    let Ok(Ok(_fetch_permit)) = tokio::time::timeout(
        Duration::from_secs(8),
        shared_image_fetch_semaphore().acquire(),
    )
    .await
    else {
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            "Image proxy upstream fetch queue busy",
        )
            .into_response();
    };

    let client = shared_image_client();
    let mut current_url = initial_url;
    let mut final_resp = None;

    for _hop in 0..=MAX_IMAGE_REDIRECTS {
        if let Err(reason) = check_dns_ssrf(&current_url).await {
            return (StatusCode::FORBIDDEN, reason).into_response();
        }
        let mut req = client.get(current_url.as_str());
        if let Some(host) = current_url.host_str() {
            if is_bilibili_cdn_host(host) {
                req = req
                    .header(header::REFERER, "https://live.bilibili.com/")
                    .header(
                        header::ACCEPT,
                        "image/webp,image/apng,image/gif,image/*,*/*;q=0.8",
                    );
            } else if host.contains("gtimg.cn") || host.contains("qq.com") {
                req = req.header(header::REFERER, "https://y.qq.com/");
            } else if is_douyin_cdn_host(host) {
                req = req
                    .header(header::REFERER, "https://live.douyin.com/")
                    .header(
                        header::ACCEPT,
                        "image/webp,image/apng,image/gif,image/*,*/*;q=0.8",
                    );
            }
        }
        let resp = match req.send().await {
            Ok(r) => r,
            Err(err) => {
                return (
                    StatusCode::BAD_GATEWAY,
                    format!("Image upstream error: {err}"),
                )
                    .into_response();
            }
        };

        if resp.status().is_redirection() {
            let Some(loc) = resp
                .headers()
                .get(header::LOCATION)
                .and_then(|v| v.to_str().ok())
            else {
                return (StatusCode::BAD_GATEWAY, "Empty redirect location").into_response();
            };
            let next_url = match current_url.join(loc) {
                Ok(u) => u,
                Err(_) => return (StatusCode::BAD_REQUEST, "Malformed redirect URL").into_response(),
            };
            if let Err(reason) = validate_image_proxy_url(next_url.as_str()) {
                return (StatusCode::FORBIDDEN, reason).into_response();
            }
            current_url = next_url;
            continue;
        }

        final_resp = Some(resp);
        break;
    }

    let Some(resp) = final_resp else {
        return (StatusCode::BAD_GATEWAY, "Too many redirects").into_response();
    };
    if !resp.status().is_success() {
        return (
            StatusCode::BAD_GATEWAY,
            format!("Image upstream HTTP {}", resp.status().as_u16()),
        )
            .into_response();
    }

    if let Some(cl) = resp.content_length() {
        if cl as usize > MAX_IMAGE_PROXY_BYTES {
            return (StatusCode::PAYLOAD_TOO_LARGE, "Image exceeds 10 MiB limit").into_response();
        }
    }

    let declared_mime = resp
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.split(';').next().unwrap_or("").trim().to_ascii_lowercase())
        .unwrap_or_default();

    let mut body = Vec::new();
    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let Ok(c) = chunk else {
            return (StatusCode::BAD_GATEWAY, "Image stream interrupted").into_response();
        };
        if body.len() + c.len() > MAX_IMAGE_PROXY_BYTES {
            return (StatusCode::PAYLOAD_TOO_LARGE, "Image exceeds 10 MiB limit").into_response();
        }
        body.extend_from_slice(&c);
    }

    // Security: strictly require sniffed raster image magic bytes (PNG/JPEG/WebP/GIF)
    // and reject SVG/HTML/arbitrary payloads that could execute scripts on the local origin.
    if declared_mime.contains("svg") {
        return (
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "SVG images are not allowed through the image proxy",
        )
            .into_response();
    }
    let Some(sniffed) = sniff_image_mime(&body) else {
        return (
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "Upstream resource is not a supported raster image (PNG/JPEG/WebP/GIF)",
        )
            .into_response();
    };
    let final_mime = sniffed.to_string();
    let is_anim_emote =
        disk_eligible && firefly_core::custom_emotes::sniff_is_animated_raster(&body);

    let bytes = Bytes::from(body);
    store_cached_image(cache_key, bytes.clone(), final_mime.clone());
    if is_anim_emote {
        if let Some(kh) = disk_hash {
            spawn_persist_emote_disk_cache(engine.data_dir(), kh, sniffed, bytes.clone());
        }
    }

    build_image_ok_response(bytes, final_mime)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn image_proxy_ssrf_guard_blocks_private_loopback_metadata_and_non_http() {
        let blocked = [
            "http://127.0.0.1/secret.png",
            "http://127.0.0.1:29580/api/snapshot",
            "http://10.0.0.1/internal.jpg",
            "http://172.16.0.5/lan.png",
            "http://192.168.1.1/router.png",
            "http://169.254.169.254/latest/meta-data/",
            "http://100.64.0.1/cgnat.png",
            "http://0.0.0.0/zero.png",
            "http://[::1]/loopback.png",
            "http://[::ffff:127.0.0.1]/mapped.png",
            "http://[fe80::1]/linklocal.png",
            "http://[fc00::1]/ula.png",
            "http://localhost/local.png",
            "http://sub.localhost/local.png",
            "http://printer.local/icon.png",
            "file:///C:/Windows/win.ini",
            "ftp://example.com/pic.png",
            "https://user:pass@example.com/pic.png",
        ];
        for url in blocked {
            assert!(
                validate_image_proxy_url(url).is_err(),
                "SSRF guard MUST reject: {url}"
            );
        }

        let allowed = [
            "https://p1.music.126.net/abc/123.jpg",
            "https://y.gtimg.cn/music/photo_new/T002R500x500M000001.jpg",
            "https://i0.hdslb.com/bfs/archive/sample.jpg",
            "https://p11-webcast.douyinpic.com/img/webcast/heart.png",
        ];
        for url in allowed {
            assert!(
                validate_image_proxy_url(url).is_ok(),
                "SSRF guard should allow valid public CDN URL: {url}"
            );
        }

        // Strict platform-scoped Douyin CDN host matcher (blocks suffix spoofing!)
        assert!(is_douyin_cdn_host("p3-webcast.douyinpic.com"));
        assert!(is_douyin_cdn_host("p11-webcast.douyinpic.com"));
        assert!(is_douyin_cdn_host("sf1-cdn-tos.huoshanstatic.com"));
        assert!(is_douyin_cdn_host("p3.byteimg.com"));
        assert!(!is_douyin_cdn_host("evil-douyinpic.com"));
        assert!(!is_douyin_cdn_host("douyinpic.com.attacker.test"));
        assert!(!is_douyin_cdn_host("i0.hdslb.com"));
        assert!(is_bilibili_cdn_host("i0.hdslb.com"));
        assert!(is_bilibili_cdn_host("s1.hdslb.com"));
        assert!(!is_bilibili_cdn_host("evil-hdslb.com"));
        assert!(!is_bilibili_cdn_host("hdslb.com.attacker.test"));
        assert!(is_bili_emote_disk_cache_eligible(
            &Url::parse("https://i0.hdslb.com/bfs/live/room_emote.webp").unwrap()
        ));
    }

    #[test]
    fn in_flight_image_guard_drop_never_evicts_newer_leader() {
        let key = format!("test-guard-{}", uuid::Uuid::new_v4().simple());
        let n1 = Arc::new(tokio::sync::Notify::new());
        let n2 = Arc::new(tokio::sync::Notify::new());
        shared_in_flight_images().lock().insert(key.clone(), Arc::clone(&n1));
        let g1 = InFlightImageGuard {
            key: key.clone(),
            notify: Arc::clone(&n1),
        };
        // Leader #2 takes over after Leader #1 timed out
        shared_in_flight_images().lock().insert(key.clone(), Arc::clone(&n2));
        let g2 = InFlightImageGuard {
            key: key.clone(),
            notify: Arc::clone(&n2),
        };
        // Dropping stale Leader #1 MUST NOT remove Leader #2's active entry
        drop(g1);
        {
            let map = shared_in_flight_images().lock();
            assert!(
                map.get(&key).is_some_and(|cur| Arc::ptr_eq(cur, &n2)),
                "Stale leader drop evicted active Leader #2!"
            );
        }
        // Dropping active Leader #2 cleans up cleanly
        drop(g2);
        assert!(!shared_in_flight_images().lock().contains_key(&key));
    }

    #[test]
    fn t14_small_avatar_bucket_is_isolated_from_large_cover_cache_and_bounded() {
        let large_key = format!("https://example.invalid/cover_{}.png", uuid::Uuid::new_v4().simple());
        let large_payload = Bytes::from(vec![0x89u8; SMALL_IMAGE_MAX_BYTES + 1024]);
        store_cached_image(large_key.clone(), large_payload, "image/png".into());

        // Flood 600 small avatars/emots (exceeds 512-slot small bucket cap)
        for i in 0..600usize {
            let small_key = format!("https://i0.hdslb.com/bfs/face/u_{i}.webp");
            store_cached_image(small_key, Bytes::from(vec![0u8; 4096]), "image/webp".into());
        }

        // Large album cover MUST NOT be evicted by the 600 small avatars!
        assert!(
            lookup_cached_image(&large_key).is_some(),
            "Small chat avatars must never evict large album cover cache!"
        );
        let small = shared_small_image_cache().lock();
        assert!(small.order.len() <= SMALL_IMAGE_CACHE_MAX_SLOTS);
        assert!(small.total_bytes <= SMALL_IMAGE_CACHE_MAX_TOTAL_BYTES);
    }
}
