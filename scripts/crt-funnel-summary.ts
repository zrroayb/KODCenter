// Aggregates the per-run summaries written by crt-funnel.ts --summary (one JSON per variant ×
// shift) into a table and applies the pre-registered ChoCH decision rule (crtFunnelGates.ts).
// Usage: npx tsx scripts/crt-funnel-summary.ts <dir with *.summary.json> [--out file.md]
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { variantStats, type FunnelSummary } from "./crtFunnelGates";

const dir = process.argv[2] ?? ".";
const outIndex = process.argv.indexOf("--out");
const rows = readdirSync(dir)
  .filter((name) => name.endsWith(".summary.json"))
  .map((name) => JSON.parse(readFileSync(join(dir, name), "utf8")) as FunnelSummary);
const stats = variantStats(rows).sort((a, b) => a.variant.localeCompare(b.variant));
const lines = [
  "# CRT varyantları — kayma 0..3 özeti",
  "",
  "| Varyant | Koşu | READY ort. (min–max) | Toplam R ort. (min–max, canlı çıkış) | DOL + EQ'da BE ort. (eski) | EQ'da tam ort. | ChoCH'u geçen ort. |",
  "|---|---|---|---|---|---|---|",
  ...stats.map((item) => `| ${item.variant} | ${item.runs} | ${item.readyMean.toFixed(2)} (${item.readyMin}–${item.readyMax}) | ${item.rMean.toFixed(2)} (${item.rMin.toFixed(2)}–${item.rMax.toFixed(2)}) | ${item.dolBeMean?.toFixed(2) ?? "—"} | ${item.eqFullMean?.toFixed(2) ?? "—"} | ${item.chochMean.toFixed(1)} |`),
  "",
  "Karar kuralı yok (2026-12-07: kurallar Romeo kaynağına göre, sahibinin kararı): varsayılan = V3. Karşı-olgular: V14 = 2026-12-06 giriş kuralları (eski True MSS + 12/16 mum + güçlü kırılım + açılış fiyatı yok), V15 = yalnız eski pencere/kırılım gücü, V16 = açılış fiyatı key level yok, V17 = True MSS sıra korumasız eski okuma (kırılım sweep'in gerçek ucundan önce gelse de sayılır), V18 = sweep mumu kenarı ilk aşan mum (eski), V19 = C3 C2 ucunu girişten önce aşarsa CRT geçersiz (2026-12-07 kuralı; 2026-12-22'den beri kapalı), V21 = C3 açılış filtresi YOK (eski; 2026-12-10'dan beri filtre varsayılan, Romeo TPT #2/#4, #7), V22 = ayın 4. haftasında (22+) giriş yok (TPT #4, ölçüm), V23 = kriptoda hafta sonu giriş yok (#1, ölçüm), V39 = girişten önce C1 içine dönüş şart (2026-12-22, ölçüm), V40 = giriş C3 ve sonrası (C2'den sonra en çok 6 mum, 2026-12-22, ölçüm), V41 = V40 + Kiss of Death girişi, V42 = yalnız Kiss of Death (C3 içinde), V24 = çıkış EQ'da tam, V25 = çıkış eski DOL + EQ'da BE (ölçüm), V10 = eski True MSS, V4/V7/V8/V9/V11/V12/V13 önceki karşı-olgular. Toplam R = canlı çıkış (EQ'da %50 + BE, kalan DOL); DOL + EQ'da BE sütunu eski çıkış, aynı dolumlar.",
  "",
  "> Örnek 30'un altındaysa bu bir \"sistemi sinyal üretir halde tutma\" kararıdır, avantaj kanıtı değildir."
];
console.log(lines.join("\n"));
if (outIndex > 0) writeFileSync(process.argv[outIndex + 1], lines.join("\n"));
