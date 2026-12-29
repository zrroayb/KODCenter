// What are we not looking at in FX? (2026-12-29, owner's request; measurement only, imports nothing into the app.)
// Usage: npx tsx scripts/fx-check.ts <trades dir> <fx candles> <yahoo candles>
//   <trades dir>: crt-funnel --trades files; base-*.json = today's five pairs, extra-*.json = five new pairs.
//
// Written BEFORE any result:
// 1. DXY. The dollar index is built from EUR, JPY, GBP and CHF (their DXY weights, 87% of the index). Two readings,
//    both with candles that existed before the entry:
//    A = the live HTF rule (D/W/M CRT or trend, evaluateCrtHtfAlignment) applied to the dollar;
//    B = the dollar's own CRT on the trade's range timeframe (its last closed candle).
//    Filter = skip the trade when the dollar reads AGAINST it. Candidate only if in BOTH halves of the period the
//    kept trades make at least as much total R as all trades, and R per trade is higher.
// 2. News. Without a date list: the share of stops hit in the quarter hours after 8:30 and 14:00 New York (US data
//    and Fed times) is an UPPER limit for news stops. Compared with the share of any quarter hour's range there.
// 3. Price source. The same daily/weekly CRT read on Yahoo and on FXCM candles, day by day.
// 4. New pairs, judged TOGETHER (rule of coin-table.ts): ≥ 100 trades, ≥ 3 of 4 periods positive, 95% interval > 0.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { DemoMarket } from "../src/data/demoData";
import { aggregateCandles } from "../src/lib/data/candleAggregation";
import { withoutSundayStubs } from "../src/lib/data/yahooProvider";
import type { Candle, TradeDirection } from "../src/lib/ict/types";
import { buildMarketContext } from "../src/lib/intelligence/marketContext";
import { evaluateCrtHtfAlignment } from "../src/lib/strategies/crt/crt.strategy";
import { readCrtCycle } from "../src/lib/strategies/crt/htfCrt";
import { loadSavedMarkets } from "./crt-funnel";
import { interval, type SegmentRun, type SegmentTrade } from "./segmentStats";

type Trade = SegmentTrade & { entry: number; stop: number; status: string };
type Market = Pick<DemoMarket, "symbol" | "timeframes">;
const [dir, fxPath, yahooPath] = process.argv.slice(2);
const runs = (prefix: string) => readdirSync(dir).filter((name) => name.startsWith(prefix) && name.endsWith(".json"))
  .map((name) => JSON.parse(readFileSync(join(dir, name), "utf8")) as SegmentRun);
const baseRuns = runs("base-");
const base = baseRuns.flatMap((run) => run.trades as Trade[]).sort((a, b) => a.time - b.time);
const extra = runs("extra-").flatMap((run) => run.trades as Trade[]);
const start = Math.min(...baseRuns.map((run) => run.start));
const end = Math.max(...baseRuns.map((run) => run.end));
const fx = loadSavedMarkets(fxPath) as Market[];
const M15 = 900_000;

const total = (rows: Trade[]) => rows.reduce((sum, row) => sum + row.r, 0);
const f = (value: number, digits = 1) => `${value >= 0 ? "+" : ""}${value.toFixed(digits)}`;
const HEAD = "| | İşlem | Toplam R | İşlem başı | %95 aralık | Kazanan |\n|---|---|---|---|---|---|";
function line(name: string, rows: Trade[]) {
  if (!rows.length) return `| ${name} | 0 | | | | |`;
  const [low, high] = interval(rows);
  return `| ${name} | ${rows.length} | ${f(total(rows))} | ${f(total(rows) / rows.length, 2)} | ${f(low, 2)} … ${f(high, 2)} | ${Math.round(100 * rows.filter((row) => row.r > 0).length / rows.length)}% |`;
}
const group = (rows: Trade[], key: (row: Trade) => string) => {
  for (const value of [...new Set(rows.map(key))].sort()) console.log(line(value, rows.filter((row) => key(row) === value)));
};
const year = (row: Trade) => String(new Date(row.time).getUTCFullYear());

console.log(`# FX: bakmadığımız ne var?\n\n${new Date(start).toISOString().slice(0, 10)} → ${new Date(end).toISOString().slice(0, 10)}, brüt R\n\n## Bugün\n\n${HEAD}`);
console.log(line("5 parite", base));
group(base, (row) => row.symbol); group(base, (row) => row.rangeTf); group(base, (row) => row.direction); group(base, year);

// 1. Dollar index
const WEIGHTS: Record<string, number> = { EURUSD: -0.576, USDJPY: 0.136, GBPUSD: -0.119, USDCHF: 0.036 };
const scale = Object.values(WEIGHTS).reduce((sum, value) => sum + Math.abs(value), 0);
const legs = Object.entries(WEIGHTS).map(([symbol, weight]) => ({ weight: weight / scale, byTime: new Map(fx.find((market) => market.symbol === symbol)!.timeframes.m15.map((candle) => [candle.time, candle])) }));
const dxy: Candle[] = [];
for (const time of legs[0].byTime.keys()) {
  const rows = legs.map((leg) => leg.byTime.get(time));
  if (rows.some((row) => !row)) continue;
  const at = (key: "open" | "close") => 100 * rows.reduce((product, row, index) => product * (row![key] ** legs[index].weight), 1);
  const open = at("open"); const close = at("close");
  dxy.push({ time, open, close, high: Math.max(open, close), low: Math.min(open, close), volume: 1, closed: true });
}
dxy.sort((a, b) => a.time - b.time);
function dollar(time: number) {
  const m15 = dxy.filter((candle) => candle.time < time && candle.time >= time - 900 * 86_400_000);
  const h1 = aggregateCandles(m15, "1h");
  const daily = aggregateCandles(m15, "1d");
  const timeframes = {
    monthly: aggregateCandles(daily, "1M"), weekly: aggregateCandles(daily, "1w", { sundayOpensWeek: true }), daily: withoutSundayStubs(daily),
    h4: aggregateCandles(h1, "4h"), h1: h1.slice(-500), m15: m15.slice(-500), m5: m15.slice(-500)
  };
  return { context: buildMarketContext("DXY", timeframes), timeframes };
}
type Read = "aynı yön" | "ters" | "yön yok";
const opposite = (direction: TradeDirection): TradeDirection => direction === "long" ? "short" : "long";
const reads = new Map<Trade, { a: Read; b: Read }>();
for (const trade of base) {
  const side = trade.direction as TradeDirection;
  const usd = trade.symbol.startsWith("USD") ? side : opposite(side);
  const { context, timeframes } = dollar(trade.time);
  const rangeTf = trade.rangeTf as "1d" | "1w" | "1M";
  const aligned = (direction: TradeDirection) => rangeTf !== "1M" && evaluateCrtHtfAlignment(context, rangeTf, direction, "trend").aligned;
  const own = readCrtCycle((rangeTf === "1d" ? timeframes.daily : rangeTf === "1w" ? timeframes.weekly : timeframes.monthly).filter((candle) => candle.closed !== false)).direction;
  reads.set(trade, {
    a: aligned(usd) === aligned(opposite(usd)) ? "yön yok" : aligned(usd) ? "aynı yön" : "ters",
    b: !own ? "yön yok" : own === usd ? "aynı yön" : "ters"
  });
}
const middle = (start + end) / 2;
for (const [key, title] of [["a", "A: doların D/W/M yönü (canlı HTF kuralı)"], ["b", "B: doların aynı zaman dilimindeki CRT'si"]] as const) {
  console.log(`\n## DXY ${title}\n\n${HEAD}`);
  group(base, (row) => reads.get(row)![key]);
  const kept = base.filter((row) => reads.get(row)![key] !== "ters");
  console.log(line("filtre açık (ters olan alınmaz)", kept));
  const halves = [(row: Trade) => row.time < middle, (row: Trade) => row.time >= middle].map((part) => [total(base.filter(part)), total(kept.filter(part))]);
  const pass = halves.every(([all, keep]) => keep >= all) && total(kept) / kept.length > total(base) / base.length;
  console.log(`\nİlk yarı ${f(halves[0][0])} → ${f(halves[0][1])}R, ikinci yarı ${f(halves[1][0])} → ${f(halves[1][1])}R. Önceden yazılmış kural: ${pass ? "GEÇTİ (aday)" : "GEÇMEDİ"}`);
}

// Same dollar bet at the same time (entries within 24 hours, same dollar side)
const bets: Trade[][] = [];
const usdSide = (row: Trade) => row.symbol.startsWith("USD") ? row.direction : opposite(row.direction as TradeDirection);
for (const trade of base) {
  const open = bets.find((bet) => usdSide(bet[0]) === usdSide(trade) && trade.time - bet[0].time <= 86_400_000);
  if (open) open.push(trade); else bets.push([trade]);
}
const shared = bets.filter((bet) => bet.length > 1);
console.log(`\n## Aynı dolar işlemi (24 saat içinde aynı dolar yönü)\n\n${HEAD}\n${line("tek başına", bets.filter((bet) => bet.length === 1).flat())}\n${line("birlikte", shared.flat())}`);
console.log(`\n${shared.length} küme, ${shared.flat().length} işlem; hepsi kazanan ${shared.filter((bet) => bet.every((row) => row.r > 0)).length}, hepsi kaybeden ${shared.filter((bet) => bet.every((row) => row.r <= 0)).length}, karışık ${shared.filter((bet) => bet.some((row) => row.r > 0) && bet.some((row) => row.r <= 0)).length}. En kötü küme ${f(Math.min(...shared.map(total)))}R.`);

// 2. News hours
const clock = new Intl.DateTimeFormat("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hour12: false });
const ny = (time: number) => clock.format(time);
const WINDOWS: Record<string, string[]> = { "08:30–09:00": ["08:30", "08:45"], "14:00–14:30": ["14:00", "14:15"] };
const CONFIRM: Record<string, number> = { "1d": 3_600_000, "1w": 4 * 3_600_000, "1M": 86_400_000 };
const stops: Array<{ trade: Trade; at: number; size: number }> = [];
for (const trade of base) {
  if (trade.status !== "stopped" && trade.status !== "tp1") continue;
  const m15 = fx.find((market) => market.symbol === trade.symbol)!.timeframes.m15;
  const hit = m15.findIndex((candle) => candle.time >= trade.time + CONFIRM[trade.rangeTf] && (trade.direction === "long" ? candle.low <= trade.stop : candle.high >= trade.stop));
  if (hit < 0) continue;
  const before = m15.slice(Math.max(0, hit - 96), hit).map((candle) => candle.high - candle.low);
  stops.push({ trade, at: m15[hit].time, size: (m15[hit].high - m15[hit].low) / (before.reduce((sum, value) => sum + value, 0) / before.length) });
}
const all15 = fx.flatMap((market) => market.timeframes.m15.filter((candle) => candle.time >= start));
const labels = all15.map((candle) => ({ clock: ny(candle.time), size: (candle.high - candle.low) / candle.close }));
const allRange = labels.reduce((sum, row) => sum + row.size, 0);
console.log(`\n## Haber saatleri (New York)\n\n${stops.length} stop bulundu\n\n| Saat | Stop | Payı | Hareketin payı | O stopların mumu normalin kaç katı (orta değer) |\n|---|---|---|---|---|`);
for (const [name, slots] of Object.entries(WINDOWS)) {
  const inside = stops.filter((stop) => slots.includes(ny(stop.at)));
  const sizes = inside.map((stop) => stop.size).sort((a, b) => a - b);
  console.log(`| ${name} | ${inside.length} | ${(100 * inside.length / stops.length).toFixed(1)}% | ${(100 * labels.filter((row) => slots.includes(row.clock)).reduce((sum, row) => sum + row.size, 0) / allRange).toFixed(1)}% | ${sizes.length ? sizes[Math.floor(sizes.length / 2)].toFixed(1) : "–"} |`);
}
const news = stops.filter((stop) => Object.values(WINDOWS).flat().includes(ny(stop.at)));
console.log(`\nHaber saatindeki stop'ların toplamı ${f(total(news.map((stop) => stop.trade)))}R. Liste: ${news.map((stop) => `${new Date(stop.at).toISOString().slice(0, 16)} ${stop.trade.symbol} ×${stop.size.toFixed(1)}`).join(", ")}`);

// 3. Yahoo against FXCM
const yahoo = loadSavedMarkets(yahooPath) as Market[];
console.log("\n## Fiyat kaynağı: Yahoo ↔ FXCM\n\n| Parite | TF | Mum | İkisi de aynı okudu | CRT yalnız Yahoo'da | yalnız FXCM'de | yön ters | Kapanış farkı orta (pip) | en büyük (pip, gün) |\n|---|---|---|---|---|---|---|---|---|");
for (const market of fx) {
  const other = yahoo.find((item) => item.symbol === market.symbol);
  if (!other) continue;
  const pip = market.symbol.endsWith("JPY") ? 0.01 : 0.0001;
  for (const timeframe of ["daily", "weekly"] as const) {
    const left = new Map(other.timeframes[timeframe].filter((candle) => candle.closed !== false).map((candle, index) => [candle.time, index]));
    const right = market.timeframes[timeframe].filter((candle) => candle.closed !== false);
    const yahooClosed = other.timeframes[timeframe].filter((candle) => candle.closed !== false);
    const from = other.timeframes.h1[0].time + 60 * 86_400_000; // older Yahoo days are not New York days
    let same = 0; let onlyYahoo = 0; let onlyFxcm = 0; let flipped = 0;
    const gaps: Array<{ gap: number; time: number }> = [];
    right.forEach((candle, index) => {
      const at = left.get(candle.time);
      if (candle.time < from || at === undefined) return;
      const y = readCrtCycle(yahooClosed.slice(0, at + 1)).direction;
      const r = readCrtCycle(right.slice(0, index + 1)).direction;
      if (y === r) same += 1; else if (y && r) flipped += 1; else if (y) onlyYahoo += 1; else onlyFxcm += 1;
      gaps.push({ gap: Math.abs(yahooClosed[at].close - candle.close) / pip, time: candle.time });
    });
    if (!gaps.length) { console.log(`| ${market.symbol} | ${timeframe} | 0 | | | | | | |`); continue; }
    gaps.sort((a, b) => a.gap - b.gap);
    const worst = gaps.slice(-2).reverse().map((row) => `${row.gap.toFixed(0)} (${new Date(row.time).toISOString().slice(0, 10)})`).join(", ");
    console.log(`| ${market.symbol} | ${timeframe} | ${gaps.length} | ${same} | ${onlyYahoo} | ${onlyFxcm} | ${flipped} | ${gaps[Math.floor(gaps.length / 2)].gap.toFixed(1)} | ${worst} |`);
  }
}

// 4. New pairs
console.log(`\n## Yeni pariteler\n\n${HEAD}`);
console.log(line("bugünkü 5", base)); console.log(line("yeni 5", extra));
group(extra, (row) => row.symbol); group(extra, year);
const span = (end - start) / 4;
const periods = [0, 1, 2, 3].map((k) => total(extra.filter((row) => Math.min(3, Math.floor((row.time - start) / span)) === k)));
const pass = extra.length >= 100 && periods.filter((value) => value > 0).length >= 3 && interval(extra)[0] > 0;
console.log(`\nDört dönem: ${periods.map((value) => f(value)).join(" / ")}. Önceden yazılmış kural: ${pass ? "GEÇTİ (aday)" : "GEÇMEDİ"}`);
