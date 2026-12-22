import { describe, expect, it } from "vitest";
import { __runtimeReplayInternals } from "../lib/backtest/runtimeReplay";
import { createDemoMarkets } from "../data/demoData";
import type { Candle } from "../lib/ict/types";

const H = 3_600_000;
const bar = (time: number, open: number): Candle => ({ time, open, high: open + 1, low: open - 1, close: open, volume: 1, closed: true });

// Replay's forming week must open where the live one does (AUDUSD 1W 2025-04-29, found by trade-audit).
describe("replay: the forming week's open", () => {
  const monday = Date.UTC(2026, 8, 28);
  const week = 7 * 24 * H;
  const market = (symbol: "EURUSD" | "BTCUSD") => {
    const base = createDemoMarkets().find((item) => item.symbol === symbol)!;
    const m15 = [bar(monday - 52 * H, 5), bar(monday - 2 * H, 10), bar(monday - H, 11), bar(monday, 20), bar(monday + H, 21)];
    return { ...base, timeframes: { ...base.timeframes, m15, weekly: [bar(monday - 2 * week, 1), bar(monday - week, 2), bar(monday, 10)] } };
  };
  it("FX: the Sunday evening session opens the week", () => {
    expect(__runtimeReplayInternals.timeframesAt(market("EURUSD"), monday + 3 * H).weekly.at(-1)!.open).toBe(10);
  });
  it("crypto: the week opens Monday 00:00 UTC", () => {
    expect(__runtimeReplayInternals.timeframesAt(market("BTCUSD"), monday + 3 * H).weekly.at(-1)!.open).toBe(20);
  });
});
