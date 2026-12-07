import type { Candle, MarketContext, MarketSymbol, SmtDivergence, TradeDirection } from "../ict/types";
import { SYMBOL_SPEC } from "../ict/symbolSpec";

// What SMT reads from a partner: its symbol and execution candles. A MarketContext is one; the
// SMT-only data (DXY, silver, ES, YM) is passed as plain series — no full market read needed.
export type SmtSeries = { symbol: MarketSymbol; timeframes: { m15: Candle[]; m5: Candle[] } };

function executionCandles(context: SmtSeries): Candle[] {
  return context.timeframes.m15.length ? context.timeframes.m15 : context.timeframes.m5;
}

function priorHigh(candles: Candle[], endIndex: number, lookback: number): number {
  const start = Math.max(0, endIndex - lookback);
  const sample = candles.slice(start, endIndex);
  return sample.length ? Math.max(...sample.map((candle) => candle.high)) : candles[endIndex]?.high ?? 0;
}

function priorLow(candles: Candle[], endIndex: number, lookback: number): number {
  const start = Math.max(0, endIndex - lookback);
  const sample = candles.slice(start, endIndex);
  return sample.length ? Math.min(...sample.map((candle) => candle.low)) : candles[endIndex]?.low ?? 0;
}

function toleranceFor(level: number): number {
  return Math.max(Math.abs(level) * 0.00002, 0.000001);
}

// Inverse partner (EURUSD–DXY, CRT Secrets #6: "euro took the low while the dollar did not take the
// high"): mirror its prices so the same "did the partner confirm?" check reads the opposite side.
function mirrored(candles: Candle[]): Candle[] {
  return candles.map((candle) => ({ ...candle, open: -candle.open, high: -candle.low, low: -candle.high, close: -candle.close }));
}

function latestAlignedIndex(primary: Candle[], partner: Candle[]): number {
  const latestTime = primary[primary.length - 1]?.time;
  if (typeof latestTime !== "number") return Math.min(primary.length, partner.length) - 1;
  const exact = partner.findIndex((candle) => candle.time === latestTime);
  return exact >= 0 ? exact : Math.min(primary.length, partner.length) - 1;
}

function divergenceForSide(input: {
  context: MarketContext;
  partner: SmtSeries;
  primaryCandles: Candle[];
  partnerCandles: Candle[];
  primaryIndex: number;
  partnerIndex: number;
  side: "buy-side" | "sell-side";
  lookback: number;
  inverse?: boolean;
}): SmtDivergence | undefined {
  const primary = input.primaryCandles[input.primaryIndex];
  const partner = input.partnerCandles[input.partnerIndex];
  if (!primary || !partner) return undefined;

  if (input.side === "buy-side") {
    const localLevel = priorHigh(input.primaryCandles, input.primaryIndex, input.lookback);
    const partnerLevel = priorHigh(input.partnerCandles, input.partnerIndex, input.lookback);
    const primaryBreaks = primary.high > localLevel + toleranceFor(localLevel);
    const partnerConfirms = partner.high > partnerLevel + toleranceFor(partnerLevel);
    if (!primaryBreaks || partnerConfirms) return undefined;
    return {
      partner: input.partner.symbol,
      direction: "short",
      side: "buy-side",
      candleIndex: input.primaryIndex,
      time: primary.time,
      localLevel,
      partnerLevel: input.inverse ? -partnerLevel : partnerLevel,
      localExtreme: primary.high,
      partnerExtreme: input.inverse ? -partner.high : partner.high,
      note: `${input.context.symbol} buy-side high aldı, ${input.partner.symbol} ${input.inverse ? "low" : "high"} teyit etmedi. Bearish SMT.`
    };
  }

  const localLevel = priorLow(input.primaryCandles, input.primaryIndex, input.lookback);
  const partnerLevel = priorLow(input.partnerCandles, input.partnerIndex, input.lookback);
  const primaryBreaks = primary.low < localLevel - toleranceFor(localLevel);
  const partnerConfirms = partner.low < partnerLevel - toleranceFor(partnerLevel);
  if (!primaryBreaks || partnerConfirms) return undefined;
  return {
    partner: input.partner.symbol,
    direction: "long",
    side: "sell-side",
    candleIndex: input.primaryIndex,
    time: primary.time,
    localLevel,
    partnerLevel: input.inverse ? -partnerLevel : partnerLevel,
    localExtreme: primary.low,
    partnerExtreme: input.inverse ? -partner.low : partner.low,
    note: `${input.context.symbol} sell-side low aldı, ${input.partner.symbol} ${input.inverse ? "high" : "low"} teyit etmedi. Bullish SMT.`
  };
}

export function detectSmtDivergences(context: MarketContext, allContexts: SmtSeries[], lookback = 20): SmtDivergence[] {
  const partners = SYMBOL_SPEC[context.symbol]?.smtPartners ?? [];
  const ownInverse = SYMBOL_SPEC[context.symbol]?.usdInverse;
  const primaryCandles = executionCandles(context);
  if (primaryCandles.length < lookback + 2) return [];

  const divergences: SmtDivergence[] = [];
  for (const partnerSymbol of partners) {
    const partner = allContexts.find((item) => item.symbol === partnerSymbol);
    if (!partner) continue;
    const inverse = SYMBOL_SPEC[partnerSymbol]?.usdInverse !== ownInverse;
    const partnerCandles = inverse ? mirrored(executionCandles(partner)) : executionCandles(partner);
    if (partnerCandles.length < lookback + 2) continue;
    const primaryIndex = primaryCandles.length - 1;
    const partnerIndex = latestAlignedIndex(primaryCandles, partnerCandles);
    for (const side of ["buy-side", "sell-side"] as const) {
      const divergence = divergenceForSide({
        context,
        partner,
        primaryCandles,
        partnerCandles,
        primaryIndex,
        partnerIndex,
        side,
        lookback,
        inverse
      });
      if (divergence) divergences.push(divergence);
    }
  }
  return divergences;
}

// `partners` = SMT-only data (DXY, silver, ES, YM): looked up as partners, never returned.
export function attachSmtDivergences(contexts: MarketContext[], partners: SmtSeries[] = []): MarketContext[] {
  const pool: SmtSeries[] = partners.length ? [...contexts, ...partners] : contexts;
  return contexts.map((context) => ({
    ...context,
    smtDivergences: detectSmtDivergences(context, pool)
  }));
}
