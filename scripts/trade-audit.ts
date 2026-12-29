// Independent check of the backtest trades (2026-12-22, owner: "is the code reading the CRT right?").
// Imports NOTHING from the engine: builds its own range candles, finds C1/C2/C3 itself and replays each
// trade. Trades: scripts/audit-trades.json [fill UTC, symbol, range TF, side, entry, stop, T1, T2, status, R].
//   npx tsx scripts/trade-audit.ts <candles.jsonl of FX/gold/NAS>    (crypto 1h comes from Binance)
//   npx tsx scripts/trade-audit.ts <candles.jsonl> <funnel report.md>  (the trades of that report, every
//   symbol from the same candles; 15m candles are used for the result, 1h ones built here for the rest)
import { readFileSync } from "node:fs";

type Bar = { t: number; o: number; h: number; l: number; c: number };
type Trade = [string, string, "1d" | "1w" | "1M", "long" | "short", number, number, number, number, string, number];
const H = 3_600_000; const D = 24 * H;
const PAIR: Record<string, string> = { BTCUSD: "BTCUSDT", ETHUSD: "ETHUSDT", XRPUSD: "XRPUSDT", BNBUSD: "BNBUSDT", SOLUSD: "SOLUSDT" };
const isCrypto = (symbol: string) => Boolean(PAIR[symbol]) || ["ZECUSD", "LTCUSD", "HYPEUSD", "VVVUSD"].includes(symbol);
// Row of the funnel report: | fill | symbol | 1d→1h | side | grade | entry | stop | T1 | T2 | plan RR | status | R | …
const fromReport = (path: string): Trade[] => readFileSync(path, "utf8").split("\n").filter((line) => /^\| \d{4}-\d\d-\d\d \d\d:\d\d \|/.test(line)).map((line) => {
  const x = line.split("|").map((cell) => cell.trim());
  return [`${x[1].replace(" ", "T")}Z`, x[2], x[3].split("→")[0] as Trade[2], x[4] as Trade[3], +x[6], +x[7], +x[8], +x[9], x[11], +x[12]];
});
const report = process.argv[3];
const trades = report ? fromReport(report) : JSON.parse(readFileSync(new URL("./audit-trades.json", import.meta.url), "utf8")) as Trade[];

const ny = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric" });
function nyParts(t: number) { const p = Object.fromEntries(ny.formatToParts(t).map((x) => [x.type, Number(x.value)])); return { day: Date.UTC(p.year, p.month - 1, p.day), hour: p.hour }; }
// The label of the range candle a 1h bar belongs to. null = Sunday evening, which is no daily candle of its own.
function bucket(t: number, tf: string, crypto: boolean): number | null {
  const at = crypto ? { day: Math.floor(t / D) * D, hour: 0 } : nyParts(t);
  const dow = new Date(at.day).getUTCDay();
  if (tf === "1d") return !crypto && (dow === 0 || dow === 6) ? null : at.day;
  const trade = !crypto && at.hour >= 17 ? at.day + D : at.day; // week: the 17:00 New York session
  // Month: made of the 00:00 New York days the owner chose (2026-12-13), so it turns at midnight too.
  if (tf === "1M") { const d = new Date(at.day); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1); }
  return trade - ((new Date(trade).getUTCDay() + 6) % 7) * D;
}
function build(h1: Bar[], tf: string, crypto: boolean): Array<Bar & { from: number }> {
  const out: Array<Bar & { from: number }> = [];
  for (const b of h1) {
    const key = bucket(b.t, tf, crypto); if (key === null) continue;
    const last = out[out.length - 1];
    if (last?.t === key) { last.h = Math.max(last.h, b.h); last.l = Math.min(last.l, b.l); last.c = b.c; } else out.push({ ...b, t: key, from: b.t });
  }
  return out;
}
async function binance(symbol: string): Promise<Bar[]> {
  const out: Bar[] = []; let start = Date.UTC(2022, 8, 1);
  while (start < Date.now()) {
    const res = await fetch(`https://data-api.binance.vision/api/v3/klines?symbol=${symbol}&interval=1h&limit=1000&startTime=${start}`);
    if (!res.ok) throw new Error(`${symbol} ${res.status}`);
    const rows = await res.json() as Array<Array<string | number>>; if (!rows.length) break;
    for (const r of rows) out.push({ t: Number(r[0]), o: +r[1], h: +r[2], l: +r[3], c: +r[4] });
    start = Number(rows[rows.length - 1][0]) + H;
  }
  return out;
}
const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;

const h1: Record<string, Bar[]> = {};
const fine: Record<string, Bar[]> = {}; // finest candles, for the result
const hourly = (bars: Bar[]): Bar[] => {
  const out: Bar[] = [];
  for (const b of bars) {
    const t = Math.floor(b.t / H) * H; const last = out[out.length - 1];
    if (last?.t === t) { last.h = Math.max(last.h, b.h); last.l = Math.min(last.l, b.l); last.c = b.c; } else out.push({ ...b, t });
  }
  return out;
};
for (const line of readFileSync(process.argv[2], "utf8").split("\n").filter(Boolean)) {
  const parsed = JSON.parse(line); for (const m of Array.isArray(parsed) ? parsed : [parsed]) {
    if (!report && PAIR[m.symbol]) continue;
    fine[m.symbol] = m.timeframes.m15.map((c: { time: number; open: number; high: number; low: number; close: number }) => ({ t: c.time, o: c.open, h: c.high, l: c.low, c: c.close }));
    h1[m.symbol] = hourly(fine[m.symbol]);
  }
}
if (!report) await Promise.all(Object.entries(PAIR).map(async ([symbol, pair]) => { h1[symbol] = await binance(pair); fine[symbol] = h1[symbol]; }));

const CHECKS = ["C1/C2: uç alındı, içeride kapandı", "Yön: tepe → short, dip → long", "Giriş C3 içinde", "Giriş C3 açılışının doğru tarafında", "Giriş = o saatin kapanışı", "Stop sweep ucunun dışında", "Onay: uçtan sonra ters kırılım", "T1 = C1'in %50'si", "T2 = C1 açılışı ya da karşı uç", "Sonuç (stop / T1 / T2)"];
const fails: Record<string, string[]> = Object.fromEntries(CHECKS.map((c) => [c, []]));
const tested: Record<string, number> = Object.fromEntries(CHECKS.map((c) => [c, 0]));
type Row = { trade: Trade; regime: Record<string, boolean | null>; outside: boolean };
const rows: Row[] = [];
let clean = 0;
for (const trade of trades) {
  const [fillText, symbol, tf, side, entry, stop, t1, t2, status, r] = trade;
  const crypto = isCrypto(symbol); const bars = h1[symbol]; const fill = Date.parse(fillText); const long = side === "long"; const s = long ? 1 : -1;
  const range = build(bars, tf, crypto); const tol = entry * 2e-4; let bad = false;
  const name = `${fillText.slice(0, 16)} ${symbol} ${tf} ${side} giriş ${entry} stop ${stop} T1 ${t1} T2 ${t2} ${status}`;
  const check = (label: string, ok: boolean, note = "") => { tested[label] += 1; if (!ok) { bad = true; fails[label].push(`${name}${note ? ` → ${note}` : ""}`); } };
  // C3 = the range candle that holds the bar whose close filled the entry.
  const c3 = range.findIndex((b, i) => b.from <= fill - 1 && (range[i + 1]?.from ?? Infinity) > fill - 1);
  const c2 = range[c3 - 1]; const c3Bar = range[c3];
  if (!c2 || !c3Bar) { fails[CHECKS[2]].push(`${name} → mum yok`); continue; }
  // Every C1 in the last 6 candles that C2 is the first to break, swept on this trade's side and closed back inside.
  const options: Bar[] = []; let opposite = false;
  for (let i = c3 - 2; i >= Math.max(0, c3 - 7); i -= 1) {
    const c1 = range[i];
    if (range.slice(i + 1, c3 - 1).some((b) => b.h > c1.h || b.l < c1.l)) continue;
    const high = c2.h > c1.h; const low = c2.l < c1.l; const inside = c2.c <= c1.h && c2.c >= c1.l;
    if (!inside || high === low) continue;
    if (low === long) options.push(c1); else opposite = true;
  }
  check(CHECKS[0], options.length > 0 || opposite, `C2 ${new Date(c2.t).toISOString().slice(0, 10)} O${c2.o} H${c2.h} L${c2.l} C${c2.c}; önceki H${range[c3 - 2]?.h} L${range[c3 - 2]?.l}`);
  if (options.length || opposite) check(CHECKS[1], options.length > 0);
  check(CHECKS[2], fill - 1 >= c3Bar.from);
  check(CHECKS[3], (c3Bar.o - entry) * s >= -tol, `C3 açılışı ${c3Bar.o}`);
  const at = bars.findIndex((b, i) => b.t < fill && (bars[i + 1]?.t ?? Infinity) >= fill);
  check(CHECKS[4], near(bars[at].c, entry, tol), `mum kapanışı ${bars[at].c}`);
  const life = bars.slice(bars.findIndex((b) => b.t >= c2.from), at + 1);
  const extreme = long ? Math.min(...life.map((b) => b.l)) : Math.max(...life.map((b) => b.h));
  check(CHECKS[5], (extreme - stop) * s >= -tol, `uç ${extreme}`);
  // Equal extremes: the first one made it (a later candle that only touches the same price goes no further).
  const atExtreme = life.reduce((best, b, i) => ((long ? b.l < life[best].l : b.h > life[best].h) ? i : best), 0);
  const body = long ? Math.max(life[atExtreme].o, life[atExtreme].c) : Math.min(life[atExtreme].o, life[atExtreme].c);
  if (tf === "1d") check(CHECKS[6], life.slice(atExtreme + 1).some((b) => (b.c - body) * s > 0), "kırılım yok");
  if (options.length) {
    const mid = (c: Bar) => (c.h + c.l) / 2; const far = (c: Bar) => (long ? c.h : c.l);
    const second = (c: Bar) => ((c.o - mid(c)) * s > 0 && (far(c) - c.o) * s > 0 ? c.o : far(c));
    if (t1 !== t2) check(CHECKS[7], options.some((c) => near(mid(c), t1, tol)), `C1 %50: ${options.map(mid).join(" / ")}`);
    check(CHECKS[8], options.some((c) => near(second(c), t2, tol) || near(far(c), t2, tol)), `beklenen ${options.map(second).join(" / ")}`);
  }
  if (status !== "open") {
    let got = "open"; let half = false;
    for (const b of fine[symbol].filter((bar) => bar.t >= fill)) {
      if ((long ? b.l <= stop : b.h >= stop)) { got = half ? "tp1" : "stopped"; break; }
      if ((long ? b.h >= t2 : b.l <= t2)) { got = "tp2"; break; }
      if (t1 !== t2 && (long ? b.h >= t1 : b.l <= t1)) half = true;
    }
    check(CHECKS[9], got === status, `benim sonucum ${got}`);
  }
  if (!bad) clean += 1;
  else if (process.env.DUMP && process.env.DUMP.split(",").some((key) => name.startsWith(key))) {
    console.log(`\n### ${name}`);
    for (const b of [...range.slice(Math.max(0, c3 - 5), c3 + 1)]) console.log(`${tf} ${new Date(b.from).toISOString().slice(0, 16)} ${b.o} ${b.h} ${b.l} ${b.c}`);
    for (const b of bars.slice(Math.max(0, at - 70), at + 3)) console.log(`1h ${new Date(b.t).toISOString().slice(0, 16)} ${b.o} ${b.h} ${b.l} ${b.c}`);
  }
  // Market direction when the trade was taken, from closed candles only.
  const day = build(bars.slice(0, at + 1), "1d", crypto); const closes = day.slice(0, -1).map((b) => b.c);
  const above = (n: number) => { if (closes.length < n) return null; const part = closes.slice(-n); return closes[closes.length - 1] > part.reduce((a, b) => a + b, 0) / n; };
  const week = build(bars.slice(0, at + 1), "1w", crypto).slice(0, -1);
  const regime = { "20 gün": above(20), "50 gün": above(50), "200 gün": above(200), "10 hafta önceye göre": week.length > 10 ? week[week.length - 1].c > week[week.length - 11].c : null };
  const edge = options[0]; rows.push({ trade, regime, outside: Boolean(edge && (long ? entry < edge.l : entry > edge.h)) });
}
console.log(`# Bağımsız işlem denetimi\n\n${trades.length} işlem, ${clean} tanesi bütün kontrollerden geçti.\n\n| Kontrol | Bakılan | Uymayan |\n|---|---|---|`);
for (const c of CHECKS) console.log(`| ${c} | ${tested[c]} | ${fails[c].length} |`);
for (const c of CHECKS) if (fails[c].length) console.log(`\n## ${c} (${fails[c].length})\n${fails[c].slice(0, 25).map((x) => `- ${x}`).join("\n")}`);
const stat = (list: Row[]) => { const n = list.length; const sum = list.reduce((a, x) => a + x.trade[9], 0); const avg = n ? sum / n : 0; const sd = Math.sqrt(list.reduce((a, x) => a + (x.trade[9] - avg) ** 2, 0) / Math.max(1, n - 1)); return `${n} | ${sum.toFixed(1)} | ${avg.toFixed(2)} | ${(avg - 1.96 * sd / Math.sqrt(n || 1)).toFixed(2)} … ${(avg + 1.96 * sd / Math.sqrt(n || 1)).toFixed(2)}`; };
console.log("\n## Piyasa yönü (giriş anında, kapanmış mumlar)\n\n| Ölçü | Grup | Yönle | İşlem | Toplam R | Ort. R | %95 |\n|---|---|---|---|---|---|---|");
const groups: Array<[string, (row: Row) => boolean]> = [["Hepsi", () => true], ["Kripto", (x) => isCrypto(x.trade[1])], ["FX", (x) => !isCrypto(x.trade[1]) && !["XAUUSD", "NAS100"].includes(x.trade[1])], ["Altın+NAS", (x) => ["XAUUSD", "NAS100"].includes(x.trade[1])], ["Long", (x) => x.trade[3] === "long"], ["Short", (x) => x.trade[3] === "short"]];
for (const key of Object.keys(rows[0].regime)) for (const [label, test] of groups) for (const same of [true, false])
  console.log(`| ${key} | ${label} | ${same ? "uyumlu" : "ters"} | ${stat(rows.filter((x) => test(x) && x.regime[key] !== null && (x.regime[key] === (x.trade[3] === "long")) === same))} |`);
console.log("\n| Giriş yeri | İşlem | Toplam R | Ort. R | %95 |\n|---|---|---|---|---|");
for (const [label, out] of [["C1'in içinde", false], ["C1'in dışında", true]] as const) console.log(`| ${label} | ${stat(rows.filter((x) => x.outside === out))} |`);
