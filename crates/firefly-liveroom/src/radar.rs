//! Bounded, strictly redacted diagnostic radar for unknown Bilibili live CMDs (`UnknownCmdRadar`).
//!
//! Hard safety bounds (V3.1 T11):
//! - Max `64` distinct unknown CMDs retained.
//! - Max `32` keys per JSON object / max `32` top-level PB wire fields.
//! - Max nesting depth `4`.
//! - Max `64 KiB` total serialized diagnostic budget across all entries.
//! - NEVER stores any raw user string values, UIDs, messages, cookies, or raw PB value bytes —
//!   ONLY key names, JSON value type tags (`"str"`, `"num"`, `"bool"`, `"arr"`, `"obj"`, `"null"`),
//!   and PB `(field_num, wire_type, byte_len)` tuples.

use crate::pb_wire::{inspect_unknown_pb_skeleton, PbFieldSkeleton};
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::BTreeMap;

pub const MAX_RADAR_CMDS: usize = 64;
pub const MAX_RADAR_FIELDS_PER_OBJ: usize = 32;
pub const MAX_RADAR_DEPTH: usize = 4;
pub const MAX_RADAR_TOTAL_BYTES: usize = 64 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UnknownCmdEntry {
    pub cmd: String,
    pub count: u64,
    pub first_seen_ms: i64,
    pub last_seen_ms: i64,
    pub json_skeleton: Value,
    #[serde(skip_serializing_if = "Vec::is_empty", default)]
    pub pb_skeleton: Vec<PbFieldSkeleton>,
}

#[derive(Debug, Default)]
pub struct UnknownCmdRadar {
    entries: BTreeMap<String, UnknownCmdEntry>,
    approx_bytes: usize,
    overflow_dropped_cmds: u64,
}

impl UnknownCmdRadar {
    pub fn new() -> Self {
        Self::default()
    }

    /// Record an unknown CMD safely; returns `true` if tracked, `false` if dropped due to bounds.
    pub fn record(&mut self, cmd: &str, raw: &Value) -> bool {
        let base_cmd = cmd.split(':').next().unwrap_or(cmd).trim();
        if base_cmd.is_empty() {
            return false;
        }
        let key: String = base_cmd.chars().take(64).collect();
        let now = chrono::Utc::now().timestamp_millis();

        if let Some(existing) = self.entries.get_mut(&key) {
            existing.count = existing.count.saturating_add(1);
            existing.last_seen_ms = now;
            return true;
        }

        if self.entries.len() >= MAX_RADAR_CMDS {
            self.overflow_dropped_cmds = self.overflow_dropped_cmds.saturating_add(1);
            return false;
        }

        let json_skeleton = build_redacted_json_skeleton(raw, 0);
        let pb_skeleton = raw
            .get("data")
            .and_then(|d| d.get("pb"))
            .and_then(|v| v.as_str())
            .or_else(|| raw.get("pb").and_then(|v| v.as_str()))
            .and_then(|b64| base64::engine::general_purpose::STANDARD.decode(b64).ok())
            .map(|bytes| inspect_unknown_pb_skeleton(&bytes, MAX_RADAR_FIELDS_PER_OBJ, 0))
            .unwrap_or_default();

        let entry = UnknownCmdEntry {
            cmd: key.clone(),
            count: 1,
            first_seen_ms: now,
            last_seen_ms: now,
            json_skeleton,
            pb_skeleton,
        };

        let est_size = serde_json::to_vec(&entry)
            .map(|v| v.len())
            .unwrap_or(2048);
        if self.approx_bytes.saturating_add(est_size) > MAX_RADAR_TOTAL_BYTES {
            self.overflow_dropped_cmds = self.overflow_dropped_cmds.saturating_add(1);
            return false;
        }

        self.approx_bytes = self.approx_bytes.saturating_add(est_size);
        self.entries.insert(key, entry);
        true
    }

    pub fn snapshot(&self) -> Vec<UnknownCmdEntry> {
        self.entries.values().cloned().collect()
    }

    pub fn overflow_dropped(&self) -> u64 {
        self.overflow_dropped_cmds
    }

    pub fn approx_bytes(&self) -> usize {
        self.approx_bytes
    }

    pub fn clear(&mut self) {
        self.entries.clear();
        self.approx_bytes = 0;
        self.overflow_dropped_cmds = 0;
    }
}

fn build_redacted_json_skeleton(val: &Value, depth: usize) -> Value {
    match val {
        Value::Null => Value::String("null".into()),
        Value::Bool(_) => Value::String("bool".into()),
        Value::Number(_) => Value::String("num".into()),
        Value::String(_) => Value::String("str".into()),
        Value::Array(arr) => {
            if depth >= MAX_RADAR_DEPTH {
                return Value::String(format!("arr(len={})", arr.len()));
            }
            if let Some(first) = arr.first() {
                Value::Array(vec![build_redacted_json_skeleton(first, depth + 1)])
            } else {
                Value::Array(Vec::new())
            }
        }
        Value::Object(map) => {
            if depth >= MAX_RADAR_DEPTH {
                return Value::String(format!("obj(keys={})", map.len()));
            }
            let mut out = Map::new();
            for (idx, (k, v)) in map.iter().enumerate() {
                if idx >= MAX_RADAR_FIELDS_PER_OBJ {
                    out.insert(
                        "__truncated_keys__".into(),
                        Value::String(format!("+{}", map.len() - MAX_RADAR_FIELDS_PER_OBJ)),
                    );
                    break;
                }
                let safe_key: String = k.chars().take(48).collect();
                out.insert(safe_key, build_redacted_json_skeleton(v, depth + 1));
            }
            Value::Object(out)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn t11_bounds_huge_nested_unknown_cmds_and_strips_all_values() {
        let mut radar = UnknownCmdRadar::new();

        // 1. 1000-field wide object with secret values
        let mut wide = Map::new();
        for i in 0..1000 {
            wide.insert(
                format!("field_{i:04}"),
                Value::String(format!("SECRET_USER_PII_{i}")),
            );
        }
        assert!(radar.record("WIDE_TEST_CMD", &Value::Object(wide)));

        // 2. 20-level deeply nested object
        let mut deep = json!({ "leaf": "PRIVATE_TEXT" });
        for i in 0..20 {
            let mut wrapper = Map::new();
            wrapper.insert(format!("lvl_{i}"), deep);
            deep = Value::Object(wrapper);
        }
        assert!(radar.record("DEEP_TEST_CMD", &deep));

        // 3. Exceed MAX_RADAR_CMDS (64)
        for i in 0..100 {
            radar.record(&format!("BULK_CMD_{i}"), &json!({ "k": "v" }));
        }

        let snap = radar.snapshot();
        assert!(snap.len() <= MAX_RADAR_CMDS);
        assert!(radar.approx_bytes() <= MAX_RADAR_TOTAL_BYTES);
        assert!(radar.overflow_dropped() >= 38);

        let serialized = serde_json::to_string(&snap).unwrap();
        assert!(serialized.len() <= MAX_RADAR_TOTAL_BYTES + 2048);
        assert!(!serialized.contains("SECRET_USER_PII"));
        assert!(!serialized.contains("PRIVATE_TEXT"));
        assert!(serialized.contains("__truncated_keys__"));
    }
}
