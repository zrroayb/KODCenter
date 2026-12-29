// Which FX price source should we trust? (2026-12-29, owner's request; measurement only.)
//   npx tsx scripts/price-sources.ts save <dir>          → markets of Yahoo, FXCM and Twelve Data, all from 1h candles
//   npx tsx scripts/price-sources.ts live <dir>          → which free sources answer now, how fresh, how close (30 days)
//   npx tsx scripts/price-sources.ts report <dir> <trades dir>
//   npx tsx scripts/price-sources.ts old <dir> <trades dir>   → EURGBP and today's pairs on 2014-12 → 2022-12
// Trades: crt-funnel --trades, <source>-<part>.json. The third judge was meant to be Dukascopy, but its archive refused
// the download (2026-12-29); Twelve Data took its place. Its public demo key covers EURUSD and USDJPY only, so the
// other pairs get a Yahoo ↔ FXCM comparison without a judge.
//
// Written BEFORE the result: a source is judged by the other two. "Alone" = its CRT reading differs while the other
// two agree. A replacement for Yahoo must be alone on fewer days AND weeks than Yahoo, and must answer live.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DemoMarket } from "../src/data/demoData";
import { enrichWithSyntheticBidAsk } from "../src/lib/data/bidAsk";
import { aggregateCandles } from "../src/lib/data/candleAggregation";
import { parseHyperliquidCandles } from "../src/lib/data/hyperliquidProvider";
import { parseYahooChartResponse, withoutSundayStubs } from "../src/lib/data/yahooProvider";
import type { Candle, MarketSymbol } from "../src/lib/ict/types";
import { readCrtCycle } from "../src/lib/strategies/crt/htfCrt";
import { loadSavedMarkets } from "./crt-funnel";
import { FXCM_PAIRS, loadFxcmMarkets } from "./fxcmHistory";
import { interval, type SegmentRun, type SegmentTrade } from "./segmentStats";
import { loadYahooLongMarket } from "./yahooLongHistory";

const PAIRS = [...FXCM_PAIRS, "EURGBP" as MarketSymbol];
const JUDGED: MarketSymbol[] = ["EURUSD", "USDJPY"];
const SOURCES = ["yahoo", "fxcm", "twelve"] as const;
const NAME = { yahoo: "Yahoo (bugünkü)", fxcm: "FXCM", twelve: "Twelve Data" };
const DAY = 86_400_000;
const HOUR = 3_600_000;
const [mode, dir, tradesDir] = process.argv.slice(2);
const pipOf = (symbol: string) => symbol.endsWith("JPY") ? 0.01 : 0.0001;
const f = (value: number, digits = 1) => `${value >= 0 ? "+" : ""}${value.toFixed(digits)}`;
const day = (time: number) => new Date(time).toISOString().slice(0, 10);
const quantile = (values: number[], q: number) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * q))] ?? NaN;
const candle = (time: number, open: number, high: number, low: number, close: number): Candle => ({ time, open, high, low, close, volume: 1, closed: time + HOUR <= Date.now() });

function fromHours(symbol: MarketSymbol, h1: Candle[]): DemoMarket {
  const daily = aggregateCandles(h1, "1d");
  const tag = (candles: Candle[]) => enrichWithSyntheticBidAsk(candles, symbol);
  return { symbol, name: symbol, timeframes: {
    monthly: tag(aggregateCandles(daily, "1M")), weekly: tag(aggregateCandles(daily, "1w", { sundayOpensWeek: true })), daily: tag(withoutSundayStubs(daily)),
    h4: tag(aggregateCandles(h1, "4h")), h1: tag(h1), m15: tag(h1), m5: tag(h1)
  } };
}

async function save() {
  const yahoo: DemoMarket[] = [];
  for (const symbol of PAIRS) yahoo.push(await loadYahooLongMarket({ symbol, name: symbol, yahoo: `${symbol}=X` }));
  const fxcm = (await loadFxcmMarkets(730, Date.now(), PAIRS)).map((market) => fromHours(market.symbol, market.timeframes.h1.map((row) => candle(row.time, row.open, row.high, row.low, row.close))));
  const twelve: DemoMarket[] = [];
  for (const symbol of JUDGED) twelve.push(fromHours(symbol, await twelveHours(symbol)));
  // The same end for all three: the last hour every source has.
  const end = Math.min(...[yahoo, fxcm, twelve].flat().map((market) => market.timeframes.h1.at(-1)!.time));
  for (const [name, markets] of Object.entries({ yahoo, fxcm, twelve })) {
    for (const market of markets) {
      const last = market.timeframes.h1.at(-1)!.time;
      console.log(`${name} ${market.symbol}: ${market.timeframes.h1.length} saat, ${day(market.timeframes.h1[0].time)} → ${new Date(last).toISOString().slice(0, 16)}`);
      market.timeframes.m15 = market.timeframes.m15.filter((row) => row.time <= end);
    }
    writeFileSync(join(dir, `${name}.json`), JSON.stringify(markets));
  }
}

// About three years of hours, newest page first; the demo key allows few calls a minute.
async function twelveHours(symbol: string) {
  const rows = new Map<number, Candle>();
  let end = new Date().toISOString().slice(0, 19).replace("T", " ");
  for (let page = 0; page < 6; page += 1) {
    if (page) await new Promise((done) => setTimeout(done, 10_000));
    const url = `https://api.twelvedata.com/time_series?symbol=${symbol.slice(0, 3)}/${symbol.slice(3)}&interval=1h&outputsize=5000&timezone=UTC&end_date=${encodeURIComponent(end)}&apikey=demo`;
    const body = await get(url) as { message?: string; values?: Array<Record<string, string>> };
    if (!body.values?.length) throw new Error(`Twelve Data ${symbol}: ${body.message ?? "boş"}`);
    const before = rows.size;
    for (const row of body.values) { const time = Date.parse(`${row.datetime.replace(" ", "T")}Z`); rows.set(time, candle(time, Number(row.open), Number(row.high), Number(row.low), Number(row.close))); }
    end = body.values.at(-1)!.datetime;
    if (rows.size === before || body.values.length < 5000 || Date.parse(end) < Date.now() - 1150 * DAY) break;
  }
  return [...rows.values()].sort((a, b) => a.time - b.time);
}

// --- live ---------------------------------------------------------------------------------------------------
const get = async (url: string, init: RequestInit = {}) => {
  const response = await fetch(url, { ...init, headers: { "User-Agent": "Mozilla/5.0", ...init.headers }, signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status} ${(await response.text()).slice(0, 80)}`);
  return response.json();
};
const from = Date.now() - 30 * DAY;
type Loader = (symbol: string) => Promise<Candle[]>;
const LIVE: Record<string, Loader> = {
  Yahoo: async (symbol) => parseYahooChartResponse(await get(`https://query2.finance.yahoo.com/v8/finance/chart/${symbol}=X?interval=1h&range=60d`), "1h"),
  Kraken: async (symbol) => {
    const { result, error } = await get(`https://api.kraken.com/0/public/OHLC?pair=${symbol}&interval=60`) as { result?: Record<string, unknown>; error: string[] };
    const rows = Object.values(result ?? {}).find(Array.isArray) as Array<Array<string | number>> | undefined;
    if (!rows) throw new Error(error.join());
    return rows.filter((row) => Number(row[6]) > 0).map((row) => candle(Number(row[0]) * 1000, Number(row[1]), Number(row[2]), Number(row[3]), Number(row[4])));
  },
  Hyperliquid: async (symbol) => {
    const coin = { EURUSD: "xyz:EUR", GBPUSD: "xyz:GBP", USDJPY: "xyz:JPY" }[symbol];
    if (!coin) throw new Error("yok");
    return parseHyperliquidCandles(await get("https://api.hyperliquid.xyz/info", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "candleSnapshot", req: { coin, interval: "1h", startTime: from - 10 * DAY, endTime: Date.now() } }) }), "1h");
  },
  "Binance (EURUSDT)": async (symbol) => {
    if (symbol !== "EURUSD") throw new Error("yok");
    return (await get(`https://data-api.binance.vision/api/v3/klines?symbol=EURUSDT&interval=1h&limit=1000`) as Array<Array<string | number>>).map((row) => candle(Number(row[0]), Number(row[1]), Number(row[2]), Number(row[3]), Number(row[4])));
  },
  // Public demo key: shows whether the data is good, only for the pairs it covers. The live app would need its own free key.
  "Twelve Data": async (symbol) => {
    const body = await get(`https://api.twelvedata.com/time_series?symbol=${symbol.slice(0, 3)}/${symbol.slice(3)}&interval=1h&outputsize=900&timezone=UTC&apikey=demo`) as { message?: string; values?: Array<Record<string, string>> };
    if (!body.values) throw new Error(body.message?.slice(0, 90) ?? "boş");
    return body.values.map((row) => candle(Date.parse(`${row.datetime.replace(" ", "T")}Z`), Number(row.open), Number(row.high), Number(row.low), Number(row.close))).reverse();
  },
  FXCM: async (symbol) => loadSavedMarkets(join(dir, "fxcm.json")).find((market) => market.symbol === symbol)!.timeframes.h1
};
const nyDays = (h1: Candle[]) => withoutSundayStubs(aggregateCandles(h1, "1d")).slice(1).filter((row) => row.closed !== false);

async function live() {
  console.log(`## Şu an cevap veriyor mu? (${new Date().toISOString().slice(0, 16)} UTC)\n\nFark: son 30 günün New York günlük mumlarında, kaynakların orta değerine göre.\n\n| Parite | Kaynak | Son saat mumu | Gün | Tepe/dip farkı orta (pip) | en kötü %5 (pip) | CRT okuması çoğunluktan farklı |\n|---|---|---|---|---|---|---|`);
  for (const symbol of PAIRS) {
    const loaded: Array<{ name: string; days: Candle[]; last: number }> = [];
    for (const [name, load] of Object.entries(LIVE)) {
      try {
        const h1 = (await load(symbol)).filter((row) => row.time >= from - 10 * DAY);
        if (!h1.length) throw new Error("son 40 günde mum yok");
        loaded.push({ name, days: nyDays(h1).filter((row) => ![0, 6].includes(new Date(row.time).getUTCDay())), last: h1.at(-1)!.time });
      } catch (error) { console.log(`| ${symbol} | ${name} | ${error instanceof Error ? error.message.replace(/[|\n]/g, " ") : error} | | | | |`); }
    }
    const pip = pipOf(symbol);
    const times = [...new Set(loaded.flatMap((item) => item.days.map((row) => row.time)))].filter((time) => time >= from);
    const middle = new Map(times.map((time) => {
      const rows = loaded.flatMap((item) => item.days.filter((row) => row.time === time));
      const reads = loaded.map((item) => item.days.findIndex((row) => row.time === time)).map((at, index) => at < 1 ? undefined : readCrtCycle(loaded[index].days.slice(0, at + 1)).direction ?? "yok");
      const count = (value: string) => reads.filter((read) => read === value).length;
      const best = ["long", "short", "yok"].sort((a, b) => count(b) - count(a))[0];
      return [time, { high: quantile(rows.map((row) => row.high), 0.5), low: quantile(rows.map((row) => row.low), 0.5), best: count(best) > reads.filter(Boolean).length / 2 ? best : undefined, n: rows.length }];
    }));
    for (const item of loaded) {
      const rows = item.days.map((row, index) => ({ row, index, mid: middle.get(row.time) })).filter((entry) => entry.mid && entry.mid.n >= 3 && entry.index > 0);
      const gaps = rows.flatMap(({ row, mid }) => [Math.abs(row.high - mid!.high) / pip, Math.abs(row.low - mid!.low) / pip]);
      const judged = rows.filter(({ mid }) => mid!.best);
      const wrong = judged.filter(({ index, mid }) => (readCrtCycle(item.days.slice(0, index + 1)).direction ?? "yok") !== mid!.best).length;
      console.log(`| ${symbol} | ${item.name} | ${((Date.now() - item.last) / 60_000).toFixed(0)} dk önce açıldı | ${rows.length} | ${quantile(gaps, 0.5).toFixed(1)} | ${quantile(gaps, 0.95).toFixed(1)} | ${wrong}/${judged.length} |`);
    }
  }
}

// --- two years ----------------------------------------------------------------------------------------------
type Trade = SegmentTrade & { entry: number; stop: number };
function report() {
  const markets = Object.fromEntries(SOURCES.map((name) => [name, loadSavedMarkets(join(dir, `${name}.json`))])) as Record<typeof SOURCES[number], DemoMarket[]>;
  console.log("## İki yıl: üç kaynak yan yana\n\n\"Tek başına\" = o kaynak CRT'yi farklı okudu, diğer ikisi aynı okudu.");
  for (const timeframe of ["daily", "weekly"] as const) {
    console.log(`\n### ${timeframe === "daily" ? "Günlük" : "Haftalık"} mumlar\n\n| Parite | Mum | Üçü aynı | ${SOURCES.map((name) => `${NAME[name]} tek başına`).join(" | ")} | Üçü de farklı | ${SOURCES.map((name) => `${NAME[name]} kapanış farkı orta / en kötü %1 / en büyük (pip)`).join(" | ")} |\n|${"---|".repeat(10)}`);
    const sums = [0, 0, 0, 0, 0, 0];
    for (const symbol of JUDGED) {
      const pip = pipOf(symbol);
      const series = SOURCES.map((name) => markets[name].find((market) => market.symbol === symbol)!);
      const start = Math.max(...series.map((market) => market.timeframes.h1[0].time)) + 60 * DAY; // older Yahoo days are not New York days
      const rows = series.map((market) => market.timeframes[timeframe].filter((row) => row.closed !== false));
      const index = rows.map((list) => new Map(list.map((row, at) => [row.time, at])));
      const stop = Math.min(...series.map((market) => market.timeframes.m15.at(-1)!.time)) - (timeframe === "daily" ? DAY : 7 * DAY);
      const tally = [0, 0, 0, 0, 0, 0]; const gaps: number[][] = [[], [], []]; const worst = ["", "", ""];
      for (const row of rows[0]) {
        const at = index.map((map) => map.get(row.time));
        if (row.time < start || row.time > stop || at.some((value) => value === undefined)) continue;
        const reads = rows.map((list, k) => readCrtCycle(list.slice(Math.max(0, at[k]! - 12), at[k]! + 1)).direction ?? "yok");
        tally[0] += 1;
        const [a, b, c] = reads;
        if (a === b && b === c) tally[1] += 1; else if (b === c) tally[2] += 1; else if (a === c) tally[3] += 1; else if (a === b) tally[4] += 1; else tally[5] += 1;
        const closes = rows.map((list, k) => list[at[k]!].close); const middle = quantile(closes, 0.5);
        closes.forEach((close, k) => { const gap = Math.abs(close - middle) / pip; if (gap >= Math.max(0, ...gaps[k])) worst[k] = day(row.time); gaps[k].push(gap); });
      }
      tally.forEach((value, k) => { sums[k] += value; });
      console.log(`| ${symbol} | ${tally.join(" | ")} | ${gaps.map((list, k) => `${quantile(list, 0.5).toFixed(1)} / ${quantile(list, 0.99).toFixed(1)} / ${Math.max(...list).toFixed(0)} (${worst[k]})`).join(" | ")} |`);
    }
    console.log(`| **Toplam** | ${sums.join(" | ")} | | | |`);
  }
  twoWay(markets.yahoo, markets.fxcm);
  disputes(markets);

  const all = SOURCES.map((name) => readdirSync(tradesDir).filter((file) => file.startsWith(`${name}-`)).flatMap((file) => (JSON.parse(readFileSync(join(tradesDir, file), "utf8")) as SegmentRun).trades as Trade[]));
  const total = (rows: Trade[]) => rows.reduce((sum, row) => sum + row.r, 0);
  const span: Record<string, number> = { "1d": DAY, "1w": 7 * DAY, "1M": 31 * DAY };
  const same = (a: Trade, b: Trade) => a.symbol === b.symbol && a.rangeTf === b.rangeTf && a.direction === b.direction && Math.abs(a.time - b.time) < span[a.rangeTf];
  const [yahoo, fxcm] = all;
  const shared = yahoo.filter((row) => fxcm.some((other) => same(row, other)));
  console.log(`\n## Yahoo ↔ FXCM, altı parite\n\nYahoo ${yahoo.length} işlem ${f(total(yahoo))}R, FXCM ${fxcm.length} işlem ${f(total(fxcm))}R. İkisinde de olan ${shared.length}; yalnız Yahoo'da ${yahoo.length - shared.length}, yalnız FXCM'de ${fxcm.filter((row) => !yahoo.some((other) => same(row, other))).length}.\n\n| Parite | Yahoo | FXCM |\n|---|---|---|`);
  for (const symbol of PAIRS) console.log(`| ${symbol} | ${[yahoo, fxcm].map((rows) => { const own = rows.filter((row) => row.symbol === symbol); return `${own.length} / ${f(total(own))}R`; }).join(" | ")} |`);
  const runs = all.map((rows) => rows.filter((row) => JUDGED.includes(row.symbol as MarketSymbol)));
  console.log(`\n## Aynı kurallar, üç kaynak (${JUDGED.join(", ")}): hangi işlemler çıkıyor?\n\n| Kaynak | İşlem | Toplam R | Diğer ikisinde de var | yalnız birinde | hiçbirinde yok | hiçbirinde olmayanların R'ı |\n|---|---|---|---|---|---|---|`);
  runs.forEach((rows, k) => {
    const others = runs.filter((_, index) => index !== k);
    const seen = rows.map((row) => others.filter((list) => list.some((other) => same(row, other))).length);
    console.log(`| ${NAME[SOURCES[k]]} | ${rows.length} | ${f(total(rows))} | ${seen.filter((n) => n === 2).length} | ${seen.filter((n) => n === 1).length} | ${seen.filter((n) => n === 0).length} | ${f(total(rows.filter((_, index) => seen[index] === 0)))} |`);
  });
  console.log(`\n| Parite | ${SOURCES.map((name) => NAME[name]).join(" | ")} |\n|---|---|---|---|`);
  for (const symbol of JUDGED) console.log(`| ${symbol} | ${runs.map((rows) => { const own = rows.filter((row) => row.symbol === symbol); return `${own.length} / ${f(total(own))}R`; }).join(" | ")} |`);
}

const closedDays = (markets: DemoMarket[], symbol: string) => markets.find((market) => market.symbol === symbol)!.timeframes.daily.filter((row) => row.closed !== false);
const startOf = (...lists: DemoMarket[]) => Math.max(...lists.map((market) => market.timeframes.h1[0].time)) + 60 * DAY;

function twoWay(yahoo: DemoMarket[], fxcm: DemoMarket[]) {
  console.log(`\n### Yahoo ↔ FXCM günlük mumlar (hakemsiz)\n\n| Parite | Mum | CRT okuması farklı | Tepe/dip farkı orta (pip) | en kötü %5 | Kapanış farkı > 15 pip olan günler |\n|---|---|---|---|---|---|`);
  for (const symbol of PAIRS) {
    const pip = pipOf(symbol); const [a, b] = [closedDays(yahoo, symbol), closedDays(fxcm, symbol)];
    const start = startOf(yahoo.find((market) => market.symbol === symbol)!, fxcm.find((market) => market.symbol === symbol)!);
    const at = new Map(b.map((row, index) => [row.time, index]));
    let n = 0; let differs = 0; const gaps: number[] = []; const far: string[] = [];
    a.forEach((row, i) => {
      const j = at.get(row.time);
      if (row.time < start || j === undefined) return;
      n += 1;
      if (readCrtCycle(a.slice(Math.max(0, i - 12), i + 1)).direction !== readCrtCycle(b.slice(Math.max(0, j - 12), j + 1)).direction) differs += 1;
      gaps.push(Math.abs(row.high - b[j].high) / pip, Math.abs(row.low - b[j].low) / pip);
      if (Math.abs(row.close - b[j].close) / pip > 15) far.push(day(row.time));
    });
    console.log(`| ${symbol} | ${n} | ${differs} | ${quantile(gaps, 0.5).toFixed(1)} | ${quantile(gaps, 0.95).toFixed(1)} | ${far.join(", ") || "yok"} |`);
  }
}

// The days on which one source is far from the others, so the wrong one can be named.
function disputes(markets: Record<typeof SOURCES[number], DemoMarket[]>) {
  console.log(`\n### Kaynakların 10 pipten çok ayrıldığı günler (tepe / dip / kapanış)\n\n| Parite | Gün | ${SOURCES.map((name) => NAME[name]).join(" | ")} | Ayrı duran |\n|---|---|---|---|---|---|`);
  const alone = [0, 0, 0]; let shown = 0;
  for (const symbol of JUDGED) {
    const pip = pipOf(symbol); const rows = SOURCES.map((name) => new Map(closedDays(markets[name], symbol).map((row) => [row.time, row])));
    const start = startOf(...SOURCES.map((name) => markets[name].find((market) => market.symbol === symbol)!));
    for (const time of rows[0].keys()) {
      const three = rows.map((map) => map.get(time));
      if (time < start || three.some((row) => !row)) continue;
      const odd = new Set<number>(); let far = false;
      for (const key of ["high", "low", "close"] as const) {
        const values = three.map((row) => row![key] / pip); const middle = quantile(values, 0.5);
        if (Math.max(...values) - Math.min(...values) <= 10) continue;
        far = true;
        const off = values.map((value) => Math.abs(value - middle)); odd.add(off.indexOf(Math.max(...off)));
      }
      if (!far) continue;
      odd.forEach((k) => { alone[k] += 1; });
      if ((shown += 1) <= 40) console.log(`| ${symbol} | ${day(time)} | ${three.map((row) => [row!.high, row!.low, row!.close].map((value) => value.toFixed(symbol.endsWith("JPY") ? 2 : 4)).join(" / ")).join(" | ")} | ${[...odd].map((k) => NAME[SOURCES[k]]).join(", ")} |`);
    }
  }
  console.log(`\nToplam ${shown} gün. Ayrı duran: ${SOURCES.map((name, k) => `${NAME[name]} ${alone[k]}`).join(", ")}.`);
}

// EURGBP in years nobody looked at (it was found on 2022-12 → 2026-12). Written BEFORE the result: candidate only if
// ≥ 30 trades, both four-year blocks positive in total R. The interval is printed; the owner decides.
function oldYears() {
  const files = readdirSync(tradesDir).filter((file) => file.startsWith("old"));
  const blocks = ["old1", "old2"].map((prefix) => files.filter((file) => file.startsWith(prefix)).map((file) => JSON.parse(readFileSync(join(tradesDir, file), "utf8")) as SegmentRun));
  console.log(`\n## Hiç bakılmamış eski yıllar (FXCM, 15m)\n\n| Parite | ${blocks.map((runs) => runs.length ? `${day(Math.min(...runs.map((run) => run.start)))} → ${day(Math.max(...runs.map((run) => run.end)))}` : "–").join(" | ")} | Toplam | İşlem başı | %95 aralık |\n|---|---|---|---|---|---|`);
  const line = (name: string, keep: (row: SegmentTrade) => boolean) => {
    const parts = blocks.map((runs) => runs.flatMap((run) => run.trades).filter(keep) as Trade[]);
    const all = parts.flat();
    const sum = (rows: SegmentTrade[]) => rows.reduce((value, row) => value + row.r, 0);
    const [low, high] = all.length ? interval(all) : [0, 0];
    console.log(`| ${name} | ${parts.map((rows) => `${rows.length} / ${f(sum(rows))}R`).join(" | ")} | ${all.length} / ${f(sum(all))}R | ${f(sum(all) / Math.max(1, all.length), 2)} | ${f(low, 2)} … ${f(high, 2)} |`);
    return { all, pass: all.length >= 30 && parts.every((rows) => sum(rows) > 0) };
  };
  for (const symbol of FXCM_PAIRS) line(symbol, (row) => row.symbol === symbol);
  line("bugünkü 5", (row) => row.symbol !== "EURGBP");
  const verdict = line("EURGBP", (row) => row.symbol === "EURGBP");
  console.log(`\nEURGBP, önceden yazılmış kural: ${verdict.pass ? "GEÇTİ (aday)" : "GEÇMEDİ"}`);
}

if (mode === "save") await save(); else if (mode === "live") await live(); else if (mode === "old") oldYears(); else report();
