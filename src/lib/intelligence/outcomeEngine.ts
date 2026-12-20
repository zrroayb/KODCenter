import type { Candle, MarketContext, SignalActionWindow, SignalOutcome, TradeDirection, TradePlan } from "../ict/types";
import { executableHigh, executableLow } from "../data/bidAsk";
import { completedCandles } from "../ict/candles";

function executionCandles(context: MarketContext): Candle[] {
  return context.timeframes.m15.length ? context.timeframes.m15 : context.timeframes.m5;
}

function priceTouched(candle: Candle, level: number): boolean {
  return candle.low <= level && candle.high >= level;
}

function rAtPrice(direction: TradeDirection, entry: number, risk: number, price: number): number {
  if (risk <= 0) return 0;
  return direction === "short" ? (entry - price) / risk : (price - entry) / risk;
}

export function evaluateSignalOutcome(context: MarketContext, direction: TradeDirection, plan: TradePlan, setupStartIndex: number): SignalOutcome {
  // Closed candles only (live == replay): a forming candle's wick is not an outcome yet.
  const candles = completedCandles(executionCandles(context));
  const tracked = candles.slice(Math.max(0, Math.min(setupStartIndex, candles.length - 1)));
  const risk = Math.max(plan.riskDistance, 0.000001);
  const entryIndex = tracked.findIndex((candle) => priceTouched(candle, plan.entry));
  if (entryIndex < 0) {
    const latest = tracked[tracked.length - 1];
    const distanceR = latest ? Math.abs(rAtPrice(direction, plan.entry, risk, latest.close)) : 0;
    return {
      status: distanceR > 0.8 ? "missed" : "not-triggered",
      entryTouched: false,
      maxFavorableR: 0,
      maxAdverseR: 0,
      candlesTracked: tracked.length,
      summary: distanceR > 0.8 ? "Fiyat entry alanından uzaklaşmış; kovalamamak gerekir." : "Entry alanı henüz tetiklenmedi."
    };
  }

  let maxFavorableR = Number.NEGATIVE_INFINITY;
  let maxAdverseR = Number.POSITIVE_INFINITY;
  let status: SignalOutcome["status"] = "open";
  let exitCandleIndex: number | undefined;
  const afterEntry = tracked.slice(entryIndex);

  // CRT exit model (CRT Secrets "always take profit at the 50%"; owner decision 2026-12-16 after the
  // long tests: no break-even): at EQ (targets[0], T1) half the position closes; the other half keeps
  // the ORIGINAL stop and runs to T2 (targets[1]). After EQ a stop ends the trade as "tp1" (T1 taken,
  // rest stopped: 0.5 × EQ R − 0.5). Same rule as runtimeReplay ("eq-partial", the default).
  let t1Taken = false;
  for (let index = 0; index < afterEntry.length; index += 1) {
    const candle = afterEntry[index];
    const highR = rAtPrice(direction, plan.entry, risk, executableHigh(candle, direction === "short" ? "buy" : "sell"));
    const lowR = rAtPrice(direction, plan.entry, risk, executableLow(candle, direction === "short" ? "buy" : "sell"));
    maxFavorableR = Math.max(maxFavorableR, highR, lowR);
    maxAdverseR = Math.min(maxAdverseR, highR, lowR);

    const effectiveStop = plan.stopLoss;
    const stopHit = direction === "short"
      ? executableHigh(candle, "buy") >= effectiveStop
      : executableLow(candle, "sell") <= effectiveStop;
    const tp2Hit = typeof plan.targets[1] === "number" && (direction === "short"
      ? executableLow(candle, "buy") <= plan.targets[1]
      : executableHigh(candle, "sell") >= plan.targets[1]);
    const eqTouched = typeof plan.targets[0] === "number" && (direction === "short"
      ? executableLow(candle, "buy") <= plan.targets[0]
      : executableHigh(candle, "sell") >= plan.targets[0]);

    if (stopHit) {
      status = t1Taken ? "tp1" : "stopped";
      exitCandleIndex = setupStartIndex + entryIndex + index;
      break;
    }
    if (tp2Hit) {
      status = "tp2";
      exitCandleIndex = setupStartIndex + entryIndex + index;
      break;
    }
    // EQ reached: T1 — half closes, the rest keeps the original stop and runs to T2.
    if (eqTouched) t1Taken = true;
  }

  const entryCandleIndex = setupStartIndex + entryIndex;
  const safeMaxFavorable = Number.isFinite(maxFavorableR) ? maxFavorableR : 0;
  const safeMaxAdverse = Number.isFinite(maxAdverseR) ? maxAdverseR : 0;
  return {
    status,
    entryTouched: true,
    entryCandleIndex,
    exitCandleIndex,
    maxFavorableR: Math.max(0, safeMaxFavorable),
    maxAdverseR: Math.min(0, safeMaxAdverse),
    candlesTracked: afterEntry.length,
    t1Taken,
    summary: status === "open"
      ? t1Taken
        ? `T1 alındı: EQ'da %50 kâr, kalan yarım orijinal stopla T2'ye koşuyor; max ${Math.max(0, safeMaxFavorable).toFixed(2)}R.`
        : `Entry tetiklendi; max ${Math.max(0, safeMaxFavorable).toFixed(2)}R, adverse ${Math.min(0, safeMaxAdverse).toFixed(2)}R.`
      : status === "stopped"
        ? "Entry sonrası stop/invalidation görüldü."
        : status === "tp1"
          ? "T1: EQ'da %50 kâr alındı; kalan yarım T2 öncesi orijinal stopta kapandı."
          : status === "tp2"
            ? "T1 EQ'da %50 + T2 DOL'da kalan yarım: hedef görüldü."
            : "Entry sonrası EQ (T1) görüldü."
  };
}

export function buildActionWindow(context: MarketContext, plan: TradePlan, outcome: SignalOutcome, stage: string, windowCandles = 3): SignalActionWindow {
  if (stage === "invalidated" || stage === "missed" || outcome.status === "stopped" || outcome.status === "breakeven" || outcome.status === "tp1" || outcome.status === "tp2") {
    return { status: "inactive", candlesRemaining: 0, summary: "Setup artık aktif action window içinde değil." };
  }
  if (!outcome.entryTouched || plan.entryStatus !== "confirmed") {
    return { status: "waiting", candlesRemaining: windowCandles, summary: "Entry alanı ve kapanış onayı bekleniyor." };
  }
  const candles = executionCandles(context);
  const latestIndex = candles.length - 1;
  const elapsed = typeof outcome.entryCandleIndex === "number" ? Math.max(0, latestIndex - outcome.entryCandleIndex) : 0;
  const candlesRemaining = Math.max(0, windowCandles - elapsed);
  const validUntil = typeof outcome.entryCandleIndex === "number" ? candles[outcome.entryCandleIndex + windowCandles]?.time : undefined;
  return {
    status: candlesRemaining > 0 ? "valid" : "expired",
    candlesRemaining,
    validUntil,
    summary: candlesRemaining > 0
      ? `Action window açık: ${candlesRemaining} mum içinde kovalamadan yönet.`
      : "Action window bitti; yeni retest/setup bekle."
  };
}
