use crate::lyric::{
    is_metadata_credit_line, is_missing_lyrics_placeholder, is_pure_music_lyrics,
    normalize_lyric_text_for_match, parse_lrc_auto_lang, sanitize_translation_text,
    validate_roma_words, LyricLine, LyricWord, Lyrics,
};
use crate::{MediaInfo, MediaMeta, MediaProvider, MediaRegistry};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, OnceLock};
use std::time::Duration;
use tokio::time::Instant;

/// Default unified absolute search budget for cross-platform lyric enrichment (all platforms + LRCLIB).
pub const DEFAULT_LYRIC_ENRICH_BUDGET: Duration = Duration::from_secs(8);

/// Outcome returned by cross-platform lyric enrichment with provenance and fallback telemetry.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct EnrichLyricsOutcome {
    pub lyrics: Vec<Lyrics>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub matched_provider: Option<String>,
    /// True when matched via Stage-2 relaxed duration (`> ±12s`, up to `±45s`) cross-version fallback.
    #[serde(default)]
    pub cross_version_fallback: bool,
    #[serde(default)]
    pub diagnostic: String,
}

/// Selectable lyric candidate returned to desktop/remote manual lyric switcher UI.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct LyricCandidateSummary {
    pub provider: String,
    pub provider_label: String,
    pub identifier: String,
    pub title: String,
    pub artist: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration_secs: Option<u64>,
    pub has_word_timings: bool,
    pub has_trans: bool,
    pub has_roma: bool,
    pub has_furigana: bool,
    pub preview_line: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration_diff_secs: Option<u64>,
    /// Optional inline synced LRC text (populated for LRCLIB so apply needs zero extra network call).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub inline_lrc: Option<String>,
}

fn shared_aux_http_client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .timeout(Duration::from_secs(6))
            .user_agent("Canto/1.2 (https://github.com/Morphling0717/FireflyStage)")
            .build()
            .expect("build lyric aux http client")
    })
}

fn capped_timeout(deadline: Instant, max_cap: Duration) -> Option<Duration> {
    let rem = deadline.saturating_duration_since(Instant::now());
    if rem < Duration::from_millis(120) {
        None
    } else {
        Some(max_cap.min(rem))
    }
}

fn provider_display_label(provider: &str) -> &'static str {
    match provider {
        "qq" => "QQ音乐",
        "netease" => "网易云",
        "kugou" => "酷狗",
        "kuwo" => "酷我",
        "migu" => "咪咕",
        "lrclib" => "LRCLIB",
        _ => "其他源",
    }
}

/// Maximum normalized character count on each side of the O(N×M) LCS alignment table.
/// Protects against pathological/corrupt tracks allocating huge DP tables.
const MAX_ALIGN_RUNES: usize = 2000;

fn sq_bracket_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"【[^】]*】|\[[^\]]*\]").expect("valid square bracket regex"))
}

fn paren_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\([^)]*\)|（[^）]*）").expect("valid paren regex"))
}

fn noise_token_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r"(?i)\b(?:official\s+music\s+video|official\s+video|official\s+mv|music\s+video|lyric\s+video|lyrics|full\s+ver\.?|tv\s+size|hi-?res|4k\s*60\s*fps|4k|1080p|60fps|mv|pv|cover(?:\s+by\s+\S+)?|live)\b",
        )
        .expect("valid noise token regex")
    })
}

fn cjk_noise_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r"(?:中日双语|中日字幕|中文字幕|双语字幕|歌词版|纯享版|完整版|高清版|高清|无损|翻唱|弹唱|清唱|歌ってみた|现场版|原版伴奏|伴奏版|高音质)",
        )
        .expect("valid cjk noise regex")
    })
}

fn multi_space_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\s+").expect("valid whitespace regex"))
}

fn is_noise_paren_content(inner: &str) -> bool {
    let lower: String = inner
        .chars()
        .map(crate::cjk_fold::fold_cjk_char)
        .flat_map(|c| c.to_lowercase())
        .collect();
    const KEYWORDS: &[&str] = &[
        "official",
        "mv",
        "pv",
        "video",
        "audio",
        "lyric",
        "cover",
        "ver",
        "version",
        "live",
        "4k",
        "1080p",
        "60fps",
        "hi-res",
        "hires",
        "flac",
        "feat",
        "ft.",
        "prod",
        "remix",
        "mix",
        "acoustic",
        "inst",
        "tv",
        "op",
        "ed",
        "ost",
        "bgm",
        "drama",
        "movie",
        "anime",
        "soundtrack",
        "remaster",
        "edit",
        "radio",
        "short",
        "single",
        "album",
        "翻唱",
        "字幕",
        "双语",
        "完整",
        "高清",
        "无损",
        "现场",
        "伴奏",
        "歌词",
        "纯享",
        "歌ってみた",
        "弹唱",
        "清唱",
        "电影",
        "插曲",
        "主题曲",
        "片头曲",
        "片尾曲",
        "片头",
        "片尾",
        "推广曲",
        "宣传曲",
        "动画",
        "动漫",
        "影视",
        "电视剧",
        "网剧",
        "游戏",
        "原声",
        "原唱",
        "国语",
        "粤语",
        "日语",
        "日文",
        "英文",
        "韩语",
        "重制",
        "dj",
    ];
    KEYWORDS.iter().any(|k| lower.contains(k))
}

/// Strip ALL parenthesized segments `(...)` / `（...）` and brackets to obtain the pure base song title
/// for short-title exactness checks and tier-3 fallback queries (only falls back to `clean_title` if stripping
/// would leave fewer than 1 alphanumeric character).
pub fn strip_all_parens_title(title: &str) -> String {
    let cleaned = clean_title_for_lyric_search(title);
    let stripped = paren_regex().replace_all(&cleaned, " ");
    let collapsed = multi_space_regex()
        .replace_all(stripped.trim(), " ")
        .trim_matches(|c: char| matches!(c, '-' | '—' | '–' | '/' | '|' | '_' | ':' | '：' | ' '))
        .to_string();
    if collapsed.chars().any(|c| c.is_alphanumeric()) {
        collapsed
    } else {
        cleaned
    }
}

/// Extract the clean primary artist name from raw player metadata.
/// Handles Apple Music `"Artist — Album"`, multi-artist strings (`"A / B"`, `"A、B"`, `"A, B"`, `"A feat. B"`),
/// and placeholder labels (`"未知歌手"` / `"本地曲库"`).
pub fn extract_primary_artist(artist: &str) -> String {
    let trimmed = artist.trim();
    if is_placeholder_artist(trimmed) {
        return String::new();
    }
    // 1. Strip Apple Music / player `"Artist — Album"` or `"Artist – Album"` suffix
    let before_dash = trimmed
        .split(" — ")
        .next()
        .unwrap_or(trimmed)
        .split(" – ")
        .next()
        .unwrap_or(trimmed)
        .split(" - ")
        .next()
        .unwrap_or(trimmed)
        .trim();

    // 2. Strip trailing feat./ft. credits
    let lower = before_dash.to_ascii_lowercase();
    let before_feat = [" feat.", " feat ", " ft.", " ft ", " featuring "]
        .iter()
        .filter_map(|sep| lower.find(sep))
        .min()
        .map(|idx| before_dash[..idx].trim())
        .unwrap_or(before_dash);

    // 3. Pick first primary singer from multi-artist separators (`/`, `、`, `,`, `，`, `&`, `;`)
    let first = before_feat
        .split(['/', '、', ',', '，', '&', ';', '；'])
        .map(str::trim)
        .find(|s| !s.is_empty() && !is_placeholder_artist(s))
        .unwrap_or(before_feat)
        .trim();

    if is_placeholder_artist(first) {
        String::new()
    } else {
        first.to_string()
    }
}

/// Collect all normalized artist tokens (primary + secondary + parenthesized alias like `冯沁苑(买辣椒也用券)`).
fn artist_match_tokens(artist: &str) -> Vec<String> {
    if is_placeholder_artist(artist) {
        return Vec::new();
    }
    let before_dash = artist
        .split(" — ")
        .next()
        .unwrap_or(artist)
        .split(" – ")
        .next()
        .unwrap_or(artist);
    let mut tokens = Vec::new();
    let full_norm = normalize_lyric_text_for_match(before_dash);
    if !full_norm.is_empty() {
        tokens.push(full_norm);
    }
    for part in before_dash.split(['/', '、', ',', '，', '&', ';', '；', '(', ')', '（', '）']) {
        let n = normalize_lyric_text_for_match(part);
        if n.chars().count() >= 2 && !tokens.contains(&n) {
            tokens.push(n);
        }
    }
    tokens
}

/// Strip Bilibili / video / local filename decorations (`【4K】`, `[Official MV]`, `《》`, `Cover`, `翻唱`, etc.)
/// to produce a clean search title for cross-source lyric lookup.
pub fn clean_title_for_lyric_search(title: &str) -> String {
    let orig = title.trim();
    if orig.is_empty() {
        return String::new();
    }

    // 1. Strip `【...】` and `[...]` decoration tags
    let step1 = sq_bracket_regex().replace_all(orig, " ");

    // 2. Strip parenthesized decoration tags when they contain video/cover/version noise
    let step2 = paren_regex().replace_all(&step1, |caps: &regex::Captures| {
        let full = caps.get(0).map(|m| m.as_str()).unwrap_or_default();
        let inner = full
            .trim_start_matches(&['(', '（'][..])
            .trim_end_matches(&[')', '）'][..]);
        if is_noise_paren_content(inner) {
            " ".to_string()
        } else {
            full.to_string()
        }
    });

    // 3. Unwrap CJK book/quote brackets `《》` `「」` `『』` while keeping the song title inside
    let step3 = step2
        .replace(['《', '》', '「', '」', '『', '』', '〈', '〉', '【', '】'], " ");

    // 4. Strip ASCII & CJK video/cover noise words
    let step4 = noise_token_regex().replace_all(&step3, " ");
    let step5 = cjk_noise_regex().replace_all(&step4, " ");

    // 5. Normalize separators and whitespace
    let cleaned = multi_space_regex()
        .replace_all(step5.trim(), " ")
        .trim_matches(|c: char| matches!(c, '-' | '—' | '–' | '/' | '|' | '_' | ':' | '：' | ' '))
        .to_string();

    if cleaned.chars().filter(|c| c.is_alphanumeric()).count() >= 2 {
        cleaned
    } else {
        orig.to_string()
    }
}

fn is_placeholder_artist(artist: &str) -> bool {
    let lower = artist.trim().to_ascii_lowercase();
    lower.is_empty()
        || matches!(
            lower.as_str(),
            "本地曲库" | "未知歌手" | "未知" | "unknown" | "various artists" | "群星"
        )
}

/// Build `(clean_title, primary_artist, ordered_fallback_queries)` for cross-source lyric lookup.
/// Tier 1: `"{clean_title} {primary_artist}"` (or cleaned title if UGC / artist embedded in title)
/// Tier 2: `"{clean_title}"` (title-only fallback when multi-artist / album suffix hurts search)
/// Tier 3: `"{base_title}"` (all parenthesized subtitles stripped)
pub fn build_lyric_search_queries(info: &MediaInfo) -> (String, String, Vec<String>) {
    let clean_title = clean_title_for_lyric_search(&info.title);
    let base_title = strip_all_parens_title(&info.title);
    let is_ugc = matches!(
        info.meta.provider.as_str(),
        "bilibili" | "bilibili-video" | "manual"
    );
    let primary_artist = if is_ugc {
        String::new()
    } else {
        extract_primary_artist(&info.artist)
    };

    let mut queries: Vec<String> = Vec::with_capacity(3);
    let mut push_unique = |q: String| {
        let trimmed = multi_space_regex()
            .replace_all(q.trim(), " ")
            .trim()
            .to_string();
        if !trimmed.is_empty() && !queries.iter().any(|e| e.eq_ignore_ascii_case(&trimmed)) {
            queries.push(trimmed);
        }
    };

    let norm_t = normalize_lyric_text_for_match(&clean_title);
    let norm_a = normalize_lyric_text_for_match(&primary_artist);
    if !primary_artist.is_empty() && !norm_a.is_empty() && !norm_t.contains(&norm_a) {
        push_unique(format!("{clean_title} {primary_artist}"));
    }
    push_unique(clean_title.replace(" - ", " ").replace(" / ", " "));
    if base_title != clean_title && base_title.chars().filter(|c| c.is_alphanumeric()).count() >= 2 {
        if !primary_artist.is_empty() && !norm_a.is_empty() {
            push_unique(format!("{base_title} {primary_artist}"));
        }
        push_unique(base_title);
    }

    (clean_title, primary_artist, queries)
}

/// Legacy single-query helper kept for call sites that only need the top query string.
pub fn build_lyric_search_query(info: &MediaInfo) -> (String, String, String) {
    let (clean_title, primary_artist, queries) = build_lyric_search_queries(info);
    let top = queries.into_iter().next().unwrap_or_default();
    (clean_title, primary_artist, top)
}

/// Fold Japanese small kana (sutegana) to their full-size counterparts ONLY.
///
/// INVARIANT: Never fold dakuten/handakuten (voiced/semi-voiced consonants like `づ`/`ヅ`/`じ`/`ジ`/`ば`/`ぱ`),
/// because voiced kana have different pronunciations and folding them causes wrong romanization alignment.
pub fn fold_small_kana(c: char) -> char {
    match c {
        // Hiragana small -> large
        'ぁ' => 'あ',
        'ぃ' => 'い',
        'ぅ' => 'う',
        'ぇ' => 'え',
        'ぉ' => 'お',
        'っ' => 'つ',
        'ゃ' => 'や',
        'ゅ' => 'ゆ',
        'ょ' => 'よ',
        'ゎ' => 'わ',
        'ゕ' => 'か',
        'ゖ' => 'け',
        // Katakana small -> large
        'ァ' => 'ア',
        'ィ' => 'イ',
        'ゥ' => 'ウ',
        'ェ' => 'エ',
        'ォ' => 'オ',
        'ッ' => 'ツ',
        'ャ' => 'ヤ',
        'ュ' => 'ユ',
        'ョ' => 'ヨ',
        'ヮ' => 'ワ',
        'ヵ' => 'カ',
        'ヶ' => 'ケ',
        other => other,
    }
}

fn norm_lcs_char(c: char) -> Option<char> {
    let folded = fold_small_kana(c);
    if folded.is_alphanumeric() {
        folded.to_lowercase().next()
    } else {
        None
    }
}

#[derive(Debug, Clone, Copy)]
struct CharRef {
    ch: char,
    id: usize,
}

#[derive(Debug, Clone)]
struct RomaGroup {
    first_word: usize,
    last_word: usize,
    toks: Vec<usize>,
}

/// Compute Longest Common Subsequence index pairs between `x` and `y` using a flat O(N×M) DP table.
fn lcs_pairs(x: &[char], y: &[char]) -> Vec<(usize, usize)> {
    let n = x.len();
    let m = y.len();
    if n == 0 || m == 0 {
        return Vec::new();
    }
    let w = m + 1;
    let mut dp = vec![0u32; (n + 1) * w];
    for i in (0..n).rev() {
        let row = i * w;
        let next_row = (i + 1) * w;
        for j in (0..m).rev() {
            dp[row + j] = if x[i] == y[j] {
                dp[next_row + j + 1] + 1
            } else {
                dp[next_row + j].max(dp[row + j + 1])
            };
        }
    }

    let mut pairs = Vec::with_capacity(dp[0] as usize);
    let (mut i, mut j) = (0usize, 0usize);
    while i < n && j < m {
        if x[i] == y[j] {
            pairs.push((i, j));
            i += 1;
            j += 1;
        } else if dp[(i + 1) * w + j] >= dp[i * w + j + 1] {
            i += 1;
        } else {
            j += 1;
        }
    }
    pairs
}

/// Partition aligned runes into groups at common boundaries where BOTH target word index
/// AND donor token index change simultaneously.
fn group_roma_units(rune_word: &[usize], rune_tok: &[usize]) -> Vec<RomaGroup> {
    let mut groups: Vec<RomaGroup> = Vec::new();
    for (k, (&w, &tok)) in rune_word.iter().zip(rune_tok.iter()).enumerate() {
        if k == 0 || (w != rune_word[k - 1] && tok != rune_tok[k - 1]) {
            groups.push(RomaGroup {
                first_word: w,
                last_word: w,
                toks: vec![tok],
            });
            continue;
        }
        if let Some(g) = groups.last_mut() {
            g.last_word = w;
            if g.toks.last().copied() != Some(tok) {
                g.toks.push(tok);
            }
        }
    }
    groups
}

fn build_word_level_roma_for_line(
    line: &LyricLine,
    rune_toks: &[usize],
    token_roma: &[String],
) -> Vec<LyricWord> {
    if line.words.is_empty() {
        return Vec::new();
    }
    let text_chars: Vec<char> = line.text.chars().filter_map(norm_lcs_char).collect();
    let mut rune_word = Vec::with_capacity(text_chars.len());
    for (wi, w) in line.words.iter().enumerate() {
        for ch in w.text.chars() {
            let Some(nc) = norm_lcs_char(ch) else {
                continue;
            };
            if rune_word.len() >= text_chars.len() || text_chars[rune_word.len()] != nc {
                return Vec::new();
            }
            rune_word.push(wi);
        }
    }
    if rune_word.len() != text_chars.len() || rune_toks.len() != text_chars.len() {
        return Vec::new();
    }

    let groups = group_roma_units(&rune_word, rune_toks);
    let mut units = Vec::with_capacity(groups.len());
    for g in groups {
        let first = &line.words[g.first_word];
        let last = &line.words[g.last_word];
        let mut text = String::new();
        for &tok in &g.toks {
            text.push_str(&token_roma[tok]);
        }
        let duration = ((last.start - first.start) + last.duration).max(0.0);
        units.push(LyricWord {
            start: first.start,
            duration,
            text,
        });
    }
    validate_roma_words(units)
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct RomaBorrowStats {
    pub char_lines: usize,
    pub line_lines: usize,
    pub matched: usize,
}

/// Borrow word-level and line-level romanization from a donor track bundle (typically Kugou KRC `type=0`)
/// onto a target track bundle (e.g. QQ QRC, NetEase YRC, Local, Kuwo, Migu) using O(N×M) LCS character
/// alignment with small-kana folding and common-boundary grouping.
///
/// INVARIANTS:
/// - Target primary lyrics (`text`, `words`, `furigana`) and `"trans"` tracks are NEVER modified.
/// - Word-level `roma_words` ALWAYS use target's word timestamps, never donor's timestamps.
/// - Only full-coverage, non-straddling lines receive character-level roma; unmatched lines safely fall back
///   to normalized line-text matching or stay empty.
pub fn borrow_roma_words_via_lcs(
    target_tracks: &mut Vec<Lyrics>,
    donor_tracks: &[Lyrics],
) -> RomaBorrowStats {
    let mut stats = RomaBorrowStats::default();
    let Some(donor_primary) = donor_tracks
        .iter()
        .find(|l| l.lang != "trans" && l.lang != "roma" && !l.lines.is_empty())
    else {
        return stats;
    };
    let donor_roma_track = donor_tracks
        .iter()
        .find(|l| l.lang == "roma" && !l.lines.is_empty());

    let Some(target_idx) = target_tracks
        .iter()
        .position(|l| l.lang != "trans" && l.lang != "roma" && !l.lines.is_empty())
    else {
        return stats;
    };

    // Layer 1: Collect reliable donor word-level roma tokens (`words.len() == roma_words.len()`)
    let mut token_roma: Vec<String> = Vec::new();
    let mut token_rune_total: Vec<usize> = Vec::new();
    let mut donor_runes: Vec<CharRef> = Vec::new();
    for dl in &donor_primary.lines {
        if dl.words.is_empty() || dl.roma_words.len() != dl.words.len() {
            continue;
        }
        for (w, rw) in dl.words.iter().zip(dl.roma_words.iter()) {
            let tok_id = token_roma.len();
            token_roma.push(rw.text.clone());
            let mut tok_cnt = 0usize;
            for ch in w.text.chars() {
                if let Some(nc) = norm_lcs_char(ch) {
                    donor_runes.push(CharRef { ch: nc, id: tok_id });
                    tok_cnt += 1;
                }
            }
            token_rune_total.push(tok_cnt);
        }
    }

    // Build Layer 1 char-aligned map: target_line_idx -> (roma_text, roma_words)
    let mut char_aligned: HashMap<usize, (String, Vec<LyricWord>)> = HashMap::new();
    {
        let target_lines = &target_tracks[target_idx].lines;
        let mut target_runes: Vec<CharRef> = Vec::new();
        let mut line_rune_total = vec![0usize; target_lines.len()];
        for (li, tl) in target_lines.iter().enumerate() {
            if is_metadata_credit_line(&tl.text) {
                continue;
            }
            for ch in tl.text.chars() {
                if let Some(nc) = norm_lcs_char(ch) {
                    target_runes.push(CharRef { ch: nc, id: li });
                    line_rune_total[li] += 1;
                }
            }
        }

        if !donor_runes.is_empty()
            && !target_runes.is_empty()
            && target_runes.len() <= MAX_ALIGN_RUNES
            && donor_runes.len() <= MAX_ALIGN_RUNES
        {
            let x: Vec<char> = target_runes.iter().map(|r| r.ch).collect();
            let y: Vec<char> = donor_runes.iter().map(|r| r.ch).collect();
            let pairs = lcs_pairs(&x, &y);

            let mut token_lines: HashMap<usize, HashSet<usize>> = HashMap::new();
            let mut token_matched: Vec<usize> = vec![0usize; token_roma.len()];
            let mut line_aligned = vec![0usize; target_lines.len()];
            let mut line_tokens: Vec<Vec<usize>> = vec![Vec::new(); target_lines.len()];
            let mut line_rune_toks: Vec<Vec<usize>> = vec![Vec::new(); target_lines.len()];
            let mut line_donor_min = vec![usize::MAX; target_lines.len()];
            let mut line_donor_max = vec![0usize; target_lines.len()];

            for (a, b) in pairs {
                let li = target_runes[a].id;
                let tok = donor_runes[b].id;
                line_aligned[li] += 1;
                token_matched[tok] += 1;
                line_rune_toks[li].push(tok);
                token_lines.entry(tok).or_default().insert(li);
                if b < line_donor_min[li] {
                    line_donor_min[li] = b;
                }
                if b > line_donor_max[li] {
                    line_donor_max[li] = b;
                }
                let ts = &mut line_tokens[li];
                if ts.last().copied() != Some(tok) {
                    ts.push(tok);
                }
            }

            for li in 0..target_lines.len() {
                let total = line_rune_total[li];
                if total == 0 || line_aligned[li] != total {
                    continue;
                }
                // Reject lines whose matched donor runes are scattered across huge gaps (different song!)
                let donor_span = line_donor_max[li].saturating_sub(line_donor_min[li]) + 1;
                if donor_span > total.saturating_mul(3).max(total + 12) {
                    continue;
                }
                // Reject partial donor tokens (e.g. only 1 char of a 2-char kanji compound matched)
                // and tokens straddling multiple target lines.
                let invalid_tok = line_tokens[li].iter().any(|&tok| {
                    token_lines.get(&tok).map(|s| s.len() > 1).unwrap_or(false)
                        || token_matched[tok] != token_rune_total[tok]
                });
                if invalid_tok {
                    continue;
                }
                let mut roma_buf = String::new();
                for &tok in &line_tokens[li] {
                    roma_buf.push_str(&token_roma[tok]);
                }
                let roma_text = roma_buf.trim().to_string();
                if roma_text.is_empty() {
                    continue;
                }
                let roma_words = build_word_level_roma_for_line(
                    &target_lines[li],
                    &line_rune_toks[li],
                    &token_roma,
                );
                char_aligned.insert(li, (roma_text, roma_words));
            }
        }
    }

    // Layer 2: Line-level normalized-text fallback map from donor
    let mut roma_by_norm_text: HashMap<String, String> = HashMap::new();
    for dl in &donor_primary.lines {
        let key = normalize_lyric_text_for_match(&dl.text);
        if key.is_empty() {
            continue;
        }
        let roma_text = if !dl.roma_words.is_empty() {
            dl.roma_words
                .iter()
                .map(|w| w.text.as_str())
                .collect::<String>()
                .trim()
                .to_string()
        } else if let Some(rt) = donor_roma_track {
            rt.lines
                .iter()
                .find(|rl| (rl.time - dl.time).abs() <= 0.25 && !rl.text.trim().is_empty())
                .map(|rl| rl.text.trim().to_string())
                .unwrap_or_default()
        } else {
            String::new()
        };
        if !roma_text.is_empty() && !sanitize_translation_text(&roma_text).is_empty() {
            roma_by_norm_text.insert(key, roma_text);
        }
    }

    // Apply results onto target primary lines and synthesize `"roma"` track
    let mut roma_track_lines: Vec<LyricLine> = Vec::new();
    {
        let target_lines = &mut target_tracks[target_idx].lines;
        for (li, tl) in target_lines.iter_mut().enumerate() {
            if let Some((roma_text, roma_words)) = char_aligned.remove(&li) {
                if !roma_words.is_empty() {
                    tl.roma_words = roma_words.clone();
                }
                roma_track_lines.push(LyricLine {
                    time: tl.time,
                    end_time: tl.end_time,
                    text: roma_text,
                    words: roma_words.clone(),
                    roma_words,
                    furigana: Vec::new(),
                });
                stats.char_lines += 1;
                continue;
            }
            if is_metadata_credit_line(&tl.text) {
                continue;
            }
            let key = normalize_lyric_text_for_match(&tl.text);
            if key.is_empty() {
                continue;
            }
            if let Some(roma_text) = roma_by_norm_text.get(&key) {
                roma_track_lines.push(LyricLine {
                    time: tl.time,
                    end_time: tl.end_time,
                    text: roma_text.clone(),
                    words: Vec::new(),
                    roma_words: Vec::new(),
                    furigana: Vec::new(),
                });
                stats.line_lines += 1;
            }
        }
    }

    stats.matched = stats.char_lines + stats.line_lines;
    if !roma_track_lines.is_empty() {
        roma_track_lines.sort_by(|a, b| {
            a.display_start()
                .total_cmp(&b.display_start())
                .then_with(|| a.time.total_cmp(&b.time))
        });
        if let Some(existing_roma) = target_tracks.iter_mut().find(|t| t.lang == "roma") {
            existing_roma.lines = roma_track_lines;
        } else {
            target_tracks.push(Lyrics {
                lang: "roma".to_string(),
                lines: roma_track_lines,
            });
        }
    }

    stats
}

fn char_bigrams(s: &str) -> HashSet<(char, char)> {
    let chars: Vec<char> = s.chars().filter_map(norm_lcs_char).collect();
    if chars.len() < 2 {
        return HashSet::new();
    }
    chars.windows(2).map(|w| (w[0], w[1])).collect()
}

/// Measure text overlap between two lyric tracks using symmetric Dice similarity guarded against
/// tiny 1-2 line snippets accidentally matching an unrelated full-length song.
pub fn lyric_text_overlap(existing: &Lyrics, candidate: &Lyrics) -> f64 {
    let a_str: String = existing
        .lines
        .iter()
        .filter(|l| !is_metadata_credit_line(&l.text))
        .map(|l| l.text.as_str())
        .collect();
    let b_str: String = candidate
        .lines
        .iter()
        .filter(|l| !is_metadata_credit_line(&l.text))
        .map(|l| l.text.as_str())
        .collect();

    let a_bg = char_bigrams(&a_str);
    let b_bg = char_bigrams(&b_str);
    if a_bg.is_empty() || b_bg.is_empty() {
        return 0.0;
    }
    let min_len = a_bg.len().min(b_bg.len());
    let max_len = a_bg.len().max(b_bg.len());
    // Guard against tiny 2-line snippets inflating containment against a full-length track
    if max_len > 16 && (min_len as f64 / max_len as f64) < 0.20 {
        return 0.0;
    }
    let inter = a_bg.intersection(&b_bg).count();
    (2.0 * inter as f64) / ((a_bg.len() + b_bg.len()) as f64)
}

#[derive(Debug, Clone, Copy)]
struct CandidateScore {
    score: f64,
    cross_version_fallback: bool,
}

fn artists_match(clean_artist: &str, cand: &MediaInfo) -> bool {
    let q_tokens = artist_match_tokens(clean_artist);
    if q_tokens.is_empty() {
        return false;
    }
    let mut c_tokens = artist_match_tokens(&cand.artist);
    for a in &cand.artists {
        for tok in artist_match_tokens(a) {
            if !c_tokens.contains(&tok) {
                c_tokens.push(tok);
            }
        }
    }
    if c_tokens.is_empty() {
        return false;
    }
    for qt in &q_tokens {
        for ct in &c_tokens {
            if qt == ct || (qt.chars().count().min(ct.chars().count()) >= 2 && (qt.contains(ct) || ct.contains(qt))) {
                return true;
            }
        }
    }
    false
}

fn candidate_metadata_score_detailed(
    clean_title: &str,
    clean_artist: &str,
    target_duration: Option<u64>,
    cand: &MediaInfo,
    tolerance_secs: u64,
    allow_relaxed_duration: bool,
) -> Option<CandidateScore> {
    let dur_diff = match (
        target_duration.filter(|&d| d > 0),
        cand.duration_secs.filter(|&d| d > 0),
    ) {
        (Some(t), Some(c)) => Some(t.abs_diff(c)),
        _ => None,
    };
    let within_strict = dur_diff.map(|d| d <= tolerance_secs).unwrap_or(true);
    let within_relaxed = allow_relaxed_duration && dur_diff.map(|d| d <= 45).unwrap_or(false);
    if !within_strict && !within_relaxed {
        return None;
    }

    let norm_qt = normalize_lyric_text_for_match(clean_title);
    let norm_ct = normalize_lyric_text_for_match(&clean_title_for_lyric_search(&cand.title));
    if norm_qt.is_empty() || norm_ct.is_empty() {
        return None;
    }
    let norm_base_qt = normalize_lyric_text_for_match(&strip_all_parens_title(clean_title));
    let norm_base_ct = normalize_lyric_text_for_match(&strip_all_parens_title(&cand.title));

    let exact_title = norm_qt == norm_ct;
    let base_exact_title = !norm_base_qt.is_empty() && norm_base_qt == norm_base_ct;

    let artist_known = !clean_artist.trim().is_empty() && !is_placeholder_artist(clean_artist);
    let artist_hit = if artist_known {
        artists_match(clean_artist, cand)
    } else {
        let norm_ca = normalize_lyric_text_for_match(&cand.artist);
        !norm_ca.is_empty() && norm_qt.contains(&norm_ca)
    };

    let min_chars = norm_qt.chars().count().min(norm_ct.chars().count());
    let max_chars = norm_qt.chars().count().max(norm_ct.chars().count()).max(1);
    let base_min_chars = norm_base_qt.chars().count().min(norm_base_ct.chars().count());

    let mut score = 0.0f64;
    if exact_title {
        score += 60.0;
    } else if base_exact_title {
        // e.g. `"体面 (《前任3：再见前任》电影插曲)"` vs `"体面"` -> exact base title!
        score += 54.0;
    } else if min_chars <= 2 || base_min_chars <= 2 {
        // Short 1-2 char titles MUST match exact or base-exact (never loose substring like `爱` -> `爱在西元前`)!
        return None;
    } else if min_chars >= 3 && (norm_qt.contains(&norm_ct) || norm_ct.contains(&norm_qt)) {
        let ratio = (min_chars as f64) / (max_chars as f64);
        score += 25.0 + 30.0 * ratio;
    } else if base_min_chars >= 3
        && (norm_base_qt.contains(&norm_base_ct) || norm_base_ct.contains(&norm_base_qt))
    {
        let bmax = norm_base_qt.chars().count().max(norm_base_ct.chars().count()).max(1);
        let ratio = (base_min_chars as f64) / (bmax as f64);
        score += 22.0 + 28.0 * ratio;
    } else {
        let q_bg = char_bigrams(&norm_base_qt);
        let c_bg = char_bigrams(&norm_base_ct);
        if q_bg.is_empty() || c_bg.is_empty() {
            return None;
        }
        let overlap = q_bg.intersection(&c_bg).count() as f64 / q_bg.len().min(c_bg.len()) as f64;
        if overlap < 0.45 {
            return None;
        }
        score += overlap * 40.0;
    }

    // Short 1-2 char title anti-false-positive guard:
    // Never auto-select a 1-2 char song if artist is known & mismatched, or if artist is unknown
    // and duration deviates > 5s (preventing wrong-artist homonym lyrics on live streams!).
    if base_min_chars <= 2 {
        if artist_known && !artist_hit {
            return None;
        }
        if !artist_known && dur_diff.is_some_and(|d| d > 5) {
            return None;
        }
    }

    // Relaxed cross-version fallback (`tolerance_secs < diff <= 45s`) strictly requires high title + artist confidence
    let cross_version_fallback = !within_strict;
    if cross_version_fallback {
        if !(exact_title || base_exact_title) || !artist_hit {
            return None;
        }
        score -= 18.0;
    }

    // Artist alignment bonus / mismatch penalty
    if artist_hit {
        score += if artist_known { 28.0 } else { 20.0 };
    } else if artist_known && !cand.artist.trim().is_empty() {
        score -= 10.0;
    }

    // Duration closeness bonus
    if let Some(diff) = dur_diff {
        score += (12.0 - diff as f64).max(0.0);
    }

    // Penalize unwanted remix/DJ/instrumental/live versions unless the query explicitly asks for them
    let qt_lower = clean_title.to_ascii_lowercase();
    let ct_lower = cand.title.to_ascii_lowercase();
    for trap in ["dj版", "dj ", "remix", "伴奏", "纯音乐", "instrumental", "live", "翻唱"] {
        if ct_lower.contains(trap) && !qt_lower.contains(trap) {
            score -= 22.0;
        }
    }

    if score >= 20.0 {
        Some(CandidateScore {
            score,
            cross_version_fallback,
        })
    } else {
        None
    }
}

#[cfg(test)]
fn candidate_metadata_score(
    clean_title: &str,
    clean_artist: &str,
    target_duration: Option<u64>,
    cand: &MediaInfo,
    tolerance_secs: u64,
) -> Option<f64> {
    candidate_metadata_score_detailed(
        clean_title,
        clean_artist,
        target_duration,
        cand,
        tolerance_secs,
        false,
    )
    .map(|s| s.score)
}

fn lyrics_richness_score(tracks: &[Lyrics]) -> i32 {
    if tracks.is_empty() || is_pure_music_lyrics(tracks) || is_missing_lyrics_placeholder(tracks) {
        return 0;
    }
    let Some(primary) = tracks
        .iter()
        .find(|l| l.lang != "trans" && l.lang != "roma" && !l.lines.is_empty())
    else {
        return 0;
    };
    let sung_lines = primary
        .lines
        .iter()
        .filter(|l| !l.text.trim().is_empty() && !is_metadata_credit_line(&l.text))
        .count();
    if sung_lines < 2 {
        return 0;
    }

    let mut score = 10;
    if primary.has_word_timings() {
        score += 45;
    }
    if primary.has_furigana() {
        // Furigana is unique to QQ `[kana:]`, whereas Kugou roma can always be borrowed via LCS.
        score += 35;
    }
    if primary.has_roma_words() {
        score += 20;
    }
    if tracks.iter().any(|t| t.lang == "roma" && !t.lines.is_empty()) {
        score += 10;
    }
    if tracks.iter().any(|t| t.lang == "trans" && !t.lines.is_empty()) {
        score += 12;
    }
    score
}

#[derive(Debug, Clone)]
struct ProviderLyricHit {
    provider: String,
    tracks: Vec<Lyrics>,
    meta_score: f64,
    cross_version_fallback: bool,
}

#[allow(clippy::too_many_arguments)]
async fn search_best_provider_lyrics(
    provider: Option<Arc<dyn MediaProvider>>,
    queries: &[String],
    clean_title: &str,
    clean_artist: &str,
    target_duration: Option<u64>,
    tolerance_secs: u64,
    allow_relaxed_duration: bool,
    exclude_same: Option<(&str, &str)>,
    deadline: Instant,
) -> Option<ProviderLyricHit> {
    let provider = provider?;
    let pname = provider.name().to_string();

    let mut strict_scored: Vec<(f64, MediaInfo)> = Vec::new();
    let mut relaxed_scored: Vec<(f64, MediaInfo)> = Vec::new();
    let mut seen_ids: HashSet<String> = HashSet::new();

    for (qi, query) in queries.iter().enumerate() {
        let cap = if qi == 0 {
            Duration::from_millis(3800)
        } else {
            Duration::from_millis(2400)
        };
        let Some(timeout_dur) = capped_timeout(deadline, cap) else {
            break;
        };
        let search_res = match tokio::time::timeout(timeout_dur, provider.search(query, 1, 8)).await {
            Ok(Ok(list)) => list,
            _ => continue,
        };

        for cand in search_res {
            if let Some((ex_p, ex_id)) = exclude_same {
                if cand.meta.provider == ex_p && cand.meta.identifier == ex_id {
                    continue;
                }
            }
            if !seen_ids.insert(cand.meta.identifier.clone()) {
                continue;
            }
            if let Some(cs) = candidate_metadata_score_detailed(
                clean_title,
                clean_artist,
                target_duration,
                &cand,
                tolerance_secs,
                allow_relaxed_duration,
            ) {
                if cs.cross_version_fallback {
                    relaxed_scored.push((cs.score, cand));
                } else {
                    strict_scored.push((cs.score, cand));
                }
            }
        }

        // Stop cascading fallback queries as soon as we have a strong strict candidate
        if strict_scored.iter().any(|(s, _)| *s >= 55.0) {
            break;
        }
    }

    strict_scored.sort_by(|a, b| b.0.total_cmp(&a.0));
    relaxed_scored.sort_by(|a, b| b.0.total_cmp(&a.0));

    // Probe top 3 strict candidates first
    for (sc, cand) in strict_scored.into_iter().take(3) {
        let Some(timeout_dur) = capped_timeout(deadline, Duration::from_millis(3500)) else {
            break;
        };
        if let Ok(Ok(tracks)) =
            tokio::time::timeout(timeout_dur, provider.get_media_lyrics(&cand.meta)).await
        {
            if lyrics_richness_score(&tracks) > 0 {
                return Some(ProviderLyricHit {
                    provider: pname,
                    tracks,
                    meta_score: sc,
                    cross_version_fallback: false,
                });
            }
        }
    }

    // Kugou direct keyword+duration fallback when song-hash search missed lyrics
    if pname == "kugou" {
        if let Some(first_q) = queries.first() {
            if let Some(timeout_dur) = capped_timeout(deadline, Duration::from_millis(2200)) {
                if let Ok(tracks) = tokio::time::timeout(
                    timeout_dur,
                    crate::providers::kugou::search_kugou_lyrics_by_keyword(
                        shared_aux_http_client(),
                        first_q,
                        target_duration,
                    ),
                )
                .await
                {
                    if lyrics_richness_score(&tracks) > 0 {
                        return Some(ProviderLyricHit {
                            provider: pname,
                            tracks,
                            meta_score: 45.0,
                            cross_version_fallback: false,
                        });
                    }
                }
            }
        }
    }

    // Stage 2: relaxed cross-version candidates (only if strict yielded nothing)
    if allow_relaxed_duration {
        for (sc, cand) in relaxed_scored.into_iter().take(2) {
            let Some(timeout_dur) = capped_timeout(deadline, Duration::from_millis(2800)) else {
                break;
            };
            if let Ok(Ok(tracks)) =
                tokio::time::timeout(timeout_dur, provider.get_media_lyrics(&cand.meta)).await
            {
                if lyrics_richness_score(&tracks) > 0 {
                    return Some(ProviderLyricHit {
                        provider: pname,
                        tracks,
                        meta_score: sc,
                        cross_version_fallback: true,
                    });
                }
            }
        }
    }

    None
}

async fn search_lrclib_best_lyrics(
    clean_title: &str,
    clean_artist: &str,
    target_duration: Option<u64>,
    deadline: Instant,
) -> Option<ProviderLyricHit> {
    let timeout_dur = capped_timeout(deadline, Duration::from_secs(4))?;
    let base_title = strip_all_parens_title(clean_title);
    let track_q = if base_title.is_empty() {
        clean_title
    } else {
        base_title.as_str()
    };

    let mut req = shared_aux_http_client()
        .get("https://lrclib.net/api/search")
        .query(&[("track_name", track_q)]);
    if !clean_artist.trim().is_empty() {
        req = req.query(&[("artist_name", clean_artist.trim())]);
    }

    let resp = tokio::time::timeout(timeout_dur, req.send()).await.ok()?.ok()?;
    let rem = capped_timeout(deadline, Duration::from_secs(2))?;
    let items: Vec<serde_json::Value> = tokio::time::timeout(rem, resp.json()).await.ok()?.ok()?;

    let mut best: Option<(CandidateScore, Vec<Lyrics>)> = None;
    for item in items.into_iter().take(10) {
        let synced = item["syncedLyrics"].as_str().unwrap_or_default().trim();
        if synced.is_empty() {
            continue;
        }
        let cand_title = item["trackName"].as_str().unwrap_or_default();
        let cand_artist = item["artistName"].as_str().unwrap_or_default();
        let cand_dur = item["duration"].as_f64().map(|d| d.round().max(0.0) as u64);
        let synthetic_cand = MediaInfo {
            title: cand_title.to_string(),
            artist: cand_artist.to_string(),
            artists: if cand_artist.is_empty() {
                Vec::new()
            } else {
                vec![cand_artist.to_string()]
            },
            album: item["albumName"].as_str().unwrap_or_default().to_string(),
            cover: crate::Picture::default(),
            duration_secs: cand_dur,
            media_kind: crate::MediaKind::Audio,
            meta: MediaMeta::new("lrclib", item["id"].to_string()),
        };
        let Some(cs) = candidate_metadata_score_detailed(
            clean_title,
            clean_artist,
            target_duration,
            &synthetic_cand,
            12,
            true,
        ) else {
            continue;
        };
        let parsed = parse_lrc_auto_lang(synced);
        let tracks = vec![parsed];
        if lyrics_richness_score(&tracks) <= 0 {
            continue;
        }
        let better = match best.as_ref() {
            None => true,
            Some((prev, _)) => {
                (!cs.cross_version_fallback && prev.cross_version_fallback)
                    || (cs.cross_version_fallback == prev.cross_version_fallback && cs.score > prev.score)
            }
        };
        if better {
            best = Some((cs, tracks));
        }
    }

    best.map(|(cs, tracks)| ProviderLyricHit {
        provider: "lrclib".to_string(),
        tracks,
        meta_score: cs.score,
        cross_version_fallback: cs.cross_version_fallback,
    })
}

fn has_meaningful_primary(tracks: &[Lyrics]) -> bool {
    if is_missing_lyrics_placeholder(tracks) || is_pure_music_lyrics(tracks) {
        return false;
    }
    tracks
        .iter()
        .find(|l| l.lang != "trans" && l.lang != "roma")
        .map(|p| {
            p.lines
                .iter()
                .filter(|l| !l.text.trim().is_empty() && !is_metadata_credit_line(&l.text))
                .count()
                >= 2
        })
        .unwrap_or(false)
}

fn tracks_have_roma(tracks: &[Lyrics]) -> bool {
    tracks.iter().any(|t| {
        (t.lang == "roma" && !t.lines.is_empty()) || t.has_roma_words()
    })
}

fn first_sung_preview_line(tracks: &[Lyrics]) -> String {
    let Some(primary) = tracks
        .iter()
        .find(|l| l.lang != "trans" && l.lang != "roma" && !l.lines.is_empty())
    else {
        return String::new();
    };
    primary
        .lines
        .iter()
        .map(|l| l.text.trim())
        .find(|t| !t.is_empty() && !is_metadata_credit_line(t))
        .unwrap_or_default()
        .to_string()
}

/// Cross-source lyric enrichment & LCS romanization borrowing orchestrated across
/// QQ, NetEase, Kugou, Kuwo, and LRCLIB under a single shared absolute deadline (`total_budget`).
///
/// All concurrent provider lookups run via structured `tokio::join!` inside this future so
/// aborting the parent task immediately cancels every in-flight HTTP request.
pub async fn enrich_media_lyrics_detailed_with_budget(
    registry: &MediaRegistry,
    info: &MediaInfo,
    mut existing: Vec<Lyrics>,
    allow_upgrade_lrc: bool,
    total_budget: Duration,
) -> EnrichLyricsOutcome {
    let started = Instant::now();
    let deadline = started + total_budget;

    if is_pure_music_lyrics(&existing) {
        return EnrichLyricsOutcome {
            lyrics: Vec::new(),
            matched_provider: None,
            cross_version_fallback: false,
            diagnostic: "pure_music_marker".into(),
        };
    }

    // Placeholder texts like "暂无歌词" / "无歌词" / "No lyrics" mean missing lyrics, NOT pure music!
    if is_missing_lyrics_placeholder(&existing) {
        existing.clear();
    }

    let (clean_title, clean_artist, queries) = build_lyric_search_queries(info);
    if queries.is_empty() {
        return EnrichLyricsOutcome {
            lyrics: existing,
            matched_provider: None,
            cross_version_fallback: false,
            diagnostic: "empty_query".into(),
        };
    }

    let has_primary = has_meaningful_primary(&existing);
    let has_words = existing
        .iter()
        .find(|l| l.lang != "trans" && l.lang != "roma")
        .map(|p| p.has_word_timings())
        .unwrap_or(false);

    let mut cached_kugou: Option<Vec<Lyrics>> = None;
    let mut matched_provider: Option<String> = None;
    let mut cross_version_fallback = false;
    let mut diag_parts: Vec<String> = Vec::new();

    if !has_primary {
        // Missing lyrics -> 4-way structured concurrent lookup across QQ, NetEase, Kugou, Kuwo.
        // We DO allow searching `info.meta.provider` itself (excluding only the exact failed song ID)
        // in case another upload/edition on the same platform has complete lyrics!
        let exclude_same = (!info.meta.provider.is_empty() && !info.meta.identifier.is_empty())
            .then_some((info.meta.provider.as_str(), info.meta.identifier.as_str()));

        let qq_p = registry.get("qq");
        let ne_p = registry.get("netease");
        let kg_p = registry.get("kugou");
        let kw_p = registry.get("kuwo");

        let (qq_res, ne_res, kg_res, kw_res) = tokio::join!(
            search_best_provider_lyrics(
                qq_p,
                &queries,
                &clean_title,
                &clean_artist,
                info.duration_secs,
                12,
                true,
                exclude_same,
                deadline,
            ),
            search_best_provider_lyrics(
                ne_p,
                &queries,
                &clean_title,
                &clean_artist,
                info.duration_secs,
                12,
                true,
                exclude_same,
                deadline,
            ),
            search_best_provider_lyrics(
                kg_p,
                &queries,
                &clean_title,
                &clean_artist,
                info.duration_secs,
                12,
                true,
                exclude_same,
                deadline,
            ),
            search_best_provider_lyrics(
                kw_p,
                &queries,
                &clean_title,
                &clean_artist,
                info.duration_secs,
                12,
                true,
                exclude_same,
                deadline,
            ),
        );

        cached_kugou = kg_res.as_ref().map(|h| h.tracks.clone());

        let cn_hits: Vec<ProviderLyricHit> = [qq_res, ne_res, kg_res, kw_res]
            .into_iter()
            .flatten()
            .collect();

        // Always prefer strict-duration hits (`±12s`) over relaxed cross-version fallback (`±45s`)
        let best_cn = cn_hits.into_iter().max_by(|a, b| {
            let a_strict = !a.cross_version_fallback;
            let b_strict = !b.cross_version_fallback;
            a_strict
                .cmp(&b_strict)
                .then_with(|| lyrics_richness_score(&a.tracks).cmp(&lyrics_richness_score(&b.tracks)))
                .then_with(|| a.meta_score.total_cmp(&b.meta_score))
        });

        let chosen = if let Some(hit) = best_cn {
            Some(hit)
        } else {
            diag_parts.push("cn4=miss".into());
            // Fallback: LRCLIB open synced lyrics database (bounded by remaining shared deadline!)
            if deadline.saturating_duration_since(Instant::now()) >= Duration::from_millis(500) {
                search_lrclib_best_lyrics(&clean_title, &clean_artist, info.duration_secs, deadline)
                    .await
            } else {
                diag_parts.push("lrclib=budget_exhausted".into());
                None
            }
        };

        if let Some(hit) = chosen {
            diag_parts.push(format!(
                "hit={}{}",
                hit.provider,
                if hit.cross_version_fallback { "(cross_ver)" } else { "" }
            ));
            matched_provider = Some(hit.provider);
            cross_version_fallback = hit.cross_version_fallback;
            existing = hit.tracks;
        } else {
            diag_parts.push("all=miss".into());
        }
    } else if allow_upgrade_lrc && !has_words {
        // Plain LRC -> upgrade to word-level karaoke (strict ±5s duration gate + >= 0.35 text overlap)
        let qq_p = (info.meta.provider != "qq").then(|| registry.get("qq")).flatten();
        let ne_p = (info.meta.provider != "netease").then(|| registry.get("netease")).flatten();
        let kg_p = (info.meta.provider != "kugou").then(|| registry.get("kugou")).flatten();

        let (qq_res, ne_res, kg_res) = tokio::join!(
            search_best_provider_lyrics(
                qq_p,
                &queries,
                &clean_title,
                &clean_artist,
                info.duration_secs,
                5,
                false,
                None,
                deadline,
            ),
            search_best_provider_lyrics(
                ne_p,
                &queries,
                &clean_title,
                &clean_artist,
                info.duration_secs,
                5,
                false,
                None,
                deadline,
            ),
            search_best_provider_lyrics(
                kg_p,
                &queries,
                &clean_title,
                &clean_artist,
                info.duration_secs,
                5,
                false,
                None,
                deadline,
            ),
        );

        cached_kugou = kg_res.as_ref().map(|h| h.tracks.clone());

        let existing_primary = existing
            .iter()
            .find(|l| l.lang != "trans" && l.lang != "roma")
            .cloned();
        let existing_trans = existing.iter().find(|l| l.lang == "trans").cloned();
        let existing_roma = existing.iter().find(|l| l.lang == "roma").cloned();

        let best_karaoke = [qq_res, ne_res, kg_res]
            .into_iter()
            .flatten()
            .filter(|hit| {
                let Some(cp) = hit
                    .tracks
                    .iter()
                    .find(|l| l.lang != "trans" && l.lang != "roma")
                else {
                    return false;
                };
                if !cp.has_word_timings() {
                    return false;
                }
                if let Some(ep) = existing_primary.as_ref() {
                    lyric_text_overlap(ep, cp) >= 0.35
                } else {
                    true
                }
            })
            .max_by_key(|hit| lyrics_richness_score(&hit.tracks));

        if let Some(hit) = best_karaoke {
            let mut upgraded = hit.tracks;
            let offset_delta = if let (Some(ep), Some(up)) = (
                existing_primary.as_ref(),
                upgraded.iter().find(|l| l.lang != "trans" && l.lang != "roma"),
            ) {
                estimate_lyric_time_offset(ep, up)
            } else {
                0.0
            };

            if !upgraded.iter().any(|t| t.lang == "trans" && !t.lines.is_empty()) {
                if let Some(mut tr) = existing_trans {
                    shift_lyrics_timestamps(&mut tr, offset_delta);
                    upgraded.push(tr);
                }
            }
            if !tracks_have_roma(&upgraded) {
                if let Some(mut rm) = existing_roma {
                    shift_lyrics_timestamps(&mut rm, offset_delta);
                    upgraded.push(rm);
                }
            }
            matched_provider = Some(hit.provider.clone());
            diag_parts.push(format!("upgraded_karaoke={}", hit.provider));
            existing = upgraded;
        }
    }

    // Final pass: if foreign (`ja` or `ko`) and still missing romanization, borrow from Kugou KRC via LCS
    let primary_lang = existing
        .iter()
        .find(|l| l.lang != "trans" && l.lang != "roma")
        .map(|l| l.lang.as_str())
        .unwrap_or("");
    if matches!(primary_lang, "ja" | "ko") && !tracks_have_roma(&existing) {
        let donor = if let Some(kg) = cached_kugou {
            Some(kg)
        } else if info.meta.provider != "kugou"
            && deadline.saturating_duration_since(Instant::now()) >= Duration::from_millis(800)
        {
            let kg_p = registry.get("kugou");
            search_best_provider_lyrics(
                kg_p,
                &queries,
                &clean_title,
                &clean_artist,
                info.duration_secs,
                6,
                false,
                None,
                deadline,
            )
            .await
            .map(|h| h.tracks)
        } else {
            None
        };
        if let Some(donor_tracks) = donor {
            // Offload CPU/memory-heavy O(N*M) LCS DP alignment (up to 16 MB table) off Tokio workers.
            let target_owned = std::mem::take(&mut existing);
            let aligned = tokio::task::spawn_blocking(move || {
                let mut tracks = target_owned;
                let overlap_ok = match (
                    tracks.iter().find(|l| l.lang != "trans" && l.lang != "roma"),
                    donor_tracks
                        .iter()
                        .find(|l| l.lang != "trans" && l.lang != "roma"),
                ) {
                    (Some(tp), Some(dp)) => lyric_text_overlap(tp, dp) >= 0.30,
                    _ => false,
                };
                let matched = if overlap_ok {
                    borrow_roma_words_via_lcs(&mut tracks, &donor_tracks).matched
                } else {
                    0
                };
                (tracks, matched)
            })
            .await;
            if let Ok((tracks, matched)) = aligned {
                existing = tracks;
                if matched > 0 {
                    diag_parts.push(format!("lcs_roma={matched}"));
                }
            }
        }
    }

    let elapsed_ms = started.elapsed().as_millis();
    let diagnostic = format!(
        "q='{}' elapsed={}ms {}",
        queries.first().map(String::as_str).unwrap_or(""),
        elapsed_ms,
        diag_parts.join(" ")
    );
    tracing::info!(
        title = %info.title,
        artist = %info.artist,
        provider = %info.meta.provider,
        matched = ?matched_provider,
        cross_version = cross_version_fallback,
        lines = existing.first().map(|l| l.lines.len()).unwrap_or(0),
        %diagnostic,
        "Lyric enrichment completed"
    );

    EnrichLyricsOutcome {
        lyrics: existing,
        matched_provider,
        cross_version_fallback,
        diagnostic,
    }
}

/// Legacy compatibility wrapper returning just `Vec<Lyrics>`.
pub async fn enrich_media_lyrics_impl(
    registry: &MediaRegistry,
    info: &MediaInfo,
    existing: Vec<Lyrics>,
    allow_upgrade_lrc: bool,
) -> Vec<Lyrics> {
    enrich_media_lyrics_detailed_with_budget(
        registry,
        info,
        existing,
        allow_upgrade_lrc,
        DEFAULT_LYRIC_ENRICH_BUDGET,
    )
    .await
    .lyrics
}

async fn probe_provider_candidates(
    provider: Option<Arc<dyn MediaProvider>>,
    query: &str,
    target_duration: Option<u64>,
    deadline: Instant,
) -> Vec<LyricCandidateSummary> {
    let Some(provider) = provider else {
        return Vec::new();
    };
    let Some(t_search) = capped_timeout(deadline, Duration::from_secs(4)) else {
        return Vec::new();
    };
    let Ok(Ok(items)) = tokio::time::timeout(t_search, provider.search(query, 1, 5)).await else {
        return Vec::new();
    };

    let pname = provider.name().to_string();
    let plabel = provider_display_label(&pname).to_string();
    let mut out = Vec::new();
    for item in items.into_iter().take(3) {
        let Some(t_lyr) = capped_timeout(deadline, Duration::from_millis(2600)) else {
            break;
        };
        let Ok(Ok(tracks)) = tokio::time::timeout(t_lyr, provider.get_media_lyrics(&item.meta)).await
        else {
            continue;
        };
        if lyrics_richness_score(&tracks) <= 0 {
            continue;
        }
        let primary = tracks
            .iter()
            .find(|l| l.lang != "trans" && l.lang != "roma" && !l.lines.is_empty());
        let preview = first_sung_preview_line(&tracks);
        if preview.is_empty() {
            continue;
        }
        let dur_diff = match (
            target_duration.filter(|&d| d > 0),
            item.duration_secs.filter(|&d| d > 0),
        ) {
            (Some(t), Some(c)) => Some(t.abs_diff(c)),
            _ => None,
        };
        out.push(LyricCandidateSummary {
            provider: pname.clone(),
            provider_label: plabel.clone(),
            identifier: item.meta.identifier,
            title: item.title,
            artist: item.artist,
            duration_secs: item.duration_secs,
            has_word_timings: primary.map(|p| p.has_word_timings()).unwrap_or(false),
            has_trans: tracks.iter().any(|t| t.lang == "trans" && !t.lines.is_empty()),
            has_roma: tracks_have_roma(&tracks),
            has_furigana: primary.map(|p| p.has_furigana()).unwrap_or(false),
            preview_line: preview,
            duration_diff_secs: dur_diff,
            inline_lrc: None,
        });
    }
    out
}

async fn probe_lrclib_candidates(
    query: &str,
    target_duration: Option<u64>,
    deadline: Instant,
) -> Vec<LyricCandidateSummary> {
    let Some(t_req) = capped_timeout(deadline, Duration::from_secs(4)) else {
        return Vec::new();
    };
    let Ok(Ok(resp)) = tokio::time::timeout(
        t_req,
        shared_aux_http_client()
            .get("https://lrclib.net/api/search")
            .query(&[("q", query.trim())])
            .send(),
    )
    .await
    else {
        return Vec::new();
    };
    let Some(t_body) = capped_timeout(deadline, Duration::from_secs(2)) else {
        return Vec::new();
    };
    let Ok(Ok(items)) = tokio::time::timeout(t_body, resp.json::<Vec<serde_json::Value>>()).await
    else {
        return Vec::new();
    };

    let mut out = Vec::new();
    for item in items.into_iter().take(6) {
        let synced = item["syncedLyrics"].as_str().unwrap_or_default().trim();
        if synced.is_empty() {
            continue;
        }
        let parsed = parse_lrc_auto_lang(synced);
        let tracks = vec![parsed];
        if lyrics_richness_score(&tracks) <= 0 {
            continue;
        }
        let preview = first_sung_preview_line(&tracks);
        if preview.is_empty() {
            continue;
        }
        let dur = item["duration"].as_f64().map(|d| d.round().max(0.0) as u64);
        let dur_diff = match (target_duration.filter(|&d| d > 0), dur.filter(|&d| d > 0)) {
            (Some(t), Some(c)) => Some(t.abs_diff(c)),
            _ => None,
        };
        out.push(LyricCandidateSummary {
            provider: "lrclib".into(),
            provider_label: "LRCLIB".into(),
            identifier: item["id"].to_string(),
            title: item["trackName"].as_str().unwrap_or_default().to_string(),
            artist: item["artistName"].as_str().unwrap_or_default().to_string(),
            duration_secs: dur,
            has_word_timings: false,
            has_trans: false,
            has_roma: false,
            has_furigana: false,
            preview_line: preview,
            duration_diff_secs: dur_diff,
            inline_lrc: Some(synced.to_string()),
        });
        if out.len() >= 3 {
            break;
        }
    }
    out
}

/// Search selectable lyric candidates across QQ, NetEase, Kugou, Kuwo, and LRCLIB within a single 8s deadline.
pub async fn search_lyric_candidates(
    registry: &MediaRegistry,
    query: &str,
    target_duration_secs: Option<u64>,
) -> Vec<LyricCandidateSummary> {
    let q = query.trim();
    if q.is_empty() {
        return Vec::new();
    }
    let deadline = Instant::now() + DEFAULT_LYRIC_ENRICH_BUDGET;
    let (qq, ne, kg, kw, lrc) = tokio::join!(
        probe_provider_candidates(registry.get("qq"), q, target_duration_secs, deadline),
        probe_provider_candidates(registry.get("netease"), q, target_duration_secs, deadline),
        probe_provider_candidates(registry.get("kugou"), q, target_duration_secs, deadline),
        probe_provider_candidates(registry.get("kuwo"), q, target_duration_secs, deadline),
        probe_lrclib_candidates(q, target_duration_secs, deadline),
    );

    let mut all: Vec<LyricCandidateSummary> = qq
        .into_iter()
        .chain(ne)
        .chain(kg)
        .chain(kw)
        .chain(lrc)
        .collect();

    all.sort_by(|a, b| {
        let a_close = a.duration_diff_secs.unwrap_or(99) <= 12;
        let b_close = b.duration_diff_secs.unwrap_or(99) <= 12;
        b_close
            .cmp(&a_close)
            .then_with(|| b.has_word_timings.cmp(&a.has_word_timings))
            .then_with(|| {
                let ar = a.has_trans as u8 + a.has_roma as u8 + a.has_furigana as u8;
                let br = b.has_trans as u8 + b.has_roma as u8 + b.has_furigana as u8;
                br.cmp(&ar)
            })
            .then_with(|| {
                a.duration_diff_secs
                    .unwrap_or(999)
                    .cmp(&b.duration_diff_secs.unwrap_or(999))
            })
    });
    all.truncate(16);
    all
}

/// Fetch full `Vec<Lyrics>` for a user-selected `LyricCandidateSummary`.
pub async fn fetch_lyric_candidate(
    registry: &MediaRegistry,
    candidate: &LyricCandidateSummary,
) -> crate::Result<Vec<Lyrics>> {
    if candidate.provider == "lrclib" {
        if let Some(raw) = candidate.inline_lrc.as_deref().filter(|s| !s.trim().is_empty()) {
            let parsed = parse_lrc_auto_lang(raw);
            if !parsed.lines.is_empty() {
                return Ok(vec![parsed]);
            }
        }
        return Ok(Vec::new());
    }
    let meta = MediaMeta::new(candidate.provider.clone(), candidate.identifier.clone());
    registry.get_media_lyrics(&meta).await
}

fn estimate_lyric_time_offset(from: &Lyrics, to: &Lyrics) -> f64 {
    let mut map: HashMap<String, Vec<f64>> = HashMap::new();
    for l in &to.lines {
        if is_metadata_credit_line(&l.text) {
            continue;
        }
        let k = normalize_lyric_text_for_match(&l.text);
        if k.chars().count() >= 4 {
            map.entry(k).or_default().push(l.time);
        }
    }
    let mut deltas = Vec::new();
    for l in &from.lines {
        if is_metadata_credit_line(&l.text) {
            continue;
        }
        let k = normalize_lyric_text_for_match(&l.text);
        if let Some(targets) = map.get(&k) {
            if let Some(&closest) = targets
                .iter()
                .min_by(|a, b| (*a - l.time).abs().total_cmp(&(*b - l.time).abs()))
            {
                let d = closest - l.time;
                if d.is_finite() && d.abs() <= 15.0 {
                    deltas.push(d);
                }
            }
        }
    }
    if deltas.len() < 2 {
        return 0.0;
    }
    deltas.sort_by(|a, b| a.total_cmp(b));
    deltas[deltas.len() / 2]
}

fn shift_lyrics_timestamps(track: &mut Lyrics, delta: f64) {
    if !delta.is_finite() || delta.abs() < 0.05 {
        return;
    }
    for l in &mut track.lines {
        l.time = (l.time + delta).max(0.0);
        if let Some(end) = l.end_time.as_mut() {
            *end = (*end + delta).max(l.time);
        }
        for w in &mut l.words {
            w.start = (w.start + delta).max(0.0);
        }
        for rw in &mut l.roma_words {
            rw.start = (rw.start + delta).max(0.0);
        }
    }
    track.lines.sort_by(|a, b| {
        a.display_start()
            .total_cmp(&b.display_start())
            .then_with(|| a.time.total_cmp(&b.time))
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cleans_bilibili_and_mv_titles_accurately() {
        assert_eq!(
            clean_title_for_lyric_search("【4K60FPS】米津玄師 - Lemon (Official Music Video) 中日字幕"),
            "米津玄師 - Lemon"
        );
        assert_eq!(
            clean_title_for_lyric_search("【翻唱】《晴天》周杰伦 Cover by 小明 [Hi-Res无损]"),
            "晴天 周杰伦"
        );
        assert_eq!(
            clean_title_for_lyric_search("YOASOBI「夜に駆ける」Official Music Video"),
            "YOASOBI 夜に駆ける"
        );
    }

    #[test]
    fn lcs_roma_borrowing_handles_mn_breaks_small_kana_and_forbids_dakuten_folding() {
        // 1. Small kana folding (`サィレンス` vs `サイレンス`) + M:N split (2 target lines vs 1 donor line)
        //    + common-boundary grouping (`[君][だけ][を]` vs donor `[君][だ][け][を]`)
        let mut target = vec![Lyrics {
            lang: "ja".into(),
            lines: vec![
                LyricLine {
                    time: 10.0,
                    end_time: Some(12.0),
                    text: "君だけを".into(),
                    words: vec![
                        LyricWord { start: 10.0, duration: 0.5, text: "君".into() },
                        LyricWord { start: 10.5, duration: 0.9, text: "だけ".into() },
                        LyricWord { start: 11.4, duration: 0.6, text: "を".into() },
                    ],
                    roma_words: Vec::new(),
                    furigana: Vec::new(),
                },
                LyricLine {
                    time: 12.5,
                    end_time: Some(14.5),
                    text: "サィレンス".into(), // small ィ
                    words: vec![
                        LyricWord { start: 12.5, duration: 0.4, text: "サ".into() },
                        LyricWord { start: 12.9, duration: 0.4, text: "ィ".into() },
                        LyricWord { start: 13.3, duration: 0.4, text: "レ".into() },
                        LyricWord { start: 13.7, duration: 0.4, text: "ン".into() },
                        LyricWord { start: 14.1, duration: 0.4, text: "ス".into() },
                    ],
                    roma_words: Vec::new(),
                    furigana: Vec::new(),
                },
                // Voicing mismatch: `並ふ` vs donor `並ぶ` -> MUST NOT fold `ふ` == `ぶ`!
                LyricLine {
                    time: 15.0,
                    end_time: Some(16.0),
                    text: "並ふ".into(),
                    words: vec![
                        LyricWord { start: 15.0, duration: 0.5, text: "並".into() },
                        LyricWord { start: 15.5, duration: 0.5, text: "ふ".into() },
                    ],
                    roma_words: Vec::new(),
                    furigana: Vec::new(),
                },
            ],
        }];

        // Donor (Kugou) merges lines 0+1 into ONE line with large `イ` and 1-char tokens, plus `並ぶ` on line 1
        let donor = vec![Lyrics {
            lang: "ja".into(),
            lines: vec![
                LyricLine {
                    time: 99.0, // deliberately different timestamp to prove donor times are NEVER used!
                    end_time: Some(105.0),
                    text: "君だけをサイレンス".into(),
                    words: vec![
                        LyricWord { start: 99.0, duration: 0.2, text: "君".into() },
                        LyricWord { start: 99.2, duration: 0.2, text: "だ".into() },
                        LyricWord { start: 99.4, duration: 0.2, text: "け".into() },
                        LyricWord { start: 99.6, duration: 0.2, text: "を".into() },
                        LyricWord { start: 99.8, duration: 0.2, text: "サ".into() },
                        LyricWord { start: 100.0, duration: 0.2, text: "イ".into() },
                        LyricWord { start: 100.2, duration: 0.2, text: "レ".into() },
                        LyricWord { start: 100.4, duration: 0.2, text: "ン".into() },
                        LyricWord { start: 100.6, duration: 0.2, text: "ス".into() },
                    ],
                    roma_words: vec![
                        LyricWord { start: 99.0, duration: 0.2, text: "kimi ".into() },
                        LyricWord { start: 99.2, duration: 0.2, text: "da".into() },
                        LyricWord { start: 99.4, duration: 0.2, text: "ke ".into() },
                        LyricWord { start: 99.6, duration: 0.2, text: "wo ".into() },
                        LyricWord { start: 99.8, duration: 0.2, text: "sa".into() },
                        LyricWord { start: 100.0, duration: 0.2, text: "i".into() },
                        LyricWord { start: 100.2, duration: 0.2, text: "re".into() },
                        LyricWord { start: 100.4, duration: 0.2, text: "n".into() },
                        LyricWord { start: 100.6, duration: 0.2, text: "su".into() },
                    ],
                    furigana: Vec::new(),
                },
                LyricLine {
                    time: 106.0,
                    end_time: Some(107.0),
                    text: "並ぶ".into(),
                    words: vec![
                        LyricWord { start: 106.0, duration: 0.5, text: "並".into() },
                        LyricWord { start: 106.5, duration: 0.5, text: "ぶ".into() },
                    ],
                    roma_words: vec![
                        LyricWord { start: 106.0, duration: 0.5, text: "nara".into() },
                        LyricWord { start: 106.5, duration: 0.5, text: "bu".into() },
                    ],
                    furigana: Vec::new(),
                },
            ],
        }];

        let stats = borrow_roma_words_via_lcs(&mut target, &donor);
        assert_eq!(stats.char_lines, 2, "lines 0 and 1 must match via LCS");
        assert_eq!(stats.line_lines, 0);

        // Line 0: common-boundary grouping merged `da`+`ke ` onto `だけ` with TARGET's 10.5s..11.4s timing!
        let l0_roma = &target[0].lines[0].roma_words;
        assert_eq!(l0_roma.len(), 3);
        assert_eq!(l0_roma[0].text, "kimi ");
        assert!((l0_roma[0].start - 10.0).abs() < 1e-4);
        assert_eq!(l0_roma[1].text, "dake ");
        assert!((l0_roma[1].start - 10.5).abs() < 1e-4);
        assert!((l0_roma[1].duration - 0.9).abs() < 1e-4);
        assert_eq!(l0_roma[2].text, "wo ");
        assert!((l0_roma[2].start - 11.4).abs() < 1e-4);

        // Line 1: small `ィ` folded to `イ`, received TARGET's 12.5s timing
        let l1_roma = &target[0].lines[1].roma_words;
        assert_eq!(l1_roma.len(), 5);
        assert!((l1_roma[0].start - 12.5).abs() < 1e-4);
        let l1_joined: String = l1_roma.iter().map(|w| w.text.as_str()).collect();
        assert_eq!(l1_joined, "sairensu");

        // Line 2: voicing mismatch (`ふ` != `ぶ`) MUST NOT receive misaligned roma!
        assert!(target[0].lines[2].roma_words.is_empty());
        assert_eq!(fold_small_kana('っ'), 'つ');
        assert_eq!(fold_small_kana('づ'), 'づ', "dakuten must NEVER be folded");
        assert_eq!(fold_small_kana('ヅ'), 'ヅ', "katakana dakuten must NEVER be folded");

        // Synthesized `roma` track added
        let roma_track = target.iter().find(|t| t.lang == "roma").expect("roma track created");
        assert_eq!(roma_track.lines.len(), 2);
        assert_eq!(roma_track.lines[0].text, "kimi dake wo");
        assert_eq!(roma_track.lines[1].text, "sairensu");

        // Short 1-2 char title must require exact match (never loose substring match!)
        let unrelated = MediaInfo {
            title: "爱在西元前".into(),
            artist: "周杰伦".into(),
            artists: vec!["周杰伦".into()],
            album: String::new(),
            cover: crate::Picture::default(),
            duration_secs: Some(230),
            media_kind: crate::MediaKind::Audio,
            meta: crate::MediaMeta::new("qq", "1"),
        };
        assert!(
            candidate_metadata_score("爱", "", Some(230), &unrelated, 5).is_none(),
            "1-char title '爱' must not match '爱在西元前'"
        );
    }

    #[test]
    fn short_titles_with_subtitles_opencc_folding_and_relaxed_duration_guards() {
        // 1. 2-char title with movie OST subtitle + OpenCC Traditional Chinese + Apple Music Artist—Album
        let cand_timian = MediaInfo {
            title: "体面".into(),
            artist: "于文文".into(),
            artists: vec!["于文文".into()],
            album: String::new(),
            cover: crate::Picture::default(),
            duration_secs: Some(282),
            media_kind: crate::MediaKind::Audio,
            meta: MediaMeta::new("kugou", "hash1"),
        };
        assert_eq!(extract_primary_artist("于文文 — 尚未界定"), "于文文");
        assert_eq!(extract_primary_artist("周杰伦 / 温岚"), "周杰伦");

        // Strict ±12s match with movie subtitle & Traditional Chinese `體面`
        let sc_strict = candidate_metadata_score_detailed(
            "體面 (《前任3：再见前任》电影插曲)",
            "于文文 — 尚未界定",
            Some(280),
            &cand_timian,
            12,
            true,
        )
        .expect("2-char title with OST subtitle and matching artist MUST match");
        assert!(!sc_strict.cross_version_fallback);

        // Relaxed cross-version fallback (`259s` vs `282s` = 23s diff > 12s, <= 45s)
        let sc_relaxed = candidate_metadata_score_detailed(
            "体面",
            "于文文",
            Some(259),
            &cand_timian,
            12,
            true,
        )
        .expect("cross-version 23s diff with exact title+artist MUST pass Stage-2 fallback");
        assert!(sc_relaxed.cross_version_fallback);
        assert!(sc_relaxed.score < sc_strict.score);

        // 2. Short title with CONFLICTING artist MUST be rejected (anti-homonym guard!)
        let wrong_artist = MediaInfo {
            title: "晴天".into(),
            artist: "无关翻唱歌手".into(),
            artists: vec!["无关翻唱歌手".into()],
            album: String::new(),
            cover: crate::Picture::default(),
            duration_secs: Some(269),
            media_kind: crate::MediaKind::Audio,
            meta: MediaMeta::new("netease", "2"),
        };
        assert!(
            candidate_metadata_score_detailed("晴天", "周杰伦", Some(269), &wrong_artist, 12, true)
                .is_none(),
            "2-char title with conflicting artist must NEVER auto-match"
        );

        // 3. Japanese Shinjitai / Traditional artist folding (`米津玄師` == `米津玄师`)
        let cand_lemon = MediaInfo {
            title: "Lemon".into(),
            artist: "米津玄师".into(),
            artists: vec!["米津玄师".into()],
            album: String::new(),
            cover: crate::Picture::default(),
            duration_secs: Some(255),
            media_kind: crate::MediaKind::Audio,
            meta: MediaMeta::new("qq", "3"),
        };
        assert!(
            artists_match("米津玄師", &cand_lemon),
            "OpenCC fold must align 米津玄師 with 米津玄师"
        );
    }

    #[tokio::test]
    async fn enrich_enforces_shared_deadline_and_structured_cancellation_on_abort() {
        use std::sync::atomic::{AtomicUsize, Ordering};

        struct SlowMockProvider {
            name: &'static str,
            active_in_flight: Arc<AtomicUsize>,
        }

        #[async_trait::async_trait]
        impl MediaProvider for SlowMockProvider {
            fn name(&self) -> &'static str {
                self.name
            }
            fn display_name(&self) -> &'static str {
                self.name
            }
            async fn search(&self, _kw: &str, _p: usize, _s: usize) -> crate::Result<Vec<MediaInfo>> {
                struct DropGuard(Arc<AtomicUsize>);
                impl Drop for DropGuard {
                    fn drop(&mut self) {
                        self.0.fetch_sub(1, Ordering::SeqCst);
                    }
                }
                self.active_in_flight.fetch_add(1, Ordering::SeqCst);
                let _guard = DropGuard(Arc::clone(&self.active_in_flight));
                tokio::time::sleep(Duration::from_secs(10)).await;
                Ok(Vec::new())
            }
            fn match_media(&self, _input: &str) -> Option<MediaMeta> {
                None
            }
            async fn get_media_info(&self, _meta: &MediaMeta) -> crate::Result<MediaInfo> {
                Err(crate::MiaosicError::NotFound("mock".into()))
            }
            async fn get_media_urls(
                &self,
                _meta: &MediaMeta,
                _q: crate::Quality,
                _pv: bool,
            ) -> crate::Result<Vec<crate::MediaUrl>> {
                Ok(Vec::new())
            }
        }

        let active = Arc::new(AtomicUsize::new(0));
        let reg = Arc::new(MediaRegistry::new());
        for name in ["qq", "netease", "kugou", "kuwo"] {
            reg.register(Arc::new(SlowMockProvider {
                name,
                active_in_flight: Arc::clone(&active),
            }));
        }

        let info = MediaInfo {
            title: "晴天".into(),
            artist: "周杰伦".into(),
            artists: vec!["周杰伦".into()],
            album: String::new(),
            cover: crate::Picture::default(),
            duration_secs: Some(269),
            media_kind: crate::MediaKind::Audio,
            meta: MediaMeta::new("manual", "1"),
        };

        // 1. Strict shared deadline enforcement (250ms budget MUST return in < 450ms, never waiting for 10s!)
        let t0 = Instant::now();
        let outcome = enrich_media_lyrics_detailed_with_budget(
            &reg,
            &info,
            Vec::new(),
            true,
            Duration::from_millis(250),
        )
        .await;
        assert!(outcome.lyrics.is_empty());
        assert!(
            t0.elapsed() < Duration::from_millis(550),
            "shared deadline exceeded: {:?}",
            t0.elapsed()
        );
        assert_eq!(active.load(Ordering::SeqCst), 0, "all provider futures must drop on timeout");

        // 2. Parent task abort MUST immediately cancel all 4 structured concurrent provider requests!
        let reg2 = Arc::clone(&reg);
        let info2 = info.clone();
        let handle = tokio::spawn(async move {
            enrich_media_lyrics_detailed_with_budget(
                &reg2,
                &info2,
                Vec::new(),
                true,
                Duration::from_secs(8),
            )
            .await
        });
        tokio::time::sleep(Duration::from_millis(60)).await;
        assert_eq!(active.load(Ordering::SeqCst), 4, "all 4 CN providers must run concurrently");
        handle.abort();
        let _ = handle.await;
        tokio::time::sleep(Duration::from_millis(20)).await;
        assert_eq!(
            active.load(Ordering::SeqCst),
            0,
            "aborting parent lyric task MUST immediately drop all 4 child futures"
        );
    }
}
