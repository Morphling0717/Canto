//! Douyin room URL / share-text parsing, SSRF-safe short-link resolution,
//! and loopback-by-default security validation for external `DouyinRelay` WebSocket URLs.

use super::DouyinRoomIdentity;
use regex::Regex;
use std::sync::OnceLock;
use url::Url;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DouyinParsedInput {
    DirectWebRid(String),
    ShortShareUrl(String),
}

fn live_url_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r#"(?i)https?://(?:www\.|live\.)?douyin\.com/(?:reflow/)?([A-Za-z0-9_.-]{3,32})"#)
            .expect("valid live_url_re")
    })
}

fn bare_live_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r#"(?i)(?:^|[\s/])live\.douyin\.com/([A-Za-z0-9_.-]{3,32})"#)
            .expect("valid bare_live_re")
    })
}

fn short_url_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r#"(?i)https?://v\.douyin\.com/[A-Za-z0-9_-]{4,32}/?"#)
            .expect("valid short_url_re")
    })
}

fn is_valid_web_rid(s: &str) -> bool {
    let t = s.trim();
    if t.len() < 3 || t.len() > 32 {
        return false;
    }
    if matches!(
        t.to_ascii_lowercase().as_str(),
        "live" | "webcast" | "root" | "user" | "video" | "follow" | "category" | "search"
    ) {
        return false;
    }
    t.bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-' || b == b'.')
}

/// Parse user input: pure numeric `web_rid`, `live.douyin.com/{web_rid}` URL, or mobile share text.
pub fn parse_douyin_room_input(raw: &str) -> Result<DouyinParsedInput, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("请输入抖音直播间号或直播间链接".into());
    }

    // 1. Direct short share URL inside pasted share copy (e.g. `https://v.douyin.com/xxxxx/`)
    if let Some(m) = short_url_re().find(trimmed) {
        return Ok(DouyinParsedInput::ShortShareUrl(m.as_str().to_string()));
    }

    // 2. Full `https://live.douyin.com/{web_rid}` URL
    if let Some(caps) = live_url_re().captures(trimmed) {
        let cand = caps.get(1).map(|m| m.as_str()).unwrap_or_default();
        if is_valid_web_rid(cand) {
            return Ok(DouyinParsedInput::DirectWebRid(cand.to_string()));
        }
    }

    // 3. Scheme-less `live.douyin.com/{web_rid}`
    if let Some(caps) = bare_live_re().captures(trimmed) {
        let cand = caps.get(1).map(|m| m.as_str()).unwrap_or_default();
        if is_valid_web_rid(cand) {
            return Ok(DouyinParsedInput::DirectWebRid(cand.to_string()));
        }
    }

    // 4. Plain room number / custom web_rid (no whitespace or slashes)
    if !trimmed.contains('/') && !trimmed.contains(char::is_whitespace) && is_valid_web_rid(trimmed) {
        return Ok(DouyinParsedInput::DirectWebRid(trimmed.to_string()));
    }

    Err("无法识别抖音直播间号：请输入纯数字房间号、live.douyin.com/房间号 链接或抖音分享口令".into())
}

fn is_allowed_douyin_redirect_host(host: &str) -> bool {
    let lower = host.trim_end_matches('.').to_ascii_lowercase();
    lower == "douyin.com" || lower.ends_with(".douyin.com")
}

/// Resolve user input into a canonical `DouyinRoomIdentity`.
/// - Direct `web_rid` / `live.douyin.com/...` resolves immediately offline.
/// - `v.douyin.com/...` short share URLs follow up to 5 redirects strictly within `*.douyin.com`
///   (SSRF-protected) to extract the target `web_rid`.
pub async fn resolve_douyin_room_input(raw: &str) -> Result<DouyinRoomIdentity, String> {
    let parsed = parse_douyin_room_input(raw)?;
    match parsed {
        DouyinParsedInput::DirectWebRid(web_rid) => {
            Ok(DouyinRoomIdentity::from_web_rid(raw.trim(), web_rid))
        }
        DouyinParsedInput::ShortShareUrl(short_url) => {
            let client = reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .timeout(std::time::Duration::from_secs(8))
                .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36 Edg/136.0.0.0")
                .build()
                .map_err(|e| format!("构建短链解析客户端失败: {e}"))?;

            let mut current = Url::parse(&short_url).map_err(|e| format!("短链格式无效: {e}"))?;
            for _hop in 0..5 {
                let host = current.host_str().unwrap_or_default();
                if !is_allowed_douyin_redirect_host(host) {
                    return Err(format!("短链跳转目标域名不受信任: {host}"));
                }
                if let Some(rid) = extract_web_rid_from_url(&current) {
                    return Ok(DouyinRoomIdentity::from_web_rid(raw.trim(), rid));
                }
                let resp = client
                    .get(current.as_str())
                    .send()
                    .await
                    .map_err(|e| format!("解析抖音短链失败: {e}"))?;
                if resp.status().is_redirection() {
                    let Some(loc) = resp
                        .headers()
                        .get(reqwest::header::LOCATION)
                        .and_then(|v| v.to_str().ok())
                    else {
                        break;
                    };
                    current = current
                        .join(loc)
                        .map_err(|e| format!("短链重定向地址无效: {e}"))?;
                    continue;
                }
                if let Some(rid) = extract_web_rid_from_url(resp.url()) {
                    return Ok(DouyinRoomIdentity::from_web_rid(raw.trim(), rid));
                }
                break;
            }
            Err("未能从该抖音短链解析出直播间号，请直接粘贴 live.douyin.com/房间号 链接".into())
        }
    }
}

fn extract_web_rid_from_url(u: &Url) -> Option<String> {
    let host = u.host_str()?.to_ascii_lowercase();
    if host == "live.douyin.com" {
        let seg = u.path_segments()?.next()?;
        if is_valid_web_rid(seg) {
            return Some(seg.to_string());
        }
    }
    for (k, v) in u.query_pairs() {
        if (k == "web_rid" || k == "room_id") && is_valid_web_rid(&v) {
            return Some(v.into_owned());
        }
    }
    None
}

/// Validate an outbound `DouyinRelay` WebSocket URL.
/// Security invariant (V2.1 §2.4): strictly enforces loopback (`127.0.0.1` / `::1` / `localhost`)
/// unless `allow_lan == true` was explicitly confirmed by the user.
pub fn validate_douyin_relay_ws_url(raw: &str, allow_lan: bool) -> Result<Url, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 1024 {
        return Err("外部转发 WebSocket 地址为空或过长".into());
    }
    let parsed = Url::parse(trimmed).map_err(|e| format!("WebSocket 地址格式无效: {e}"))?;
    match parsed.scheme() {
        "ws" | "wss" => {}
        other => {
            return Err(format!(
                "仅支持 ws:// 或 wss:// 转发地址，不支持 {other}://"
            ))
        }
    }
    let host = parsed
        .host_str()
        .ok_or_else(|| "转发地址缺少主机名".to_string())?;
    let clean_host = host.trim_matches(|c| c == '[' || c == ']').to_ascii_lowercase();
    let is_loopback = clean_host == "localhost"
        || clean_host == "127.0.0.1"
        || clean_host == "::1"
        || clean_host.starts_with("127.");
    if !allow_lan && !is_loopback {
        return Err(format!(
            "默认安全策略仅允许连接本机回环地址 (127.0.0.1 / localhost)，已拦截外部地址：{host}"
        ));
    }
    Ok(parsed)
}

/// Redact sensitive query parameter values (`token`, `auth`, `key`, `secret`, `cookie`, `password`)
/// from a relay WebSocket URL before logging or emitting status text.
pub fn redact_ws_url_tokens(raw: &str) -> String {
    let Ok(mut parsed) = Url::parse(raw.trim()) else {
        return raw.to_string();
    };
    if parsed.query().is_none() {
        return parsed.to_string();
    }
    let pairs: Vec<(String, String)> = parsed
        .query_pairs()
        .map(|(k, v)| {
            let kl = k.to_ascii_lowercase();
            let sensitive = kl.contains("token")
                || kl.contains("auth")
                || kl.contains("secret")
                || kl.contains("key")
                || kl.contains("cookie")
                || kl.contains("pass");
            if sensitive {
                (k.into_owned(), "***".to_string())
            } else {
                (k.into_owned(), v.into_owned())
            }
        })
        .collect();
    {
        let mut qp = parsed.query_pairs_mut();
        qp.clear();
        for (k, v) in pairs {
            qp.append_pair(&k, &v);
        }
    }
    parsed.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_numeric_web_url_and_mobile_share_copy() {
        assert_eq!(
            parse_douyin_room_input("88481234567").unwrap(),
            DouyinParsedInput::DirectWebRid("88481234567".into())
        );
        assert_eq!(
            parse_douyin_room_input("https://live.douyin.com/90123456789?enter_from_merge=web")
                .unwrap(),
            DouyinParsedInput::DirectWebRid("90123456789".into())
        );
        assert_eq!(
            parse_douyin_room_input("live.douyin.com/55667788").unwrap(),
            DouyinParsedInput::DirectWebRid("55667788".into())
        );
        assert_eq!(
            parse_douyin_room_input("5.38 复制打开抖音，看看【测试歌回】 https://v.douyin.com/iYAbCdEf/ 一起听歌")
                .unwrap(),
            DouyinParsedInput::ShortShareUrl("https://v.douyin.com/iYAbCdEf/".into())
        );
        assert!(parse_douyin_room_input("https://live.douyin.com/").is_err());
        assert!(parse_douyin_room_input("   ").is_err());
    }

    #[test]
    fn enforces_loopback_default_and_redacts_tokens_in_relay_ws_url() {
        assert!(validate_douyin_relay_ws_url("ws://127.0.0.1:8888", false).is_ok());
        assert!(validate_douyin_relay_ws_url("ws://localhost:9001/ws", false).is_ok());
        assert!(validate_douyin_relay_ws_url("ws://[::1]:8888", false).is_ok());
        // Non-loopback blocked by default
        assert!(validate_douyin_relay_ws_url("ws://192.168.1.50:8888", false).is_err());
        assert!(validate_douyin_relay_ws_url("ws://evil.example.com/ws", false).is_err());
        assert!(validate_douyin_relay_ws_url("http://127.0.0.1:8888", false).is_err());
        // Explicitly opted-in LAN allowed
        assert!(validate_douyin_relay_ws_url("ws://192.168.1.50:8888", true).is_ok());

        let masked = redact_ws_url_tokens("ws://127.0.0.1:8888/ws?token=supersecret123&room=99");
        assert!(!masked.contains("supersecret123"));
        assert!(masked.contains("room=99"));
        assert!(masked.contains("token=%2A%2A%2A") || masked.contains("token=***"));
    }
}
