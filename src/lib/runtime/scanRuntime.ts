import type { MarketContext, TradingSignal } from "../ict/types";
import { signalDecisionClass, signalIsOpenTrade } from "../signals/signalClassification";
import { getStrategy, PLAYBOOK_STRATEGIES } from "../strategies/registry";
import type { RejectedSetup, StrategyModule } from "../strategies/types";
import { ruleAllowsContext, ruleAllowsSignal } from "../userRules/applyRules";
import type { UserRules } from "../userRules/userRules";
import { applyCorrelationWarnings } from "../risk/portfolioRisk";
import { clusterOf } from "../ict/symbols";
import { localDateKey } from "../session/timezone";

const SIGNAL_STAGE_RANK: Record<TradingSignal["stage"], number> = {
  ready: 4,
  watch: 3,
  missed: 2,
  invalidated: 1
};

const SETUP_PHASE_RANK: Record<string, number> = {
  ready: 3,
  model: 2,
  raid: 1,
  context: 0
};

export type ScanRuntimeResult = {
  signals: TradingSignal[];
  hiddenSignals: TradingSignal[];
  inactiveSignals: TradingSignal[];
  // Every signal of the scan, uncut (2026-12-20: hidden/inactive lists stop at 24; alerts chose from
  // the cut lists and a BTCUSD 1D "CRT oluştu" never went out). Alerts read this, the UI the cut lists.
  allSignals: TradingSignal[];
  rejected: RejectedSetup[];
};

export function compareSignalsByDecision(a: TradingSignal, b: TradingSignal) {
  const invalidDifference = Number(signalDecisionClass(a) === "invalid") - Number(signalDecisionClass(b) === "invalid");
  if (invalidDifference) return invalidDifference;

  const stageDifference = (SIGNAL_STAGE_RANK[b.stage] ?? 0) - (SIGNAL_STAGE_RANK[a.stage] ?? 0);
  if (stageDifference) return stageDifference;

  // Chop (zıt raid çakışması) = tradeable değil; aynı stage içinde en dibe iner.
  const chopDifference = Number(Boolean(a.chopConflict)) - Number(Boolean(b.chopConflict));
  if (chopDifference) return chopDifference;

  // Trende karşı (counter-trend) fade'ler aynı stage içinde trend-yönü sinyallerin ALTINDA sıralanır
  // — headline/karar bir counter-trend fade olmasın; continuation/with-trend varsa o öne çıksın.
  const counterTrendDifference = Number(Boolean(a.counterTrend)) - Number(Boolean(b.counterTrend));
  if (counterTrendDifference) return counterTrendDifference;

  if (a.stage === "watch" && b.stage === "watch") {
    const blockerDifference = a.governance.blockers.length - b.governance.blockers.length;
    if (blockerDifference) return blockerDifference;

    const rrReadyDifference = Number(b.plan.rr >= 1.5) - Number(a.plan.rr >= 1.5);
    if (rrReadyDifference) return rrReadyDifference;

    const phaseDifference = (SETUP_PHASE_RANK[String(b.crtAnchor?.setupPhase)] ?? 0)
      - (SETUP_PHASE_RANK[String(a.crtAnchor?.setupPhase)] ?? 0);
    if (phaseDifference) return phaseDifference;
  }

  return b.score - a.score || b.plan.rr - a.plan.rr;
}

export function scanContexts(
  contexts: MarketContext[],
  strategyId: string,
  rules: UserRules
): ScanRuntimeResult {
  // strategyId = birincil playbook; PLAYBOOK_STRATEGIES'teki diğerleri de taranır (şu an yalnız CRT).
  const primary = getStrategy(strategyId);
  const strategies: StrategyModule[] = [primary, ...PLAYBOOK_STRATEGIES.filter((strategy) => strategy.id !== primary.id)];
  const allowedContexts = contexts.filter((context) => ruleAllowsContext(context, rules));
  const results = strategies.flatMap((strategy) =>
    allowedContexts.map((context) => strategy.scan({
      context,
      settings: {
        ...strategy.defaultSettings,
        // Owner decision 2026-12-08: the 4H→15m family is not scanned live (site + Telegram).
        anchor4h: "off",
        // Filled trades whose CRT was dropped by a later close outside C1 stay listed (2026-12-22).
        openTrades: "keep",
        minimumRR: rules.minimumRR,
        exitMinimumRR: rules.crtExitMinimumRR,
        stopProfile: rules.stopProfile,
        useExecutionCosts: rules.useExecutionCosts,
        slippageStress: rules.slippageStress,
        maxDailyRiskPct: rules.maxDailyRiskPct,
        accountSize: rules.accountSize,
        riskPerTradePct: rules.riskPerTradePct,
        maxTradesPerDay: rules.maxTradesPerDay,
        avoidNews: rules.avoidNews
      }
    }))
  );

  const rawSignals = results.flatMap((result) => result.signals);
  const activeSignals = rawSignals
    .filter((signal) => signal.stage !== "invalidated" && signal.stage !== "missed")
    .sort(compareSignalsByDecision);
  const tradeCandidates = activeSignals.filter((signal) => signalDecisionClass(signal) !== "invalid");
  const invalidCandidates = activeSignals.filter((signal) => signalDecisionClass(signal) === "invalid");
  const visibleCandidates = tradeCandidates.filter((signal) => ruleAllowsSignal(signal, rules));
  // HTF (1d/1w) watch/ready = büyük-resim context; global cap onu ASLA gizlememeli (2026-07-28:
  // BTC 1d long C/58, LTF watch'ların altında cap dışı kalıp kayboluyordu). Cap'i doldururuz, sonra
  // cap dışı kalan HTF setup'ları geri ekleriz — chop/counter-trend olmayanlar.
  const isHtfContext = (signal: TradingSignal) =>
    (signal.crtAnchor?.rangeTf === "1d" || signal.crtAnchor?.rangeTf === "1w" || signal.crtAnchor?.rangeTf === "1M")
    && (signal.stage === "ready" || signal.stage === "watch")
    && !signal.chopConflict;
  const cappedVisible = visibleCandidates.slice(0, rules.maxSignalsPerScan);
  const cutHtfContext = visibleCandidates.slice(rules.maxSignalsPerScan).filter(isHtfContext);
  const visibleSignals = [...cappedVisible, ...cutHtfContext];
  // Same-scan correlation: 2+ READY on one macro exposure get a "split the risk" warning
  // (site + Telegram). A warning, never a veto.
  applyCorrelationWarnings(visibleSignals);
  const promotedIds = new Set(visibleSignals.map((signal) => signal.id));
  const hiddenCandidates = [
    ...invalidCandidates,
    ...tradeCandidates.filter((signal) => !ruleAllowsSignal(signal, rules)),
    ...visibleCandidates.slice(rules.maxSignalsPerScan).filter((signal) => !promotedIds.has(signal.id))
  ];
  const seenHiddenSignals = new Set<string>();
  const hiddenSignals = hiddenCandidates
    .filter((signal) => {
      if (seenHiddenSignals.has(signal.id)) return false;
      seenHiddenSignals.add(signal.id);
      return true;
    })
    .slice(0, 24);
  const inactiveSignals = rawSignals
    .filter((signal) => signal.stage === "invalidated" || signal.stage === "missed")
    // Open trades first: the list is cut below and a running trade must never fall off it.
    .sort((a, b) => Number(signalIsOpenTrade(b)) - Number(signalIsOpenTrade(a)) || compareSignalsByDecision(a, b));

  return {
    signals: visibleSignals,
    hiddenSignals,
    inactiveSignals: inactiveSignals.slice(0, 24),
    allSignals: [...new Map(rawSignals.map((signal) => [signal.id, signal])).values()],
    rejected: results.flatMap((result) => result.rejectedSetups)
  };
}

// Telegram parity gate: an alert may only fire for a READY signal the site actually lists.
// hiddenSignals hold what the rules/cap/decision-class deliberately rejected — alerting on
// them produces "the bot pinged but the site shows nothing".
// Range timeframes that never page the phone (owner decision 2026-12-07): 4H → 15m is not in the
// Romeo source (CRT Secrets #3 names only Weekly → 4H) and lost in measurement (20 trades, −5.2R).
// The engine still finds and shows these setups and the funnel keeps measuring them.
export const ALERT_DISABLED_RANGE_TFS: ReadonlyArray<string> = ["4h"];

// No new FX alerts on Christmas and New Year's Day (owner decision 2026-12-27; not in the Romeo
// source). New York calendar day, like the daily candle. Alerts only: the engine and the site still
// show the setup, and messages about trades already announced (T1, T2, stop, exit) still go out.
export function isFxHoliday(symbol: string, at: number): boolean {
  return clusterOf(symbol) === "dollar-fx" && /-(12-25|01-01)$/.test(localDateKey(at, "America/New_York"));
}

// By fill time, so a READY filled on the holiday is not sent as a late alert the day after.
export function readyOnFxHoliday(signal: TradingSignal, now: number): boolean {
  const filledAt = signal.evidence?.find((item) => item.id === "entry")?.time;
  return isFxHoliday(signal.symbol, typeof filledAt === "number" ? filledAt : now);
}

// CRT-formed heads-ups (2026-12-10): every list, same range TFs as READY alerts.
export function alertableCrtSignals(result: ScanRuntimeResult, now = Date.now()): TradingSignal[] {
  return result.allSignals
    .filter((signal) => signal.crtAnchor?.crtFormed && signal.stage !== "ready")
    .filter((signal) => !ALERT_DISABLED_RANGE_TFS.includes(signal.crtAnchor?.rangeTf ?? ""))
    .filter((signal) => !isFxHoliday(signal.symbol, now));
}

export function alertableReadySignals(result: ScanRuntimeResult, now = Date.now()): TradingSignal[] {
  const seen = new Set<string>();
  return result.signals
    .filter((signal) => signal.stage === "ready")
    .filter((signal) => !ALERT_DISABLED_RANGE_TFS.includes(signal.crtAnchor?.rangeTf ?? ""))
    .filter((signal) => !readyOnFxHoliday(signal, now))
    .filter((signal) => {
      if (seen.has(signal.id)) return false;
      seen.add(signal.id);
      return true;
    });
}
