// What does the engine read at one moment? Prints every CRT signal of one symbol with its plan, sweep and
// confirm candles. Usage: tsx scripts/engine-at.ts data/long.json ETHUSD 2026-03-18T12:00 1w [...more triples]
import { readFileSync } from "node:fs";
import { __runtimeReplayInternals } from "../src/lib/backtest/runtimeReplay";
import { buildMarketContext } from "../src/lib/intelligence/marketContext";
import { crtStrategy } from "../src/lib/strategies/crt/crt.strategy";
import type { DemoMarket } from "../src/data/demoData";

const iso = (time?: number) => (typeof time === "number" ? new Date(time).toISOString().slice(0, 16) : "-");
const [path, ...asks] = process.argv.slice(2);
const markets = readFileSync(path, "utf8").split("\n").filter(Boolean).map((line) => {
  const market = JSON.parse(line) as DemoMarket & { m5IsM15?: boolean };
  return market.m5IsM15 ? { ...market, timeframes: { ...market.timeframes, m5: market.timeframes.m15 } } : market;
});
for (let i = 0; i + 2 < asks.length; i += 3) {
  const [symbol, at, tf] = asks.slice(i, i + 3);
  const market = markets.find((item) => item.symbol === symbol);
  if (!market) { console.log(`${symbol}: yok`); continue; }
  const time = Date.parse(`${at}Z`);
  const context = buildMarketContext(market.symbol, __runtimeReplayInternals.timeframesAt(market, time));
  for (const signal of crtStrategy.scan({ context, settings: { exitMinimumRR: 1, useExecutionCosts: true, anchor4h: "off" } }).signals) {
    if (signal.crtAnchor?.rangeTf !== tf) continue;
    console.log(`\n### ${symbol} ${at} ${tf} ${signal.direction} ${signal.stage}`);
    console.log(JSON.stringify({ anchor: signal.crtAnchor, plan: { entry: signal.plan.entry, stop: signal.plan.stopLoss, stopSource: signal.plan.stopSource, targets: signal.plan.targets }, blockers: signal.governance.blockers }, null, 1));
    for (const item of signal.evidence) console.log(`- ${item.id} ${iso(item.time)} ${item.level ?? ""} ${item.label ?? ""} ${JSON.stringify(item.metadata ?? {})}`);
    const candles = tf === "1w" ? context.timeframes.h4 : tf === "1d" ? context.timeframes.h1 : context.timeframes.daily;
    for (const c of candles.slice(-30)) console.log(`${iso(c.time)} ${c.open} ${c.high} ${c.low} ${c.close} ${c.closed}`);
  }
}
