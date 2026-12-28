import { describe, expect, it, vi } from "vitest";
import { loadHyperliquidMarket, parseHyperliquidCandles } from "../lib/data/hyperliquidProvider";
import { loadYahooMarketBatch } from "../lib/data/yahooProvider";

const row = (t: number, close = 30) => ({ t, T: t + 1, s: "VVV", i: "1h", o: "29", c: String(close), h: "31", l: "28", v: "5", n: 1 });
const answer = (body: unknown) => new Response(JSON.stringify(body));

describe("Hyperliquid candles (HYPE, VVV)", () => {
  it("parses, sorts, drops broken rows and marks the forming candle", () => {
    const candles = parseHyperliquidCandles([row(3_600_000), row(0), { t: 1, o: "x" }, null], "1h", 3_600_001);
    expect(candles.map((candle) => [candle.time, candle.closed])).toEqual([[0, true], [3_600_000, false]]);
    expect(candles[0]).toMatchObject({ open: 29, high: 31, low: 28, close: 30, volume: 5 });
    expect(parseHyperliquidCandles({ error: 1 }, "1h")).toEqual([]);
  });

  it("asks for the right coin and builds every timeframe", async () => {
    const asked: string[] = [];
    const fetcher = (async (_url: unknown, init?: RequestInit) => {
      const { req } = JSON.parse(String(init?.body));
      asked.push(`${req.coin} ${req.interval}`);
      const step = { "5m": 300_000, "15m": 900_000, "1h": 3_600_000, "1d": 86_400_000 }[req.interval as "1h"];
      const last = Math.floor(Date.now() / step) * step;
      return answer(Array.from({ length: 100 }, (_, index) => row(last - (99 - index) * step)));
    }) as typeof fetch;
    const market = await loadHyperliquidMarket("VVVUSD", "Venice", undefined, { fetcher });
    expect(asked.sort()).toEqual(["VVV 15m", "VVV 1d", "VVV 1h", "VVV 5m"]);
    for (const candles of Object.values(market.timeframes)) expect(candles!.length).toBeGreaterThan(1);
  });

  it("the scan skips a coin whose exchange is down instead of reading Yahoo (BNBUSD, 2026-12-25)", async () => {
    const urls: string[] = [];
    const fetcher = (async (url: unknown) => { urls.push(String(url)); return new Response("", { status: 500 }); }) as typeof fetch;
    const result = await loadYahooMarketBatch(["BNBUSD"], { fetcher, retryAttempts: 1 });
    expect(result.markets).toHaveLength(0);
    expect(result.errors[0]).toContain("BNBUSD");
    expect(urls.every((url) => url.includes("binance"))).toBe(true);
  });

  it("never falls back to a Yahoo namesake when Hyperliquid is down", async () => {
    const urls: string[] = [];
    const fetcher = (async (url: unknown) => { urls.push(String(url)); return new Response("", { status: 500 }); }) as typeof fetch;

    const result = await loadYahooMarketBatch(["HYPEUSD"], { fetcher, retryAttempts: 1 });
    expect(result.markets).toHaveLength(0);
    expect(result.errors).toHaveLength(1);
    expect(urls.every((url) => url.includes("hyperliquid"))).toBe(true);
  });

  it("waits seconds, not milliseconds, when Hyperliquid says too many requests", async () => {
    const waits: number[] = [];
    const spy = vi.spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, ms: number) => { waits.push(ms); queueMicrotask(run); return 0; }) as never);
    const fetcher = (async () => new Response("", { status: 429 })) as typeof fetch;
    await expect(loadHyperliquidMarket("VVVUSD", "Venice", undefined, { fetcher, retryAttempts: 3 })).rejects.toThrow("HTTP 429");
    spy.mockRestore();
    expect(new Set(waits)).toEqual(new Set([4_000, 8_000]));
  });
});
