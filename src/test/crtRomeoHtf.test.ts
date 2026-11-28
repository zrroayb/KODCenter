import { describe, expect, it } from "vitest";
import type { Candle, MarketContext } from "../lib/ict/types";
import { evaluateCrtHtfAlignment } from "../lib/strategies/crt/crt.strategy";
import { crtSwingKeyLevels } from "../lib/strategies/crt/htfCrt";
import { decideHtfAndKeyLevel, type VariantStats } from "../../scripts/crtFunnelGates";

const DAY = 86_400_000;
const candle = (i: number, high: number, low: number, close = (high + low) / 2): Candle =>
  ({ time: Date.UTC(2026, 9, 1) + i * DAY, open: close, high, low, close, volume: 1, closed: true });

// Daily: a clear swing high at index 4 (105), trending candles otherwise, no active CRT.
const daily = [candle(0, 101, 99), candle(1, 102, 100), candle(2, 103, 101), candle(3, 104, 102), candle(4, 105, 103), candle(5, 104, 102), candle(6, 103.5, 101.5), candle(7, 103, 101), candle(8, 102.8, 101.2)];
const context = {
  timeframes: { daily, weekly: [], monthly: [] },
  bias: { daily: "bearish", weekly: "neutral", monthly: "neutral" }
} as unknown as MarketContext;

describe("Romeo HTF variants", () => {
  it("keyLevel swing finds the HTF swing high before C1", () => {
    const levels = crtSwingKeyLevels(context, "4h", daily[8].time + DAY);
    expect(levels).toContainEqual({ level: 105, timeframe: "1d" });
  });

  it("htfDirection trend: structural bias aligns when no D/W/M CRT is active; default does not", () => {
    expect(evaluateCrtHtfAlignment(context, "4h", "short").aligned).toBe(false);
    expect(evaluateCrtHtfAlignment(context, "4h", "short", "trend").aligned).toBe(true);
    expect(evaluateCrtHtfAlignment(context, "4h", "long", "trend").aligned).toBe(false);
  });

  it("pre-registered rule: V9 at the faithfulness threshold, V8 must not be worse than V3", () => {
    const row = (variant: string, readyMean: number, rMean: number) => ({ variant, readyMean, rMean } as VariantStats);
    const decision = decideHtfAndKeyLevel([row("V3", 7, 1.5), row("V8", 9, 1.4), row("V9", 6, 0.2)]);
    expect(decision.keyLevel).toBe(true);
    expect(decision.htfTrend).toBe(false);
    expect(decideHtfAndKeyLevel([row("V3", 7, 1.5), row("V8", 9, 1.6)]).htfTrend).toBe(true);
  });
});
