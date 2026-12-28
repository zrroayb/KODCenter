import { formatR } from "../ict/format";
import type { SignalStage, TradingSignal } from "../ict/types";
import { buildGeminiTradeCommentaryPayload, type GeminiTradeCommentaryPayload } from "../gemini/tradeCommentary";
import { correlationNote } from "../risk/portfolioRisk";
import { defaultAccountModel } from "../risk/accountModel";
import { GRADE_RISK_FACTOR } from "../risk/positionSizing";
import { signalSetupIdentity } from "../signals/setupIdentity";
import { playbookLabel } from "../strategies/playbookLabels";

// t1 = EQ reached: close half, rest keeps its stop; t2 = close the rest; rest-stop = T1 taken, the rest
// stopped; stop = stopped before T1.
export type TelegramManageStep = "t1" | "t2" | "rest-stop" | "stop";

export type TelegramReadyAlertPayload = {
  id: string;
  dedupeKey?: string;
  setupKey?: string;
  symbol: string;
  direction: string;
  grade: string;
  score: number;
  stage: "ready" | "watch";
  alertKind?: "ready" | "exit" | "crt" | "manage";
  // Trade management (alertKind "manage"): what to do now on a trade whose READY went out.
  manage?: TelegramManageStep;
  realizedR?: number;
  playbook?: string;
  strategyId?: string;
  createdAt: number;
  entry: number;
  stopLoss: number;
  targets: number[];
  rr: number;
  grossRR: number;
  managementRR?: number;
  extensionRR?: number;
  reasons: string[];
  // Romeo entry path: "A" = Model #1 close inside Candle 3, "B" = retest + close.
  entryType?: "A" | "B";
  // Exit rule the alert was sent under: "eq-partial" (2026-12-16) = T1 half at EQ, rest keeps the stop;
  // "eq-partial-be" (2026-12-07) = T1 half at EQ + stop BE,
  // rest to DOL. Older alerts have no field = "dol-be" (all to DOL, BE at EQ).
  exitModel?: "eq-partial" | "eq-partial-be" | "dol-be";
  // When the entry filled (ms). A first send long after the fill is marked LATE in the caption.
  filledAt?: number;
  riskPct?: number;
  priority?: "high" | "normal" | "low";
  rangeTf?: string;
  confirmTf?: string;
  rangeHigh?: number;
  rangeLow?: number;
  raidClosed?: boolean;
  aiCommentary?: string;
  tradeContext?: GeminiTradeCommentaryPayload;
  charts?: Array<{ label?: string; dataUrl?: string }>;
};

export type TelegramAlertRecord = {
  dedupeKey: string;
  setupKey?: string;
  signalId: string;
  symbol: string;
  direction: string;
  strategyId?: string;
  grade: string;
  score: number;
  sentAt: number;
  createdAt: number;
  entry: number;
  stopLoss: number;
  targets: number[];
  rr: number;
  reasons: string[];
  alertKind: "ready" | "exit" | "crt" | "manage";
  manage?: TelegramManageStep;
  realizedR?: number;
  entryType?: "A" | "B";
  exitModel?: "eq-partial" | "eq-partial-be" | "dol-be";
  rangeTf?: string;
  confirmTf?: string;
  currentStage?: SignalStage;
  lastSeenAt?: number;
  // Scored by the alert ledger (scripts/alert-ledger.ts) with the exit rule the alert was sent under.
  result?: { status: "tp1" | "tp2" | "breakeven" | "stopped" | "open"; r: number; mfeR?: number; closedAt?: number };
};

function priceBucket(value: number | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "na";
  if (Math.abs(value) >= 1000) return value.toFixed(0);
  if (Math.abs(value) >= 10) return value.toFixed(2);
  return value.toFixed(5);
}

export function readyTelegramDedupeKey(signal: TradingSignal): string {
  // One READY alert per CRT cycle (2026-12-06): only Candle 3 of a given Candle 1 is traded, so the
  // C1 (range TF + its high/low) IS the setup. The old key mixed in evidence candle INDEXES, which
  // slide every new candle, and the stop/entry, which move a few ticks between scans — one SOL
  // setup went out four times in 80 minutes.
  // v6 (2026-12-20): keyed on Candle 3's open time, not the C1 high/low. Crypto loads Binance and
  // falls back to Yahoo when Binance fails; the same daily C1 had a few cents different high/low there
  // (SOLUSD 56.22/52.97 vs 56.10/53.00), the price key changed and one CRT went out twice in 2 hours.
  const anchor = signal.crtAnchor;
  if (anchor && typeof anchor.candle3Start === "number") {
    return ["ready-alert-v6", signal.strategyId, signal.symbol, signal.direction, anchor.rangeTf, `c3:${new Date(anchor.candle3Start).toISOString().slice(0, 16)}`].join("|");
  }
  return legacyReadyTelegramDedupeKey(signal);
}

// The v5 key (C1 high/low). Alerts sent before 2026-12-20 carry it; checked too, so they are not resent.
export function legacyReadyTelegramDedupeKey(signal: TradingSignal): string {
  const anchor = signal.crtAnchor;
  if (anchor) {
    return ["ready-alert-v5", signal.strategyId, signal.symbol, signal.direction, anchor.rangeTf, priceBucket(anchor.rangeHigh), priceBucket(anchor.rangeLow)].join("|");
  }
  const anchors = ["crt-range", "manipulation", "choch", "entry", "dol-target"].map((id) => {
    const evidence = signal.evidence.find((item) => item.id === id);
    return `${id}:${evidence?.time ?? evidence?.candleIndex ?? "na"}:${priceBucket(evidence?.price)}`;
  });
  return [
    "ready-alert-text-v4",
    signal.strategyId,
    signal.symbol,
    signal.direction,
    ...anchors,
    `sl:${priceBucket(signal.plan.stopLoss)}`,
    `eq:${priceBucket(signal.plan.targets[0])}`,
    `dol:${priceBucket(signal.plan.targets[1])}`
  ].join("|");
}

function crtReadyReasons(signal: TradingSignal): string[] {
  const passed = new Set(
    signal.decisionSummary.checklist
      .filter((item) => item.status === "pass")
      .map((item) => item.label)
  );
  const rangeLabel = signal.decisionSummary.checklist.find((item) => item.label.endsWith(" Range"))?.label;
  const reasons = [
    rangeLabel && passed.has(rangeLabel) ? `${rangeLabel} hazır` : "CRT range hazır",
    passed.has("Manipulation") ? "Manipulation: CRT high/low alındı" : null,
    passed.has("ChoCH / Just") ? "ChoCH/Just mum kapanışı var" : null,
    passed.has("Entry") ? "Giriş aktif" : null,
    passed.has("T2 DOL RR") ? "T1 EQ'da %50, T2 DOL'da %50" : null,
    `DOL net RR ${formatR(signal.plan.rr)} · T1 EQ ${formatR(signal.plan.extensionRR ?? 0)}`
  ].filter((item): item is string => Boolean(item));
  return Array.from(new Set(reasons)).slice(0, 6);
}

// Continuation, CRT'nin EQ/DOL/ChoCH şablonunu kullanamaz — kendi checklist'inden (HTF trend,
// kabullü breakout, pullback POI, retest, likidite hedefi) üretir.
function genericReadyReasons(signal: TradingSignal): string[] {
  const passed = signal.decisionSummary.checklist.filter((item) => item.status === "pass").map((item) => item.label);
  const reasons = [...passed, `net RR ${formatR(signal.plan.rr)}`];
  return Array.from(new Set(reasons)).slice(0, 6);
}

function entryTypeOf(signal: TradingSignal): "A" | "B" | undefined {
  const value = signal.evidence.find((item) => item.id === "entry")?.metadata?.entryModel;
  return value === "A" || value === "B" ? value : undefined;
}

function readyReasons(signal: TradingSignal): string[] {
  const reasons = signal.strategyId === "crt" ? crtReadyReasons(signal) : genericReadyReasons(signal);
  const correlation = correlationNote(signal);
  // The correlation line always makes it into the message (it changes the size to take).
  return correlation ? [...reasons.slice(0, 5), correlation] : reasons;
}

export function buildTelegramReadyAlertPayload(signal: TradingSignal): TelegramReadyAlertPayload {
  const riskPct = Number(
    (defaultAccountModel.riskPerTradePct * (GRADE_RISK_FACTOR[signal.grade] ?? 1)).toFixed(2)
  );
  const priority: "high" | "normal" | "low" = signal.grade === "A+" || signal.grade === "A"
    ? "high"
    : signal.grade === "B" ? "normal" : "low";

  return {
    id: signal.id,
    dedupeKey: readyTelegramDedupeKey(signal),
    setupKey: signalSetupIdentity(signal),
    symbol: signal.symbol,
    direction: signal.direction,
    grade: signal.grade,
    score: signal.score,
    stage: "ready",
    playbook: playbookLabel(signal.strategyId),
    strategyId: signal.strategyId,
    createdAt: signal.createdAt,
    entry: signal.plan.entry,
    stopLoss: signal.plan.stopLoss,
    targets: signal.plan.targets.slice(0, 2),
    rr: signal.plan.rr,
    grossRR: signal.plan.grossRR,
    managementRR: signal.plan.managementRR,
    extensionRR: signal.plan.extensionRR,
    reasons: readyReasons(signal),
    entryType: entryTypeOf(signal),
    filledAt: signal.evidence.find((item) => item.id === "entry")?.time,
    ...(signal.strategyId === "crt" || signal.crtAnchor ? { exitModel: "eq-partial" as const } : {}),
    riskPct,
    priority,
    tradeContext: buildGeminiTradeCommentaryPayload(signal)
  };
}

// Open-trade warning (CRT Secrets §4): opposing SMT + opposing MSS after the fill cancels the DOL
// target. One message per setup; KODCenter never closes the trade, it only tells the owner.
export function buildTelegramExitAlertPayload(signal: TradingSignal): TelegramReadyAlertPayload | undefined {
  const warning = signal.crtAnchor?.exitWarning;
  if (!warning || signal.outcome.status !== "open") return undefined;
  const ready = buildTelegramReadyAlertPayload(signal);
  return {
    ...ready,
    dedupeKey: `exit|${ready.dedupeKey}`,
    alertKind: "exit",
    rangeTf: signal.crtAnchor?.rangeTf,
    confirmTf: signal.crtAnchor?.confirmTf,
    reasons: [warning],
    tradeContext: undefined
  };
}

// "CRT formed" heads-up (owner, 2026-12-10): one per CRT cycle, sent when Candle 3 starts at a key
// level with the HTF direction. Not a trade: the READY alert (entry confirmed) still follows.
// Only before the entry: once filled the READY alert already covered this cycle (NAS100 1W, a
// heads-up went out 3 days after its READY, 2026-12-10).
export function buildTelegramCrtAlertPayload(signal: TradingSignal): TelegramReadyAlertPayload | undefined {
  const anchor = signal.crtAnchor;
  if (!anchor?.crtFormed || signal.stage === "missed") return undefined;
  // Too late only once a CONFIRMED entry filled. An unconfirmed plan's level is hypothetical: price
  // touching it silenced the ETHUSD and NAS100 weekly heads-ups on 2026-12-28.
  if (signal.outcome?.entryTouched && signal.plan.entryStatus === "confirmed") return undefined;
  const ready = buildTelegramReadyAlertPayload(signal);
  const side = signal.direction === "short" ? "tepesini" : "dibini";
  return {
    ...ready,
    dedupeKey: `crt|${ready.dedupeKey}`,
    alertKind: "crt",
    stage: "watch",
    rangeTf: anchor.rangeTf,
    confirmTf: anchor.confirmTf,
    reasons: [
      `${anchor.rangeTf.toUpperCase()} C2, C1'in ${side} süpürüp range içinde kapandı; Candle 3 başladı.`,
      "Sweep key level'da, HTF yönü aynı.",
      `${anchor.confirmTf.toUpperCase()} grafikte Model #1 ya da True MSS bekle; giriş C3 açılışının ${signal.direction === "short" ? "üstünden" : "altından"}.`
    ],
    tradeContext: undefined
  };
}

// Trade management (owner, 2026-12-20: "Telegram'dan kâr al, şunu yap demiyorsun"): once a READY went
// out, tell the owner when T1 (EQ) comes ("%50 kâr al, kalan stop yerinde"), when T2 comes ("kalanı
// kapat") or when the stop is hit. Live exit rule (eq-partial, no BE). Gross R, costs not included.
// KODCenter never trades: these are instructions to the owner.
export function manageStepFor(signal: TradingSignal): TelegramManageStep | undefined {
  const outcome = signal.outcome;
  if (!outcome?.entryTouched) return undefined;
  if (outcome.status === "open") return outcome.t1Taken ? "t1" : undefined;
  if (outcome.status === "tp2") return "t2";
  if (outcome.status === "tp1") return "rest-stop";
  if (outcome.status === "stopped") return "stop";
  return undefined;
}

function manageR(signal: TradingSignal, step: TelegramManageStep): number {
  const { entry, stopLoss, targets } = signal.plan;
  const risk = Math.abs(entry - stopLoss);
  if (!(risk > 0)) return 0;
  const t1R = typeof targets[0] === "number" ? Math.abs(targets[0] - entry) / risk : 0;
  const t2R = typeof targets[1] === "number" ? Math.abs(targets[1] - entry) / risk : t1R;
  const r = step === "stop" ? -1 : step === "rest-stop" ? 0.5 * t1R - 0.5 : step === "t2" ? 0.5 * t1R + 0.5 * t2R : 0.5 * t1R;
  return Math.round(r * 100) / 100;
}

export function buildTelegramManageAlertPayload(signal: TradingSignal): TelegramReadyAlertPayload | undefined {
  const step = manageStepFor(signal);
  if (!step) return undefined;
  const ready = buildTelegramReadyAlertPayload(signal);
  // One T1 message and one closing message per trade (a trade closing without a T1 message still
  // gets the closing one, which says what happened at T1).
  const stepKey = step === "t1" ? "t1" : "close";
  return {
    ...ready,
    dedupeKey: `manage-${stepKey}|${ready.dedupeKey}`,
    alertKind: "manage",
    manage: step,
    realizedR: manageR(signal, step),
    rangeTf: signal.crtAnchor?.rangeTf,
    confirmTf: signal.crtAnchor?.confirmTf,
    reasons: [],
    tradeContext: undefined
  };
}

export function telegramAlertRecordFromPayload(
  payload: TelegramReadyAlertPayload,
  sentAt = Date.now()
): TelegramAlertRecord {
  return {
    dedupeKey: payload.dedupeKey || `payload|${payload.id}`,
    setupKey: payload.setupKey,
    signalId: payload.id,
    symbol: payload.symbol,
    direction: payload.direction,
    strategyId: payload.strategyId,
    grade: payload.grade,
    score: payload.score,
    sentAt,
    createdAt: payload.createdAt,
    entry: payload.entry,
    stopLoss: payload.stopLoss,
    targets: payload.targets.slice(0, 2),
    rr: payload.rr,
    reasons: payload.reasons.slice(0, 6),
    alertKind: payload.alertKind ?? "ready",
    manage: payload.manage,
    realizedR: payload.realizedR,
    rangeTf: payload.rangeTf,
    confirmTf: payload.confirmTf,
    entryType: payload.entryType,
    exitModel: payload.exitModel,
    currentStage: payload.stage,
    lastSeenAt: sentAt
  };
}

export function telegramAlertRecordFromSignal(
  signal: TradingSignal,
  sentAt = Date.now()
): TelegramAlertRecord {
  const payload = buildTelegramReadyAlertPayload(signal);
  return telegramAlertRecordFromPayload({
    ...payload,
    rangeTf: signal.crtAnchor?.rangeTf,
    confirmTf: signal.crtAnchor?.confirmTf
  }, sentAt);
}
