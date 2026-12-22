// Measurement option candle3Plus "on" (2026-12-22, Romeo "entries in candle three plus"): a CRT whose Candle 3
// closed without an entry keeps looking for one until T2 trades, a range candle closes outside C1 or six
// range candles have passed since C2. Default off: Candle 3 only.
import { describe, expect, it } from "vitest";
import type { Candle, MarketContext } from "../lib/ict/types";
import { candle3PlusWindow, crtStrategy } from "../lib/strategies/crt/crt.strategy";
import { auditShortScenario } from "./crtAuditScenario";

const M15 = 15 * 60 * 1000;
const H4 = 16 * M15;
type Ohlc = [number, number, number, number];
const bar = (time: number, [o, h, l, c]: Ohlc, closed = true): Candle => ({ time, open: o / 100, high: h / 100, low: l / 100, close: c / 100, volume: 1000, closed });

// C3 never reaches the entry (99.9); the retest comes in Candle 4. `c3Low` = the lowest print of C3.
function retestInC4(c3Low = 98.9, retest = true): MarketContext {
  const { context, c3Open } = auditShortScenario({ retestHigh: 99.3, retestClose: 99.1, after: Array.from({ length: 15 }, (_, i): Ohlc => [99.0, 99.2, i === 7 ? c3Low : 98.9, 99.0]) });
  const c4 = c3Open + H4;
  const extra = [bar(c4, [99.0, 99.3, 98.9, 99.2]), bar(c4 + M15, retest ? [99.2, 100.0, 99.1, 99.5] : [99.2, 99.3, 99.1, 99.2]), bar(c4 + 2 * M15, [99.5, 99.6, 99.3, 99.4])];
  const m15 = [...context.timeframes.m15, ...extra];
  const h4 = [...context.timeframes.h4.slice(0, -1), { ...context.timeframes.h4.at(-1)!, closed: true }, bar(c4, [99.0, 100.0, 98.9, 99.4], false)];
  return { ...context, timeframes: { ...context.timeframes, h4, m15, m5: m15 } };
}

const short = (context: MarketContext, settings: Record<string, string>) => crtStrategy.scan({
  context, settings: { ...crtStrategy.defaultSettings, useExecutionCosts: false, c3Open: "off", eqBeforeEntry: "t2-only", ...settings }
}).signals.find((item) => item.direction === "short" && item.crtAnchor?.rangeTf === "4h" && Math.abs((item.crtAnchor.rangeHigh ?? 0) - 1.01) < 1e-6);

describe("candle3Plus", () => {
  it("default: a retest in Candle 4 is no entry", () => {
    const signal = short(retestInC4(), {})!;
    expect(signal.plan.entryStatus).toBe("pending");
    expect(signal.stage).toBe("missed");
  });

  it("on: the Candle 4 retest is the entry, with the stop at the sweep's extreme", () => {
    const signal = short(retestInC4(), { candle3Plus: "on" })!;
    expect(signal.plan.entryStatus).toBe("confirmed");
    expect(signal.plan.stopLoss).toBeGreaterThan(1.016);
  });

  it("on: still waiting in Candle 4 while nothing ended the setup", () => {
    expect(short(retestInC4(98.9, false), { candle3Plus: "on" })!.stage).toBe("watch");
  });

  it("on: T2 traded first → no entry", () => {
    expect(short(retestInC4(95.5), { candle3Plus: "on" })?.plan.entryStatus).not.toBe("confirmed");
  });

  it("changes nothing when the entry fills inside Candle 3", () => {
    const { context } = auditShortScenario({});
    expect(short(context, { candle3Plus: "on" })!.plan).toEqual(short(context, {})!.plan);
  });

  it("the window ends with the 6th range candle after C2, known or not yet printed", () => {
    const t0 = Date.UTC(2026, 5, 10);
    const candles = Array.from({ length: 10 }, (_, i) => bar(t0 + i * H4, [1, 2, 0, 1]));
    const raid = { time: t0 + H4, closed: true };
    expect(candle3PlusWindow(candles, raid, "4h")!.end).toBe(t0 + 8 * H4);
    expect(candle3PlusWindow(candles.slice(0, 2), raid, "4h")!.end).toBe(t0 + 8 * H4);
    expect(candle3PlusWindow(candles.slice(0, 4), raid, "4h")!.end).toBe(t0 + 8 * H4);
  });
});
