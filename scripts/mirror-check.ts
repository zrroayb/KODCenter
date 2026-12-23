// Compares the trades of the normal run with the run on upside-down candles (crt-funnel --mirror on).
// An engine without a long/short bias finds the same trades with the direction swapped and the same R.
//   npx tsx scripts/mirror-check.ts normal.trades.json mirror.trades.json candles.json
import { readFileSync } from "node:fs";
import type { DemoMarket } from "../src/data/demoData";

type Trade = { time: number; symbol: string; rangeTf: string; direction: "long" | "short"; r: number };
const read = (path: string) => (JSON.parse(readFileSync(path, "utf8")) as { trades: Trade[] }).trades;
const [normalPath, mirrorPath, candlePath] = process.argv.slice(2);
const normal = read(normalPath);
const mirror = read(mirrorPath).map((trade): Trade => ({ ...trade, direction: trade.direction === "long" ? "short" : "long" }));
const key = (trade: Trade) => `${new Date(trade.time).toISOString().slice(0, 16)} ${trade.symbol} ${trade.rangeTf} ${trade.direction}`;
const sum = (trades: Trade[]) => trades.reduce((total, trade) => total + trade.r, 0).toFixed(1);
const side = (trades: Trade[], direction: string) => trades.filter((trade) => trade.direction === direction);

console.log("# Ayna testi\n\n| Koşu | Long | Short |\n|---|---|---|");
for (const [name, trades] of [["Normal", normal], ["Ayna (yönü geri çevrilmiş)", mirror]] as const) {
  console.log(`| ${name} | ${side(trades, "long").length} / ${sum(side(trades, "long"))}R | ${side(trades, "short").length} / ${sum(side(trades, "short"))}R |`);
}
const mirrored = new Map(mirror.map((trade) => [key(trade), trade]));
const original = new Map(normal.map((trade) => [key(trade), trade]));
const same = normal.filter((trade) => mirrored.has(key(trade)));
const otherR = same.filter((trade) => Math.abs(mirrored.get(key(trade))!.r - trade.r) > 0.02);
console.log(`\nAynı işlem: ${same.length} / ${normal.length}; R'ı farklı: ${otherR.length}`);
for (const trade of otherR) console.log(`- R farklı: ${key(trade)} ${trade.r} ↔ ${mirrored.get(key(trade))!.r}`);
for (const trade of normal.filter((item) => !mirrored.has(key(item)))) console.log(`- yalnız normal: ${key(trade)} ${trade.r}`);
for (const trade of mirror.filter((item) => !original.has(key(item)))) console.log(`- yalnız ayna: ${key(trade)} ${trade.r}`);

// What the market itself did: the direction the test period favoured.
console.log("\n# Fiyat ne yaptı (yıl içi değişim)\n");
for (const line of readFileSync(candlePath, "utf8").split("\n").filter(Boolean)) {
  const market = JSON.parse(line) as DemoMarket;
  const start = market.timeframes.m15[0]?.time ?? 0;
  const years = new Map<string, { open: number; close: number }>();
  for (const candle of market.timeframes.daily.filter((item) => item.time >= start)) {
    const year = new Date(candle.time).toISOString().slice(0, 4);
    years.set(year, { open: years.get(year)?.open ?? candle.open, close: candle.close });
  }
  console.log(`- ${market.symbol}: ${[...years].map(([year, bar]) => `${year} ${((bar.close / bar.open - 1) * 100).toFixed(0)}%`).join(", ")}`);
}
