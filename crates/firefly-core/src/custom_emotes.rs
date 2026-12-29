//! Streamer local custom animated emoticon override directory (`{data_dir}/custom-emotes/`).
//!
//! Why this exists:
//! Bilibili's streamer dashboard ONLY allows uploading static PNGs for room-exclusive fan-club /
//! Guard stickers (`room_{room_id}_*`), so no official animated asset exists on Bilibili's CDN for
//! those stickers. By dropping the artist's original `.webp` / `.apng` / `.gif` / `.png` file into
//! `{data_dir}/custom-emotes/` named after the sticker (e.g. `主播贴贴.webp` or `打call.gif`), Canto
//! automatically substitutes the local high-FPS animated asset on the overlay with 0ms latency!

use firefly_liveroom::{
    extract_bracket_tokens, unwrap_live_emot_token, DanmakuEmot, DanmakuMessage,
};
use parking_lot::RwLock;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

const MAX_CUSTOM_EMOTE_FILES: usize = 512;
const MAX_CUSTOM_EMOTE_BYTES: u64 = 8 * 1024 * 1024; // 8 MiB per local animated emote

#[derive(Debug, Clone)]
pub struct CustomEmoteEntry {
    pub filename: String,
    pub url: String,
    pub is_dynamic: bool,
}

#[derive(Default)]
struct CustomEmoteIndex {
    /// Lowercase normalized key (`"主播贴贴"`, `"[主播贴贴]"`, `"room_123_01"`, etc.) -> entry
    by_key: HashMap<String, CustomEmoteEntry>,
    file_count: usize,
}

#[derive(Clone)]
pub struct CustomEmotesStore {
    dir: PathBuf,
    index: Arc<RwLock<CustomEmoteIndex>>,
}

impl Default for CustomEmotesStore {
    fn default() -> Self {
        Self {
            dir: PathBuf::new(),
            index: Arc::new(RwLock::new(CustomEmoteIndex::default())),
        }
    }
}

/// Detect whether raw raster bytes represent an animated image:
/// - Animated WebP (`RIFF....WEBP` containing `ANIM` chunk)
/// - GIF (`GIF89a` / `GIF87a`)
/// - APNG (`\x89PNG` containing `acTL` chunk before `IDAT`)
pub fn sniff_is_animated_raster(bytes: &[u8]) -> bool {
    if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        let scan_end = bytes.len().min(4096);
        return bytes[12..scan_end].windows(4).any(|w| w == b"ANIM");
    }
    if bytes.len() >= 6 && (&bytes[..6] == b"GIF89a" || &bytes[..6] == b"GIF87a") {
        return true;
    }
    if bytes.len() >= 24 && &bytes[..8] == b"\x89PNG\r\n\x1a\n" {
        let scan_end = bytes.len().min(4096);
        let slice = &bytes[8..scan_end];
        let actl = slice.windows(4).position(|w| w == b"acTL");
        let idat = slice.windows(4).position(|w| w == b"IDAT");
        return match (actl, idat) {
            (Some(a), Some(i)) => a < i,
            (Some(_), None) => true,
            _ => false,
        };
    }
    false
}

/// Sniff supported raster MIME type strictly from magic bytes (never trusts extension or allows SVG/HTML).
pub fn sniff_raster_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else if bytes.len() >= 8 && &bytes[..8] == b"\x89PNG\r\n\x1a\n" {
        Some("image/png")
    } else if bytes.len() >= 6 && (&bytes[..6] == b"GIF89a" || &bytes[..6] == b"GIF87a") {
        Some("image/gif")
    } else {
        None
    }
}

fn is_namespaced_pack_candidate(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed
        .as_bytes()
        .get(..9)
        .is_some_and(|b| b.eq_ignore_ascii_case(b"official_"))
    {
        return true;
    }
    let unwrapped = unwrap_live_emot_token(trimmed);
    if !(unwrapped.starts_with('[') && unwrapped.ends_with(']')) {
        return false;
    }
    let inner = &unwrapped[1..unwrapped.len() - 1];
    inner.contains('_') && !inner.is_empty()
}
fn is_supported_ext(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|s| s.to_str())
            .map(|s| s.to_ascii_lowercase())
            .as_deref(),
        Some("webp" | "gif" | "apng" | "png")
    )
}

fn derive_alias_lower(raw: &str) -> String {
    let unwrapped = unwrap_live_emot_token(raw);
    let inner = unwrapped
        .trim()
        .trim_start_matches('[')
        .trim_end_matches(']');
    if let Some(rest) = inner.strip_prefix("UPOWER_") {
        if let Some((_mid, alias)) = rest.split_once('_') {
            if !alias.trim().is_empty() {
                return alias.trim().to_ascii_lowercase();
            }
        }
    }
    if let Some((_prefix, alias)) = inner.rsplit_once('_') {
        if !alias.trim().is_empty() {
            return alias.trim().to_ascii_lowercase();
        }
    }
    inner.to_ascii_lowercase()
}

impl CustomEmotesStore {
    pub fn new(data_dir: &Path) -> Self {
        let store = Self {
            dir: data_dir.join("custom-emotes"),
            index: Arc::new(RwLock::new(CustomEmoteIndex::default())),
        };
        if store.dir.is_dir() {
            store.reload();
        }
        store
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    pub fn count(&self) -> usize {
        self.index.read().file_count
    }

    pub fn ensure_dir_with_readme(&self) -> std::io::Result<PathBuf> {
        if self.dir.as_os_str().is_empty() {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "custom-emotes 目录未初始化",
            ));
        }
        std::fs::create_dir_all(&self.dir)?;
        let readme = self.dir.join("使用说明.txt");
        if !readme.exists() {
            let content = "歌匣 · Canto 本地自定义动态表情覆盖目录\r\n\
========================================\r\n\
\r\n\
用途：\r\n\
B 站主播后台上传「房间专属表情 / 舰长表情」时官方只允许上传静态 PNG。\r\n\
如果你手里有画师给的原版动图（推荐透明动态 .webp，也支持 .apng / .gif / .png），\r\n\
把文件直接放进这个文件夹，并以【直播间表情名称】命名即可！\r\n\
\r\n\
命名示例：\r\n\
- 主播贴贴.webp        -> 自动替换名为「主播贴贴」或「[主播贴贴]」的房间表情\r\n\
- 打call.gif          -> 自动替换名为「打call」或「[打call]」的表情\r\n\
- room_123456_01.webp -> 按 B 站 emoticon_unique 精确匹配\r\n\
\r\n\
放入文件后，在歌匣「弹幕姬 → 动态表情」旁点一下「刷新」立即生效（无需重启）。\r\n";
            let _ = std::fs::write(&readme, content);
        }
        Ok(self.dir.clone())
    }

    /// Rescan `{data_dir}/custom-emotes/` and rebuild the in-memory lookup map.
    pub fn reload(&self) -> usize {
        if self.dir.as_os_str().is_empty() || !self.dir.is_dir() {
            let mut g = self.index.write();
            g.by_key.clear();
            g.file_count = 0;
            return 0;
        }
        let Ok(rd) = std::fs::read_dir(&self.dir) else {
            return 0;
        };

        let mut next = CustomEmoteIndex::default();
        for ent in rd.flatten() {
            if next.file_count >= MAX_CUSTOM_EMOTE_FILES {
                break;
            }
            let path = ent.path();
            if !path.is_file() || !is_supported_ext(&path) {
                continue;
            }
            let Ok(meta) = ent.metadata() else {
                continue;
            };
            if meta.len() == 0 || meta.len() > MAX_CUSTOM_EMOTE_BYTES {
                continue;
            }
            let Some(filename) = path
                .file_name()
                .and_then(|s| s.to_str())
                .map(str::to_string)
            else {
                continue;
            };
            let Some(stem) = path
                .file_stem()
                .and_then(|s| s.to_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                continue;
            };

            // Read up to first 4 KiB to sniff genuine magic bytes & animation header
            let mut head = vec![0u8; (meta.len() as usize).min(4096)];
            let Ok(mut f) = std::fs::File::open(&path) else {
                continue;
            };
            use std::io::Read;
            let Ok(n) = f.read(&mut head) else {
                continue;
            };
            head.truncate(n);
            if sniff_raster_mime(&head).is_none() {
                continue;
            }
            let is_dynamic = sniff_is_animated_raster(&head);
            let url = format!("/custom-emotes/{}", urlencoding::encode(&filename));
            let entry = CustomEmoteEntry {
                filename,
                url,
                is_dynamic,
            };

            let raw_lower = stem.to_ascii_lowercase();
            let unwrapped_lower = unwrap_live_emot_token(stem).to_ascii_lowercase();
            let inner_lower = unwrapped_lower
                .trim_start_matches('[')
                .trim_end_matches(']')
                .trim()
                .to_string();

            // Priority: animated files beat static files of the same stem (e.g. `.webp` beats `.png`)
            for key in [
                raw_lower,
                unwrapped_lower,
                inner_lower.clone(),
                format!("[{inner_lower}]"),
            ] {
                if key.is_empty() || key == "[]" {
                    continue;
                }
                let replace = next
                    .by_key
                    .get(&key)
                    .is_none_or(|prev| !prev.is_dynamic && entry.is_dynamic);
                if replace {
                    next.by_key.insert(key, entry.clone());
                }
            }
            next.file_count += 1;
        }

        let count = next.file_count;
        *self.index.write() = next;
        count
    }

    /// Safely resolve a single-segment filename inside `{data_dir}/custom-emotes/`.
    pub fn resolve_file_path(&self, raw_filename: &str) -> Option<PathBuf> {
        if self.dir.as_os_str().is_empty() {
            return None;
        }
        let decoded = urlencoding::decode(raw_filename).ok()?;
        let name = decoded.trim();
        if name.is_empty()
            || name.contains('/')
            || name.contains('\\')
            || name.contains("..")
            || name.starts_with('.')
        {
            return None;
        }
        let candidate = self.dir.join(name);
        if !candidate.is_file() || !is_supported_ext(&candidate) {
            return None;
        }
        let canon_dir = std::fs::canonicalize(&self.dir).ok()?;
        let canon_file = std::fs::canonicalize(&candidate).ok()?;
        if !canon_file.starts_with(&canon_dir) {
            return None;
        }
        Some(canon_file)
    }

    fn lookup_locked<'a>(
        idx: &'a CustomEmoteIndex,
        candidates: &[&str],
    ) -> Option<&'a CustomEmoteEntry> {
        for &raw in candidates {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                continue;
            }
            let lower = trimmed.to_ascii_lowercase();
            if let Some(hit) = idx.by_key.get(&lower) {
                return Some(hit);
            }
            let unwrapped = unwrap_live_emot_token(trimmed).to_ascii_lowercase();
            if unwrapped != lower {
                if let Some(hit) = idx.by_key.get(&unwrapped) {
                    return Some(hit);
                }
            }
            // Never strip pack prefixes (`[星瞳_打call]` -> `"打call"`) to match a bare local
            // file (`打call.gif`): bare local files only match unnamespaced room stickers or
            // unnamespaced `[打call]`, never hijacking other creators' namespaced packs!
            if !is_namespaced_pack_candidate(trimmed) {
                let alias = derive_alias_lower(trimmed);
                if !alias.is_empty() {
                    if let Some(hit) = idx.by_key.get(&alias) {
                        return Some(hit);
                    }
                }
            }
        }
        None
    }

    /// Apply highest-priority local custom animated emote overrides to a `DanmakuMessage`.
    /// Returns `true` if any sticker or inline emot was upgraded/matched.
    pub fn apply_to_danmaku(&self, dm: &mut DanmakuMessage, animate_emots: bool) -> bool {
        let idx = self.index.read();
        if idx.by_key.is_empty() {
            return false;
        }
        let mut changed = false;

        // 1. Existing `dm.sticker` (e.g. Bilibili static-only room/Guard sticker `room_*` or `upower_*`)
        if let Some(ref mut st) = dm.sticker {
            // Never let a bare alias file like `打call.webp` hijack Bilibili's official `official_*`
            // sticker unless the streamer explicitly named the file `official_147.webp`.
            let is_official_sticker = st
                .token
                .trim()
                .as_bytes()
                .get(..9)
                .is_some_and(|b| b.eq_ignore_ascii_case(b"official_"));
            let hit_opt = if is_official_sticker {
                Self::lookup_locked(&idx, &[&st.token])
            } else {
                Self::lookup_locked(&idx, &[&st.token, &dm.text])
            };
            if let Some(hit) = hit_opt {
                if st.static_url.is_none() && !st.url.is_empty() && st.url != hit.url {
                    st.static_url = Some(st.url.clone());
                }
                if hit.is_dynamic {
                    if st.animated_url.as_deref() != Some(hit.url.as_str()) {
                        st.animated_url = Some(hit.url.clone());
                        changed = true;
                    }
                    if animate_emots {
                        if st.url != hit.url || !st.is_dynamic {
                            st.url = hit.url.clone();
                            st.is_dynamic = true;
                            changed = true;
                        }
                    } else if let Some(ref fallback) = st.static_url {
                        if st.url != *fallback || st.is_dynamic {
                            st.url = fallback.clone();
                            st.is_dynamic = false;
                            changed = true;
                        }
                    }
                } else if st.url != hit.url {
                    st.url = hit.url.clone();
                    st.is_dynamic = false;
                    changed = true;
                }
                if st.width <= 32 || st.height <= 32 {
                    st.width = 0;
                    st.height = 0;
                }
            }
        }

        // 2. Existing inline `dm.emots`
        for em in &mut dm.emots {
            if let Some(hit) = Self::lookup_locked(&idx, &[&em.token]) {
                if em.static_url.is_none() && !em.url.is_empty() && em.url != hit.url {
                    em.static_url = Some(em.url.clone());
                }
                if hit.is_dynamic {
                    if em.animated_url.as_deref() != Some(hit.url.as_str()) {
                        em.animated_url = Some(hit.url.clone());
                        changed = true;
                    }
                    if animate_emots && (em.url != hit.url || !em.is_dynamic) {
                        em.url = hit.url.clone();
                        em.is_dynamic = true;
                        changed = true;
                    }
                } else if em.url != hit.url {
                    em.url = hit.url.clone();
                    em.is_dynamic = false;
                    changed = true;
                }
            }
        }

        // 3. Standalone whole-message text matching a local custom emote file — strictly requires
        //    explicit bracketed `[...]` syntax so plain text like `"吃瓜"` is never hijacked.
        let trimmed = dm.text.trim();
        let is_single_bracket = trimmed.starts_with('[')
            && trimmed.ends_with(']')
            && extract_bracket_tokens(trimmed).len() == 1;
        if dm.sticker.is_none() && dm.emots.is_empty() && is_single_bracket {
            if let Some(hit) = Self::lookup_locked(&idx, &[trimmed]) {
                dm.sticker = Some(DanmakuEmot {
                    token: trimmed.to_string(),
                    url: hit.url.clone(),
                    animated_url: hit.is_dynamic.then(|| hit.url.clone()),
                    static_url: None,
                    label: Some(trimmed.to_string()),
                    width: 0,
                    height: 0,
                    is_dynamic: hit.is_dynamic && animate_emots,
                });
                return true;
            }
        }

        // 4. Inline `[...]` tokens in `dm.text` matching local custom emotes
        if dm.sticker.is_none() {
            for tok in extract_bracket_tokens(&dm.text) {
                if dm.emots.iter().any(|e| e.token == tok) {
                    continue;
                }
                if let Some(hit) = Self::lookup_locked(&idx, &[&tok]) {
                    dm.emots.push(DanmakuEmot {
                        token: tok,
                        url: hit.url.clone(),
                        animated_url: hit.is_dynamic.then(|| hit.url.clone()),
                        static_url: None,
                        label: None,
                        width: 48,
                        height: 48,
                        is_dynamic: hit.is_dynamic && animate_emots,
                    });
                    changed = true;
                }
            }
        }

        changed
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn custom_emotes_overrides_static_room_sticker_with_local_animated_gif() {
        let dir = std::env::temp_dir().join(format!(
            "canto_custom_emotes_test_{}",
            uuid::Uuid::new_v4().simple()
        ));
        let emotes_dir = dir.join("custom-emotes");
        std::fs::create_dir_all(&emotes_dir).unwrap();
        // Minimal valid GIF89a header
        std::fs::write(emotes_dir.join("主播贴贴.gif"), b"GIF89a\x01\x00\x01\x00\x00\x00\x00;").unwrap();

        let store = CustomEmotesStore::new(&dir);
        assert_eq!(store.count(), 1);
        assert!(store.resolve_file_path("主播贴贴.gif").is_some());
        assert!(store.resolve_file_path("../secret.gif").is_none());

        let mut dm = DanmakuMessage {
            room_id: 1900561793,
            text: "主播贴贴".into(),
            sticker: Some(DanmakuEmot {
                token: "room_1900561793_01".into(),
                url: "https://i0.hdslb.com/bfs/live/static_room_sticker.png".into(),
                width: 20,
                height: 20,
                is_dynamic: false,
                ..DanmakuEmot::default()
            }),
            ..DanmakuMessage::default()
        };

        assert!(store.apply_to_danmaku(&mut dm, true));
        let st = dm.sticker.unwrap();
        assert!(st.is_dynamic);
        assert!(st.url.starts_with("/custom-emotes/"));
        assert_eq!(
            st.static_url.as_deref(),
            Some("https://i0.hdslb.com/bfs/live/static_room_sticker.png")
        );
        assert_eq!(st.width, 0);
        assert_eq!(st.height, 0);

        // Must NOT hijack Bilibili official sticker `official_147` or plain unbracketed text
        let mut official_dm = DanmakuMessage {
            room_id: 1900561793,
            text: "主播贴贴".into(),
            sticker: Some(DanmakuEmot {
                token: "official_147".into(),
                url: "https://i0.hdslb.com/bfs/emote/official.webp".into(),
                width: 120,
                height: 120,
                is_dynamic: true,
                ..DanmakuEmot::default()
            }),
            ..DanmakuMessage::default()
        };
        assert!(!store.apply_to_danmaku(&mut official_dm, true));
        assert_eq!(
            official_dm.sticker.as_ref().unwrap().url,
            "https://i0.hdslb.com/bfs/emote/official.webp"
        );

        let mut plain_dm = DanmakuMessage {
            room_id: 1900561793,
            text: "主播贴贴".into(),
            ..DanmakuMessage::default()
        };
        assert!(!store.apply_to_danmaku(&mut plain_dm, true));
        assert!(plain_dm.sticker.is_none());

        // Never let a bare `主播贴贴.gif` hijack a namespaced pack sticker (`upower_[其他主播_主播贴贴]`)
        // or namespaced inline emot (`[其他主播_主播贴贴]`) unless the local file carries that namespace!
        let mut other_pack_dm = DanmakuMessage {
            room_id: 1900561793,
            text: "[其他主播_主播贴贴]".into(),
            sticker: Some(DanmakuEmot {
                token: "upower_[其他主播_主播贴贴]".into(),
                url: "https://i0.hdslb.com/bfs/garb/other_pack.webp".into(),
                width: 120,
                height: 120,
                is_dynamic: true,
                ..DanmakuEmot::default()
            }),
            ..DanmakuMessage::default()
        };
        assert!(!store.apply_to_danmaku(&mut other_pack_dm, true));
        assert_eq!(
            other_pack_dm.sticker.as_ref().unwrap().url,
            "https://i0.hdslb.com/bfs/garb/other_pack.webp"
        );

        let mut other_inline_dm = DanmakuMessage {
            room_id: 1900561793,
            text: "哈哈[其他主播_主播贴贴]".into(),
            emots: vec![DanmakuEmot {
                token: "[其他主播_主播贴贴]".into(),
                url: "https://i0.hdslb.com/bfs/garb/other_inline.png".into(),
                width: 28,
                height: 28,
                is_dynamic: false,
                ..DanmakuEmot::default()
            }],
            ..DanmakuMessage::default()
        };
        assert!(!store.apply_to_danmaku(&mut other_inline_dm, true));
        assert_eq!(
            other_inline_dm.emots[0].url,
            "https://i0.hdslb.com/bfs/garb/other_inline.png"
        );

        let _ = std::fs::remove_dir_all(&dir);
    }
}
