import type { TradingSignal } from "../ict/types";
import { formatPrice, formatR } from "../ict/format";
import { selectedSignalAnnotations } from "../charts/selectedSignal";
import { buildStructureAudit } from "../signals/structureAudit";
import { closeConfirmationRequirement } from "../signals/waitingGuidance";
import { commentaryStage, exitManagementLine, tradeCommentaryViolation } from "./commentaryGuard";

export type GeminiTradeCommentaryPayload = {
  id: string;
  symbol: string;
  direction: string;
  stage: string;
  grade: string;
  score: number;
  entry: number;
  stopLoss: number;
  targets: number[];
  rr: number;
  grossRR: number;
  entryModel: {
    source: string;
    status: string;
    retested: boolean;
    cisdConfirmed: boolean;
    fairValueGap?: {
      source: string;
      direction: string;
      low: number;
      high: number;
      midpoint: number;
      mitigated: boolean;
    };
  };
  context: {
    monthlyBias: string;
    weeklyBias: string;
    dailyBias: string;
    h4Bias: string;
    h1Bias: string;
    crtBias: string;
    dol: number;
    premiumDiscount: string;
    session: string;
    dataFeed: string;
  };
  checklist: Array<{
    label: string;
    status: string;
    explanation: string;
  }>;
  warnings: string[];
  invalidation: string[];
  evidence: Array<{
    label: string;
    status: string;
    detail: string;
  }>;
  structureAudit: {
    verdict: string;
    headline: string;
    decision: string;
    items: Array<{
      label: string;
      status: string;
      detail: string;
    }>;
    simpleFacts: string[];
  };
  chart: {
    timeframe: "15m" | "5m";
    lastPrice: number;
    decisionLine: string;
    waitingFor: string[];
    keyLevels: Array<{
      label: string;
      price?: number;
      zone?: [number, number];
      reason: string;
    }>;
    annotations: {
      sweep?: {
        side: string;
        level: number;
        candleIndex: number;
        reclaimed: boolean;
      };
      mss?: {
        direction: string;
        level: number;
        candleIndex: number;
      };
      displacement?: {
        direction: string;
        candleIndex: number;
        bodyRatio: number;
        rangeAtr: number;
      };
      fairValueGap?: {
        source: string;
        direction: string;
        low: number;
        high: number;
        midpoint: number;
        mitigated: boolean;
        candleIndex: number;
      };
      smt?: {
        partner: string;
        side: string;
        note: string;
      };
    };
    recentCandles: Array<{
      index: number;
      time: number;
      open: number;
      high: number;
      low: number;
      close: number;
      role?: string;
    }>;
  };
};

export type GeminiTradeCommentaryResponse = {
  status: "ready" | "fallback" | "disabled" | "error";
  commentary?: string;
  model?: string;
  reason?: string;
  error?: string;
};

function localTradeCommentary(signal: TradingSignal, reason?: string): GeminiTradeCommentaryResponse {
  // CRT mentor fallback: walk the core sequence (range -> manipulation -> ChoCH -> plan) and
  // speak to the first missing step with concrete levels. Each line carries different content;
  // Karar is the verdict, Neden the chart evidence, Beklenen the next concrete step.
  const audit = buildStructureAudit(signal);
  const plan = signal.plan;
  const closeReq = closeConfirmationRequirement(signal);
  const range = signal.context.crt.activeRange;
  const evidenceStatus = (id: string) => signal.evidence.find((item) => item.id === id)?.status;
  const geometryBroken = signal.direction === "short" ? plan.stopLoss <= plan.entry : plan.stopLoss >= plan.entry;
  const riskLine = `Risk: ${formatR(plan.rr)} · SL ${formatPrice(plan.stopLoss)} · EQ ${formatPrice(plan.targets[0])} · DOL ${formatPrice(plan.targets[1] ?? plan.targets[0])}.`;

  let karar: string;
  let neden: string;
  let beklenen: string;
  if (signal.stage === "invalidated") {
    karar = "Karar: Setup geçersiz; stop görüldü.";
    neden = `Neden: ${formatPrice(plan.stopLoss)} invalidation seviyesi çalıştı; manipulation senaryosu bozuldu.`;
    beklenen = "Beklenen: Bu modelden uzak dur; yeni range mumu ve yeni manipulation sweep bekle.";
  } else if (signal.stage === "missed" && signal.outcome.status === "open") {
    // Filled trade still running after its entry window: not missed for whoever took it.
    karar = "Karar: İşlem açık; yeni giriş yok, mevcut pozisyonu yönet.";
    neden = signal.crtAnchor?.exitWarning
      ? `Neden: ${signal.crtAnchor.exitWarning}`
      : "Neden: Entry doldu ve plan hâlâ geçerli; giriş penceresi kapandığı için yeni emir açılmaz.";
    beklenen = exitManagementLine(formatPrice(plan.entry), formatPrice(plan.targets[0]), formatPrice(plan.targets[1] ?? plan.targets[0]));
  } else if (signal.stage === "missed") {
    karar = "Karar: Kovalama yok; trade kaçtı.";
    const eqConsumed = plan.planWarnings.find((warning) => warning.includes("%50/EQ"));
    const candle3Over = signal.governance.blockers.find((blocker) => blocker.startsWith("Candle 3 ("));
    neden = candle3Over
      ? `Neden: ${candle3Over}`
      : eqConsumed
      ? `Neden: ${eqConsumed}`
      : "Neden: Fiyat planlanan giriş alanını bırakıp dağılıma başladı; geç girişin RR'ı kalmadı.";
    beklenen = "Beklenen: Sonraki HTF mumunda yeni CRT dizilimi (range → sweep → ChoCH) bekle.";
  } else if (geometryBroken) {
    karar = signal.stage === "watch" ? "Karar: Bekle; plan geometrisi bozuk, trade edilmez." : "Karar: Trade edilmez; plan geometrisi bozuk.";
    neden = `Neden: Stop ${formatPrice(plan.stopLoss)}, entry ${formatPrice(plan.entry)} seviyesinin yanlış tarafında duruyor.`;
    beklenen = "Beklenen: Geçerli manipulation wick'i oluşup stop doğru tarafa oturana kadar sadece izle.";
  } else if (evidenceStatus("manipulation") === "fail") {
    const extreme = signal.direction === "short" ? `range high ${formatPrice(range.high)}` : `range low ${formatPrice(range.low)}`;
    karar = "Karar: Bekle; manipulation yok.";
    neden = `Neden: CRT ${extreme} henüz süpürülmedi; likidite alınmadan distribution başlamaz.`;
    beklenen = `Beklenen: ${extreme} wick ile alınsın ve C2 mumu range içinde kapansın (sadece Candle 3 işlenir); sonra confirmation timeframe ChoCH kapanışı aranır.`;
  } else if (evidenceStatus("choch") === "fail" || (closeReq && plan.entryStatus !== "confirmed")) {
    karar = "Karar: Bekle; karakter değişimi onayı eksik.";
    neden = "Neden: Sweep tamam ama ChoCH/Just kapanışı yok; şimdilik bu sadece likidite avı.";
    beklenen = closeReq
      ? `Beklenen: ${closeReq.timeframe} mum ${formatPrice(closeReq.level)} ${closeReq.side === "above" ? "üstünde" : "altında"} kapansın.`
      : "Beklenen: LTF kapanışın manipulation başlangıç seviyesini kırması gerekiyor.";
  } else if (plan.entryStatus === "confirmed" && (signal.stage === "watch" || signal.stage === "ready")) {
    karar = signal.stage === "ready"
      ? "Karar: Plan hazır; disiplinle uygula."
      : "Karar: Bekle; onay geldi ama plan henüz uygun değil.";
    neden = `Neden: ${audit.decision}`;
    beklenen = signal.stage === "ready"
      ? exitManagementLine(formatPrice(plan.entry), formatPrice(plan.targets[0]), formatPrice(plan.targets[1] ?? plan.targets[0]))
      : `Beklenen: ${signal.governance.blockers[0] ?? "RR ve plan geometrisi uygun hale gelsin."}`;
  } else {
    karar = signal.stage === "watch" ? `Karar: Bekle; ${audit.headline}` : `Karar: ${audit.headline}`;
    neden = `Neden: ${audit.decision}`;
    beklenen = `Beklenen: ${signal.governance.blockers[0] ?? "CRT sırasının tamamlanmasını bekle."}`;
  }

  return {
    status: "fallback",
    commentary: [karar, neden, beklenen, riskLine].join("\n"),
    model: "local-fallback",
    reason
  };
}

function executionCandles(signal: TradingSignal) {
  return signal.context.timeframes.m15.length ? signal.context.timeframes.m15 : signal.context.timeframes.m5;
}

function candleRole(signal: TradingSignal, index: number): string | undefined {
  const annotations = selectedSignalAnnotations(signal);
  const roles = [
    annotations.sweep?.candleIndex === index ? "liquidity sweep / reclaim referansı" : undefined,
    annotations.displacement?.candleIndex === index ? "displacement candle" : undefined,
    annotations.marketStructureShift?.candleIndex === index ? "ChoCH/Just referansı" : undefined,
    annotations.fairValueGap?.candleIndex === index ? "planlı POI/FVG candle" : undefined,
    annotations.smtDivergence?.candleIndex === index ? "SMT divergence candle" : undefined
  ].filter((item): item is string => Boolean(item));
  return roles.length ? roles.join(", ") : undefined;
}

function buildDecisionLine(signal: TradingSignal): string {
  const closeRequirement = closeConfirmationRequirement(signal);
  if (signal.stage === "invalidated") return "Bu setup artık işlem adayı değil; stop/invalidation görülmüş.";
  if (signal.stage === "missed") return "Trade kovalanmaz; entry/hedef kaçmış, yeni model beklenir.";
  if (signal.governance.status === "block") return signal.governance.blockers[0] ?? "Governance blok var.";
  if (closeRequirement) {
    return `${closeRequirement.timeframe} mum ${formatPrice(closeRequirement.level)} ${closeRequirement.side === "above" ? "üstünde" : "altında"} kapanmalı; referans ${closeRequirement.reference}.`;
  }
  if (signal.stage === "ready") {
    return `READY plan: entry ${formatPrice(signal.plan.entry)}, stop ${formatPrice(signal.plan.stopLoss)}, EQ ${formatPrice(signal.plan.targets[0] ?? signal.plan.entry)}, DOL ${formatPrice(signal.plan.targets[1] ?? signal.plan.targets[0] ?? signal.plan.entry)}.`;
  }
  if (signal.plan.entryStatus === "pending") {
    return "ChoCH kapanışı henüz girişe dönüşmedi; yeni kapalı mum bekleniyor.";
  }
  return signal.plan.planWarnings[0] ?? "Setup izleniyor; READY olmadan işlem yok.";
}

function buildWaitingFor(signal: TradingSignal): string[] {
  const closeRequirement = closeConfirmationRequirement(signal);
  const waits = [
    closeRequirement ? `${closeRequirement.label} kapanış onayı bekleniyor: ${closeRequirement.reason}` : undefined,
    signal.context.eventRisk.level !== "clear" ? `Event/saat riski: ${signal.context.eventRisk.summary}` : undefined,
    signal.governance.status !== "allow" ? signal.governance.summary : undefined,
    ...signal.governance.blockers.slice(0, 3)
  ].filter((item): item is string => Boolean(item));
  return Array.from(new Set(waits)).slice(0, 6);
}

function buildChartMentorContext(signal: TradingSignal): GeminiTradeCommentaryPayload["chart"] {
  const candles = executionCandles(signal);
  const annotations = selectedSignalAnnotations(signal);
  const closeRequirement = closeConfirmationRequirement(signal);
  const recentStartIndex = Math.max(0, candles.length - 18);
  const recentCandles = candles.slice(-18).map((candle, offset) => {
    const index = recentStartIndex + offset;
    return {
      index,
      time: candle.time,
      open: candle.open,
      high: candle.high,
      low: candle.low,
      close: candle.close,
      role: candleRole(signal, index)
    };
  });
  const keyLevels: GeminiTradeCommentaryPayload["chart"]["keyLevels"] = [];
  keyLevels.push(
    { label: "ENTRY", price: signal.plan.entry, reason: `${signal.plan.entrySource}/${signal.plan.entryStatus}` },
    { label: "STOP", price: signal.plan.stopLoss, reason: `${signal.plan.stopSource} + buffer` },
    { label: "T1 EQ", price: signal.plan.targets[0], reason: "CRT 0.5: pozisyonun %50'si kâr alınır, kalan yarımın stop'u yerinde kalır" },
    { label: "T2 DOL", price: signal.plan.targets[1], reason: `kalan %50; ${signal.plan.targetSource}` },
    { label: "CRT HIGH", price: signal.context.crt.activeRange.high, reason: signal.context.crt.activeRange.source },
    { label: "CRT MID", price: signal.context.crt.activeRange.midpoint, reason: "CRT range 0.5" },
    { label: "CRT LOW", price: signal.context.crt.activeRange.low, reason: signal.context.crt.activeRange.source },
    { label: "DOL", price: signal.context.crt.selectedBias.drawLevel, reason: signal.context.crt.selectedBias.summary }
  );
  if (annotations.sweep) {
    keyLevels.push({ label: "SWEEP", price: annotations.sweep.level, reason: `${annotations.sweep.side}, reclaimed=${annotations.sweep.reclaimed}` });
  }
  if (annotations.marketStructureShift) {
    keyLevels.push({ label: "ChoCH / Just", price: annotations.marketStructureShift.level, reason: `${annotations.marketStructureShift.direction} structure shift` });
  }
  if (closeRequirement) {
    keyLevels.push({ label: "KAPANIŞ ONAYI", price: closeRequirement.level, reason: closeRequirement.reason });
  }
  if (annotations.fairValueGap) {
    keyLevels.push({
      label: signal.plan.entrySource === "ifvg-retest" ? "iFVG BOX" : signal.plan.entrySource === "fvg-retest" ? "FVG BOX" : "POI BOX",
      zone: [annotations.fairValueGap.low, annotations.fairValueGap.high],
      reason: `planlı POI, mitigated=${annotations.fairValueGap.mitigated}`
    });
  }

  return {
    timeframe: signal.context.timeframes.m15.length ? "15m" : "5m",
    lastPrice: candles[candles.length - 1]?.close ?? signal.plan.entry,
    decisionLine: buildDecisionLine(signal),
    waitingFor: buildWaitingFor(signal),
    keyLevels,
    annotations: {
      sweep: annotations.sweep ? {
        side: annotations.sweep.side,
        level: annotations.sweep.level,
        candleIndex: annotations.sweep.candleIndex,
        reclaimed: annotations.sweep.reclaimed
      } : undefined,
      mss: annotations.marketStructureShift ? {
        direction: annotations.marketStructureShift.direction,
        level: annotations.marketStructureShift.level,
        candleIndex: annotations.marketStructureShift.candleIndex
      } : undefined,
      displacement: annotations.displacement ? {
        direction: annotations.displacement.direction,
        candleIndex: annotations.displacement.candleIndex,
        bodyRatio: annotations.displacement.bodyRatio,
        rangeAtr: annotations.displacement.rangeAtr
      } : undefined,
      fairValueGap: annotations.fairValueGap ? {
        source: signal.plan.entrySource,
        direction: annotations.fairValueGap.direction,
        low: annotations.fairValueGap.low,
        high: annotations.fairValueGap.high,
        midpoint: annotations.fairValueGap.midpoint,
        mitigated: annotations.fairValueGap.mitigated,
        candleIndex: annotations.fairValueGap.candleIndex
      } : undefined,
      smt: annotations.smtDivergence ? {
        partner: annotations.smtDivergence.partner,
        side: annotations.smtDivergence.side,
        note: annotations.smtDivergence.note
      } : undefined
    },
    recentCandles
  };
}

export function buildGeminiTradeCommentaryPayload(signal: TradingSignal): GeminiTradeCommentaryPayload {
  const activeSession = signal.context.killzones.find((zone) => zone.active)?.name ?? "Outside";
  const planGap = signal.plan.entryModel.fairValueGap;
  const structureAudit = buildStructureAudit(signal);
  return {
    id: signal.id,
    symbol: signal.symbol,
    direction: signal.direction,
    stage: commentaryStage(signal.stage, signal.outcome.status),
    grade: signal.grade,
    score: signal.score,
    entry: signal.plan.entry,
    stopLoss: signal.plan.stopLoss,
    targets: signal.plan.targets.slice(0, 2),
    rr: signal.plan.rr,
    grossRR: signal.plan.grossRR,
    entryModel: {
      source: signal.plan.entrySource,
      status: signal.plan.entryStatus,
      retested: signal.plan.entryModel.retested,
      cisdConfirmed: signal.plan.entryModel.cisdConfirmed,
      fairValueGap: planGap
        ? {
            source: signal.plan.entrySource,
            direction: planGap.direction,
            low: planGap.low,
            high: planGap.high,
            midpoint: planGap.midpoint,
            mitigated: planGap.mitigated
          }
        : undefined
    },
    context: {
      monthlyBias: signal.context.bias.monthly,
      weeklyBias: signal.context.bias.weekly,
      dailyBias: signal.context.bias.daily,
      h4Bias: signal.context.bias.h4,
      h1Bias: signal.context.bias.h1,
      crtBias: signal.context.crt.selectedBias.kind,
      dol: signal.context.crt.selectedBias.drawLevel,
      premiumDiscount: signal.context.premiumDiscount.zone,
      session: activeSession,
      dataFeed: signal.context.dataFeed.source
    },
    checklist: signal.decisionSummary.checklist.slice(0, 10).map((item) => ({
      label: item.label,
      status: item.status,
      explanation: item.explanation
    })),
    warnings: Array.from(new Set([
      // Open trade with a cancelled DOL (opposing SMT + MSS) leads the list so the AI addresses it.
      ...(signal.crtAnchor?.exitWarning ? [signal.crtAnchor.exitWarning] : []),
      ...signal.decisionSummary.warnings,
      ...signal.plan.planWarnings,
      ...signal.riskWarnings
    ])).slice(0, 8),
    invalidation: signal.decisionSummary.invalidation.slice(0, 3),
    evidence: signal.evidence.slice(0, 10).map((item) => ({
      label: item.label,
      status: item.status,
      detail: item.detail
    })),
    structureAudit,
    chart: buildChartMentorContext(signal)
  };
}

// Cache real Gemini commentary per signal id so re-selecting a signal does not re-spend the
// (easily exhausted) free-tier quota. Local fallbacks are not cached — a later live call can win.
const commentaryCache = new Map<string, GeminiTradeCommentaryResponse>();
const commentaryInFlight = new Map<string, Promise<GeminiTradeCommentaryResponse>>();

export async function fetchGeminiTradeCommentary(signal: TradingSignal): Promise<GeminiTradeCommentaryResponse> {
  const key = `${signal.id}:${signal.score}:${signal.stage}`;
  const cached = commentaryCache.get(key);
  if (cached) return cached;
  const pending = commentaryInFlight.get(key);
  if (pending) return pending;
  const run = (async (): Promise<GeminiTradeCommentaryResponse> => {
  try {
    const payload = buildGeminiTradeCommentaryPayload(signal);
    const response = await fetch("/api/gemini/trade-commentary", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload)
    });
    const result = await response.json().catch(() => ({
      status: "error",
      error: "Gemini yorumu okunamadı."
    })) as GeminiTradeCommentaryResponse;
    if (result.status === "error") {
      return localTradeCommentary(signal, result.error ?? result.reason);
    }
    if (result.status === "ready") {
      const violation = tradeCommentaryViolation(result.commentary ?? "", commentaryStage(signal.stage, signal.outcome.status));
      if (violation) return localTradeCommentary(signal, violation);
      commentaryCache.set(key, result);
    }
    return result;
  } catch (error) {
    return localTradeCommentary(signal, error instanceof Error ? error.message : String(error));
  } finally {
    commentaryInFlight.delete(key);
  }
  })();
  commentaryInFlight.set(key, run);
  return run;
}
