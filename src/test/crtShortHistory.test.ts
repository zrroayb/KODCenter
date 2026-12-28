import { describe, expect, it } from "vitest";
import { evaluateSignalOutcome } from "../lib/intelligence/outcomeEngine";
import { executionCandlesSince } from "../lib/strategies/crt/crt.strategy";
import type { Candle, MarketContext, TradePlan } from "../lib/ict/types";

// ZECUSD 1M long, 2026-12-26: filled 3 Dec, stop broken 14 Dec, 15m history started days later.
const DAY = 24 * 60 * 60 * 1000;
const M15 = 15 * 60 * 1000;
const day = (d: number, high: number, low: number, close: number, closed = true): Candle => ({ time: Date.UTC(2026, 11, d), open: close, high, low, close, volume: 1, closed });
const daily = [day(3, 980, 682, 944), day(4, 985, 853, 913), day(10, 817, 742, 748), day(14, 730, 605, 633), day(20, 709, 652, 667), day(21, 670, 609, 610, false)];
const m15 = Array.from({ length: 8 }, (_, i): Candle => ({ time: Date.UTC(2026, 11, 20, 6) + i * M15, open: 700, high: 705, low: 695, close: 700, volume: 1, closed: true }));
const plan = { entry: 944, stopLoss: 647, riskDistance: 297, targets: [1243, 1698] } as unknown as TradePlan;
const outcome = (candles: Candle[]) => evaluateSignalOutcome({ timeframes: { m15: candles, m5: [] } } as unknown as MarketContext, "long", plan, 0);

describe("a fill older than the 15m history", () => {
  const start = daily[0].time + DAY;

  it("sees the stop hit in the gap", () => {
    expect(outcome(m15).status).not.toBe("stopped"); // the bug
    const { candles, added } = executionCandlesSince(m15, daily, start);
    expect(added).toBe(4); // closed candles after the fill that open before the first 15m candle
    expect(outcome(candles).status).toBe("stopped");
  });

  it("leaves a fill inside the 15m history alone", () => {
    expect(executionCandlesSince(m15, daily, m15[2].time)).toEqual({ candles: m15, added: 0 });
  });
});
