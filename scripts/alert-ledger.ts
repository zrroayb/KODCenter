// Alert ledger (2026-12-07): every Telegram alert the server sent, kept for good, with its result.
// Render's free plan has no persistent disk and the server keeps sent alerts only in memory (7 days,
// lost on every restart/deploy). This script reads `${CLOUD_SCAN_URL}/api/live-alerts?scope=all`,
// merges the records into `<dir>/alerts.json` (one entry per dedupe key, never deleted), and scores
// every READY on 15m candles from the moment it was sent, under the exit rule the alert carried:
//   "eq-partial-be" (2026-12-07): stop before EQ = −1R · EQ = half closed (T1), stop of the rest to
//   entry · back to entry = 0.5 × EQ R · DOL = 0.5 × EQ R + 0.5 × DOL R.
//   "eq-partial" (2026-12-16, default): EQ = half closed (T1), the rest keeps the original stop ·
//   stop after EQ = 0.5 × EQ R − 0.5 · T2 = 0.5 × EQ R + 0.5 × T2 R.
//   no field (older alerts, "dol-be"): stop before EQ = −1R · EQ then entry = 0R · DOL = full DOL R.
// A candle that touches the stop and a target counts as the stop (conservative). Sends nothing.
//   CLOUD_SCAN_URL=https://… npx tsx scripts/alert-ledger.ts --dir ledger
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { __runtimeReplayInternals } from "../src/lib/backtest/runtimeReplay";
import { loadYahooMarketBatch, YAHOO_SMT_SYMBOLS, YAHOO_SYMBOLS } from "../src/lib/data/yahooProvider";
import type { Candle, TradingSignal } from "../src/lib/ict/types";
import { buildMarketContext } from "../src/lib/intelligence/marketContext";
import { attachSmtDivergences } from "../src/lib/intelligence/smtEngine";
import { ALERT_DISABLED_RANGE_TFS } from "../src/lib/runtime/scanRuntime";
import { crtStrategy } from "../src/lib/strategies/crt/crt.strategy";
import { legacyReadyTelegramDedupeKey, readyTelegramDedupeKey } from "../src/lib/telegram/alertPayload";

type AlertRecord = {
  dedupeKey: string;
  symbol: string;
  direction: string;
  alertKind?: string;
  manage?: string;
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
  exitModel?: "eq-partial" | "eq-partial-be" | "dol-be";
};
type LedgerEntry = AlertRecord & {
  result?: { status: "tp1" | "tp2" | "breakeven" | "stopped" | "open"; r: number; mfeR: number; closedAt?: number; checkedAt: number };
};

const args = process.argv.slice(2);
const dir = args[args.indexOf("--dir") + 1] ?? "ledger";
const file = join(dir, "alerts.json");
const M15 = 15 * 60 * 1000;

const MANAGE_TR: Record<string, string> = { t1: "T1: %50 KÂR AL", t2: "T2: KALANI KAPAT", "rest-stop": "KALAN STOP", stop: "STOP" };

export function scoreAlert(alert: AlertRecord, m15: Candle[], now = Date.now()): NonNullable<LedgerEntry["result"]> {
  const short = alert.direction === "short";
  const risk = Math.abs(alert.entry - alert.stopLoss);
  const [eq, dol] = [alert.targets[0], alert.targets[1] ?? alert.targets[0]];
  const half = alert.exitModel === "eq-partial-be" || alert.exitModel === "eq-partial";
  const noBe = alert.exitModel === "eq-partial";
  const eqR = Math.abs(eq - alert.entry) / risk;
  const dolR = Math.abs(dol - alert.entry) / risk;
  const start = Math.floor(alert.sentAt / M15) * M15;
  const candles = m15.filter((candle) => candle.time >= start && candle.closed !== false);
  let be = false;
  let mfe = 0;
  for (const candle of candles) {
    mfe = Math.max(mfe, (short ? alert.entry - candle.low : candle.high - alert.entry) / risk);
    const stop = be && !noBe ? alert.entry : alert.stopLoss;
    if (short ? candle.high >= stop : candle.low <= stop) {
      if (!be) return { status: "stopped", r: -1, mfeR: mfe, closedAt: candle.time, checkedAt: now };
      return { status: half ? "tp1" : "breakeven", r: half ? 0.5 * eqR - (noBe ? 0.5 : 0) : 0, mfeR: mfe, closedAt: candle.time, checkedAt: now };
    }
    if (short ? candle.low <= dol : candle.high >= dol) {
      return { status: "tp2", r: half ? 0.5 * eqR + 0.5 * dolR : dolR, mfeR: mfe, closedAt: candle.time, checkedAt: now };
    }
    if (short ? candle.low <= eq : candle.high >= eq) be = true;
  }
  const last = candles.at(-1);
  const markR = last ? (short ? alert.entry - last.close : last.close - alert.entry) / risk : 0;
  const running = be && !noBe ? Math.max(0, markR) : Math.max(-1, markR);
  return { status: "open", r: be && half ? 0.5 * eqR + 0.5 * running : running, mfeR: mfe, checkedAt: now };
}

const STATUS_TR: Record<string, string> = { tp1: "T1 alındı", tp2: "DOL ✓", breakeven: "BE (0R)", stopped: "Stop", open: "açık" };
const iso = (time: number) => new Date(time).toISOString().slice(0, 16).replace("T", " ");

// Server health from /api/health: is the 5-minute scan loop running, and did its last run work?
// Shown at the top of the ledger so the owner can check alerts are flowing without Render's logs.
export type ServerHealth = {
  startedAt?: string;
  uptimeSec?: number;
  scan?: { enabled?: boolean; disabledReason?: string; lastRunAt?: string; lastExit?: number | null; lastResult?: string; intervalMin?: number };
  config?: Record<string, boolean>;
};

export function healthLine(health: ServerHealth | undefined, now: number): string {
  if (!health) return "**Sunucu:** /api/health okunamadı (sunucu kapalı ya da uyuyor olabilir).";
  const scan = health.scan ?? {};
  // "ai" (DeepSeek/OpenRouter key) and "externalUrl" are optional; Gemini counts as missing only when no AI key either.
  const config = health.config ?? {};
  const missing = Object.entries(config)
    .filter(([key, ok]) => !ok && key !== "ai" && key !== "externalUrl" && !(key === "gemini" && config.ai))
    .map(([key]) => key);
  const age = scan.lastRunAt ? Math.round((now - Date.parse(scan.lastRunAt)) / 60000) : undefined;
  const scanText = !scan.enabled
    ? `tarama KAPALI (${scan.disabledReason ?? "neden yok"})`
    : scan.lastRunAt
      ? `tarama açık, son koşu ${age} dk önce (çıkış ${scan.lastExit ?? "?"})${scan.lastExit === 0 ? "" : " — HATA"}${typeof age === "number" && age > 3 * (scan.intervalMin ?? 5) ? " — GECİKMİŞ" : ""}`
      : "tarama açık, henüz koşmadı";
  const uptime = typeof health.uptimeSec === "number" ? `${Math.round(health.uptimeSec / 60)} dk açık` : "açık kalma süresi yok";
  return [
    `**Sunucu (${new Date(now).toISOString().slice(0, 16).replace("T", " ")} UTC):** ${scanText} · ${uptime}${missing.length ? ` · eksik ayar: ${missing.join(", ")}` : " · ayarlar tam"}`,
    scan.lastResult ? `\n> Son tarama: ${scanResultText(scan.lastResult)}` : ""
  ].join("");
}

// cloud-scan prints one JSON line ({ markets, ready, watch, exitWarnings, errors, alerts }); show it
// as words, fall back to the raw text when it is not that JSON.
function scanResultText(raw: string): string {
  // The server keeps only the first 300 characters, so the JSON is usually cut: read the counters by name.
  const num = (key: string) => raw.match(new RegExp(`"${key}":(\\d+)`))?.[1];
  if (!num("markets")) return raw.replace(/\n/g, " ").slice(0, 200);
  const errorsEmpty = /"errors":\[\]/.test(raw);
  const sent = (raw.match(/"status":"sent"/g) ?? []).length;
  return `${num("markets")} piyasa · READY ${num("ready") ?? 0} · WATCH ${num("watch") ?? 0} · çıkış uyarısı ${num("exitWarnings") ?? 0} · bu taramada gönderilen ${sent} · ${errorsEmpty ? "hata yok" : "HATA var"}`;
}

// Missed-alert check (2026-12-07, after the NAS100 weekly READY was never sent): replay the CURRENT
// engine over the last days like the live scan does, keep every READY Telegram should have received
// (range TFs not in ALERT_DISABLED_RANGE_TFS) and list the ones whose dedupe key is not in the ledger.
// READYs first seen in the last 30 minutes are skipped (the live loop may not have sent them yet).
export type MissedAlert = { key: string; symbol: string; direction: string; rangeTf: string; firstReady: number; entry: number };

export function missedAlerts(readys: Array<{ signal: TradingSignal; time: number }>, sentKeys: Set<string>, now: number): MissedAlert[] {
  const byKey = new Map<string, MissedAlert>();
  for (const { signal, time } of readys) {
    const rangeTf = signal.crtAnchor?.rangeTf ?? "";
    if (signal.stage !== "ready" || ALERT_DISABLED_RANGE_TFS.includes(rangeTf)) continue;
    const key = readyTelegramDedupeKey(signal);
    if (sentKeys.has(key) || sentKeys.has(legacyReadyTelegramDedupeKey(signal)) || byKey.has(key) || now - time < 30 * 60 * 1000) continue;
    byKey.set(key, { key, symbol: signal.symbol, direction: signal.direction, rangeTf, firstReady: time, entry: signal.plan.entry });
  }
  return [...byKey.values()].sort((a, b) => a.firstReady - b.firstReady);
}

async function replayReadys(days: number): Promise<Array<{ signal: TradingSignal; time: number }>> {
  const options = { baseUrl: "https://query2.finance.yahoo.com", fetcher: fetch, retryAttempts: 3 };
  const symbols = YAHOO_SYMBOLS.map((item) => item.symbol);
  const markets = [];
  for (let index = 0; index < symbols.length; index += 4) markets.push(...(await loadYahooMarketBatch(symbols.slice(index, index + 4), options)).markets);
  const smtMarkets = (await loadYahooMarketBatch(YAHOO_SMT_SYMBOLS.map((item) => item.symbol), options)).markets;
  const end = Math.max(...markets.map((market) => market.timeframes.m15.at(-1)?.time ?? 0)) + M15;
  const settings = { ...crtStrategy.defaultSettings };
  const found: Array<{ signal: TradingSignal; time: number }> = [];
  for (let time = end - days * 24 * 60 * 60 * 1000; time <= end; time += M15) {
    const contexts = attachSmtDivergences(markets
      .map((market) => ({ market, timeframes: __runtimeReplayInternals.timeframesAt(market, time) }))
      .filter(({ timeframes }) => timeframes.m15.length >= 80 && timeframes.h1.length >= 30 && timeframes.h4.length >= 12 && timeframes.daily.length >= 20 && timeframes.weekly.length >= 3)
      .map(({ market, timeframes }) => buildMarketContext(market.symbol, timeframes)),
    smtMarkets.map((market) => ({ symbol: market.symbol, timeframes: __runtimeReplayInternals.timeframesAt(market, time) })));
    for (const context of contexts) {
      for (const signal of crtStrategy.scan({ context, settings }).signals) {
        if (signal.stage === "ready" && signal.crtAnchor && !ALERT_DISABLED_RANGE_TFS.includes(signal.crtAnchor.rangeTf)) found.push({ signal, time });
      }
    }
  }
  return found;
}

function missedSection(missed: MissedAlert[] | undefined): string[] {
  if (!missed) return ["**Kaçan alarm kontrolü:** çalışmadı (veri okunamadı).", ""];
  if (!missed.length) return ["**Kaçan alarm kontrolü:** son 3 günde motorun Telegram'a göndermesi gereken her READY defterde. ✓", ""];
  return [
    `## ⚠ KAÇAN ALARM: ${missed.length}`,
    "",
    "Motor (bugünkü kurallar) bu READY'leri verdi ama Telegram'a gitmedi (deftere yok):",
    "",
    "| İlk READY UTC | Sembol | Yön | TF | Giriş |",
    "|---|---|---|---|---|",
    ...missed.map((item) => `| ${new Date(item.firstReady).toISOString().slice(0, 16).replace("T", " ")} | ${item.symbol} | ${item.direction} | ${item.rangeTf} | ${item.entry} |`),
    ""
  ];
}

// Before the v6 key (Candle 3 open time, 2026-12-20) one CRT could go out twice when the data source
// changed (SOLUSD 1D short, 18 Dec, 2 hours apart). It is one trade: the second send is not scored twice.
export function isDuplicateSend(entry: AlertRecord, all: AlertRecord[]): boolean {
  if (!entry.dedupeKey.startsWith("ready-alert-v5|")) return false;
  return all.some((other) => other !== entry && (other.alertKind ?? "ready") === "ready"
    && other.symbol === entry.symbol && other.direction === entry.direction && other.rangeTf === entry.rangeTf
    && other.sentAt < entry.sentAt && entry.sentAt - other.sentAt < 12 * 60 * 60 * 1000);
}

function report(entries: LedgerEntry[], health?: ServerHealth, missed?: MissedAlert[]): string {
  const ready = entries.filter((entry) => (entry.alertKind ?? "ready") === "ready" && !isDuplicateSend(entry, entries));
  const closed = ready.filter((entry) => entry.result && entry.result.status !== "open");
  const total = closed.reduce((sum, entry) => sum + (entry.result?.r ?? 0), 0);
  const count = (status: string) => closed.filter((entry) => entry.result?.status === status).length;
  const lines = [
    "# KOD CRT alarm defteri",
    "",
    "Telegram'a giden her alarm (otomatik, saatte bir; `scripts/alert-ledger.ts`). Sonuç, alarmın gönderildiği",
    "çıkış kuralıyla 15m mumlardan. 2026-12-16'dan itibaren: EQ öncesi stop −1R; EQ'da %50 kâr, kalan yarım",
    "orijinal stopla — EQ sonrası stop 0.5 × EQ R − 0.5, T2 0.5 × EQ R + 0.5 × T2 R. 2026-12-07 → 12-16: kalan stop BE",
    "(girişe dönüş 0.5 × EQ R). Daha eski alarmlar: EQ'da BE,",
    "tamamı DOL. Aynı mumda stop ve hedef → stop sayılır. Maliyet düşülmez. Fiyat kaynağı: Yahoo.",
    "",
    healthLine(health, Date.now()),
    "",
    ...missedSection(missed),
    `**READY: ${ready.length} · sonuçlanan ${closed.length} · DOL ${count("tp2")} / T1+BE ${count("tp1")} / BE ${count("breakeven")} / stop ${count("stopped")} · toplam ${total >= 0 ? "+" : ""}${total.toFixed(2)}R · ortalama ${closed.length ? (total / closed.length).toFixed(2) : "—"}R**`,
    closed.length < 30 ? `\n> ${30 - closed.length} sonuçlanmış işlem daha gerekiyor (karar eşiği 30).` : "",
    "",
    "| Gönderim UTC | Sembol | Yön | TF | Giriş tipi | Puan | Giriş | Stop | EQ | DOL | Plan RR | Sonuç | R | En iyi R |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|",
    ...[...entries].sort((a, b) => b.sentAt - a.sentAt).map((entry) => (entry.alertKind ?? "ready") !== "ready"
      ? `| ${iso(entry.sentAt)} | ${entry.symbol} | ${entry.direction} | ${entry.rangeTf ?? "-"} | ${entry.alertKind === "crt" ? "CRT OLUŞTU" : entry.alertKind === "manage" ? MANAGE_TR[entry.manage ?? ""] ?? "YÖNETİM" : "ÇIKIŞ UYARISI"} | | | | | | | | | |`
      : `| ${iso(entry.sentAt)} | ${entry.symbol} | ${entry.direction} | ${entry.rangeTf ?? "-"}→${entry.confirmTf ?? "-"} | ${entry.entryType ?? "-"} | ${typeof entry.score === "number" ? (entry.score / 10).toFixed(1) : "-"} | ${entry.entry} | ${entry.stopLoss} | ${entry.targets[0]} | ${entry.targets[1] ?? "-"} | ${entry.rr.toFixed(2)} | ${STATUS_TR[entry.result?.status ?? "open"]}${isDuplicateSend(entry, entries) ? " (aynı CRT, sayılmaz)" : ""} | ${(entry.result?.r ?? 0).toFixed(2)} | ${(entry.result?.mfeR ?? 0).toFixed(2)} |`)
  ];
  return lines.join("\n");
}

async function main() {
  const base = process.env.CLOUD_SCAN_URL?.replace(/\/+$/, "");
  if (!base) throw new Error("CLOUD_SCAN_URL missing");
  mkdirSync(dir, { recursive: true });
  const ledger: LedgerEntry[] = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
  const byKey = new Map(ledger.map((entry) => [entry.dedupeKey, entry]));
  const health = await fetch(`${base}/api/health`).then((res) => res.ok ? res.json() as Promise<ServerHealth> : undefined).catch(() => undefined);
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
  const missed = await replayReadys(3)
    .then((readys) => missedAlerts(readys, new Set(entries.map((entry) => entry.dedupeKey)), Date.now()))
    .catch((error) => { console.error(`Kaçan alarm kontrolü çalışmadı: ${error instanceof Error ? error.message : String(error)}`); return undefined; });
  writeFileSync(join(dir, "missed.json"), `${JSON.stringify(missed ?? null, null, 1)}\n`);
  writeFileSync(join(dir, "README.md"), `${report(entries, health, missed)}\n`);
  console.log(`Defter: ${entries.length} kayıt (${added} yeni), ${pending.length} sonuç güncellendi.`);
}

if (process.argv[1]?.endsWith("alert-ledger.ts")) void main();
