import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  CantoFxScheduler,
  DEFAULT_FX_BUDGETS,
  classifyChatItemFx,
} from "../components/theme/cantoFxBudget.ts";
import type { ChatFeedItem } from "../types.ts";

describe("Phase 1 CantoFxScheduler budget, expiration, coalescing & preemption", () => {
  it("classifies chat items strictly from Rust MonetarySummary & guard_level", () => {
    const freeGift: ChatFeedItem = {
      kind: "gift",
      id: "g-free",
      seq: 1,
      room_id: 1,
      timestamp_ms: 1000,
      gift_id: 1,
      gift_name: "辣条",
      num: 10,
      action: "投喂",
      is_combo_settled: true,
      money: {
        free_coin: 1000,
        currency_status: "free",
        confidence: "verified",
      },
    };
    assert.equal(classifyChatItemFx(freeGift), null);

    const paidSmall: ChatFeedItem = {
      ...freeGift,
      id: "g-small",
      gift_id: 31036,
      gift_name: "小花花",
      money: {
        confirmed_spend_milli_cny: 100,
        free_coin: 0,
        currency_status: "paid",
        confidence: "verified",
      },
    };
    assert.equal(classifyChatItemFx(paidSmall)?.priority, "normal");

    const governor: ChatFeedItem = {
      kind: "guard",
      id: "gd-1",
      seq: 2,
      room_id: 1,
      timestamp_ms: 1001,
      guard_level: 1,
      gift_name: "总督",
      num: 1,
      unit: "月",
      is_toast_authoritative: true,
      money: {
        confirmed_spend_milli_cny: 19_998_000,
        free_coin: 0,
        currency_status: "paid",
        confidence: "verified",
      },
    };
    assert.equal(classifyChatItemFx(governor)?.priority, "critical");
  });

  it("coalesces rapid small gifts inside coalesceWindowMs and enforces minimal = 0", () => {
    const sched = new CantoFxScheduler("full");
    const r1 = sched.submit(
      { id: "g1", priority: "normal", intensity: 0.7, createdAtMs: 1000, coalesceKey: "gift:10" },
      1000,
    );
    assert.equal(r1.status, "started");

    const r2 = sched.submit(
      { id: "g2", priority: "normal", intensity: 0.7, createdAtMs: 1200, coalesceKey: "gift:10" },
      1200,
    );
    assert.equal(r2.status, "coalesced");
    assert.equal(sched.getTelemetry().coalescedTotal, 1);

    sched.setBudget("minimal");
    const rMin = sched.submit(
      { id: "sc1", priority: "critical", intensity: 1.5, createdAtMs: 2000 },
      2000,
    );
    assert.equal(rMin.status, "dropped");
    assert.equal(sched.getTelemetry().activeCount, 0);
  });

  it("lets critical SC/Governor preempt lower-priority slot and expires stale queued events", () => {
    const sched = new CantoFxScheduler({
      ...DEFAULT_FX_BUDGETS.reduced,
      maxConcurrentCelebrations: 2,
      maxEventAgeMs: 2000,
      preemptCooldownMs: 200,
    });

    // Fill both slots with normal gifts (different keys so not coalesced)
    assert.equal(
      sched.submit({ id: "n1", priority: "normal", intensity: 0.8, createdAtMs: 1000, coalesceKey: "a" }, 1000)
        .status,
      "started",
    );
    assert.equal(
      sched.submit({ id: "n2", priority: "normal", intensity: 0.8, createdAtMs: 1500, coalesceKey: "b" }, 1500)
        .status,
      "started",
    );

    // Critical SC arrives -> preempts one normal slot cleanly
    const crit = sched.submit(
      { id: "sc-big", priority: "critical", intensity: 1.5, createdAtMs: 1800 },
      1800,
    );
    assert.equal(crit.status, "started");
    assert.ok(crit.preemptedId === "n1" || crit.preemptedId === "n2");
    assert.equal(sched.getTelemetry().preemptedTotal, 1);

    // Event already older than maxEventAgeMs -> immediately expired without blocking
    const stale = sched.submit(
      { id: "old", priority: "high", intensity: 1.0, createdAtMs: 100 },
      3500,
    );
    assert.equal(stale.status, "expired");
    assert.equal(sched.getTelemetry().expiredTotal, 1);
  });
});
