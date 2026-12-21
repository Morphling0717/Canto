use crate::config::TextInfoConfig;
use crate::model::{NowPlaying, QueueItem};
use parking_lot::Mutex;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

/// Content hash cache per output path so identical `current.txt` / `playlist.txt` content
/// never causes redundant disk writes on every snapshot broadcast.
fn last_written_hashes() -> &'static Mutex<HashMap<PathBuf, u64>> {
    static CACHE: OnceLock<Mutex<HashMap<PathBuf, u64>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn fnv1a_64(bytes: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for &b in bytes {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    h
}

/// Single-pass template substitution so user-supplied values (e.g. a song titled `{user}`)
/// never get expanded again by subsequent placeholder replacements.
fn render_template(template: &str, vars: &[(&str, &str)]) -> String {
    let mut out = String::with_capacity(template.len() + 32);
    let bytes = template.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i] == b'{' {
            let mut matched = false;
            for &(token, val) in vars {
                if template[i..].starts_with(token) {
                    out.push_str(val);
                    i += token.len();
                    matched = true;
                    break;
                }
            }
            if matched {
                continue;
            }
        }
        let ch = template[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

#[cfg(windows)]
fn atomic_replace_file(src: &Path, dst: &Path) -> bool {
    use std::os::windows::ffi::OsStrExt;
    const MOVEFILE_REPLACE_EXISTING: u32 = 0x0000_0001;
    const MOVEFILE_WRITE_THROUGH: u32 = 0x0000_0008;

    #[link(name = "kernel32")]
    extern "system" {
        fn MoveFileExW(
            lp_existing_file_name: *const u16,
            lp_new_file_name: *const u16,
            dw_flags: u32,
        ) -> i32;
    }

    let src_w: Vec<u16> = src
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let dst_w: Vec<u16> = dst
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    // SAFETY: Both pointers are valid NUL-terminated UTF-16 buffers for the duration of the call.
    unsafe {
        MoveFileExW(
            src_w.as_ptr(),
            dst_w.as_ptr(),
            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
        ) != 0
    }
}

#[cfg(not(windows))]
fn atomic_replace_file(src: &Path, dst: &Path) -> bool {
    std::fs::rename(src, dst).is_ok()
}

/// Write UTF-8 text atomically via sibling `.tmp` + `MoveFileExW` (Windows) / `rename` (Unix)
/// so OBS Text Source never reads a half-truncated empty file mid-write. Skips disk I/O completely
/// when the FNV-1a content hash matches what was already written to `path`.
fn write_text_atomic_dedup(path: &Path, content: &str) -> bool {
    let hash = fnv1a_64(content.as_bytes());
    {
        let cache = last_written_hashes().lock();
        if cache.get(path) == Some(&hash) {
            return false;
        }
    }

    let unique = uuid::Uuid::new_v4().simple();
    let tmp = path.with_extension(format!("txt.{unique}.tmp"));
    let written = if std::fs::write(&tmp, content).is_ok() {
        if atomic_replace_file(&tmp, path) {
            true
        } else {
            let _ = std::fs::remove_file(&tmp);
            std::fs::write(path, content).is_ok()
        }
    } else {
        std::fs::write(path, content).is_ok()
    };

    if written {
        let mut cache = last_written_hashes().lock();
        if cache.len() > 64 {
            cache.clear();
        }
        cache.insert(path.to_path_buf(), hash);
    }
    written
}

/// Write OBS legacy Text Source files (`current.txt` and `playlist.txt`) when enabled.
pub fn write_text_info(
    cfg: &TextInfoConfig,
    now_playing: Option<&NowPlaying>,
    queue: &[QueueItem],
) {
    if !cfg.enabled || cfg.output_dir.trim().is_empty() {
        return;
    }
    let dir = Path::new(&cfg.output_dir);
    let current_path = dir.join("current.txt");
    let playlist_path = dir.join("playlist.txt");

    let current_text = match now_playing {
        Some(np) => render_template(
            &cfg.current_template,
            &[
                ("{title}", np.item.media.title.as_str()),
                ("{artist}", np.item.media.artist.as_str()),
                ("{user}", np.item.requester.name.as_str()),
                ("{provider}", np.item.media.meta.provider.as_str()),
            ],
        ),
        None => "暂无播放".to_string(),
    };

    let playlist_text: String = queue
        .iter()
        .enumerate()
        .map(|(i, item)| {
            let idx_str = (i + 1).to_string();
            render_template(
                &cfg.playlist_template,
                &[
                    ("{index}", idx_str.as_str()),
                    ("{title}", item.media.title.as_str()),
                    ("{artist}", item.media.artist.as_str()),
                    ("{user}", item.requester.name.as_str()),
                    ("{provider}", item.media.meta.provider.as_str()),
                ],
            )
        })
        .collect::<Vec<_>>()
        .join("\n");

    // Fast path: check both hashes before even touching `create_dir_all`
    let cur_hash = fnv1a_64(current_text.as_bytes());
    let pl_hash = fnv1a_64(playlist_text.as_bytes());
    {
        let cache = last_written_hashes().lock();
        if cache.get(&current_path) == Some(&cur_hash)
            && cache.get(&playlist_path) == Some(&pl_hash)
        {
            return;
        }
    }

    if std::fs::create_dir_all(dir).is_err() {
        return;
    }
    write_text_atomic_dedup(&current_path, &current_text);
    write_text_atomic_dedup(&playlist_path, &playlist_text);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn template_substitution_is_single_pass_and_immune_to_placeholder_injection() {
        let out = render_template(
            "{title} - {user}",
            &[("{title}", "{user}"), ("{user}", "观众A")],
        );
        assert_eq!(out, "{user} - 观众A");
    }

    #[test]
    fn atomic_dedup_skips_identical_writes_and_replaces_on_change() {
        let dir = std::env::temp_dir().join(format!(
            "canto_textinfo_test_{}",
            uuid::Uuid::new_v4().simple()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("current.txt");

        assert!(write_text_atomic_dedup(&file, "晴天 - 周杰伦"));
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "晴天 - 周杰伦");

        // Second identical write must be deduplicated (returns false, zero disk write)
        assert!(!write_text_atomic_dedup(&file, "晴天 - 周杰伦"));

        // Changed content replaces cleanly via MoveFileExW / rename
        assert!(write_text_atomic_dedup(&file, "夜曲 - 周杰伦"));
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "夜曲 - 周杰伦");

        let _ = std::fs::remove_dir_all(&dir);
    }
}
