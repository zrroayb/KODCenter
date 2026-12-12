// Browser side of /api/crt-report (server/crtReport.ts).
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
