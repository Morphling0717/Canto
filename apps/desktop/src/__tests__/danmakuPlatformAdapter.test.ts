import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  getPriorityBadge,
  type ActiveSuperChat,
  type ChatFeedItem,
} from "../types.ts";
import { resolveDanmakuVisualConfig } from "../components/theme/cantoThemeSuites.ts";
import {
  adaptChatFeedItem,
  adaptMonetarySummary,
  adaptPinnedSuperChats,
  adaptRoomRuntimeMeta,
  adaptRuntimeSettings,
} from "../components/danmaku/platform/danmakuPresentationAdapter.ts";
import { formatMonetaryTag } from "../components/danmaku/formatMoney.ts";
import {
  AUTHORITATIVE_EVENT_KINDS,
  deriveVisualEmphasisHint,
  formatRoomOnlineLabel,
  getIdentityPrivilegeDisplay,
  hasAccompanyingTextWithSticker,
} from "../components/danmaku/platform/eventContract.ts";
import { nocturneManifest } from "../components/danmaku/platform/themes/nocturne/manifest.ts";
import { morphoManifest } from "../components/danmaku/platform/themes/morpho/manifest.ts";
import { velvetLaceManifest } from "../components/danmaku/platform/themes/velvet_lace/manifest.ts";
import { astralManifest } from "../components/danmaku/platform/themes/astral/manifest.ts";
import { sakuraManifest } from "../components/danmaku/platform/themes/sakura/manifest.ts";
import { cyberManifest } from "../components/danmaku/platform/themes/cyber/manifest.ts";
import { playbillManifest } from "../components/danmaku/platform/themes/playbill/manifest.ts";
import { pastelManifest } from "../components/danmaku/platform/themes/pastel/manifest.ts";
import { simpleManifest } from "../components/danmaku/platform/themes/simple/manifest.ts";
import {
  COUTURE_SUITE_THEME_IDS,
  isCoutureSuiteTheme,
} from "../components/lyrics/platform/lyricsThemeContract.ts";

describe("Phase 1 DanmakuPresentationAdapter & Theme Manifests", () => {
  it("preserves orthogonal compound user identities (owner + moderator + guard + medal) without flattening", () => {
    const item: ChatFeedItem = {
      id: "dm-compound-1",
      seq: 10,
      room_id: 1001,
      timestamp_ms: 1_700_000_000_000,
      kind: "danmaku",
      text: "复合身份与 [赞] 表情测试",
      emots: [{ token: "[赞]", url: "https://i0.hdslb.com/bfs/emote/zan.png", width: 48, height: 48, is_dynamic: false }],
      reply_uname: "星夜听歌人",
      user: {
        uid: "777",
        name: "月蚀房管舰长",
        is_anchor: true,
        is_admin: true,
        guard_level: 3,
        wealth_level: 42,
        avatar_url: "https://i0.hdslb.com/bfs/face/test.jpg",
        medal: { name: "萤火牌", level: 24, is_lighted: true, is_current_room: true },
      },
    };

    const adapted = adaptChatFeedItem(item, 2, 29580);
    if (adapted.kind !== "chat") {
      throw new Error(`expected chat, got ${adapted.kind}`);
    }
    assert.deepEqual(adapted.user.platformRoles, ["owner", "moderator"]);
    assert.equal(adapted.user.guardLevel, 3);
    assert.equal(adapted.user.wealthLevel, 42);
    assert.equal(adapted.user.fanMedal?.name, "萤火牌");
    assert.equal(adapted.user.fanMedal?.isCurrentRoom, true);
    assert.equal(adapted.replyTo?.userName, "星夜听歌人");
    assert.equal(adapted.segments.length, 3);
    assert.equal(adapted.segments[1].type, "emot");
    assert.ok(adapted.user.avatarUrl?.includes("/proxy/image?url="));
    assert.equal(deriveVisualEmphasisHint(adapted.user, true), "captain");
  });

  it("maps all 5 monetary trust statuses truthfully without frontend unit conversion", () => {
    const confirmed = adaptMonetarySummary({
      confirmed_spend_milli_cny: 50_000,
      free_coin: 0,
      currency_status: "paid",
      confidence: "verified",
    });
    assert.equal(confirmed.status, "confirmed");
    assert.equal(confirmed.displayText, "¥50");

    const estimated = adaptMonetarySummary({
      estimated_spend_milli_cny: 50_000,
      free_coin: 0,
      currency_status: "paid",
      confidence: "estimated",
    });
    assert.equal(estimated.status, "estimated");
    assert.equal(estimated.displayText, "约 ¥50");

    const free = adaptMonetarySummary({
      free_coin: 100,
      currency_status: "free",
      confidence: "verified",
    });
    assert.equal(free.status, "free");
    assert.equal(free.displayText, "免费");

    const unsupported = adaptMonetarySummary({
      free_coin: 0,
      currency_status: "unsupported",
      confidence: "unknown",
    });
    assert.equal(unsupported.status, "unsupported");
    assert.equal(unsupported.displayText, "新币种");

    const unknown = adaptMonetarySummary({
      free_coin: 0,
      currency_status: "unknown",
      confidence: "unknown",
    });
    assert.equal(unknown.status, "unknown");
    assert.equal(unknown.displayText, "未知币种");
  });

  it("separates blind_box from regular gift and gates ledger on backend capability", () => {
    const blindItem: ChatFeedItem = {
      id: "g-blind-1",
      seq: 20,
      room_id: 1001,
      timestamp_ms: 1_700_000_001_000,
      kind: "gift",
      gift_id: 31036,
      gift_name: "璀璨星钻",
      action: "投喂",
      num: 1,
      money: {
        confirmed_spend_milli_cny: 15_000,
        listed_value_milli_cny: 28_000,
        free_coin: 0,
        currency_status: "paid",
        confidence: "verified",
      },
      blind_gift: {
        config_id: 9,
        original_gift_id: 31000,
        original_gift_name: "心动盲盒",
        gift_action: "爆出",
        cost_milli_cny: 15_000,
        unboxed_value_milli_cny: 28_000,
        net_profit_milli_cny: 13_000,
      },
      user: { uid: "1", name: "手气王", is_admin: false, guard_level: 0 },
    };

    const adapted = adaptChatFeedItem(blindItem, 1, 29580);
    if (adapted.kind !== "blind_box") {
      throw new Error(`expected blind_box, got ${adapted.kind}`);
    }
    assert.equal(adapted.boxName, "心动盲盒");
    assert.equal(adapted.revealedGiftName, "璀璨星钻");
    assert.equal(adapted.sourceCapabilities.hasBlindLedger, true);
    assert.equal(adapted.ledger?.netProfitText, "赚 ¥13");
  });

  it("adapts active SCs sorted by spend and filters expired entries cleanly", () => {
    const now = 1_700_000_050_000;
    const scs: ActiveSuperChat[] = [
      {
        sc_id: 1,
        item_id: "sc-1",
        room_id: 1,
        user: { uid: "1", name: "A", is_admin: false, guard_level: 0 },
        message: "¥50",
        price_cny: 50,
        duration_secs: 120,
        start_time_ms: now - 20_000,
        end_time_ms: now + 100_000,
        money: { confirmed_spend_milli_cny: 50_000, free_coin: 0, currency_status: "paid", confidence: "verified" },
      },
      {
        sc_id: 2,
        item_id: "sc-2",
        room_id: 1,
        user: { uid: "2", name: "B", is_admin: false, guard_level: 1 },
        message: "¥100",
        price_cny: 100,
        duration_secs: 300,
        start_time_ms: now - 10_000,
        end_time_ms: now + 290_000,
        money: { confirmed_spend_milli_cny: 100_000, free_coin: 0, currency_status: "paid", confidence: "verified" },
      },
      {
        sc_id: 3,
        item_id: "sc-expired",
        room_id: 1,
        user: { uid: "3", name: "C", is_admin: false, guard_level: 0 },
        message: "expired",
        price_cny: 30,
        duration_secs: 60,
        start_time_ms: now - 70_000,
        end_time_ms: now - 10_000,
        money: { confirmed_spend_milli_cny: 30_000, free_coin: 0, currency_status: "paid", confidence: "verified" },
      },
    ];

    const pinned = adaptPinnedSuperChats(scs, 29580, now);
    assert.equal(pinned.length, 2);
    assert.equal(pinned[0].scId, 2);
    assert.equal(pinned[1].scId, 1);
  });

  it("maps bubble width, alignment, and theme variant config cleanly and validates production manifests", () => {
    const resolved = resolveDanmakuVisualConfig({
      theme: "morpho",
      overlay_layout: "signature",
      theme_variant: "open_sky",
      bubble_width_mode: "custom",
      bubble_width_pct: 78,
      message_align: "right",
    });
    const rt = adaptRuntimeSettings(resolved, false, true);
    assert.equal(rt.variantId, "open_sky");
    assert.equal(rt.bubbleWidthMode, "custom");
    assert.equal(rt.bubbleWidthPct, 78);
    assert.equal(rt.messageAlign, "right");

    assert.equal(nocturneManifest.supportedSettings.avatarToggle, true);
    assert.equal(morphoManifest.supportedSettings.avatarToggle, false);
    assert.equal(morphoManifest.variants?.length, 2);
    assert.equal(velvetLaceManifest.supportedSettings.avatarToggle, true);
    assert.equal(velvetLaceManifest.variants?.length, 2);
    assert.equal(astralManifest.supportedSettings.avatarToggle, false);
    assert.equal(astralManifest.variants?.length, 2);
    assert.equal(sakuraManifest.supportedSettings.avatarToggle, true);
    assert.equal(sakuraManifest.variants?.length, 2);
    assert.equal(cyberManifest.supportedSettings.avatarToggle, true);
    assert.equal(cyberManifest.variants?.length, 2);
    assert.equal(playbillManifest.supportedSettings.avatarToggle, true);
    assert.equal(playbillManifest.variants?.length, 2);
    assert.equal(pastelManifest.supportedSettings.avatarToggle, true);
    assert.equal(pastelManifest.variants?.length, 2);

    for (const manifest of [
      nocturneManifest,
      morphoManifest,
      velvetLaceManifest,
      astralManifest,
      sakuraManifest,
      cyberManifest,
      playbillManifest,
      pastelManifest,
    ]) {
      assert.equal(manifest.capabilities.supportedEvents.length, AUTHORITATIVE_EVENT_KINDS.length);
      const assets = [
        ...(manifest.assets.frames ?? []),
        ...(manifest.assets.ornaments ?? []),
        ...(manifest.assets.badges ?? []),
        ...(manifest.assets.icons ?? []),
      ];
      assert.ok(assets.length > 0);
      for (const rel of assets) {
        assert.ok(
          rel.startsWith("./danmaku-assets/") && (rel.endsWith(".png") || rel.endsWith(".svg")),
          `Invalid production asset path: ${rel}`,
        );
      }
    }

    // Verify all 10 unified built-in Theme Suite IDs match across Danmaku, Board & Lyrics
    assert.equal(simpleManifest.supportedSettings.avatarToggle, true);
    assert.equal(simpleManifest.capabilities.supportedEvents.length, AUTHORITATIVE_EVENT_KINDS.length);
    assert.equal(COUTURE_SUITE_THEME_IDS.length, 10);
    for (const id of COUTURE_SUITE_THEME_IDS) {
      assert.equal(isCoutureSuiteTheme(id), true);
    }
    assert.equal(isCoutureSuiteTheme("prism"), true);
    assert.equal(isCoutureSuiteTheme("simple"), true);
    assert.equal(isCoutureSuiteTheme("firefly"), false);
  });

  it("switches dual-URL animated/static stickers instantaneously with static fallbackUrl and resolves /custom-emotes/", () => {
    const item: ChatFeedItem = {
      kind: "danmaku",
      id: "dm-yezhou",
      seq: 27,
      room_id: 1900561793,
      timestamp_ms: 1_798_100_000_000,
      user: { uid: "1", name: "即八幽默黑", is_anchor: false, is_admin: false, guard_level: 0 },
      text: "[夜奏未终动态表情包_摘面具]",
      sticker: {
        token: "upower_[夜奏未终动态表情包_摘面具]",
        url: "https://i0.hdslb.com/bfs/emote/c23fc1a44a0144f082fe8ca306883b9f7309072e.webp",
        animated_url: "https://i0.hdslb.com/bfs/emote/c23fc1a44a0144f082fe8ca306883b9f7309072e.webp",
        static_url: "https://i0.hdslb.com/bfs/emote/e2ebe7015a12b831da99b55f7ff762ae0fc81eb7.png",
        width: 0,
        height: 0,
        is_dynamic: true,
      },
      emots: [],
      is_lottery_danmaku: false,
    };

    const animEv = adaptChatFeedItem(item, 1, 29580, true);
    if (animEv.kind !== "chat") throw new Error("expected chat event");
    assert.equal(animEv.sticker?.isDynamic, true);
    assert.ok(animEv.sticker?.url.includes("c23fc1a44a0144f082fe8ca306883b9f7309072e.webp"));
    assert.ok(animEv.sticker?.fallbackUrl?.includes("e2ebe7015a12b831da99b55f7ff762ae0fc81eb7.png"));

    const staticEv = adaptChatFeedItem(item, 1, 29580, false);
    if (staticEv.kind !== "chat") throw new Error("expected chat event");
    assert.equal(staticEv.sticker?.isDynamic, false);
    assert.ok(staticEv.sticker?.url.includes("e2ebe7015a12b831da99b55f7ff762ae0fc81eb7.png"));

    const customItem: ChatFeedItem = {
      ...item,
      id: "dm-custom-room",
      sticker: {
        token: "room_1900561793_01",
        url: "/custom-emotes/%E4%B8%BB%E6%92%AD%E8%B4%B4%E8%B4%B4.webp",
        animated_url: "/custom-emotes/%E4%B8%BB%E6%92%AD%E8%B4%B4%E8%B4%B4.webp",
        static_url: "https://i0.hdslb.com/bfs/live/static_room.png",
        is_dynamic: true,
      },
    };
    const customEv = adaptChatFeedItem(customItem, 1, 29580, true);
    if (customEv.kind !== "chat") throw new Error("expected chat event");
    assert.equal(
      customEv.sticker?.url,
      "http://127.0.0.1:29580/custom-emotes/%E4%B8%BB%E6%92%AD%E8%B4%B4%E8%B4%B4.webp",
    );
    assert.equal(customEv.sticker?.isDynamic, true);
  });

  it("Phase 4 Douyin native identity: never shows fake Bilibili guard labels, formats diamonds as estimated, and renders dual-platform online sum", () => {
    const dyYearlyItem: ChatFeedItem = {
      platform: "douyin",
      id: "dy-vip-1",
      seq: 31,
      room_id: 95692948866,
      timestamp_ms: 1_798_120_000_000,
      kind: "danmaku",
      text: "点歌 夜に駆ける",
      user: {
        platform: "douyin",
        uid: "sec_uid_dy_1",
        name: "星河听友",
        guard_level: 2, // Even if corrupted, adapter MUST clamp Douyin guardLevel to 0!
        douyin_vip: "yearly",
        wealth_level: 36,
        is_admin: false,
        is_anchor: false,
        medal: { name: "星河灯牌", level: 18, is_lighted: true, is_current_room: true },
      },
    };

    const adapted = adaptChatFeedItem(dyYearlyItem, 1, 29580);
    if (adapted.kind !== "chat") throw new Error("expected chat");
    assert.equal(adapted.platform, "douyin");
    assert.equal(adapted.user.platform, "douyin");
    assert.equal(adapted.user.guardLevel, 0);
    assert.equal(adapted.user.douyinVip, "yearly");
    assert.equal(deriveVisualEmphasisHint(adapted.user, true, true), "admiral");
    const priv = getIdentityPrivilegeDisplay(adapted.user);
    assert.equal(priv?.kind, "douyin_vip");
    assert.equal(priv?.label, "V年 会员");

    // Song board priority badge must show "V年 会员优先"/"V年" & "V 会员优先"/"V 会员" on Douyin, NEVER "提督" / "舰长"!
    const yearlyBoardBadge = getPriorityBadge("admiral", null, dyYearlyItem.user);
    assert.equal(yearlyBoardBadge?.label, "V年 会员优先");
    assert.equal(yearlyBoardBadge?.shortLabel, "V年");
    const monthlyBoardBadge = getPriorityBadge("captain", null, {
      ...dyYearlyItem.user!,
      douyin_vip: "monthly",
    });
    assert.equal(monthlyBoardBadge?.label, "V 会员优先");
    assert.equal(monthlyBoardBadge?.shortLabel, "V 会员");
    const biliAdmiralBadge = getPriorityBadge("admiral", null, {
      platform: "bilibili",
      douyin_vip: null,
    });
    assert.equal(biliAdmiralBadge?.label, "提督优先");
    assert.equal(biliAdmiralBadge?.shortLabel, "提督");

    // Douyin diamond gift must stay Estimated (`3000 钻 · 约 ¥300`), never Confirmed/Paid!
    const dyMoney = {
      confirmed_spend_milli_cny: null,
      estimated_spend_milli_cny: 300_000,
      free_coin: 0,
      currency_status: "paid" as const,
      confidence: "estimated" as const,
      raw_unit: "diamond",
      raw_amount: 3000,
      valuation_basis: "douyin_diamond_ref_v1",
    };
    const tag = formatMonetaryTag(dyMoney);
    assert.equal(tag.tone, "estimated");
    assert.equal(tag.label, "3000 钻 · 约 ¥300");
    assert.ok(tag.tooltip.includes("10 钻 ≈ ¥1.00"));
    const adaptedMoney = adaptMonetarySummary(dyMoney);
    assert.equal(adaptedMoney.status, "estimated");
    assert.equal(adaptedMoney.displayText, "3000 钻 · 约 ¥300");

    // Honest dual-platform online seat sum
    const dualMeta = adaptRoomRuntimeMeta(
      {
        room_id: 223344,
        is_live: true,
        online_rank_count: 7500,
        active_platforms: ["bilibili", "douyin"],
        bilibili_online: 200,
        douyin_online: 7300,
        online_seat_total: 7500,
      },
      false,
    );
    assert.equal(
      formatRoomOnlineLabel(dualMeta),
      "B站 200 · 抖音 7,300 · 合计 7,500",
    );
  });

  it("never swallows typed text when a message carries both a sticker and typed words", () => {
    // Pure standalone room/official/bracketed stickers keep sticker-only presentation
    assert.equal(
      hasAccompanyingTextWithSticker("吃瓜", [{ type: "text", text: "吃瓜" }], {
        token: "room_1900561793_1",
      }),
      false,
    );
    assert.equal(
      hasAccompanyingTextWithSticker("打call", [{ type: "text", text: "打call" }], {
        token: "official_147",
      }),
      false,
    );
    assert.equal(
      hasAccompanyingTextWithSticker(
        "[夜奏未终动态表情包_摘面具]",
        [{ type: "text", text: "[夜奏未终动态表情包_摘面具]" }],
        { token: "upower_[夜奏未终动态表情包_摘面具]" },
      ),
      false,
    );

    // Hybrid sticker + typed text / punctuation / inline emots MUST keep typed text visible
    assert.equal(
      hasAccompanyingTextWithSticker(
        "[吃瓜] 这段发言可能有些长（",
        [{ type: "text", text: "[吃瓜] 这段发言可能有些长（" }],
        { token: "room_1900561793_1" },
      ),
      true,
    );
    assert.equal(
      hasAccompanyingTextWithSticker(
        "可能有些长（",
        [{ type: "text", text: "可能有些长（" }],
        { token: "room_1900561793_1" },
      ),
      true,
    );
    assert.equal(
      hasAccompanyingTextWithSticker(
        "太好听了[大笑]",
        [
          { type: "text", text: "太好听了" },
          { type: "emot", token: "[大笑]", url: "http://127.0.0.1/laugh.png" },
        ],
        { token: "garb_1" },
      ),
      true,
    );

    // Authoritative sticker.label disambiguation:
    // 1) Pure room sticker named "晚安~" (contains punctuation!) must NOT duplicate caption below sticker
    assert.equal(
      hasAccompanyingTextWithSticker(
        "晚安~",
        [{ type: "text", text: "晚安~" }],
        { token: "room_1900561793_8", label: "晚安~" },
      ),
      false,
    );
    // 2) Hybrid sticker + short unpunctuated typed text ("主播晚上好") MUST preserve typed text!
    assert.equal(
      hasAccompanyingTextWithSticker(
        "主播晚上好",
        [{ type: "text", text: "主播晚上好" }],
        { token: "room_1900561793_1", label: "吃瓜" },
      ),
      true,
    );
    assert.equal(
      hasAccompanyingTextWithSticker(
        "[吃瓜] 主播晚上好",
        [{ type: "text", text: "[吃瓜] 主播晚上好" }],
        { token: "room_1900561793_1", label: "吃瓜" },
      ),
      true,
    );
  });

  it("matches overlapping inline emot tokens longest-first and forwards sticker.label", () => {
    const item: ChatFeedItem = {
      id: "dm-prefix-emots",
      seq: 88,
      room_id: 1900561793,
      timestamp_ms: 1_798_300_000_000,
      kind: "danmaku",
      text: "好听[哈哈哈]再来[哈哈]",
      emots: [
        { token: "[哈哈]", url: "https://i0.hdslb.com/bfs/emote/haha2.png", is_dynamic: false },
        { token: "[哈哈哈]", url: "https://i0.hdslb.com/bfs/emote/haha3.png", is_dynamic: false },
      ],
      sticker: {
        token: "room_1900561793_8",
        label: "晚安~",
        url: "https://i0.hdslb.com/bfs/live/goodnight.png",
        is_dynamic: false,
      },
      user: { uid: "88", name: "测试观众", is_admin: false, guard_level: 0 },
    };

    const adapted = adaptChatFeedItem(item, 1, 29580);
    if (adapted.kind !== "chat") throw new Error("expected chat");
    assert.equal(adapted.sticker?.label, "晚安~");
    assert.equal(adapted.segments.length, 4);
    assert.deepEqual(
      adapted.segments.map((s) => (s.type === "text" ? s.text : s.token)),
      ["好听", "[哈哈哈]", "再来", "[哈哈]"],
    );
  });
});
