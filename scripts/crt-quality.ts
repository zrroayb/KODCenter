// CRT quality measurement (2026-11-28). Measurement only: changes no engine rule.
//
// For every raw CRT the shared definition finds (readCrtCycle: C2 = a closed candle that swept
// exactly one side of a C1 up to 6 candles back and closed inside), measure what Candle 3 did,
// split by three C2/C1 quality features the engine does NOT use today:
//   reclaim  = how far C2 closed back inside C1 (share of C1's range, from the swept extreme)
//   sweep    = how far C2's wick went beyond C1 (share of C1's range)
//   c1Atr    = C1 range / mean range of the 14 candles before it
// C3 outcome, ordered with the lower timeframe (4H → 15m, 1D → 1H):
//   target = C3 reached C1's opposite extreme before trading beyond C2's extreme
//   eq     = C3 reached C1's EQ before trading beyond C2's extreme
//   naiveR = entry at C2 close, stop at C2's extreme (risk floored at 10% of C1), target C1's
//            opposite extreme, C3 only
//            (exit at C3 close otherwise; a lower-TF candle touching both = stop, conservative)
// This is NOT the engine's trade (no ChoCH/retest/key level/D/W/M); it asks only whether the raw
// CRT definition separates better from worse cycles.
//
// PRE-REGISTERED decision rule (written before any result was seen):
//   "clean" = reclaim >= 25% AND sweep >= 5% AND c1Atr >= 0.6; "weak" = the rest.
//   If, pooled over 4H + 1D and all symbols, n >= 100 in each group AND clean beats weak by
//   >= 10 percentage points in target rate AND by >= 0.10 in mean naiveR, the filter goes into the
//   weekly funnel as a measured engine variant (NOT the default). Otherwise: no change.
//
//   npx tsx scripts/crt-quality.ts markets.json [--out report.md]
import { readFileSync, writeFileSync } from "node:fs";
import type { DemoMarket } from "../src/data/demoData";
import { closedHtfCandles, readCrtCycle } from "../src/lib/strategies/crt/htfCrt";

type Row = {
  symbol: string;
  tf: "4h" | "1d";
  c2Time: number;
  direction: "long" | "short";
  reclaim: number;
  sweep: number;
  c1Atr: number;
  target: boolean;
  eq: boolean;
  naiveR: number;
};

const HOUR = 3600_000;
const TFS = [
  { tf: "4h" as const, key: "h4" as const, sub: "m15" as const, ms: 4 * HOUR },
  { tf: "1d" as const, key: "daily" as const, sub: "h1" as const, ms: 24 * HOUR }
];

function measure(market: DemoMarket): Row[] {
  const rows: Row[] = [];
  for (const spec of TFS) {
    const candles = closedHtfCandles(market.timeframes[spec.key]).filter((candle) => candle.high > candle.low);
    const sub = closedHtfCandles(market.timeframes[spec.sub]);
    for (let i = 15; i < candles.length - 1; i += 1) {
      const read = readCrtCycle(candles.slice(0, i + 1).map((candle) => ({ ...candle, closed: true })));
      if (!read.direction || !read.c1) continue;
      const c1Index = candles.findIndex((candle) => candle.time === read.c1!.time);
      if (c1Index < 14) continue;
      const c1 = candles[c1Index];
      const c2 = candles[i];
      const c3 = candles[i + 1];
      const range = c1.high - c1.low;
      const short = read.direction === "short";
      const atr = candles.slice(c1Index - 14, c1Index).reduce((sum, candle) => sum + candle.high - candle.low, 0) / 14;
      const c3End = (candles[i + 2]?.time ?? c3.time + spec.ms);
      const inside = sub.filter((candle) => candle.time >= c3.time && candle.time < c3End);
      // Only C3s the lower timeframe covers: a whole C3 as one bar cannot be ordered.
      if (inside.length < (spec.tf === "4h" ? 8 : 12)) continue;
      const path = inside;
      const extreme = short ? c2.high : c2.low;
      const targetLevel = short ? c1.low : c1.high;
      const eqLevel = (c1.high + c1.low) / 2;
      let target = false;
      let eq = false;
      let exit: number | undefined;
      for (const candle of path) {
        const stopped = short ? candle.high > extreme : candle.low < extreme;
        const reachedEq = short ? candle.low <= eqLevel : candle.high >= eqLevel;
        const reachedTarget = short ? candle.low <= targetLevel : candle.high >= targetLevel;
        if (stopped) { exit = extreme; break; }
        if (reachedEq) eq = true;
        if (reachedTarget) { target = true; exit = targetLevel; break; }
      }
      const entry = c2.close;
      // Floor at 10% of C1's range: a C2 that closed on its own wick would otherwise give a
      // near-zero risk and an absurd R (fixed before the real-data run).
      const risk = Math.max(Math.abs(extreme - entry), 0.1 * range);
      if (risk <= 0) continue;
      const close = exit ?? path.at(-1)!.close;
      rows.push({
        symbol: market.symbol,
        tf: spec.tf,
        c2Time: c2.time,
        direction: read.direction,
        reclaim: short ? (c1.high - c2.close) / range : (c2.close - c1.low) / range,
        sweep: short ? (c2.high - c1.high) / range : (c1.low - c2.low) / range,
        c1Atr: atr > 0 ? range / atr : 0,
        target,
        eq,
        naiveR: (short ? entry - close : close - entry) / risk
      });
    }
  }
  return rows;
}

const isClean = (row: Row) => row.reclaim >= 0.25 && row.sweep >= 0.05 && row.c1Atr >= 0.6;

function stats(rows: Row[]) {
  const n = rows.length;
  if (n === 0) return { n, target: 0, eq: 0, meanR: 0, totalR: 0 };
  const totalR = rows.reduce((sum, row) => sum + row.naiveR, 0);
  return {
    n,
    target: rows.filter((row) => row.target).length / n,
    eq: rows.filter((row) => row.eq).length / n,
    meanR: totalR / n,
    totalR
  };
}

const pct = (value: number) => `${(value * 100).toFixed(1)}%`;
function line(label: string, rows: Row[]) {
  const s = stats(rows);
  return `| ${label} | ${s.n} | ${pct(s.target)} | ${pct(s.eq)} | ${s.meanR.toFixed(3)} | ${s.totalR.toFixed(1)} |`;
}
const HEADER = "| Grup | n | C3 hedef | C3 EQ | ort. naiveR | toplam naiveR |\n|---|---|---|---|---|---|";

function bucket(rows: Row[], feature: "reclaim" | "sweep" | "c1Atr", edges: number[], label: (a: number, b: number) => string) {
  const out: string[] = [];
  for (let k = 0; k < edges.length - 1; k += 1) {
    const part = rows.filter((row) => row[feature] >= edges[k] && row[feature] < edges[k + 1]);
    out.push(line(label(edges[k], edges[k + 1]), part));
  }
  return out;
}

const [input] = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
const outIndex = process.argv.indexOf("--out");
const sinceIndex = process.argv.indexOf("--since");
const since = sinceIndex > 0 ? Date.parse(process.argv[sinceIndex + 1]) : 0;
// crt-funnel --save writes one JSON line per market since 2026-12-08 (m5 left out when equal to m15);
// older files are a single JSON array.
const raw = readFileSync(input, "utf8");
const savedRows = (raw.trimStart().startsWith("[") ? JSON.parse(raw) : raw.split("\n").filter(Boolean).map((line) => JSON.parse(line))) as Array<DemoMarket & { m5IsM15?: boolean }>;
const markets: DemoMarket[] = savedRows.map(({ m5IsM15, ...market }) => (m5IsM15 ? { ...market, timeframes: { ...market.timeframes, m5: market.timeframes.m15 } } : market));
const all = markets.flatMap(measure).filter((row) => row.c2Time >= since);
const clean = all.filter(isClean);
const weak = all.filter((row) => !isClean(row));
const c = stats(clean);
const w = stats(weak);
const passes = c.n >= 100 && w.n >= 100 && c.target - w.target >= 0.1 && c.meanR - w.meanR >= 0.1;

const lines: string[] = [];
lines.push("# CRT kalite ölçümü (ham CRT tanımı, C3 davranışı)", "");
lines.push(`Semboller: ${markets.map((market) => market.symbol).join(", ")}. Toplam ham CRT: ${all.length}.`, "");
lines.push("## Ön-kayıtlı karar", "", HEADER, line("temiz (dönüş ≥25%, sweep ≥5%, C1 ≥0.6 ATR)", clean), line("zayıf", weak), "");
lines.push(`Fark: hedef ${((c.target - w.target) * 100).toFixed(1)} puan, ort. naiveR ${(c.meanR - w.meanR).toFixed(3)}.`);
const deep = all.filter((row) => row.sweep >= 0.15);
const shallow = all.filter((row) => row.sweep < 0.15);
const d = stats(deep);
const sh = stats(shallow);
const h2 = d.n >= 100 && sh.n >= 100 && d.meanR - sh.meanR >= 0.1;
lines.push("", "### H2 (2026-11-28'de, ilk sonuçtan SONRA yazıldı; yalnız `--since 2026-11-29` verisiyle sınanır)", "", HEADER, line("sweep ≥15%", deep), line("sweep <15%", shallow), "");
lines.push(`H2 eşiği (n ≥ 100 her grupta, ort. naiveR farkı ≥ 0.10): ${h2 ? "GEÇTİ" : "geçmedi"}${since ? "" : " — bu koşu --since vermedi, H2 için geçerli DEĞİL (aynı veriyle bulundu)"}.`, "");
lines.push(`**Karar: ${passes ? "GEÇTİ → filtre haftalık ölçüme varyant olarak eklenir (varsayılan değil)" : "GEÇMEDİ → değişiklik yok"}.**`, "");
for (const tf of ["4h", "1d"] as const) {
  const part = all.filter((row) => row.tf === tf);
  lines.push(`## ${tf}`, "", HEADER, line("tümü", part), line("temiz", part.filter(isClean)), line("zayıf", part.filter((row) => !isClean(row))), "");
}
lines.push("## Tek özellik kırılımları (tüm TF'ler, kural değil)", "");
lines.push("### C2 içeri dönüş (reclaim)", "", HEADER, ...bucket(all, "reclaim", [0, 0.1, 0.25, 0.5, 0.75, 1.01], (a, b) => `${Math.round(a * 100)}–${Math.round(b * 100)}%`), "");
lines.push("### Sweep derinliği", "", HEADER, ...bucket(all, "sweep", [0, 0.05, 0.15, 0.3, 0.6, 99], (a, b) => `${Math.round(a * 100)}–${b > 10 ? "∞" : Math.round(b * 100)}%`), "");
lines.push("### C1 boyu / ATR", "", HEADER, ...bucket(all, "c1Atr", [0, 0.6, 1, 1.5, 99], (a, b) => `${a}–${b > 10 ? "∞" : b}`), "");
lines.push("## Sembol bazında", "", HEADER, ...markets.map((market) => line(market.symbol, all.filter((row) => row.symbol === market.symbol))), "");
lines.push("naiveR motorun işlemi değildir (ChoCH/retest/key level/D/W/M yok); yalnız ham CRT tanımının iyi ve kötü döngüleri ayırıp ayırmadığını gösterir.");
const report = lines.join("\n");
console.log(report);
if (outIndex > 0) writeFileSync(process.argv[outIndex + 1], report);
