// Alert ledger (2026-12-07): every Telegram alert the server sent, kept for good, with its result.
// Render's free plan has no persistent disk and the server keeps sent alerts only in memory (7 days,
// lost on every restart/deploy). This script reads `${CLOUD_SCAN_URL}/api/live-alerts?scope=all`,
// merges the records into `<dir>/alerts.json` (one entry per dedupe key, never deleted), and scores
// every READY with the live exit rule on 15m candles from the moment it was sent:
//   stop before EQ = −1R · EQ printed, then back to entry = 0R (BE) · DOL = full DOL R · else open.
// A candle that touches the stop and a target counts as the stop (conservative). Sends nothing.
//   CLOUD_SCAN_URL=https://… npx tsx scripts/alert-ledger.ts --dir ledger
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadYahooMarketBatch } from "../src/lib/data/yahooProvider";
import type { Candle } from "../src/lib/ict/types";

type AlertRecord = {
  dedupeKey: string;
  symbol: string;
  direction: string;
  alertKind?: string;
  grade?: string;
  score?: number;
  sentAt: number;
  entry: number;
  stopLoss: number;
  targets: number[];
  rr: number;
  rangeTf?: string;
  confirmTf?: string;
  entryType?: "A" | "B";
};
type LedgerEntry = AlertRecord & {
  result?: { status: "tp2" | "breakeven" | "stopped" | "open"; r: number; mfeR: number; closedAt?: number; checkedAt: number };
};

const args = process.argv.slice(2);
const dir = args[args.indexOf("--dir") + 1] ?? "ledger";
const file = join(dir, "alerts.json");
const M15 = 15 * 60 * 1000;

export function scoreAlert(alert: AlertRecord, m15: Candle[], now = Date.now()): NonNullable<LedgerEntry["result"]> {
  const short = alert.direction === "short";
  const risk = Math.abs(alert.entry - alert.stopLoss);
  const [eq, dol] = [alert.targets[0], alert.targets[1] ?? alert.targets[0]];
  const start = Math.floor(alert.sentAt / M15) * M15;
  const candles = m15.filter((candle) => candle.time >= start && candle.closed !== false);
  let be = false;
  let mfe = 0;
  for (const candle of candles) {
    mfe = Math.max(mfe, (short ? alert.entry - candle.low : candle.high - alert.entry) / risk);
    const stop = be ? alert.entry : alert.stopLoss;
    if (short ? candle.high >= stop : candle.low <= stop) {
      return { status: be ? "breakeven" : "stopped", r: be ? 0 : -1, mfeR: mfe, closedAt: candle.time, checkedAt: now };
    }
    if (short ? candle.low <= dol : candle.high >= dol) {
      return { status: "tp2", r: Math.abs(dol - alert.entry) / risk, mfeR: mfe, closedAt: candle.time, checkedAt: now };
    }
    if (short ? candle.low <= eq : candle.high >= eq) be = true;
  }
  const last = candles.at(-1);
  const markR = last ? (short ? alert.entry - last.close : last.close - alert.entry) / risk : 0;
  return { status: "open", r: Math.max(-1, markR), mfeR: mfe, checkedAt: now };
}

const STATUS_TR: Record<string, string> = { tp2: "DOL ✓", breakeven: "BE (0R)", stopped: "Stop", open: "açık" };
const iso = (time: number) => new Date(time).toISOString().slice(0, 16).replace("T", " ");

function report(entries: LedgerEntry[]): string {
  const ready = entries.filter((entry) => (entry.alertKind ?? "ready") === "ready");
  const closed = ready.filter((entry) => entry.result && entry.result.status !== "open");
  const total = closed.reduce((sum, entry) => sum + (entry.result?.r ?? 0), 0);
  const count = (status: string) => closed.filter((entry) => entry.result?.status === status).length;
  const lines = [
    "# KOD CRT alarm defteri",
    "",
    "Telegram'a giden her alarm (otomatik, saatte bir; `scripts/alert-ledger.ts`). Sonuç canlı kuralla",
    "15m mumlardan: EQ öncesi stop −1R, EQ sonrası girişe dönüş 0R (BE), DOL = tam DOL R. Aynı mumda",
    "stop ve hedef → stop sayılır. Maliyet düşülmez. Fiyat kaynağı sistemle aynı (Yahoo / Binance).",
    "",
    `**READY: ${ready.length} · sonuçlanan ${closed.length} · DOL ${count("tp2")} / BE ${count("breakeven")} / stop ${count("stopped")} · toplam ${total >= 0 ? "+" : ""}${total.toFixed(2)}R · ortalama ${closed.length ? (total / closed.length).toFixed(2) : "—"}R**`,
    closed.length < 30 ? `\n> ${30 - closed.length} sonuçlanmış işlem daha gerekiyor (karar eşiği 30).` : "",
    "",
    "| Gönderim UTC | Sembol | Yön | TF | Giriş tipi | Puan | Giriş | Stop | EQ | DOL | Plan RR | Sonuç | R | En iyi R |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|",
    ...[...entries].sort((a, b) => b.sentAt - a.sentAt).map((entry) => (entry.alertKind ?? "ready") !== "ready"
      ? `| ${iso(entry.sentAt)} | ${entry.symbol} | ${entry.direction} | ${entry.rangeTf ?? "-"} | ÇIKIŞ UYARISI | | | | | | | | | |`
      : `| ${iso(entry.sentAt)} | ${entry.symbol} | ${entry.direction} | ${entry.rangeTf ?? "-"}→${entry.confirmTf ?? "-"} | ${entry.entryType ?? "-"} | ${typeof entry.score === "number" ? (entry.score / 10).toFixed(1) : "-"} | ${entry.entry} | ${entry.stopLoss} | ${entry.targets[0]} | ${entry.targets[1] ?? "-"} | ${entry.rr.toFixed(2)} | ${STATUS_TR[entry.result?.status ?? "open"]} | ${(entry.result?.r ?? 0).toFixed(2)} | ${(entry.result?.mfeR ?? 0).toFixed(2)} |`)
  ];
  return lines.join("\n");
}

async function main() {
  const base = process.env.CLOUD_SCAN_URL?.replace(/\/+$/, "");
  if (!base) throw new Error("CLOUD_SCAN_URL missing");
  mkdirSync(dir, { recursive: true });
  const ledger: LedgerEntry[] = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
  const byKey = new Map(ledger.map((entry) => [entry.dedupeKey, entry]));
  const response = await fetch(`${base}/api/live-alerts?scope=all`);
  const body = await response.json() as { alerts?: AlertRecord[] };
  let added = 0;
  for (const alert of body.alerts ?? []) {
    if (!alert?.dedupeKey || byKey.has(alert.dedupeKey)) continue;
    byKey.set(alert.dedupeKey, alert);
    added += 1;
  }
  const entries = [...byKey.values()];
  const pending = entries.filter((entry) => (entry.alertKind ?? "ready") === "ready" && (!entry.result || entry.result.status === "open"));
  const symbols = Array.from(new Set(pending.map((entry) => entry.symbol)));
  for (let index = 0; index < symbols.length; index += 4) {
    const batch = await loadYahooMarketBatch(symbols.slice(index, index + 4) as never, { baseUrl: "https://query2.finance.yahoo.com", fetcher: fetch, retryAttempts: 3 });
    for (const market of batch.markets) {
      for (const entry of pending.filter((item) => item.symbol === market.symbol)) entry.result = scoreAlert(entry, market.timeframes.m15);
    }
    if (batch.errors.length) console.error(`Veri hatası: ${batch.errors.join(" | ")}`);
  }
  writeFileSync(file, `${JSON.stringify(entries.sort((a, b) => a.sentAt - b.sentAt), null, 1)}\n`);
  writeFileSync(join(dir, "README.md"), `${report(entries)}\n`);
  console.log(`Defter: ${entries.length} kayıt (${added} yeni), ${pending.length} sonuç güncellendi.`);
}

if (process.argv[1]?.endsWith("alert-ledger.ts")) void main();
