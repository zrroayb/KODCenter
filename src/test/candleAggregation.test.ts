import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Candle } from "../lib/ict/types";
import { aggregateCandles, setNyDailyAnchorHour } from "../lib/data/candleAggregation";
import { latestClosed } from "../lib/ict/candles";

function candle(time: number, open: number, high: number, low: number, close: number): Candle {
  return { time, open, high, low, close, volume: 10 };
}

describe("candle aggregation", () => {
  it("keeps the latest higher-timeframe bucket forming until its real end", () => {
    const start = Date.UTC(2026, 6, 10, 8, 0);
    const source = Array.from({ length: 6 }, (_, index) => ({
      time: start + index * 5 * 60 * 1000,
      open: 100,
      high: 101,
      low: 99,
      close: 100,
      volume: 1,
      closed: true
    }));

    const h1 = aggregateCandles(source, "1h");

    expect(h1.at(-1)?.closed).toBe(false);
  });

  it("aggregates lower timeframe candles into OHLCV buckets", () => {
    const start = Date.UTC(2026, 5, 30, 8, 0);
    const candles = [
      candle(start, 100, 104, 99, 103),
      candle(start + 5 * 60 * 1000, 103, 106, 102, 105),
      candle(start + 10 * 60 * 1000, 105, 107, 101, 102),
      candle(start + 15 * 60 * 1000, 102, 103, 98, 99)
    ];

    const aggregated = aggregateCandles(candles, "15m");

    expect(aggregated).toHaveLength(2);
    expect(aggregated[0]).toMatchObject({
      time: start,
      open: 100,
      high: 107,
      low: 99,
      close: 102,
      volume: 30
    });
    expect(aggregated[1]).toMatchObject({
      time: start + 15 * 60 * 1000,
      open: 102,
      high: 103,
      low: 98,
      close: 99,
      volume: 10
    });
  });

  it("keeps forming state through aggregation and skips it for closed-candle decisions", () => {
    const start = Date.UTC(2026, 6, 12, 17, 0);
    const source = [
      { ...candle(start, 100, 102, 99, 101), closed: true },
      { ...candle(start + 60 * 60 * 1000, 101, 103, 100, 102), closed: false }
    ];
    const aggregated = aggregateCandles(source, "4h");

    expect(aggregated[0].closed).toBe(false);
    expect(latestClosed(source).time).toBe(start);
  });
});

describe("weekly bucket and the Sunday open", () => {
  // 2026-09-18 Fri, 2026-09-20 Sun, 2026-09-21 Mon.
  const fri = candle(Date.UTC(2026, 8, 18), 100, 101, 99, 100);
  const sun = candle(Date.UTC(2026, 8, 20), 100, 130, 99, 120);
  const mon = candle(Date.UTC(2026, 8, 21), 120, 121, 110, 115);

  it("FX/futures: a Sunday-session bar opens the NEW week and never pollutes last week's high", () => {
    const weeks = aggregateCandles([fri, sun, mon], "1w", { sundayOpensWeek: true });
    expect(weeks).toHaveLength(2);
    expect(weeks[0].high).toBe(101);
    expect(weeks[1].time).toBe(Date.UTC(2026, 8, 21));
    expect(weeks[1].open).toBe(100);
    expect(weeks[1].high).toBe(130);
  });

  it("crypto keeps the Monday–Sunday UTC week", () => {
    const weeks = aggregateCandles([fri, sun, mon], "1w");
    expect(weeks[0].high).toBe(130);
    expect(weeks[1].high).toBe(121);
  });
});

describe("New York-close daily (old 17:00 reading, funnel --daily-anchor ny-close)", () => {
  const HOUR = 60 * 60 * 1000;
  beforeAll(() => setNyDailyAnchorHour(17));
  afterAll(() => setNyDailyAnchorHour(0));
  // Hourly bars from Wed 2026-09-23 18:00 UTC to Thu 23:00 UTC (EDT: 17:00 NY = 21:00 UTC).
  const start = Date.UTC(2026, 8, 23, 18);
  const h1 = Array.from({ length: 30 }, (_, i) => {
    const time = start + i * HOUR;
    // A spike at 22:00 UTC Wed (= Thursday's NY session) must land in Thursday's candle.
    const high = time === Date.UTC(2026, 8, 23, 22) ? 150 : 101;
    return { time, open: 100, high, low: 99, close: 100, volume: 1, closed: true };
  });

  it("buckets 17:00 NY -> 17:00 NY, not UTC midnight", () => {
    const days = aggregateCandles(h1, "1d");
    expect(days.map((d) => d.time)).toEqual([Date.UTC(2026, 8, 22, 21), Date.UTC(2026, 8, 23, 21), Date.UTC(2026, 8, 24, 21)]);
    expect(days[1].high).toBe(150); // the evening spike belongs to the NEXT trade day
    expect(days[0].high).toBe(101);
  });

  it("a NY session opening the evening before still counts in its trade week / month", () => {
    // Session for Thu 2026-10-01 opens Wed 2026-09-30 21:00 UTC -> October, not September.
    const oct1 = candle(Date.UTC(2026, 8, 30, 21), 100, 200, 99, 100);
    const sep30 = candle(Date.UTC(2026, 8, 29, 21), 100, 101, 99, 100);
    const months = aggregateCandles([sep30, oct1], "1M");
    expect(months.map((m) => m.time)).toEqual([Date.UTC(2026, 8, 1), Date.UTC(2026, 9, 1)]);
    expect(months[1].high).toBe(200);
    // Monday's session opens Sunday 21:00 UTC -> same week as the rest of Mon-Fri.
    const monSession = candle(Date.UTC(2026, 8, 20, 21), 100, 120, 99, 100);
    const friSession = candle(Date.UTC(2026, 8, 24, 21), 100, 101, 99, 100);
    const lastFri = candle(Date.UTC(2026, 8, 17, 21), 100, 101, 99, 100);
    const weeks = aggregateCandles([lastFri, monSession, friSession], "1w", { sundayOpensWeek: true });
    expect(weeks).toHaveLength(2);
    expect(weeks[1].high).toBe(120);
  });

  it("nyCloseDaily keeps Yahoo's old bars and replaces the 1h-covered days", async () => {
    const { nyCloseDaily } = await import("../lib/data/yahooProvider");
    const yahoo = [candle(Date.UTC(2026, 8, 22), 1, 2, 0.5, 1), candle(Date.UTC(2026, 8, 23), 1, 2, 0.5, 1), candle(Date.UTC(2026, 8, 24), 1, 2, 0.5, 1)];
    const merged = nyCloseDaily(yahoo, h1);
    // First 1h bucket (partial, Wed session) dropped; Thu + Fri sessions rebuilt from 1h.
    expect(merged.map((d) => d.time)).toEqual([Date.UTC(2026, 8, 22), Date.UTC(2026, 8, 23), Date.UTC(2026, 8, 23, 21), Date.UTC(2026, 8, 24, 21)]);
    expect(merged[2].high).toBe(150);
  });
});

describe("last week closes when the new week's first session opens (2026-12-07)", () => {
  it("marks last week closed on Monday while Monday's New York session is still forming", () => {
    // NY-close daily sessions open 22:00 UTC the evening before their trade day.
    const sessions = [
      Date.UTC(2026, 10, 29, 22), Date.UTC(2026, 10, 30, 22), Date.UTC(2026, 11, 1, 22), Date.UTC(2026, 11, 2, 22), Date.UTC(2026, 11, 3, 22), // Mon–Fri week of Nov 30
      Date.UTC(2026, 11, 6, 22) // Monday Dec 7 session, opened Sunday 22:00 UTC, still forming
    ];
    const daily = sessions.map((time, index) => ({ time, open: 1, high: 2, low: 0.5, close: 1.5, volume: 1, closed: index < sessions.length - 1 }));
    const weekly = aggregateCandles(daily, "1w", { sundayOpensWeek: true });
    expect(weekly.map((candle) => [new Date(candle.time).toISOString().slice(0, 10), candle.closed])).toEqual([["2026-11-30", true], ["2026-12-07", false]]);
  });
});

describe("New York midnight daily (default since 2026-12-13, Romeo)", () => {
  it("anchors the FX daily at 00:00 New York and leaves the Sunday stub out of the daily series", async () => {
    const { withoutSundayStubs } = await import("../lib/data/yahooProvider");
    const start = Date.UTC(2026, 0, 11, 22); // Sunday 11 Jan 2026 17:00 NY (winter, UTC-5): FX week opens
    const h1 = Array.from({ length: 60 }, (_, i) => ({ time: start + i * 3600000, open: 1, high: 2, low: 0.5, close: 1.5, volume: 1 }));
    const hourNy = (time: number) => (new Date(time).getUTCHours() + 24 - 5) % 24;
    const days = aggregateCandles(h1, "1d");
    expect(new Set(days.map((day) => hourNy(day.time)))).toEqual(new Set([0]));
    expect(days[0].time).toBe(Date.UTC(2026, 0, 11, 5)); // Sunday stub (17:00–24:00 NY)
    const daily = withoutSundayStubs(days);
    expect(daily[0].time).toBe(Date.UTC(2026, 0, 12, 5)); // Monday 00:00 NY = Candle 3 open on a daily CRT
    expect(aggregateCandles(days, "1w", { sundayOpensWeek: true })).toHaveLength(1); // the week keeps Sunday's hours
  });
});
