use crate::config::ShengdiaoConfig;
use firefly_liveroom::LiveUser;

pub const MIN_PITCH_SEMITONES: i8 = -6;
pub const MAX_PITCH_SEMITONES: i8 = 6;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PitchDecision {
    Ignored,
    SetPitch { new_semitones: i8, reason: String },
}

/// Evaluate a viewer danmaku for key-shift commands (`升调`, `降调`, `原调`, `升2调`, `降3调`, `升2key`).
/// By default (`allow_admin = false, allow_guard = false`), ONLY the host/anchor and privileged UID
/// can trigger pitch shifts, preventing mid-chorus accidental key disruption.
pub fn evaluate_pitch_command_with_privilege(
    cfg: &ShengdiaoConfig,
    raw_text: &str,
    user: &LiveUser,
    current_semitones: i8,
    is_privileged: bool,
) -> PitchDecision {
    if !cfg.enabled && !is_privileged {
        return PitchDecision::Ignored;
    }

    let permitted = is_privileged
        || user.is_host_or_anchor()
        || (cfg.allow_admin && user.is_admin)
        || (cfg.allow_guard && user.is_guard());
    if !permitted {
        return PitchDecision::Ignored;
    }

    let trimmed = raw_text.trim();
    if trimmed.is_empty() {
        return PitchDecision::Ignored;
    }

    let cur = current_semitones.clamp(MIN_PITCH_SEMITONES, MAX_PITCH_SEMITONES);
    let actor = if is_privileged {
        format!("开发者调试账号 {} (UID:{})", user.name, user.uid)
    } else {
        user.name.clone()
    };

    // 1. Exact reset command (`原调` / `重置音调` / `回原调`)
    if matches_pipe_list(&cfg.pitch_reset_cmd, trimmed) {
        return PitchDecision::SetPitch {
            new_semitones: 0,
            reason: format!("{actor} 将音调恢复原调 (0 Key)"),
        };
    }

    // 2. Exact +1 / -1 step commands (`升调` / `降调`)
    if matches_pipe_list(&cfg.pitch_up_cmd, trimmed) {
        let next = (cur + 1).clamp(MIN_PITCH_SEMITONES, MAX_PITCH_SEMITONES);
        return PitchDecision::SetPitch {
            new_semitones: next,
            reason: format!("{actor} 将音调调至 {}", format_key_label(next)),
        };
    }
    if matches_pipe_list(&cfg.pitch_down_cmd, trimmed) {
        let next = (cur - 1).clamp(MIN_PITCH_SEMITONES, MAX_PITCH_SEMITONES);
        return PitchDecision::SetPitch {
            new_semitones: next,
            reason: format!("{actor} 将音调调至 {}", format_key_label(next)),
        };
    }

    // 3. Space/colon delimited commands (`升调 2`, `降调 3`, `升调 +2`, `变调 -2`)
    let mut parts = trimmed.splitn(2, |c: char| c.is_whitespace() || c == ':' || c == '：');
    let head = parts.next().unwrap_or_default().trim();
    let arg = parts
        .next()
        .map(|s| {
            s.trim_start_matches(|c: char| c.is_whitespace() || c == ':' || c == '：')
                .trim()
        })
        .unwrap_or_default();

    if !arg.is_empty() {
        if matches_pipe_list(&cfg.pitch_up_cmd, head) {
            if let Some(steps) = parse_positive_step(arg) {
                let next = (cur + steps).clamp(MIN_PITCH_SEMITONES, MAX_PITCH_SEMITONES);
                return PitchDecision::SetPitch {
                    new_semitones: next,
                    reason: format!("{actor} 将音调调至 {}", format_key_label(next)),
                };
            }
        }
        if matches_pipe_list(&cfg.pitch_down_cmd, head) {
            if let Some(steps) = parse_positive_step(arg) {
                let next = (cur - steps).clamp(MIN_PITCH_SEMITONES, MAX_PITCH_SEMITONES);
                return PitchDecision::SetPitch {
                    new_semitones: next,
                    reason: format!("{actor} 将音调调至 {}", format_key_label(next)),
                };
            }
        }
    }

    // 4. Compact Chinese/English forms: `升2调` / `升2个调` / `升2key` / `降3调` / `降3Key` / `升两调`
    if let Some(delta) = parse_compact_delta(trimmed) {
        let next = (cur + delta).clamp(MIN_PITCH_SEMITONES, MAX_PITCH_SEMITONES);
        return PitchDecision::SetPitch {
            new_semitones: next,
            reason: format!("{actor} 将音调调至 {}", format_key_label(next)),
        };
    }

    PitchDecision::Ignored
}

pub fn format_key_label(semitones: i8) -> String {
    if semitones == 0 {
        "原调 (0 Key)".into()
    } else if semitones > 0 {
        format!("+{semitones} Key")
    } else {
        format!("{semitones} Key")
    }
}

fn matches_pipe_list(pipe_list: &str, token: &str) -> bool {
    pipe_list
        .split('|')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .any(|c| c.eq_ignore_ascii_case(token))
}

fn parse_positive_step(raw: &str) -> Option<i8> {
    let cleaned = raw
        .trim()
        .trim_start_matches('+')
        .trim_end_matches("个半音")
        .trim_end_matches("半音")
        .trim_end_matches("个调")
        .trim_end_matches('调')
        .trim_end_matches("key")
        .trim_end_matches("Key")
        .trim_end_matches("KEY")
        .trim();
    if let Some(cn) = parse_cn_small_digit(cleaned) {
        return Some(cn);
    }
    let val = cleaned.parse::<i8>().ok()?;
    if (1..=6).contains(&val) {
        Some(val)
    } else {
        None
    }
}

fn parse_cn_small_digit(s: &str) -> Option<i8> {
    match s {
        "一" | "1" => Some(1),
        "二" | "两" | "俩" | "2" => Some(2),
        "三" | "3" => Some(3),
        "四" | "4" => Some(4),
        "五" | "5" => Some(5),
        "六" | "6" => Some(6),
        _ => None,
    }
}

fn parse_compact_delta(text: &str) -> Option<i8> {
    let trimmed = text.trim();
    let (sign, rest) = if let Some(r) = trimmed.strip_prefix('升') {
        (1i8, r)
    } else if let Some(r) = trimmed.strip_prefix('降') {
        (-1i8, r)
    } else {
        return None;
    };
    let lower = rest.trim().to_ascii_lowercase();
    // Must end with `调` / `个调` / `key` / `半音` so regular sentences starting with 升/降 never false-trigger!
    let has_unit = rest.ends_with('调')
        || rest.ends_with("半音")
        || lower.ends_with("key");
    if !has_unit {
        return None;
    }
    let step = parse_positive_step(rest)?;
    Some(sign * step)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_user(uid: &str, is_admin: bool, guard_level: u8) -> LiveUser {
        LiveUser {
            uid: uid.into(),
            name: "测试用户".into(),
            is_anchor: false,
            is_admin,
            guard_level,
            medal: None,
        }
    }

    #[test]
    fn default_config_blocks_admin_and_guard_to_prevent_accidental_key_disruption() {
        let cfg = ShengdiaoConfig::default();
        assert!(!cfg.allow_admin);
        assert!(!cfg.allow_guard);

        let admin = make_user("1001", true, 0);
        let guard = make_user("1002", false, 3);
        let host = LiveUser::host();

        assert_eq!(
            evaluate_pitch_command_with_privilege(&cfg, "升调", &admin, 0, false),
            PitchDecision::Ignored
        );
        assert_eq!(
            evaluate_pitch_command_with_privilege(&cfg, "降2调", &guard, 0, false),
            PitchDecision::Ignored
        );
        assert_eq!(
            evaluate_pitch_command_with_privilege(&cfg, "升2调", &host, 0, false),
            PitchDecision::SetPitch {
                new_semitones: 2,
                reason: "主播 将音调调至 +2 Key".into()
            }
        );
    }

    #[test]
    fn parses_step_compact_reset_and_clamps_bounds() {
        let cfg = ShengdiaoConfig {
            allow_admin: true,
            ..Default::default()
        };
        let admin = make_user("1001", true, 0);

        assert!(matches!(
            evaluate_pitch_command_with_privilege(&cfg, "升调", &admin, 5, false),
            PitchDecision::SetPitch { new_semitones: 6, .. }
        ));
        assert!(matches!(
            evaluate_pitch_command_with_privilege(&cfg, "升3调", &admin, 5, false),
            PitchDecision::SetPitch { new_semitones: 6, .. }
        ));
        assert!(matches!(
            evaluate_pitch_command_with_privilege(&cfg, "降3Key", &admin, 1, false),
            PitchDecision::SetPitch { new_semitones: -2, .. }
        ));
        assert!(matches!(
            evaluate_pitch_command_with_privilege(&cfg, "降两调", &admin, -5, false),
            PitchDecision::SetPitch { new_semitones: -6, .. }
        ));
        assert!(matches!(
            evaluate_pitch_command_with_privilege(&cfg, "原调", &admin, 4, false),
            PitchDecision::SetPitch { new_semitones: 0, .. }
        ));
        // Casual sentence starting with 升/降 must NEVER false-trigger
        assert_eq!(
            evaluate_pitch_command_with_privilege(&cfg, "升职加薪啦", &admin, 0, false),
            PitchDecision::Ignored
        );
    }
}
