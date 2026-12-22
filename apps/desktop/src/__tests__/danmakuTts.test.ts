import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DanmakuTtsQueue,
  MAX_TTS_QUEUE,
  filterLocalVoices,
  formatChatItemForSpeech,
  formatSessionRecapText,
  resolveOfflineVoice,
  type TtsVoiceDescriptor,
} from "../components/danmaku/danmakuTts.ts";
import type { ChatFeedItem, ChatSessionStats } from "../types.ts";

describe("Phase 3 offline local-only TTS engine (T15)", () => {
  it("T15: strictly ignores online cloud voices and selects local zh-CN offline voice", () => {
    const mixedVoices: TtsVoiceDescriptor[] = [
      {
        voiceURI: "Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)",
        name: "Microsoft Xiaoxiao Online (Natural)",
        lang: "zh-CN",
        localService: false,
      },
      {
        voiceURI: "Microsoft David - English (United States)",
        name: "Microsoft David",
        lang: "en-US",
        localService: true,
      },
      {
        voiceURI: "Microsoft Huihui - Chinese (Simplified, PRC)",
        name: "Microsoft Huihui Desktop",
        lang: "zh-CN",
        localService: true,
      },
    ];

    assert.equal(filterLocalVoices(mixedVoices).length, 2);
    const res = resolveOfflineVoice(mixedVoices, "", true);
    assert.equal(res.availability, "ready");
    assert.equal(res.selected?.localService, true);
    assert.equal(res.selected?.name, "Microsoft Huihui Desktop");
  });

  it("T15: degrades clearly to no_chinese_voice offline when only cloud zh + local en exist", () => {
    const offlineNoZh: TtsVoiceDescriptor[] = [
      {
        voiceURI: "Microsoft Xiaoxiao Online (Natural)",
        name: "Microsoft Xiaoxiao Online (Natural)",
        lang: "zh-CN",
        localService: false,
      },
      {
        voiceURI: "Microsoft Zira - English (United States)",
        name: "Microsoft Zira",
        lang: "en-US",
        localService: true,
      },
    ];

    const res = resolveOfflineVoice(offlineNoZh, "", true);
    assert.equal(res.availability, "no_chinese_voice");
    assert.equal(res.selected, null);
    assert.equal(res.localVoices.length, 1);
    assert.ok(res.availabilityDetail.includes("离线中文语音包"));
  });

  it("T15: degrades cleanly to no_local_voices and unsupported when voices or API missing", () => {
    const onlyCloud: TtsVoiceDescriptor[] = [
      {
        voiceURI: "CloudVoice",
        name: "CloudVoice",
        lang: "zh-CN",
        localService: false,
      },
    ];
    assert.equal(resolveOfflineVoice(onlyCloud, "", true).availability, "no_local_voices");
    assert.equal(resolveOfflineVoice([], "", false).availability, "unsupported");
  });

  it("enforces MAX_TTS_QUEUE=5 and guarantees SC/Guard preempt normal chat spam", () => {
    const q = new DanmakuTtsQueue(MAX_TTS_QUEUE);
    for (let i = 1; i <= 7; i += 1) {
      q.enqueue({
        id: `dm-${i}`,
        text: `弹幕 ${i}`,
        priority: 1,
        kind: "danmaku",
        enqueuedAt: i,
      });
    }
    assert.equal(q.length, 5);
    assert.deepEqual(
      q.snapshot().map((e) => e.id),
      ["dm-3", "dm-4", "dm-5", "dm-6", "dm-7"],
    );

    // SuperChat (P3) arrives while queue is full -> evicts oldest P1 ("dm-3") and jumps to front!
    const scRes = q.enqueue({
      id: "sc-1",
      text: "醒目留言",
      priority: 3,
      kind: "super_chat",
      enqueuedAt: 10,
    });
    assert.equal(scRes.accepted, true);
    assert.equal(scRes.evicted?.id, "dm-3");
    assert.equal(q.length, 5);
    assert.equal(q.dequeue()?.id, "sc-1");

    // Fill all 5 slots with P3 SC/Guard -> incoming P1 normal chat MUST be rejected, never evicting P3!
    q.clear();
    for (let i = 1; i <= 5; i += 1) {
      q.enqueue({
        id: `guard-${i}`,
        text: `上舰 ${i}`,
        priority: 3,
        kind: "guard",
        enqueuedAt: i,
      });
    }
    const spamRes = q.enqueue({
      id: "dm-spam",
      text: "普通弹幕",
      priority: 1,
      kind: "danmaku",
      enqueuedAt: 99,
    });
    assert.equal(spamRes.accepted, false);
    assert.equal(q.length, 5);
    assert.equal(q.dequeue()?.id, "guard-1");
  });

  it("formats danmaku/SC/guard/gifts cleanly with Rust monetary single truth and thresholds", () => {
    const dm: ChatFeedItem = {
      id: "dm-1",
      seq: 1,
      room_id: 1,
      timestamp_ms: 1000,
      user: {
        uid: "1",
        name: "听歌小熊",
        guard_level: 0,
        is_admin: false,
        is_anchor: false,
        wealth_level: 0,
      },
      kind: "danmaku",
      text: "太好听了[打call] https://example.com/abc 哈哈哈哈哈哈哈哈",
      is_lottery_danmaku: false,
    };
    const dmSpeech = formatChatItemForSpeech(dm, {
      tts_read_username: true,
      tts_max_chars: 40,
    });
    assert.ok(dmSpeech);
    assert.equal(dmSpeech.priority, 1);
    assert.ok(dmSpeech.text.includes("听歌小熊说："));
    assert.ok(!dmSpeech.text.includes("[打call]"));
    assert.ok(!dmSpeech.text.includes("https://"));

    const freeGift: ChatFeedItem = {
      id: "g-free",
      seq: 2,
      room_id: 1,
      timestamp_ms: 1001,
      user: dm.user,
      kind: "gift",
      gift_id: 1,
      gift_name: "辣条",
      action: "投喂",
      num: 10,
      is_combo_settled: true,
      money: {
        free_coin: 1000,
        currency_status: "free",
        confidence: "verified",
      },
    };
    assert.equal(formatChatItemForSpeech(freeGift, { tts_read_gifts: true }), null);

    const smallPaidGift: ChatFeedItem = {
      ...freeGift,
      id: "g-small",
      gift_name: "灯牌",
      money: {
        confirmed_spend_milli_cny: 100,
        free_coin: 0,
        currency_status: "paid",
        confidence: "verified",
      },
    };
    assert.equal(
      formatChatItemForSpeech(smallPaidGift, {
        tts_read_gifts: true,
        tts_min_gift_milli_cny: 1000,
      }),
      null,
    );

    const sc: ChatFeedItem = {
      id: "sc-9",
      seq: 3,
      room_id: 1,
      timestamp_ms: 1002,
      user: dm.user,
      kind: "super_chat",
      sc_id: 9,
      message: "点一首夜曲",
      price_cny: 50,
      duration_secs: 120,
      start_time_ms: 1002,
      end_time_ms: 121002,
      money: {
        confirmed_spend_milli_cny: 50_000,
        free_coin: 0,
        currency_status: "paid",
        confidence: "verified",
      },
    };
    const scSpeech = formatChatItemForSpeech(sc, {});
    assert.ok(scSpeech);
    assert.equal(scSpeech.priority, 3);
    assert.ok(scSpeech.text.includes("¥50"));
    assert.ok(scSpeech.text.includes("点一首夜曲"));
  });

  it("formats privacy-safe aggregate-only session recap across all 4 monetary tiers", () => {
    const stats: ChatSessionStats = {
      danmaku_count: 420,
      paid_gift_count: 15,
      free_gift_count: 32,
      unknown_currency_gift_count: 1,
      super_chat_count: 3,
      guard_count: 2,
      red_pocket_count: 1,
      enter_count: 180,
      like_click_count: 95,
      confirmed_spend_milli_cny: 326_500,
      estimated_spend_milli_cny: 50_000,
      blind_box_net_profit_milli_cny: 13_000,
      free_coin_total: 4200,
    };
    const recap = formatSessionRecapText(stats, 223344);
    assert.ok(recap.includes("¥326.5"));
    assert.ok(recap.includes("约 ¥50"));
    assert.ok(recap.includes("净赚 ¥13"));
    assert.ok(recap.includes("4200"));
    assert.ok(recap.includes("未知/新币种礼物：1 笔"));
    assert.ok(recap.includes("非主播分成收益"));
  });
});
