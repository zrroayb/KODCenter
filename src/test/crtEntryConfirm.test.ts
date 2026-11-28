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
const CLOSE = { entryConfirm: "close" };

describe("entryConfirm close (Romeo: no trade before the close)", () => {
  it("a touch that closes on the trade side fills at that candle's CLOSE", () => {
    const touch = scan({ retestHigh: 100.35, retestClose: 99.8 });
    const close = scan({ retestHigh: 100.35, retestClose: 99.8 }, CLOSE);
    expect(touch.plan.entry).toBeCloseTo(1.003, 6);
    expect(close.plan.entryStatus).toBe("confirmed");
    expect(close.plan.entry).toBeCloseTo(0.998, 6);
    expect(close.evidence.find((item) => item.id === "entry")?.metadata?.atClose).toBe(true);
  });

  it("a touch that closes AGAINST the trade does not fill under close mode", () => {
    const touch = scan({ retestHigh: 100.35, retestClose: 100.32 });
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

describe("entryModel ote (Romeo Entry B alternative)", () => {
  it("never makes a short entry shallower than the FVG/ChoCH entry", () => {
    const base = scan({ retestHigh: 100.35, retestClose: 99.8 });
    const ote = scan({ retestHigh: 100.35, retestClose: 99.8 }, { entryModel: "ote" });
    expect(ote.plan.entry).toBeGreaterThanOrEqual(base.plan.entry - 1e-12);
    expect(ote.plan.stopLoss).toBeCloseTo(base.plan.stopLoss, 9);
  });
});
