// CRT huni ölçümü (denetim 2026-11, docs/CRT_DENETIM_2026-11.md). SALT OKUR: motoru değiştirmez,
// replay'in kullandığı aynı zaman dilimleriyle (closed + forming HTF) her taramada TÜM anchor
// sinyallerini okur ve her kapıda kaç adayın elendiğini sayar:
//   raid → C2 içeride kapandı → reclaim → ChoCH → POI → C3'te retest (entry confirmed)
//   → key level → D/W/M yön → PD → RR → diğer blocker'lar → READY
// READY olan her benzersiz setup için iki sonuç ölçer:
//   - dolumdan (retest mumu) itibaren canlı kuralla (EQ'da BE, DOL hedef, stop) → "fill"
//   - replay'in yaptığı gibi tarama anından itibaren yeniden dokunuş bekleyerek → "replay"
// ve READY'leri kapı kombinasyonlarına göre kırar. Ayrıca yalnız D/W/M veya key level kapısına
// takılan (girişi dolmuş) setup'ları "kapı kapalı olsaydı" diye aynı kuralla ölçer.
//
// Kullanım:
//   npx tsx scripts/crt-funnel.ts --demo                 (sentetik demo veri)
//   npx tsx scripts/crt-funnel.ts --yahoo                (Yahoo/Binance; ağ gerekir — GitHub Actions)
//   npx tsx scripts/crt-funnel.ts --input markets.json   (DemoMarket[] JSON)
//   seçenekler: --days 30  --every 4  --out funnel.md  --json funnel.json
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadBinanceLongMarket } from "./binanceLongHistory";
import { isExtraCoin, loadExtraCoin, setExtraCoinPrice } from "./extraCoins";
import { EXTRA_FX, loadFxcmMarkets } from "./fxcmHistory";
import { loadYahooLongMarket } from "./yahooLongHistory";
import { REPLAY_ARCHIVE_VERSION } from "../src/lib/backtest/replayArchive";
import { createDemoMarkets, type DemoMarket } from "../src/data/demoData";
import { __runtimeReplayInternals } from "../src/lib/backtest/runtimeReplay";
import * as yahooProvider from "../src/lib/data/yahooProvider";
import { loadYahooMarketBatch, withoutSundayStubs, YAHOO_SYMBOLS } from "../src/lib/data/yahooProvider";
import type { Candle, MarketContext, MarketSymbol, TradingSignal } from "../src/lib/ict/types";
import { buildMarketContext } from "../src/lib/intelligence/marketContext";
import { attachSmtDivergences } from "../src/lib/intelligence/smtEngine";
import * as crtModule from "../src/lib/strategies/crt/crt.strategy";
import { crtStrategy } from "../src/lib/strategies/crt/crt.strategy";
import { symbolSpec } from "../src/lib/ict/symbolSpec";
import { isCryptoSymbol } from "../src/lib/ict/symbols";
import { aggregateCandles, setNyDailyAnchorHour } from "../src/lib/data/candleAggregation";
import { CHOCH_FAILURE_LABEL, chochFailureReason, isResolvedReady, mergeReadyArchive, type ArchivedReady, DEPTH_GATES, depth, GATE_LABEL, gateFlags, type ChochFailure, type Gate } from "./crtFunnelGates";

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const option = (name: string) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
};
const DAY = 24 * 60 * 60 * 1000;
const M15 = 15 * 60 * 1000;
const windowDays = Number(option("days") ?? 30);
const scanEvery = Math.max(1, Number(option("every") ?? 4));
// Variant flags (measurement only): ChoCH reference and window, plus the scan-grid phase. --shift N
// scans the candles N 15m bars later in the --every grid — that phase alone moved the result ~2.7R
// in the 2026-11-14 run, so every variant is measured at several phases.
const settings: Record<string, string | number | boolean> = {
  ...crtStrategy.defaultSettings,
  ...(option("choch-reference") ? { chochReference: option("choch-reference")! } : {}),
  ...(option("choch-window") ? { chochWindow: option("choch-window")! } : {}),
  ...(option("entry-confirm") ? { entryConfirm: option("entry-confirm")! } : {}),
  ...(option("entry-model") ? { entryModel: option("entry-model")! } : {}),
  ...(option("htf-direction") ? { htfDirection: option("htf-direction")! } : {}),
  ...(option("key-level") ? { keyLevel: option("key-level")! } : {}),
  ...(option("mss") ? { mssReference: option("mss")! } : {}),
  ...(option("model1-candle") ? { model1Candle: option("model1-candle")! } : {}),
  ...(option("choch-break") ? { chochBreak: option("choch-break")! } : {}),
  ...(option("key-level-opens") ? { keyLevelOpens: option("key-level-opens")! } : {}),
  ...(option("sweep-restart") ? { sweepRestart: option("sweep-restart")! } : {}),
  ...(option("sweep-candle") ? { sweepCandle: option("sweep-candle")! } : {}),
  // Live default since 2026-12-08: no 4H→15m family; --anchor4h on = old (measurement).
  anchor4h: option("anchor4h") ?? "off",
  ...(option("c3-beyond-c2") ? { c3BeyondC2: option("c3-beyond-c2")! } : {}),
  ...(option("entry-reclaim") ? { entryReclaim: option("entry-reclaim")! } : {}),
  ...(option("late-ready") ? { lateReady: option("late-ready")! } : {}),
  ...(option("c3-first-quarter") ? { c3FirstQuarter: option("c3-first-quarter")! } : {}),
  ...(option("candle3-plus") ? { candle3Plus: option("candle3-plus")! } : {}),
  ...(option("stale-raid") ? { staleRaid: option("stale-raid")! } : {}),
  ...(option("c3-open") ? { c3Open: option("c3-open")! } : {}),
  ...(option("week4") ? { week4: option("week4")! } : {}),
  ...(option("key-level-source") ? { keyLevelSource: option("key-level-source")! } : {}),
  ...(option("t2-target") ? { t2Target: option("t2-target")! } : {}),
  ...(option("crypto-weekend") ? { cryptoWeekend: option("crypto-weekend")! } : {}),
  ...(option("exit-model") ? { exitModel: option("exit-model")! } : {}),
  ...(option("max-cost-share") ? { maxCostShare: Number(option("max-cost-share")) } : {}),
  ...(option("eq-before-entry") ? { eqBeforeEntry: option("eq-before-entry")! } : {}),
  ...(option("market-trend") ? { marketTrend: option("market-trend")! } : {}),
  ...(option("kiss-of-death") ? { kissOfDeath: option("kiss-of-death")! } : {})
};
const variant = option("variant") ?? "HEAD";
const shift = Math.max(0, Number(option("shift") ?? 0));
// Same numbers as crtChochOptions in the engine, computed here so this script also runs inside an
// older engine checkout (the V0 baseline) that does not export it.
// The engine's own numbers when it exports them (since 2026-12-07 the default has no candle limit:
// Candle 3 bounds the entry); an older checkout without crtChochOptions used 12/16 (wide 24/32).
const engineChochOptions = (crtModule as Record<string, unknown>).crtChochOptions as ((value: Record<string, unknown>) => { maxDelay: number; freshness: number }) | undefined;
const chochWindow = engineChochOptions
  ? (({ maxDelay, freshness }) => ({ maxDelay, freshness }))(engineChochOptions(settings))
  : settings.chochWindow === "wide" ? { maxDelay: 24, freshness: 32 } : { maxDelay: 12, freshness: 16 };

function rangeCandles(context: MarketContext, rangeTf: string): Candle[] {
  if (rangeTf === "4h") return context.timeframes.h4;
  if (rangeTf === "1d") return context.timeframes.daily;
  if (rangeTf === "1w") return context.timeframes.weekly;
  return context.timeframes.monthly;
}

// C1 = latest range candle with the signal's high/low; C2 = first later candle sweeping it.
function cycleOf(context: MarketContext, signal: TradingSignal) {
  const anchor = signal.crtAnchor;
  if (!anchor) return undefined;
  const candles = rangeCandles(context, anchor.rangeTf);
  let c1 = -1;
  for (let index = candles.length - 1; index >= 0; index -= 1) {
    if (Math.abs(candles[index].high - anchor.rangeHigh) < 1e-9 && Math.abs(candles[index].low - anchor.rangeLow) < 1e-9) { c1 = index; break; }
  }
  if (c1 < 0) return undefined;
  const c2 = candles.findIndex((candle, index) => index > c1 && (candle.high > anchor.rangeHigh || candle.low < anchor.rangeLow));
  if (c2 < 0) return undefined;
  return { adjacent: c2 === c1 + 1, c3Open: candles[c2 + 1]?.time };
}

// A live trade has no time limit: it runs to its stop or T2. Until 2026-12-23 this measurement closed it
// after 96 confirm candles (4 days for a 1D CRT) at the price of that moment; in the 4-year crypto test
// 36 of 161 trades were such marks and carried +58.5R of the +56.7R total. Now to the end of the data.
const HOLD = Number.POSITIVE_INFINITY;

type Outcome = { status: "tp1" | "tp2" | "breakeven" | "stopped" | "open" | "not-filled"; r: number };

// Outcome from the fill, stop first on a shared candle. Exit models measured on the SAME fills:
// "eq-partial-nobe" = LIVE rule since 2026-12-16 (half at EQ, the rest keeps the original stop to T2);
// "eq-partial" = live 2026-12-07 → 12-16 (half at EQ, stop of the rest to entry, rest to T2); "dol-be" = live 2026-09-27 → 12-07 (all to DOL, stop to entry once EQ printed);
// "eq-full" = everything closed at EQ.
// "t2-only": no partial, no break-even, the whole position to T2 or the stop (measurement, 2026-12-16).
type ExitModel = "dol-be" | "eq-partial" | "eq-full" | "eq-partial-nobe" | "t2-only";
function outcomeFromFill(signal: TradingSignal, m15: Candle[], fillTime: number, maxCandles: number, exit: ExitModel = "eq-partial-nobe"): Outcome {
  const { entry, stopLoss, targets, riskDistance } = signal.plan;
  const short = signal.direction === "short";
  const candles = m15.filter((candle) => candle.time >= fillTime).slice(0, maxCandles);
  // Entry at the fill candle's close (entryConfirm "close"): fillTime is already the next candle.
  const atClose = signal.evidence.find((item) => item.id === "entry")?.metadata?.atClose === true;
  const start = atClose ? 0 : candles.findIndex((candle) => candle.low <= entry && candle.high >= entry);
  if (start < 0) return { status: "not-filled", r: 0 };
  let be = false;
  const noBe = exit === "eq-partial-nobe" || exit === "t2-only";
  const halfAtEq = exit === "eq-partial" || exit === "eq-partial-nobe";
  const eqR = Math.abs(targets[0] - entry) / riskDistance;
  const dolR = Math.abs(targets[1] - entry) / riskDistance;
  // eq-partial: half is banked at EQ, so a later scratch/DOL only moves the other half.
  const banked = () => (halfAtEq && be ? 0.5 * eqR : 0);
  const runner = halfAtEq && be ? 0.5 : 1;
  for (const candle of candles.slice(start)) {
    const stop = be && !noBe ? entry : stopLoss;
    if (short ? candle.high >= stop : candle.low <= stop) {
      if (noBe) return be && halfAtEq ? { status: "tp1", r: banked() - 0.5 } : { status: "stopped", r: -1 };
      return be ? { status: exit === "eq-partial" ? "tp1" : "breakeven", r: banked() } : { status: "stopped", r: -1 };
    }
    if (exit === "eq-full" && (short ? candle.low <= targets[0] : candle.high >= targets[0])) return { status: "tp1", r: eqR };
    if (short ? candle.low <= targets[1] : candle.high >= targets[1]) return { status: "tp2", r: halfAtEq ? 0.5 * eqR + 0.5 * dolR : dolR };
    if (short ? candle.low <= targets[0] : candle.high >= targets[0]) be = true;
  }
  const last = candles.at(-1);
  // Filled on the very last candle of the data: nothing after it yet.
  if (!last) return { status: "open", r: 0 };
  return { status: "open", r: banked() + runner * Math.max(-1, (short ? entry - last.close : last.close - entry) / riskDistance) };
}

// The trade as a reader of the alert could take it (2026-12-28): a setup can become READY hours or days after
// its fill candle (e.g. the HTF direction turns later). The measured entry was still the old fill price, which
// nobody could get any more. Entry = the price when READY was first seen, same stop and targets; nothing left
// (stop or T2 already passed) = no trade.
export function outcomeWhenSeen(signal: TradingSignal, m15: Candle[], fillTime: number, seen: number): Outcome {
  if (seen <= fillTime) return outcomeFromFill(signal, m15, fillTime, HOLD);
  const { stopLoss, targets } = signal.plan;
  const short = signal.direction === "short";
  const price = m15.filter((candle) => candle.time < seen).at(-1)?.close;
  const passed = (level: number) => typeof price === "number" && (short ? price <= level : price >= level);
  if (typeof price !== "number" || passed(targets[1]) || !(short ? price < stopLoss : price > stopLoss)) return { status: "not-filled", r: 0 };
  const since = m15.filter((candle) => candle.time >= fillTime && candle.time < seen);
  if (since.some((candle) => (short ? candle.high >= stopLoss || candle.low <= targets[1] : candle.low <= stopLoss || candle.high >= targets[1]))) return { status: "not-filled", r: 0 };
  const now: TradingSignal = {
    ...signal,
    plan: { ...signal.plan, entry: price, targets: passed(targets[0]) ? [targets[1], targets[1]] : targets, riskDistance: Math.abs(stopLoss - price) },
    evidence: signal.evidence.map((item) => (item.id === "entry" ? { ...item, metadata: { ...item.metadata, atClose: true } } : item))
  };
  return outcomeFromFill(now, m15, seen, HOLD);
}

// Furthest the trade went in its favour (in R) before the ORIGINAL stop or the DOL was hit — tells
// whether a closer exit would have paid where DOL+BE scratched or lost (measurement only).
function mfeFromFill(signal: TradingSignal, m15: Candle[], fillTime: number, maxCandles: number): number {
  const { entry, stopLoss, targets, riskDistance } = signal.plan;
  const short = signal.direction === "short";
  let best = 0;
  for (const candle of m15.filter((item) => item.time >= fillTime).slice(0, maxCandles)) {
    best = Math.max(best, (short ? entry - candle.low : candle.high - entry) / riskDistance);
    if (short ? candle.high >= stopLoss : candle.low <= stopLoss) break;
    if (short ? candle.low <= targets[1] : candle.high >= targets[1]) break;
  }
  return best;
}

type SetupRecord = {
  key: string;
  symbol: string;
  rangeTf: string;
  direction: string;
  bestDepth: number;
  // Why the ChoCH gate stopped it (only when its deepest reach stopped at the ChoCH gate).
  chochReason?: ChochFailure;
  stoppedAt?: Gate;
  firstReady?: { time: number; signal: TradingSignal; context: MarketContext; flags: Record<Gate, boolean> };
  counterfactual?: { signal: TradingSignal; gates: string };
};

// SMT-only partner data (DXY, silver, ES, YM) lives in a side file next to markets.json
// (`<file>.smt.json`), so older engine checkouts reading markets.json never see unknown symbols.
// Older engine checkouts (the V0 baseline) have no SMT-only symbols: then SMT data is skipped.
const SMT_SYMBOLS = (((yahooProvider as Record<string, unknown>).YAHOO_SMT_SYMBOLS ?? []) as Array<{ symbol: MarketSymbol }>).map((item) => item.symbol);
let smtMarkets: DemoMarket[] = [];
const smtSidecar = (path: string) => path.replace(/\.json$/, "") + ".smt.json";

// Long histories (2026-12-08): one JSON string for all markets overflowed V8's string limit (4 years of
// crypto 15m). Save one JSON line per market and leave out m5 when it is the same series as m15.
function saveMarkets(path: string, markets: DemoMarket[]) {
  writeFileSync(path, "");
  for (const market of markets) {
    const sameM5 = market.timeframes.m5 === market.timeframes.m15 || market.timeframes.m5.length === market.timeframes.m15.length;
    const slim = sameM5 ? { ...market, timeframes: { ...market.timeframes, m5: [] }, m5IsM15: true } : market;
    appendFileSync(path, `${JSON.stringify(slim)}\n`);
  }
}

export function loadSavedMarkets(path: string): DemoMarket[] {
  const raw = readFileSync(path, "utf8");
  const rows = raw.trimStart().startsWith("[") ? JSON.parse(raw) as Array<DemoMarket & { m5IsM15?: boolean }> : raw.split("\n").filter(Boolean).map((line) => JSON.parse(line) as DemoMarket & { m5IsM15?: boolean });
  return rows.map(({ m5IsM15, ...market }) => (m5IsM15 ? { ...market, timeframes: { ...market.timeframes, m5: market.timeframes.m15 } } : market));
}

function rebuildDaily(market: DemoMarket): DemoMarket {
  if (isCryptoSymbol(market.symbol) || !market.timeframes.h1.length) return market;
  const fromH1 = aggregateCandles(market.timeframes.h1, "1d").slice(1);
  const first = fromH1[0]?.time ?? Infinity;
  const daily = [...market.timeframes.daily.filter((candle) => candle.time < first - 12 * 60 * 60 * 1000), ...withoutSundayStubs(fromH1)];
  // Only the daily changes; weekly / monthly stay as loaded so the comparison isolates the daily open.
  return { ...market, timeframes: { ...market.timeframes, daily } };
}

async function loadMarkets(): Promise<DemoMarket[]> {
  const input = option("input");
  if (input) {
    if (SMT_SYMBOLS.length && existsSync(smtSidecar(input))) smtMarkets = JSON.parse(readFileSync(smtSidecar(input), "utf8")) as DemoMarket[];
    return loadSavedMarkets(input);
  }
  if (option("long-1h")) {
    // 1D / 1W / 1M families on up to ~2 years of Yahoo 1h (all tradeable symbols + SMT data symbols).
    const markets: DemoMarket[] = [];
    for (const item of YAHOO_SYMBOLS) {
      try {
        markets.push(await loadYahooLongMarket(item));
        console.error(`${item.symbol}: ${markets.at(-1)!.timeframes.h1.length} h1, ${markets.at(-1)!.timeframes.daily.length} günlük`);
      } catch (error) {
        console.error(`${item.symbol}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    const smt: DemoMarket[] = [];
    for (const item of yahooProvider.YAHOO_SMT_SYMBOLS ?? []) {
      try { smt.push(await loadYahooLongMarket(item)); } catch (error) { console.error(`SMT ${item.symbol}: ${error instanceof Error ? error.message : String(error)}`); }
    }
    smtMarkets = smt;
    if (option("save")) {
      saveMarkets(option("save")!, markets);
      writeFileSync(smtSidecar(option("save")!), JSON.stringify(smtMarkets));
    }
    return markets;
  }
  if (option("fxcm-long")) {
    // FX pairs with years of real 15m candles (FXCM's open archive).
    // --until 2022-12-29: the window ends there; --symbols EURGBP: only these pairs.
    const until = option("until") ? Date.parse(option("until")!) : Date.now();
    const pairs = option("symbols")?.split(",") as MarketSymbol[] | undefined;
    const markets = await loadFxcmMarkets(Number(option("fxcm-long")), until, pairs ?? (flag("extra-fx") ? EXTRA_FX : undefined));
    if (option("save")) saveMarkets(option("save")!, markets);
    return markets;
  }
  if (option("binance-long")) {
    // Long crypto history (Binance pages back past Yahoo's 60-day 15m window). Crypto SMT pair BTC–ETH
    // is inside the set itself; no smt-only symbols needed.
    const longDays = Number(option("binance-long"));
    const symbols = (option("symbols") ?? "BTCUSD,ETHUSD,XRPUSD,BNBUSD,SOLUSD").split(",") as MarketSymbol[];
    const markets: DemoMarket[] = [];
    for (const symbol of symbols) {
      markets.push(await (isExtraCoin(symbol) ? loadExtraCoin(symbol, longDays) : loadBinanceLongMarket(symbol, longDays)));
      console.error(`${symbol}: ${markets.at(-1)!.timeframes.m15.length} m15 mumu`);
    }
    if (option("save")) saveMarkets(option("save")!, markets);
    return markets;
  }
  if (flag("yahoo")) {
    // Small sequential batches, like cloud-scan: Yahoo is more stable that way.
    const symbols = YAHOO_SYMBOLS.map((item) => item.symbol);
    const markets: DemoMarket[] = [];
    const errors: string[] = [];
    for (let index = 0; index < symbols.length; index += 4) {
      const batch = await loadYahooMarketBatch(symbols.slice(index, index + 4), {
        baseUrl: "https://query2.finance.yahoo.com", fetcher: fetch, retryAttempts: 3
      });
      markets.push(...batch.markets);
      errors.push(...batch.errors);
    }
    if (errors.length) console.error(`Veri hataları: ${errors.join(" | ")}`);
    if (!markets.length) throw new Error("Yahoo/Binance hiç veri döndürmedi.");
    const smtBatch = SMT_SYMBOLS.length
      ? await loadYahooMarketBatch(SMT_SYMBOLS, { baseUrl: "https://query2.finance.yahoo.com", fetcher: fetch, retryAttempts: 3 })
      : { markets: [], errors: [] };
    if (smtBatch.errors.length) console.error(`SMT verisi eksik: ${smtBatch.errors.join(" | ")}`);
    smtMarkets = smtBatch.markets;
    if (option("save")) {
      saveMarkets(option("save")!, markets);
      writeFileSync(smtSidecar(option("save")!), JSON.stringify(smtMarkets));
    }
    return markets;
  }
  return createDemoMarkets();
}

// --mirror on: every candle upside down (p → max + min − p, high ↔ low, bid ↔ ask). A correct engine must
// then find exactly the same trades with long and short swapped (scripts/mirror-check.ts compares them).
function mirrorMarket(market: DemoMarket): DemoMarket {
  let top = -Infinity;
  let bottom = Infinity;
  for (const candles of Object.values(market.timeframes)) for (const candle of candles) {
    top = Math.max(top, candle.high);
    bottom = Math.min(bottom, candle.low);
  }
  const flip = (price: number) => top + bottom - price;
  const ohlc = (bar: { open: number; high: number; low: number; close: number }) => ({ open: flip(bar.open), high: flip(bar.low), low: flip(bar.high), close: flip(bar.close) });
  const candle = (item: Candle): Candle => ({
    ...item, ...ohlc(item),
    ...(item.mid ? { mid: ohlc(item.mid) } : {}), ...(item.ask ? { bid: ohlc(item.ask) } : {}), ...(item.bid ? { ask: ohlc(item.bid) } : {})
  });
  const timeframes = Object.fromEntries(Object.entries(market.timeframes).map(([key, candles]) => [key, candles.map(candle)])) as DemoMarket["timeframes"];
  return { ...market, timeframes };
}

function pct(part: number, total: number) {
  return total ? `${((part / total) * 100).toFixed(0)}%` : "—";
}

async function main() {
  // --daily-anchor ny-close (counterfactual, V27): FX / gold / NAS daily candles on the old 17:00 New
  // York close instead of the 00:00 default (2026-12-13). The daily is rebuilt from h1 (older days kept).
  const nyClose = option("daily-anchor") === "ny-close";
  if (nyClose) setNyDailyAnchorHour(17);
  const rawMarkets = await loadMarkets();
  const mirror = option("mirror") === "on";
  const loadedMarkets = mirror ? rawMarkets.map(mirrorMarket) : rawMarkets;
  if (mirror) smtMarkets = smtMarkets.map(mirrorMarket);
  const allMarkets = nyClose ? loadedMarkets.map(rebuildDaily) : loadedMarkets;
  if (nyClose) smtMarkets = smtMarkets.map(rebuildDaily);
  // --part 2/5: scan only every 5th symbol (the others stay as SMT data), so a long test can run as parallel jobs.
  const [part, parts] = (option("part") ?? "1/1").split("/").map(Number);
  const markets = allMarkets.filter((_, index) => index % parts === part - 1);
  smtMarkets = [...smtMarkets, ...allMarkets.filter((market) => !markets.includes(market))];
  const end = Math.max(...markets.map((market) => market.timeframes.m15.at(-1)?.time ?? 0)) + M15;
  const first = Math.min(...markets.map((market) => market.timeframes.m15[0]?.time ?? end));
  const start = Math.max(first, end - windowDays * DAY);
  const times = Array.from(new Set(markets.flatMap((market) => market.timeframes.m15.filter((candle) => candle.time >= start).map((candle) => candle.time + M15))))
    .sort((a, b) => a - b)
    .filter((_, index, all) => index % scanEvery === shift % scanEvery || index === all.length - 1);

  const setups = new Map<string, SetupRecord>();
  const perScan = Object.fromEntries(DEPTH_GATES.map((gate) => [gate, 0])) as Record<Gate, number>;
  let scanSignals = 0;
  for (const time of times) {
    const contexts = attachSmtDivergences(markets
      .map((market) => ({ market, timeframes: __runtimeReplayInternals.timeframesAt(market, time) }))
      .filter(({ timeframes }) => timeframes.m15.length >= 80 && timeframes.h1.length >= 30 && timeframes.h4.length >= 12 && timeframes.daily.length >= 20 && timeframes.weekly.length >= 3)
      .map(({ market, timeframes }) => buildMarketContext(market.symbol, timeframes)),
    smtMarkets.map((market) => ({ symbol: market.symbol, timeframes: __runtimeReplayInternals.timeframesAt(market, time) })));
    for (const context of contexts) {
      setExtraCoinPrice(context.symbol, context.timeframes.m15.at(-1)?.close);
      for (const signal of crtStrategy.scan({ context, settings }).signals) {
        const anchor = signal.crtAnchor;
        if (!anchor) continue;
        scanSignals += 1;
        const flags = gateFlags(signal);
        const reached = depth(flags);
        DEPTH_GATES.slice(0, reached).forEach((gate) => { perScan[gate] += 1; });
        const key = `${signal.symbol}|${anchor.rangeTf}|${signal.direction}|${anchor.rangeHigh}|${anchor.rangeLow}`;
        const record = setups.get(key) ?? { key, symbol: signal.symbol, rangeTf: anchor.rangeTf, direction: signal.direction, bestDepth: -1 };
        if (reached > record.bestDepth) {
          record.bestDepth = reached;
          record.stoppedAt = DEPTH_GATES[reached];
          record.chochReason = record.stoppedAt === "choch" ? chochFailureReason(signal, chochWindow) : undefined;
        }
        if (flags.ready && !record.firstReady) record.firstReady = { time, signal, context, flags };
        // Counterfactual: entry filled and the ONLY blockers are D/W/M direction and/or key level.
        if (!flags.ready && flags.entry && !record.counterfactual && signal.stage !== "missed" && signal.stage !== "invalidated") {
          const only = signal.governance.blockers.every((item) => /HTF yönü|Key level yok/.test(item));
          if (only && signal.governance.blockers.length) {
            record.counterfactual = { signal, gates: signal.governance.blockers.map((item) => (/HTF/.test(item) ? "D/W/M" : "key level")).join("+") };
          }
        }
        setups.set(key, record);
      }
    }
  }

  const all = [...setups.values()];
  const lines: string[] = [];
  lines.push(`# CRT huni ölçümü — ${variant} (shift ${shift})`, "");
  lines.push(`Ayarlar: chochReference=${String(settings.chochReference ?? "motor varsayılanı")} · chochWindow=${String(settings.chochWindow ?? "motor varsayılanı")} (pencere ${Number.isFinite(chochWindow.maxDelay) ? `${chochWindow.maxDelay} mum, tazelik ${chochWindow.freshness} mum` : "mum sınırı yok, yalnız C3"}) · entryConfirm=${String(settings.entryConfirm ?? "motor varsayılanı")} · mssReference=${String(settings.mssReference ?? "motor varsayılanı")} · model1Candle=${String(settings.model1Candle ?? "motor varsayılanı")} · chochBreak=${String(settings.chochBreak ?? "motor varsayılanı")} · keyLevelOpens=${String(settings.keyLevelOpens ?? "motor varsayılanı")} · sweepRestart=${String(settings.sweepRestart ?? "motor varsayılanı")} · sweepCandle=${String(settings.sweepCandle ?? "motor varsayılanı")} · c3BeyondC2=${String(settings.c3BeyondC2 ?? "motor varsayılanı")} · staleRaid=${String(settings.staleRaid ?? "motor varsayılanı")} · candle3Plus=${String(settings.candle3Plus ?? "motor varsayılanı (kapalı)")} · c3Open=${String(settings.c3Open ?? "motor varsayılanı")} · keyLevelSource=${String(settings.keyLevelSource ?? "motor varsayılanı")} · week4=${String(settings.week4 ?? "motor varsayılanı")} · cryptoWeekend=${String(settings.cryptoWeekend ?? "motor varsayılanı")} · exitModel=${String(settings.exitModel ?? "motor varsayılanı")} · eqBeforeEntry=${String(settings.eqBeforeEntry ?? "motor varsayılanı (tüketildi)")} · maxCostShare=${String(settings.maxCostShare ?? "motor varsayılanı (kapalı)")} · kissOfDeath=${String(settings.kissOfDeath ?? "motor varsayılanı (kapalı)")} · t2Target=${String(settings.t2Target ?? "motor varsayılanı (C1 açılışı/karşı uç)")} · günlük mum=${option("daily-anchor") === "ny-close" ? "NY 17:00 (eski)" : "NY 00:00"} · SMT veri sembolü ${smtMarkets.length} · motor sürümü ${REPLAY_ARCHIVE_VERSION}.`, "");
  lines.push(`Veri: ${option("input") ? option("input") : option("long-1h") ? "Yahoo 1h (gerçek, ~2 yıl; m15 yerine 1h)" : option("binance-long") ? `Binance (gerçek, ${option("binance-long")} gün sayfalı)` : flag("yahoo") ? "Yahoo/Binance (canlı)" : "demo (sentetik)"} · ${markets.length} sembol · pencere ${((end - start) / DAY).toFixed(1)} gün · ${times.length} tarama (her ${scanEvery} m15) · ${scanSignals} sinyal okuması · ${all.length} benzersiz setup.`, "");
  lines.push("## Huni (benzersiz setup'ın ulaştığı en derin kapı)", "", "| Kapı | Geçen setup | Önceki kapıya göre | Tarama okuması |", "|---|---|---|---|");
  let previous = all.length;
  for (const [index, gate] of DEPTH_GATES.entries()) {
    const passed = all.filter((record) => record.bestDepth > index).length;
    lines.push(`| ${GATE_LABEL[gate]} | ${passed} | ${pct(passed, previous)} | ${perScan[gate]} |`);
    previous = passed;
  }
  lines.push("", "## Setup'lar nerede takıldı", "", "| Kapı | Setup |", "|---|---|");
  for (const gate of DEPTH_GATES) {
    const count = all.filter((record) => record.stoppedAt === gate).length;
    if (count) lines.push(`| ${GATE_LABEL[gate]} | ${count} |`);
  }
  const byTf = new Map<string, { total: number; ready: number }>();
  for (const record of all) {
    const item = byTf.get(record.rangeTf) ?? { total: 0, ready: 0 };
    item.total += 1;
    if (record.firstReady) item.ready += 1;
    byTf.set(record.rangeTf, item);
  }
  const chochStopped = all.filter((record) => record.stoppedAt === "choch");
  if (chochStopped.length) {
    lines.push("", "## ChoCH kapısında takılanlar — neden (yaklaşık teşhis)", "", "| Neden | Setup |", "|---|---|");
    for (const reason of Object.keys(CHOCH_FAILURE_LABEL) as ChochFailure[]) {
      const count = chochStopped.filter((record) => record.chochReason === reason).length;
      if (count) lines.push(`| ${CHOCH_FAILURE_LABEL[reason]} | ${count} |`);
    }
  }
  lines.push("", "## Anchor bazında", "", "| Range TF | Setup | READY |", "|---|---|---|");
  for (const [tf, item] of byTf) lines.push(`| ${tf} | ${item.total} | ${item.ready} |`);

  const market = (symbol: string) => markets.find((item) => item.symbol === symbol)!;
  type ReadyRow = { record: SetupRecord; fill: Outcome; replay: string; replayR: number; tags: Record<string, string>; fillTime: number; signal: TradingSignal; mfe: number; dolBe: Outcome; eqFull: Outcome; withBe: Outcome; t2Only: Outcome; seen: Outcome; lateHours: number };
  const readyRows: ReadyRow[] = [];
  for (const record of all.filter((item) => item.firstReady)) {
    const { signal, time, context } = record.firstReady!;
    const fillTime = signal.evidence.find((item) => item.id === "entry")?.time ?? time;
    const m15 = market(record.symbol).timeframes.m15;
    const fill = outcomeFromFill(signal, m15, fillTime, HOLD);
    const replay = __runtimeReplayInternals.evaluateForwardOutcome(signal, m15.filter((candle) => candle.time >= time), [], settings);
    const cycle = cycleOf(context, signal);
    const choch = signal.evidence.find((item) => item.id === "choch");
    const strong = Number(choch?.metadata?.bodyRatio ?? 0) >= 0.5 && Number(choch?.metadata?.rangeAtr ?? 0) >= 0.8;
    const fillCandle = m15.find((candle) => candle.time >= fillTime);
    const priceTraded = fillCandle ? fillCandle.low <= signal.plan.entry && fillCandle.high >= signal.plan.entry : false;
    const reaction = fillCandle ? (signal.direction === "short" ? fillCandle.close < signal.plan.entry : fillCandle.close > signal.plan.entry) : false;
    const cluster = symbolSpec(record.symbol)?.cluster ?? "bilinmiyor";
    const fillDate = new Date(fillTime);
    readyRows.push({
      record, fill, replay: replay.status, replayR: replay.rMultiple, fillTime, signal,
      dolBe: outcomeFromFill(signal, m15, fillTime, HOLD, "dol-be"),
      eqFull: outcomeFromFill(signal, m15, fillTime, HOLD, "eq-full"),
      withBe: outcomeFromFill(signal, m15, fillTime, HOLD, "eq-partial"),
      t2Only: outcomeFromFill(signal, m15, fillTime, HOLD, "t2-only"),
      mfe: mfeFromFill(signal, m15, fillTime, HOLD),
      seen: outcomeWhenSeen(signal, m15, fillTime, time), lateHours: Math.max(0, (time - fillTime) / 3_600_000),
      tags: {
        "Varlık sınıfı": cluster,
        "Sembol": record.symbol,
        "Yön": signal.direction,
        "Ay (dolum, UTC)": fillDate.toISOString().slice(0, 7),
        "Gün (dolum, UTC)": ["Pazar", "Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi"][fillDate.getUTCDay()],
        "Plan RR": signal.plan.rr < 1.5 ? "1.0–1.5" : signal.plan.rr < 2.5 ? "1.5–2.5" : "2.5+",
        "ChoCH zamanı": !cycle?.c3Open || typeof choch?.time !== "number" ? "bilinmiyor" : choch.time < cycle.c3Open ? "C2 içinde" : "C3 içinde",
        "C1-C2": cycle ? (cycle.adjacent ? "bitişik" : "bitişik değil") : "bilinmiyor",
        "ChoCH gücü": strong ? "güçlü kapanış (gövde ≥ %50, boy ≥ 0.8×)" : "zayıf kapanış",
        // CRT Secrets #7: the entry belongs at Candle 3's open — measured here, not a rule.
        "Giriş C3'ün neresinde": signal.governance.warnings.some((item) => item.includes("ikinci yarısında")) ? "ikinci yarı" : "ilk yarı",
        "Giriş fiyatı işlem gördü mü": priceTraded ? "evet" : "hayır (yalnız bölgeye dokunuş)",
        "Dolum mumu tepkisi": reaction ? "kapanış giriş lehine" : "kapanış giriş aleyhine",
        "D/W/M": signal.evidence.find((item) => item.id === "htf-alignment")?.status === "pass" ? "tam uyum" : "kısmi",
        "Grade": signal.grade,
        "Anchor (range TF)": signal.crtAnchor?.rangeTf ?? "bilinmiyor"
      }
    });
  }
  const summarize = (rows: Outcome[]) => {
    const filled = rows.filter((row) => row.status !== "not-filled");
    const total = filled.reduce((sum, row) => sum + row.r, 0);
    return `${rows.length} setup · dolan ${filled.length} · tp2 ${filled.filter((row) => row.status === "tp2").length} / T1 ${filled.filter((row) => row.status === "tp1").length} / BE ${filled.filter((row) => row.status === "breakeven").length} / stop ${filled.filter((row) => row.status === "stopped").length} / açık ${filled.filter((row) => row.status === "open").length} · toplam ${total.toFixed(2)}R · ortalama ${filled.length ? (total / filled.length).toFixed(2) : "—"}R`;
  };
  lines.push("", "## READY sonuçları", "");
  if (!readyRows.length) {
    lines.push("Bu veride READY yok — sonuç ölçülemedi.");
  } else {
    lines.push(`- Dolumdan itibaren (canlı kural, brüt — maliyet düşülmez): ${summarize(readyRows.map((row) => row.fill))}`);
    const replayCounts = readyRows.reduce<Record<string, number>>((acc, row) => ({ ...acc, [row.replay]: (acc[row.replay] ?? 0) + 1 }), {});
    lines.push(`- Sitenin replay'i (aynı çıkış, R spread/kayma/komisyon düşülmüş NET, tarama anından; üstteki satır brüt): ${Object.entries(replayCounts).map(([status, count]) => `${status} ${count}`).join(" · ")} · toplam ${readyRows.reduce((sum, row) => sum + row.replayR, 0).toFixed(2)}R`);
    // Net (after costs) per range timeframe: 4H→15m stops are tight, so costs weigh far more there
    // than on the 1D/1W setups that reach Telegram.
    const netByTf = readyRows.reduce<Record<string, { n: number; r: number }>>((acc, row) => {
      const tf = row.record.rangeTf;
      const item = acc[tf] ?? { n: 0, r: 0 };
      return { ...acc, [tf]: { n: item.n + 1, r: item.r + row.replayR } };
    }, {});
    lines.push(`- Net, anchor bazında: ${Object.entries(netByTf).map(([tf, item]) => `${tf} ${item.n} işlem ${item.r >= 0 ? "+" : ""}${item.r.toFixed(2)}R`).join(" · ")}`);
    const tagNames = Object.keys(readyRows[0].tags);
    for (const tag of tagNames) {
      lines.push("", `### ${tag}`, "");
      for (const value of Array.from(new Set(readyRows.map((row) => row.tags[tag])))) {
        lines.push(`- ${value}: ${summarize(readyRows.filter((row) => row.tags[tag] === value).map((row) => row.fill))}`);
      }
    }
    const exitTotal = (pick: (row: ReadyRow) => Outcome) => readyRows.reduce((sum, row) => sum + pick(row).r, 0);
    const exitLosing = (pick: (row: ReadyRow) => Outcome) => readyRows.filter((row) => pick(row).r < 0).length;
    lines.push("", "### Çıkış modeli (aynı girişler)", "", "| Model | Toplam R | Ortalama R | Zararlı işlem |", "|---|---|---|---|",
      `| EQ'da yarım, BE yok (kalan orijinal stopla T2, canlı) | ${exitTotal((row) => row.fill).toFixed(2)} | ${(exitTotal((row) => row.fill) / readyRows.length).toFixed(2)} | ${exitLosing((row) => row.fill)} |`,
      `| DOL + EQ'da BE (eski) | ${exitTotal((row) => row.dolBe).toFixed(2)} | ${(exitTotal((row) => row.dolBe) / readyRows.length).toFixed(2)} | ${exitLosing((row) => row.dolBe)} |`,
      `| EQ'da tam çıkış | ${exitTotal((row) => row.eqFull).toFixed(2)} | ${(exitTotal((row) => row.eqFull) / readyRows.length).toFixed(2)} | ${exitLosing((row) => row.eqFull)} |`,
      `| EQ'da yarım + BE, kalan T2 (2026-12-07 → 12-16) | ${exitTotal((row) => row.withBe).toFixed(2)} | ${(exitTotal((row) => row.withBe) / readyRows.length).toFixed(2)} | ${exitLosing((row) => row.withBe)} |`,
      `| Kâr alma yok, BE yok (tamamı T2 ya da stop) | ${exitTotal((row) => row.t2Only).toFixed(2)} | ${(exitTotal((row) => row.t2Only) / readyRows.length).toFixed(2)} | ${exitLosing((row) => row.t2Only)} |`);
    lines.push("", "### İşlem listesi", "", "| Dolum UTC | Sembol | TF | Yön | Grade | Giriş | Stop | EQ | DOL | Plan RR | Sonuç | R | En iyi (MFE) R | Geç (saat) | Görüldüğü andaki R |", "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|");
    for (const row of [...readyRows].sort((a, b) => a.fillTime - b.fillTime)) {
      const plan = row.signal.plan;
      lines.push(`| ${new Date(row.fillTime).toISOString().slice(0, 16).replace("T", " ")} | ${row.record.symbol} | ${row.record.rangeTf}→${row.signal.crtAnchor?.confirmTf ?? "?"} | ${row.signal.direction} | ${row.signal.grade} | ${plan.entry} | ${plan.stopLoss} | ${plan.targets[0]} | ${plan.targets[1]} | ${plan.rr.toFixed(2)} | ${row.fill.status} | ${row.fill.r.toFixed(2)} | ${row.mfe.toFixed(2)} | ${row.lateHours.toFixed(1)} | ${row.seen.status === "not-filled" ? "alınamaz" : row.seen.r.toFixed(2)} |`);
    }
    const late = readyRows.filter((row) => row.lateHours > 1);
    const sumR = (rows: ReadyRow[], key: "fill" | "seen") => rows.reduce((sum, row) => sum + row[key].r, 0).toFixed(2);
    lines.push("", `Geç görülen READY (dolumdan 1 saatten sonra): ${late.length} işlem; dolum fiyatından ${sumR(late, "fill")}R, görüldüğü andaki fiyattan ${sumR(late, "seen")}R (alınamaz ${late.filter((row) => row.seen.status === "not-filled").length}). Zamanında görülen: ${readyRows.length - late.length} işlem ${sumR(readyRows.filter((row) => row.lateHours <= 1), "fill")}R. Hepsi görüldüğü andaki fiyattan: ${sumR(readyRows, "seen")}R.`);
    const reachedOne = readyRows.filter((row) => row.mfe >= 1).length;
    lines.push("", `MFE: ${readyRows.length} işlemin ${reachedOne}'i en az +1R gördü; ${readyRows.filter((row) => row.fill.status === "stopped" && row.mfe >= 0.5).length} stop olan işlem önce en az +0.5R gördü.`);
    if (readyRows.length < 30) lines.push("", `> Örnek küçük (${readyRows.length} READY < 30): bu kırılımlar karar için yeterli DEĞİL.`);
  }
  const counterfactual = all.filter((record) => record.counterfactual && !record.firstReady);
  lines.push("", "## Kapı kapalı olsaydı (yalnız D/W/M ve/veya key level'a takılan, girişi dolmuş setup'lar)", "");
  if (!counterfactual.length) {
    lines.push("Yok.");
  } else {
    for (const gates of Array.from(new Set(counterfactual.map((record) => record.counterfactual!.gates)))) {
      const rows = counterfactual.filter((record) => record.counterfactual!.gates === gates).map((record) => {
        const signal = record.counterfactual!.signal;
        const fillTime = signal.evidence.find((item) => item.id === "entry")?.time ?? 0;
        return outcomeFromFill(signal, market(record.symbol).timeframes.m15, fillTime, HOLD);
      });
      lines.push(`- Takıldığı kapı ${gates}: ${summarize(rows)}`);
    }
  }
  const report = lines.join("\n");
  console.log(report);
  if (option("out")) writeFileSync(option("out")!, report);
  const filled = readyRows.filter((row) => row.fill.status !== "not-filled");
  const summary = {
    variant,
    shift,
    setups: all.length,
    choch: all.filter((record) => record.bestDepth > DEPTH_GATES.indexOf("choch")).length,
    ready: readyRows.length,
    filled: filled.length,
    totalR: Number(filled.reduce((sum, row) => sum + row.fill.r, 0).toFixed(2)),
    // Live exit = eq-partial since 2026-12-07, so totalREqPartial = totalR; totalRDolBe = old rule.
    totalREqPartial: Number(filled.reduce((sum, row) => sum + row.fill.r, 0).toFixed(2)),
    totalRDolBe: Number(filled.reduce((sum, row) => sum + row.dolBe.r, 0).toFixed(2)),
    totalREqFull: Number(filled.reduce((sum, row) => sum + row.eqFull.r, 0).toFixed(2))
  };
  const archiveDir = option("archive-dir");
  if (archiveDir) {
    // One file per engine version: a rule change starts a new sample (never mixed).
    mkdirSync(archiveDir, { recursive: true });
    const path = join(archiveDir, `ready-${REPLAY_ARCHIVE_VERSION}-${variant}.json`);
    const existing = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) as ArchivedReady[] : [];
    const incoming: ArchivedReady[] = readyRows.map((row) => ({
      key: `${row.record.key}|${variant}`,
      variant,
      symbol: row.record.symbol,
      rangeTf: row.record.rangeTf,
      direction: row.record.direction,
      firstSeen: row.record.firstReady!.time,
      status: row.fill.status,
      r: Number(row.fill.r.toFixed(2)),
      tags: row.tags
    }));
    const merged = mergeReadyArchive(existing, incoming);
    writeFileSync(path, JSON.stringify(merged, null, 2));
    const resolved = merged.filter(isResolvedReady);
    const archiveR = resolved.reduce((sum, record) => sum + record.r, 0);
    const lines2 = ["", `## Birikimli arşiv (${variant}, ${REPLAY_ARCHIVE_VERSION})`, "",
      `- Arşivde ${merged.length} READY; sonuçlanan ${resolved.length}, toplam ${archiveR.toFixed(2)}R, ortalama ${resolved.length ? (archiveR / resolved.length).toFixed(2) : "—"}R.`,
      `- 30 sonuçlanmış işleme ${Math.max(0, 30 - resolved.length)} kaldı.`];
    if (resolved.length) {
      for (const tag of ["ChoCH zamanı", "C1-C2", "Grade", "Anchor (range TF)"]) {
        lines2.push("", `### Arşiv — ${tag} (kural değil, yalnız ölçüm)`, "");
        for (const value of Array.from(new Set(resolved.map((record) => record.tags[tag] ?? "bilinmiyor")))) {
          const group = resolved.filter((record) => (record.tags[tag] ?? "bilinmiyor") === value);
          const total = group.reduce((sum, record) => sum + record.r, 0);
          lines2.push(`- ${value}: ${group.length} işlem · toplam ${total.toFixed(2)}R · ortalama ${(total / group.length).toFixed(2)}R`);
        }
      }
    }
    console.log(lines2.join("\n"));
    if (option("out")) writeFileSync(option("out")!, report + "\n" + lines2.join("\n"));
  }
  if (option("summary")) writeFileSync(option("summary")!, JSON.stringify(summary));
  // One row per READY with every exit model's gross R (scripts/crt-segments.ts compares rules per asset class).
  if (option("trades")) {
    const filledR = (outcome: Outcome) => Number(outcome.r.toFixed(3));
    writeFileSync(option("trades")!, JSON.stringify({ variant, start, end, trades: readyRows.filter((row) => row.fill.status !== "not-filled").map((row) => ({
      time: row.fillTime, symbol: row.record.symbol, cluster: row.tags["Varlık sınıfı"], rangeTf: row.record.rangeTf, direction: row.signal.direction,
      entry: row.signal.plan.entry, stop: row.signal.plan.stopLoss, status: row.fill.status,
      r: filledR(row.fill), seenR: row.seen.status === "not-filled" ? null : filledR(row.seen), lateHours: Number(row.lateHours.toFixed(2)), eqFull: filledR(row.eqFull), withBe: filledR(row.withBe), dolBe: filledR(row.dolBe), t2Only: filledR(row.t2Only)
    })) }));
  }
  if (option("json")) {
    writeFileSync(option("json")!, JSON.stringify({
      summary,
      setups: all.map(({ firstReady, counterfactual: cf, ...rest }) => ({ ...rest, ready: Boolean(firstReady), counterfactualGates: cf?.gates })),
      ready: readyRows.map((row) => ({ key: row.record.key, fill: row.fill, replay: row.replay, replayR: row.replayR, tags: row.tags }))
    }, null, 2));
  }
}

const invokedDirectly = process.argv[1]?.endsWith("crt-funnel.ts");
if (invokedDirectly) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
