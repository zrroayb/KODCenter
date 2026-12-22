// The synthetic scenarios fill on the far side of Candle 3's open; c3Open "off" keeps them
// testing their own rule (the C3 open filter has its own test, crtC3Open.test.ts).
import { describe, expect, it } from "vitest";
import type { Candle, TradingSignal } from "../lib/ict/types";
import { crtNextExtremeIndex, crtStrategy, crtSweepExtremeIndex, crtSweepRestartIndex } from "../lib/strategies/crt/crt.strategy";
import { auditShortScenario, type AuditScenarioOptions } from "./crtAuditScenario";

// True MSS order (CRT Secrets #5: Low → High → Lower Low (sweep) → the break): the confirmation must
// come after the sweep's extreme. Real data, 2026-12-07: NAS100 1W→4H short took its confirmation on
// Monday, the week's real high printed on Wednesday, and the old engine still entered on that Monday
// break in Candle 3.
const bar = (high: number, low: number, closed = true): Candle => ({ time: 0, open: (high + low) / 2, high, low, close: (high + low) / 2, volume: 1, closed });

describe("crtSweepRestartIndex", () => {
  const candles = [bar(10, 9), bar(9.5, 8.5), bar(9, 8), bar(10.5, 8.8), bar(9, 8)];
  it("a short restarts at the first closed candle beyond the sweep extreme after the break", () => {
    expect(crtSweepRestartIndex(candles, "short", 0, 2)).toBe(3);
  });
  it("never looks past the entry: a filled trade's entry does not move", () => {
    expect(crtSweepRestartIndex(candles, "short", 0, 1, 2)).toBeUndefined();
  });
  it("ignores a forming candle", () => {
    const forming = [...candles.slice(0, 3), bar(10.5, 8.8, false)];
    expect(crtSweepRestartIndex(forming, "short", 0, 2)).toBeUndefined();
  });
  it("mirrors for a long", () => {
    const long = [bar(2, 1), bar(2.5, 1.5), bar(3, 2), bar(2.6, 0.5)];
    expect(crtSweepRestartIndex(long, "long", 0, 2)).toBe(3);
    expect(crtSweepRestartIndex(long, "long", 0, 2, 2)).toBeUndefined();
  });
});

function scan(options: AuditScenarioOptions, settings: Record<string, string> = {}) {
  const { context } = auditShortScenario(options);
  return crtStrategy.scan({ context, settings: { ...crtStrategy.defaultSettings, useExecutionCosts: false, c3Open: "off", ...settings } })
    .signals.find((item) => item.crtAnchor?.rangeTf === "4h" && item.direction === "short") as TradingSignal;
}

// After the C2 ChoCH (sweep 101.6), price prints a NEW high (101.9) still inside C2 and C2 closes back
// inside the range. No break follows the new high before the C3 retest (which reaches the old entry).
const NEW_HIGH_AFTER_CHOCH: AuditScenarioOptions = {
  retestHigh: 100.4,
  c2Drift: [
    [99.6, 99.8, 99.4, 99.6],
    [99.6, 99.8, 99.4, 99.6],
    [99.5, 101.9, 99.45, 101.0],
    [101.0, 101.1, 100.6, 100.8],
    [100.8, 101.0, 100.6, 100.9],
    [100.9, 101.0, 100.6, 100.8],
    [100.8, 100.9, 100.5, 100.7]
  ]
};

describe("True MSS order guard in the engine", () => {
  it("the old reading entered on the break that preceded the real high", () => {
    const old = scan(NEW_HIGH_AFTER_CHOCH, { sweepRestart: "off" });
    expect(old.plan.entryStatus).toBe("confirmed");
    expect(old.stage).toBe("ready");
  });

  it("a new extreme after the break voids that break: no entry until a break follows the new high", () => {
    const signal = scan(NEW_HIGH_AFTER_CHOCH);
    expect(signal.plan.entryStatus).toBe("pending");
    expect(signal.stage).not.toBe("ready");
  });

  it("changes nothing when the sweep extreme holds (default scenario)", () => {
    const guarded = scan({});
    const off = scan({}, { sweepRestart: "off" });
    expect(guarded.stage).toBe(off.stage);
    expect(guarded.plan.entry).toBe(off.plan.entry);
    expect(guarded.plan.entryStatus).toBe(off.plan.entryStatus);
  });
});

// Owner decisions 2026-12-07 (asked because the source does not say):
// 1. The sweep candle is the one that made the sweep's EXTREME (not the first one past the edge).
// 2. A Candle 3 that trades beyond Candle 2's own extreme voids the CRT; the stop sits at C2's extreme.
//    Reversed 2026-12-22: the CRT stays valid, the stop sits at the extreme printed up to the entry.
const SPLIT_CLIMB: AuditScenarioOptions = {
  // Pivot low 99.3, first pierce of C1's high (101) at 101.2, the extreme 101.6 one candle later.
  climb: [[99.6, 99.7, 99.3, 99.6], [99.6, 101.2, 99.55, 101.1], [101.1, 101.6, 100.9, 101.0], [101.0, 101.1, 100.7, 100.8]]
};

describe("sweep candle = the candle that made the extreme", () => {
  it("Model #1 is read from the extreme candle's body, not the first pierce", () => {
    const extreme = scan(SPLIT_CLIMB).evidence.find((item) => item.id === "choch");
    const firstPierce = scan(SPLIT_CLIMB, { sweepCandle: "first-pierce" }).evidence.find((item) => item.id === "choch");
    expect(extreme?.price).toBeCloseTo(1.01, 6); // extreme candle body low 101.0
    expect(firstPierce?.price).toBeCloseTo(0.996, 6);
    expect(extreme!.candleIndex!).toBeLessThan(firstPierce!.candleIndex!);
  });

  it("crtSweepExtremeIndex / crtNextExtremeIndex find the extreme and the next new extreme", () => {
    const candles = [bar(10, 9), bar(10.5, 9), bar(10.2, 9), bar(11, 9), bar(9, 8)];
    expect(crtSweepExtremeIndex(candles, "short", 0, 4)).toBe(3);
    expect(crtNextExtremeIndex(candles, "short", 0, 4)).toBe(1);
    expect(crtNextExtremeIndex(candles, "short", 3, 4)).toBeUndefined();
  });
});

describe("Candle 3 beyond Candle 2's extreme before the entry", () => {
  // A C3 candle spikes to 101.8 (C2's high is 101.6) before the retest.
  const SPIKE: AuditScenarioOptions = { c3Before: [[99.8, 101.8, 99.7, 99.9]] };

  it("default: a deeper sweep — the CRT stays valid and the stop sits at Candle 3's new extreme", () => {
    const signal = scan(SPIKE);
    expect(signal.stage).toBe("ready");
    expect(signal.plan.stopLoss).toBeGreaterThan(1.018);
    // Without a breach the stop stays at C2's own extreme.
    const valid = scan({});
    expect(valid.stage).toBe("ready");
    expect(valid.plan.stopLoss).toBeGreaterThan(1.016);
    expect(valid.plan.stopLoss).toBeLessThan(1.018);
  });

  it("the stop is frozen at the entry: a later new extreme does not move it", () => {
    const before = scan({});
    const poke = scan({ after: [[99.7, 101.65, 99.6, 99.8]] });
    expect(poke.outcome.status).toBe("open");
    // The confirm TF's ATR (the buffer) may differ slightly; the anchor must still be 101.6, not 101.65.
    expect(Math.abs(poke.plan.stopLoss - before.plan.stopLoss)).toBeLessThan(0.0003);
  });

  it("a move through the stop after the entry stops the trade out", () => {
    const signal = scan({ after: [[99.7, 102.6, 99.6, 99.8]] });
    expect(signal.plan.stopLoss).toBeLessThan(1.026);
    expect(signal.outcome.status).toBe("stopped");
    expect(signal.stage).toBe("invalidated");
  });

  it("c3BeyondC2 \"invalidate\" (2026-12-07 rule): no READY from that pair, a filled trade is kept", () => {
    expect(scan(SPIKE, { c3BeyondC2: "invalidate" }).stage).not.toBe("ready");
    const kept = scan({ after: [[99.7, 101.65, 99.6, 99.8]] }, { c3BeyondC2: "invalidate" });
    expect(kept.outcome.entryTouched).toBe(true);
    expect(kept.outcome.status).toBe("open");
    expect(kept.crtAnchor?.rangeHigh).toBeCloseTo(1.01, 6);
  });
});

// Found by scripts/trade-audit.ts (2026-12-22): weeks after a weekly CRT the confirm history starts inside
// Candle 3, its first candle was read as "the sweep" and an old entry came out as a new READY.
describe("confirm history that no longer reaches Candle 2", () => {
  it("gives no entry", () => {
    const { context, c2Open } = auditShortScenario({ after: Array.from({ length: 8 }, () => [99.6, 99.8, 99.4, 99.6] as [number, number, number, number]) });
    const settings = { ...crtStrategy.defaultSettings, useExecutionCosts: false, c3Open: "off" };
    const read = (from: number) => {
      const m15 = context.timeframes.m15.filter((candle) => candle.time >= from);
      return crtStrategy.scan({ context: { ...context, timeframes: { ...context.timeframes, m15, m5: [] } }, settings })
        .signals.find((item) => item.crtAnchor?.rangeTf === "4h")!;
    };
    const filled = (signal: TradingSignal) => signal.evidence.find((item) => item.id === "entry")?.time;
    expect(read(0).stage).toBe("ready");
    expect(filled(read(0))).toBeDefined();
    const inside = context.timeframes.m15.filter((candle) => candle.time > c2Open);
    expect(inside.length).toBeGreaterThanOrEqual(20);
    expect(read(c2Open + 1).stage).not.toBe("ready");
    expect(filled(read(c2Open + 1))).toBeUndefined();
  });
});
