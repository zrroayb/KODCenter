// Coins measured outside the live app (2026-12-24; ZEC, LTC, HYPE and VVV went live on 2026-12-26). Registered in memory for
// crt-funnel.ts; the site, the scan and Telegram never import this file.
// Picked by one rule before any result: top Binance spot USDT volume on 2026-12-24, no stablecoins,
// tokenised stocks or gold, market cap ≥ 800M USD (SKY left out: renamed coin, short history), + the owner's VVV.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DemoMarket } from "../src/data/demoData";
import { enrichWithSyntheticBidAsk } from "../src/lib/data/bidAsk";
import { parseBinanceKlines } from "../src/lib/data/binanceProvider";
import { aggregateCandles } from "../src/lib/data/candleAggregation";
import { SYMBOL_SPEC } from "../src/lib/ict/symbolSpec";
import { SYMBOL_CLUSTERS } from "../src/lib/ict/symbols";
import type { Candle, MarketSymbol } from "../src/lib/ict/types";
import { pagedKlines } from "./binanceLongHistory";

const DAY = 86_400_000;
// "futures" = no (or only recent) Binance spot history: read from Binance's public futures archive.
const COINS: Record<string, "spot" | "futures"> = {
  VVV: "futures", HYPE: "futures", PUMP: "futures",
  ZEC: "spot", ENA: "spot", DOGE: "spot", NEAR: "spot", TRX: "spot", WLD: "spot", PEPE: "spot", UNI: "spot",
  ADA: "spot", LTC: "spot", TAO: "spot", SUI: "spot", ARB: "spot", ONDO: "spot", LINK: "spot"
};
export const isExtraCoin = (symbol: string) => symbol.endsWith("USD") && symbol.slice(0, -3) in COINS;

// Shares of price, about what BTC has in SYMBOL_SPEC at today's price (cost 0.23%, buffer 0.25%).
// Coins move many times over in four years, so a fixed amount would be wrong for most of the test.
const SHARE = { minBuffer: 0.002, spread: 0.0008, slippage: 0.0013, commission: 0.0004 };
for (const coin of Object.keys(COINS)) {
  const symbol = `${coin}USD`;
  (SYMBOL_SPEC as Record<string, unknown>)[symbol] = {
    name: coin, yahoo: `${coin}-USD`, crypto: true, cluster: "crypto", usdInverse: true, ...SHARE,
    pointValue: 1, pointValueApprox: false, smtPartners: []
  };
  SYMBOL_CLUSTERS[symbol] = { cluster: "crypto", usdInverse: true };
}

export function setExtraCoinPrice(symbol: MarketSymbol, price: number | undefined) {
  if (!isExtraCoin(symbol) || !price) return;
  const spec = SYMBOL_SPEC[symbol];
  for (const key of Object.keys(SHARE) as Array<keyof typeof SHARE>) spec[key] = SHARE[key] * price;
}

async function archiveCsv(url: string): Promise<string | undefined> {
  for (let attempt = 1; ; attempt += 1) {
    const response = await fetch(url);
    if (response.status === 404) return undefined;
    if (response.ok) {
      const dir = mkdtempSync(join(tmpdir(), "klines-"));
      try {
        writeFileSync(join(dir, "k.zip"), Buffer.from(await response.arrayBuffer()));
        return execFileSync("unzip", ["-p", join(dir, "k.zip")], { encoding: "utf8", maxBuffer: 1 << 28 });
      } finally { rmSync(dir, { recursive: true, force: true }); }
    }
    if (attempt >= 4) throw new Error(`${url}: HTTP ${response.status}`);
    await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
  }
}

async function futuresM15(pair: string, from: number, now: number): Promise<Candle[]> {
  const base = "https://data.binance.vision/data/futures/um";
  const rows: string[][] = [];
  const add = (csv?: string) => csv?.split("\n").forEach((line) => { if (/^\d/.test(line)) rows.push(line.split(",")); });
  const today = new Date(now);
  const month = new Date(Date.UTC(new Date(from).getUTCFullYear(), new Date(from).getUTCMonth(), 1));
  const days = async (year: number, m: number) => {
    for (let time = Date.UTC(year, m, 1); time < Math.min(Date.UTC(year, m + 1, 1), now); time += DAY) {
      add(await archiveCsv(`${base}/daily/klines/${pair}/15m/${pair}-15m-${new Date(time).toISOString().slice(0, 10)}.zip`));
    }
  };
  for (; month.getTime() < Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1); month.setUTCMonth(month.getUTCMonth() + 1)) {
    add(await archiveCsv(`${base}/monthly/klines/${pair}/15m/${pair}-15m-${month.toISOString().slice(0, 7)}.zip`));
  }
  await days(today.getUTCFullYear(), today.getUTCMonth());
  return parseBinanceKlines(rows.map((row) => row.map(Number)), "15m", now);
}

export async function loadExtraCoin(symbol: MarketSymbol, days: number, now = Date.now()): Promise<DemoMarket> {
  const coin = symbol.slice(0, -3);
  const pair = `${coin}USDT`;
  let m15: Candle[];
  let h1: Candle[];
  let daily: Candle[];
  if (COINS[coin] === "futures") {
    m15 = await futuresM15(pair, now - (days + 10) * DAY, now);
    h1 = aggregateCandles(m15, "1h");
    daily = aggregateCandles(m15, "1d", { utc: true });
  } else {
    const from = now - (days + 10) * DAY;
    m15 = await pagedKlines(pair, "15m", from, now);
    h1 = await pagedKlines(pair, "1h", from - 60 * DAY, now);
    daily = await pagedKlines(pair, "1d", now - (days + 800) * DAY, now);
  }
  if (!m15.length) throw new Error(`${pair}: mum yok`);
  // Some helpers round prices to 5 decimals (PEPE is 0.000004). Prices are multiplied so the coin's
  // lowest price is at least 100; R does not depend on the scale.
  const scale = 10 ** Math.max(0, Math.ceil(2 - Math.log10(Math.min(...daily.map((candle) => candle.low).filter((low) => low > 0)))));
  const tag = (candles: Candle[]) => candles.map((raw) => {
    const candle = { ...raw, open: raw.open * scale, high: raw.high * scale, low: raw.low * scale, close: raw.close * scale };
    setExtraCoinPrice(symbol, candle.close);
    return enrichWithSyntheticBidAsk([candle], symbol)[0];
  });
  const tagged = tag(m15);
  return {
    symbol, name: coin,
    timeframes: {
      monthly: tag(aggregateCandles(daily, "1M")), weekly: tag(aggregateCandles(daily, "1w")), daily: tag(daily),
      h4: tag(aggregateCandles(h1, "4h", { utc: true })), h1: tag(h1), m15: tagged, m5: tagged
    }
  };
}
