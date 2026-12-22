// Browser side of /api/crt-report (server/crtReport.ts).
import type { TelegramAlertRecord } from "../telegram/alertPayload";
import type { CrtReportRow } from "./crtReport";

export type CrtReportResponse =
  | { status: "ok"; fetchedAt: string; rows: CrtReportRow[] }
  | { status: "disabled"; rows: [] }
  | { status: "error"; error: string; rows: [] };

export async function fetchCrtReport(): Promise<CrtReportResponse> {
  try {
    const response = await fetch("/api/crt-report", { headers: { accept: "application/json" } });
    const body = (await response.json()) as CrtReportResponse;
    if (body && (body.status === "ok" || body.status === "disabled" || body.status === "error")) return body;
    return { status: "error", error: `HTTP ${response.status}`, rows: [] };
  } catch (error) {
    return { status: "error", error: error instanceof Error ? error.message : String(error), rows: [] };
  }
}

// Every READY ever sent to Telegram with its scored result (server copy merged with the alert ledger).
export async function fetchLiveTrades(): Promise<TelegramAlertRecord[] | null> {
  try {
    const response = await fetch("/api/live-alerts?scope=results", { headers: { accept: "application/json" } });
    if (!response.ok) return null;
    const body = (await response.json()) as { alerts?: TelegramAlertRecord[] };
    return Array.isArray(body.alerts) ? body.alerts : null;
  } catch {
    return null;
  }
}
