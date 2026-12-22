// What does the engine read at one moment? Prints every CRT signal of one symbol with its plan, sweep and
// confirm candles. Usage: tsx scripts/engine-at.ts data/long.json|binance:300 ETHUSD 2026-03-18T12:00 1w [...more triples]
import { readFileSync } from "node:fs";
import { __runtimeReplayInternals } from "../src/lib/backtest/runtimeReplay";
import { buildMarketContext } from "../src/lib/intelligence/marketContext";
import { crtStrategy } from "../src/lib/strategies/crt/crt.strategy";
import { loadBinanceLongMarket } from "./binanceLongHistory";
import type { DemoMarket } from "../src/data/demoData";

const iso = (time?: number) => (typeof time === "number" ? new Date(time).toISOString().slice(0, 16) : "-");
const [path, ...asks] = process.argv.slice(2);
// "binance:300" instead of a file = real Binance candles, that many days back.
const markets = path.startsWith("binance:")
  ? await Promise.all([...new Set(asks.filter((_, i) => i % 3 === 0))].map((symbol) => loadBinanceLongMarket(symbol as DemoMarket["symbol"], Number(path.split(":")[1]))))
  : readFileSync(path, "utf8").split("\n").filter(Boolean).map((line) => {
  const market = JSON.parse(line) as DemoMarket & { m5IsM15?: boolean };
  return market.m5IsM15 ? { ...market, timeframes: { ...market.timeframes, m5: market.timeframes.m15 } } : market;
});
for (let i = 0; i + 2 < asks.length; i += 3) {
  const [symbol, at, tf] = asks.slice(i, i + 3);
  const market = markets.find((item) => item.symbol === symbol);
  if (!market) { console.log(`${symbol}: yok`); continue; }
  const time = Date.parse(`${at}Z`);
  const context = buildMarketContext(market.symbol, __runtimeReplayInternals.timeframesAt(market, time));
  // The plan as the scans of the next five days saw it (one line per change).
  let last = "";
  for (let scan = time - 3 * 86_400_000; scan <= time + 5 * 86_400_000; scan += 3_600_000) {
    const then = buildMarketContext(market.symbol, __runtimeReplayInternals.timeframesAt(market, scan));
    const lines = crtStrategy.scan({ context: then, settings: { exitMinimumRR: 1, useExecutionCosts: true, anchor4h: "off" } }).signals
      .filter((signal) => signal.crtAnchor?.rangeTf === tf)
      .map((signal) => `${signal.direction} ${signal.stage} C1 ${signal.crtAnchor?.rangeLow}-${signal.crtAnchor?.rangeHigh} C3 ${iso(signal.crtAnchor?.candle3Start)} giriş ${signal.plan.entry} stop ${signal.plan.stopLoss} dolum ${iso(signal.evidence.find((item) => item.id === "entry")?.time)} choch ${iso(signal.evidence.find((item) => item.id === "choch")?.time)} | ${signal.governance.blockers.join(" / ").slice(0, 160)}`)
      .join(" || ") || "sinyal yok";
    if (lines.replace(/stop \S+/g, "") !== last) console.log(`@ ${symbol} ${iso(scan)} ${lines}`);
    last = lines.replace(/stop \S+/g, "");
  }
  for (const signal of crtStrategy.scan({ context, settings: { exitMinimumRR: 1, useExecutionCosts: true, anchor4h: "off" } }).signals) {
    if (signal.crtAnchor?.rangeTf !== tf) continue;
    console.log(`\n### ${symbol} ${at} ${tf} ${signal.direction} ${signal.stage}`);
    console.log(JSON.stringify({ anchor: signal.crtAnchor, plan: { entry: signal.plan.entry, stop: signal.plan.stopLoss, stopSource: signal.plan.stopSource, targets: signal.plan.targets }, blockers: signal.governance.blockers }, null, 1));
    for (const item of signal.evidence) console.log(`- ${item.id} ${iso(item.time)} ${item.label ?? ""} ${JSON.stringify(item.metadata ?? {})}`);
    const candles = tf === "1w" ? context.timeframes.h4 : tf === "1d" ? context.timeframes.h1 : context.timeframes.daily;
    for (const c of candles.slice(-30)) console.log(`${iso(c.time)} ${c.open} ${c.high} ${c.low} ${c.close} ${c.closed}`);
  }
}
