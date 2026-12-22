// Telegram READY / exit alerts: message text, sending, chart photos, dedupe store and history
// (split from server/app.ts). Only the GitHub scanner (SCAN_TOKEN) can trigger a send.
import { createAlertStore, isAuthorizedScan, type AlertStore } from "./alertGate";
import { type YahooProxyResponse, type TelegramEnv, type JsonRequest, jsonResponse, readJsonBody, escapeHtml, formatTelegramPrice, formatTelegramR } from "./http";
import { type GeminiTradePayload, generateGeminiTradeCommentary } from "./gemini";

export type ReadyTelegramPayload = {
  id?: string;
  strategyId?: string;
  extensionRR?: number;
  symbol?: string;
  direction?: string;
  alertKind?: string;
  manage?: string;
  realizedR?: number;
  rangeTf?: string;
  confirmTf?: string;
  rangeHigh?: number;
  rangeLow?: number;
  raidClosed?: boolean;
  grade?: string;
  score?: number;
  entryType?: "A" | "B";
  stage?: string;
  entry?: number;
  stopLoss?: number;
  targets?: number[];
  rr?: number;
  grossRR?: number;
  reasons?: string[];
  riskPct?: number;
  filledAt?: number;
  priority?: string;
  aiCommentary?: string;
  tradeContext?: GeminiTradePayload;
  charts?: Array<{ label?: string; dataUrl?: string }>;
};

// A READY first sent well after its fill (a deploy, a rule change): say so, price may have moved.
export function lateLine(filledAt: number | undefined, now = Date.now()): string[] {
  if (typeof filledAt !== "number" || now - filledAt <= 90 * 60 * 1000) return [];
  const hours = (now - filledAt) / 3600000;
  const when = new Date(filledAt).toISOString().slice(0, 16).replace("T", " ");
  return [`<b>GEÇ ALARM</b>: giriş ${when} UTC'de doldu (${hours < 1.5 ? `${Math.round(hours * 60)} dk` : `${hours.toFixed(1)} sa`} önce) — fiyatı kontrol et, kovalama.`];
}

// Trade management (owner, 2026-12-20): what to do now. Live exit rule: half at EQ (T1), the rest keeps
// the original stop to T2; no BE. KODCenter never trades.
function manageCaption(payload: ReadyTelegramPayload) {
  const head = `${escapeHtml(payload.symbol ?? "-")} ${escapeHtml((payload.direction ?? "").toUpperCase())} (${escapeHtml(payload.rangeTf ?? "?")} CRT)`;
  const r = typeof payload.realizedR === "number" ? `${payload.realizedR >= 0 ? "+" : ""}${payload.realizedR.toFixed(2)}R` : "-";
  const plan = `Entry ${formatTelegramPrice(payload.entry)} · Stop ${formatTelegramPrice(payload.stopLoss)} · T1 ${formatTelegramPrice(payload.targets?.[0])} · T2 ${formatTelegramPrice(payload.targets?.[1] ?? payload.targets?.[0])}`;
  const lines: Record<string, string[]> = {
    t1: [`<b>T1 GELDİ — %50 KÂR AL</b> ${head}`, plan, "", `Pozisyonun yarısını kapat (bu yarım ≈ ${r}).`, `Kalan yarımın stop'u yerinde kalsın (${formatTelegramPrice(payload.stopLoss)}), hedef T2 ${formatTelegramPrice(payload.targets?.[1] ?? payload.targets?.[0])}.`],
    t2: [`<b>T2 GELDİ — KALANI KAPAT</b> ${head}`, plan, "", `Kalan yarımı kapat. İşlem bitti: toplam ≈ ${r}.`],
    "rest-stop": [`<b>KALAN YARIM STOP OLDU</b> ${head}`, plan, "", `T1'de yarım kâr alınmıştı; kalan yarım stopta kapandı. Toplam ≈ ${r}.`],
    stop: [`<b>STOP OLDU</b> ${head}`, plan, "", `T1 gelmeden stop: ${r}. İşlem bitti.`]
  };
  return [...(lines[payload.manage ?? ""] ?? [`<b>İŞLEM</b> ${head}`, plan]), "", "Otomatik işlem yok: emri sen ver. R brüt, maliyet hariç."].join("\n");
}

export function telegramCaption(payload: ReadyTelegramPayload) {
  const reasons = (payload.reasons ?? []).slice(0, 5).map((reason) => `- ${escapeHtml(reason)}`).join("\n");
  if (payload.alertKind === "crt") {
    return [
      `<b>CRT OLUŞTU</b> ${escapeHtml(payload.symbol ?? "-")} ${escapeHtml((payload.direction ?? "").toUpperCase())} (${escapeHtml(payload.rangeTf ?? "?")} → ${escapeHtml(payload.confirmTf ?? "?")})`,
      `C1 range ${formatTelegramPrice(payload.targets?.[1] ?? payload.targets?.[0])} hedef · EQ ${formatTelegramPrice(payload.targets?.[0])}`,
      "",
      reasons,
      "",
      "Henüz işlem değil: onay ve giriş gelince ayrıca READY alarmı gelir."
    ].join("\n");
  }
  if (payload.alertKind === "manage") return manageCaption(payload);
  if (payload.alertKind === "exit") {
    return [
      `<b>ÇIKIŞ UYARISI</b> ${escapeHtml(payload.symbol ?? "-")} ${escapeHtml((payload.direction ?? "").toUpperCase())} (${escapeHtml(payload.rangeTf ?? "?")} CRT, açık işlem)`,
      `Entry ${formatTelegramPrice(payload.entry)} · Stop ${formatTelegramPrice(payload.stopLoss)} · DOL ${formatTelegramPrice(payload.targets?.[1] ?? payload.targets?.[0])}`,
      "",
      reasons || "- Ters SMT + ters MSS",
      "",
      "Otomatik işlem yok: çıkış / stop sıkılaştırma kararı senin."
    ].join("\n");
  }
  const eqTarget = payload.targets?.[0];
  const dolTarget = payload.targets?.[1] ?? payload.targets?.[0];
  const aiCommentary = payload.aiCommentary?.trim()
    ? ["", "<b>AI Yorumu</b>", escapeHtml(payload.aiCommentary.trim())]
    : [];
  const priorityTag = payload.priority === "high" ? "READY SETUP" : payload.priority === "normal" ? "READY (orta grade)" : "READY (düşük grade · küçük boyut)";
  const riskLine = typeof payload.riskPct === "number"
    ? `Önerilen risk: <b>%${payload.riskPct}</b> (grade'e göre boyut)`
    : undefined;
  return [
    `<b>${priorityTag}</b> ${escapeHtml(payload.symbol ?? "-")} ${escapeHtml((payload.direction ?? "").toUpperCase())}`,
    // CRT: plan.rr = DOL (T2) net RR; T1 = half at EQ, the rest keeps the original stop (2026-12-16, no BE).
    // Rating out of 10 = the engine score / 10 (quality only; it sets the grade, not READY).
    `Puan <b>${typeof payload.score === "number" ? (payload.score / 10).toFixed(1) : "-"}/10</b> · ${escapeHtml(payload.grade ?? "-")} · ${(payload.strategyId ?? "crt") === "crt" ? "DOL RR" : "Net RR"} ${formatTelegramR(payload.rr)}`,
    ...(payload.entryType === "A" ? ["Giriş A: Model #1 kapanışı (C3 içinde, retest yok)"] : payload.entryType === "B" ? ["Giriş B: seviyeye retest + işlem yönünde kapanış"] : []),
    ...(riskLine ? [riskLine] : []),
    ...lateLine(payload.filledAt),
    "",
    `Entry: <b>${formatTelegramPrice(payload.entry)}</b>`,
    `Stop: <b>${formatTelegramPrice(payload.stopLoss)}</b>`,
    ...((payload.strategyId ?? "crt") === "crt"
      ? (eqTarget === dolTarget
        // EQ was already taken before the entry (FX/gold/NAS, Romeo ep.8): the whole position runs to T2.
        ? [`T2: <b>${formatTelegramPrice(dolTarget)}</b> · %50 girişten önce alındı, pozisyonun tamamı T2'de`]
        : [`T1 EQ: <b>${formatTelegramPrice(eqTarget)}</b> · %50 kâr al, kalan stop yerinde`, `T2 DOL: <b>${formatTelegramPrice(dolTarget)}</b> · kalan %50`])
      : [`TP1: <b>${formatTelegramPrice(eqTarget)}</b>`, ...(dolTarget !== eqTarget ? [`TP2: <b>${formatTelegramPrice(dolTarget)}</b>`] : [])]),
    "",
    "<b>Neden READY?</b>",
    reasons || "- Entry/SL/TP planı aktif",
    ...aiCommentary
  ].join("\n");
}

export async function sendTelegramReadyAlert(payload: ReadyTelegramPayload, env: TelegramEnv) {
  const token = env.TELEGRAM_BOT_TOKEN;
  const chatId = env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) {
    return { status: "disabled" as const, reason: "TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID missing" };
  }

  const shouldUseAiCommentary = payload.alertKind !== "exit" && payload.alertKind !== "crt" && payload.alertKind !== "manage";
  const aiResult = payload.aiCommentary || !shouldUseAiCommentary
    ? undefined
    : await generateGeminiTradeCommentary(payload.tradeContext ?? payload, env);
  const caption = telegramCaption({
    ...payload,
    aiCommentary: payload.aiCommentary ?? (aiResult?.status === "ready" || aiResult?.status === "fallback" ? aiResult.commentary : undefined)
  });
  const upstream = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text: caption,
      parse_mode: "HTML"
    })
  });
  if (!upstream.ok) {
    return { status: "error" as const, error: await upstream.text() };
  }
  await sendTelegramChartPhotos(payload, token, chatId);
  return { status: "sent" as const };
}

// Sends the CRT range-TF and confirmation-TF screenshots after the text alert. Best-effort:
// the alert already went out, so photo failures are swallowed rather than surfaced as errors.

export async function sendTelegramChartPhotos(payload: ReadyTelegramPayload, token: string, chatId: string) {
  const charts = (payload.charts ?? [])
    .filter((chart) => typeof chart?.dataUrl === "string" && chart.dataUrl.startsWith("data:image/"))
    .slice(0, 3);
  for (const [index, chart] of charts.entries()) {
    try {
      const base64 = chart.dataUrl!.split(",")[1] ?? "";
      if (!base64) continue;
      const bytes = Buffer.from(base64, "base64");
      if (bytes.length === 0 || bytes.length > 9_500_000) continue;
      const form = new FormData();
      form.append("chat_id", chatId);
      form.append("caption", (chart.label ?? `${payload.symbol ?? ""} chart`).slice(0, 1000));
      form.append("photo", new Blob([bytes], { type: "image/jpeg" }), `chart-${index}.jpg`);
      const upstream = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, { method: "POST", body: form });
      if (!upstream.ok) {
        console.warn(`[telegram] chart photo ${index} failed:`, (await upstream.text().catch(() => "")).slice(0, 200));
      }
    } catch (error) {
      console.warn(`[telegram] chart photo ${index} failed:`, error instanceof Error ? error.message : String(error));
    }
  }
}

export async function sendTelegramTestMessage(env: TelegramEnv) {
  const token = env.TELEGRAM_BOT_TOKEN;
  const chatId = env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) return { status: "disabled" as const, reason: "TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID missing" };
  const text = [
    "<b>TEST</b> KOD CRT alarm hattı çalışıyor ✅",
    `Sunucu: ${new Date().toISOString().replace("T", " ").slice(0, 16)} UTC`,
    "Bu bir test mesajıdır; işlem sinyali değildir. READY setup'lar bu kanala gelecek."
  ].join("\n");
  const upstream = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, parse_mode: "HTML" })
  });
  return upstream.ok ? { status: "sent" as const } : { status: "error" as const, error: (await upstream.text()).slice(0, 300) };
}

export let alertStore: AlertStore | undefined;

export function alertStoreFor(env: TelegramEnv): AlertStore {
  alertStore ??= createAlertStore(env.ALERT_STORE_PATH || ".data/alert-log.json");
  return alertStore;
}

// Single alert engine (2026-09-26): only the authenticated server-side scanner may send.

export async function handleTelegramReadyAlert(request: JsonRequest, response: YahooProxyResponse, env: TelegramEnv) {
  if (request.method !== "POST") {
    jsonResponse(response, 405, { status: "error", error: "Method not allowed" });
    return;
  }
  if (!env.SCAN_TOKEN) {
    jsonResponse(response, 503, { status: "disabled", reason: "SCAN_TOKEN missing: alerts are sent only by the server-side scanner" });
    return;
  }
  if (!isAuthorizedScan(request.headers.authorization, env.SCAN_TOKEN)) {
    jsonResponse(response, 401, { status: "error", error: "Unauthorized" });
    return;
  }
  const store = alertStoreFor(env);
  let dedupeKey: string | undefined;
  try {
    const payload = await readJsonBody(request) as ReadyTelegramPayload & { dedupeKey?: string; record?: unknown };
    // Owner-triggered connectivity test (.github/workflows/telegram-test.yml): plain message, no
    // dedupe, no history.
    if ((payload.alertKind as string | undefined) === "test") {
      jsonResponse(response, 200, await sendTelegramTestMessage(env));
      return;
    }
    if (payload.stage !== "ready" && payload.alertKind !== "exit" && payload.alertKind !== "crt" && payload.alertKind !== "manage") {
      jsonResponse(response, 400, { status: "error", error: "Only READY, CRT, exit and management alerts are accepted" });
      return;
    }
    dedupeKey = payload.dedupeKey || `payload|${payload.id ?? ""}`;
    if (!store.claim(dedupeKey)) {
      jsonResponse(response, 200, { status: "duplicate", dedupeKey });
      return;
    }
    const { record, ...alert } = payload;
    const result = await sendTelegramReadyAlert(alert, env);
    if (result.status === "sent") {
      store.markSent(dedupeKey, record ?? { dedupeKey, signalId: payload.id, symbol: payload.symbol, sentAt: Date.now() });
      void triggerLedger(env);
    }
    else store.release(dedupeKey);
    jsonResponse(response, result.status === "error" ? 502 : 200, result);
  } catch (error) {
    if (dedupeKey) store.release(dedupeKey);
    jsonResponse(response, 400, { status: "error", error: error instanceof Error ? error.message : String(error) });
  }
}

// Sent-alert history for every device (was per-browser localStorage only).
//
// The server's own store is wiped by every Render restart, so the site also reads the permanent
// alert ledger (alert-ledger branch, alerts.json, with each alert's scored result) and merges the
// two (2026-12-09: the owner saw gold alerts vanish from the site after a day or a restart).
const DEFAULT_LEDGER_URL = "https://raw.githubusercontent.com/zrroayb/KODCenter/alert-ledger/alerts.json";
const LEDGER_CACHE_MS = 5 * 60 * 1000;
const SITE_HISTORY_LIMIT = 60;
let ledgerCache: { at: number; records: Array<Record<string, unknown>> } | undefined;

async function ledgerRecords(env: TelegramEnv): Promise<Array<Record<string, unknown>>> {
  const now = Date.now();
  if (ledgerCache && now - ledgerCache.at < LEDGER_CACHE_MS) return ledgerCache.records;
  try {
    const upstream = await fetch(env.ALERT_LEDGER_URL || DEFAULT_LEDGER_URL, { signal: AbortSignal.timeout(5_000) });
    if (!upstream.ok) return ledgerCache?.records ?? [];
    const body = await upstream.json() as unknown;
    const list = Array.isArray(body) ? body : Array.isArray((body as { alerts?: unknown[] })?.alerts) ? (body as { alerts: unknown[] }).alerts : [];
    const records = list.filter((item): item is Record<string, unknown> => Boolean(item) && typeof (item as { dedupeKey?: unknown }).dedupeKey === "string");
    ledgerCache = { at: now, records };
    return records;
  } catch {
    return ledgerCache?.records ?? [];
  }
}

export function mergeAlertHistory(server: unknown[], ledger: Array<Record<string, unknown>>, limit = SITE_HISTORY_LIMIT): Array<Record<string, unknown>> {
  const byKey = new Map<string, Record<string, unknown>>();
  for (const record of ledger) byKey.set(String(record.dedupeKey), record);
  for (const item of server) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const key = String(record.dedupeKey);
    // The server copy is the freshest record; the ledger adds the scored result.
    byKey.set(key, { ...byKey.get(key), ...record, result: record.result ?? byKey.get(key)?.result });
  }
  return [...byKey.values()]
    .sort((a, b) => Number(b.sentAt ?? 0) - Number(a.sentAt ?? 0))
    .slice(0, limit);
}

// Optional: run the ledger workflow right after a send, so an alert is written down before any
// restart can wipe the server's memory (GitHub's hourly cron ran twice on 2026-12-09). Needs a
// GitHub token with Actions write access in LEDGER_DISPATCH_TOKEN; without it nothing happens.
async function triggerLedger(env: TelegramEnv) {
  if (!env.LEDGER_DISPATCH_TOKEN) return;
  try {
    await fetch(`https://api.github.com/repos/${env.LEDGER_REPO || "zrroayb/KODCenter"}/actions/workflows/alert-ledger.yml/dispatches`, {
      method: "POST",
      headers: { authorization: `Bearer ${env.LEDGER_DISPATCH_TOKEN}`, accept: "application/vnd.github+json", "content-type": "application/json", "user-agent": "kodcenter-server" },
      body: JSON.stringify({ ref: "main" }),
      signal: AbortSignal.timeout(10_000)
    });
  } catch {
    // The hourly run still picks it up.
  }
}

export async function handleLiveAlerts(request: JsonRequest, response: YahooProxyResponse, env: TelegramEnv) {
  if (request.method !== "GET") {
    jsonResponse(response, 405, { status: "error", error: "Method not allowed" });
    return;
  }
  // ?scope=all → every sent alert the server still holds (7 days), for the alert ledger itself.
  // Default (the site): the server's alerts merged with the permanent ledger, newest first.
  const all = /[?&]scope=all\b/.test(request.url ?? "");
  const store = alertStoreFor(env);
  if (all) {
    jsonResponse(response, 200, { status: "ok", alerts: store.history() });
    return;
  }
  // ?scope=results → every READY ever sent with its scored result, no 60-row cut (Geçmiş → Site raporu).
  if (/[?&]scope=results\b/.test(request.url ?? "")) {
    const everything = mergeAlertHistory(store.history(), await ledgerRecords(env), Infinity);
    jsonResponse(response, 200, { status: "ok", alerts: everything.filter((record) => (record.alertKind ?? "ready") === "ready") });
    return;
  }
  jsonResponse(response, 200, { status: "ok", alerts: mergeAlertHistory(store.history(), await ledgerRecords(env)) });
}
