import { describe, expect, it } from "vitest";
import type { Candle, MarketContext } from "../lib/ict/types";
import { crtKeyLevels } from "../lib/strategies/crt/htfCrt";

// CRT Secrets #6 (2026-12-07): candle opening prices are key levels — "down close candles as support,
// up close candles as resistance". A long (swept low) gets the opens of down-close D/W/M candles, a
// short (swept high) those of up-close ones; same three candles as the old highs/lows.
const DAY = 24 * 60 * 60 * 1000;
const t0 = Date.UTC(2026, 10, 2);
const day = (i: number, open: number, close: number): Candle =>
  ({ time: t0 + i * DAY, open, high: Math.max(open, close) + 1, low: Math.min(open, close) - 1, close, volume: 1, closed: true });

function context(): MarketContext {
  const daily = [day(0, 100, 105), day(1, 110, 104), day(2, 104, 108), day(3, 108, 107), { ...day(4, 107, 107), closed: false }];
  return { timeframes: { daily, weekly: [], monthly: [] } } as unknown as MarketContext;
}

describe("key level: candle opening prices (CRT Secrets #6)", () => {
  // A 4H C1 inside day 4: the higher candle containing it (day 4) is skipped, days 1-3 count.
  const c1Time = t0 + 4 * DAY + 4 * 60 * 60 * 1000;
  const levels = (direction?: "long" | "short") => crtKeyLevels(context(), "4h", c1Time, direction).filter((item) => item.timeframe === "1d").map((item) => item.level);

  it("a long gets the opens of down-close candles; a short those of up-close candles", () => {
    expect(levels("long")).toEqual(expect.arrayContaining([110, 108]));
    expect(levels("long")).not.toContain(104);
    expect(levels("short")).toContain(104);
    expect(levels("short")).not.toContain(110);
  });

  it("without a direction only the old highs/lows count (keyLevelOpens off)", () => {
    expect(levels()).toHaveLength(6);
    expect(levels()).not.toContain(110);
  });
});
