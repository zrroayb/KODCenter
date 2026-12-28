import { describe, expect, it } from "vitest";
import { missedAlerts } from "../../scripts/alert-ledger";
import { alertableCrtSignals, alertableReadySignals, isFxHoliday, type ScanRuntimeResult } from "../lib/runtime/scanRuntime";
import type { TradingSignal } from "../lib/ict/types";

// Owner decision 2026-12-27: no new FX alerts on 25 December and 1 January (New York day).
const christmas = Date.parse("2026-12-25T15:00:00Z");
const nextDay = Date.parse("2026-12-26T15:00:00Z");
const result = (signals: TradingSignal[]): ScanRuntimeResult => ({ signals, hiddenSignals: [], inactiveSignals: [], allSignals: signals, rejected: [] });
const ready = (symbol: string, filledAt: number) => ({
  id: symbol, symbol, direction: "long", stage: "ready", crtAnchor: { rangeTf: "1d", rangeHigh: 2, rangeLow: 1 },
  evidence: [{ id: "entry", time: filledAt }], plan: { entry: 1 }
}) as unknown as TradingSignal;

describe("FX holidays", () => {
  it("uses the New York day and only FX pairs", () => {
    expect(isFxHoliday("EURUSD", Date.parse("2026-12-25T04:59:00Z"))).toBe(false);
    expect(isFxHoliday("EURUSD", Date.parse("2026-12-25T05:00:00Z"))).toBe(true);
    expect(isFxHoliday("EURUSD", Date.parse("2026-12-26T04:59:00Z"))).toBe(true);
    expect(isFxHoliday("EURUSD", Date.parse("2026-12-26T05:00:00Z"))).toBe(false);
    expect(isFxHoliday("USDJPY", Date.parse("2027-01-01T12:00:00Z"))).toBe(true);
    for (const symbol of ["XAUUSD", "NAS100", "BTCUSD"]) expect(isFxHoliday(symbol, christmas)).toBe(false);
  });

  it("a READY filled on the holiday is not sent that day or late the day after", () => {
    const signals = [ready("EURUSD", christmas), ready("BTCUSD", christmas)];
    for (const now of [christmas, nextDay]) expect(alertableReadySignals(result(signals), now).map((item) => item.symbol)).toEqual(["BTCUSD"]);
    expect(alertableReadySignals(result([ready("EURUSD", nextDay)]), nextDay)).toHaveLength(1);
  });

  it("a CRT heads-up waits for the holiday to end", () => {
    const formed = { id: "c", symbol: "EURUSD", stage: "watch", crtAnchor: { crtFormed: true, rangeTf: "1w" } } as unknown as TradingSignal;
    expect(alertableCrtSignals(result([formed]), christmas)).toHaveLength(0);
    expect(alertableCrtSignals(result([formed]), nextDay)).toHaveLength(1);
  });

  it("the missed-alert check does not report it", () => {
    const missed = missedAlerts([{ signal: ready("EURUSD", christmas), time: christmas }, { signal: ready("BTCUSD", christmas), time: christmas }], new Set(), nextDay);
    expect(missed.map((item) => item.symbol)).toEqual(["BTCUSD"]);
  });
});
