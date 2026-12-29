// Years of real 15m FX candles for measurement (2026-12-28): FXCM's open archive, one gzip CSV of 1m candles
// per pair and week (candledata.fxcorporate.com, UTC, bid and ask). Only currency pairs: no gold, no Nasdaq.
// Prices are the bid/ask middle. Higher candles are built with the live rules (New York daily and 4H).
import { gunzipSync } from "node:zlib";
import type { DemoMarket } from "../src/data/demoData";
import { enrichWithSyntheticBidAsk } from "../src/lib/data/bidAsk";
import { aggregateCandles } from "../src/lib/data/candleAggregation";
import { withoutSundayStubs } from "../src/lib/data/yahooProvider";
import { SYMBOL_SPEC } from "../src/lib/ict/symbolSpec";
import { SYMBOL_CLUSTERS } from "../src/lib/ict/symbols";
import type { Candle, MarketSymbol } from "../src/lib/ict/types";

export const FXCM_PAIRS: MarketSymbol[] = ["EURUSD", "GBPUSD", "USDJPY", "AUDUSD", "USDCHF"];
const M15 = 15 * 60_000;

// Pairs measured outside the live app (2026-12-29), registered in memory only; the site never imports this
// file. Buffer and cost like the live pair of the same quote size.
export const EXTRA_FX = ["USDCAD", "NZDUSD", "EURGBP", "EURJPY", "GBPJPY"] as unknown as MarketSymbol[];
for (const symbol of EXTRA_FX as string[]) {
  const yen = symbol.endsWith("JPY");
  const dollar = symbol.includes("USD");
  const usdInverse = !symbol.startsWith("USD");
  const cluster = dollar ? "dollar-fx" : "cross-fx";
  (SYMBOL_SPEC as Record<string, unknown>)[symbol] = {
    name: symbol, yahoo: `${symbol}=X`, crypto: false, cluster, usdInverse,
    minBuffer: yen ? 0.03 : 0.0002, spread: yen ? 0.018 : 0.00013, slippage: yen ? 0.008 : 0.00006, commission: yen ? 0.003 : 0.00002,
    pointValue: yen ? 700 : 100_000, pointValueApprox: true, smtPartners: []
  };
  (SYMBOL_CLUSTERS as Record<string, unknown>)[symbol] = { cluster, usdInverse };
}

// "10/06/2019 21:00:00.000,BidOpen,BidHigh,BidLow,BidClose,AskOpen,AskHigh,AskLow,AskClose"
export function parseFxcm(csv: string): Candle[] {
  const rows: Candle[] = [];
  for (const line of csv.replace(/\0|\uFEFF/g, "").split(/\r?\n/)) {
    const [stamp, ...prices] = line.split(",");
    const match = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2})/.exec(stamp);
    const [bo, bh, bl, bc, ao, ah, al, ac] = prices.map(Number);
    if (!match || ![bo, bh, bl, bc, ao, ah, al, ac].every((value) => value > 0)) continue;
    const [, month, day, year, hour, minute] = match.map(Number);
    rows.push({ time: Date.UTC(year, month - 1, day, hour, minute), open: (bo + ao) / 2, high: (bh + ah) / 2, low: (bl + al) / 2, close: (bc + ac) / 2, volume: 1, closed: true });
  }
  return rows;
}

// Finished 15m candles from 1m rows; a quarter hour without a single quote has no candle.
export function to15m(rows: Candle[]): Candle[] {
  const out: Candle[] = [];
  for (const row of rows) {
    const time = Math.floor(row.time / M15) * M15;
    const last = out.at(-1);
    if (last?.time === time) { last.high = Math.max(last.high, row.high); last.low = Math.min(last.low, row.low); last.close = row.close; last.volume += 1; }
    else out.push({ ...row, time });
  }
  return out;
}

async function week(pair: string, year: number, number: number): Promise<Candle[]> {
  const url = `https://candledata.fxcorporate.com/m1/${pair}/${year}/${number}.csv.gz`;
  for (let attempt = 1; ; attempt += 1) {
    try {
      const response = await fetch(url);
      if (response.status === 404) return [];
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = Buffer.from(await response.arrayBuffer());
      const raw = data[0] === 0x1f && data[1] === 0x8b ? gunzipSync(data) : data;
      return to15m(parseFxcm(raw.toString("utf8")));
    } catch (error) {
      if (attempt >= 4) throw new Error(`FXCM ${pair} ${year}/${number}: ${error instanceof Error ? error.message : String(error)}`);
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
    }
  }
}

export async function loadFxcmMarkets(days: number, now = Date.now(), pairs = FXCM_PAIRS): Promise<DemoMarket[]> {
  const from = now - (days + 800) * 86_400_000; // warm-up for the weekly and monthly reading
  const years = Array.from({ length: new Date(now).getUTCFullYear() - new Date(from).getUTCFullYear() + 1 }, (_, index) => new Date(from).getUTCFullYear() + index);
  const markets: DemoMarket[] = [];
  for (const symbol of pairs) {
    const jobs = years.flatMap((year) => Array.from({ length: 53 }, (_, index) => ({ year, number: index + 1 })));
    const byTime = new Map<number, Candle>();
    let missing = 0;
    await Promise.all(Array.from({ length: 6 }, async () => {
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        const candles = await week(symbol, job.year, job.number);
        if (!candles.length) missing += 1;
        for (const candle of candles) if (candle.time >= from && candle.time < now) byTime.set(candle.time, candle);
      }
    }));
    const m15 = [...byTime.values()].sort((a, b) => a.time - b.time);
    if (!m15.length) throw new Error(`${symbol}: FXCM verisi boş`);
    const h1 = aggregateCandles(m15, "1h");
    const daily = aggregateCandles(m15, "1d");
    const tag = (candles: Candle[]) => enrichWithSyntheticBidAsk(candles, symbol);
    markets.push({ symbol, name: symbol, timeframes: {
      monthly: tag(aggregateCandles(daily, "1M")), weekly: tag(aggregateCandles(daily, "1w", { sundayOpensWeek: true })),
      daily: tag(withoutSundayStubs(daily)), h4: tag(aggregateCandles(h1, "4h")), h1: tag(h1), m15: tag(m15), m5: tag(m15)
    } });
    const gaps = m15.filter((candle, index) => index > 0 && candle.time - m15[index - 1].time > 4 * 86_400_000).length;
    console.error(`${symbol}: ${m15.length} m15, ${new Date(m15[0].time).toISOString().slice(0, 10)} → ${new Date(m15.at(-1)!.time).toISOString().slice(0, 10)}, boş hafta dosyası ${missing}, 4 günden uzun boşluk ${gaps}`);
  }
  return markets;
}
