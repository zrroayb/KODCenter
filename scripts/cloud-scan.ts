// Single Telegram alert engine (2026-09-26): this scanner runs the CURRENT engine in GitHub
// Actions and posts each READY payload to the live site (Render) at
// `${CLOUD_SCAN_URL}/api/telegram/ready-alert` with the SCAN_TOKEN bearer. The server dedupes
// and sends; the browser never sends alerts.
import { loadYahooMarketBatch, YAHOO_SYMBOLS, YAHOO_SMT_SYMBOLS } from "../src/lib/data/yahooProvider";
import { buildMarketContext } from "../src/lib/intelligence/marketContext";
import { attachSmtDivergences } from "../src/lib/intelligence/smtEngine";
import { alertableCrtSignals, alertableReadySignals, scanContexts } from "../src/lib/runtime/scanRuntime";
import { buildTelegramCrtAlertPayload, buildTelegramExitAlertPayload, buildTelegramManageAlertPayload, buildTelegramReadyAlertPayload, legacyReadyTelegramDedupeKey, readyTelegramDedupeKey, telegramAlertRecordFromPayload, type TelegramReadyAlertPayload } from "../src/lib/telegram/alertPayload";
import { signalAlertChartSvg } from "../src/lib/telegram/alertChartSvg";
import { Resvg } from "@resvg/resvg-js";
import type { TradingSignal } from "../src/lib/ict/types";
import { defaultRules } from "../src/lib/userRules/defaultRules";
import { FF_CALENDAR_URL, refreshLiveCalendar } from "../src/lib/data/economicCalendar";
import { managedReadyPlans, managePayloadFromPlan, planManageStep } from "../src/lib/telegram/manageFromPlan";
import { alertWasDelivered, mergeSentRecords, readyWasSent, parseSentAlertState, seedSentStateFromLedger } from "../src/lib/telegram/sentAlertState";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { buildWidgetSnapshot } from "../src/lib/widget/widgetSnapshot";

const cloudUrl = process.env.CLOUD_SCAN_URL?.replace(/\/+$/, "");
const scanToken = process.env.SCAN_TOKEN;

if (!cloudUrl) throw new Error("CLOUD_SCAN_URL missing (live site base URL, e.g. the Render URL)");
if (!scanToken) throw new Error("SCAN_TOKEN missing");

// Sent-alert memory persisted across runs by actions/cache (see sentAlertState.ts).
const statePath = process.env.ALERT_STATE_PATH ?? ".alert-state/sent.json";
// Management messages only for READYs sent from this moment on (2026-12-20 deploy).
const MANAGE_ALERTS_SINCE = Date.parse("2026-12-20T19:00:00Z");
const sentState = parseSentAlertState(existsSync(statePath) ? readFileSync(statePath, "utf8") : undefined);

function saveSentState() {
  mkdirSync(dirname(statePath), { recursive: true });
  writeFileSync(statePath, JSON.stringify(sentState));
}
// Write once up front so the cache-save step always finds the file, even if the scan fails.
saveSentState();

let ledgerRows: unknown[] = [];

async function seedFromLedger(): Promise<boolean> {
  const url = process.env.ALERT_LEDGER_URL;
  if (!url) return false;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) return false;
    const rows = await response.json() as unknown;
    ledgerRows = Array.isArray(rows) ? rows : [];
    seedSentStateFromLedger(sentState, ledgerRows);
    return true;
  } catch {
    return false;
  }
}

// The ledger is written only every few hours; the server itself knows what it sent since its last
// restart. Without this a trade stopped soon after its READY got its "STOP OLDU" hours late (2026-12-21).
async function addServerAlerts(): Promise<void> {
  try {
    const response = await fetch(`${cloudUrl}/api/live-alerts?scope=all`, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) return;
    const body = await response.json() as { alerts?: unknown[] };
    ledgerRows = mergeSentRecords(ledgerRows, body.alerts ?? []);
    seedSentStateFromLedger(sentState, ledgerRows);
  } catch {
    // The ledger alone still works, only later.
  }
}

function chunks<T>(items: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    result.push(items.slice(index, index + size));
  }
  return result;
}

async function postAlert(signal: TradingSignal, payload: TelegramReadyAlertPayload = buildTelegramReadyAlertPayload(signal)): Promise<{ symbol: string; status: string; httpStatus: number }> {
  const key = payload.dedupeKey;
  if (key && sentState[key]) return { symbol: signal.symbol, status: "already-sent", httpStatus: 200 };
  // Same alert under the pre-2026-12-20 key (C1 high/low instead of the C3 open time).
  const legacyKey = key?.replace(readyTelegramDedupeKey(signal), legacyReadyTelegramDedupeKey(signal));
  if (key && legacyKey && legacyKey !== key && sentState[legacyKey]) {
    sentState[key] = sentState[legacyKey];
    return { symbol: signal.symbol, status: "already-sent", httpStatus: 200 };
  }
  const chart = payload.alertKind === "exit" || payload.alertKind === "manage" ? undefined : alertChartFor(signal, payload.alertKind === "crt");
  return deliver({ ...payload, rangeTf: payload.rangeTf ?? signal.crtAnchor?.rangeTf, confirmTf: payload.confirmTf ?? signal.crtAnchor?.confirmTf }, chart);
}

async function deliver(payload: TelegramReadyAlertPayload, chart?: { label: string; dataUrl: string }): Promise<{ symbol: string; status: string; httpStatus: number }> {
  const key = payload.dedupeKey;
  if (key && sentState[key]) return { symbol: payload.symbol, status: "already-sent", httpStatus: 200 };
  const body = {
    ...payload,
    ...(chart ? { charts: [chart] } : {}),
    // The server stores this record as the shared alert history (/api/live-alerts).
    record: telegramAlertRecordFromPayload(payload)
  };
  const response = await fetch(`${cloudUrl}/api/telegram/ready-alert`, {
    method: "POST",
    headers: { authorization: `Bearer ${scanToken}`, "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  const result = await response.json().catch(() => ({})) as { status?: string };
  if (key && alertWasDelivered(result.status)) sentState[key] = Date.now();
  return { symbol: payload.symbol, status: result.status ?? "unknown", httpStatus: response.status };
}

async function run() {
  const scannedAt = Date.now();
  const markets = [];
  const errors: string[] = [];
  const symbols = YAHOO_SYMBOLS.map((item) => item.symbol);

  // Yahoo is more stable with small sequential batches than with 48 parallel requests.
  for (const group of chunks(symbols, 4)) {
    const batch = await loadYahooMarketBatch(group, {
      baseUrl: "https://query2.finance.yahoo.com",
      fetcher: fetch,
      retryAttempts: 3
    });
    markets.push(...batch.markets);
    errors.push(...batch.errors);
  }

  if (!markets.length) {
    throw new Error(errors.join(" | ") || "Yahoo returned no markets");
  }
  // SMT-only partner data (DXY, silver, ES, YM; CRT Secrets SMT pairs). A failure only costs SMT.
  const smtBatch = await loadYahooMarketBatch(YAHOO_SMT_SYMBOLS.map((item) => item.symbol), {
    baseUrl: "https://query2.finance.yahoo.com",
    fetcher: fetch,
    retryAttempts: 3
  });
  if (smtBatch.errors.length) console.warn(`SMT verisi eksik: ${smtBatch.errors.join(" | ")}`);

  // This week's real high/medium-impact releases (warnings; never sends anything anywhere).
  const calendarEvents = await refreshLiveCalendar(fetch, FF_CALENDAR_URL);
  const contexts = attachSmtDivergences(
    markets.map((market) => buildMarketContext(market.symbol, market.timeframes, Date.now())),
    smtBatch.markets
  );
  // Default rules: the live site has no server-side rules store. Change defaultRules to change
  // what the scanner alerts on.
  const result = scanContexts(contexts, "crt", defaultRules);
  // In-server loop (server/scanLoop.ts): its memory is lost on every restart. With the public alert
  // ledger read (ALERT_LEDGER_URL) it knows what Telegram already has, so a READY first seen late (a
  // deploy, a rule change) is still sent — marked LATE in the caption. Without the ledger only fresh
  // fills go out (ALERT_MAX_AGE_MIN), so a restart cannot resend old READYs.
  const ledgerSeeded = await seedFromLedger();
  await addServerAlerts();
  const maxAgeMin = ledgerSeeded ? 0 : Number(process.env.ALERT_MAX_AGE_MIN ?? 0);
  const readySignals = alertableReadySignals(result).filter((signal) => {
    if (!maxAgeMin) return true;
    const filledAt = signal.evidence.find((item) => item.id === "entry")?.time;
    return typeof filledAt !== "number" || Date.now() - filledAt <= maxAgeMin * 60 * 1000;
  });
  const alerts = [];
  for (const signal of readySignals) alerts.push(await postAlert(signal));
  // CRT formed at a key level with the HTF direction (owner, 2026-12-10): a heads-up when Candle 3
  // starts, one per CRT cycle. Without the ledger, only fresh ones (same age limit as READY).
  const crtPayloads = alertableCrtSignals(result)
    .filter((signal) => !maxAgeMin || typeof signal.crtAnchor?.candle3Start !== "number" || Date.now() - signal.crtAnchor.candle3Start <= maxAgeMin * 60 * 1000)
    .map((signal) => ({ signal, payload: buildTelegramCrtAlertPayload(signal) }))
    .filter((item): item is { signal: TradingSignal; payload: TelegramReadyAlertPayload } => Boolean(item.payload));
  for (const { signal, payload } of crtPayloads) alerts.push(await postAlert(signal, payload));
  // Open trades whose DOL target was cancelled (opposing SMT + opposing MSS): one exit warning each.
  // An open trade can sit in any list: its entry window expiring moves it to "missed" (inactive).
  // Only for trades whose READY was sent (2026-12-21): NAS100 1M got an exit warning for a trade the
  // owner was never told to take (grade D, net RR 0.48).
  const allSignals = result.allSignals;
  const exitPayloads = allSignals
    .filter((signal) => readyWasSent(sentState, signal))
    .map((signal) => ({ signal, payload: buildTelegramExitAlertPayload(signal) }))
    .filter((item): item is { signal: TradingSignal; payload: TelegramReadyAlertPayload } => Boolean(item.payload));
  for (const { signal, payload } of exitPayloads) alerts.push(await postAlert(signal, payload));
  // Trade management (owner, 2026-12-20): T1 "%50 kâr al", T2 "kalanı kapat", stop. Only for trades
  // whose READY went out after this feature shipped, so old closed trades are not announced again.
  const managePayloads = allSignals
    .filter((signal) => (sentState[readyTelegramDedupeKey(signal)] ?? 0) >= MANAGE_ALERTS_SINCE)
    .map((signal) => ({ signal, payload: buildTelegramManageAlertPayload(signal) }))
    .filter((item): item is { signal: TradingSignal; payload: TelegramReadyAlertPayload } => Boolean(item.payload));
  for (const { signal, payload } of managePayloads) alerts.push(await postAlert(signal, payload));
  // Same messages from the plan each READY was sent with (2026-12-21, AUDUSD): a stop at C2's extreme
  // also breaches C2 and the engine drops the trade, so its close message is read from the candles.
  // Same dedupe keys: whichever path sees a step first sends it, once.
  let planManaged = 0;
  for (const plan of managedReadyPlans(ledgerRows, MANAGE_ALERTS_SINCE)) {
    const m15 = markets.find((market) => market.symbol === plan.symbol)?.timeframes.m15;
    const found = m15 ? planManageStep(plan, m15) : undefined;
    if (!found) continue;
    const payload = managePayloadFromPlan(plan, found.step, found.r);
    if (payload.dedupeKey && sentState[payload.dedupeKey]) continue;
    alerts.push(await deliver(payload));
    planManaged += 1;
  }
  saveSentState();
  // Home Screen widget feed: open trades + possible setups of this scan. A failure costs only the widget.
  const widgetStatus = await fetch(`${cloudUrl}/api/widget`, {
    method: "POST",
    headers: { authorization: `Bearer ${scanToken}`, "content-type": "application/json" },
    body: JSON.stringify(buildWidgetSnapshot(result, scannedAt, markets.length))
  }).then((response) => response.status, () => 0);
  const failed = alerts.filter((alert) => alert.httpStatus >= 400);

  console.log(JSON.stringify({
    status: failed.length ? "partial" : "ok",
    scannedAt,
    markets: markets.length,
    ready: readySignals.length,
    calendarEvents,
    crtFormed: crtPayloads.length,
    exitWarnings: exitPayloads.length,
    manage: managePayloads.length,
    planManaged,
    widget: widgetStatus,
    watch: result.signals.filter((signal) => signal.stage === "watch").length,
    errors,
    alerts
  }));
  if (failed.length) process.exitCode = 1;
}

// Ready sinyal icin chart gorseli: bagimsiz SVG -> resvg ile PNG data URL.
// Sunucu bunu payload.charts'tan Telegram'a foto olarak gonderir.
function alertChartFor(signal: TradingSignal, headsUp = false): { label: string; dataUrl: string } | undefined {
  const rendered = signalAlertChartSvg(signal, headsUp);
  if (!rendered) return undefined;
  try {
    const png = new Resvg(rendered.svg, { background: "#0f131c", fitTo: { mode: "width", value: 1120 } }).render().asPng();
    return { label: rendered.label, dataUrl: `data:image/png;base64,${Buffer.from(png).toString("base64")}` };
  } catch {
    return undefined;
  }
}

run().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exitCode = 1;
});
