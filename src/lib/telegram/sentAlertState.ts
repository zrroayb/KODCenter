// Scanner-side dedupe memory (2026-10-02). Render's free plan has no persistent disk and sleeps
// after 15 idle minutes, so the server's alert log is wiped between sparse cron runs and a
// still-READY setup was alerted again. The GitHub Actions scanner keeps its own record of sent
// dedupe keys in a file restored/saved through actions/cache. The server dedupe stays as the
// second line of defence.
import type { TradingSignal } from "../ict/types";
import { legacyReadyTelegramDedupeKey, readyTelegramDedupeKey } from "./alertPayload";

export type SentAlertState = Record<string, number>;

// 7 days until 2026-12-28: AUDUSD's stop message of 21 Dec was forgotten after a week and sent again. A
// monthly trade can live for months, so keys are kept long enough to outlast any trade.
export const SENT_ALERT_RETENTION_MS = 180 * 24 * 60 * 60 * 1000;

export function parseSentAlertState(raw: string | undefined, now = Date.now()): SentAlertState {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>)
        .filter((entry): entry is [string, number] => typeof entry[1] === "number" && now - entry[1] <= SENT_ALERT_RETENTION_MS)
    );
  } catch {
    return {};
  }
}

// The public alert ledger (alert-ledger branch, alerts.json) holds every alert ever sent. The in-server
// scan loses its own memory on every Render restart; seeding from the ledger lets it send a READY it
// first sees late (e.g. after a deploy) without re-sending one Telegram already has (2026-12-07).
export function seedSentStateFromLedger(state: SentAlertState, ledger: unknown, now = Date.now()): number {
  if (!Array.isArray(ledger)) return 0;
  let added = 0;
  for (const entry of ledger as Array<{ dedupeKey?: unknown; sentAt?: unknown }>) {
    if (typeof entry?.dedupeKey !== "string" || typeof entry.sentAt !== "number") continue;
    if (now - entry.sentAt > SENT_ALERT_RETENTION_MS || state[entry.dedupeKey]) continue;
    state[entry.dedupeKey] = entry.sentAt;
    added += 1;
  }
  return added;
}

// Server answers that mean "Telegram has this alert": record it so the next run never re-posts.
export function alertWasDelivered(status: string | undefined): boolean {
  return status === "sent" || status === "duplicate";
}

// Did Telegram get this trade's READY (current or pre-2026-12-20 key)? Exit warnings only follow those.
export function readyWasSent(state: SentAlertState, signal: TradingSignal): boolean {
  return Boolean(state[readyTelegramDedupeKey(signal)] || state[legacyReadyTelegramDedupeKey(signal)]);
}

// Ledger rows + the alerts the server still holds, one row per dedupe key (the ledger row wins).
export function mergeSentRecords(ledger: unknown[], server: unknown[]): unknown[] {
  const keyOf = (row: unknown) => (row as { dedupeKey?: unknown } | null)?.dedupeKey;
  const known = new Set(ledger.map(keyOf));
  return [...ledger, ...server.filter((row) => typeof keyOf(row) === "string" && !known.has(keyOf(row)))];
}
