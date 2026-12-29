// Rule × asset class table from crt-funnel.ts --trades files.
// Usage: npx tsx scripts/crt-segments.ts <dir with *.trades.json> <title> [--out file.md]
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compare, MIN_GAIN_R, MIN_T, MIN_TRADES, type Row, type SegmentRun, type SegmentTrade } from "./segmentStats";

const RULES: Record<string, string> = {
  V3: "Bugünkü kurallar",
  V4: "Onay: sweep sonrası ilk kırılım",
  V8: "HTF yönü yalnız D/W/M CRT",
  V12: "Giriş hep retest (Model #1 kapanışı yok)",
  V17: "Yeni uçta sıra yeniden başlamaz",
  V18: "Sweep mumu = kenarı ilk aşan",
  V19: "C3, C2 ucunu aşarsa CRT geçersiz",
  V21: "C3 açılış filtresi yok",
  V26: "Key level yalnız üst TF",
  V29: "T2 hep karşı uç",
  V30: "EQ önce alındıysa T2'ye devam (kripto dahil)",
  V32: "C3'ü biten eski CRT yeniyi gölgelemez",
  V35: "EQ önce alındıysa setup biter",
  V40: "Giriş C3 ve sonrası",
  V41: "C3 ve sonrası + küçük dip/tepe süpürme girişi",
  V42: "Süpürme girişi, yalnız C3",
  V43: "Düşen piyasada long yok (yapı)",
  V44: "Yöne ters işlem serbest (eski)",
  V45: "C3'ün ilk çeyreğinde giriş yok"
};
const EXITS: Array<[keyof SegmentTrade, string]> = [
  ["eqFull", "Çıkış: tamamı EQ'da"], ["withBe", "Çıkış: EQ'da yarım + stop girişe"],
  ["dolBe", "Çıkış: tamamı T2, EQ'da stop girişe"], ["t2Only", "Çıkış: tamamı T2 ya da stop"]
];
const CLASSES: Record<string, string> = { "dollar-fx": "FX", metal: "Altın", index: "Nasdaq", crypto: "Kripto" };

const dir = process.argv[2] ?? ".";
const runs = readdirSync(dir).filter((name) => name.endsWith(".trades.json")).map((name) => JSON.parse(readFileSync(join(dir, name), "utf8")) as SegmentRun);
const base = runs.find((run) => run.variant === "V3");
if (!base) throw new Error("V3 (bugünkü kurallar) yok.");
const missing = Object.keys(RULES).filter((variant) => !runs.some((run) => run.variant === variant));
const fmt = (value: number) => `${value >= 0 ? "+" : ""}${value.toFixed(1)}`;
const rows = (trades: SegmentTrade[], key: keyof SegmentTrade = "r"): Row[] => trades.map((trade) => ({ time: trade.time, r: Number(trade[key]) }));
const lines = [`# Kural × varlık: ${process.argv[3] ?? ""}`, "",
  `BRÜT R. "aday" = iki tarafta en az ${MIN_TRADES} işlem, bugünkünden en az ${MIN_GAIN_R}R fazla, 4 dönemin en az 3'ünde önde, işlem başı R en az %80'i, aylık farkın t'si ≥ ${MIN_T}. "belirsiz" = son şart eksik (şans olabilir).`];
if (missing.length) lines.push("", `Eksik koşu: ${missing.join(", ")}`);

function table(title: string, pick: (trade: SegmentTrade) => boolean) {
  const baseTrades = base!.trades.filter(pick);
  if (!baseTrades.length) return;
  const items = [
    ...runs.filter((run) => run.variant !== "V3").map((run) => ({ name: `${run.variant} ${RULES[run.variant] ?? ""}`, rows: rows(run.trades.filter(pick)) })),
    ...EXITS.map(([key, name]) => ({ name, rows: rows(baseTrades, key) }))
  ].map((item) => ({ name: item.name, ...compare(rows(baseTrades), item.rows, base!.start, base!.end) })).sort((a, b) => b.diff - a.diff);
  const now = compare(rows(baseTrades), rows(baseTrades), base!.start, base!.end);
  lines.push("", `## ${title}`, "", "| Kural | İşlem | Toplam R | İşlem başı | Fark | Önde (4 dönem) | t | Sonuç |", "|---|---|---|---|---|---|---|---|",
    `| **Bugünkü** | ${now.n} | ${fmt(now.total)} | ${now.avg.toFixed(2)} | | | | |`,
    ...items.map((item) => `| ${item.name} | ${item.n} | ${fmt(item.total)} | ${item.avg.toFixed(2)} | ${fmt(item.diff)} | ${item.periodsBetter}/4 | ${item.t.toFixed(1)} | ${item.verdict} |`));
}

lines.push("", "## Bugünkü kurallar nerede kazandırıyor", "", "| Varlık | TF | Yön | İşlem | Toplam R | İşlem başı |", "|---|---|---|---|---|---|");
for (const [cluster, name] of Object.entries(CLASSES)) for (const tf of ["1d", "1w", "1M"]) for (const direction of ["long", "short"]) {
  const group = base.trades.filter((trade) => trade.cluster === cluster && trade.rangeTf === tf && trade.direction === direction);
  if (group.length) { const total = group.reduce((sum, trade) => sum + trade.r, 0); lines.push(`| ${name} | ${tf} | ${direction} | ${group.length} | ${fmt(total)} | ${(total / group.length).toFixed(2)} |`); }
}
lines.push("", "| Sembol | İşlem | Toplam R | İşlem başı |", "|---|---|---|---|");
for (const symbol of Array.from(new Set(base.trades.map((trade) => trade.symbol)))) {
  const group = base.trades.filter((trade) => trade.symbol === symbol);
  const total = group.reduce((sum, trade) => sum + trade.r, 0);
  lines.push(`| ${symbol} | ${group.length} | ${fmt(total)} | ${(total / group.length).toFixed(2)} |`);
}
for (const [cluster, name] of Object.entries(CLASSES)) {
  table(name, (trade) => trade.cluster === cluster);
  for (const tf of ["1d", "1w"]) table(`${name}, ${tf} (bilgi)`, (trade) => trade.cluster === cluster && trade.rangeTf === tf);
}
console.log(lines.join("\n"));
const out = process.argv.indexOf("--out");
if (out > 0) writeFileSync(process.argv[out + 1], lines.join("\n"));
