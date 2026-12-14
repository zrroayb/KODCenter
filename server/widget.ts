// Home Screen widget feed (2026-12-14). The scanner (scripts/cloud-scan.ts) POSTs the latest
// snapshot of open trades + possible setups with the SCAN_TOKEN bearer; the phone widget GETs it.
// GET is public (a widget is not a same-site page) but rate-limited; it carries only what the site
// already shows. Kept in memory: after a restart the next scan (≤ 5 min) fills it again.
import { isAuthorizedScan } from "./alertGate";
import { clientIp, createRateLimiter } from "./publicGuard";
import { type JsonRequest, type TelegramEnv, type YahooProxyResponse, jsonResponse, readJsonBody } from "./http";
import { type WidgetSnapshot, isWidgetSnapshot } from "../src/lib/widget/widgetTypes";

let latest: WidgetSnapshot | undefined;
const perIp = createRateLimiter(120, 10 * 60 * 1000);

export async function handleWidget(request: JsonRequest, response: YahooProxyResponse, env: TelegramEnv) {
  if (request.method === "POST") {
    if (!isAuthorizedScan(request.headers.authorization, env.SCAN_TOKEN)) {
      jsonResponse(response, env.SCAN_TOKEN ? 401 : 503, { status: "error", error: "Unauthorized" });
      return;
    }
    const body = await readJsonBody(request).catch(() => undefined);
    if (!isWidgetSnapshot(body)) {
      jsonResponse(response, 400, { status: "error", error: "Bad snapshot" });
      return;
    }
    latest = { version: 1, scannedAt: body.scannedAt, markets: body.markets, open: body.open.slice(0, 20), setups: body.setups.slice(0, 20) };
    jsonResponse(response, 200, { status: "ok" });
    return;
  }
  if (!perIp(clientIp(request))) {
    jsonResponse(response, 429, { status: "error", error: "Too many requests" });
    return;
  }
  jsonResponse(response, 200, latest ? { status: "ok", ...latest } : { status: "empty", version: 1, open: [], setups: [] });
}
