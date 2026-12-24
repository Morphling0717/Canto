use crate::config::DiangeConfig;
use crate::model::{BlacklistEntry, BlacklistKind, PlaybackMode, QueueItem, RequestPriority};
use firefly_liveroom::{DouyinVipTier, LivePlatform, LiveUser};
use firefly_miaosic::MediaInfo;
use std::collections::HashMap;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedRequestCommand {
    pub sources: Vec<String>,
    pub keyword: String,
    pub requested_mode: PlaybackMode,
    pub explicit_video_command: bool,
    /// True when the viewer invoked an explicit audio-source song shortcut (e.g. `点b歌`, `点w歌`, `点q歌`),
    /// forcing `PlaybackMode::AudioOnly` so `点b歌` is ALWAYS played as audio and auto-plays in `AudioOnlyAuto`!
    pub explicit_audio_command: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedAlbumCommand {
    pub sources: Vec<String>,
    pub keyword: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DeveloperPriorityCommand {
    Query,
    Set {
        priority: RequestPriority,
        sc_price_cny: Option<u64>,
    },
}

/// Decoupled song-request privilege evaluation derived strictly from `DiangeConfig` + objective
/// `LiveUser` identity facts (`guard_level` on Douyin ALWAYS remains `0` and is never mutated).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SongRequestPrivilege {
    /// Guard-equivalent tier for song-request permission & priority (`0` = none, `1` = Governor,
    /// `2` = Admiral / Douyin `V年`, `3` = Captain / Douyin `V`).
    pub effective_guard_tier: u8,
    pub has_qualifying_medal: bool,
}

pub fn evaluate_song_request_privilege(
    cfg: &DiangeConfig,
    user: &LiveUser,
) -> SongRequestPrivilege {
    let effective_guard_tier = if user.guard_level >= 1 && user.guard_level <= 3 {
        user.guard_level
    } else if user.platform == LivePlatform::Douyin && cfg.douyin_vip_as_guard {
        match user.douyin_vip {
            Some(DouyinVipTier::Yearly) => 2,  // V年 -> 提督级点歌插队
            Some(DouyinVipTier::Monthly) => 3, // V  -> 舰长级点歌插队
            None => 0,
        }
    } else {
        0
    };
    let medal_name = cfg.medal_name.trim();
    let has_qualifying_medal = if !medal_name.is_empty() {
        user.has_lighted_fan_medal(medal_name, cfg.medal_min_level)
    } else {
        user.has_lighted_fan_medal("", cfg.medal_min_level)
    };
    SongRequestPrivilege {
        effective_guard_tier,
        has_qualifying_medal,
    }
}

/// Stable platform-namespaced per-user identity key for cooldowns, vote-skip, and per-user queue limits.
/// - Bilibili retains bare `uid` (100% backward compatible with existing Bilibili keys).
/// - Douyin namespaces as `dy:{uid}` so identical numeric UIDs across platforms NEVER collide.
/// - Masked anonymous viewers (`uid == "0"`) fall back to `anon:{name}` / `dy:anon:{name}`.
pub fn user_tracking_key(user: &LiveUser) -> String {
    let prefix = match user.platform {
        LivePlatform::Bilibili => "",
        LivePlatform::Douyin => "dy:",
    };
    if !user.uid.is_empty() && user.uid != "0" {
        format!("{prefix}{}", user.uid)
    } else {
        format!("{prefix}anon:{}", user.name)
    }
}

/// Split command head & keyword on the first whitespace or ASCII/fullwidth colon (`:` / `：`).
fn split_command_head(trimmed: &str) -> Option<(&str, &str)> {
    let idx = trimmed.find(|c: char| c.is_whitespace() || c == ':' || c == '：')?;
    let head = trimmed[..idx].trim();
    let rest = trimmed[idx..]
        .trim_start_matches(|c: char| c.is_whitespace() || c == ':' || c == '：')
        .trim();
    if head.is_empty() || rest.is_empty() {
        None
    } else {
        Some((head, rest))
    }
}

/// Parse danmaku text into a structured song / video request command.
pub fn parse_request_command(cfg: &DiangeConfig, raw_text: &str) -> Option<ParsedRequestCommand> {
    parse_request_command_with_privilege(cfg, raw_text, false)
}

/// Parse danmaku text into a structured song / video request command, allowing privileged UIDs even if paused.
pub fn parse_request_command_with_privilege(
    cfg: &DiangeConfig,
    raw_text: &str,
    is_privileged: bool,
) -> Option<ParsedRequestCommand> {
    if !cfg.enabled && !is_privileged {
        return None;
    }
    let trimmed = raw_text.trim();
    if trimmed.is_empty() {
        return None;
    }

    let (head, keyword) = split_command_head(trimmed)?;

    // 1. Explicit video stage command (e.g. `点视频 BV...` or `点视频 鬼畜关键词`, case-insensitive)
    if cfg
        .video_commands
        .split('|')
        .any(|c| c.trim().eq_ignore_ascii_case(head))
    {
        return Some(ParsedRequestCommand {
            sources: vec!["bilibili-video".to_string()],
            keyword: keyword.to_string(),
            requested_mode: PlaybackMode::VideoStage,
            explicit_video_command: true,
            explicit_audio_command: false,
        });
    }

    // 2. General song command (e.g. `点歌 夜曲` or `点歌 BV1xxx`, case-insensitive)
    if cfg
        .song_commands
        .split('|')
        .any(|c| c.trim().eq_ignore_ascii_case(head))
    {
        let mut enabled: Vec<(String, u32)> = cfg
            .sources
            .iter()
            .filter(|(_, rule)| rule.enable)
            .map(|(name, rule)| (name.clone(), rule.priority))
            .collect();
        enabled.sort_by_key(|(_, prio)| *prio);
        let sources: Vec<String> = enabled.into_iter().map(|(name, _)| name).collect();
        if sources.is_empty() {
            return None;
        }
        return Some(ParsedRequestCommand {
            sources,
            keyword: keyword.to_string(),
            requested_mode: PlaybackMode::AudioOnly,
            explicit_video_command: false,
            explicit_audio_command: false,
        });
    }

    // 3. Per-source shortcut command (case-insensitive: `点w歌`/`点W歌`, `点q歌`/`点Q歌`, `点b歌`/`点B歌`, etc.)
    // Explicit per-source commands work even if the source is excluded from general `点歌` fallback (like `kugou-instr`),
    // and ALWAYS request AudioOnly playback (so `点b歌` plays high-bitrate Bilibili audio and auto-plays in AudioOnlyAuto).
    for (source_name, rule) in &cfg.sources {
        if !rule.command.is_empty()
            && rule
                .command
                .split('|')
                .any(|c| c.trim().eq_ignore_ascii_case(head))
        {
            return Some(ParsedRequestCommand {
                sources: vec![source_name.clone()],
                keyword: keyword.to_string(),
                requested_mode: PlaybackMode::AudioOnly,
                explicit_video_command: false,
                explicit_audio_command: true,
            });
        }
    }

    None
}

/// Parse danmaku / SuperChat album request commands (e.g. `点专辑 叶惠美` or `点专辑 https://music.163.com/...`).
/// Returns `Some(ParsedAlbumCommand)` even if `cfg.album_enabled` is false so the engine can report
/// a clear "host disabled album requests" notice instead of falling through silently.
pub fn parse_album_command(cfg: &DiangeConfig, raw_text: &str) -> Option<ParsedAlbumCommand> {
    if cfg.album_commands.trim().is_empty() {
        return None;
    }
    let trimmed = raw_text.trim();
    if trimmed.is_empty() {
        return None;
    }
    let (head, keyword) = split_command_head(trimmed)?;
    let matches_head = cfg
        .album_commands
        .split('|')
        .map(str::trim)
        .filter(|c| !c.is_empty())
        .any(|c| c.eq_ignore_ascii_case(head));
    if !matches_head {
        return None;
    }

    let mut enabled: Vec<(String, u32)> = cfg
        .sources
        .iter()
        .filter(|(name, rule)| {
            rule.enable && matches!(name.as_str(), "netease" | "qq" | "kuwo" | "kugou")
        })
        .map(|(name, rule)| (name.clone(), rule.priority))
        .collect();
    enabled.sort_by_key(|(_, prio)| *prio);
    let mut sources: Vec<String> = enabled.into_iter().map(|(name, _)| name).collect();
    // Ensure album-capable fallback providers exist even if host only enabled non-album providers
    if sources.is_empty() {
        sources = vec![
            "netease".into(),
            "qq".into(),
            "kuwo".into(),
            "kugou".into(),
        ];
    }
    Some(ParsedAlbumCommand {
        sources,
        keyword: keyword.to_string(),
    })
}

/// Returns `true` when this SuperChat meets the configured album-request SC threshold (default ≥ ¥100 / 1000 电池).
pub fn is_qualifying_album_sc(cfg: &DiangeConfig, sc_price_cny: Option<u64>) -> bool {
    cfg.album_enabled
        && cfg.album_sc_enabled
        && sc_price_cny
            .map(|price| price >= cfg.album_sc_min_price_cny)
            .unwrap_or(false)
}

/// Validate permission for `点专辑`:
/// - Requires `cfg.album_enabled == true` (host can turn off the whole feature)
/// - Allowed for: Host/Anchor, Privileged Developer, Guard (`1..=album_min_guard_level`, default 舰长+),
///   Room Admin (when `album_allow_admin == true`, default true), or qualifying SC (default ≥ ¥100 / 1000 电池).
pub fn check_album_permission(
    cfg: &DiangeConfig,
    user: &LiveUser,
    is_privileged: bool,
    sc_price_cny: Option<u64>,
) -> Result<(), String> {
    if !cfg.album_enabled {
        return Err("主播已关闭点专辑功能".into());
    }
    if is_privileged || user.is_host_or_anchor() {
        return Ok(());
    }
    if is_qualifying_album_sc(cfg, sc_price_cny) {
        return Ok(());
    }
    let min_guard = cfg.album_min_guard_level.clamp(1, 3);
    let priv_eval = evaluate_song_request_privilege(cfg, user);
    if priv_eval.effective_guard_tier >= 1 && priv_eval.effective_guard_tier <= min_guard {
        return Ok(());
    }
    if cfg.album_allow_admin && user.is_admin {
        return Ok(());
    }

    let guard_label = match min_guard {
        1 => "总督",
        2 => "提督及以上",
        _ => "舰长及以上",
    };
    let mut roles = vec![guard_label.to_string()];
    if cfg.album_allow_admin {
        roles.push("房管".into());
    }
    if cfg.album_sc_enabled {
        let yuan = cfg.album_sc_min_price_cny;
        let battery = yuan.saturating_mul(10);
        roles.push(format!("≥¥{yuan}（{battery}电池）SC"));
    }
    let sc_note = match sc_price_cny {
        Some(p) if cfg.album_sc_enabled => format!("（当前 SC ¥{p} 未满 ¥{}）", cfg.album_sc_min_price_cny),
        _ => String::new(),
    };
    Err(format!("点专辑仅限 {} 使用{sc_note}", roles.join(" / ")))
}

/// Parse developer priority adjustment command (MUST only be honored when `is_privileged == true`!).
/// Examples: `优先度 舰长`, `优先度 无粉丝`, `优先度 SC 100`, `优先度 开发者`, `优先度 重置`, `优先度 查询`.
pub fn parse_developer_priority_command(raw_text: &str) -> Option<DeveloperPriorityCommand> {
    let trimmed = raw_text.trim();
    if trimmed.is_empty() {
        return None;
    }
    const HEADS: &[&str] = &["优先度", "点歌优先度", "切换优先度", "设置优先度", "优先级"];

    if HEADS.iter().any(|h| h.eq_ignore_ascii_case(trimmed)) {
        return Some(DeveloperPriorityCommand::Query);
    }

    let (head, rest) = split_command_head(trimmed)?;
    if !HEADS.iter().any(|h| h.eq_ignore_ascii_case(head)) {
        return None;
    }

    let mut parts = rest.split_whitespace();
    let first = parts.next()?.trim();
    let lower = first.to_ascii_lowercase();

    if matches!(
        lower.as_str(),
        "查询" | "查看" | "当前" | "状态" | "status" | "query" | "?"
    ) {
        return Some(DeveloperPriorityCommand::Query);
    }

    let extra_num = parts.next().and_then(|s| {
        s.trim_start_matches(['¥', '￥'])
            .parse::<u64>()
            .ok()
    });

    let prio = match lower.as_str() {
        "开发者" | "开发" | "作者" | "dev" | "developer" | "默认" | "重置" | "恢复" | "default"
        | "reset" | "9" | "80" => RequestPriority::Developer,
        "主播" | "房主" | "host" | "anchor" | "8" | "70" => RequestPriority::Host,
        "sc" | "醒目留言" | "礼物" | "gift" | "superchat" | "7" | "60" => RequestPriority::Gift,
        "房管" | "管理员" | "admin" | "manager" | "6" | "50" => RequestPriority::Admin,
        "总督" | "governor" | "5" | "40" => RequestPriority::Governor,
        "提督" | "admiral" | "4" | "30" => RequestPriority::Admiral,
        "舰长" | "大航海" | "船长" | "captain" | "guard" | "3" | "20" => RequestPriority::Captain,
        "灯牌" | "粉丝" | "粉丝牌" | "牌子" | "灯牌粉丝" | "medal" | "fan" | "2" | "10" => {
            RequestPriority::Medal
        }
        "无粉丝" | "无粉丝牌" | "无牌" | "普通" | "普通观众" | "观众" | "路人" | "最低"
        | "normal" | "none" | "1" | "0" => RequestPriority::Normal,
        _ => {
            // Also support compact `SC100` / `sc50`
            if let Some(num_str) = lower.strip_prefix("sc") {
                if let Ok(price) = num_str.trim_start_matches(['¥', '￥']).parse::<u64>() {
                    return Some(DeveloperPriorityCommand::Set {
                        priority: RequestPriority::Gift,
                        sc_price_cny: Some(price),
                    });
                }
            }
            return None;
        }
    };

    Some(DeveloperPriorityCommand::Set {
        priority: prio,
        sc_price_cny: if prio == RequestPriority::Gift {
            extra_num
        } else {
            None
        },
    })
}

/// Insert an ordered album batch into `album_queue` preserving priority bands while keeping
/// every track inside the album strictly in Track 1 -> Track 2 -> ... order!
pub fn insert_album_batch_with_priority(
    album_queue: &mut Vec<QueueItem>,
    batch: Vec<QueueItem>,
    sc_sort_by_price: bool,
) -> usize {
    let Some(first) = batch.first() else {
        return album_queue.len();
    };
    let batch_prio = first.priority;
    let batch_sc = first.sc_price_cny.unwrap_or(0);
    let pos = if batch_prio == RequestPriority::Normal {
        album_queue.len()
    } else {
        album_queue
            .iter()
            .position(|existing| {
                if existing.priority < batch_prio {
                    true
                } else if existing.priority == batch_prio
                    && batch_prio == RequestPriority::Gift
                    && sc_sort_by_price
                {
                    existing.sc_price_cny.unwrap_or(0) < batch_sc
                } else {
                    false
                }
            })
            .unwrap_or(album_queue.len())
    };
    for (offset, item) in batch.into_iter().enumerate() {
        album_queue.insert(pos + offset, item);
    }
    pos
}

/// Parse viewer cancel / withdraw song request commands (e.g. `取消点歌`, `撤回点歌`, `取消点歌 晴天`, `取消点歌 2`).
/// Returns `Some(None)` for bare command, `Some(Some(arg))` when an optional title/index argument is given.
pub fn parse_cancel_command(cfg: &DiangeConfig, raw_text: &str) -> Option<Option<String>> {
    let trimmed = raw_text.trim();
    if trimmed.is_empty() || cfg.cancel_commands.trim().is_empty() {
        return None;
    }
    let matches_cmd = |head: &str| {
        cfg.cancel_commands
            .split('|')
            .map(str::trim)
            .filter(|c| !c.is_empty())
            .any(|c| c.eq_ignore_ascii_case(head))
    };
    if matches_cmd(trimmed) {
        return Some(None);
    }
    if let Some((head, arg)) = split_command_head(trimmed) {
        if matches_cmd(head) {
            return Some(Some(arg.to_string()));
        }
    }
    None
}

/// Remove a matching queued request for `user`.
/// - Normal viewers can only withdraw their own queued requests (most recent by default, or matching `target_arg`).
/// - Admins / Hosts / Developers can withdraw by 1-based queue index (`1..=len`) or title/requester keyword;
///   with no argument, they withdraw their own most recent queued request to avoid accidental deletion of viewer songs.
pub fn cancel_queued_request(
    queue: &mut Vec<QueueItem>,
    user: &LiveUser,
    is_privileged: bool,
    target_arg: Option<&str>,
) -> Option<QueueItem> {
    let user_key = user_tracking_key(user);
    let can_cancel_others = is_privileged || user.is_admin || user.is_host_or_anchor();
    let arg = target_arg.map(str::trim).filter(|s| !s.is_empty());

    if let Some(query) = arg {
        if can_cancel_others {
            if let Ok(one_based) = query.parse::<usize>() {
                if one_based >= 1 && one_based <= queue.len() {
                    return Some(queue.remove(one_based - 1));
                }
            }
            let q_lower = query.to_lowercase();
            if let Some(pos) = queue.iter().rposition(|item| {
                !item.is_idle
                    && (item.media.title.to_lowercase().contains(&q_lower)
                        || item.requester.name.to_lowercase().contains(&q_lower))
            }) {
                return Some(queue.remove(pos));
            }
            return None;
        }
        let q_lower = query.to_lowercase();
        if let Some(pos) = queue.iter().rposition(|item| {
            !item.is_idle
                && user_tracking_key(&item.requester) == user_key
                && item.media.title.to_lowercase().contains(&q_lower)
        }) {
            return Some(queue.remove(pos));
        }
        return None;
    }

    let pos = queue
        .iter()
        .rposition(|item| !item.is_idle && user_tracking_key(&item.requester) == user_key)?;
    Some(queue.remove(pos))
}

/// Validate viewer permission against DiangeConfig.
pub fn check_permission(cfg: &DiangeConfig, user: &LiveUser) -> Result<(), String> {
    if user.is_host_or_anchor() {
        return Ok(());
    }
    let priv_eval = evaluate_song_request_privilege(cfg, user);
    let mut allowed = cfg.allow_everyone;
    if cfg.allow_guard && priv_eval.effective_guard_tier > 0 {
        allowed = true;
    }
    if cfg.allow_admin && user.is_admin {
        allowed = true;
    }
    let medal_name = cfg.medal_name.trim();
    if (!medal_name.is_empty() || cfg.medal_min_level > 0) && priv_eval.has_qualifying_medal {
        allowed = true;
    }
    if allowed {
        Ok(())
    } else {
        Err("无点歌权限（未满足舰长/抖音会员/房管/粉丝牌等级要求）".into())
    }
}

/// Returns `true` when this request came from a SuperChat meeting the configured priority jump threshold.
pub fn is_qualifying_sc(cfg: &DiangeConfig, sc_price_cny: Option<u64>) -> bool {
    cfg.sc_priority_insert
        && sc_price_cny
            .map(|price| price >= cfg.sc_min_price_cny)
            .unwrap_or(false)
}

/// Validate queue limits, per-user limits, cooldown, and pre-search blacklist.
pub fn check_pre_search_limits(
    cfg: &DiangeConfig,
    user: &LiveUser,
    keyword: &str,
    queue: &[QueueItem],
    blacklist: &[BlacklistEntry],
    cooldowns: &HashMap<String, i64>,
    now_secs: i64,
) -> Result<(), String> {
    check_pre_search_limits_with_sc(
        cfg,
        user,
        keyword,
        queue,
        blacklist,
        cooldowns,
        now_secs,
        false,
    )
}

/// Validate pre-search limits; qualifying SCs with `sc_bypass_limits` still respect blacklists
/// while bypassing soft queue caps, per-user limits, and cooldowns.
#[allow(clippy::too_many_arguments)]
pub fn check_pre_search_limits_with_sc(
    cfg: &DiangeConfig,
    user: &LiveUser,
    keyword: &str,
    queue: &[QueueItem],
    blacklist: &[BlacklistEntry],
    cooldowns: &HashMap<String, i64>,
    now_secs: i64,
    bypass_soft_limits: bool,
) -> Result<(), String> {
    check_pre_search_limits_with_in_flight(
        cfg,
        user,
        keyword,
        queue,
        blacklist,
        cooldowns,
        now_secs,
        bypass_soft_limits,
        0,
        0,
    )
}

/// Validate pre-search limits including currently in-flight concurrent searches so spam bursts
/// cannot bypass `queue_max`, `user_max`, or `cooldown_secs`.
#[allow(clippy::too_many_arguments)]
pub fn check_pre_search_limits_with_in_flight(
    cfg: &DiangeConfig,
    user: &LiveUser,
    keyword: &str,
    queue: &[QueueItem],
    blacklist: &[BlacklistEntry],
    cooldowns: &HashMap<String, i64>,
    now_secs: i64,
    bypass_soft_limits: bool,
    in_flight_total: usize,
    in_flight_for_user: usize,
) -> Result<(), String> {
    // User UID blacklist (always enforced)
    if is_user_blacklisted(blacklist, &user.uid) {
        return Err(format!("用户 {} 在点歌黑名单中", user.name));
    }

    // Keyword blacklist (always enforced)
    if let Some(reason) = match_keyword_blacklist(blacklist, keyword) {
        return Err(format!("点歌关键词命中黑名单: {reason}"));
    }

    if bypass_soft_limits {
        return Ok(());
    }

    if queue.len().saturating_add(in_flight_total) >= cfg.queue_max {
        return Err(format!("点歌队列已满（上限 {} 首）", cfg.queue_max));
    }

    let user_key = user_tracking_key(user);

    if cfg.user_max > 0 && !user.is_admin && !user.is_host_or_anchor() {
        let count = queue
            .iter()
            .filter(|q| !q.is_idle && user_tracking_key(&q.requester) == user_key)
            .count()
            .saturating_add(in_flight_for_user);
        if count >= cfg.user_max {
            return Err(format!("{} 队列中已有 {} 首，达到单人上限", user.name, count));
        }
    }

    if cfg.cooldown_secs > 0 && !user.is_admin && !user.is_host_or_anchor() {
        if let Some(&last_ts) = cooldowns.get(&user_key) {
            let elapsed = now_secs - last_ts;
            if elapsed < cfg.cooldown_secs as i64 {
                let remain = cfg.cooldown_secs as i64 - elapsed;
                return Err(format!("{} 点歌冷却中（剩余 {}s）", user.name, remain));
            }
        }
    }

    Ok(())
}

/// Post-search validation: title/BV blacklist, dedupe (optionally allowing SC to promote an already-queued item),
/// and max duration guard.
pub fn check_post_search_rules(
    cfg: &DiangeConfig,
    media: &MediaInfo,
    mode: PlaybackMode,
    queue: &[QueueItem],
    now_playing_id: Option<&str>,
    blacklist: &[BlacklistEntry],
) -> Result<(), String> {
    check_post_search_rules_with_sc(cfg, media, mode, queue, now_playing_id, blacklist, None)
}

pub fn check_post_search_rules_with_sc(
    cfg: &DiangeConfig,
    media: &MediaInfo,
    mode: PlaybackMode,
    queue: &[QueueItem],
    now_playing_id: Option<&str>,
    blacklist: &[BlacklistEntry],
    qualifying_sc_price: Option<u64>,
) -> Result<(), String> {
    if let Some(reason) = match_media_blacklist(blacklist, media) {
        return Err(format!("曲目命中黑名单: {reason}"));
    }

    if cfg.dedupe_in_queue {
        let target_id = media.meta.id();
        if now_playing_id == Some(target_id.as_str()) {
            return Err(format!("《{}》正在播放中", media.title));
        }
        if let Some(existing) = queue.iter().find(|q| q.media.meta.id() == target_id) {
            let can_sc_promote = qualifying_sc_price
                .map(|price| {
                    existing.priority < RequestPriority::Gift
                        || (existing.priority == RequestPriority::Gift
                            && cfg.sc_sort_by_price
                            && price > existing.sc_price_cny.unwrap_or(0))
                })
                .unwrap_or(false);
            if !can_sc_promote {
                return Err(format!("《{}》已在播放或队列中", media.title));
            }
        }
    }

    if let Some(dur) = media.duration_secs {
        let max_dur = match mode {
            PlaybackMode::VideoStage => cfg.max_video_duration_secs,
            PlaybackMode::AudioOnly => cfg.max_audio_duration_secs,
        };
        if max_dur > 0 && dur > max_dur {
            return Err(format!(
                "《{}》时长 {}s 超过上限 {}s",
                media.title, dur, max_dur
            ));
        }
    }

    Ok(())
}

pub fn compute_priority(cfg: &DiangeConfig, user: &LiveUser) -> RequestPriority {
    compute_priority_full(cfg, user, false, None)
}

pub fn compute_priority_with_privilege(
    cfg: &DiangeConfig,
    user: &LiveUser,
    is_privileged: bool,
) -> RequestPriority {
    compute_priority_full(cfg, user, is_privileged, None)
}

pub fn compute_priority_full(
    cfg: &DiangeConfig,
    user: &LiveUser,
    is_privileged: bool,
    sc_price_cny: Option<u64>,
) -> RequestPriority {
    compute_priority_with_dev_override(cfg, user, is_privileged, sc_price_cny, None)
}

pub fn compute_priority_with_dev_override(
    cfg: &DiangeConfig,
    user: &LiveUser,
    is_privileged: bool,
    sc_price_cny: Option<u64>,
    dev_priority_override: Option<RequestPriority>,
) -> RequestPriority {
    // 1. 开发者 (disclosed privileged UID when enabled; supports runtime priority override via command)
    if is_privileged {
        return dev_priority_override.unwrap_or(RequestPriority::Developer);
    }
    // 2. 主播 (desktop host or live room owner)
    if user.is_host_or_anchor() {
        return RequestPriority::Host;
    }
    // 3. SC 醒目留言付费插队
    if is_qualifying_sc(cfg, sc_price_cny) {
        return RequestPriority::Gift;
    }
    // When identity tier priority insert is disabled, all non-SC viewer requests stay FIFO
    if !cfg.guard_priority_insert {
        return RequestPriority::Normal;
    }
    // 4. 房管
    if user.is_admin {
        return RequestPriority::Admin;
    }
    let priv_eval = evaluate_song_request_privilege(cfg, user);
    // 5. 总督 > 6. 提督 (含抖音 V年) > 7. 舰长 (含抖音 V)
    match priv_eval.effective_guard_tier {
        1 => return RequestPriority::Governor,
        2 => return RequestPriority::Admiral,
        3 => return RequestPriority::Captain,
        _ => {}
    }
    // 8. 粉丝团灯牌粉丝（本直播间已点亮粉丝牌，或匹配主播配置的粉丝牌）
    if priv_eval.has_qualifying_medal {
        return RequestPriority::Medal;
    }
    // 9. 无粉丝牌用户
    RequestPriority::Normal
}

/// Insert a queue item preserving full tiered priority bands:
/// `Developer > Host > Gift(SC) > Admin > Governor > Admiral > Captain > Medal > Normal`.
/// Within the `Gift(SC)` band, higher SC amounts jump ahead of lower SC amounts when `sc_sort_by_price` is true;
/// equal priority & equal SC amount stay strictly FIFO.
pub fn insert_with_priority(queue: &mut Vec<QueueItem>, item: QueueItem) -> usize {
    insert_with_priority_and_sc(queue, item, true)
}

pub fn insert_with_priority_and_sc(
    queue: &mut Vec<QueueItem>,
    item: QueueItem,
    sc_sort_by_price: bool,
) -> usize {
    if item.priority == RequestPriority::Normal {
        queue.push(item);
        return queue.len() - 1;
    }
    let item_price = item.sc_price_cny.unwrap_or(0);
    let pos = queue
        .iter()
        .position(|existing| {
            if existing.priority < item.priority {
                true
            } else if existing.priority == item.priority
                && item.priority == RequestPriority::Gift
                && sc_sort_by_price
            {
                existing.sc_price_cny.unwrap_or(0) < item_price
            } else {
                false
            }
        })
        .unwrap_or(queue.len());
    queue.insert(pos, item);
    pos
}

pub fn is_user_blacklisted(blacklist: &[BlacklistEntry], uid: &str) -> bool {
    let target = uid.trim();
    if target.is_empty() {
        return false;
    }
    blacklist
        .iter()
        .any(|b| b.kind == BlacklistKind::UserUid && !b.value.trim().is_empty() && b.value.trim() == target)
}

pub fn match_keyword_blacklist(blacklist: &[BlacklistEntry], keyword: &str) -> Option<String> {
    let kw_lower = keyword.to_lowercase();
    for b in blacklist {
        if b.kind == BlacklistKind::Keyword || b.kind == BlacklistKind::Bvid {
            let val_trimmed = b.value.trim();
            if val_trimmed.is_empty() {
                continue;
            }
            let val_lower = val_trimmed.to_lowercase();
            let hit = if b.exact {
                kw_lower == val_lower
            } else {
                kw_lower.contains(&val_lower)
            };
            if hit {
                return Some(if b.reason.is_empty() {
                    b.value.clone()
                } else {
                    b.reason.clone()
                });
            }
        }
    }
    None
}

pub fn match_media_blacklist(blacklist: &[BlacklistEntry], media: &MediaInfo) -> Option<String> {
    let title_lower = media.title.to_lowercase();
    let id_lower = media.meta.identifier.to_lowercase();
    for b in blacklist {
        let val_trimmed = b.value.trim();
        if val_trimmed.is_empty() {
            continue;
        }
        let val_lower = val_trimmed.to_lowercase();
        let hit = match b.kind {
            BlacklistKind::Title | BlacklistKind::Keyword => {
                if b.exact {
                    title_lower == val_lower
                } else {
                    title_lower.contains(&val_lower)
                }
            }
            BlacklistKind::Bvid => id_lower.contains(&val_lower),
            BlacklistKind::UserUid => false,
        };
        if hit {
            return Some(if b.reason.is_empty() {
                b.value.clone()
            } else {
                b.reason.clone()
            });
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use firefly_miaosic::{MediaKind, MediaMeta, Picture};

    #[test]
    fn parses_song_video_and_source_commands() {
        let cfg = DiangeConfig::default();

        let r1 = parse_request_command(&cfg, "点歌 夜曲").unwrap();
        assert_eq!(r1.keyword, "夜曲");
        assert_eq!(r1.requested_mode, PlaybackMode::AudioOnly);
        assert_eq!(r1.sources[0], "netease");

        let r2 = parse_request_command(&cfg, "点视频 BV1GJ411x7h7").unwrap();
        assert_eq!(r2.requested_mode, PlaybackMode::VideoStage);
        assert!(r2.explicit_video_command);
        assert_eq!(r2.sources, vec!["bilibili-video"]);

        let r3 = parse_request_command(&cfg, "点q歌 晴天").unwrap();
        assert_eq!(r3.sources, vec!["qq"]);
        assert_eq!(r3.keyword, "晴天");

        // Colon separators (fullwidth & ASCII)
        let r4 = parse_request_command(&cfg, "点歌：稻香").unwrap();
        assert_eq!(r4.keyword, "稻香");
        let r5 = parse_request_command(&cfg, "点视频:BV1GJ411x7h7").unwrap();
        assert_eq!(r5.keyword, "BV1GJ411x7h7");
        assert!(r5.explicit_video_command);

        // Case-insensitive shortcut commands (`点W歌` == `点w歌`, `点KG歌` == `点kg歌`, `点AU歌` == `点au歌`)
        let r6 = parse_request_command(&cfg, "点W歌 夜曲").unwrap();
        assert_eq!(r6.sources, vec!["netease"]);
        let r7 = parse_request_command(&cfg, "点Q歌 晴天").unwrap();
        assert_eq!(r7.sources, vec!["qq"]);
        let r8 = parse_request_command(&cfg, "点KG歌 孤勇者").unwrap();
        assert_eq!(r8.sources, vec!["kugou"]);
        let r9 = parse_request_command(&cfg, "点AU歌 威风堂堂").unwrap();
        assert_eq!(r9.sources, vec!["bilibili"]);
    }

    #[test]
    fn masked_zero_uid_users_do_not_collide_on_cooldown() {
        let cfg = DiangeConfig {
            cooldown_secs: 60,
            ..Default::default()
        };
        let u_a = LiveUser {
            uid: "0".into(),
            name: "张***".into(),
            ..LiveUser::default()
        };
        let u_b = LiveUser {
            uid: "0".into(),
            name: "李***".into(),
            ..LiveUser::default()
        };
        let mut cooldowns = HashMap::new();
        cooldowns.insert(user_tracking_key(&u_a), 1000);
        // Same masked user is still in cooldown
        assert!(check_pre_search_limits(&cfg, &u_a, "夜曲", &[], &[], &cooldowns, 1010).is_err());
        // Different masked user is NOT blocked by u_a's cooldown
        assert!(check_pre_search_limits(&cfg, &u_b, "晴天", &[], &[], &cooldowns, 1010).is_ok());
    }

    #[test]
    fn guard_priority_inserts_ahead_of_normal_requests() {
        let mut queue = Vec::new();
        let make_item = |title: &str, prio: RequestPriority| {
            QueueItem::new(
                MediaInfo {
                    title: title.into(),
                    artist: "A".into(),
                    artists: vec!["A".into()],
                    album: String::new(),
                    cover: Picture::default(),
                    duration_secs: Some(180),
                    media_kind: MediaKind::Audio,
                    meta: MediaMeta::new("netease", title),
                },
                LiveUser::system(),
                PlaybackMode::AudioOnly,
                prio,
                false,
            )
        };

        insert_with_priority(&mut queue, make_item("normal1", RequestPriority::Normal));
        insert_with_priority(&mut queue, make_item("normal2", RequestPriority::Normal));
        insert_with_priority(&mut queue, make_item("guard1", RequestPriority::Captain));
        insert_with_priority(&mut queue, make_item("guard2", RequestPriority::Captain));

        let titles: Vec<&str> = queue.iter().map(|i| i.media.title.as_str()).collect();
        assert_eq!(titles, vec!["guard1", "guard2", "normal1", "normal2"]);
    }

    #[test]
    fn sc_priority_jumps_ahead_of_guard_and_sorts_by_price_fifo_on_ties() {
        let cfg = DiangeConfig::default();
        let normal_user = LiveUser {
            uid: "100".into(),
            name: "普通观众".into(),
            ..LiveUser::default()
        };
        assert_eq!(
            compute_priority_full(&cfg, &normal_user, false, Some(29)),
            RequestPriority::Normal
        );
        assert_eq!(
            compute_priority_full(&cfg, &normal_user, false, Some(30)),
            RequestPriority::Gift
        );

        let make = |title: &str, prio: RequestPriority, sc: Option<u64>| {
            let mut q = QueueItem::new(
                MediaInfo {
                    title: title.into(),
                    artist: "A".into(),
                    artists: vec!["A".into()],
                    album: String::new(),
                    cover: Picture::default(),
                    duration_secs: Some(180),
                    media_kind: MediaKind::Audio,
                    meta: MediaMeta::new("netease", title),
                },
                normal_user.clone(),
                PlaybackMode::AudioOnly,
                prio,
                false,
            );
            q.sc_price_cny = sc;
            q
        };

        let mut queue = Vec::new();
        insert_with_priority_and_sc(&mut queue, make("normal", RequestPriority::Normal, None), true);
        insert_with_priority_and_sc(&mut queue, make("guard", RequestPriority::Captain, None), true);
        insert_with_priority_and_sc(&mut queue, make("sc30_a", RequestPriority::Gift, Some(30)), true);
        insert_with_priority_and_sc(&mut queue, make("sc100", RequestPriority::Gift, Some(100)), true);
        insert_with_priority_and_sc(&mut queue, make("sc30_b", RequestPriority::Gift, Some(30)), true);
        insert_with_priority_and_sc(&mut queue, make("host", RequestPriority::Host, None), true);

        let titles: Vec<&str> = queue.iter().map(|i| i.media.title.as_str()).collect();
        assert_eq!(titles, vec!["host", "sc100", "sc30_a", "sc30_b", "guard", "normal"]);
    }

    #[test]
    fn full_eight_tier_priority_hierarchy_and_legacy_guard_alias() {
        use firefly_liveroom::FanMedal;

        // Legacy persisted `"guard"` JSON must deserialize seamlessly as `Captain`
        let legacy: RequestPriority = serde_json::from_str("\"guard\"").unwrap();
        assert_eq!(legacy, RequestPriority::Captain);

        let cfg = DiangeConfig::default();

        let dev_user = LiveUser {
            uid: "8628183".into(),
            name: "开发者".into(),
            ..LiveUser::default()
        };
        let anchor_user = LiveUser {
            uid: "10".into(),
            name: "主播".into(),
            is_anchor: true,
            is_admin: true,
            ..LiveUser::default()
        };
        let admin_user = LiveUser {
            uid: "11".into(),
            name: "房管".into(),
            is_admin: true,
            guard_level: 3, // Even if also a captain, Admin tier wins
            medal: Some(FanMedal::current_room("萤火", 20)),
            ..LiveUser::default()
        };
        let gov_user = LiveUser {
            uid: "12".into(),
            name: "总督".into(),
            guard_level: 1,
            medal: Some(FanMedal::current_room("萤火", 25)),
            ..LiveUser::default()
        };
        let adm_user = LiveUser {
            uid: "13".into(),
            name: "提督".into(),
            guard_level: 2,
            medal: Some(FanMedal::current_room("萤火", 18)),
            ..LiveUser::default()
        };
        let cap_user = LiveUser {
            uid: "14".into(),
            name: "舰长".into(),
            guard_level: 3,
            medal: Some(FanMedal::current_room("萤火", 12)),
            ..LiveUser::default()
        };
        let medal_user = LiveUser {
            uid: "15".into(),
            name: "灯牌粉".into(),
            medal: Some(FanMedal::current_room("萤火", 6)),
            ..LiveUser::default()
        };
        let grey_medal_user = LiveUser {
            uid: "16".into(),
            name: "灰牌粉".into(),
            medal: Some(FanMedal {
                name: "萤火".into(),
                level: 10,
                is_lighted: false,
                is_current_room: true,
                room_id: Some(100),
                anchor_uid: Some(10),
            }),
            ..LiveUser::default()
        };
        let other_room_medal_user = LiveUser {
            uid: "17".into(),
            name: "别家粉".into(),
            medal: Some(FanMedal {
                name: "别家牌".into(),
                level: 25,
                is_lighted: true,
                is_current_room: false,
                room_id: Some(999),
                anchor_uid: Some(999),
            }),
            ..LiveUser::default()
        };
        let normal_user = LiveUser {
            uid: "18".into(),
            name: "无牌观众".into(),
            ..LiveUser::default()
        };

        assert_eq!(compute_priority_full(&cfg, &dev_user, true, None), RequestPriority::Developer);
        assert_eq!(compute_priority_full(&cfg, &anchor_user, false, None), RequestPriority::Host);
        assert_eq!(compute_priority_full(&cfg, &admin_user, false, None), RequestPriority::Admin);
        assert_eq!(compute_priority_full(&cfg, &gov_user, false, None), RequestPriority::Governor);
        assert_eq!(compute_priority_full(&cfg, &adm_user, false, None), RequestPriority::Admiral);
        assert_eq!(compute_priority_full(&cfg, &cap_user, false, None), RequestPriority::Captain);
        assert_eq!(compute_priority_full(&cfg, &medal_user, false, None), RequestPriority::Medal);
        assert_eq!(compute_priority_full(&cfg, &grey_medal_user, false, None), RequestPriority::Normal);
        assert_eq!(compute_priority_full(&cfg, &other_room_medal_user, false, None), RequestPriority::Normal);
        assert_eq!(compute_priority_full(&cfg, &normal_user, false, None), RequestPriority::Normal);

        // Insert in reverse order (lowest -> highest) and verify strict ordering + FIFO on ties
        let make_for = |title: &str, user: &LiveUser, priv_flag: bool, sc: Option<u64>| {
            let prio = compute_priority_full(&cfg, user, priv_flag, sc);
            let mut q = QueueItem::new(
                MediaInfo {
                    title: title.into(),
                    artist: "A".into(),
                    artists: vec!["A".into()],
                    album: String::new(),
                    cover: Picture::default(),
                    duration_secs: Some(180),
                    media_kind: MediaKind::Audio,
                    meta: MediaMeta::new("netease", title),
                },
                user.clone(),
                PlaybackMode::AudioOnly,
                prio,
                false,
            );
            q.sc_price_cny = sc;
            q
        };

        let mut queue = Vec::new();
        insert_with_priority_and_sc(&mut queue, make_for("无牌1", &normal_user, false, None), true);
        insert_with_priority_and_sc(&mut queue, make_for("灰牌", &grey_medal_user, false, None), true);
        insert_with_priority_and_sc(&mut queue, make_for("别家牌", &other_room_medal_user, false, None), true);
        insert_with_priority_and_sc(&mut queue, make_for("灯牌1", &medal_user, false, None), true);
        insert_with_priority_and_sc(&mut queue, make_for("灯牌2", &medal_user, false, None), true);
        insert_with_priority_and_sc(&mut queue, make_for("舰长", &cap_user, false, None), true);
        insert_with_priority_and_sc(&mut queue, make_for("提督", &adm_user, false, None), true);
        insert_with_priority_and_sc(&mut queue, make_for("总督", &gov_user, false, None), true);
        insert_with_priority_and_sc(&mut queue, make_for("房管", &admin_user, false, None), true);
        insert_with_priority_and_sc(&mut queue, make_for("SC50", &normal_user, false, Some(50)), true);
        insert_with_priority_and_sc(&mut queue, make_for("主播", &anchor_user, false, None), true);
        insert_with_priority_and_sc(&mut queue, make_for("开发者", &dev_user, true, None), true);

        let titles: Vec<&str> = queue.iter().map(|i| i.media.title.as_str()).collect();
        assert_eq!(
            titles,
            vec![
                "开发者", "主播", "SC50", "房管", "总督", "提督", "舰长", "灯牌1", "灯牌2",
                "无牌1", "灰牌", "别家牌"
            ]
        );
    }

    #[test]
    fn cancel_command_withdraws_own_request_and_respects_permissions() {
        let cfg = DiangeConfig::default();
        assert_eq!(parse_cancel_command(&cfg, "取消点歌"), Some(None));
        assert_eq!(parse_cancel_command(&cfg, "撤回点歌"), Some(None));
        assert_eq!(
            parse_cancel_command(&cfg, "取消点歌 晴天"),
            Some(Some("晴天".into()))
        );
        assert_eq!(
            parse_cancel_command(&cfg, "撤回点歌：2"),
            Some(Some("2".into()))
        );
        assert_eq!(parse_cancel_command(&cfg, "点歌 晴天"), None);

        let viewer_a = LiveUser {
            uid: "101".into(),
            name: "观众A".into(),
            ..LiveUser::default()
        };
        let viewer_b = LiveUser {
            uid: "102".into(),
            name: "观众B".into(),
            ..LiveUser::default()
        };
        let admin = LiveUser {
            uid: "201".into(),
            name: "房管".into(),
            is_admin: true,
            ..LiveUser::default()
        };

        let make = |title: &str, u: &LiveUser| {
            QueueItem::new(
                MediaInfo {
                    title: title.into(),
                    artist: "X".into(),
                    artists: vec!["X".into()],
                    album: String::new(),
                    cover: Picture::default(),
                    duration_secs: Some(180),
                    media_kind: MediaKind::Audio,
                    meta: MediaMeta::new("netease", title),
                },
                u.clone(),
                PlaybackMode::AudioOnly,
                RequestPriority::Normal,
                false,
            )
        };

        let mut q = vec![
            make("夜曲", &viewer_a),
            make("晴天", &viewer_b),
            make("稻香", &viewer_a),
        ];

        // Viewer A cannot cancel Viewer B's song
        assert!(cancel_queued_request(&mut q, &viewer_a, false, Some("晴天")).is_none());
        // Viewer A bare cancel withdraws their latest ("稻香"), keeping "夜曲"
        let removed = cancel_queued_request(&mut q, &viewer_a, false, None).unwrap();
        assert_eq!(removed.media.title, "稻香");
        // Admin can cancel by 1-based queue index (#2 = "晴天")
        let removed_by_admin = cancel_queued_request(&mut q, &admin, false, Some("2")).unwrap();
        assert_eq!(removed_by_admin.media.title, "晴天");
        assert_eq!(q.len(), 1);
        assert_eq!(q[0].media.title, "夜曲");
    }

    #[test]
    fn empty_blacklist_entry_is_ignored_and_unlighted_medal_rejected() {
        let cfg = DiangeConfig {
            allow_everyone: false,
            medal_name: " 萤火牌 ".into(),
            medal_min_level: 5,
            ..Default::default()
        };

        let unlighted_user = LiveUser {
            uid: "777".into(),
            name: "灰牌观众".into(),
            medal: Some(firefly_liveroom::FanMedal {
                name: "萤火牌".into(),
                level: 10,
                is_lighted: false,
                is_current_room: true,
                room_id: None,
                anchor_uid: None,
            }),
            ..LiveUser::default()
        };
        assert!(
            check_permission(&cfg, &unlighted_user).is_err(),
            "unlighted fan medal must NOT satisfy medal_name permission"
        );

        let lighted_user = LiveUser {
            medal: Some(firefly_liveroom::FanMedal {
                name: "萤火牌".into(),
                level: 5,
                is_lighted: true,
                is_current_room: true,
                room_id: None,
                anchor_uid: None,
            }),
            ..unlighted_user.clone()
        };
        assert!(check_permission(&cfg, &lighted_user).is_ok());

        // Blank blacklist entry must never block normal requests
        let blank_bl = vec![BlacklistEntry::new(
            BlacklistKind::Keyword,
            "   ",
            false,
            "空规则",
        )];
        assert!(
            check_pre_search_limits(&cfg, &lighted_user, "夜曲", &[], &blank_bl, &HashMap::new(), 100)
                .is_ok()
        );
    }

    #[test]
    fn album_command_permissions_and_sc_threshold_work() {
        let mut cfg = DiangeConfig::default();
        assert!(cfg.album_enabled);
        assert!(cfg.album_allow_admin);
        assert_eq!(cfg.album_min_guard_level, 3);
        assert!(cfg.album_sc_enabled);
        assert_eq!(cfg.album_sc_min_price_cny, 100);
        assert_eq!(cfg.album_max_tracks, 0);

        let parsed = parse_album_command(&cfg, "点专辑 叶惠美").unwrap();
        assert_eq!(parsed.keyword, "叶惠美");
        assert!(!parsed.sources.is_empty());

        let normal = LiveUser {
            uid: "100".into(),
            name: "路人".into(),
            ..LiveUser::default()
        };
        let captain = LiveUser { guard_level: 3, ..normal.clone() };
        let admiral = LiveUser { guard_level: 2, ..normal.clone() };
        let governor = LiveUser { guard_level: 1, ..normal.clone() };
        let admin = LiveUser { is_admin: true, ..normal.clone() };

        // Normal user blocked without SC, allowed with SC >= ¥100 (1000 电池), blocked with ¥30 / ¥99
        assert!(check_album_permission(&cfg, &normal, false, None).is_err());
        assert!(check_album_permission(&cfg, &normal, false, Some(30)).is_err());
        assert!(check_album_permission(&cfg, &normal, false, Some(99)).is_err());
        assert!(check_album_permission(&cfg, &normal, false, Some(100)).is_ok());
        assert!(check_album_permission(&cfg, &normal, false, Some(500)).is_ok());

        // Guards (Captain / Admiral / Governor) & Admin (default on) & Host & Privileged allowed
        assert!(check_album_permission(&cfg, &captain, false, None).is_ok());
        assert!(check_album_permission(&cfg, &admiral, false, None).is_ok());
        assert!(check_album_permission(&cfg, &governor, false, None).is_ok());
        assert!(check_album_permission(&cfg, &admin, false, None).is_ok());
        assert!(check_album_permission(&cfg, &LiveUser::host(), false, None).is_ok());
        assert!(check_album_permission(&cfg, &normal, true, None).is_ok());

        // Tightening min guard to Admiral (2) blocks Captain (3)
        cfg.album_min_guard_level = 2;
        assert!(check_album_permission(&cfg, &captain, false, None).is_err());
        assert!(check_album_permission(&cfg, &admiral, false, None).is_ok());

        // Disabling admin switch blocks Admin
        cfg.album_allow_admin = false;
        assert!(check_album_permission(&cfg, &admin, false, None).is_err());

        // Disabling master album switch blocks everyone including guards, SC & privileged
        cfg.album_enabled = false;
        assert!(check_album_permission(&cfg, &governor, false, Some(200)).is_err());
        assert!(check_album_permission(&cfg, &normal, true, None).is_err());
    }

    #[test]
    fn developer_priority_command_covers_all_9_tiers_and_overrides_priority() {
        let cfg = DiangeConfig::default();
        let cases = [
            ("优先度 开发者", RequestPriority::Developer),
            ("优先度 重置", RequestPriority::Developer),
            ("优先度 主播", RequestPriority::Host),
            ("优先度 SC", RequestPriority::Gift),
            ("点歌优先度 房管", RequestPriority::Admin),
            ("切换优先度 总督", RequestPriority::Governor),
            ("优先度 提督", RequestPriority::Admiral),
            ("优先度 舰长", RequestPriority::Captain),
            ("优先度 灯牌", RequestPriority::Medal),
            ("优先度 无粉丝", RequestPriority::Normal),
            ("优先度 普通观众", RequestPriority::Normal),
        ];
        for (text, expected) in cases {
            match parse_developer_priority_command(text) {
                Some(DeveloperPriorityCommand::Set { priority, .. }) => {
                    assert_eq!(priority, expected, "input={text}");
                }
                other => panic!("unexpected parse for {text}: {other:?}"),
            }
        }
        assert_eq!(
            parse_developer_priority_command("优先度"),
            Some(DeveloperPriorityCommand::Query)
        );
        assert_eq!(
            parse_developer_priority_command("优先度 SC 100"),
            Some(DeveloperPriorityCommand::Set {
                priority: RequestPriority::Gift,
                sc_price_cny: Some(100),
            })
        );

        let dev_user = LiveUser {
            uid: "8628183".into(),
            name: "Dev".into(),
            is_admin: true,
            ..LiveUser::default()
        };
        assert_eq!(
            compute_priority_with_dev_override(&cfg, &dev_user, true, None, None),
            RequestPriority::Developer
        );
        assert_eq!(
            compute_priority_with_dev_override(
                &cfg,
                &dev_user,
                true,
                None,
                Some(RequestPriority::Normal)
            ),
            RequestPriority::Normal
        );
        assert_eq!(
            compute_priority_with_dev_override(
                &cfg,
                &dev_user,
                true,
                None,
                Some(RequestPriority::Captain)
            ),
            RequestPriority::Captain
        );
    }

    #[test]
    fn b_song_command_marks_explicit_audio_while_video_command_marks_explicit_video() {
        let cfg = DiangeConfig::default();
        let b_cmd = parse_request_command(&cfg, "点b歌 晴天").unwrap();
        assert_eq!(b_cmd.sources, vec!["bilibili-video".to_string()]);
        assert!(b_cmd.explicit_audio_command);
        assert!(!b_cmd.explicit_video_command);
        assert_eq!(b_cmd.requested_mode, PlaybackMode::AudioOnly);

        let v_cmd = parse_request_command(&cfg, "点视频 BV1xx411c7mD").unwrap();
        assert!(v_cmd.explicit_video_command);
        assert!(!v_cmd.explicit_audio_command);
        assert_eq!(v_cmd.requested_mode, PlaybackMode::VideoStage);

        let g_cmd = parse_request_command(&cfg, "点歌 BV1xx411c7mD").unwrap();
        assert!(!g_cmd.explicit_video_command);
        assert!(!g_cmd.explicit_audio_command);
    }

    #[test]
    fn phase3_douyin_vip_policy_and_platform_isolated_cooldown_never_mutate_guard_level() {
        let mut cfg = DiangeConfig {
            allow_everyone: false,
            allow_guard: true,
            douyin_vip_as_guard: true,
            medal_min_level: 5,
            ..DiangeConfig::default()
        };

        let dy_yearly = LiveUser {
            platform: LivePlatform::Douyin,
            uid: "10086".into(),
            name: "抖音V年".into(),
            guard_level: 0,
            douyin_vip: Some(DouyinVipTier::Yearly),
            ..LiveUser::default()
        };
        let dy_monthly = LiveUser {
            platform: LivePlatform::Douyin,
            uid: "10087".into(),
            name: "抖音V月".into(),
            guard_level: 0,
            douyin_vip: Some(DouyinVipTier::Monthly),
            ..LiveUser::default()
        };
        let dy_fan = LiveUser {
            platform: LivePlatform::Douyin,
            uid: "10088".into(),
            name: "抖音灯牌".into(),
            guard_level: 0,
            medal: Some(firefly_liveroom::FanMedal::current_room("音符团", 8)),
            ..LiveUser::default()
        };
        let bili_same_uid = LiveUser {
            platform: LivePlatform::Bilibili,
            uid: "10086".into(),
            name: "B站同UID观众".into(),
            guard_level: 0,
            ..LiveUser::default()
        };

        // Platform-namespaced tracking keys prevent (Bilibili, "10086") and (Douyin, "10086") cooldown collision
        assert_eq!(user_tracking_key(&bili_same_uid), "10086");
        assert_eq!(user_tracking_key(&dy_yearly), "dy:10086");

        // With `douyin_vip_as_guard = true`: V年 -> Admiral, V -> Captain, lighted FansClub -> Medal
        assert!(check_permission(&cfg, &dy_yearly).is_ok());
        assert!(check_permission(&cfg, &dy_monthly).is_ok());
        assert!(check_permission(&cfg, &dy_fan).is_ok());
        assert!(check_album_permission(&cfg, &dy_yearly, false, None).is_ok());
        assert!(check_album_permission(&cfg, &dy_monthly, false, None).is_ok());
        assert_eq!(compute_priority(&cfg, &dy_yearly), RequestPriority::Admiral);
        assert_eq!(compute_priority(&cfg, &dy_monthly), RequestPriority::Captain);
        assert_eq!(compute_priority(&cfg, &dy_fan), RequestPriority::Medal);
        assert_eq!(dy_yearly.guard_level, 0, "Douyin guard_level must always remain 0");

        // Turning off `douyin_vip_as_guard` immediately revokes VIP guard-equivalence
        cfg.douyin_vip_as_guard = false;
        assert!(check_permission(&cfg, &dy_yearly).is_err());
        assert!(check_permission(&cfg, &dy_monthly).is_err());
        assert!(check_permission(&cfg, &dy_fan).is_ok(), "lighted fans club still works");
        assert_eq!(compute_priority(&cfg, &dy_yearly), RequestPriority::Normal);
        assert_eq!(compute_priority(&cfg, &dy_monthly), RequestPriority::Normal);
    }
}
