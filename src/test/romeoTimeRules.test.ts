// Measurement tools of 2026-12-28: "no entry in Candle 3's first quarter" (c3FirstQuarter: "skip", default off)
// and the 9:00 New York model (scripts/nine-am.ts). Neither is live.
import { describe, expect, it } from "vitest";
import { parseFxcm, to15m } from "../../scripts/fxcmHistory";
import { modelOneTrade, modelTradeR } from "../../scripts/nine-am";
import type { Candle } from "../lib/ict/types";
import { candle3QuarterEnd, crtStrategy } from "../lib/strategies/crt/crt.strategy";
import { auditShortScenario } from "./crtAuditScenario";

const M15 = 15 * 60_000;
const HOUR = 4 * M15;

describe("c3FirstQuarter", () => {
  const read = (settings: Record<string, string>, after?: Array<[number, number, number, number]>) => {
    const { context, c3Open } = auditShortScenario({ after });
    const signal = crtStrategy.scan({ context, settings: { ...crtStrategy.defaultSettings, useExecutionCosts: false, c3Open: "off", ...settings } })
      .signals.find((item) => item.direction === "short" && item.crtAnchor?.rangeTf === "4h")!;
    return { signal, c3Open };
  };
  const quiet: [number, number, number, number] = [99.4, 99.5, 99.2, 99.3];

  it("default: the retest in Candle 3's first hour is the entry", () => {
    expect(read({}).signal.plan.entryStatus).toBe("confirmed");
  });

  it("skip: that retest is no entry, the setup keeps waiting", () => {
    expect(read({ c3FirstQuarter: "skip" }).signal.plan.entryStatus).toBe("pending");
  });

  it("skip: a retest after the first quarter is the entry", () => {
    const { signal, c3Open } = read({ c3FirstQuarter: "skip" }, [quiet, quiet, quiet, quiet, [99.3, 100.0, 99.2, 99.5]]);
    expect(signal.plan.entryStatus).toBe("confirmed");
    expect(signal.evidence.find((item) => item.id === "entry")!.time! + M15).toBeGreaterThanOrEqual(c3Open + HOUR);
  });

  it("a quarter of an FX week is a quarter of its five trading days", () => {
    const window = { start: 0, end: 7 * 24 * HOUR, shift: 0 };
    expect(candle3QuarterEnd(window, 0, "1w")).toBe(30 * HOUR);
    expect(candle3QuarterEnd(window, 0, "1w", true)).toBe(42 * HOUR);
  });
});

describe("9:00 model", () => {
  const bar = (index: number, open: number, high: number, low: number, close: number): Candle => ({ time: index * M15, open, high, low, close, volume: 1, closed: true });
  const c1 = { open: 1.098, high: 1.103, low: 1.095 }; // EQ 1.099, C1 open 1.098 = T2
  const before = Array.from({ length: 30 }, (_, i) => bar(i, 1.1022, 1.1025, 1.102, 1.1022));
  const sweep = bar(30, 1.1022, 1.1034, 1.1021, 1.103);
  const confirm = bar(31, 1.103, 1.1031, 1.1018, 1.102);

  it("sweep of the earlier high, then a close through the sweep candle's body → short at that close", () => {
    const window = [bar(30, 1.1019, 1.1022, 1.1018, 1.1022), { ...sweep, time: 31 * M15 }, { ...confirm, time: 32 * M15 }];
    const trade = modelOneTrade("EURUSD", [...before, ...window], 30, 33, c1, "short")!;
    expect(trade.entry).toBe(1.102);
    expect(trade.stop).toBeGreaterThan(1.1034);
    expect(trade.targets[0]).toBeCloseTo(1.099);
    expect(trade.targets[1]).toBe(1.098);
  });

  it("no sweep, or an entry below the 9:00 open → no short", () => {
    expect(modelOneTrade("EURUSD", [...before, bar(30, 1.1022, 1.1029, 1.1015, 1.1016)], 30, 31, c1, "short")).toBeUndefined();
    expect(modelOneTrade("EURUSD", [...before, sweep, confirm], 30, 32, c1, "short")).toBeUndefined();
  });

  it("exit: half at T1, the rest at T2, or the original stop", () => {
    const trade = { time: 0, direction: "short" as const, entry: 10, stop: 11, targets: [9, 8] as [number, number], entryIndex: 0 };
    const first = bar(0, 10, 10, 10, 10);
    expect(modelTradeR(trade, [first, bar(1, 10, 11, 9, 10)])).toBe(-1);
    expect(modelTradeR(trade, [first, bar(1, 10, 10.5, 9, 9), bar(2, 9, 11, 9, 10)])).toBe(0);
    expect(modelTradeR(trade, [first, bar(1, 10, 10.5, 8, 9)])).toBe(1.5);
  });
});

describe("FXCM archive", () => {
  it("reads 1m bid/ask rows as 15m candles at the middle price", () => {
    const candles = to15m(parseFxcm("DateTime,BidOpen,BidHigh,BidLow,BidClose,AskOpen,AskHigh,AskLow,AskClose\n10/06/2019 21:00:00.000,1,3,1,2,2,4,2,3\n10/06/2019 21:14:00.000,2,5,2,4,3,6,3,5\n10/06/2019 21:15:00.000,4,4,4,4,5,5,5,5\n"));
    expect(candles.map((candle) => [new Date(candle.time).toISOString(), candle.open, candle.high, candle.low, candle.close])).toEqual([
      ["2019-10-06T21:00:00.000Z", 1.5, 5.5, 1.5, 4.5], ["2019-10-06T21:15:00.000Z", 4.5, 4.5, 4.5, 4.5]]);
  });
});
