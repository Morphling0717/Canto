//! Dynamic online Bilibili gift catalog cache (`roomGiftList`), keyed by `(room_id, area_id)`.
//!
//! Zero hardcoded `gift_id` tables: when Bilibili launches seasonal limited-time gifts or blind
//! boxes, `SEND_GIFT_V2` already carries live icons and prices inline, and this catalog provides
//! a non-blocking fallback for legacy `SEND_GIFT` / `COMBO_SEND` packets lacking inline icons.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::Mutex;

const MAX_CATALOG_ENTRIES: usize = 2_048;
const LAZY_REFRESH_COOLDOWN: Duration = Duration::from_secs(600); // 10 min

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GiftCatalogEntry {
    pub id: u64,
    pub name: String,
    pub price_gold: u64,
    pub coin_type: String,
    pub img_basic: Option<String>,
    pub webp: Option<String>,
    #[serde(default)]
    pub gif: Option<String>,
    #[serde(default)]
    pub effect_id: Option<u64>,
}

#[derive(Default)]
struct CatalogInner {
    entries: HashMap<u64, GiftCatalogEntry>,
    last_refresh: Option<Instant>,
    refresh_in_flight: bool,
}

#[derive(Clone, Default)]
pub struct DynamicGiftCatalog {
    inner: Arc<Mutex<CatalogInner>>,
}

impl DynamicGiftCatalog {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn lookup_icon_sync(&self, gift_id: u64) -> Option<String> {
        let guard = self.inner.try_lock().ok()?;
        let entry = guard.entries.get(&gift_id)?;
        entry.img_basic.clone().or_else(|| entry.webp.clone())
    }

    pub fn lookup_entry_sync(&self, gift_id: u64) -> Option<GiftCatalogEntry> {
        self.inner.try_lock().ok()?.entries.get(&gift_id).cloned()
    }

    pub async fn len(&self) -> usize {
        self.inner.lock().await.entries.len()
    }

    pub async fn is_empty(&self) -> bool {
        self.inner.lock().await.entries.is_empty()
    }

    /// Fetch or refresh the room+area gift catalog asynchronously without ever blocking callers.
    /// Enforces single-flight coalescing and 10-minute cooldown (unless `force` is true on join).
    pub async fn refresh_for_room(
        &self,
        client: &reqwest::Client,
        room_id: u64,
        area_id: u64,
        parent_area_id: u64,
        force: bool,
    ) -> usize {
        {
            let mut g = self.inner.lock().await;
            if g.refresh_in_flight {
                return 0;
            }
            if !force {
                if let Some(last) = g.last_refresh {
                    if last.elapsed() < LAZY_REFRESH_COOLDOWN {
                        return 0;
                    }
                }
            }
            g.refresh_in_flight = true;
        }

        let fetched = fetch_room_gift_list(client, room_id, area_id, parent_area_id).await;
        let mut g = self.inner.lock().await;
        g.refresh_in_flight = false;
        g.last_refresh = Some(Instant::now());

        let count = fetched.len();
        for item in fetched {
            if g.entries.len() >= MAX_CATALOG_ENTRIES && !g.entries.contains_key(&item.id) {
                break;
            }
            g.entries.insert(item.id, item);
        }
        count
    }
}

fn normalize_https(raw: Option<&str>) -> Option<String> {
    crate::emoticon_catalog::normalize_bili_https_url(raw)
}

pub fn parse_room_gift_list_json(val: &serde_json::Value) -> Vec<GiftCatalogEntry> {
    let mut out = Vec::new();
    let buckets = [
        &val["data"]["gift_config"]["base_config"]["list"],
        &val["data"]["gift_config"]["room_config"]["list"],
    ];
    for bucket in buckets {
        let Some(list) = bucket.as_array() else {
            continue;
        };
        for item in list {
            let id = item["id"].as_u64().unwrap_or(0);
            if id == 0 {
                continue;
            }
            let name = item["name"].as_str().unwrap_or_default().to_string();
            let price_gold = item["price"].as_u64().unwrap_or(0);
            let coin_type = item["coin_type"].as_str().unwrap_or_default().to_string();
            let img_basic = normalize_https(item["img_basic"].as_str());
            let webp = normalize_https(item["webp"].as_str());
            let gif = normalize_https(item["gif"].as_str());
            let effect_id = item["effect_id"].as_u64().filter(|&eid| eid > 0);
            out.push(GiftCatalogEntry {
                id,
                name,
                price_gold,
                coin_type,
                img_basic,
                webp,
                gif,
                effect_id,
            });
        }
    }
    out
}

async fn fetch_room_gift_list(
    client: &reqwest::Client,
    room_id: u64,
    area_id: u64,
    parent_area_id: u64,
) -> Vec<GiftCatalogEntry> {
    let url = format!(
        "https://api.live.bilibili.com/xlive/web-room/v1/giftPanel/roomGiftList?platform=pc&room_id={room_id}&area_id={area_id}&area_parent_id={parent_area_id}"
    );
    let req = client
        .get(&url)
        .timeout(Duration::from_secs(6))
        .header("Referer", format!("https://live.bilibili.com/{room_id}"));
    let Ok(resp) = req.send().await else {
        return Vec::new();
    };
    let Ok(json) = resp.json::<serde_json::Value>().await else {
        return Vec::new();
    };
    if json["code"].as_i64() != Some(0) {
        return Vec::new();
    }
    parse_room_gift_list_json(&json)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_room_gift_list_base_and_room_configs() {
        let sample = serde_json::json!({
            "code": 0,
            "data": {
                "gift_config": {
                    "base_config": {
                        "list": [
                            {
                                "id": 31036,
                                "name": "小花花",
                                "price": 100,
                                "coin_type": "gold",
                                "img_basic": "http://s1.hdslb.com/bfs/live/flower.png",
                                "webp": "https://i0.hdslb.com/bfs/live/flower.webp"
                            }
                        ]
                    },
                    "room_config": {
                        "list": [
                            {
                                "id": 34144,
                                "name": "盛典门票",
                                "price": 100,
                                "coin_type": "gold",
                                "img_basic": "https://s1.hdslb.com/bfs/live/event_ticket.png"
                            }
                        ]
                    }
                }
            }
        });
        let items = parse_room_gift_list_json(&sample);
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].id, 31036);
        assert_eq!(
            items[0].img_basic.as_deref(),
            Some("https://s1.hdslb.com/bfs/live/flower.png")
        );
        assert_eq!(items[1].id, 34144);
        assert_eq!(items[1].name, "盛典门票");
    }
}
