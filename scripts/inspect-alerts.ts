// TEMP probe
import { writeFileSync } from "node:fs";
import { __runtimeReplayInternals } from "../src/lib/backtest/runtimeReplay";
import { loadYahooMarketBatch } from "../src/lib/data/yahooProvider";
import { buildMarketContext } from "../src/lib/intelligence/marketContext";
import { crtStrategy } from "../src/lib/strategies/crt/crt.strategy";
const real = Date.now;
const settings = { ...crtStrategy.defaultSettings, anchor4h: "off" };
const show = (label: string, context: ReturnType<typeof buildMarketContext>) => {
  const s = crtStrategy.scan({ context, settings: settings as never }).signals.find((x) => x.crtAnchor?.rangeTf === "1d");
  const d = context.timeframes.daily.slice(-3).map((c) => `${new Date(c.time).toISOString().slice(5, 13)} H${c.high} L${c.low} C${c.close} ${c.closed}`).join(" / ");
  const w = context.timeframes.weekly.slice(-2).map((c) => `${new Date(c.time).toISOString().slice(5, 13)} H${c.high} L${c.low} ${c.closed}`).join(" / ");
  console.log(`${label} formed=${s?.crtAnchor?.crtFormed} dir=${s?.direction} C1=${s?.crtAnchor?.rangeHigh}/${s?.crtAnchor?.rangeLow} entry=${s?.plan.entry} stop=${s?.plan.stopLoss} BLOCK=${s?.governance.blockers.map((b) => b.slice(0, 70)).join(" | ")}\n   D ${d}\n   W ${w}\n   M ${context.timeframes.monthly.slice(-2).map((c) => `${c.high}/${c.low} ${c.closed}`).join(" / ")}`);
};
async function main() {
  const m = (await loadYahooMarketBatch(["XRPUSD"], { fetcher: fetch, baseUrl: "https://query2.finance.yahoo.com", retryAttempts: 3 })).markets[0];
  const cache = new Map<string, number[][]>();
  for (const [h, mi] of [[0, 5], [0, 20], [0, 50], [1, 30]]) {
    const T = Date.UTC(2026, 11, 21, h, mi);
    Date.now = () => T;
    const cut = (binance: boolean) => (async (url: string, init: RequestInit) => {
      const u = String(url);
      if (u.includes("binance")) {
        if (!binance) return new Response("x", { status: 451 });
        const get = async (x: string) => { if (!cache.has(x)) cache.set(x, await (await fetch(x, init)).json()); return cache.get(x)!; };
        const m5 = await get(u.replace(/interval=\w+/, "interval=5m").replace(/limit=\d+/, "limit=1000"));
        const rows = (await get(u)).filter((r) => r[0] <= T).map((r) => [...r]);
        const last = rows.at(-1)!;
        const parts = m5.filter((r) => r[0] >= last[0] && r[0] + 300000 <= T);
        if (last[6] > T && parts.length) { last[2] = Math.max(...parts.map((r) => +r[2])); last[3] = Math.min(...parts.map((r) => +r[3])); last[4] = +parts.at(-1)![4]; }
        return new Response(JSON.stringify(rows));
      }
      const res = await fetch(u, init); const j = await res.json(); const r = j?.chart?.result?.[0];
      if (r?.timestamp) { const n = r.timestamp.filter((t: number) => t * 1000 <= T).length; r.timestamp.length = n; for (const k of Object.keys(r.indicators.quote[0])) r.indicators.quote[0][k].length = n; }
      return new Response(JSON.stringify(j));
    }) as never;
    console.log(`\n== ${new Date(T).toISOString()}`);
    Date.now = real; show("REPLAY ", buildMarketContext("XRPUSD", __runtimeReplayInternals.timeframesAt(m, T))); Date.now = () => T;
    for (const b of [true, false]) {
      const r = await loadYahooMarketBatch(["XRPUSD"], { fetcher: cut(b), baseUrl: "https://query2.finance.yahoo.com", retryAttempts: 1 });
      if (r.markets[0]) show(b ? "BINANCE" : "YAHOO  ", buildMarketContext("XRPUSD", r.markets[0].timeframes, T)); else console.log(b, r.errors);
    }
    Date.now = real;
  }
  writeFileSync("report.md", "probe");
}
void main();
