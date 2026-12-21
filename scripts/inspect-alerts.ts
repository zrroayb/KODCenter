// Alert inspection (2026-12-06). Measurement only: sends nothing, changes no rule.
// 1) Prints the live alert history (`${CLOUD_SCAN_URL}/api/live-alerts`, public, may be empty after a
//    Render restart). 2) Replays the CURRENT engine every 15 minutes over the last --days days for
//    --symbols and prints the anatomy of every READY it finds: the range-TF candles around C1/C2/C3,
//    the sweep, the confirmation and the plan — so a questioned alert can be checked candle by candle.
//   npx tsx scripts/inspect-alerts.ts --symbols SOLUSD --days 4 [--out report.md]
import { writeFileSync } from "node:fs";
import { __runtimeReplayInternals } from "../src/lib/backtest/runtimeReplay";
import { loadYahooMarketBatch, YAHOO_SMT_SYMBOLS, YAHOO_SYMBOLS } from "../src/lib/data/yahooProvider";
import type { Candle, MarketContext, TradingSignal } from "../src/lib/ict/types";
import { buildMarketContext } from "../src/lib/intelligence/marketContext";
import { detectFairValueGaps, detectPlainFairValueGaps } from "../src/lib/intelligence/structureEngine";
import { MARKET_SYMBOLS } from "../src/lib/ict/symbolSpec";
import { attachSmtDivergences } from "../src/lib/intelligence/smtEngine";
import { crtStrategy } from "../src/lib/strategies/crt/crt.strategy";
import { htfCandles, readCrtCycle, type HtfCrtTimeframe } from "../src/lib/strategies/crt/htfCrt";
import { alertableReadySignals, scanContexts } from "../src/lib/runtime/scanRuntime";
import { defaultRules } from "../src/lib/userRules/defaultRules";

const args = process.argv.slice(2);
const option = (name: string) => { const index = args.indexOf(`--${name}`); return index >= 0 ? args[index + 1] : undefined; };
const wantedRaw = (option("symbols") ?? "SOLUSD").split(",").map((item) => item.trim().toUpperCase());
// "ALL" = every tradeable symbol (2026-12-10 key-level audit across all pairs).
const wanted: string[] = wantedRaw.includes("ALL") ? [...MARKET_SYMBOLS] : wantedRaw;
const days = Number(option("days") ?? 4);
const M15 = 15 * 60 * 1000;
const iso = (time: number) => new Date(time).toISOString().slice(0, 16).replace("T", " ");
const px = (value: number) => (Math.abs(value) >= 100 ? value.toFixed(2) : Math.abs(value) >= 1 ? value.toFixed(4) : value.toFixed(5));
const lines: string[] = [];
const out = (...text: string[]) => lines.push(...text);

function rangeCandles(context: MarketContext, rangeTf: string): Candle[] {
  if (rangeTf === "4h") return context.timeframes.h4;
  if (rangeTf === "1d") return context.timeframes.daily;
  if (rangeTf === "1w") return context.timeframes.weekly;
  return context.timeframes.monthly;
}
function confirmCandles(context: MarketContext, confirmTf: string): Candle[] {
  if (confirmTf === "15m") return context.timeframes.m15;
  if (confirmTf === "1h") return context.timeframes.h1;
  if (confirmTf === "4h") return context.timeframes.h4;
  return context.timeframes.daily;
}

function anatomy(signal: TradingSignal, context: MarketContext, scanTime: number) {
  const anchor = signal.crtAnchor!;
  const htf = rangeCandles(context, anchor.rangeTf);
  const c1 = htf.map((candle, index) => ({ candle, index }))
    .filter(({ candle }) => Math.abs(candle.high - anchor.rangeHigh) < 1e-9 && Math.abs(candle.low - anchor.rangeLow) < 1e-9).at(-1)?.index ?? -1;
  out(`### ${signal.symbol} ${signal.direction.toUpperCase()} · ${anchor.rangeTf} → ${anchor.confirmTf} · READY ${iso(scanTime)} UTC · grade ${signal.grade}`, "");
  out(`Range (C1): high ${px(anchor.rangeHigh)} / low ${px(anchor.rangeLow)} · EQ ${px((anchor.rangeHigh + anchor.rangeLow) / 2)} · raidClosed ${anchor.raidClosed}`, "");
  out(`Plan: giriş ${px(signal.plan.entry)} · stop ${px(signal.plan.stopLoss)} · hedefler ${signal.plan.targets.map(px).join(" / ")} · RR ${signal.plan.rr.toFixed(2)}`, "");
  out("", `${anchor.rangeTf} mumları (C1 işaretli; ✓ = kapanmış):`, "", "| # | Açılış UTC | O | H | L | C | Not |", "|---|---|---|---|---|---|---|");
  const from = Math.max(0, (c1 >= 0 ? c1 : htf.length - 6) - 3);
  htf.slice(from).forEach((candle, offset) => {
    const index = from + offset;
    const notes: string[] = [];
    if (index === c1) notes.push("**C1**");
    if (c1 >= 0 && index > c1) {
      if (candle.high > anchor.rangeHigh) notes.push(`High aldı (+${px(candle.high - anchor.rangeHigh)})`);
      if (candle.low < anchor.rangeLow) notes.push(`Low aldı (−${px(anchor.rangeLow - candle.low)})`);
      if (candle.close > anchor.rangeHigh || candle.close < anchor.rangeLow) notes.push("DIŞARIDA kapandı");
    }
    const body = Math.abs(candle.close - candle.open) / Math.max(candle.high - candle.low, 1e-12);
    notes.push(`gövde ${Math.round(body * 100)}%`);
    out(`| ${index - (c1 >= 0 ? c1 : 0)} | ${iso(candle.time)} ${candle.closed === false ? "(oluşuyor)" : "✓"} | ${px(candle.open)} | ${px(candle.high)} | ${px(candle.low)} | ${px(candle.close)} | ${notes.join(", ")} |`);
  });
  if (c1 < 0) out("", "**C1 bulunamadı: range high/low hiçbir mumla eşleşmiyor.**");
  const ltf = confirmCandles(context, anchor.confirmTf).slice(-24);
  out("", `Son 24 ${anchor.confirmTf} mumu:`, "", "| Açılış UTC | O | H | L | C |", "|---|---|---|---|---|");
  ltf.forEach((candle) => out(`| ${iso(candle.time)} | ${px(candle.open)} | ${px(candle.high)} | ${px(candle.low)} | ${px(candle.close)} |`));
  out("", "Motorun kanıtı:", "");
  for (const item of signal.evidence) out(`- [${item.status}] ${item.label}: ${item.detail}${item.time ? ` (${item.timeframe ?? ""} ${iso(item.time)})` : ""}`);
  for (const warning of signal.governance.warnings) out(`- uyarı: ${warning}`);
  out("");
}

async function main() {
  const base = process.env.CLOUD_SCAN_URL?.replace(/\/+$/, "");
  out("# Alarm incelemesi", "");
  if (base) {
    try {
      const response = await fetch(`${base}/api/live-alerts`);
      const body = await response.json() as { alerts?: Array<Record<string, unknown>> };
      const alerts = (body.alerts ?? []).slice(0, 15) /* newest first */;
      out(`## Sitenin alarm geçmişi (${alerts.length} kayıt; Render yeniden başlayınca sıfırlanır)`, "", "| Gönderim UTC | Sembol | Yön | Tür | TF | Giriş | Stop | Hedefler | RR |", "|---|---|---|---|---|---|---|---|---|");
      for (const alert of alerts) {
        const targets = (alert.targets as number[] | undefined) ?? [];
        out(`| ${iso(Number(alert.sentAt))} | ${alert.symbol} | ${alert.direction} | ${alert.alertKind} | ${alert.rangeTf ?? "-"}→${alert.confirmTf ?? "-"} | ${px(Number(alert.entry))} | ${px(Number(alert.stopLoss))} | ${targets.map(px).join(" / ")} | ${Number(alert.rr).toFixed(2)} |`);
      }
      out("");
    } catch (error) {
      out(`Alarm geçmişi okunamadı: ${error instanceof Error ? error.message : String(error)}`, "");
    }
  }
  const symbols = YAHOO_SYMBOLS.map((item) => item.symbol);
  const markets = [];
  for (let index = 0; index < symbols.length; index += 4) {
    const batch = await loadYahooMarketBatch(symbols.slice(index, index + 4), { baseUrl: "https://query2.finance.yahoo.com", fetcher: fetch, retryAttempts: 3 });
    markets.push(...batch.markets);
    if (batch.errors.length) out(`Veri hatası: ${batch.errors.join(" | ")}`, "");
  }
  const smtMarkets = (await loadYahooMarketBatch(YAHOO_SMT_SYMBOLS.map((item) => item.symbol), { baseUrl: "https://query2.finance.yahoo.com", fetcher: fetch, retryAttempts: 3 })).markets;
  const end = Math.max(...markets.map((market) => market.timeframes.m15.at(-1)?.time ?? 0)) + M15;
  const settings = { ...crtStrategy.defaultSettings, anchor4h: "off" };
  const seen = new Set<string>();
  const cycles = new Map<string, { symbol: string; rangeTf: string; direction: string; c3: number; high: number; low: number; first: number; formed: boolean; formedFrom?: number; formedTo?: number; ready: boolean; stages: Set<string>; blockers: string[] }>();
  out(`## Motor tekrar oynatması: ${wanted.join(", ")} · son ${days} gün · her 15 dk`, "");
  for (let time = end - days * 24 * 60 * 60 * 1000; time <= end; time += M15) {
    const contexts = attachSmtDivergences(markets
      .map((market) => ({ market, timeframes: __runtimeReplayInternals.timeframesAt(market, time) }))
      .filter(({ timeframes }) => timeframes.m15.length >= 80 && timeframes.h1.length >= 30 && timeframes.h4.length >= 12 && timeframes.daily.length >= 20 && timeframes.weekly.length >= 3)
      .map(({ market, timeframes }) => buildMarketContext(market.symbol, timeframes)),
    smtMarkets.map((market) => ({ symbol: market.symbol, timeframes: __runtimeReplayInternals.timeframesAt(market, time) })));
    for (const context of contexts.filter((item) => wanted.includes(item.symbol))) {
      for (const signal of crtStrategy.scan({ context, settings }).signals) {
        // Every CRT the engine saw with C2 closed back inside (2026-12-20: the daily check marked raw
        // CRTs "missed" without the engine's reason): first sighting, then whether it ever became a
        // "CRT oluştu" heads-up or READY, and the blockers at the first sighting.
        const a = signal.crtAnchor;
        if (a?.raidActive && a.raidClosed && typeof a.candle3Start === "number") {
          const cycleKey = `${signal.symbol}|${a.rangeTf}|${signal.direction}|${a.candle3Start}`;
          const row = cycles.get(cycleKey) ?? { symbol: signal.symbol, rangeTf: a.rangeTf, direction: signal.direction, c3: a.candle3Start, high: a.rangeHigh, low: a.rangeLow, first: time, formed: false, ready: false, stages: new Set<string>(), blockers: signal.governance.blockers.slice(0, 3) };
          row.formed ||= Boolean(a.crtFormed);
          if (a.crtFormed) { row.formedFrom ??= time; row.formedTo = time; }
          row.ready ||= signal.stage === "ready";
          row.stages.add(signal.stage);
          cycles.set(cycleKey, row);
        }
        if (signal.stage !== "ready" || !signal.crtAnchor) continue;
        const key = `${signal.symbol}|${signal.crtAnchor.rangeTf}|${signal.direction}|${signal.crtAnchor.rangeHigh}|${signal.crtAnchor.rangeLow}`;
        if (seen.has(key)) continue;
        seen.add(key);
        anatomy(signal, context, time);
      }
    }
  }
  if (!seen.size) out("Bu pencerede READY yok.");
  out("", `## Motorun gördüğü CRT'ler (C2 range içinde kapandı) · son ${days} gün`, "", "| Sembol | TF | Yön | C3 açılışı (UTC) | C1 high / low | CRT oluştu? | READY? | Aşamalar | İlk görüldüğünde engeller |", "|---|---|---|---|---|---|---|---|---|");
  for (const row of [...cycles.values()].sort((x, y) => x.symbol.localeCompare(y.symbol) || x.c3 - y.c3)) {
    out(`| ${row.symbol} | ${row.rangeTf} | ${row.direction} | ${new Date(row.c3).toISOString().slice(0, 16).replace("T", " ")} | ${row.high} / ${row.low} | ${row.formed && row.formedFrom && row.formedTo ? `evet (${iso(row.formedFrom)} → ${iso(row.formedTo)})` : "hayır"} | ${row.ready ? "evet" : "hayır"} | ${[...row.stages].join(", ")} | ${row.blockers.map((item) => item.slice(0, 110)).join(" · ") || "—"} |`);
  }
  if (!cycles.size) out("Bu pencerede motor C2'si içeride kapanmış CRT görmedi.");
  // Current state (2026-12-07): what the engine says NOW for each symbol — stage, entry, the first
  // blockers and the outcome — so "why is X not READY / not alerted" is answered from the same data.
  out("", "## Şu an motor ne diyor (son tarama)", "", "| Sembol | Anchor | Yön | Aşama | Giriş | Sonuç | İlk engeller |", "|---|---|---|---|---|---|---|");
  const lastContexts = attachSmtDivergences(markets
    .map((market) => ({ market, timeframes: __runtimeReplayInternals.timeframesAt(market, end) }))
    .map(({ market, timeframes }) => buildMarketContext(market.symbol, timeframes)),
  smtMarkets.map((market) => ({ symbol: market.symbol, timeframes: __runtimeReplayInternals.timeframesAt(market, end) })));
  for (const context of lastContexts.filter((item) => wanted.includes(item.symbol))) {
    for (const signal of crtStrategy.scan({ context, settings }).signals) {
      if (!signal.crtAnchor) continue;
      const blockers = signal.governance.blockers.slice(0, 3).map((item) => item.replace(/\|/g, "/").slice(0, 110)).join(" · ") || "—";
      out(`| ${signal.symbol} | ${signal.crtAnchor.rangeTf}→${signal.crtAnchor.confirmTf} | ${signal.direction} | ${signal.stage} | ${px(signal.plan.entry)} (${signal.plan.entryStatus}) | ${signal.outcome?.status ?? "-"}: ${(signal.outcome?.summary ?? "").replace(/\|/g, "/").slice(0, 90)} | ${blockers} |`);
    }
  }
  // CRT cell scan (2026-12-16, owner: "the daily check must catch every CRT I see"): every symbol ×
  // 1D/1W/1M read with the CHART's definition (readCrtCycle: last closed = C2, C1 up to 6 back, C3
  // forming and not spent) next to what the engine reads for that range TF. "FARKLI" = a live CRT on
  // the chart that the engine does not read the same way (missed or another C1/direction).
  out("", "## CRT hücre taraması (grafik tanımı ↔ motor)", "", "| Sembol | TF | Grafikte CRT | C1 high / low | Motor | Durum |", "|---|---|---|---|---|---|");
  let cellDiffs = 0;
  for (const context of lastContexts.filter((item) => wanted.includes(item.symbol))) {
    const signals = crtStrategy.scan({ context, settings }).signals;
    for (const tf of ["1d", "1w", "1M"] as HtfCrtTimeframe[]) {
      const read = readCrtCycle(htfCandles(context, tf));
      const engine = signals.find((signal) => signal.crtAnchor?.rangeTf === tf && signal.crtAnchor.raidActive);
      const chart = read.direction ? `${read.direction} (canlı)` : read.spent ? `tükendi (${read.spent === "target" ? "hedef alındı" : "C2 ucu aşıldı"})` : "yok";
      const engineText = engine ? `${engine.direction}, C1 ${px(engine.crtAnchor!.rangeHigh)} / ${px(engine.crtAnchor!.rangeLow)}, ${engine.stage}` : "raid yok";
      const same = engine && read.c1 && engine.direction === read.direction && Math.abs(engine.crtAnchor!.rangeHigh - read.c1.high) < 1e-9 && Math.abs(engine.crtAnchor!.rangeLow - read.c1.low) < 1e-9;
      const status = !read.direction ? "—" : same ? "aynı" : "FARKLI";
      if (status === "FARKLI") cellDiffs += 1;
      out(`| ${context.symbol} | ${tf} | ${chart} | ${read.c1 ? `${px(read.c1.high)} / ${px(read.c1.low)}` : "—"} | ${engineText} | ${status} |`);
    }
  }
  out("", cellDiffs ? `**${cellDiffs} canlı CRT motorda farklı okunuyor ya da hiç okunmuyor.** Nedeni için yukarıdaki "Şu an motor ne diyor" engellerine bak.` : "Grafikteki her canlı CRT motorda aynı okunuyor.");
  // Key-level audit (2026-12-10, owner: "check the other pairs, no more FVG key-level mistakes"): for
  // every CRT with a raid, the swept C1 level, the plain FVGs it sits in (range TF and every D/W/M
  // above), the nearest old D/W/M high/low, and the engine's verdict. "HATA" = inside an FVG but the
  // engine says no key level.
  out("", "## Key level denetimi (her CRT)", "", "| Sembol | Anchor | Yön | Süpürülen C1 ucu | İçinde olduğu FVG'ler | En yakın eski D/W/M ucu | Motor | Durum |", "|---|---|---|---|---|---|---|---|");
  for (const context of lastContexts.filter((item) => wanted.includes(item.symbol))) {
    for (const signal of crtStrategy.scan({ context, settings }).signals) {
      const anchor = signal.crtAnchor;
      if (!anchor?.raidActive) continue;
      const swept = signal.direction === "short" ? anchor.rangeHigh : anchor.rangeLow;
      const tfs: Array<[string, Candle[]]> = anchor.rangeTf === "4h"
        ? [["4h", context.timeframes.h4], ["1d", context.timeframes.daily], ["1w", context.timeframes.weekly], ["1M", context.timeframes.monthly]]
        : anchor.rangeTf === "1d" ? [["1d", context.timeframes.daily], ["1w", context.timeframes.weekly], ["1M", context.timeframes.monthly]]
          : anchor.rangeTf === "1w" ? [["1w", context.timeframes.weekly], ["1M", context.timeframes.monthly]] : [["1M", context.timeframes.monthly]];
      const inside = tfs.flatMap(([label, candles]) => detectPlainFairValueGaps(candles)
        .filter((gap) => swept >= gap.low && swept <= gap.high)
        .map((gap) => `${label} ${px(gap.low)}–${px(gap.high)}`));
      const extremes = [["1d", context.timeframes.daily], ["1w", context.timeframes.weekly], ["1M", context.timeframes.monthly]] as const;
      let nearest = "";
      let nearestDist = Infinity;
      for (const [label, candles] of extremes) {
        for (const candle of candles.filter((item) => item.closed !== false).slice(-12, -1)) {
          for (const level of [candle.high, candle.low]) {
            const dist = Math.abs(level - swept) / Math.max(Math.abs(swept), 1e-9);
            if (dist > 0 && dist < nearestDist) { nearestDist = dist; nearest = `${label} ${px(level)} (%${(dist * 100).toFixed(2)})`; }
          }
        }
      }
      const noKey = signal.governance.blockers.some((item) => item.startsWith("Key level yok"));
      // Since 2026-12-12 (Romeo "Key levels that actually work") an FVG alone is NOT a key level, so an
      // FVG without a key level is expected, not an error.
      const status = inside.length && noKey ? "yalnız FVG (key level değil)" : "ok";
      out(`| ${signal.symbol} | ${anchor.rangeTf}→${anchor.confirmTf} | ${signal.direction} | ${px(swept)} | ${inside.join(", ") || "—"} | ${nearest || "—"} | ${noKey ? "key level YOK" : "key level var"} | ${status} |`);
    }
  }
  out("", "Not: 2026-12-12'den beri FVG tek başına key level değil (Romeo).");
  // The LIVE path, exactly as scripts/cloud-scan.ts runs it (full loader candles + Date.now() for the
  // stale-data check + scanContexts/alertableReadySignals): a READY above that is missing here explains
  // a "the engine says READY but no alert came" gap.
  const liveContexts = attachSmtDivergences(markets.map((market) => buildMarketContext(market.symbol, market.timeframes, Date.now())), smtMarkets);
  const liveResult = scanContexts(liveContexts, "crt", defaultRules);
  const alertable = alertableReadySignals(liveResult).filter((signal) => wanted.includes(signal.symbol));
  out("", "## Canlı tarama yolu (cloud-scan ile aynı)", "", `Telegram'a gidecek READY: ${alertable.length ? alertable.map((signal) => `${signal.symbol} ${signal.crtAnchor?.rangeTf} ${signal.direction}`).join(", ") : "yok"}`, "", "| Sembol | Anchor | Liste | Aşama | Veri güveni | İlk engeller |", "|---|---|---|---|---|---|");
  for (const [list, signals] of [["görünür", liveResult.signals], ["gizli", liveResult.hiddenSignals], ["pasif", liveResult.inactiveSignals]] as const) {
    for (const signal of signals.filter((item) => wanted.includes(item.symbol) && item.crtAnchor)) {
      const context = liveContexts.find((item) => item.symbol === signal.symbol);
      const blockers = signal.governance.blockers.slice(0, 3).map((item) => item.replace(/\|/g, "/").slice(0, 110)).join(" · ") || "—";
      out(`| ${signal.symbol} | ${signal.crtAnchor!.rangeTf}→${signal.crtAnchor!.confirmTf} | ${list} | ${signal.stage} | ${context?.dataConfidence.score ?? "?"}${context?.dataConfidence.stale ? " (ESKİ)" : ""} | ${blockers} |`);
    }
  }
  // Weekly / daily candles of both paths side by side (2026-12-07: the live path lost the NAS100 weekly CRT).
  for (const market of markets.filter((item) => wanted.includes(item.symbol))) {
    const replayTf = __runtimeReplayInternals.timeframesAt(market, end);
    const row = (candle: Candle) => `${iso(candle.time)} O ${px(candle.open)} H ${px(candle.high)} L ${px(candle.low)} C ${px(candle.close)} closed=${String(candle.closed)}`;
    out("", `### ${market.symbol} mumları: canlı yükleyici vs replay`, "");
    for (const [label, live, replay] of [["1w", market.timeframes.weekly, replayTf.weekly], ["1d", market.timeframes.daily, replayTf.daily], ["4h", market.timeframes.h4, replayTf.h4]] as const) {
      out(`**${label} canlı** (${live.length} mum):`, ...live.slice(-4).map((candle) => `- ${row(candle)}`), `**${label} replay** (${replay.length} mum):`, ...replay.slice(-4).map((candle) => `- ${row(candle)}`), "");
    }
    // FVGs (2026-12-10, owner: "why is the FVG not a key level"): every raw 3-candle gap in the last
    // 40 candles of each TF, and whether the engine's detector (displacement filter) keeps it.
    out(`### ${market.symbol} FVG'ler (son 40 mum; "motor" = dedektör tutuyor mu)`, "");
    for (const [label, candles] of [["1M", market.timeframes.monthly], ["1w", market.timeframes.weekly], ["1d", market.timeframes.daily], ["4h", market.timeframes.h4]] as const) {
      const kept = detectFairValueGaps(candles);
      const raw: string[] = [];
      for (let index = Math.max(2, candles.length - 40); index < candles.length; index += 1) {
        const left = candles[index - 2];
        const right = candles[index];
        const gap = right.low > left.high ? { low: left.high, high: right.low, side: "bull" } : right.high < left.low ? { low: right.high, high: left.low, side: "bear" } : undefined;
        if (!gap) continue;
        const engine = kept.some((item) => Math.abs(item.low - gap.low) < 1e-9 && Math.abs(item.high - gap.high) < 1e-9);
        raw.push(`- ${label} ${iso(candles[index - 1].time)} ${gap.side} ${px(gap.low)}–${px(gap.high)} motor=${engine ? "evet" : "HAYIR"}`);
      }
      out(...(raw.length ? raw : [`- ${label}: yok`]));
    }
    out("", `**1d son 15 mum:**`, ...market.timeframes.daily.slice(-15).map((candle) => `- ${row(candle)}`), "");
  }
  const report = lines.join("\n");
  console.log(report);
  if (option("out")) writeFileSync(option("out")!, report);
}

void main();
