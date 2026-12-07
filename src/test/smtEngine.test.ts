import { describe, expect, it } from "vitest";
import type { Candle } from "../lib/ict/types";
import { SMT_DATA_SYMBOLS, SYMBOL_SPEC } from "../lib/ict/symbolSpec";
import { attachSmtDivergences } from "../lib/intelligence/smtEngine";
import { crtStrategy } from "../lib/strategies/crt/crt.strategy";
import { createStructureContext } from "./strategyFixtures";

function candlesWithLatest(indexPatch: Partial<Candle>): Candle[] {
  const now = Date.UTC(2026, 5, 30, 12, 0);
  return Array.from({ length: 24 }, (_, index) => {
    const base: Candle = {
      time: now + index * 15 * 60 * 1000,
      open: 100,
      high: 100.4,
      low: 99.6,
      close: 100,
      volume: 1000 + index
    };
    return index === 23 ? { ...base, ...indexPatch } : base;
  });
}

describe("SMT engine", () => {
  it("detects bearish SMT when one FX pair sweeps buy-side and the partner does not confirm", () => {
    const eurCandles = candlesWithLatest({ high: 101.2, close: 100.2 });
    const gbpCandles = candlesWithLatest({ high: 100.35, close: 100.1 });
    const contexts = attachSmtDivergences([
      createStructureContext({ symbol: "EURUSD", timeframes: { monthly: eurCandles, weekly: eurCandles, daily: eurCandles, h4: eurCandles, h1: eurCandles, m15: eurCandles, m5: eurCandles } }),
      createStructureContext({ symbol: "GBPUSD", timeframes: { monthly: gbpCandles, weekly: gbpCandles, daily: gbpCandles, h4: gbpCandles, h1: gbpCandles, m15: gbpCandles, m5: gbpCandles } })
    ]);

    expect(contexts[0].smtDivergences[0]).toMatchObject({
      partner: "GBPUSD",
      direction: "short",
      side: "buy-side"
    });
  });

  it("detects bullish SMT when one FX pair sweeps sell-side and the partner does not confirm", () => {
    const eurCandles = candlesWithLatest({ low: 98.8, close: 99.9 });
    const gbpCandles = candlesWithLatest({ low: 99.65, close: 100 });
    const contexts = attachSmtDivergences([
      createStructureContext({ symbol: "EURUSD", timeframes: { monthly: eurCandles, weekly: eurCandles, daily: eurCandles, h4: eurCandles, h1: eurCandles, m15: eurCandles, m5: eurCandles } }),
      createStructureContext({ symbol: "GBPUSD", timeframes: { monthly: gbpCandles, weekly: gbpCandles, daily: gbpCandles, h4: gbpCandles, h1: gbpCandles, m15: gbpCandles, m5: gbpCandles } })
    ]);

    expect(contexts[0].smtDivergences[0]).toMatchObject({
      partner: "GBPUSD",
      direction: "long",
      side: "sell-side"
    });
  });

  const ctx = (symbol: "EURUSD" | "GBPUSD" | "DXY" | "AUDUSD", candles: Candle[]) =>
    createStructureContext({ symbol, timeframes: { monthly: candles, weekly: candles, daily: candles, h4: candles, h1: candles, m15: candles, m5: candles } });

  // CRT Secrets #6 (2026-12-07): "euro took the low while the dollar did not take the high" — DXY is
  // an inverse partner, loaded as SMT-only data and never returned as a context of its own.
  it("EURUSD–DXY is an inverse pair: EUR takes the low while DXY does not take the high = bullish SMT", () => {
    const eur = ctx("EURUSD", candlesWithLatest({ low: 98.8, close: 99.9 }));
    const dxyNoHigh = ctx("DXY", candlesWithLatest({ high: 100.35, close: 100.1 }));
    const dxyHigh = ctx("DXY", candlesWithLatest({ high: 101.3, close: 101 }));
    const withSmt = attachSmtDivergences([eur], [{ symbol: "DXY", timeframes: dxyNoHigh.timeframes }]);
    expect(withSmt).toHaveLength(1);
    expect(withSmt[0].smtDivergences[0]).toMatchObject({ partner: "DXY", direction: "long", side: "sell-side" });
    expect(withSmt[0].smtDivergences[0].note).toContain("DXY high teyit etmedi");
    // DXY confirming with its own high is no divergence.
    expect(attachSmtDivergences([eur], [dxyHigh])[0].smtDivergences.filter((item) => item.partner === "DXY")).toHaveLength(0);
  });

  it("only the source's pairs remain; SMT-only data is never scanned", () => {
    expect(SYMBOL_SPEC.EURUSD.smtPartners).toEqual(["DXY", "GBPUSD"]);
    expect(SYMBOL_SPEC.NAS100.smtPartners).toEqual(["ES", "YM"]);
    expect(SYMBOL_SPEC.XAUUSD.smtPartners).toEqual(["XAGUSD"]);
    expect(SYMBOL_SPEC.BTCUSD.smtPartners).toEqual(["ETHUSD"]);
    expect(SYMBOL_SPEC.AUDUSD.smtPartners).toEqual([]);
    expect(SYMBOL_SPEC.SOLUSD.smtPartners).toEqual([]);
    expect(SMT_DATA_SYMBOLS).toEqual(["DXY", "XAGUSD", "ES", "YM"]);
    const dxy = ctx("DXY", candlesWithLatest({ high: 101.2, close: 100.2 }));
    expect(crtStrategy.scan({ context: dxy, settings: crtStrategy.defaultSettings }).signals).toHaveLength(0);
    // AUDUSD has no SMT partner in the source any more.
    const aud = attachSmtDivergences([ctx("AUDUSD", candlesWithLatest({ high: 101.2, close: 100.2 })), ctx("EURUSD", candlesWithLatest({ high: 100.35 }))]);
    expect(aud[0].smtDivergences).toHaveLength(0);
  });
});
