import type { ChatFeedItem, FxQualityTier } from "../../types";

export type FxEventPriority = "critical" | "high" | "normal" | "low";

export const FX_PRIORITY_RANK: Record<FxEventPriority, number> = {
  low: 0,
  normal: 1,
  high: 2,
  critical: 3,
};

export interface FxBudgetConfig {
  /** Max concurrent celebration bursts active simultaneously */
  maxConcurrentCelebrations: number;
  /** Hard cap across all active particles in the host */
  maxTotalParticles: number;
  /** Max particles spawned by a single celebration burst */
  maxParticlesPerCelebration: number;
  /** Max waiting events in the bounded scheduler queue */
  maxQueuedEvents: number;
  /** Drop stale visual-FX events older than this (never drops chat data or TTS) */
  maxEventAgeMs: number;
  /** Hard upper bound on any single celebration duration */
  maxCelebrationDurationMs: number;
  /** Coalesce consecutive normal-priority small gifts inside this window */
  coalesceWindowMs: number;
  /** Minimum interval before preempting an already-playing celebration (prevents flicker) */
  preemptCooldownMs: number;
}

export const DEFAULT_FX_BUDGETS: Record<FxQualityTier, FxBudgetConfig> = {
  full: {
    maxConcurrentCelebrations: 3,
    maxTotalParticles: 110,
    maxParticlesPerCelebration: 42,
    maxQueuedEvents: 10,
    maxEventAgeMs: 4500,
    maxCelebrationDurationMs: 2800,
    coalesceWindowMs: 450,
    preemptCooldownMs: 320,
  },
  reduced: {
    maxConcurrentCelebrations: 2,
    maxTotalParticles: 48,
    maxParticlesPerCelebration: 22,
    maxQueuedEvents: 6,
    maxEventAgeMs: 3000,
    maxCelebrationDurationMs: 2000,
    coalesceWindowMs: 650,
    preemptCooldownMs: 450,
  },
  minimal: {
    maxConcurrentCelebrations: 0,
    maxTotalParticles: 0,
    maxParticlesPerCelebration: 0,
    maxQueuedEvents: 0,
    maxEventAgeMs: 0,
    maxCelebrationDurationMs: 0,
    coalesceWindowMs: 0,
    preemptCooldownMs: 0,
  },
};

export interface FxBurstRequest {
  id: string;
  priority: FxEventPriority;
  /** Relative intensity scale (`0.4..1.8`) derived from event tier & user `fx_intensity` */
  intensity: number;
  /** Creation timestamp in ms (monotonic or Date.now()) */
  createdAtMs: number;
  /** Optional normalized origin `(0..1, 0..1)` inside host viewport */
  originX?: number;
  originY?: number;
  /** Optional custom accent override for this burst */
  accentOverride?: string;
  /** Optional secondary accent override */
  secondaryOverride?: string;
  /** Optional grouping key for small-gift coalescing */
  coalesceKey?: string;
}

export interface ScheduledFxBurst extends FxBurstRequest {
  allocatedParticles: number;
  durationMs: number;
  startedAtMs: number;
  endsAtMs: number;
}

export interface FxSchedulerTelemetry {
  activeCount: number;
  queuedCount: number;
  allocatedParticles: number;
  acceptedTotal: number;
  coalescedTotal: number;
  preemptedTotal: number;
  expiredTotal: number;
  droppedTotal: number;
}

/**
 * Single centralized mapping from normalized `ChatFeedItem` (carrying Rust-computed
 * `MonetarySummary` & `guard_level`) to standardized FX priority & intensity.
 * Rendering components NEVER scatter platform money thresholds inline.
 */
export function classifyChatItemFx(
  item: ChatFeedItem,
): { priority: FxEventPriority; intensity: number; coalesceKey?: string } | null {
  switch (item.kind) {
    case "super_chat": {
      const spend =
        item.money.confirmed_spend_milli_cny ??
        item.money.estimated_spend_milli_cny ??
        0;
      const isMajor = spend >= 100_000; // >= ¥100
      return {
        priority: "critical",
        intensity: isMajor ? 1.55 : 1.25,
      };
    }

    case "guard": {
      // Bilibili guard_level: 1 = 总督 (Governor), 2 = 提督 (Admiral), 3 = 舰长 (Captain)
      if (item.guard_level === 1) {
        return { priority: "critical", intensity: 1.7 };
      }
      if (item.guard_level === 2) {
        return { priority: "critical", intensity: 1.45 };
      }
      return { priority: "high", intensity: 1.25 };
    }

    case "red_pocket": {
      if (item.phase !== "new" && item.phase !== "start") return null;
      return { priority: "high", intensity: 1.15 };
    }

    case "gift": {
      if (item.money.currency_status !== "paid") return null;
      // Only celebrate settled combos or single non-combo paid gifts
      if (item.batch_combo_id && !item.is_combo_settled) return null;
      const spend =
        item.money.confirmed_spend_milli_cny ??
        item.money.estimated_spend_milli_cny ??
        0;
      const blindProfit = item.blind_gift?.net_profit_milli_cny ?? 0;
      if (spend >= 100_000 || blindProfit >= 50_000) {
        return { priority: "critical", intensity: 1.45 };
      }
      if (spend >= 30_000 || (item.blind_gift && blindProfit > 0)) {
        return { priority: "high", intensity: 1.15 };
      }
      return {
        priority: "normal",
        intensity: spend >= 5_000 ? 0.9 : 0.65,
        coalesceKey: `gift:${item.gift_id}`,
      };
    }

    default:
      return null;
  }
}

/**
 * Pure deterministic FX congestion & budget governor.
 * Guarantees hard bounds on concurrent celebrations, total active particles,
 * bounded queue size, `maxEventAgeMs` staleness pruning, small-gift coalescing,
 * and anti-flicker preemption so visual storms NEVER block DOM chat or TTS.
 */
export class CantoFxScheduler {
  private budget: FxBudgetConfig;
  private active: ScheduledFxBurst[] = [];
  private queue: FxBurstRequest[] = [];
  private lastNormalBurstAt = -Infinity;
  private lastNormalCoalesceKey: string | null = null;
  private lastPreemptAt = -Infinity;

  private acceptedTotal = 0;
  private coalescedTotal = 0;
  private preemptedTotal = 0;
  private expiredTotal = 0;
  private droppedTotal = 0;

  constructor(qualityOrBudget: FxQualityTier | FxBudgetConfig = "full") {
    this.budget =
      typeof qualityOrBudget === "string"
        ? { ...DEFAULT_FX_BUDGETS[qualityOrBudget] }
        : { ...qualityOrBudget };
  }

  setBudget(qualityOrBudget: FxQualityTier | FxBudgetConfig): void {
    this.budget =
      typeof qualityOrBudget === "string"
        ? { ...DEFAULT_FX_BUDGETS[qualityOrBudget] }
        : { ...qualityOrBudget };
    if (this.budget.maxConcurrentCelebrations <= 0 || this.budget.maxTotalParticles <= 0) {
      this.active = [];
      this.queue = [];
    }
  }

  clear(): void {
    this.active = [];
    this.queue = [];
    this.lastNormalBurstAt = -Infinity;
    this.lastNormalCoalesceKey = null;
  }

  getActive(): readonly ScheduledFxBurst[] {
    return this.active;
  }

  getTelemetry(): FxSchedulerTelemetry {
    const allocatedParticles = this.active.reduce((sum, a) => sum + a.allocatedParticles, 0);
    return {
      activeCount: this.active.length,
      queuedCount: this.queue.length,
      allocatedParticles,
      acceptedTotal: this.acceptedTotal,
      coalescedTotal: this.coalescedTotal,
      preemptedTotal: this.preemptedTotal,
      expiredTotal: this.expiredTotal,
      droppedTotal: this.droppedTotal,
    };
  }

  private pruneActive(nowMs: number): void {
    if (this.active.length === 0) return;
    this.active = this.active.filter((a) => a.endsAtMs > nowMs);
  }

  private pruneExpiredQueue(nowMs: number): void {
    if (this.queue.length === 0) return;
    const before = this.queue.length;
    this.queue = this.queue.filter((ev) => nowMs - ev.createdAtMs <= this.budget.maxEventAgeMs);
    this.expiredTotal += before - this.queue.length;
  }

  private computeAllocation(req: FxBurstRequest): { particles: number; durationMs: number } {
    const clampedIntensity = Math.max(0.35, Math.min(1.8, Number.isFinite(req.intensity) ? req.intensity : 1));
    const priorityScale =
      req.priority === "critical"
        ? 1.0
        : req.priority === "high"
          ? 0.8
          : req.priority === "normal"
            ? 0.55
            : 0.35;
    const rawParticles = Math.round(
      this.budget.maxParticlesPerCelebration * priorityScale * Math.min(1.25, clampedIntensity),
    );
    const used = this.active.reduce((sum, a) => sum + a.allocatedParticles, 0);
    const remaining = Math.max(0, this.budget.maxTotalParticles - used);
    const particles = Math.min(
      this.budget.maxParticlesPerCelebration,
      remaining,
      Math.max(4, rawParticles),
    );
    const baseDur =
      req.priority === "critical"
        ? 2500
        : req.priority === "high"
          ? 2000
          : req.priority === "normal"
            ? 1400
            : 1200;
    const durationMs = Math.min(this.budget.maxCelebrationDurationMs, baseDur);
    return { particles, durationMs };
  }

  /**
   * Submit a new visual-FX request. Returns any immediately started burst(s),
   * or `null` if coalesced, queued, expired, or dropped by budget.
   */
  submit(req: FxBurstRequest, nowMs: number): {
    started: ScheduledFxBurst | null;
    preemptedId: string | null;
    status: "started" | "coalesced" | "queued" | "expired" | "dropped";
  } {
    this.pruneActive(nowMs);
    this.pruneExpiredQueue(nowMs);

    if (this.budget.maxConcurrentCelebrations <= 0 || this.budget.maxTotalParticles <= 0) {
      this.droppedTotal += 1;
      return { started: null, preemptedId: null, status: "dropped" };
    }

    if (nowMs - req.createdAtMs > this.budget.maxEventAgeMs) {
      this.expiredTotal += 1;
      return { started: null, preemptedId: null, status: "expired" };
    }

    // Coalesce rapid normal-priority small gifts inside coalesceWindowMs
    if (
      req.priority === "normal" &&
      this.active.length > 0 &&
      nowMs - this.lastNormalBurstAt <= this.budget.coalesceWindowMs &&
      (!req.coalesceKey || req.coalesceKey === this.lastNormalCoalesceKey)
    ) {
      this.coalescedTotal += 1;
      this.lastNormalBurstAt = nowMs;
      return { started: null, preemptedId: null, status: "coalesced" };
    }

    // Try starting immediately if a slot & particle budget are available
    const usedParticles = this.active.reduce((sum, a) => sum + a.allocatedParticles, 0);
    const hasSlot = this.active.length < this.budget.maxConcurrentCelebrations;
    const hasRoom = this.budget.maxTotalParticles - usedParticles >= 4;

    if (hasSlot && hasRoom) {
      const started = this.activate(req, nowMs);
      return { started, preemptedId: null, status: "started" };
    }

    // High / Critical preemption against strictly lower-priority active slot (with anti-flicker cooldown)
    const incomingRank = FX_PRIORITY_RANK[req.priority];
    if (
      incomingRank >= FX_PRIORITY_RANK.high &&
      nowMs - this.lastPreemptAt >= this.budget.preemptCooldownMs
    ) {
      let victimIdx = -1;
      let victimRank = Infinity;
      for (let i = 0; i < this.active.length; i += 1) {
        const r = FX_PRIORITY_RANK[this.active[i].priority];
        if (r < incomingRank && r < victimRank) {
          victimRank = r;
          victimIdx = i;
        }
      }
      if (victimIdx >= 0) {
        const [victim] = this.active.splice(victimIdx, 1);
        this.preemptedTotal += 1;
        this.lastPreemptAt = nowMs;
        const started = this.activate(req, nowMs);
        return { started, preemptedId: victim.id, status: "started" };
      }
    }

    // Otherwise enqueue in bounded priority queue (evicting oldest lowest-priority entry when full)
    if (this.budget.maxQueuedEvents <= 0) {
      this.droppedTotal += 1;
      return { started: null, preemptedId: null, status: "dropped" };
    }

    if (this.queue.length >= this.budget.maxQueuedEvents) {
      let evictIdx = -1;
      let lowestRank = Infinity;
      for (let i = 0; i < this.queue.length; i += 1) {
        const r = FX_PRIORITY_RANK[this.queue[i].priority];
        if (r <= incomingRank && r < lowestRank) {
          lowestRank = r;
          evictIdx = i;
        }
      }
      if (evictIdx < 0) {
        this.droppedTotal += 1;
        return { started: null, preemptedId: null, status: "dropped" };
      }
      this.queue.splice(evictIdx, 1);
      this.droppedTotal += 1;
    }

    // Insert behind >= priority (FIFO within same priority)
    let insertAt = this.queue.length;
    for (let i = 0; i < this.queue.length; i += 1) {
      if (FX_PRIORITY_RANK[this.queue[i].priority] < incomingRank) {
        insertAt = i;
        break;
      }
    }
    this.queue.splice(insertAt, 0, req);
    return { started: null, preemptedId: null, status: "queued" };
  }

  /**
   * Advance clock, retire finished bursts, prune expired queued events,
   * and promote waiting bursts whenever slots/budget open up.
   */
  pump(nowMs: number): ScheduledFxBurst[] {
    this.pruneActive(nowMs);
    this.pruneExpiredQueue(nowMs);
    const started: ScheduledFxBurst[] = [];
    while (
      this.queue.length > 0 &&
      this.active.length < this.budget.maxConcurrentCelebrations
    ) {
      const usedParticles = this.active.reduce((sum, a) => sum + a.allocatedParticles, 0);
      if (this.budget.maxTotalParticles - usedParticles < 4) break;
      const next = this.queue.shift()!;
      if (nowMs - next.createdAtMs > this.budget.maxEventAgeMs) {
        this.expiredTotal += 1;
        continue;
      }
      started.push(this.activate(next, nowMs));
    }
    return started;
  }

  private activate(req: FxBurstRequest, nowMs: number): ScheduledFxBurst {
    const { particles, durationMs } = this.computeAllocation(req);
    const scheduled: ScheduledFxBurst = {
      ...req,
      allocatedParticles: particles,
      durationMs,
      startedAtMs: nowMs,
      endsAtMs: nowMs + durationMs,
    };
    this.active.push(scheduled);
    this.acceptedTotal += 1;
    if (req.priority === "normal") {
      this.lastNormalBurstAt = nowMs;
      this.lastNormalCoalesceKey = req.coalesceKey ?? null;
    }
    return scheduled;
  }
}
