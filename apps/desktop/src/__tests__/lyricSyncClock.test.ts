import test from "node:test";
import assert from "node:assert/strict";
import {
  advanceClockFrame,
  createSyncClockState,
  ingestClockTick,
} from "../utils/lyricSyncClock";

test("lyricSyncClock advances monotonically and caps blind extrapolation when backend stalls", () => {
  const st = createSyncClockState("t1", 10, 180, true, 1.0, 1000);
  const p1 = advanceClockFrame(st, 1100);
  const p2 = advanceClockFrame(st, 1200);
  assert.ok(p2 > p1, "clock must advance monotonically");
  assert.ok(Math.abs(p2 - 10.2) < 0.02);

  // Advance frame-by-frame cleanly to 12.1s, then stall ticks past 2.2s blind limit
  let prev = p2;
  for (let t = 1300; t <= 4500; t += 100) {
    const cur = advanceClockFrame(st, t);
    assert.ok(cur >= prev, "clock must stay monotonic during steady frames");
    prev = cur;
  }
  assert.ok(
    prev <= 12.3,
    `blind extrapolation past 2.2s without server tick must cap around 12.2s, got ${prev}`,
  );
});

test("lyricSyncClock caps OS/main-thread lag hitch (>300ms gap) to 120ms and snaps cleanly", () => {
  const st = createSyncClockState("t1", 20, 180, true, 1.0, 1000);
  advanceClockFrame(st, 1016);
  // Simulate a 1200ms OS freeze
  const afterHitch = advanceClockFrame(st, 2216);
  assert.ok(
    afterHitch <= 20.15,
    `hitch frame should advance by <=0.12s instead of jumping 1.2s, got ${afterHitch}`,
  );
  assert.ok(st.postHitchUntilPerf > 2216, "hitch must open post-hitch sensitivity window");

  // Authoritative tick arrives showing audio stalled slightly behind local clock (-0.25s)
  const snapped = ingestClockTick(
    st,
    { trackKey: "t1", positionSecs: 19.85, durationSecs: 180, playing: true, rate: 1.0 },
    2300,
    50_000,
  );
  assert.ok(Math.abs(snapped - 19.85) < 0.01, "post-hitch negative drift must hard-snap cleanly");
});

test("lyricSyncClock breaks sustained negative drift after 3 ticks instead of locking ahead", () => {
  const st = createSyncClockState("t1", 50, 180, true, 1.0, 1000);
  // Three consecutive ticks confirming real audio is ~220ms behind local clock
  ingestClockTick(st, { trackKey: "t1", positionSecs: 49.78, durationSecs: 180, playing: true, rate: 1 }, 1100, 10_000);
  assert.ok(st.pllRatio < 1.0, "first mild negative drift slows PLL smoothly");
  ingestClockTick(st, { trackKey: "t1", positionSecs: 49.88, durationSecs: 180, playing: true, rate: 1 }, 1250, 10_150);
  const resynced = ingestClockTick(
    st,
    { trackKey: "t1", positionSecs: 49.95, durationSecs: 180, playing: true, rate: 1 },
    1400,
    10_300,
  );
  assert.ok(
    Math.abs(resynced - 49.95) < 0.01,
    `3rd consecutive negative drift tick must hard-snap back to 49.95s, got ${resynced}`,
  );
  assert.equal(st.pllRatio, 1.0);
});

test("lyricSyncClock resets cleanly on track switch and pause", () => {
  const st = createSyncClockState("t1", 80, 180, true, 1.0, 1000);
  const next = ingestClockTick(
    st,
    { trackKey: "t2", positionSecs: 1.5, durationSecs: 240, playing: true, rate: 1.0 },
    1500,
    20_000,
  );
  assert.equal(next, 1.5);
  assert.equal(st.trackKey, "t2");

  const paused = ingestClockTick(
    st,
    { trackKey: "t2", positionSecs: 3.0, durationSecs: 240, playing: false, rate: 1.0 },
    3000,
    21_500,
  );
  assert.equal(paused, 3.0);
  assert.equal(advanceClockFrame(st, 9000), 3.0, "paused clock must remain frozen");
});
