import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DanmakuTtsQueue,
  MAX_TTS_QUEUE,
  createDanmakuTtsController,
  filterLocalVoices,
  formatChatItemForSpeech,
  formatSessionRecapText,
  resolveOfflineVoice,
  type TtsVoiceDescriptor,
} from "../components/danmaku/danmakuTts.ts";
import type { ChatFeedEvent, ChatFeedItem, ChatSessionStats } from "../types.ts";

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

    // Pure upower / long creator pack / room_* sticker codes must never read raw IDs aloud
    const pureUpowerDm: ChatFeedItem = {
      ...dm,
      id: "dm-upower-pure",
      text: "upower_[夜奏未终动态表情包_摘面具]",
    };
    assert.equal(formatChatItemForSpeech(pureUpowerDm, { tts_read_username: true }), null);

    const pureLongPackDm: ChatFeedItem = {
      ...dm,
      id: "dm-long-pack-pure",
      text: "[UPOWER_1900561793_夜奏未终动态表情包_超级无敌长名字测试]",
    };
    assert.equal(formatChatItemForSpeech(pureLongPackDm, { tts_read_username: true }), null);

    const hybridUpowerDm: ChatFeedItem = {
      ...dm,
      id: "dm-upower-hybrid",
      text: "晚上好呀 upower_[夜奏未终动态表情包_摘面具] room_1900561793_1",
    };
    const hybridSpeech = formatChatItemForSpeech(hybridUpowerDm, { tts_read_username: true });
    assert.ok(hybridSpeech);
    assert.ok(hybridSpeech.text.includes("晚上好呀"));
    assert.ok(!hybridSpeech.text.toLowerCase().includes("upower"));
    assert.ok(!hybridSpeech.text.toLowerCase().includes("room_"));
    assert.ok(!hybridSpeech.text.includes("夜奏未终"));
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

  it("Phase 4 Douyin TTS: suppresses mid-combo tts_announce=false ticks and separates Douyin diamonds in recap", () => {
    const midComboGift: Extract<ChatFeedItem, { kind: "gift" }> = {
      platform: "douyin",
      id: "dy-gift-combo-1",
      seq: 10,
      room_id: 95692948866,
      timestamp_ms: 2000,
      user: {
        platform: "douyin",
        uid: "dy-u1",
        name: "抖音土豪",
        guard_level: 0,
        douyin_vip: "yearly",
        is_admin: false,
      },
      kind: "gift",
      gift_id: 9001,
      gift_name: "抖音一号",
      action: "送出",
      num: 2,
      batch_combo_id: "dy:combo:1",
      is_combo_settled: false,
      tts_announce: false,
      money: {
        confirmed_spend_milli_cny: null,
        estimated_spend_milli_cny: 200_000,
        free_coin: 0,
        currency_status: "paid",
        confidence: "estimated",
        raw_unit: "diamond",
        raw_amount: 2000,
        pricing_rule: "douyin_diamond_ref_v1",
      },
    };
    assert.equal(
      formatChatItemForSpeech(midComboGift, { tts_read_gifts: true, tts_min_gift_milli_cny: 1000 }),
      null,
    );

    const settledGift: Extract<ChatFeedItem, { kind: "gift" }> = {
      ...midComboGift,
      num: 3,
      is_combo_settled: true,
      tts_announce: true,
      money: {
        ...midComboGift.money,
        estimated_spend_milli_cny: 300_000,
        raw_amount: 3000,
      },
    };
    const spoken = formatChatItemForSpeech(settledGift, {
      tts_read_gifts: true,
      tts_min_gift_milli_cny: 1000,
    });
    assert.ok(spoken);
    assert.ok(spoken.text.includes("抖音土豪"));
    assert.ok(spoken.text.includes("3个抖音一号"));

    const dualStats: ChatSessionStats = {
      danmaku_count: 50,
      paid_gift_count: 2,
      free_gift_count: 0,
      unknown_currency_gift_count: 0,
      super_chat_count: 0,
      guard_count: 0,
      red_pocket_count: 0,
      enter_count: 10,
      like_click_count: 5,
      confirmed_spend_milli_cny: 138_000,
      estimated_spend_milli_cny: 300_000,
      blind_box_net_profit_milli_cny: 0,
      free_coin_total: 0,
      bilibili_confirmed_milli_cny: 138_000,
      douyin_diamonds_total: 3000,
      douyin_estimated_ref_milli_cny: 300_000,
    };
    const recap = formatSessionRecapText(dualStats, 223344);
    assert.ok(recap.includes("¥138"));
    assert.ok(recap.includes("3000 钻"));
    assert.ok(recap.includes("约 ¥300"));
    assert.ok(recap.includes("平台参考估值，非主播分成收益"));
  });
});

interface MockUtterance {
  text: string;
  voice: SpeechSynthesisVoice | null;
  lang: string;
  rate: number;
  volume: number;
  onend: (() => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
}

function createMockTtsHarness() {
  const spoken: MockUtterance[] = [];
  let cancelCount = 0;
  let nextTimerId = 1;
  const timers = new Map<number, { cb: () => void; ms: number; cleared: boolean }>();

  const localZhVoice = {
    voiceURI: "Microsoft Huihui Desktop",
    name: "Microsoft Huihui Desktop",
    lang: "zh-CN",
    localService: true,
    default: true,
  } as SpeechSynthesisVoice;

  const mockSynth = {
    getVoices: () => [localZhVoice],
    speak: (u: SpeechSynthesisUtterance) => {
      spoken.push(u as unknown as MockUtterance);
    },
    cancel: () => {
      cancelCount += 1;
    },
    addEventListener: () => {},
  } as unknown as SpeechSynthesis;

  const controller = createDanmakuTtsController({
    getSynth: () => mockSynth,
    createUtterance: (text) =>
      ({
        text,
        voice: null,
        lang: "",
        rate: 1,
        volume: 1,
        onend: null,
        onerror: null,
      }) as unknown as SpeechSynthesisUtterance,
    setTimeoutFn: (cb, ms) => {
      const id = nextTimerId++;
      timers.set(id, { cb, ms, cleared: false });
      return id;
    },
    clearTimeoutFn: (id) => {
      const entry = timers.get(id);
      if (entry) entry.cleared = true;
    },
    disableWs: true,
  });

  controller.syncConfig({ tts_enabled: true, tts_read_danmaku: true, tts_read_username: false }, 29580);

  const makeDm = (id: string, roomId: number, seq: number, text: string): ChatFeedItem => ({
    id,
    seq,
    room_id: roomId,
    timestamp_ms: 10_000 + seq,
    user: {
      uid: `u-${seq}`,
      name: `观众${seq}`,
      guard_level: 0,
      is_admin: false,
      is_anchor: false,
    },
    kind: "danmaku",
    text,
    is_lottery_danmaku: false,
  });

  const emptyStats: ChatSessionStats = {
    danmaku_count: 0,
    paid_gift_count: 0,
    free_gift_count: 0,
    unknown_currency_gift_count: 0,
    super_chat_count: 0,
    guard_count: 0,
    red_pocket_count: 0,
    enter_count: 0,
    like_click_count: 0,
    confirmed_spend_milli_cny: 0,
    estimated_spend_milli_cny: 0,
    blind_box_net_profit_milli_cny: 0,
    free_coin_total: 0,
  };

  const makeSnap = (roomId: number, gen: number, seq: number): ChatFeedEvent => ({
    type: "snapshot",
    room_generation: gen,
    seq,
    items: [],
    active_super_chats: [],
    room_state: {
      room_id: roomId,
      room_generation: gen,
      connected: true,
      connection_state: "connected",
    } as never,
    session_stats: emptyStats,
    config: {} as never,
  });

  const makeAppend = (
    gen: number,
    seq: number,
    id: string,
    roomId: number,
    text: string,
  ): ChatFeedEvent => ({
    type: "append",
    room_generation: gen,
    seq,
    item: makeDm(id, roomId, seq, text),
    session_stats: emptyStats,
  });

  return {
    controller,
    spoken,
    timers,
    getCancelCount: () => cancelCount,
    makeDm,
    makeSnap,
    makeAppend,
    runAllPendingTimers: () => {
      for (const [id, t] of [...timers.entries()]) {
        if (!t.cleared) {
          t.cleared = true;
          timers.delete(id);
          t.cb();
        }
      }
    },
    forceInvokeTimer: (id: number) => {
      const t = timers.get(id);
      if (t) t.cb();
    },
  };
}

describe("Phase 0 TTS room-switch stale-queue & utteranceEpoch isolation", () => {
  it("1. initial snapshot arms generation without spuriously canceling speech", () => {
    const h = createMockTtsHarness();
    h.controller.handleChatEvent(h.makeSnap(100, 1, 50));
    assert.equal(h.getCancelCount(), 0);
    assert.equal(h.controller.getSnapshot().speaking, null);
    assert.equal(h.controller.getSnapshot().queue.length, 0);
  });

  it("2. switching from Room A to Room B clears Room A pending queue and cancels active speech", () => {
    const h = createMockTtsHarness();
    h.controller.handleChatEvent(h.makeSnap(100, 1, 10));
    h.controller.handleChatEvent(h.makeAppend(1, 11, "a-1", 100, "房间A第一条"));
    h.controller.handleChatEvent(h.makeAppend(1, 12, "a-2", 100, "房间A第二条"));
    h.controller.handleChatEvent(h.makeAppend(1, 13, "a-3", 100, "房间A第三条"));

    assert.equal(h.controller.getSnapshot().speaking?.text, "房间A第一条");
    assert.equal(h.controller.getSnapshot().queue.length, 2);

    // Switch to Room B (room_generation 2)
    h.controller.handleChatEvent(h.makeSnap(200, 2, 1));
    assert.equal(h.getCancelCount(), 1);
    assert.equal(h.controller.getSnapshot().speaking, null);
    assert.equal(h.controller.getSnapshot().queue.length, 0);
  });

  it("3. late Room A onend / onerror callbacks after switching to Room B are ignored by utteranceEpoch", () => {
    const h = createMockTtsHarness();
    h.controller.handleChatEvent(h.makeSnap(100, 1, 1));
    h.controller.handleChatEvent(h.makeAppend(1, 2, "a-1", 100, "旧房间正在读"));
    const roomAUtter = h.spoken[0];
    assert.ok(roomAUtter);

    // Switch to Room B and immediately speak a Room B message
    h.controller.handleChatEvent(h.makeSnap(200, 2, 1));
    h.controller.handleChatEvent(h.makeAppend(2, 2, "b-1", 200, "新房间首条"));
    h.controller.handleChatEvent(h.makeAppend(2, 3, "b-2", 200, "新房间排队中"));

    // Fire delayed Room A canceled error and late onend — MUST NOT touch Room B state or spokenCount!
    roomAUtter.onerror?.({ error: "canceled" });
    roomAUtter.onend?.();

    const snap = h.controller.getSnapshot();
    assert.equal(snap.speaking?.text, "新房间首条");
    assert.equal(snap.queue.length, 1);
    assert.equal(snap.queue[0].text, "新房间排队中");
    assert.equal(snap.spokenCount, 0);
    assert.equal(snap.lastError, null);
  });

  it("4. stale Room A watchdog callback firing after switch cannot cancel or pollute Room B", () => {
    const h = createMockTtsHarness();
    h.controller.handleChatEvent(h.makeSnap(100, 1, 1));
    h.controller.handleChatEvent(h.makeAppend(1, 2, "a-1", 100, "旧房间消息"));
    const roomAWatchdogId = [...h.timers.keys()][0];
    assert.ok(roomAWatchdogId !== undefined);

    // Switch to Room B and start speaking Room B
    h.controller.handleChatEvent(h.makeSnap(200, 2, 1));
    const cancelsAfterSwitch = h.getCancelCount();
    h.controller.handleChatEvent(h.makeAppend(2, 2, "b-1", 200, "新房间正常播报"));

    // Even if the stale Room A watchdog callback somehow fires late, epoch guard blocks it completely
    h.forceInvokeTimer(roomAWatchdogId);
    assert.equal(h.getCancelCount(), cancelsAfterSwitch);
    assert.equal(h.controller.getSnapshot().speaking?.text, "新房间正常播报");
  });

  it("5. rapid A -> B -> C room switches invalidate all prior rooms and speak only Room C", () => {
    const h = createMockTtsHarness();
    h.controller.handleChatEvent(h.makeSnap(100, 1, 1));
    h.controller.handleChatEvent(h.makeAppend(1, 2, "a-1", 100, "房间A消息"));
    const utterA = h.spoken[0];

    h.controller.handleChatEvent(h.makeSnap(200, 2, 1));
    h.controller.handleChatEvent(h.makeAppend(2, 2, "b-1", 200, "房间B消息"));
    const utterB = h.spoken[1];

    h.controller.handleChatEvent(h.makeSnap(300, 3, 1));
    h.controller.handleChatEvent(h.makeAppend(3, 2, "c-1", 300, "房间C最终消息"));

    // Late callbacks from both A and B arrive out of order
    utterA.onend?.();
    utterB.onerror?.({ error: "interrupted" });
    // Old generation append arrives late
    h.controller.handleChatEvent(h.makeAppend(2, 99, "b-late", 200, "房间B迟到包"));

    const snap = h.controller.getSnapshot();
    assert.equal(snap.speaking?.text, "房间C最终消息");
    assert.equal(snap.queue.length, 0);
    assert.equal(snap.spokenCount, 0);

    // Completing Room C increments spokenCount cleanly
    h.spoken[2].onend?.();
    assert.equal(h.controller.getSnapshot().spokenCount, 1);
    assert.equal(h.controller.getSnapshot().speaking, null);
  });

  it("6. same-generation resync snapshot preserves active speech & queue, and Room B drains normally", () => {
    const h = createMockTtsHarness();
    h.controller.handleChatEvent(h.makeSnap(200, 5, 10));
    h.controller.handleChatEvent(h.makeAppend(5, 11, "b-1", 200, "第一句"));
    h.controller.handleChatEvent(h.makeAppend(5, 12, "b-2", 200, "第二句"));

    // Same generation snapshot MUST NOT drop current speech or queued items
    h.controller.handleChatEvent(h.makeSnap(200, 5, 12));
    assert.equal(h.getCancelCount(), 0);
    assert.equal(h.controller.getSnapshot().speaking?.text, "第一句");
    assert.equal(h.controller.getSnapshot().queue.length, 1);

    // Finish first utterance and advance pump timer -> second utterance starts cleanly
    h.spoken[0].onend?.();
    h.runAllPendingTimers();
    assert.equal(h.controller.getSnapshot().spokenCount, 1);
    assert.equal(h.controller.getSnapshot().speaking?.text, "第二句");
    h.spoken[1].onend?.();
    assert.equal(h.controller.getSnapshot().spokenCount, 2);
    assert.equal(h.controller.getSnapshot().speaking, null);
  });
});
