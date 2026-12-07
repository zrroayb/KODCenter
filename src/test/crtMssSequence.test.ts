import { describe, expect, it } from "vitest";
import type { Candle, DealingRange } from "../lib/ict/types";
import { crtChochOptions, detectCrtChoch, sequenceMssReference } from "../lib/strategies/crt/crt.strategy";

// True MSS, full CRT Secrets sequence (setting mssReference "sequence", 2026-12-03).
// Short: High -> Low -> Higher High (sweep) -> the Low breaks.

const range: DealingRange = { high: 110, low: 100, midpoint: 105, source: "test" };
const bar = (index: number, open: number, high: number, low: number, close: number): Candle =>
  ({ time: Date.UTC(2026, 10, 2) + index * 15 * 60 * 1000, open, high, low, close, volume: 1, closed: true });

// Swing high 108.5 at 3, the low that built the higher high = 106.0 at 5, a shallower later
// pivot low 107.4 at 8, sweep to 110.6 at 10.
function shortSeries(): Candle[] {
  return [
    bar(0, 107, 107.6, 106.8, 107.4),
    bar(1, 107.4, 107.9, 107.1, 107.8),
    bar(2, 107.8, 108.2, 107.5, 108.0),
    bar(3, 108.0, 108.5, 107.7, 107.9), // swing high 108.5
    bar(4, 107.9, 108.0, 106.6, 106.8),
    bar(5, 106.8, 107.0, 106.0, 106.9), // lowest low 106.0
    bar(6, 106.9, 107.9, 106.7, 107.7),
    bar(7, 107.7, 108.1, 107.6, 107.9),
    bar(8, 107.9, 108.0, 107.4, 107.6), // shallow pivot low 107.4
    bar(9, 107.6, 108.4, 107.5, 108.3),
    bar(10, 108.3, 110.6, 108.2, 108.6), // sweep: higher high
    bar(11, 108.6, 108.7, 107.2, 107.3), // closes below 107.4 but not below 106.0
    bar(12, 107.3, 107.4, 105.4, 105.6) // closes below 106.0: sequence MSS
  ];
}
const read = (candles: Candle[], mss: "last-swing" | "sequence") =>
  detectCrtChoch({ candles, swings: [], range, direction: "short", manipulationIndex: 10, buffer: 0.05, averageRange: 1, reference: "pre-sweep", mss });

describe("True MSS: full sequence", () => {
  it("references the low that built the higher high, not the last shallow pivot", () => {
    const candles = shortSeries();
    expect(read(candles, "last-swing").reference).toEqual({ level: 107.4, candleIndex: 8 });
    expect(read(candles, "sequence").reference).toEqual({ level: 106.0, candleIndex: 5 });
  });

  it("breaking the shallow pivot is not the MSS; the close below the sequence low is", () => {
    const candles = shortSeries();
    expect(read(candles, "last-swing").structuralBreak?.candleIndex).toBe(11);
    expect(read(candles, "sequence").structuralBreak?.candleIndex).toBe(12);
    expect(read(candles.slice(0, 12), "sequence").structuralBreak).toBeUndefined();
  });

  it("a straight staircase into the sweep has no Low -> no MSS reference", () => {
    const rising = Array.from({ length: 10 }, (_, i) => bar(i, 104 + i * 0.4, 104.5 + i * 0.4, 103.8 + i * 0.4, 104.4 + i * 0.4));
    const candles = [...rising, bar(10, 108, 110.6, 107.9, 108.2)];
    expect(sequenceMssReference(candles, 10, "short", range, 0.4)).toBeUndefined();
  });

  it("long mirrors it: Low -> High -> Lower Low -> the High breaks", () => {
    const mirror = shortSeries().map((c) => ({ ...c, open: 210 - c.open, high: 210 - c.low, low: 210 - c.high, close: 210 - c.close }));
    const ref = sequenceMssReference(mirror, 10, "long", range, 0.4);
    expect(ref).toMatchObject({ level: 104.0, candleIndex: 5 });
  });

  it("is selectable; the default is last-swing since 2026-12-07 (CRT Secrets #5: the high that broke the low)", () => {
    expect(crtChochOptions({}).mss).toBe("last-swing");
    expect(crtChochOptions({ mssReference: "last-swing" }).mss).toBe("last-swing");
    expect(crtChochOptions({ mssReference: "sequence" }).mss).toBe("sequence");
  });
});
