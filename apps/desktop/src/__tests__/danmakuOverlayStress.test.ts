import test from "node:test";
import assert from "node:assert/strict";
import {
  applyChatFeedEvent,
  createInitialChatFeedState,
  MAX_CLIENT_CHAT_ITEMS,
} from "../components/danmaku/chatFeedStore";
import {
  buildDemoActiveSuperChats,
  DANMAKU_SKINS,
  DEMO_DANMAKU_ITEMS,
  normalizeDanmakuSkin,
} from "../components/danmaku/danmakuSkins";
import { formatBlindBoxDetail, formatMonetaryTag } from "../components/danmaku/formatMoney";
import {
  DEFAULT_DANMAKU_CONFIG,
  DEFAULT_SPOUT_CONFIG,
  resolveCompositeLayout,
  resolveCompositePlaneAssignments,
  resolveDanmakuConfig,
  resolveSpoutConfig,
  type ChatFeedEvent,
} from "../types";

test("Phase 2 exposes all 5 original Canto skins with safe normalization fallback & demo blindbox", () => {
  assert.deepEqual(
    DANMAKU_SKINS.map((s) => s.id),
    ["theater", "bubble", "minimal", "vtuber_pastel", "compact_ticker"],
  );
  for (const sk of DANMAKU_SKINS) {
    assert.equal(normalizeDanmakuSkin(sk.id), sk.id);
  }
  assert.equal(normalizeDanmakuSkin("unknown_skin"), "theater");
  assert.equal(normalizeDanmakuSkin(null), "theater");
  assert.ok(DEMO_DANMAKU_ITEMS.length >= 7);
  assert.equal(buildDemoActiveSuperChats().length, 1);

  const blindDemo = DEMO_DANMAKU_ITEMS.find(
    (it) => it.kind === "gift" && Boolean(it.blind_gift),
  );
  assert.ok(blindDemo && blindDemo.kind === "gift" && blindDemo.blind_gift);
  assert.equal(
    formatBlindBoxDetail(blindDemo.blind_gift),
    "花 ¥15 · 标价 ¥28 · 赚 ¥13",
  );
  assert.equal(formatMonetaryTag(blindDemo.money).label, "¥15");
});

test("Legacy SpoutConfig & DanmakuAssistantConfig without Phase 2 fields resolve safely", () => {
  const legacySpout = resolveSpoutConfig({
    master_enabled: true,
    composite_options: {
      include_effect: true,
      include_board: true,
      include_lyrics: true,
      include_spectrum: true,
      include_video: true,
      board_corner: "top_right",
      board_scale: 0.85,
    },
  });
  assert.equal(legacySpout.danmaku.sender_name, "Canto - Danmaku");
  assert.equal(legacySpout.danmaku.width, 960);
  assert.equal(legacySpout.danmaku.height, 1440);
  assert.equal(legacySpout.danmaku.enabled, false);
  assert.equal(legacySpout.composite_options.include_danmaku, false);
  assert.equal(
    resolveCompositePlaneAssignments(legacySpout.composite_options).danmaku,
    "front",
  );

  const { layout } = resolveCompositeLayout(legacySpout.composite_options, 1920, 1080);
  assert.ok(layout.danmaku.z_index >= 20);
  assert.equal(DEFAULT_SPOUT_CONFIG.danmaku.sender_name, "Canto - Danmaku");

  const dm = resolveDanmakuConfig({ skin: "vtuber_pastel", spout_static_stickers: true });
  assert.equal(dm.skin, "vtuber_pastel");
  assert.equal(dm.overlay_width, 480);
  assert.equal(dm.overlay_height, 720);
  assert.equal(dm.spout_static_stickers, true);
  assert.equal(dm.spout_freeze_stickers, false);
  assert.equal(DEFAULT_DANMAKU_CONFIG.overlay_max_items, 24);
});

test("High-frequency rich-text burst (360 events at 30 msg/s × 12s) stays strictly bounded and fast", () => {
  let state = createInitialChatFeedState();
  const t0 = performance.now();

  for (let seq = 1; seq <= 360; seq++) {
    const ev: ChatFeedEvent = {
      type: "append",
      room_generation: 1,
      seq,
      item: {
        kind: "danmaku",
        id: `stress-${seq}`,
        seq,
        room_id: 0,
        timestamp_ms: 1766400000000 + seq * 33,
        user: {
          uid: String(50000 + (seq % 40)),
          name: `压测观众_${seq % 40}`,
          avatar_url: `https://i0.hdslb.com/bfs/face/mock_${seq % 40}.jpg`,
          is_admin: seq % 15 === 0,
          is_anchor: false,
          guard_level: seq % 10 === 0 ? 3 : 0,
          medal: { name: "萤火牌", level: (seq % 28) + 1, is_lighted: true },
        },
        text: `[赞] 第 ${seq} 条高频富文本弹幕 [热词系列_好听] 88888888`,
        emots: [
          {
            token: "[赞]",
            url: "https://i0.hdslb.com/bfs/emote/mock_zan.png",
            width: 24,
            height: 24,
          },
          {
            token: "[热词系列_好听]",
            url: "https://i0.hdslb.com/bfs/emote/mock_haoting.png",
            width: 48,
            height: 48,
          },
        ],
        is_lottery_danmaku: false,
      },
      session_stats: {
        ...state.sessionStats,
        danmaku_count: seq,
      },
    };
    state = applyChatFeedEvent(state, ev);
  }

  const elapsedMs = performance.now() - t0;
  assert.equal(state.items.length, MAX_CLIENT_CHAT_ITEMS);
  assert.equal(state.lastSeq, 360);
  assert.ok(elapsedMs < 250, `Expected <250ms, took ${elapsedMs.toFixed(1)}ms`);
});
