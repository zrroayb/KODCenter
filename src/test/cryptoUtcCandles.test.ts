import { describe, expect, it } from "vitest";
import { aggregateCandles } from "../lib/data/candleAggregation";
import type { Candle } from "../lib/ict/types";

// Crypto 4H = Binance / TradingView UTC candles (00/04/08… UTC), 2026-12-06. A SOL alert was built on
// a New York-anchored 22:00 UTC "C1" that no crypto chart shows.
const HOUR = 3600_000;
const start = Date.UTC(2026, 11, 5, 18);
const h1: Candle[] = Array.from({ length: 12 }, (_, i) => ({ time: start + i * HOUR, open: 100 + i, high: 101 + i, low: 99 + i, close: 100.5 + i, volume: 1, closed: true }));

describe("crypto 4H buckets", () => {
  it("utc: 4H candles open at 16/20/00/04 UTC", () => {
    const opens = aggregateCandles(h1, "4h", { utc: true }).map((candle) => new Date(candle.time).getUTCHours());
    expect(opens).toEqual([16, 20, 0, 4]);
  });
  it("FX default keeps the New York-close anchor (22/02 UTC in winter)", () => {
    const opens = aggregateCandles(h1, "4h").map((candle) => new Date(candle.time).getUTCHours());
    expect(opens).toEqual([18, 22, 2]);
  });
});
