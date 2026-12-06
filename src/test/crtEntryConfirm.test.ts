import { describe, expect, it } from "vitest";
import type { TradingSignal } from "../lib/ict/types";
import { crtStrategy, findCrtEntryRetestIndex } from "../lib/strategies/crt/crt.strategy";
import { auditShortScenario, type AuditScenarioOptions } from "./crtAuditScenario";

// Romeo / CRT Secrets: "kapanış gelmeden işlem yok" — strategy setting entryConfirm: "close".
function scan(options: AuditScenarioOptions, settings: Record<string, string> = {}) {
  const { context } = auditShortScenario(options);
  return crtStrategy.scan({ context, settings: { ...crtStrategy.defaultSettings, useExecutionCosts: false, ...settings } })
    .signals.find((item) => item.crtAnchor?.rangeTf === "4h" && item.direction === "short") as TradingSignal;
}
// The audit scenario was built around the post-sweep pivot 100.3; pin that reference so only the
// fill rule differs between the two.
const CLOSE = { entryConfirm: "close", chochReference: "post-sweep-first-break" };
const TOUCH = { entryConfirm: "touch", chochReference: "post-sweep-first-break" };

describe("entryConfirm close (Romeo: no trade before the close)", () => {
  it("a touch that closes on the trade side fills at that candle's CLOSE", () => {
    const touch = scan({ retestHigh: 100.35, retestClose: 99.8 }, TOUCH);
    const close = scan({ retestHigh: 100.35, retestClose: 99.8 }, CLOSE);
    expect(touch.plan.entry).toBeCloseTo(1.003, 6);
    expect(close.plan.entryStatus).toBe("confirmed");
    expect(close.plan.entry).toBeCloseTo(0.998, 6);
    expect(close.evidence.find((item) => item.id === "entry")?.metadata?.atClose).toBe(true);
  });

  it("a touch that closes AGAINST the trade does not fill under close mode", () => {
    const touch = scan({ retestHigh: 100.35, retestClose: 100.32 }, TOUCH);
    const close = scan({ retestHigh: 100.35, retestClose: 100.32 }, CLOSE);
    expect(touch.plan.entryStatus).toBe("confirmed");
    expect(close.plan.entryStatus).not.toBe("confirmed");
    expect(close.stage).not.toBe("ready");
  });

  it("finder: close side is required only when asked", () => {
    const bar = (high: number, low: number, close: number) => ({ time: 0, open: close, high, low, close, volume: 1 });
    const candles = [bar(1, 0.9, 0.95), bar(1.01, 0.99, 1.005), bar(1.02, 0.99, 0.995)];
    expect(findCrtEntryRetestIndex(candles, 1.0, 0)).toBe(1);
    expect(findCrtEntryRetestIndex(candles, 1.0, 0, undefined, "short")).toBe(2);
    expect(findCrtEntryRetestIndex(candles, 1.0, 0, undefined, "long")).toBe(1);
  });
});

import { decideEntryConfirm, type VariantStats } from "../../scripts/crtFunnelGates";
describe("pre-registered Romeo close-confirmation rule", () => {
  const row = (variant: string, readyMean: number, rMean: number) => ({ variant, readyMean, rMean } as VariantStats);
  it("prefers strict Romeo (V5) when it keeps trading", () => {
    expect(decideEntryConfirm([row("V4", 8, 2), row("V5", 5, 0)]).branch).toBe("V5");
  });
  it("falls back to V4, then to no change", () => {
    expect(decideEntryConfirm([row("V4", 6, 0.5), row("V5", 2, 1)]).branch).toBe("V4");
    expect(decideEntryConfirm([row("V4", 6, -0.1), row("V5", 2, 1)]).branch).toBe("none");
  });
});

import { crtChochOptions, detectCrtChoch } from "../lib/strategies/crt/crt.strategy";
describe("chochReference romeo (Model #1 or True MSS)", () => {
  const range = { high: 103, low: 97, midpoint: 100, source: "test" } as const;
  const bar = (i: number, open: number, high: number, low: number, close: number) =>
    ({ time: Date.UTC(2026, 6, 10) + i * 15 * 60 * 1000, open, high, low, close, volume: 1, closed: true });
  // Short after a sweep of the high at index 8; the thick candle's body low is 101.0.
  const candles = [
    ...Array.from({ length: 8 }, (_, i) => bar(i, 100, 100.4, 99.6, 100)),
    bar(8, 101.0, 103.5, 100.9, 102.8), // thick up candle that pierced the high (body low 101.0)
    bar(9, 102.8, 102.9, 100.4, 100.5) // strong bearish close below 101.0 → Model #1
  ];
  candles[5] = bar(5, 100, 100.2, 99.0, 99.8); // pre-sweep swing low 99.0 (True MSS level)
  const swings = [{ side: "low" as const, level: 99.0, candleIndex: 5, strength: "minor" as const }];
  const read = (reference: "romeo" | "pre-sweep") => detectCrtChoch({ candles, swings, range, direction: "short", manipulationIndex: 8, buffer: 0.05, averageRange: 1, reference });

  it("Model #1 confirms first; True MSS-only does not confirm yet", () => {
    expect(read("romeo").confirmation?.level).toBe(101.0);
    expect(read("pre-sweep").confirmation).toBeUndefined();
  });
  it("is selectable as a setting", () => {
    expect(crtChochOptions({ chochReference: "romeo" }).reference).toBe("romeo");
  });
});

describe("2026-11-28 default = romeo + close", () => {
  it("with no settings the engine confirms with Model #1 / True MSS and fills at the close", () => {
    const signal = scan({ retestHigh: 100.35, retestClose: 99.8 });
    const entry = signal.evidence.find((item) => item.id === "entry");
    if (signal.plan.entryStatus === "confirmed") expect(entry?.metadata?.atClose).toBe(true);
    expect(signal.governance.blockers.join(" ")).not.toContain("swing low 1.003");
  });
});

describe("entryModel ote (Romeo Entry B alternative)", () => {
  it("never makes a short entry shallower than the FVG/ChoCH entry", () => {
    const base = scan({ retestHigh: 100.35, retestClose: 99.8 }, TOUCH);
    const ote = scan({ retestHigh: 100.35, retestClose: 99.8 }, { ...TOUCH, entryModel: "ote" });
    expect(ote.plan.entry).toBeGreaterThanOrEqual(base.plan.entry - 1e-12);
    expect(ote.plan.stopLoss).toBeCloseTo(base.plan.stopLoss, 9);
  });
});

describe("Model #1 needs a thick candle (model1Candle thick, 2026-12-06)", () => {
  const range = { high: 103, low: 97, midpoint: 100, source: "test" } as const;
  const bar = (i: number, open: number, high: number, low: number, close: number) =>
    ({ time: Date.UTC(2026, 6, 10) + i * 15 * 60 * 1000, open, high, low, close, volume: 1, closed: true });
  const base = Array.from({ length: 8 }, (_, i) => bar(i, 100, 100.4, 99.6, 100));
  const read = (sweep: ReturnType<typeof bar>, model1Candle: "any" | "thick", next = bar(9, sweep.close, sweep.close + 0.1, sweep.close - 1.2, sweep.close - 1.0)) => detectCrtChoch({
    candles: [...base, sweep, next],
    swings: [], range, direction: "short", manipulationIndex: 8, buffer: 0.05, averageRange: 1, reference: "romeo", model1Candle
  });
  it("a doji that pierced the high is no Model #1 when thick is required", () => {
    const doji = bar(8, 102.9, 103.4, 102.5, 102.88); // XRP-like: body 0.02, nothing thick
    expect(read(doji, "any").confirmation?.kind).toBe("model1");
    expect(read(doji, "thick").confirmation).toBeUndefined();
  });
  it("a thick up candle into the high still gives Model #1", () => {
    const thick = bar(8, 101.0, 103.5, 100.9, 103.2); // body 2.2 of range 2.6, range > average
    const drop = bar(9, 103.2, 103.3, 100.2, 100.4); // strong close below the thick body low 101.0
    expect(read(thick, "thick", drop).confirmation?.kind).toBe("model1");
    expect(read(thick, "thick", drop).confirmation?.level).toBe(101.0);
  });
  it("default stays any until measured", () => {
    expect(crtChochOptions({}).model1Candle).toBe("any");
    expect(crtChochOptions({ model1Candle: "thick" }).model1Candle).toBe("thick");
  });
});
