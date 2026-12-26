// Long crypto history for measurement (2026-12-07). Yahoo's 15m stops at ~60 days; Binance klines can
// be paged back with startTime (1000 rows per request). Builds DemoMarkets exactly like the live
// loader (loadBinanceMarket: UTC 4H from 1h, weekly/monthly from daily) but WITHOUT the live trims, so
// the replay (which slices its own lookback per scan) can walk the whole history.
import type { DemoMarket } from "../src/data/demoData";
import { enrichWithSyntheticBidAsk } from "../src/lib/data/bidAsk";
import { binanceSymbolFor, parseBinanceKlines } from "../src/lib/data/binanceProvider";
import { aggregateCandles } from "../src/lib/data/candleAggregation";
import type { Candle, MarketSymbol } from "../src/lib/ict/types";

const BASE = "https://data-api.binance.vision";
const STEP: Record<string, number> = { "15m": 15 * 60_000, "1h": 3_600_000, "1d": 86_400_000 };

export async function pagedKlines(binanceSymbol: string, interval: string, from: number, now: number): Promise<Candle[]> {
  const rows: Candle[] = [];
  let start = from;
  while (start < now) {
    const url = `${BASE}/api/v3/klines?symbol=${binanceSymbol}&interval=${interval}&startTime=${start}&limit=1000`;
    let payload: unknown;
    for (let attempt = 1; ; attempt += 1) {
      const response = await fetch(url);
      if (response.ok) { payload = await response.json(); break; }
      if (attempt >= 4) throw new Error(`Binance ${binanceSymbol} ${interval}: HTTP ${response.status}`);
      await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
    }
    const page = parseBinanceKlines(payload, interval, now);
    if (!page.length) break;
    rows.push(...page);
    start = page[page.length - 1].time + STEP[interval];
  }
  const seen = new Set<number>();
  return rows.filter((candle) => (seen.has(candle.time) ? false : (seen.add(candle.time), true)));
}

export async function loadBinanceLongMarket(symbol: MarketSymbol, days: number, now = Date.now()): Promise<DemoMarket> {
  const binanceSymbol = binanceSymbolFor(symbol);
  if (!binanceSymbol) throw new Error(`${symbol}: Binance sembolü yok`);
  // Warm-up before the measured window: 220 daily + 80 weekly candles of context.
  const from15 = now - (days + 10) * 86_400_000;
  const [m15, h1, daily] = [
    await pagedKlines(binanceSymbol, "15m", from15, now),
    await pagedKlines(binanceSymbol, "1h", from15 - 60 * 86_400_000, now),
    await pagedKlines(binanceSymbol, "1d", now - (days + 800) * 86_400_000, now)
  ];
  const tag = (candles: Candle[]) => enrichWithSyntheticBidAsk(candles, symbol);
  return {
    symbol,
    name: symbol,
    timeframes: {
      monthly: tag(aggregateCandles(daily, "1M")),
      weekly: tag(aggregateCandles(daily, "1w")),
      daily: tag(daily),
      h4: tag(aggregateCandles(h1, "4h", { utc: true })),
      h1: tag(h1),
      m15: tag(m15),
      m5: tag(m15)
    }
  };
}
