import type { TradingSignal } from "../ict/types";

export type BacktestResult = {
  totalTrades: number;
  winRate: number;
  lossRate: number;
  averageRR: number;
  profitFactor: number;
  maxDrawdown: number;
  maxWinStreak: number;
  maxLossStreak: number;
  bestKillzone: string;
  bestSymbol: string;
  bestSetupGrade: string;
  bestPremiumDiscountLocation: string;
  worstCondition: string;
  equityCurve: number[];
  replay?: RuntimeReplaySummary;
};

export type RuntimeReplayTradeStatus = "tp2" | "tp1" | "breakeven" | "stopped" | "not-triggered" | "open";
export type RuntimeReplayTradeOrigin = "live-ready" | "watch-promoted";
export type RuntimeReplayOutcomeReason =
  | "clean-model"
  | "dol-be"
  | "eq-full"
  | "eq-then-be"
  | "eq-then-stop"
  | "dol-missed"
  | "stop-too-tight"
  | "be-scratch"
  | "no-follow-through"
  | "event-risk"
  | "range-chop"
  | "htf-conflict"
  | "partial-htf-conflict"
  | "entry-not-filled"
  | "entry-expired"
  | "expired"
  | "unknown";

export type RuntimeReplayTrade = {
  id: string;
  symbol: string;
  direction: string;
  signalTime: number;
  origin: RuntimeReplayTradeOrigin;
  grade: string;
  score: number;
  entry: number;
  stopLoss: number;
  target: number;
  rr: number;
  // Entry→EQ mesafesinin riske oranı. Çıkış modeli Romeo T1/T2: EQ'da (T1) pozisyonun %50'si kapanır
  // kalan yarım orijinal stopla devam eder (2026-12-16); tp1 = 0.5 × eqRR − 0.5 (eski BE kayıtları 0.5 × eqRR), tp2 = 0.5 × eqRR + 0.5 × rr.
  eqRR: number;
  // Dolmayan/süresi geçen retest emrinin karşı-olgusu: ChoCH sonrası ilk mumun açılışından
  // girilseydi aynı stop/hedeflerle ne öderdi. %48 dolmama sızıntısının maliyet ölçümü.
  unfilledCounterfactualR?: number;
  entrySource: string;
  entryStatus: string;
  stopSource: string;
  targetSource: string;
  session: string;
  sessionReference?: string;
  sessionTrigger?: string;
  sessionModel?: string;
  premiumDiscount: string;
  dailyBias: string;
  h4Bias: string;
  h1Bias: string;
  regime: string;
  eventRisk: string;
  governance: string;
  actionWindow: string;
  dataConfidence: number;
  status: RuntimeReplayTradeStatus;
  rMultiple: number;
  maxFavorableR: number;
  maxAdverseR: number;
  candlesHeld: number;
  outcomeReason: RuntimeReplayOutcomeReason;
  setupWarnings: string[];
  waitReasons: string[];
  tags: string[];
  note: string;
  managementVariants?: RuntimeReplayManagementVariants;
};

export type RuntimeReplayCandidate = {
  id: string;
  symbol: string;
  direction: string;
  signalTime: number;
  stage: "watch" | "ready";
  grade: string;
  score: number;
  entry: number;
  stopLoss: number;
  target: number;
  rr: number;
  entrySource: string;
  entryStatus: string;
  governance: string;
  actionWindow: string;
  decision: string;
  reasons: string[];
  tags: string[];
  sessionReference?: string;
  sessionTrigger?: string;
  sessionModel?: string;
};

export type RuntimeReplaySymbolSummary = {
  symbol: string;
  watchAlerts: number;
  readyAlerts: number;
  candidateAlerts: number;
  triggeredTrades: number;
  avgScore: number;
  totalR: number;
  winRate: number;
};

export type RuntimeReplayCalibration = {
  label: string;
  value: string;
  detail: string;
  verdict: "keep" | "tighten" | "relax" | "investigate";
};

export type RuntimeReplaySetupBreakdown = {
  key: string;
  label: string;
  sample: number;
  triggered: number;
  wins: number;
  losses: number;
  stopped: number;
  totalR: number;
  expectancyR: number;
  winRate: number;
  avgMfeR: number;
  avgMaeR: number;
  verdict: "edge" | "avoid" | "neutral" | "needs-data";
  note: string;
};

export type RuntimeReplayFailureCase = {
  id: string;
  symbol: string;
  direction: string;
  signalTime: number;
  status: RuntimeReplayTradeStatus;
  rMultiple: number;
  outcomeReason: RuntimeReplayOutcomeReason;
  origin: RuntimeReplayTradeOrigin;
  entry: number;
  stopLoss: number;
  target: number;
  rr: number;
  grade: string;
  score: number;
  entrySource: string;
  entryStatus: string;
  stopSource: string;
  targetSource: string;
  session: string;
  sessionReference?: string;
  sessionTrigger?: string;
  sessionModel?: string;
  premiumDiscount: string;
  dailyBias: string;
  h4Bias: string;
  h1Bias: string;
  regime: string;
  eventRisk: string;
  governance: string;
  actionWindow: string;
  dataConfidence: number;
  maxFavorableR: number;
  maxAdverseR: number;
  candlesHeld: number;
  setupWarnings: string[];
  waitReasons: string[];
  tags: string[];
  diagnosis: string;
};

// Counterfactual R-multiples of the SAME trade under alternative management policies,
// derived from one walk over the same candles: what would this exact entry have paid with
// no breakeven, with no partial, or with a full close at EQ.
export type RuntimeReplayManagementVariants = {
  noBe: number;
  fullDol: number;
  eqPartialBe: number;
  // Same walk through the replay's own exit engine (evaluateCrtForwardOutcomeCore), so these
  // two can never drift from the live model's rules.
  dolBe: number;
  eqFull: number;
};

// One exit rule applied to the SAME entered trades. Besides expectancy, it carries what a funded
// (consistency-payout) trader decides on: how often it wins/scratches/loses, drawdown, and how
// concentrated the profit is in a single day.
export type RuntimeReplayManagementScenario = {
  id: "dol-be" | "eq-full" | "eq-partial-be" | "no-be";
  label: string;
  description: string;
  // The exit model the live engine is currently running.
  live: boolean;
  trades: number;
  totalR: number;
  expectancyR: number;
  profitFactor: number;
  // Expectancy difference vs the live model.
  deltaR: number;
  winRate: number;
  scratchRate: number;
  lossRate: number;
  maxDrawdown: number;
  tradingDays: number;
  // Standard deviation of daily R — lower = steadier days.
  dailyStdR: number;
  // Best day's R / total R (prop "consistency" share). Undefined when total R <= 0.
  bestDayShare?: number;
  verdict: "better" | "similar" | "worse" | "needs-data";
};

// Exit-model decision gate: no recommendation until the sample is big enough.
export type RuntimeReplayManagementDecision = {
  sample: number;
  required: number;
  ready: boolean;
  liveId: RuntimeReplayManagementScenario["id"];
  bestExpectancyId?: RuntimeReplayManagementScenario["id"];
  mostConsistentId?: RuntimeReplayManagementScenario["id"];
  summary: string;
};

export type RuntimeReplayFilterScenario = {
  id: string;
  label: string;
  description: string;
  sample: number;
  triggered: number;
  wins: number;
  losses: number;
  totalR: number;
  expectancyR: number;
  winRate: number;
  profitFactor: number;
  maxDrawdown: number;
  verdict: "edge" | "avoid" | "neutral" | "needs-data";
};

// 30+ işlem incelemesi için biriktirilen ölçümler (analiz 2026-07-21). Hiçbiri bir filtre
// veya kural DEĞİLDİR — inceleme gününde karar verdirecek veriyi şimdiden toplarlar.
export type RuntimeReplayReviewMeasurements = {
  // Kapı/çıkış gerilimi: DOL-RR kapısından geçen işlemlerin gerçekleşen EQ-RR dağılımı.
  eqRr: { sample: number; mean: number; below1: number; below1_5: number };
  // Korelasyon körlüğü: aynı gün + aynı küme + aynı normalize yön (usd-long gibi) ≥2 işlem.
  clusterDays: Array<{ day: string; cluster: string; exposure: string; symbols: string[]; trades: number; totalR: number }>;
  // Grade-sizing eğrisi gerçekleşen R ile örtüşüyor mu (D 0.15 risk hiç ödedi mi)?
  gradeBuckets: Array<{ grade: string; trades: number; totalR: number; expectancyR: number }>;
  // Killzone "konfluens, veto değil" kararının katkı doğrulaması.
  killzoneBuckets: Array<{ session: string; trades: number; totalR: number; expectancyR: number }>;
  // Dolmayan retest emirlerinin bıraktığı para: karşı-olgu R toplamı ve kazanma oranı.
  unfilled: { count: number; withCounterfactual: number; cfTotalR: number; cfAvgR: number; cfWins: number };
};

export type RuntimeReplaySummary = {
  mode: "runtime-replay";
  strategyId: string;
  windowDays: number;
  scanEveryCandles: number;
  availableDays: number;
  startedAt: number;
  endedAt: number;
  scannedWindows: number;
  readyAlerts: number;
  watchAlerts: number;
  liveReadyEntries: number;
  watchPromotedEntries: number;
  triggeredTrades: number;
  notTriggered: number;
  openTrades: number;
  stoppedTrades: number;
  tp1Trades: number;
  tp2Trades: number;
  totalR: number;
  expectancyR: number;
  bySymbol: RuntimeReplaySymbolSummary[];
  calibration: RuntimeReplayCalibration[];
  filterScenarios: RuntimeReplayFilterScenario[];
  managementScenarios: RuntimeReplayManagementScenario[];
  managementDecision?: RuntimeReplayManagementDecision;
  // Exit comparison sample: the browser's accumulated archive (all past replays of this engine
  // version) when it is larger than this replay alone.
  exitSample?: { trades: number; since?: number; archived: boolean };
  setupBreakdowns: RuntimeReplaySetupBreakdown[];
  failureCases: RuntimeReplayFailureCase[];
  failureReasons: Array<{ reason: RuntimeReplayOutcomeReason; count: number; totalR: number }>;
  watchReasonSummary: Array<{ reason: string; count: number }>;
  replayDiagnosis: string[];
  reviewMeasurements: RuntimeReplayReviewMeasurements;
  trades: RuntimeReplayTrade[];
  candidates: RuntimeReplayCandidate[];
  sampleWarning?: string;
};

// Quick first-paint seed only (shown until the runtime replay worker returns, which is the
// authoritative measurement). It pays what the configured EXIT pays: plan.rr is the exit's net
// RR (CRT: full close at EQ), managementRR the first-target exit. It used to credit TP1 with
// the whole MFE, i.e. a second, optimistic backtest contradicting the replay.
export function performanceFromSignals(signals: TradingSignal[]): BacktestResult {
  const measuredSignals = signals.filter((signal) => signal.outcome.status === "stopped" || signal.outcome.status === "breakeven" || signal.outcome.status === "tp1" || signal.outcome.status === "tp2");
  const returns = measuredSignals.map((signal) => {
    if (signal.outcome.status === "stopped") return -1;
    // Old dol-be journal entries: BE at EQ then scratched before DOL (~0R).
    if (signal.outcome.status === "breakeven") return 0;
    // Exit (2026-12-16): T1 = half at EQ (managementRR), the rest at the original stop (tp1) or T2 (tp2).
    const eqRR = signal.plan.managementRR ?? Math.min(signal.plan.rr, Math.max(0, signal.outcome.maxFavorableR));
    if (signal.outcome.status === "tp2") return 0.5 * eqRR + 0.5 * signal.plan.rr;
    return 0.5 * eqRR - 0.5;
  });
  const wins = returns.filter((value) => value > 0).length;
  const losses = returns.filter((value) => value < 0).length;
  const grossWin = returns.filter((value) => value > 0).reduce((sum, value) => sum + value, 0);
  const grossLoss = Math.abs(returns.filter((value) => value < 0).reduce((sum, value) => sum + value, 0));
  return {
    totalTrades: measuredSignals.length,
    winRate: measuredSignals.length ? (wins / measuredSignals.length) * 100 : 0,
    lossRate: measuredSignals.length ? (losses / measuredSignals.length) * 100 : 0,
    averageRR: measuredSignals.length ? measuredSignals.reduce((sum, signal) => sum + signal.plan.rr, 0) / measuredSignals.length : 0,
    profitFactor: grossLoss ? grossWin / grossLoss : grossWin,
    maxDrawdown: maxDrawdown(equityCurveFromReturns(returns)),
    maxWinStreak: streak(returns, true),
    maxLossStreak: streak(returns, false),
    bestKillzone: "London",
    bestSymbol: bestSymbol(measuredSignals),
    bestSetupGrade: bestGrade(measuredSignals),
    bestPremiumDiscountLocation: "Premium / Discount aligned",
    worstCondition: "Outside killzone",
    equityCurve: equityCurveFromReturns(returns)
  };
}

export function equityCurveFromReturns(returns: number[]): number[] {
  let total = 0;
  return [0, ...returns.map((value) => {
    total += value;
    return Number(total.toFixed(2));
  })];
}

export function maxDrawdown(curve: number[]): number {
  let peak = 0;
  let drawdown = 0;
  for (const value of curve) {
    peak = Math.max(peak, value);
    drawdown = Math.min(drawdown, value - peak);
  }
  return Math.abs(drawdown);
}

function streak(returns: number[], winning: boolean): number {
  let best = 0;
  let current = 0;
  returns.forEach((value) => {
    const match = winning ? value > 0 : value < 0;
    current = match ? current + 1 : 0;
    best = Math.max(best, current);
  });
  return best;
}

function bestSymbol(signals: TradingSignal[]): string {
  return [...signals].sort((a, b) => b.score - a.score)[0]?.symbol ?? "";
}

function bestGrade(signals: TradingSignal[]): string {
  return [...signals].sort((a, b) => b.score - a.score)[0]?.grade ?? "";
}
