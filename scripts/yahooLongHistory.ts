// Long history at 1h granularity for the 1D / 1W / 1M families (2026-12-08). Yahoo gives 15m for only
// ~60 days but 1h for ~730 days and daily for decades. 1D→1H, 1W→4H and 1M→1D confirm on 1h or slower,
// so the replay can run on 1h: the "m15" slot carries the 1h candles (scan grid and outcome checks on
// 1h; a same-candle stop+target still counts as the stop, so outcomes lean conservative). Candles are
// built like the live loader: NY 00:00 daily from 1h (Romeo; Sunday stub left out of the daily) for FX/gold/index, UTC for crypto, weekly/monthly
// from that daily — but without the live trims, so the replay can walk the whole history.
import type { DemoMarket } from "../src/data/demoData";
import { enrichWithSyntheticBidAsk } from "../src/lib/data/bidAsk";
import { aggregateCandles } from "../src/lib/data/candleAggregation";
import { nyCloseDaily, withoutSundayStubs, parseYahooChartResponse, type YahooSymbolDefinition } from "../src/lib/data/yahooProvider";
import { isCryptoSymbol } from "../src/lib/ict/symbols";
import type { Candle } from "../src/lib/ict/types";

const BASE = "https://query2.finance.yahoo.com";

async function yahoo(symbol: string, interval: "1h" | "1d", range: string): Promise<Candle[]> {
  const url = `${BASE}/v8/finance/chart/${encodeURIComponent(symbol)}?interval=${interval}&range=${range}&includePrePost=false`;
  for (let attempt = 1; ; attempt += 1) {
    const response = await fetch(url, { headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0" } });
    if (response.ok) return parseYahooChartResponse(await response.json() as never, interval);
    if (attempt >= 4) throw new Error(`${symbol} ${interval} ${range}: HTTP ${response.status}`);
    await new Promise((resolve) => setTimeout(resolve, 800 * attempt));
  }
}

export async function loadYahooLongMarket(item: YahooSymbolDefinition): Promise<DemoMarket> {
  const h1 = await yahoo(item.yahoo, "1h", "730d");
  const rawDaily = await yahoo(item.yahoo, "1d", "10y");
  if (!h1.length || !rawDaily.length) throw new Error(`${item.symbol}: Yahoo uzun veri boş`);
  const crypto = isCryptoSymbol(item.symbol);
  const daily = crypto ? rawDaily : nyCloseDaily(rawDaily, h1);
  const tag = (candles: Candle[]) => enrichWithSyntheticBidAsk(candles, item.symbol);
  return {
    symbol: item.symbol,
    name: item.name,
    timeframes: {
      monthly: tag(aggregateCandles(daily, "1M")),
      weekly: tag(aggregateCandles(daily, "1w", { sundayOpensWeek: !crypto })),
      daily: tag(crypto ? daily : withoutSundayStubs(daily)),
      h4: tag(aggregateCandles(h1, "4h", { utc: crypto })),
      h1: tag(h1),
      m15: tag(h1),
      m5: tag(h1)
    }
  };
}
