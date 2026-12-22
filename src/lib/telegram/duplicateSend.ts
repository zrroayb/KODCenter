import type { TelegramAlertRecord } from "./alertPayload";

type SentRecord = Pick<TelegramAlertRecord, "dedupeKey" | "symbol" | "direction" | "sentAt"> & { alertKind?: string; rangeTf?: string };

// Before the v6 key (Candle 3 open time, 2026-12-20) one CRT could go out twice when the data source
// changed (SOLUSD 1D short, 18 Dec, 2 hours apart). It is one trade: the second send is not scored twice.
export function isDuplicateSend(entry: SentRecord, all: SentRecord[]): boolean {
  if (!entry.dedupeKey.startsWith("ready-alert-v5|")) return false;
  return all.some((other) => other !== entry && (other.alertKind ?? "ready") === "ready"
    && other.symbol === entry.symbol && other.direction === entry.direction && other.rangeTf === entry.rangeTf
    && other.sentAt < entry.sentAt && entry.sentAt - other.sentAt < 12 * 60 * 60 * 1000);
}
