import type { DemoMarket } from "../../data/demoData";
import type { Candle, MarketSymbol } from "../ict/types";
import { marketFromUtcCandles } from "./binanceProvider";

// Coins without (enough) Binance spot history: VVV has none, HYPE only since 2026-09-24. Hyperliquid's
// public candle API needs no key, allows browsers (CORS *) and is not geo-blocked like Binance futures
// or Bybit. Its daily high/low was next to Binance futures' on every day checked (2026-12-19..23).
const HYPERLIQUID_COINS: Partial<Record<MarketSymbol, string>> = { HYPEUSD: "HYPE", VVVUSD: "VVV" };
const URL = "https://api.hyperliquid.xyz/info";
const INTERVALS = { "5m": [300_000, 500], "15m": [900_000, 1000], "1h": [3_600_000, 1000], "1d": [86_400_000, 1000] } as const;
type Interval = keyof typeof INTERVALS;

export const isHyperliquidSymbol = (symbol: MarketSymbol) => Boolean(HYPERLIQUID_COINS[symbol]);

export function parseHyperliquidCandles(payload: unknown, interval: Interval, now = Date.now()): Candle[] {
  if (!Array.isArray(payload)) return [];
  return payload.flatMap((row) => {
    const [time, open, high, low, close] = [row?.t, row?.o, row?.h, row?.l, row?.c].map((value) => (value == null ? NaN : Number(value)));
    if (![time, open, high, low, close].every(Number.isFinite)) return [];
    return [{ time, open, high, low, close, volume: Number(row.v) || 0, closed: time + INTERVALS[interval][0] <= now }];
  }).sort((a, b) => a.time - b.time);
}

type Options = { fetcher?: typeof fetch; retryAttempts?: number };

async function candles(coin: string, interval: Interval, signal: AbortSignal | undefined, options: Options): Promise<Candle[]> {
  const [step, count] = INTERVALS[interval];
  const attempts = options.retryAttempts ?? 2;
  for (let attempt = 1; ; attempt += 1) {
    try {
      const endTime = Date.now();
      const timeout = AbortSignal.timeout(10_000);
      const response = await (options.fetcher ?? fetch)(URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ type: "candleSnapshot", req: { coin, interval, startTime: endTime - count * step, endTime } }),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return parseHyperliquidCandles(await response.json(), interval);
    } catch (error) {
      if (attempt >= attempts || signal?.aborted) throw new Error(`Hyperliquid ${coin} ${interval}: ${error instanceof Error ? error.message : String(error)}`);
      // 429 = the per-IP request limit, shared with other apps on the same server address: it needs seconds, not
      // 350 ms (VVV was skipped in live scans, 2026-12-28).
      const limited = error instanceof Error && error.message === "HTTP 429";
      await new Promise((resolve) => globalThis.setTimeout(resolve, limited ? 4_000 * attempt : 350));
    }
  }
}

export async function loadHyperliquidMarket(symbol: MarketSymbol, name: string, signal?: AbortSignal, options: Options = {}): Promise<DemoMarket> {
  const coin = HYPERLIQUID_COINS[symbol];
  if (!coin) throw new Error(`${symbol}: Hyperliquid sembolü tanımlı değil`);
  const [m5, m15, h1, daily] = await Promise.all((["5m", "15m", "1h", "1d"] as const).map((interval) => candles(coin, interval, signal, options)));
  if (!m15.length || !h1.length || !daily.length) throw new Error(`${symbol}: Hyperliquid eksik candle döndürdü`);
  return marketFromUtcCandles(symbol, name, { m5, m15, h1, daily });
}
