// Romeo's 9:00 New York model on FX / gold / Nasdaq (measurement only, 2026-12-28; nothing live uses it).
// Source CIC #2: before 9:00 mark where the daily is likely to go, a pre-9:00 high or low and the 9:00 open;
// "at 9:00 you wait for a high or low to be taken, turtle soup, and … a model number one".
// Written before any result. From the source: the trade opens inside the 9:00 4H candle, after it takes the
// high/low, on Model #1. Our readings of what the source leaves open: the high/low = the 4H candle before it
// (C1); the daily direction = the live HTF direction rule; stop, T1/T2, net RR ≥ 1 and "right side of the
// open" = the live rules. The same model on the other five 4H candles is only a comparison.
// Usage: npx tsx scripts/nine-am.ts markets.json --days 1460 [--title "…"]
import { __runtimeReplayInternals } from "../src/lib/backtest/runtimeReplay";
import { averageTrueRange } from "../src/lib/ict/candles";
import { SYMBOL_SPEC } from "../src/lib/ict/symbolSpec";
import { isCryptoSymbol } from "../src/lib/ict/symbols";
import type { Candle, MarketSymbol, TradeDirection } from "../src/lib/ict/types";
import { buildMarketContext } from "../src/lib/intelligence/marketContext";
import { estimateExecutionCosts } from "../src/lib/risk/executionCosts";
import { localDateKey, zonedLocalToUtc } from "../src/lib/session/timezone";
import { evaluateCrtHtfAlignment, marketAgainst } from "../src/lib/strategies/crt/crt.strategy";
import { loadSavedMarkets } from "./crt-funnel";
import { interval } from "./segmentStats";

const M15 = 15 * 60_000;
const H4 = 16 * M15;
const NY = "America/New_York";

export type ModelTrade = { time: number; direction: TradeDirection; entry: number; stop: number; targets: [number, number]; entryIndex: number };

// `candles` = 15m candles; `from`/`to` = indexes of the 4H trade candle (to exclusive); `c1` = the 4H candle before.
export function modelOneTrade(symbol: MarketSymbol, candles: Candle[], from: number, to: number, c1: { open: number; high: number; low: number }, direction: TradeDirection): ModelTrade | undefined {
  const short = direction === "short";
  const beyond = (a: number, b: number) => (short ? a > b : a < b); // towards the stop
  const edge = short ? c1.high : c1.low;
  const mid = (c1.high + c1.low) / 2;
  const far = short ? c1.low : c1.high;
  const t2 = beyond(mid, c1.open) && beyond(c1.open, far) ? c1.open : far;
  let sweep: Candle | undefined;
  let eqTaken = false;
  for (let index = from; index < to; index += 1) {
    const candle = candles[index];
    const extreme = short ? candle.high : candle.low;
    const other = short ? candle.low : candle.high;
    const reached: number = sweep ? (short ? sweep.high : sweep.low) : edge;
    const newExtreme = beyond(extreme, reached);
    if (newExtreme) sweep = candle;
    if (!sweep) continue;
    if (!beyond(other, t2)) return undefined; // the far target traded first: nothing left
    if (!beyond(other, mid)) eqTaken = true;
    if (newExtreme) continue;
    const recent = candles.slice(Math.max(0, index - 19), index + 1);
    const average = recent.reduce((sum, item) => sum + item.high - item.low, 0) / recent.length;
    const atr = averageTrueRange(candles.slice(Math.max(0, index - 40), index + 1), 14);
    const minBuffer = SYMBOL_SPEC[symbol].minBuffer;
    const buffer = Math.max(atr * 0.2, average * 0.15, minBuffer);
    const body = short ? Math.min(sweep.open, sweep.close) : Math.max(sweep.open, sweep.close);
    const through = short ? body - candle.close : candle.close - body;
    if (!(short ? candle.close < candle.open : candle.close > candle.open) || through < Math.max(buffer * 0.1, average * 0.03)) continue;
    const entry = candle.close;
    const floor = Math.max(atr, average * 0.8, minBuffer * 2);
    const risk = Math.max(Math.abs((short ? sweep.high + buffer : sweep.low - buffer) - entry), floor);
    const stop = short ? entry + risk : entry - risk;
    const netRR = beyond(entry, t2) ? estimateExecutionCosts({ symbol, entry, stopLoss: stop, target: t2, stress: "normal" }).netRR : 0;
    const open = candles[from].open;
    if (netRR < 1 || beyond(open, entry) || (!eqTaken && !beyond(entry, mid))) return undefined;
    return { time: candle.time + M15, direction, entry, stop, targets: [eqTaken ? t2 : mid, t2], entryIndex: index };
  }
  return undefined;
}

// Live exit: half at T1, the rest to T2 or the original stop; the stop counts first on a shared candle.
export function modelTradeR(trade: ModelTrade, candles: Candle[]): number {
  const short = trade.direction === "short";
  const risk = Math.abs(trade.entry - trade.stop);
  const r = (price: number) => (short ? trade.entry - price : price - trade.entry) / risk;
  let banked = false;
  const half = () => (banked ? 0.5 * r(trade.targets[0]) : 0);
  for (let index = trade.entryIndex + 1; index < candles.length; index += 1) {
    const candle = candles[index];
    if (short ? candle.high >= trade.stop : candle.low <= trade.stop) return banked ? half() - 0.5 : -1;
    if (short ? candle.low <= trade.targets[1] : candle.high >= trade.targets[1]) return 0.5 * r(trade.targets[0]) + 0.5 * r(trade.targets[1]);
    if (short ? candle.low <= trade.targets[0] : candle.high >= trade.targets[0]) banked = true;
  }
  return half() + (banked ? 0.5 : 1) * r(candles.at(-1)!.close);
}

type Row = { time: number; r: number; symbol: string; hour: number; direction: string };
const f = (value: number, digits = 1) => `${value >= 0 ? "+" : ""}${value.toFixed(digits)}`;
const total = (rows: Row[]) => rows.reduce((sum, row) => sum + row.r, 0);

function main() {
  const option = (name: string) => { const at = process.argv.indexOf(`--${name}`); return at > 0 ? process.argv[at + 1] : undefined; };
  const markets = loadSavedMarkets(process.argv[2]).filter((market) => !isCryptoSymbol(market.symbol));
  const end = Math.max(...markets.map((market) => market.timeframes.m15.at(-1)!.time));
  const start = end - Number(option("days") ?? 1460) * 86_400_000;
  const rows: Row[] = [];
  const funnel = { days: 0, direction: 0 };
  for (const market of markets) {
    const candles = market.timeframes.m15;
    const indexAt = new Map(candles.map((candle, index) => [candle.time, index]));
    const days = [...new Set(candles.filter((candle) => candle.time >= start).map((candle) => localDateKey(candle.time, NY)))];
    for (const day of days) for (const hour of [1, 5, 9, 13, 17, 21]) {
      const open = zonedLocalToUtc(day, `${String(hour).padStart(2, "0")}:00`, NY).timestamp;
      const from = indexAt.get(open);
      if (from === undefined) continue;
      let to = from;
      while (to < candles.length && candles[to].time < open + H4) to += 1;
      const before = candles.slice(Math.max(0, from - 16), from).filter((candle) => candle.time >= open - H4);
      if (before.length < 12) continue;
      const context = buildMarketContext(market.symbol, __runtimeReplayInternals.timeframesAt(market, open));
      if (hour === 9) funnel.days += 1;
      const allowed = (["long", "short"] as TradeDirection[]).filter((direction) => evaluateCrtHtfAlignment(context, "4h", direction, "trend").aligned && !marketAgainst(context, "4h", direction));
      if (hour === 9 && allowed.length) funnel.direction += 1;
      const c1 = { open: before[0].open, high: Math.max(...before.map((candle) => candle.high)), low: Math.min(...before.map((candle) => candle.low)) };
      const trade = allowed.map((direction) => modelOneTrade(market.symbol, candles, from, to, c1, direction)).filter((item): item is ModelTrade => Boolean(item)).sort((a, b) => a.time - b.time)[0];
      if (trade) rows.push({ time: trade.time, r: modelTradeR(trade, candles), symbol: market.symbol, hour, direction: trade.direction });
    }
  }
  const line = (name: string, group: Row[]) => {
    if (!group.length) return `| ${name} | 0 | | | | |`;
    const [low, high] = interval(group);
    return `| ${name} | ${group.length} | ${f(total(group))} | ${f(total(group) / group.length, 2)} | ${f(low, 2)} … ${f(high, 2)} | ${Math.round(100 * group.filter((row) => row.r > 0).length / group.length)}% |`;
  };
  const nine = rows.filter((row) => row.hour === 9);
  const head = ["| | İşlem | Toplam R | İşlem başı | %95 aralık | Kazanan |", "|---|---|---|---|---|---|"];
  const groups = (key: (row: Row) => string) => [...new Set(nine.map(key))].sort().map((value) => line(value, nine.filter((row) => key(row) === value)));
  const periods = [0, 1, 2, 3].map((k) => total(nine.filter((row) => Math.min(3, Math.floor((row.time - start) / ((end - start) / 4))) === k)));
  const pass = nine.length >= 100 && periods.filter((value) => value > 0).length >= 3 && interval(nine)[0] > 0;
  console.log([`# 9:00 New York 4H mumu${option("title") ? `: ${option("title")}` : ""}, BRÜT R`, "",
    `${new Date(start).toISOString().slice(0, 10)} → ${new Date(end).toISOString().slice(0, 10)}; ${funnel.days} gün×parite, ${funnel.direction} tanesinde yön var.`, "",
    ...head, line("**9:00 modeli**", nine), ...groups((row) => row.symbol), ...groups((row) => row.direction), ...groups((row) => String(new Date(row.time).getUTCFullYear())),
    "", "Karşılaştırma: aynı model diğer 4H mumlarında (karar için değil)", "", ...head, ...[17, 21, 1, 5, 13].map((hour) => line(`${hour}:00`, rows.filter((row) => row.hour === hour))),
    "", `Dört dönem: ${periods.map((value) => f(value)).join(" / ")}`, `Önceden yazılmış kural: ${pass ? "GEÇTİ (aday)" : "GEÇMEDİ"}`].join("\n"));
}

if (process.argv[1]?.endsWith("nine-am.ts")) main();
