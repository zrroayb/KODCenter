// CRT site report (2026-12-12): reads the owner's Notion table "CRT Site Karşılaştırma" for the
// Geçmiş → Site raporu tab. The token stays on the server (NOTION_TOKEN); the browser only gets the
// normalized rows. Cached 5 minutes in memory: the table changes once a weekday evening.
import { type JsonRequest, type TelegramEnv, type YahooProxyResponse, jsonResponse } from "./http";
import { type CrtReportRow, rowFromNotionPage } from "../src/lib/crtReport/crtReport";

// The data source behind https://www.notion.so/4346ac6eb8e78157b4c0f33ad4255965 (not a secret).
export const DEFAULT_CRT_DATA_SOURCE = "4346ac6e-b8e7-81b8-a430-000bd7c97f02";
const NOTION_VERSION = "2025-09-03";
const CACHE_MS = 5 * 60 * 1000;
const MAX_PAGES = 20; // 20 x 100 rows; the table grows by a handful of rows a day

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

export async function fetchCrtReportRows(token: string, dataSourceId: string, fetchImpl: FetchLike = fetch as unknown as FetchLike): Promise<CrtReportRow[]> {
  const rows: CrtReportRow[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const controller = new AbortController();
    const timeoutId = globalThis.setTimeout(() => controller.abort(new Error("Notion timeout")), 10_000);
    try {
      const upstream = await fetchImpl(`https://api.notion.com/v1/data_sources/${encodeURIComponent(dataSourceId)}/query`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "notion-version": NOTION_VERSION,
          "content-type": "application/json"
        },
        body: JSON.stringify({ page_size: 100, ...(cursor ? { start_cursor: cursor } : {}) }),
        signal: controller.signal
      });
      if (!upstream.ok) throw new Error(`Notion ${upstream.status}`);
      const body = (await upstream.json()) as { results?: unknown[]; has_more?: boolean; next_cursor?: string | null };
      rows.push(...(body.results ?? []).map(rowFromNotionPage).filter((row) => row.kutu || row.rangeMumu));
      if (!body.has_more || !body.next_cursor) break;
      cursor = body.next_cursor;
    } finally {
      globalThis.clearTimeout(timeoutId);
    }
  }
  return rows;
}

let cache: { at: number; rows: CrtReportRow[] } | undefined;

export async function handleCrtReport(_request: JsonRequest, response: YahooProxyResponse, env: TelegramEnv) {
  if (!env.NOTION_TOKEN) {
    jsonResponse(response, 200, { status: "disabled", rows: [] });
    return;
  }
  const now = Date.now();
  if (!cache || now - cache.at > CACHE_MS) {
    try {
      cache = { at: now, rows: await fetchCrtReportRows(env.NOTION_TOKEN, env.NOTION_CRT_DATA_SOURCE || DEFAULT_CRT_DATA_SOURCE) };
    } catch (error) {
      // Keep the last good copy when Notion hiccups; say so only when there is none.
      if (!cache) {
        jsonResponse(response, 502, { status: "error", error: error instanceof Error ? error.message : String(error), rows: [] });
        return;
      }
    }
  }
  jsonResponse(response, 200, { status: "ok", fetchedAt: new Date(cache.at).toISOString(), rows: cache.rows });
}
