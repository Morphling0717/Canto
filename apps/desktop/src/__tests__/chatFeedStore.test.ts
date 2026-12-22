import test from "node:test";
import assert from "node:assert/strict";
import {
  applyChatFeedEvent,
  createInitialChatFeedState,
  EMPTY_SESSION_STATS,
  MAX_CLIENT_CHAT_ITEMS,
} from "../components/danmaku/chatFeedStore";
import {
  formatBlindBoxDetail,
  formatMilliCny,
  formatMonetaryTag,
} from "../components/danmaku/formatMoney";
import { DEFAULT_DANMAKU_CONFIG, type ChatFeedItem } from "../types";

function makeDm(seq: number, id = `dm-${seq}`, text = `弹幕 #${seq}`): ChatFeedItem {
  return {
    id,
    seq,
    room_id: 1001,
    timestamp_ms: 1797924400000 + seq,
    user: { uid: "100001", name: "测试观众", is_admin: false, guard_level: 0 },
    kind: "danmaku",
    text,
  };
}

test("chatFeedStore enforces (room_generation, seq) anti-rollback, upsert, delete_sc, and room switch reset", () => {
  let st = createInitialChatFeedState();

  // Initial Snapshot (gen=1, seq=5)
  st = applyChatFeedEvent(st, {
    type: "snapshot",
    room_generation: 1,
    seq: 5,
    items: [makeDm(5)],
    active_super_chats: [],
    room_state: { room_id: 1001 },
    session_stats: { ...EMPTY_SESSION_STATS, danmaku_count: 1 },
    config: DEFAULT_DANMAKU_CONFIG,
  });
  assert.equal(st.roomGeneration, 1);
  assert.equal(st.lastSeq, 5);
  assert.equal(st.items.length, 1);

  // Stale replay seq <= 5 in same generation MUST be ignored!
  st = applyChatFeedEvent(st, {
    type: "append",
    room_generation: 1,
    seq: 4,
    item: makeDm(4),
    session_stats: { ...EMPTY_SESSION_STATS, danmaku_count: 999 },
  });
  assert.equal(st.items.length, 1);
  assert.equal(st.lastSeq, 5);

  // Upsert updates combo item in place
  st = applyChatFeedEvent(st, {
    type: "append",
    room_generation: 1,
    seq: 6,
    item: {
      id: "combo-c1",
      seq: 6,
      room_id: 1001,
      timestamp_ms: 1797924400006,
      user: { uid: "100002", name: "连击观众", is_admin: false, guard_level: 3 },
      kind: "gift",
      gift_id: 31164,
      gift_name: "灯牌",
      action: "投喂",
      num: 3,
      money: {
        confirmed_spend_milli_cny: 300,
        free_coin: 0,
        currency_status: "paid",
        confidence: "verified",
      },
    },
    session_stats: { ...EMPTY_SESSION_STATS, danmaku_count: 1, paid_gift_count: 1, confirmed_spend_milli_cny: 300 },
  });
  st = applyChatFeedEvent(st, {
    type: "upsert",
    room_generation: 1,
    seq: 7,
    item: {
      id: "combo-c1",
      seq: 7,
      room_id: 1001,
      timestamp_ms: 1797924400007,
      user: { uid: "100002", name: "连击观众", is_admin: false, guard_level: 3 },
      kind: "gift",
      gift_id: 31164,
      gift_name: "灯牌",
      action: "投喂",
      num: 10,
      is_combo_settled: true,
      money: {
        confirmed_spend_milli_cny: 1000,
        free_coin: 0,
        currency_status: "paid",
        confidence: "verified",
      },
    },
    session_stats: { ...EMPTY_SESSION_STATS, danmaku_count: 1, paid_gift_count: 1, confirmed_spend_milli_cny: 1000 },
  });
  assert.equal(st.items.length, 2);
  const combo = st.items[1];
  assert.equal(combo.kind, "gift");
  if (combo.kind === "gift") {
    assert.equal(combo.num, 10);
    assert.equal(combo.is_combo_settled, true);
  }

  // T07: Append SC then delete_sc removes it from both activeSuperChats and items
  st = applyChatFeedEvent(st, {
    type: "append",
    room_generation: 1,
    seq: 8,
    item: {
      id: "sc-777",
      seq: 8,
      room_id: 1001,
      timestamp_ms: 1797924400008,
      user: { uid: "100003", name: "SC老板", is_admin: false, guard_level: 2 },
      kind: "super_chat",
      sc_id: 777,
      message: "测试SC",
      price_cny: 50,
      duration_secs: 120,
      start_time_ms: 1797924400008,
      end_time_ms: 1797924520008,
      money: {
        confirmed_spend_milli_cny: 50000,
        free_coin: 0,
        currency_status: "paid",
        confidence: "verified",
      },
    },
    session_stats: { ...EMPTY_SESSION_STATS, super_chat_count: 1, confirmed_spend_milli_cny: 51000 },
  });
  assert.equal(st.activeSuperChats.length, 1);

  st = applyChatFeedEvent(st, {
    type: "delete_sc",
    room_generation: 1,
    seq: 9,
    sc_ids: [777],
  });
  assert.equal(st.activeSuperChats.length, 0);
  assert.equal(st.items.some((i) => i.id === "sc-777"), false);

  // T10: Room switch (room_generation 1 -> 2) wipes all room 1 state cleanly
  st = applyChatFeedEvent(st, {
    type: "snapshot",
    room_generation: 2,
    seq: 0,
    items: [],
    active_super_chats: [],
    room_state: { room_id: 2002 },
    session_stats: EMPTY_SESSION_STATS,
    config: DEFAULT_DANMAKU_CONFIG,
  });
  assert.equal(st.roomGeneration, 2);
  assert.equal(st.items.length, 0);
  assert.equal(st.roomState.room_id, 2002);

  // Stale room_generation 1 packet arriving late MUST be rejected
  st = applyChatFeedEvent(st, {
    type: "append",
    room_generation: 1,
    seq: 99,
    item: makeDm(99),
    session_stats: EMPTY_SESSION_STATS,
  });
  assert.equal(st.items.length, 0);

  // Display ring cap strictly enforced at 300
  for (let i = 1; i <= 350; i++) {
    st = applyChatFeedEvent(st, {
      type: "append",
      room_generation: 2,
      seq: i,
      item: makeDm(i),
      session_stats: { ...EMPTY_SESSION_STATS, danmaku_count: i },
    });
  }
  assert.equal(st.items.length, MAX_CLIENT_CHAT_ITEMS);
  assert.equal(st.sessionStats.danmaku_count, 350);
});

test("formatMoney strictly separates Confirmed, Estimated, Free, Unknown, Unsupported and BlindBox profit", () => {
  assert.equal(formatMilliCny(0), "¥0");
  assert.equal(formatMilliCny(100), "¥0.1");
  assert.equal(formatMilliCny(25_000), "¥25");
  assert.equal(formatMilliCny(138_500), "¥138.5");
  assert.equal(formatMilliCny(12_340), "¥12.34");
  assert.equal(formatMilliCny(-8_000), "-¥8");

  assert.equal(
    formatMonetaryTag({
      confirmed_spend_milli_cny: 25_000,
      free_coin: 0,
      currency_status: "paid",
      confidence: "verified",
    }).label,
    "¥25",
  );
  assert.equal(
    formatMonetaryTag({
      confirmed_spend_milli_cny: null,
      estimated_spend_milli_cny: 198_000,
      free_coin: 0,
      currency_status: "paid",
      confidence: "estimated",
    }).label,
    "约 ¥198",
  );
  assert.equal(
    formatMonetaryTag({
      free_coin: 500,
      currency_status: "free",
      confidence: "verified",
    }).label,
    "免费",
  );
  assert.equal(
    formatMonetaryTag({
      free_coin: 0,
      currency_status: "unknown",
      confidence: "unknown",
    }).label,
    "未知币种",
  );
  assert.equal(
    formatMonetaryTag({
      free_coin: 0,
      currency_status: "unsupported",
      confidence: "unknown",
    }).label,
    "新币种",
  );

  assert.equal(
    formatBlindBoxDetail({
      config_id: 1,
      original_gift_id: 36371,
      original_gift_name: "璀璨盲盒",
      gift_action: "爆出",
      cost_milli_cny: 25_000,
      unboxed_value_milli_cny: 17_000,
      net_profit_milli_cny: -8_000,
    }),
    "花 ¥25 · 标价 ¥17 · 亏 ¥8",
  );
});
