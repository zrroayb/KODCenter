// One table from crt-funnel --trades files of several coin groups: are the new coins worth scanning?
// Usage: npx tsx scripts/coin-table.ts <dir>   (control = old.trades.json, today's five coins)
//
// Rule written BEFORE the result (2026-12-24): the new coins are judged TOGETHER, because picking single
// coins by their own past is luck. Candidate only if: ≥ 100 trades, positive in at least 3 of 4 periods, and the 95% interval
// of R per trade (resampling whole weeks: coins move together) stays above zero. The owner decides.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { interval, type SegmentRun, type SegmentTrade } from "./segmentStats";

const dir = process.argv[2] ?? ".";
const runs = readdirSync(dir).filter((name) => name.endsWith(".trades.json")).map((name) => ({ name, ...(JSON.parse(readFileSync(join(dir, name), "utf8")) as SegmentRun) }));
const total = (rows: SegmentTrade[]) => rows.reduce((sum, row) => sum + row.r, 0);
const f = (value: number, digits = 1) => `${value >= 0 ? "+" : ""}${value.toFixed(digits)}`;

function line(name: string, rows: SegmentTrade[]) {
  if (!rows.length) return `| ${name} | 0 | | | | | |`;
  const [low, high] = interval(rows);
  return `| ${name} | ${rows.length} | ${f(total(rows))} | ${f(total(rows) / rows.length, 2)} | ${f(low, 2)} … ${f(high, 2)} | ${Math.round(100 * rows.filter((row) => row.r > 0).length / rows.length)}% | ${rows.filter((row) => row.r <= -0.99).length} |`;
}

const head = ["| | İşlem | Toplam R | İşlem başı | %95 aralık | Kazanan | Tam stop |", "|---|---|---|---|---|---|---|"];
const old = runs.filter((run) => run.name.startsWith("old")).flatMap((run) => run.trades);
const fresh = runs.filter((run) => !run.name.startsWith("old")).flatMap((run) => run.trades);
const both = (title: string, key: (row: SegmentTrade) => string) => {
  console.log(["", `## ${title}`, "", ...head].join("\n"));
  for (const [label, rows] of [["bugünkü 5", old], ["yeni", fresh]] as const) {
    for (const value of [...new Set(rows.map(key))].sort()) console.log(line(`${label} ${value}`, rows.filter((row) => key(row) === value)));
  }
};
console.log(["# Yeni coinler, bugünkü kurallar, BRÜT R", "", `Koşu: ${runs.map((run) => run.name.split(".")[0]).join(", ")}`, "", ...head, line("bugünkü 5 coin", old), line("yeni coinler", fresh)].join("\n"));
both("Coin", (row) => row.symbol);
both("Yön", (row) => row.direction);
both("CRT", (row) => row.rangeTf);
both("Yıl", (row) => String(new Date(row.time).getUTCFullYear()));

const start = Math.min(...runs.map((run) => run.start));
const span = (Math.max(...runs.map((run) => run.end)) - start) / 4;
const periods = [0, 1, 2, 3].map((k) => total(fresh.filter((row) => Math.min(3, Math.floor((row.time - start) / span)) === k)));
const low = fresh.length ? interval(fresh)[0] : -1;
const pass = fresh.length >= 100 && periods.filter((value) => value > 0).length >= 3 && low > 0;
console.log(`\nDört dönem: ${periods.map((value) => f(value)).join(" / ")}\nÖnceden yazılmış kural: ${pass ? "GEÇTİ (aday)" : "GEÇMEDİ"}`);
