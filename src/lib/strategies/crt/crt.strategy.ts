import { checklistItem } from "../../brain/decisionSummary";
import { timeframeToMs } from "../../data/timeframes";
import { SYMBOL_SPEC } from "../../ict/symbolSpec";
import { isCryptoSymbol } from "../../ict/symbols";
import { formatPrice, formatR } from "../../ict/format";
import { averageTrueRange, completedCandles } from "../../ict/candles";
import type { Candle, CrtBiasContext, CrtPoi, CrtState, DealingRange, DecisionSummary, ExecutionCostStress, FairValueGap, MarketContext, MarketSymbol, OrderBlock, QualityGrade, SignalActionWindow, SignalEvidenceItem, SignalGovernance, SignalOutcome, StopSource, SwingPoint, Timeframe, TradeDirection, TradePlan, TradingSignal } from "../../ict/types";
import { accountFromSettings } from "../../risk/accountModel";
import { estimateExecutionCosts } from "../../risk/executionCosts";
import { calculatePositionSize } from "../../risk/positionSizing";
import { performanceFromSignals } from "../../analytics/performance";
import { evaluateSignalOutcome, buildActionWindow } from "../../intelligence/outcomeEngine";
import { crtTargetInvalidation } from "./targetInvalidation";
import { buildCrtBias, validCrtPullback } from "../../intelligence/crtEngine";
import { detectStructuralBias } from "../../intelligence/structuralBias";
import { detectFairValueGaps, detectPlainFairValueGaps, detectOrderBlocks, detectSwingPoints } from "../../intelligence/structureEngine";
import type { BacktestInput, StrategyInput, StrategyModule, StrategyResult } from "../types";
import { detectLatestTurtleSoup, type TurtleSoupPattern } from "./turtleSoup";
import { evaluateReferenceCandle, type ReferenceCandleScore } from "./referenceCandle";
import { candleKeyLevels, crtKeyLevels, crtSwingKeyLevels, htfTrendBiases, readHigherCrts, type HtfCrtRead, type HtfCrtTimeframe } from "./htfCrt";

const CRT_STRATEGY_ID = "crt";
// Exit model (owner decision 2026-12-07, CRT Secrets #2/#6/#8 "always take profit at the 50%"):
// T1 = EQ — half the position closes there; the other half keeps the original stop (no BE, 2026-12-16);
// T2 = DOL (C1's opposite end) for the rest. The READY RR gate is still the DOL net RR (user rule
// `crtExitMinimumRR`, default 1.0; not in the source).
const DEFAULT_EXIT_MINIMUM_RR = 1;
const RISK_FLOOR_ATR_MULTIPLIER = 1;
const RISK_FLOOR_AVERAGE_RANGE_MULTIPLIER = 0.8;
// Freshness windows in confirmation-TF candles: a sweep older than ~24 bars no longer
// validates a setup. ChoCH stays valid for ~48 bars — staleness is guarded by the
// retest-distance blocker and missed-detection, not by a tight expiry that closes the
// entry window before the retest can arrive. The HTF raid itself does not expire this
// way — it stays valid while the range candle is the reference and distribution is incomplete.
const SWEEP_FRESHNESS_CANDLES = 16;
const CHOCH_FRESHNESS_CANDLES = 16;
const CHOCH_SWING_WING = 3;
const CHOCH_REFERENCE_LOOKBACK = 24;
// Sweep -> shift is ONE delivery sequence (SMC: "sweep + ChoCH handshake"). The first close
// through the protecting swing must land within this many confirmation candles of the
// manipulation; a break that comes later belongs to a new trend leg (BOS), not the raid.
const CHOCH_MAX_DELAY_CANDLES = 12;
// How many closed range candles back an accepted raid can keep being the anchor's reference.
const RAID_PERSISTENCE_LOOKBACK = 6;
// CRT anchor/confirmation canon: each anchor timeframe confirms on its own lower timeframe.
//   1M range -> 1D confirmation (CRT Secrets pairing)
//   1W range -> 4H confirmation
//   1D range -> 1H confirmation
//   4H range -> 15m confirmation (5m acceptable when 15m is unavailable)
// The 4H candles are read off New York-close charts (opens 17/21/01/05/09/13 NY). No candle hour
// is privileged: the CRT source rejects mechanical 1/5/9 timing (2026-10-02). London raids Asia's
// candle, New York raids London's.
type AnchorSpec = { rangeTf: Extract<Timeframe, "4h" | "1d" | "1w" | "1M">; confirmTf: Extract<Timeframe, "5m" | "15m" | "1h" | "4h" | "1d"> };
const ANCHORS: AnchorSpec[] = [
  { rangeTf: "4h", confirmTf: "15m" },
  { rangeTf: "1d", confirmTf: "1h" },
  { rangeTf: "1w", confirmTf: "4h" },
  // CRT Secrets pairing: 1M range -> 1D model.
  { rangeTf: "1M", confirmTf: "1d" }
  // 1H→5m removed 2026-10-10: not in the CRT Secrets pairing, never READY (tracking only) and
  // it doubled every replay scan.
];

// level = the raid leg's running extreme (C2 plus later pokes); c2Level = Candle 2's OWN extreme — the
// stop since 2026-12-07 (CRT Secrets #7: stop at the C2 high/low; a C3 beyond it voids the CRT).
type AnchorRaid = { direction: TradeDirection; level: number; c2Level: number; time: number; closed: boolean };
type AnchorCtx = {
  spec: AnchorSpec;
  rangeCandles: Candle[];
  confirmCandles: Candle[];
  liveConfirmCandles: Candle[];
  range: DealingRange;
  raid?: AnchorRaid;
  t2C1Open?: boolean;
  swings: SwingPoint[];
  fvgs: FairValueGap[];
  orderBlocks: OrderBlock[];
  htfFvgs: FairValueGap[];
  atr: number;
  averageRange: number;
  turtleSoup?: TurtleSoupPattern;
};

// Master §6 lifecycle — 10 durum. `setupPhase` (4 durum) sıralama/UI için korunur.
export type CrtLifecycleState =
  | "CANDIDATE"
  | "ACTIVE_RANGE"
  | "SIDE_SWEPT"
  | "RETURNED_INSIDE"
  | "CONFIRMATION_PENDING"
  | "CONFIRMED"
  | "TARGETING_MIDPOINT"
  | "TARGETING_OPPOSITE_EXTREME"
  | "INVALIDATED"
  | "COMPLETED";

type CrtSetup = {
  direction: TradeDirection;
  directionSource: "turtle-soup" | "raid" | "bias";
  setupPhase: "context" | "raid" | "model" | "ready";
  lifecycleState: CrtLifecycleState;
  manipulation?: { side: "buy-side" | "sell-side"; level: number; candleIndex: number; reclaimed: boolean };
  chochReference?: { level: number; candleIndex: number };
  choch?: { level: number; candleIndex: number; referenceCandleIndex: number; bodyRatio: number; rangeAtr: number; kind?: "model1" | "mss" };
  poi?: CrtPoi;
  retestIndex?: number;
  // Romeo / CRT Secrets "kapanış gelmeden işlem yok" (setting entryConfirm: "close"): the entry
  // is the close of the confirm candle that traded the entry level and closed on the trade side.
  entryAtClose?: boolean;
  // Romeo Entry A: the entry is the Model #1 confirmation close inside Candle 3 (no retest).
  entryModel1?: boolean;
  turtleSoup?: TurtleSoupPattern;
  plan: TradePlan;
  warnings: string[];
  blockers: string[];
  score: number;
  raidClosed: boolean;
  anchorAtKeyLevel: boolean;
  fvgConfluence: boolean;
  htfAlignment: CrtHtfAlignment;
  displacementStrength: "none" | "medium" | "strong";
  locationTier: "weekly" | "daily" | "fvg" | "none";
  referenceCandle?: ReferenceCandleScore;
  eqConsumed: boolean;
  retestFar: boolean;
  // READY only after its entry candle had closed: no trade (readyAtItsEntry).
  lateReady?: boolean;
  candle3Expired: boolean;
  // Candle 3 traded beyond Candle 2's own extreme before the entry and c3BeyondC2: "invalidate" is
  // set: the CRT is void (the 2026-12-07 rule; off by default since 2026-12-22).
  c3BeyondC2?: boolean;
  readyEligible: boolean;
};

type CrtHtfAlignmentTimeframe = HtfCrtTimeframe;

export type CrtHtfAlignment = {
  aligned: boolean;
  fullyAligned: boolean;
  required: CrtHtfAlignmentTimeframe[];
  matching: CrtHtfAlignmentTimeframe[];
  opposing: CrtHtfAlignmentTimeframe[];
  neutral: CrtHtfAlignmentTimeframe[];
  summary: string;
};

const HTF_LABEL: Record<CrtHtfAlignmentTimeframe, string> = { "1d": "Günlük", "1w": "Haftalık", "1M": "Aylık" };

function htfReadText(read: HtfCrtRead): string {
  if (read.spent === "target") return `${HTF_LABEL[read.timeframe]} CRT hedefi aldı (yön yok)`;
  if (read.spent === "invalidated") return `${HTF_LABEL[read.timeframe]} CRT C2 ucu aşıldı (yön yok)`;
  if (!read.direction) return `${HTF_LABEL[read.timeframe]} CRT yok`;
  return `${HTF_LABEL[read.timeframe]} CRT ${read.direction === "short" ? "high süpürüldü → short" : "low süpürüldü → long"}`;
}

// HTF direction = the Daily / Weekly / Monthly CRT above the anchor (htfCrt.ts). READY needs at
// least one of them in Candle 3 pointing the trade's way and none pointing against it; no active
// CRT above (all neutral) is NOT enough — a sweep alone never makes the direction. The monthly
// anchor is the top of the chain: its own monthly CRT is the direction.
export function evaluateCrtHtfAlignment(
  context: MarketContext,
  rangeTf: AnchorSpec["rangeTf"],
  direction: TradeDirection,
  mode: "dwm-crt" | "trend" = "dwm-crt"
): CrtHtfAlignment {
  const reads = readHigherCrts(context, rangeTf);
  const required = reads.map((read) => read.timeframe);
  if (reads.length === 0) {
    return {
      aligned: true,
      fullyAligned: true,
      required,
      matching: [],
      opposing: [],
      neutral: [],
      summary: "Aylık CRT en üst zaman dilimi; yön aylık CRT'nin kendisi."
    };
  }
  const matching = reads.filter((read) => read.direction === direction).map((read) => read.timeframe);
  const opposing = reads.filter((read) => read.direction && read.direction !== direction).map((read) => read.timeframe);
  const neutral = reads.filter((read) => !read.direction).map((read) => read.timeframe);
  const trendMatching = mode === "trend"
    ? htfTrendBiases(context, rangeTf).filter((item) => item.direction === direction).map((item) => item.timeframe)
    : [];
  const aligned = (matching.length > 0 || trendMatching.length > 0) && opposing.length === 0;
  const fullyAligned = aligned && matching.length === required.length;
  const text = reads.map(htfReadText).join(" · ");
  return {
    aligned,
    fullyAligned,
    required,
    matching,
    opposing,
    neutral,
    summary: opposing.length > 0
      ? `${text}; üst CRT ${direction.toUpperCase()} yönüne ters — READY yok.`
      : matching.length === 0 && trendMatching.length > 0
      ? `${text}; aktif D/W/M CRT yok ama ${trendMatching.map((timeframe) => HTF_LABEL[timeframe]).join("/")} trend yapısı ${direction.toUpperCase()} — HTF trend yönü uyumlu.`
      : matching.length === 0
      ? `${text}; üstte ${direction.toUpperCase()} yönünü veren aktif D/W/M CRT yok — yön yok, READY yok.`
      : fullyAligned
      ? `${text}; ${rangeTf.toUpperCase()} ${direction.toUpperCase()} tüm üst CRT'lerle uyumlu.`
      : `${text}; ${direction.toUpperCase()} yönünü ${matching.map((timeframe) => HTF_LABEL[timeframe]).join("/")} CRT veriyor.`
  };
}

function expectedPd(direction: TradeDirection) {
  return direction === "short" ? "premium" : "discount";
}

function expectedSweepSide(direction: TradeDirection) {
  return direction === "short" ? "buy-side" : "sell-side";
}

function rangeCandlesFor(context: MarketContext, spec: AnchorSpec): Candle[] {
  if (spec.rangeTf === "4h") return context.timeframes.h4;
  if (spec.rangeTf === "1d") return context.timeframes.daily;
  if (spec.rangeTf === "1M") return context.timeframes.monthly;
  return context.timeframes.weekly;
}

function confirmCandlesFor(context: MarketContext, spec: AnchorSpec): Candle[] {
  const candles = spec.confirmTf === "5m"
    ? (context.timeframes.m5.length ? context.timeframes.m5 : context.timeframes.m15)
    : spec.confirmTf === "15m"
      ? (context.timeframes.m15.length ? context.timeframes.m15 : context.timeframes.m5)
      : spec.confirmTf === "1h"
        ? context.timeframes.h1
        : spec.confirmTf === "1d"
          ? context.timeframes.daily
          : context.timeframes.h4;
  return completedCandles(candles);
}

function liveConfirmCandlesFor(context: MarketContext, spec: AnchorSpec): Candle[] {
  if (spec.confirmTf === "5m") return context.timeframes.m5.length ? context.timeframes.m5 : context.timeframes.m15;
  if (spec.confirmTf === "15m") return context.timeframes.m15.length ? context.timeframes.m15 : context.timeframes.m5;
  if (spec.confirmTf === "1h") return context.timeframes.h1;
  if (spec.confirmTf === "1d") return context.timeframes.daily;
  return context.timeframes.h4;
}

function rangeFromCandle(candle: Candle, spec: AnchorSpec): DealingRange {
  return { high: candle.high, low: candle.low, midpoint: (candle.high + candle.low) / 2, open: candle.open, source: `CRT ${spec.rangeTf} range: previous closed candle` };
}

function raidFromPair(range: DealingRange, raidCandle: Candle, closed: boolean): AnchorRaid | undefined {
  const shortSwept = raidCandle.high > range.high;
  const longSwept = raidCandle.low < range.low;
  const shortCloseBack = closed && raidCandle.close < range.high;
  const longCloseBack = closed && raidCandle.close > range.low;
  // The second HTF candle (C2) takes the reference candle's high or low; it may still be forming,
  // so the raid is detected early (WATCH). READY additionally needs C2 to have CLOSED back
  // inside (`closed`) — CRT Secrets: only Candle 3 is traded (gate in buildAnchorSetup).
  const shortRaid = shortSwept;
  const longRaid = longSwept;
  if (shortRaid && longRaid) {
    // Both sides taken by one candle has no directional CRT read. Do not invent direction
    // by comparing wick sizes; wait for the next clean one-side raid.
    return undefined;
  }
  if (shortRaid) return { direction: "short", level: raidCandle.high, c2Level: raidCandle.high, time: raidCandle.time, closed: shortCloseBack };
  if (longRaid) return { direction: "long", level: raidCandle.low, c2Level: raidCandle.low, time: raidCandle.time, closed: longCloseBack };
  return undefined;
}

// A raid stays alive only while every later close holds the reclaim (a close beyond the swept
// extreme was a breakout) and the distribution target is untouched (a touch of the opposite
// extreme means the setup played out and is consumed). Since 2026-09-26 the raid candle's OWN
// close counts too: closed beyond the edge and never reclaimed = acceptance, not manipulation.
function raidStillActive(rangeCandles: Candle[], raidIndex: number, range: DealingRange, direction: TradeDirection): boolean {
  const raidCandle = rangeCandles[raidIndex];
  const raidClosedBeyond = direction === "short" ? raidCandle.close > range.high : raidCandle.close < range.low;
  // A closed raid candle that closed beyond the edge with no later close back inside is an
  // accepted breakout: no reversal is looked for. A later close back inside is the reclaim
  // (the loop below then requires every later close to keep holding it).
  if (raidClosedBeyond && raidIndex === rangeCandles.length - 1) return false;
  for (let index = raidIndex + 1; index < rangeCandles.length; index += 1) {
    const candle = rangeCandles[index];
    if (direction === "short" ? candle.close > range.high : candle.close < range.low) return false;
    if (direction === "short" ? candle.low <= range.low : candle.high >= range.high) return false;
  }
  return true;
}

// SOP steps 2-4: mark CRT-High/Low, recognize the raid as soon as the wick takes an extreme,
// then drop to the lower timeframe. The raid candle does not have to close first.
// An accepted raid does NOT roll away when the next range candle closes: while it is still
// active, a poke at a newer candle's extreme is that raid's distribution leg (or noise), not
// a fresh setup — so scan oldest-first and keep the waiting setup's direction instead of
// flipping it on every new candle.
// The manipulation does NOT have to be the candle immediately after the range candle. For a
// given closed range candle, the raid is the FIRST later candle that takes its high or low —
// the candles in between simply traded inside the range (accumulation). We scan candidate range
// candles oldest-first within the persistence window so an already-accepted raid keeps its
// direction instead of flipping every time a new candle closes.
function firstSweepIndex(closed: Candle[], rangeIndex: number, range: DealingRange): number {
  for (let index = rangeIndex + 1; index < closed.length; index += 1) {
    if (closed[index].high > range.high || closed[index].low < range.low) return index;
  }
  return -1;
}

// c3VoidsBeyondC2 (c3BeyondC2: "invalidate"; the default 2026-12-07 → 12-22): a Candle 3 (closed or forming) that traded beyond
// Candle 2's own extreme voids that C1/C2 pair (CRT Secrets #7: stop at C2), so a newer raid can surface;
// buildAnchorSetup re-checks C3 on closed confirm candles up to the entry.
// staleRaidYields (owner decision 2026-12-14, default OFF since 2026-12-15 — long tests lost R; staleRaid: "yield" measures it): a raid whose Candle 3 has already CLOSED can no longer be
// traded (only Candle 3 is traded, no C4), so it must not shadow a newer C1/C2 pair in the persistence window.
// It is kept only as a fallback when no newer raid exists, so nothing changes while no fresh CRT has formed.
// Before this, the oldest-first scan held the spent raid and the newer CRT the chart shows was never read
// (ETHUSD 1D 2026-12-13: spent long C1 10 Dec / C2 11 Dec hid the short C1 11 Dec / C2 12 Dec).
// Default (hold): the oldest still-active raid is read, as before 2026-12-14.
// Measurement only (2026-12-16, owner "genel ölç"): two narrower yields. "yield-opposite" (A) lets the
// newer raid through only when it points the other way from the spent one; "yield-target" (B) only
// when a closed candle after the spent raid's C2 reached that raid's EQ (T1). Otherwise hold.
export type StaleRaidMode = "hold" | "yield" | "yield-opposite" | "yield-target";
export function detectAnchorRaid(rangeCandles: Candle[], spec: AnchorSpec, options: { c3VoidsBeyondC2?: boolean; staleRaidYields?: boolean; staleRaid?: StaleRaidMode } = {}): { range: DealingRange; raid?: AnchorRaid } {
  const c3VoidsBeyondC2 = options.c3VoidsBeyondC2 === true;
  const staleMode: StaleRaidMode = options.staleRaid ?? (options.staleRaidYields === true ? "yield" : "hold");
  const staleRaidYields = staleMode !== "hold";
  let staleIndex = -1;
  // May a newer raid replace the spent (stale) one under the selected mode?
  const newerAllowed = (candidate: AnchorRaid): boolean => {
    if (!stale || staleMode === "yield") return true;
    if (staleMode === "yield-opposite") return candidate.direction !== stale.raid.direction;
    const eq = stale.range.midpoint;
    return closed.slice(staleIndex + 1).some((candle) => (stale!.raid.direction === "short" ? candle.low <= eq : candle.high >= eq));
  };
  let stale: { range: DealingRange; raid: AnchorRaid } | undefined;
  const hasExplicitState = rangeCandles.some((candle) => typeof candle.closed === "boolean");
  const last = rangeCandles.at(-1);
  // Legacy/demo fixtures have no candle-state metadata. Preserve their original contract:
  // the last row is the live candle. Real Yahoo rows carry an explicit closed flag.
  const forming = last?.closed === false ? last : !hasExplicitState ? last : undefined;
  const closed = forming ? completedCandles(rangeCandles.slice(0, -1)) : completedCandles(rangeCandles);
  const n = closed.length;
  if (n === 0) return { range: rangeFromCandle(rangeCandles[rangeCandles.length - 1], spec) };
  const firstRange = Math.max(0, n - 1 - RAID_PERSISTENCE_LOOKBACK);
  // Closed raid: range candle -> first later candle (adjacent or several bars on) that sweeps it.
  for (let rangeIndex = firstRange; rangeIndex <= n - 2; rangeIndex += 1) {
    const range = rangeFromCandle(closed[rangeIndex], spec);
    const raidIndex = firstSweepIndex(closed, rangeIndex, range);
    if (raidIndex === -1) continue;
    const raid = raidFromPair(range, closed[raidIndex], true);
    // A CLOSED C2 that closed beyond the range is acceptance, not a CRT (CRT Secrets: a close
    // outside invalidates). It used to stay alive as "C2 not closed inside yet" once a later
    // candle came back in (audit B8, 2026-11-14). The forming-C2 path below is unchanged.
    if (raid && !raid.closed) continue;
    // C3 = the next closed range candle, or the forming one when C2 is the last closed candle (the old C2
    // then becomes the new C1 and the forming candle a new C2 below).
    const c3 = closed[raidIndex + 1] ?? (raidIndex === n - 1 ? forming : undefined);
    if (raid && c3VoidsBeyondC2 && c3 && (raid.direction === "short" ? c3.high > raid.c2Level : c3.low < raid.c2Level)) continue;
    if (raid && raidStillActive(closed, raidIndex, range, raid.direction)) {
      // The manipulation extreme is the raid LEG's running extreme, not the first raid
      // candle's wick: raidStillActive deliberately tolerates later wick pokes (distribution
      // leg / noise) as long as every close holds the reclaim, so those pokes belong to the
      // same raid. A stop anchored to the first wick would sit inside already-printed
      // liquidity once a later poke prints higher (live-raid parity: the forming wick counts).
      const legCandles = [...closed.slice(raidIndex + 1), ...(forming ? [forming] : [])];
      const level = raid.direction === "short"
        ? legCandles.reduce((max, candle) => Math.max(max, candle.high), raid.level)
        : legCandles.reduce((min, candle) => Math.min(min, candle.low), raid.level);
      const found = { range, raid: { ...raid, level } };
      // C3 = closed[raidIndex + 1] already closed: the raid's tradable window is over.
      if (staleRaidYields && closed[raidIndex + 1]) {
        if (!stale) {
          stale = found;
          staleIndex = raidIndex;
        }
        continue;
      }
      if (!newerAllowed(found.raid)) return stale!;
      return found;
    }
  }
  // Forming raid: the most recent closed range candle every later closed candle respected,
  // now swept by the still-forming candle.
  if (forming) {
    for (let rangeIndex = n - 1; rangeIndex >= firstRange; rangeIndex -= 1) {
      const range = rangeFromCandle(closed[rangeIndex], spec);
      const respected = closed.slice(rangeIndex + 1).every((candle) => candle.high <= range.high && candle.low >= range.low);
      if (!respected) break;
      const raid = raidFromPair(range, forming, false);
      if (raid) return newerAllowed(raid) ? { range, raid } : stale!;
    }
  }
  if (stale) return stale;
  return { range: rangeFromCandle(closed[n - 1], spec) };
}

function buildAnchorCtx(context: MarketContext, spec: AnchorSpec, c3VoidsBeyondC2 = false, t2C1Open = false, staleRaid: StaleRaidMode = "hold", asOf?: { range: Candle[]; confirm: Candle[] }): AnchorCtx | undefined {
  const rangeCandles = asOf?.range ?? rangeCandlesFor(context, spec);
  const confirmCandles = asOf?.confirm ?? confirmCandlesFor(context, spec);
  if (rangeCandles.length < 2 || confirmCandles.length < 20) return undefined;
  const liveConfirmCandles = asOf?.confirm ?? liveConfirmCandlesFor(context, spec);
  const { range, raid } = detectAnchorRaid(rangeCandles, spec, { c3VoidsBeyondC2, staleRaid });
  const swings = detectSwingPoints(confirmCandles, 3);
  const ranges = confirmCandles.slice(-20).map((candle) => candle.high - candle.low);
  return {
    spec,
    rangeCandles,
    confirmCandles,
    liveConfirmCandles,
    range,
    raid,
    t2C1Open,
    swings,
    fvgs: detectFairValueGaps(confirmCandles),
    orderBlocks: detectOrderBlocks(confirmCandles, swings),
    htfFvgs: detectFairValueGaps(rangeCandles),
    atr: averageTrueRange(confirmCandles, 14),
    averageRange: ranges.reduce((sum, value) => sum + value, 0) / Math.max(ranges.length, 1),
    turtleSoup: detectLatestTurtleSoup(confirmCandles, spec.confirmTf)
  };
}

function symbolBuffer(anchor: AnchorCtx, symbol: MarketSymbol, profile: StrategyInput["settings"]["stopProfile"] = "normal"): number {
  const multiplier = profile === "aggressive" ? 0.85 : profile === "conservative" ? 1.25 : 1;
  return Math.max(anchor.atr * 0.2, anchor.averageRange * 0.15, SYMBOL_SPEC[symbol].minBuffer) * multiplier;
}

function confirmIndexAtTime(candles: Candle[], time: number): number {
  const index = candles.findIndex((candle) => candle.time >= time);
  return index >= 0 ? index : Math.max(0, candles.length - 1);
}

export function findFirstCrtConfirmSweepIndex(
  candles: Candle[],
  raidTime: number,
  direction: TradeDirection,
  level: number
): number | undefined {
  const index = candles.findIndex((candle) =>
    candle.time >= raidTime
    && (direction === "short" ? candle.high > level : candle.low < level)
  );
  return index >= 0 ? index : undefined;
}

function confirmSweepIndex(anchor: AnchorCtx, direction: TradeDirection): number | undefined {
  if (!anchor.raid) return undefined;
  // The confirm history must reach back to C2's open. Weeks after a weekly CRT the 4H history (140 candles)
  // starts in the middle of Candle 3; its first candle was then read as "the sweep" and an old, never seen
  // entry came out as a new READY (ETHUSD 1W 2026-03-18, BNBUSD 1W 2023-07-16, found by trade-audit).
  if (!anchor.confirmCandles.length || anchor.confirmCandles[0].time > anchor.raid.time) return undefined;
  // Closed confirm candles only (live == replay): a forming 15m wick is not a state change yet.
  return findFirstCrtConfirmSweepIndex(
    anchor.confirmCandles,
    anchor.raid.time,
    direction,
    direction === "short" ? anchor.range.high : anchor.range.low
  );
}

// True MSS order guard (CRT Secrets #5): the sweep's extreme is the furthest price from the
// manipulation candle up to the confirmation candle. A CLOSED confirm candle after the confirmation
// and up to the entry (or up to now while unfilled) that trades beyond it means the sweep was not
// finished; its index is where the sequence restarts. After the entry a new extreme is the stop's
// business, never a re-read (a filled trade's entry must not move — audit B3).
export function crtSweepRestartIndex(
  candles: Candle[],
  direction: TradeDirection,
  manipulationIndex: number,
  confirmationIndex: number,
  entryIndex?: number
): number | undefined {
  if (confirmationIndex < manipulationIndex) return undefined;
  const extreme = candles
    .slice(manipulationIndex, confirmationIndex + 1)
    .reduce((acc, candle) => direction === "short" ? Math.max(acc, candle.high) : Math.min(acc, candle.low), direction === "short" ? -Infinity : Infinity);
  const last = Math.min(candles.length - 1, typeof entryIndex === "number" ? entryIndex : candles.length - 1);
  for (let index = confirmationIndex + 1; index <= last; index += 1) {
    const candle = candles[index];
    if (candle.closed === false) break;
    if (direction === "short" ? candle.high > extreme : candle.low < extreme) return index;
  }
  return undefined;
}

// Index of the sweep's extreme (highest high for a short, lowest low for a long; first one on a tie)
// between the manipulation candle and the confirmation.
export function crtSweepExtremeIndex(candles: Candle[], direction: TradeDirection, fromIndex: number, toIndex: number): number {
  let best = fromIndex;
  for (let index = fromIndex + 1; index <= Math.min(toIndex, candles.length - 1); index += 1) {
    const candle = candles[index];
    if (candle.closed === false) break;
    if (direction === "short" ? candle.high > candles[best].high : candle.low < candles[best].low) best = index;
  }
  return best;
}

// First CLOSED candle after `fromIndex` that prints a new extreme beyond everything since `fromIndex`.
export function crtNextExtremeIndex(candles: Candle[], direction: TradeDirection, fromIndex: number, toIndex: number): number | undefined {
  let extreme = direction === "short" ? candles[fromIndex].high : candles[fromIndex].low;
  for (let index = fromIndex + 1; index <= Math.min(toIndex, candles.length - 1); index += 1) {
    const candle = candles[index];
    if (candle.closed === false) break;
    if (direction === "short" ? candle.high > extreme : candle.low < extreme) return index;
    extreme = direction === "short" ? Math.max(extreme, candle.high) : Math.min(extreme, candle.low);
  }
  return undefined;
}

// First CLOSED Candle 3 confirm candle, up to the entry (or now while unfilled), that trades beyond
// Candle 2's own extreme.
export function crtC3BeyondC2Index(
  candles: Candle[],
  direction: TradeDirection,
  c2Extreme: number,
  fromIndex: number,
  entryIndex: number | undefined,
  inC3: (candle: Candle) => boolean
): number | undefined {
  const last = Math.min(candles.length - 1, typeof entryIndex === "number" ? entryIndex : candles.length - 1);
  for (let index = Math.max(0, fromIndex); index <= last; index += 1) {
    const candle = candles[index];
    if (candle.closed === false) break;
    if (!inC3(candle)) continue;
    if (direction === "short" ? candle.high > c2Extreme : candle.low < c2Extreme) return index;
  }
  return undefined;
}

// The range timeframe and every D/W/M above it, for FVG key levels.
// Swing highs/lows on the CRT's own range timeframe: a candle whose high (low) is above (below)
// the two candles on each side, among the closed candles before Candle 1 (same rule as the HTF swings).
function rangeTfSwingLevels(candles: Candle[]): number[] {
  const levels: number[] = [];
  for (let index = 2; index < candles.length - 2; index += 1) {
    const here = candles[index];
    const side = candles.slice(index - 2, index + 3).filter((_, k) => k !== 2);
    if (side.every((candle) => here.high > candle.high)) levels.push(here.high);
    if (side.every((candle) => here.low < candle.low)) levels.push(here.low);
  }
  return levels;
}

function keyLevelFvgTimeframes(context: MarketContext, rangeTf: AnchorSpec["rangeTf"]): Candle[][] {
  const { h4, daily, weekly, monthly } = context.timeframes;
  if (rangeTf === "4h") return [h4, daily, weekly, monthly];
  if (rangeTf === "1d") return [daily, weekly, monthly];
  if (rangeTf === "1w") return [weekly, monthly];
  return [monthly];
}

function anchorBias(anchor: AnchorCtx) {
  return buildCrtBias(completedCandles(anchor.rangeCandles), anchor.spec.rangeTf === "4h" ? "4h" : anchor.spec.rangeTf === "1d" ? "1d" : anchor.spec.rangeTf === "1M" ? "1M" : "1w");
}

// Direction comes ONLY from the pair's own structure: its anchor-candle bias or raid.
// There is deliberately NO premium/discount fallback — range position is a location filter,
// not a direction source. Guessing "premium -> short" painted every correlated pair the
// same side on dollar days: the whole board read SHORT with no pair-specific setup behind it.
function directionForAnchor(_context: MarketContext, anchor: AnchorCtx): { direction: TradeDirection; source: CrtSetup["directionSource"] } | undefined {
  if (anchor.raid) return { direction: anchor.raid.direction, source: "raid" };
  const bias = anchorBias(anchor);
  if (bias.direction !== "neutral") return { direction: bias.direction, source: "bias" };
  return undefined;
}

export function isCrtEqConsumed(
  candles: Candle[],
  direction: TradeDirection,
  midpoint: number,
  manipulationIndex: number | undefined,
  // Entry (retest) candle index: EQ traded AFTER the fill is the open trade reaching its
  // break-even milestone, not a consumed setup.
  entryIndex?: number
): boolean {
  if (typeof manipulationIndex !== "number") return false;
  return candles.slice(Math.max(0, manipulationIndex), typeof entryIndex === "number" ? entryIndex : undefined).some((candle) => direction === "short"
    ? candle.low <= midpoint
    : candle.high >= midpoint);
}

function manipulationForAnchor(anchor: AnchorCtx, direction: TradeDirection, c2Stop = false): CrtSetup["manipulation"] {
  // The HTF raid IS the manipulation — it stays valid while the reclaim holds, it does not
  // expire on an LTF freshness window. Confirmation-TF sweeps are the fine-grained variant.
  if (anchor.raid && anchor.raid.direction === direction) {
    const candleIndex = confirmSweepIndex(anchor, direction);
    if (typeof candleIndex !== "number") return undefined;
    // Reclaim is measured, not assumed: a CLOSED confirm-TF candle since the sweep must have
    // closed back inside the swept edge. A forming HTF raid that is still trading beyond the
    // edge is a sweep in progress, not a reclaimed manipulation.
    const edge = direction === "short" ? anchor.range.high : anchor.range.low;
    const reclaimed = anchor.confirmCandles
      .slice(candleIndex)
      .some((candle) => direction === "short" ? candle.close < edge : candle.close > edge);
    return {
      side: expectedSweepSide(direction),
      // Stop anchor: the leg's extreme (buildAnchorSetup bounds it by the entry); C2's own extreme
      // only with c3BeyondC2: "invalidate".
      level: c2Stop ? anchor.raid.c2Level : anchor.raid.level,
      candleIndex,
      reclaimed
    };
  }
  const candles = anchor.confirmCandles;
  const lastClose = candles[candles.length - 1].close;
  const rangeLevel = direction === "short" ? anchor.range.high : anchor.range.low;
  if (direction === "short" ? lastClose >= rangeLevel : lastClose <= rangeLevel) return undefined;
  const freshnessStart = Math.max(0, candles.length - SWEEP_FRESHNESS_CANDLES);
  const rangeSweep = candles
    .map((candle, candleIndex) => ({ candle, candleIndex }))
    .filter(({ candleIndex }) => candleIndex >= freshnessStart)
    .filter(({ candle }) => direction === "short"
      ? candle.high > rangeLevel && candle.close < rangeLevel
      : candle.low < rangeLevel && candle.close > rangeLevel)
    .sort((a, b) => b.candleIndex - a.candleIndex)[0];
  // Same running-extreme rule as the HTF raid: later wick pokes past the sweep candle while
  // the closes keep holding are the same raid leg, and the stop anchor must sit above them.
  const legExtremeSince = (fromIndex: number, seed: number): number => candles
    .slice(fromIndex + 1)
    .reduce((extreme, candle) => direction === "short" ? Math.max(extreme, candle.high) : Math.min(extreme, candle.low), seed);
  if (rangeSweep) {
    return {
      side: expectedSweepSide(direction),
      level: legExtremeSince(rangeSweep.candleIndex, direction === "short" ? rangeSweep.candle.high : rangeSweep.candle.low),
      candleIndex: rangeSweep.candleIndex,
      reclaimed: true
    };
  }
  // A sweep of an internal confirm-TF swing is NOT a CRT manipulation: the anchor range
  // extreme was never taken. It used to count ("swingSweep", removed 2026-09-26) and could
  // walk a 15m internal wick all the way to READY.
  return undefined;
}

export type CrtChochRead = {
  reference?: { level: number; candleIndex: number };
  structuralBreak?: { level: number; candleIndex: number; referenceCandleIndex: number; bodyRatio: number; rangeAtr: number; kind?: "model1" | "mss" };
  confirmation?: { level: number; candleIndex: number; referenceCandleIndex: number; bodyRatio: number; rangeAtr: number; kind?: "model1" | "mss" };
};

function internalShiftReference(
  candles: Candle[],
  manipulationIndex: number,
  side: SwingPoint["side"],
  range: DealingRange,
  internalMargin: number
): SwingPoint | undefined {
  const firstIndex = Math.max(1, manipulationIndex - CHOCH_REFERENCE_LOOKBACK);
  for (let index = manipulationIndex - 1; index >= firstIndex; index -= 1) {
    const previous = candles[index - 1];
    const candle = candles[index];
    const next = candles[index + 1];
    if (!previous || !candle || !next || next.closed === false) continue;
    const isPivot = side === "high"
      ? candle.high > previous.high && candle.high >= next.high
      : candle.low < previous.low && candle.low <= next.low;
    const level = side === "high" ? candle.high : candle.low;
    const isInternal = side === "high"
      ? level < range.high - internalMargin
      : level > range.low + internalMargin;
    if (isPivot && isInternal) return { side, level, candleIndex: index, strength: "minor" };
  }
  return undefined;
}

// Which structure the ChoCH must break (strategy setting `chochReference`, not in the UI):
// - "pre-sweep": True MSS — the last internal swing that stood BEFORE the sweep.
// - "post-sweep-first-break" (default 2026-11-14 → 11-28, conscious deviation from the source): the first post-sweep event decides. Walking forward from the sweep,
//   the FIRST closed candle that body-closes through either a post-sweep 1-wing internal pivot
//   or the pre-sweep swing fixes the reference (the newest post-sweep pivot it broke, else the
//   pre-sweep swing). Later candles can never change it — unlike the removed "latest broken
//   pivot" rule, which re-wrote filled trades (audit B3). No break yet → pre-sweep swing.
// - "romeo" (DEFAULT since 2026-11-28): CRT Secrets' own confirmation set — Model #1 (a body close beyond the BODY of the
//   confirm candle that pierced the extreme) or True MSS (the pre-sweep swing), whichever is
//   broken FIRST by a directional body close. Post-sweep micro pivots do not count. Fixed once set.
export type CrtChochReferenceMode = "pre-sweep" | "post-sweep-first-break" | "romeo";
// Sweep→break window and freshness (strategy setting `chochWindow`). "source" (DEFAULT since
// 2026-12-07, owner: "kaynağa göre yap"): CRT Secrets gives no candle count for the break — the only
// time limit is Candle 3 (the entry must fill inside it, candle3Window). "standard" 12/16 and "wide"
// 24/32 were our own numbers and stay selectable for measurement.
export type CrtChochWindow = "source" | "standard" | "wide";
// What "True MSS" means (strategy setting `mssReference`):
// - "last-swing" (DEFAULT since 2026-12-07, CRT Secrets #5: "a low, a high, a lower low, and then
//   they blast through the high that broke the low" — the LAST swing before the sweep, where the
//   leg into the lower low started): the last internal confirm-TF swing on the far side before the
//   sweep.
// - "sequence" (default 2026-12-03 → 12-07, our reading): High = the highest price in the 24 confirm
//   candles before the sweep, the reference = the most extreme pullback between it and the sweep. With
//   several pullbacks it picked an older, farther one than the source's "last" swing.
export type CrtMssReference = "last-swing" | "sequence";
// Break candle (strategy setting `chochBreak`): "close" (DEFAULT since 2026-12-07, source: a body
// close through the level is the trigger) | "strong" (old system: body >= 50% of the range and range
// >= 0.8 × average, a weaker close only counted with a linked FVG; not in the source).
export type CrtChochBreak = "close" | "strong";

// Model #1 needs Romeo's "thick candle" (strategy setting `model1Candle`, measured 2026-12-06):
// "any" = the confirm candle that pierced the extreme, whatever its shape (a doji's body edge made a
// 1-pip close "Model #1" — XRP short, 2026-12-06); "thick" = that candle must drive INTO the level
// (bullish for a high sweep, bearish for a low sweep) with body >= 50% of its range and range >= the
// average confirm-TF range. No thick candle → no Model #1; only True MSS can confirm.
export type CrtModel1Candle = "any" | "thick";

export function crtChochOptions(settings: Record<string, unknown>): { reference: CrtChochReferenceMode; maxDelay: number; freshness: number; mss: CrtMssReference; model1Candle: CrtModel1Candle; strongBreak: boolean } {
  const wide = settings.chochWindow === "wide";
  const ours = wide || settings.chochWindow === "standard";
  return {
    // Default = post-sweep-first-break since 2026-11-14 (pre-registered rule on real data: V1 ≥ 5
    // READY and ≥ 0R; True MSS gave 1 READY in 45.5 days). "pre-sweep" stays selectable.
    // Default = "romeo" since 2026-11-28 (pre-registered rule, funnel run 46199531205: V6 6.75 READY,
    // +1.46R mean over shifts 0..3). "pre-sweep" and "post-sweep-first-break" stay selectable.
    reference: settings.chochReference === "pre-sweep" || settings.chochReference === "post-sweep-first-break" ? settings.chochReference : "romeo",
    // Default "source" since 2026-12-07: no candle limit (Candle 3 bounds the entry).
    maxDelay: ours ? (wide ? 24 : CHOCH_MAX_DELAY_CANDLES) : Number.POSITIVE_INFINITY,
    freshness: ours ? (wide ? 32 : CHOCH_FRESHNESS_CANDLES) : Number.POSITIVE_INFINITY,
    // Default "last-swing" since 2026-12-07 (CRT Secrets #5, owner: "kaynağa göre yap");
    // "sequence" (2026-12-03 → 12-07) stays selectable.
    mss: settings.mssReference === "sequence" ? "sequence" : "last-swing",
    model1Candle: settings.model1Candle === "thick" ? "thick" : "any",
    strongBreak: settings.chochBreak === "strong"
  };
}

function directionalCloseThrough(candle: Candle, direction: TradeDirection, level: number, minimumCloseThrough: number): boolean {
  if (candle.closed === false) return false;
  const directionalBody = direction === "short" ? candle.close < candle.open : candle.close > candle.open;
  const closeThrough = direction === "short" ? level - candle.close : candle.close - level;
  return directionalBody && closeThrough >= minimumCloseThrough;
}

// V1 reference: the first post-sweep break event (see CrtChochReferenceMode).
function firstBreakReference(
  candles: Candle[],
  manipulationIndex: number,
  direction: TradeDirection,
  preSweep: SwingPoint | undefined,
  preSweepWing: number,
  range: DealingRange,
  internalMargin: number,
  minimumCloseThrough: number
): SwingPoint | undefined {
  const side: SwingPoint["side"] = direction === "short" ? "low" : "high";
  for (let index = manipulationIndex + 1; index < candles.length; index += 1) {
    const candle = candles[index];
    if (candle.closed === false) break;
    // Post-sweep pivots fully printed before this candle (pivot + its right wing).
    let newest: SwingPoint | undefined;
    for (let pivot = manipulationIndex + 1; pivot <= index - 2; pivot += 1) {
      const previous = candles[pivot - 1];
      const here = candles[pivot];
      const next = candles[pivot + 1];
      const isPivot = side === "high"
        ? here.high > previous.high && here.high >= next.high
        : here.low < previous.low && here.low <= next.low;
      const level = side === "high" ? here.high : here.low;
      const isInternal = side === "high" ? level < range.high - internalMargin : level > range.low + internalMargin;
      if (isPivot && isInternal && directionalCloseThrough(candle, direction, level, minimumCloseThrough)) {
        newest = { side, level, candleIndex: pivot, strength: "minor" };
      }
    }
    if (newest) return newest;
    if (preSweep && index >= preSweep.candleIndex + preSweepWing + 1 && directionalCloseThrough(candle, direction, preSweep.level, minimumCloseThrough)) {
      return preSweep;
    }
  }
  return preSweep;
}

// "sequence" True MSS reference (see CrtMssReference).
export function sequenceMssReference(
  candles: Candle[],
  manipulationIndex: number,
  direction: TradeDirection,
  range: DealingRange,
  internalMargin: number
): SwingPoint | undefined {
  const sweep = candles[manipulationIndex];
  if (!sweep) return undefined;
  const short = direction === "short";
  const sweepExtreme = short ? sweep.high : sweep.low;
  const firstIndex = Math.max(1, manipulationIndex - CHOCH_REFERENCE_LOOKBACK);
  // The High of the sequence is the liquidity the sweep took: the most extreme price on the sweep
  // side in the lookback before the sweep (a "most recent pivot" picked 2-candle micro pivots).
  let swept = -1;
  for (let index = firstIndex; index <= manipulationIndex - 2; index += 1) {
    if (swept < 0 || (short ? candles[index].high > candles[swept].high : candles[index].low < candles[swept].low)) swept = index;
  }
  if (swept < 0) return undefined;
  if (short ? candles[swept].high >= sweepExtreme : candles[swept].low <= sweepExtreme) return undefined;
  let pick: SwingPoint | undefined;
  for (let between = swept + 1; between < manipulationIndex; between += 1) {
    const level = short ? candles[between].low : candles[between].high;
    if (!pick || (short ? level < pick.level : level > pick.level)) {
      pick = { side: short ? "low" : "high", level, candleIndex: between, strength: "minor" };
    }
  }
  if (!pick) return undefined;
  // The Low must be a real pullback: beyond the far end of the High's own candle (a straight
  // staircase into the sweep has no Low to break).
  if (short ? pick.level >= candles[swept].low : pick.level <= candles[swept].high) return undefined;
  const internal = short ? pick.level > range.low + internalMargin : pick.level < range.high - internalMargin;
  return internal ? pick : undefined;
}

// Model #1 level: the body edge of the confirm candle that pierced the extreme (the "thick
// candle"), on the reversal side — its body low for a short, its body high for a long.
function model1Reference(candles: Candle[], manipulationIndex: number, direction: TradeDirection, requireThick = false, averageRange = 0): SwingPoint | undefined {
  const thick = candles[manipulationIndex];
  if (!thick) return undefined;
  if (requireThick) {
    const range = thick.high - thick.low;
    const body = Math.abs(thick.close - thick.open);
    const intoLevel = direction === "short" ? thick.close > thick.open : thick.close < thick.open;
    if (!intoLevel || range <= 0 || body < range * 0.5 || range < averageRange) return undefined;
  }
  return direction === "short"
    ? { side: "low", level: Math.min(thick.open, thick.close), candleIndex: manipulationIndex, strength: "minor" }
    : { side: "high", level: Math.max(thick.open, thick.close), candleIndex: manipulationIndex, strength: "minor" };
}

// "romeo": whichever of Model #1 / True MSS a directional body close breaks first.
function romeoReference(
  candles: Candle[],
  manipulationIndex: number,
  direction: TradeDirection,
  preSweep: SwingPoint | undefined,
  preSweepWing: number,
  minimumCloseThrough: number,
  requireThick = false,
  averageRange = 0
): { swing?: SwingPoint; wing: number; kind?: "model1" | "mss" } {
  const model1 = model1Reference(candles, manipulationIndex, direction, requireThick, averageRange);
  for (let index = manipulationIndex + 1; index < candles.length; index += 1) {
    const candle = candles[index];
    if (candle.closed === false) break;
    if (preSweep && index >= preSweep.candleIndex + preSweepWing + 1 && directionalCloseThrough(candle, direction, preSweep.level, minimumCloseThrough)) return { swing: preSweep, wing: preSweepWing, kind: "mss" };
    if (model1 && directionalCloseThrough(candle, direction, model1.level, minimumCloseThrough)) return { swing: model1, wing: 0, kind: "model1" };
  }
  return preSweep ? { swing: preSweep, wing: preSweepWing, kind: "mss" } : { swing: model1, wing: 0, kind: "model1" };
}

export function detectCrtChoch(input: {
  candles: Candle[];
  swings: SwingPoint[];
  range: DealingRange;
  direction: TradeDirection;
  manipulationIndex: number;
  buffer: number;
  averageRange: number;
  reference?: CrtChochReferenceMode;
  maxDelay?: number;
  freshness?: number;
  mss?: CrtMssReference;
  model1Candle?: CrtModel1Candle;
  strongBreak?: boolean;
}): CrtChochRead {
  const { candles, swings, range, direction, manipulationIndex, buffer, averageRange } = input;
  const maxDelay = input.maxDelay ?? CHOCH_MAX_DELAY_CANDLES;
  const freshness = input.freshness ?? CHOCH_FRESHNESS_CANDLES;
  const swingSide = direction === "short" ? "low" : "high";
  const internalMargin = Math.max(buffer * 2, (range.high - range.low) * 0.04);
  const confirmedSwing = [...swings]
    .filter((point) => point.side === swingSide)
    // A pivot is only knowable after its right wing closes. This prevents replay from using a
    // swing that was discovered after the alleged break.
    .filter((point) => point.candleIndex + CHOCH_SWING_WING <= manipulationIndex)
    .filter((point) => point.candleIndex >= manipulationIndex - CHOCH_REFERENCE_LOOKBACK)
    .filter((point) => point.level <= range.high + buffer && point.level >= range.low - buffer)
    // The opposite CRT boundary is the DOL, not an internal character-shift level. Using it
    // as ChoCH asks price to break the target before entry and creates impossible plans.
    .filter((point) => direction === "short"
      ? point.level > range.low + internalMargin
      : point.level < range.high - internalMargin)
    .sort((a, b) => b.candleIndex - a.candleIndex)[0];
  // True MSS (CRT Secrets): the confirmation breaks the structure that stood BEFORE the sweep —
  // the last internal swing on the far side (a swing LOW for a short; mirror for a long). Because
  // the reference is fixed by the sweep candle, it cannot move on later scans: a post-sweep
  // micro-pivot used to take its place every time price made a new one, which re-wrote the entry
  // of filled trades and turned open trades into WATCH (audit B3/B4, 2026-11-14).
  const preSweep = input.mss === "sequence"
    ? sequenceMssReference(candles, manipulationIndex, direction, range, internalMargin)
    : confirmedSwing ?? internalShiftReference(candles, manipulationIndex, swingSide, range, internalMargin);
  const preSweepWing = input.mss === "sequence" ? 1 : confirmedSwing ? CHOCH_SWING_WING : 1;
  const minimumCloseThrough = Math.max(buffer * 0.1, averageRange * 0.03);
  const romeo = input.reference === "romeo" ? romeoReference(candles, manipulationIndex, direction, preSweep, preSweepWing, minimumCloseThrough, input.model1Candle === "thick", averageRange) : undefined;
  const swing = romeo
    ? romeo.swing
    : input.reference === "post-sweep-first-break"
      ? firstBreakReference(candles, manipulationIndex, direction, preSweep, preSweepWing, range, internalMargin, minimumCloseThrough)
      : preSweep;
  if (!swing) return {};

  const reference = { level: swing.level, candleIndex: swing.candleIndex };
  const referenceWing = romeo ? romeo.wing : swing === preSweep ? preSweepWing : 1;
  const kind = romeo?.kind;
  const firstBreakIndex = Math.max(manipulationIndex + 1, swing.candleIndex + referenceWing + 1);
  // Sweep -> shift must be one delivery sequence: the break search ends CHOCH_MAX_DELAY_CANDLES
  // after the manipulation candle.
  const lastBreakIndex = Math.min(candles.length - 1, manipulationIndex + maxDelay);
  let structuralBreak: CrtChochRead["structuralBreak"];
  for (let index = firstBreakIndex; index <= lastBreakIndex; index += 1) {
    const candle = candles[index];
    if (candle.closed === false) continue;
    const directionalBody = direction === "short" ? candle.close < candle.open : candle.close > candle.open;
    const closeThrough = direction === "short" ? swing.level - candle.close : candle.close - swing.level;
    const candleRange = Math.max(candle.high - candle.low, 0.000001);
    const bodyRatio = Math.abs(candle.close - candle.open) / candleRange;
    const rangeAtr = candleRange / Math.max(averageRange, 0.000001);
    if (!directionalBody || closeThrough < minimumCloseThrough) continue;
    // Only the FIRST close through the protecting swing can be the character change. If that
    // first break is already stale, the character changed long ago — a fresher re-close of the
    // same level is the new trend's continuation, never this raid's ChoCH. Stop, don't skip.
    if (index < candles.length - freshness) break;
    structuralBreak ??= {
      level: swing.level,
      candleIndex: index,
      referenceCandleIndex: swing.candleIndex,
      bodyRatio,
      rangeAtr,
      ...(kind ? { kind } : {})
    };
    // Source (default): a directional body close through the level confirms. Old "strong" mode: a
    // strong displacement close confirms by itself; a weaker close only with a linked shift FVG.
    if (input.strongBreak && (bodyRatio < 0.5 || rangeAtr < 0.8)) continue;
    return {
      reference,
      structuralBreak,
      confirmation: {
        level: swing.level,
        candleIndex: index,
        referenceCandleIndex: swing.candleIndex,
        bodyRatio,
        rangeAtr,
        ...(kind ? { kind } : {})
      }
    };
  }
  return { reference, structuralBreak };
}

function chochForAnchor(anchor: AnchorCtx, direction: TradeDirection, manipulation: CrtSetup["manipulation"], buffer: number, options: ReturnType<typeof crtChochOptions>): CrtChochRead {
  // No manipulation (WATCH only): read the recent structure, as before.
  const manipulationIndex = manipulation?.candleIndex ?? Math.max(0, anchor.confirmCandles.length - (Number.isFinite(options.freshness) ? options.freshness : CHOCH_FRESHNESS_CANDLES));
  return detectCrtChoch({
    reference: options.reference,
    maxDelay: options.maxDelay,
    freshness: options.freshness,
    mss: options.mss,
    model1Candle: options.model1Candle,
    strongBreak: options.strongBreak,
    candles: anchor.confirmCandles,
    swings: anchor.swings,
    range: anchor.range,
    direction,
    manipulationIndex,
    buffer,
    averageRange: anchor.averageRange
  });
}

function isGapPoi(poi: CrtPoi | undefined): boolean {
  return Boolean(poi && (poi.type === "fvg" || poi.label.toUpperCase().includes("FVG")));
}

function isShiftFvg(poi: CrtPoi | undefined, shift: CrtSetup["choch"]): boolean {
  if (!poi || !shift || !isGapPoi(poi) || typeof poi.candleIndex !== "number") return false;
  // FairValueGap.candleIndex is the third candle of the three-candle gap. The displacement
  // candle is therefore one bar earlier; allow one bar either side of the shift close.
  return poi.candleIndex >= shift.candleIndex && poi.candleIndex <= shift.candleIndex + 2;
}

function poiForAnchor(anchor: AnchorCtx, direction: TradeDirection, manipulation: CrtSetup["manipulation"], shift: CrtSetup["choch"]): CrtPoi | undefined {
  // SOP step 7: the entry POI is the FVG/OB the raid's reversal leg leaves behind — an old
  // zone from prior structure is a different trade, and a synthetic OTE is not a POI at all.
  if (!manipulation) return undefined;
  const candles = anchor.confirmCandles;
  const range = anchor.range;
  const pois: CrtPoi[] = [
    ...anchor.fvgs.map((gap): CrtPoi => ({
      type: gap.mitigated ? "breaker" : "fvg",
      direction: gap.direction,
      low: gap.low,
      high: gap.high,
      midpoint: gap.midpoint,
      candleIndex: gap.candleIndex,
      mitigated: gap.mitigated,
      label: gap.mitigated ? "Breaker / mitigated FVG" : "FVG"
    })),
    ...anchor.orderBlocks.map((block): CrtPoi => ({
      type: block.mitigated ? "breaker" : "ob",
      direction: block.direction,
      low: block.low,
      high: block.high,
      midpoint: block.midpoint,
      candleIndex: block.candleIndex,
      mitigated: block.mitigated,
      label: block.mitigated ? "Breaker Block" : "Order Block"
    }))
  ];
  const priority: Record<CrtPoi["type"], number> = { fvg: 0, ob: 1, breaker: 2, ote: 3 };
  return pois
    .filter((poi) => poi.direction === direction)
    .filter((poi) => (poi.candleIndex ?? -1) >= manipulation.candleIndex)
    .filter((poi) => !shift || (poi.candleIndex ?? 0) <= shift.candleIndex + 2)
    .filter((poi) => poi.midpoint <= range.high && poi.midpoint >= range.low)
    .sort((a, b) => {
      const aLinked = isShiftFvg(a, shift) ? 0 : 1;
      const bLinked = isShiftFvg(b, shift) ? 0 : 1;
      return aLinked - bLinked || priority[a.type] - priority[b.type] || (b.candleIndex ?? 0) - (a.candleIndex ?? 0);
    })[0];
}

export function findCrtEntryRetestIndex(
  candles: Candle[],
  entry: number,
  afterIndex: number,
  zone?: { low: number; high: number },
  closeSide?: TradeDirection
): number | undefined {
  const index = candles.findIndex((candle, candleIndex) => candleIndex > afterIndex && (zone
    ? candle.low <= zone.high && candle.high >= zone.low
    : candle.low <= entry && candle.high >= entry)
    // entryConfirm "close": the candle that traded the entry must also CLOSE on the trade side.
    && (!closeSide || (closeSide === "short" ? candle.close < entry : candle.close > entry)));
  return index >= 0 ? index : undefined;
}

// CRT Secrets: ONLY Candle 3 is traded. C3 = the range-TF candle right after the raid candle (C2).
// The entry (retest fill) must happen inside C3's time window: a retest during C2 does not count
// (C2 has not closed yet), and once C3 is over the setup is done — C4 and later are not traded.
// The market's own structure one timeframe above the setup's range (1D → weekly, 1W → monthly; 1M is the top):
// lower highs + lower lows = falling, higher highs + higher lows = rising, anything mixed = no verdict.
export function marketAgainst(context: Pick<MarketContext, "biasDetail">, rangeTf: AnchorSpec["rangeTf"], direction: TradeDirection): boolean {
  const above = rangeTf === "4h" ? "daily" : rangeTf === "1d" ? "weekly" : rangeTf === "1w" ? "monthly" : undefined;
  const bias = above ? context.biasDetail?.[above]?.bias : undefined;
  return bias === (direction === "long" ? "bearish" : "bullish");
}

export type Candle3Window = { start: number; end: number; shift: number };

function nextRangeOpen(time: number, rangeTf: AnchorSpec["rangeTf"]): number {
  if (rangeTf === "1M") {
    const date = new Date(time);
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
  }
  return time + timeframeToMs(rangeTf);
}

export function candle3Window(rangeCandles: Candle[], raid: { time: number; closed: boolean } | undefined, rangeTf: AnchorSpec["rangeTf"], crypto = false): Candle3Window | undefined {
  if (!raid?.closed) return undefined;
  const raidIndex = rangeCandles.findIndex((candle) => candle.time === raid.time);
  if (raidIndex < 0) return undefined;
  let start = rangeCandles[raidIndex + 1]?.time ?? nextRangeOpen(raid.time, rangeTf);
  // FX/gold/NAS have no Saturday or Sunday daily candle: Friday's CRT gets its Candle 3 on Monday.
  while (rangeTf === "1d" && !crypto && [0, 6].includes(new Date(start).getUTCDay())) start = nextRangeOpen(start, rangeTf);
  const end = rangeCandles[raidIndex + 2]?.time ?? nextRangeOpen(start, rangeTf);
  // FX/gold/NAS weekly/monthly candles are labelled by trade date (Monday / the 1st, 00:00 UTC) while
  // their New York sessions open the evening before; +12h puts a confirm candle on its trade day.
  // Crypto weeks and months open at 00:00 UTC exactly: with the shift Sunday 12:00 counted as Candle 3
  // although C2 was still open (found by scripts/trade-audit.ts, 2026-12-22).
  const shift = !crypto && (rangeTf === "1w" || rangeTf === "1M") ? 12 * 60 * 60 * 1000 : 0;
  return { start, end, shift };
}

// candle3Plus "on" (measurement only, 2026-12-22, owner approved the definition): Romeo "Key levels that
// actually work" (10:46) "I look for entries in candle three plus". The entry window runs from C3's open
// to the end of the 6th range candle after C2 (C3 included). A range candle closing outside C1 already
// drops the raid (raidStillActive); T2 traded before a post-C3 entry ends the setup (buildAnchorSetup).
export const CANDLE3_PLUS_CANDLES = 6;
export function candle3PlusWindow(rangeCandles: Candle[], raid: { time: number; closed: boolean } | undefined, rangeTf: AnchorSpec["rangeTf"], crypto = false): Candle3Window | undefined {
  const base = candle3Window(rangeCandles, raid, rangeTf, crypto);
  if (!base || !raid) return undefined;
  const raidIndex = rangeCandles.findIndex((candle) => candle.time === raid.time);
  const known = rangeCandles[raidIndex + CANDLE3_PLUS_CANDLES + 1]?.time;
  if (typeof known === "number") return { ...base, end: known };
  let index = Math.min(rangeCandles.length - 1, raidIndex + CANDLE3_PLUS_CANDLES);
  let end = rangeCandles[index].time;
  for (; index <= raidIndex + CANDLE3_PLUS_CANDLES; index += 1) end = nextRangeOpen(end, rangeTf);
  return { ...base, end };
}

// How far into Candle 3 a confirm candle sits: 0 = C3 open, 1 = C3 close.
export function candle3Progress(window: Candle3Window, candleTime: number): number {
  return (candleTime + window.shift - window.start) / Math.max(window.end - window.start, 1);
}

// Measurement only (c3FirstQuarter: "skip", 2026-12-28, default off): Romeo CIC #4 "avoid trading the first third
// or the first quarter of the candle and wait for a manipulation". When Candle 3's first quarter is over; an
// FX/gold/NAS week trades five days, not seven. `open` = C3's first confirm candle.
export function candle3QuarterEnd(window: Candle3Window, open: number, rangeTf: AnchorSpec["rangeTf"], crypto = false): number {
  const length = rangeTf === "1w" && !crypto ? 5 * 24 * 60 * 60 * 1000 : window.end - window.start;
  return open + length / 4;
}

export function inCandle3(window: Candle3Window, candleTime: number): "before" | "inside" | "after" {
  const t = candleTime + window.shift;
  return t < window.start ? "before" : t < window.end ? "inside" : "after";
}

function targetDol(anchor: AnchorCtx, direction: TradeDirection, entry: number): number | undefined {
  // CRT distribution target = the opposite side of Candle 1 (CRT Secrets T2). No fallback: a
  // setup whose entry is already past it has no real draw and no trade. (The old fallback to the
  // anchor bias draw level never applied to READY — the entry is always inside the range once a
  // ChoCH exists — and is not in the source; removed 2026-11-14, audit B10.)
  const rangeTarget = direction === "short" ? anchor.range.low : anchor.range.high;
  if (!(direction === "short" ? rangeTarget < entry : rangeTarget > entry)) return undefined;
  // Measurement only (t2Target: "c1-open"): Romeo "What is CRT" T2A = Candle 1's open, T2B = the
  // opposite end, "whichever one hits, the CRT is completed". C1's open is reached first when it
  // sits past EQ on the way to the opposite end; otherwise T2 stays the opposite end.
  const open = anchor.range.open;
  if (anchor.t2C1Open && typeof open === "number") {
    const pastEq = direction === "short" ? open < anchor.range.midpoint && open > rangeTarget : open > anchor.range.midpoint && open < rangeTarget;
    if (pastEq) return open;
  }
  return rangeTarget;
}

function executionCostStress(settings: StrategyInput["settings"]): ExecutionCostStress {
  if (settings.useExecutionCosts === false) return "off";
  return settings.slippageStress === "high" ? "high" : "normal";
}

// Romeo Entry B alternative (strategy setting entryModel: "ote"): the 62% retracement of the
// shift leg — from the sweep extreme to the leg's far end at the ChoCH close — when it sits deeper
// (closer to the stop) than the FVG/ChoCH entry. Measured as a variant; not the default.
function oteEntryLevel(anchor: AnchorCtx, direction: TradeDirection, choch: NonNullable<CrtSetup["choch"]>, manipulationIndex: number | undefined): number | undefined {
  if (typeof manipulationIndex !== "number" || choch.candleIndex <= manipulationIndex) return undefined;
  const leg = anchor.confirmCandles.slice(manipulationIndex, choch.candleIndex + 1);
  if (leg.length < 2) return undefined;
  const extreme = direction === "short" ? Math.max(...leg.map((candle) => candle.high)) : Math.min(...leg.map((candle) => candle.low));
  const far = direction === "short" ? Math.min(...leg.map((candle) => candle.low)) : Math.max(...leg.map((candle) => candle.high));
  return far + (extreme - far) * 0.62;
}

function entryLevelForAnchor(anchor: AnchorCtx, direction: TradeDirection, choch: CrtSetup["choch"], poi: CrtPoi | undefined, ote?: { manipulationIndex?: number }): number {
  const latest = anchor.confirmCandles[anchor.confirmCandles.length - 1];
  const insideRange = (level: number) => level <= anchor.range.high && level >= anchor.range.low;
  if (!choch) return poi?.midpoint ?? latest.close;
  // CRT entry is the first executable FVG tap, not a mandatory CE/midpoint fill. For a
  // bullish FVG price returns from above into the high edge; for a bearish FVG it returns
  // from below into the low edge. Requiring the exact midpoint missed valid taps while the
  // UI correctly described the whole box as the entry area.
  const poiEntry = poi && isGapPoi(poi)
    ? direction === "long" ? poi.high : poi.low
    : poi?.midpoint;
  const base = poi && typeof poiEntry === "number" && insideRange(poiEntry) && (direction === "short" ? poiEntry > choch.level : poiEntry < choch.level)
    ? poiEntry
    : choch.level;
  const oteLevel = ote ? oteEntryLevel(anchor, direction, choch, ote.manipulationIndex) : undefined;
  return typeof oteLevel === "number" && insideRange(oteLevel) && (direction === "short" ? oteLevel > base : oteLevel < base) ? oteLevel : base;
}

export function selectCrtEntry(input: {
  choch: CrtSetup["choch"];
  poi?: CrtPoi;
  plannedRetestEntry: number;
  retestIndex?: number;
  confirmationClose?: number;
}): {
  entry: number;
  entrySource: TradePlan["entrySource"];
  entryStatus: TradePlan["entryStatus"];
  retested: boolean;
} {
  const { choch, poi, plannedRetestEntry, retestIndex, confirmationClose } = input;
  if (choch && typeof retestIndex === "number") {
    return {
      entry: plannedRetestEntry,
      entrySource: poi ? "poi-retest" : "choch-close",
      entryStatus: "confirmed",
      retested: true
    };
  }

  // A ChoCH close WITHOUT a retest never confirms the entry (input.confirmationClose is
  // deliberately ignored). Measured 2026-07-15 (12 symbols, 30d): direct-from-close entries ran
  // -0.46R over 5 trades while retest-based entries made +0.56R over 6, and the doctrine says the
  // displaced close is never chased. The plan stays visible (WATCH) at the retest level and only
  // confirms when price actually returns. This guard was silently removed in b60d381 (a live/replay
  // alignment commit) and restored 2026-07-22 by owner decision — see retest-mandatory-for-entry.
  void confirmationClose;
  return {
    entry: plannedRetestEntry,
    entrySource: choch || poi ? (poi ? "poi-retest" : "choch-close") : "fallback-close",
    entryStatus: choch || poi ? "pending" : "fallback",
    retested: false
  };
}

function buildAnchorPlan(context: MarketContext, anchor: AnchorCtx, direction: TradeDirection, turtleSoup: TurtleSoupPattern | undefined, manipulation: CrtSetup["manipulation"], choch: CrtSetup["choch"], poi: CrtPoi | undefined, retestIndex: number | undefined, minimumRR: number, buffer: number, stress: ExecutionCostStress, fillClose?: number, plannedEntry?: number): TradePlan {
  const candles = anchor.confirmCandles;
  const plannedRetestEntry = fillClose ?? plannedEntry ?? entryLevelForAnchor(anchor, direction, choch, poi);
  const confirmationClose = choch ? candles[choch.candleIndex]?.close : undefined;
  const entryDecision = selectCrtEntry({ choch, poi, plannedRetestEntry, retestIndex, confirmationClose });
  const { entry, entrySource, entryStatus } = entryDecision;
  // Stop must sit on the loss side of the entry.
  const manipulationStop = manipulation
    ? direction === "short" ? manipulation.level + buffer : manipulation.level - buffer
    : undefined;
  const manipulationStopValid = typeof manipulationStop === "number"
    && (direction === "short" ? manipulationStop > entry : manipulationStop < entry);
  const structuralStopSource: StopSource = manipulationStopValid ? "manipulation" : "swing";
  const structuralStop = manipulationStopValid && typeof manipulationStop === "number"
    ? manipulationStop
    : direction === "short" ? anchor.range.high + buffer : anchor.range.low - buffer;
  const structuralStopValid = direction === "short" ? structuralStop > entry : structuralStop < entry;
  const minimumRiskFloor = Math.max(
    anchor.atr * RISK_FLOOR_ATR_MULTIPLIER,
    anchor.averageRange * RISK_FLOOR_AVERAGE_RANGE_MULTIPLIER,
    SYMBOL_SPEC[context.symbol].minBuffer * 2
  );
  const useRiskFloor = structuralStopValid && Math.abs(entry - structuralStop) < minimumRiskFloor;
  // Widen away from the entry only. This preserves a valid manipulation/structure stop; an
  // already-invalid structural stop is deliberately left untouched so geometry validation can
  // reject the setup instead of manufacturing a plausible-looking plan.
  const stopLoss = useRiskFloor
    ? direction === "short" ? entry + minimumRiskFloor : entry - minimumRiskFloor
    : structuralStop;
  const stopSource: StopSource = useRiskFloor ? "volatility-floor" : structuralStopSource;
  const riskDistance = Math.max(Math.abs(entry - stopLoss), 0.000001);
  // CRT management is deterministic: TP1 is the anchor range equilibrium (0.5), never a
  // synthetic "POC" inferred from candle touches.
  const tp1 = anchor.range.midpoint;
  const realTarget = targetDol(anchor, direction, entry);
  const tp2 = realTarget ?? tp1;
  const costs = estimateExecutionCosts({ symbol: context.symbol, entry, stopLoss, target: tp2, stress });
  const managementCosts = estimateExecutionCosts({ symbol: context.symbol, entry, stopLoss, target: tp1, stress });
  const planWarnings = [
    ...(turtleSoup ? [`${anchor.spec.confirmTf} Turtle Soup ek kalite teyidi var.`] : []),
    `CRT ${anchor.spec.rangeTf} range ${formatPrice(anchor.range.low)}-${formatPrice(anchor.range.high)}; confirmation ${anchor.spec.confirmTf}.`,
    `T1 EQ ${formatPrice(tp1)}: %50 kâr al, kalan stop yerinde; T2 DOL/TP ${formatPrice(tp2)}.`,
    ...(useRiskFloor
      ? [`Structure stop gürültü bandında kaldı; risk tabanı ${formatPrice(minimumRiskFloor)} uygulandı.`]
      : [`Stop ${structuralStopSource === "manipulation" ? "manipulation wick" : "CRT structure"} dışına ${formatPrice(buffer)} buffer ile kondu.`]),
    ...(costs.netRR < minimumRR
      ? [`DOL/TP net RR ${costs.netRR.toFixed(2)}, minimum ${minimumRR}. READY değil.`]
      : [`T2 DOL net RR ${costs.netRR.toFixed(2)}; T1 EQ'da %50 kâr (EQ net RR ${managementCosts.netRR.toFixed(2)}), kalan stop yerinde.`]),
    ...(!choch ? [`${anchor.spec.confirmTf} ChoCH/Just mum kapanışı bekleniyor.`] : []),
    // Retest zorunlu (retest-mandatory-for-entry): ChoCH var ama retest yoksa plan WATCH'ta bekler.
    ...(choch && entryStatus === "pending" ? [`ChoCH kapandı; giriş ${formatPrice(entry)} retest teması + işlem yönünde mum kapanışı bekleniyor (kapanış kovalanmaz).`] : [])
  ];

  return {
    entry,
    entrySource,
    entryStatus,
    entryModel: {
      source: entrySource,
      status: entryStatus,
      level: entry,
      retested: entryDecision.retested,
      cisdConfirmed: Boolean(choch),
      fairValueGap: poi?.type === "fvg" || poi?.type === "breaker"
        ? { direction: poi.direction, low: poi.low, high: poi.high, midpoint: poi.midpoint, candleIndex: poi.candleIndex ?? 0, mitigated: poi.mitigated }
        : undefined,
      warnings: entryStatus === "confirmed"
        ? []
        : !choch
          ? [`${anchor.spec.confirmTf} ChoCH/Just kapanışı bekleniyor.`]
          : [`ChoCH sonrası ${formatPrice(entry)} retest teması bekleniyor.`]
    },
    stopLoss,
    targets: [tp1, tp2],
    invalidation: stopLoss,
    // Exit model: T1 half at EQ (stop stays), T2 rest at DOL. rr = DOL net RR (headline + READY
    // gate); managementRR/extensionRR carry the EQ (T1) net RR.
    rr: costs.netRR,
    grossRR: costs.grossRR,
    managementRR: managementCosts.netRR,
    extensionRR: managementCosts.netRR,
    minimumRR,
    riskDistance,
    stopSource,
    stopBuffer: buffer,
    targetSource: "crt-dol",
    executionCosts: costs,
    planWarnings
  };
}

export function isCrtPlanGeometryValid(direction: TradeDirection, plan: TradePlan): boolean {
  const finalTarget = plan.targets[1] ?? plan.targets[0];
  if (![plan.entry, plan.stopLoss, finalTarget, plan.riskDistance, plan.rr].every(Number.isFinite)) return false;
  if (plan.riskDistance <= 0 || typeof finalTarget !== "number") return false;
  const stopValid = direction === "short" ? plan.stopLoss > plan.entry : plan.stopLoss < plan.entry;
  const targetValid = direction === "short" ? finalTarget < plan.entry : finalTarget > plan.entry;
  return stopValid && targetValid;
}

// STEP 8: after the raid, price must reprice aggressively. Scans every confirmation candle
// since the manipulation (not just a trailing window) so a valid displacement cannot age out
// while the ChoCH is still fresh.
function displacementSince(anchor: AnchorCtx, direction: TradeDirection, fromIndex: number): "none" | "medium" | "strong" {
  const candles = anchor.confirmCandles;
  let best: "none" | "medium" | "strong" = "none";
  for (let index = Math.max(1, fromIndex); index < candles.length; index += 1) {
    const candle = candles[index];
    if ((direction === "long") !== (candle.close > candle.open)) continue;
    const range = Math.max(candle.high - candle.low, 0.000001);
    const bodyRatio = Math.abs(candle.close - candle.open) / range;
    const rangeAtr = range / Math.max(anchor.averageRange, 0.000001);
    if (bodyRatio >= 0.58 && rangeAtr >= 1.05) {
      if (rangeAtr >= 1.6 && bodyRatio >= 0.7) return "strong";
      best = "medium";
    }
  }
  return best;
}

// Score communicates quality; it never redefines the CRT model. It feeds ONLY the grade
// (readyEligible has no score threshold). Split so the grade actually varies (2026-09-26):
//   base 12 + CORE 58 (manipulation 20, ChoCH 18, exit/DOL net RR 20) = 70 → B
//   QUALITY up to 31 (HTF alignment 6, SMT 5, location tier 5, reference candle 6,
//   displacement 4, linked shift FVG/retest 3, range respect 2) → A / A+ only with evidence.
//   (Killzone/session/key-open items were removed 2026-10-02: the source rejects clock rules.) Before this split the core alone summed to 100 and every READY setup printed A+.
export function scoreCrtSetup(input: {
  manipulation: boolean;
  choch: boolean;
  rr: number;
  minimumRR: number;
  htfAlignment: Pick<CrtHtfAlignment, "aligned" | "fullyAligned">;
  smtAligned: boolean;
  locationTier: CrtSetup["locationTier"];
  referenceCandleScore?: number;
  displacementStrength: CrtSetup["displacementStrength"];
  shiftFvgOrRetest: boolean;
  rangeRespect: boolean;
  pdAligned: boolean;
}): number {
  const core = 12
    + (input.manipulation ? 20 : 0)
    + (input.choch ? 18 : 0)
    // Exit (DOL) net RR clearing the READY gate; partial credit below it.
    + (input.rr >= input.minimumRR ? 20 : Math.max(0, Math.min(19, Math.round(input.rr * 10))));
  const quality = (input.htfAlignment.fullyAligned ? 6 : input.htfAlignment.aligned ? 3 : 0)
    + (input.smtAligned ? 5 : 0)
    + (input.locationTier === "weekly" ? 5 : input.locationTier === "daily" ? 4 : input.locationTier === "fvg" ? 2 : 0)
    // reference_candle_score: an A imbalance range candle earns ~6, a D/arbitrary candle ~1.
    + Math.round(((input.referenceCandleScore ?? 0) / 100) * 6)
    + (input.displacementStrength === "strong" ? 4 : input.displacementStrength === "medium" ? 2 : 0)
    + (input.shiftFvgOrRetest ? 3 : 0)
    + (input.rangeRespect ? 2 : 0);
  // Wrong-half entry costs score (not a second veto — pdAligned already gates READY).
  return Math.max(0, Math.min(100, core + quality - (input.pdAligned ? 0 : 8)));
}

function buildAnchorSetup(context: MarketContext, settings: StrategyInput["settings"], anchor: AnchorCtx): CrtSetup | undefined {
  // CRT's RR gate is the exit's (EQ) net RR; the generic `minimumRR` rule belongs to
  // strategies whose exit is the final target.
  const minimumRR = typeof settings.exitMinimumRR === "number" ? settings.exitMinimumRR : DEFAULT_EXIT_MINIMUM_RR;
  const picked = directionForAnchor(context, anchor);
  if (!picked) return undefined;
  const { direction, source: directionSource } = picked;
  const buffer = symbolBuffer(anchor, context.symbol, settings.stopProfile);
  const turtleSoup = anchor.turtleSoup?.direction === direction ? anchor.turtleSoup : undefined;
  // Turtle Soup is optional evidence only. It must never replace the anchor's real HTF raid,
  // otherwise an unrelated recent LTF wick rewrites the manipulation time, stop and sequence.
  // Owner decision 2026-12-22 (gross R, both long tests: 2y +22.94 → +35.58, 4y crypto +39.56 → +63.28):
  // a Candle 3 that trades beyond Candle 2's extreme before the entry is a deeper sweep, the CRT stays
  // valid and the stop sits at that new extreme. c3BeyondC2: "invalidate" = the 2026-12-07 rule
  // (CRT void, stop at C2's extreme; CRT Secrets #7), measurement only.
  const c3VoidsBeyondC2 = settings.c3BeyondC2 === "invalidate";
  const rawManipulation = manipulationForAnchor(anchor, direction, c3VoidsBeyondC2);
  // Live == replay (2026-09-26): every STATE change (sweep, retest, EQ consumed) is read from
  // CLOSED confirm candles. The forming candle only tells where price is now; it used to let
  // live READY appear mid-candle, which replay (closed candles only) could never reproduce.
  // Default "close" since 2026-11-28 (CRT Secrets: no trade before the close); "touch" = old fill.
  const entryAtClose = settings.entryConfirm !== "touch";
  // Only Candle 3 is traded: the retest search starts at C3's first confirm candle and a fill
  // after C3 closed is no entry.
  const c3Own = anchor.raid?.direction === direction ? candle3Window(anchor.rangeCandles, anchor.raid, anchor.spec.rangeTf, isCryptoSymbol(context.symbol)) : undefined;
  const c3Plus = settings.candle3Plus === "on";
  const c3 = c3Own && c3Plus ? candle3PlusWindow(anchor.rangeCandles, anchor.raid, anchor.spec.rangeTf, isCryptoSymbol(context.symbol)) : c3Own;
  const c3FirstIndex = c3 ? anchor.confirmCandles.findIndex((candle) => inCandle3(c3, candle.time) !== "before") : -1;
  const chochOptions = crtChochOptions(settings);
  // Measurement only (2026-12-22, owner asked to measure; default off): entryReclaim "inside" — after the
  // sweep's extreme a closed confirm candle must close back inside C1 before (or as) the entry. A deeper
  // Candle 3 sweep can otherwise confirm and fill while price is still outside C1 (XRPUSD 1D 2026-12-21).
  const reclaimEdge = settings.entryReclaim === "inside" && anchor.raid?.direction === direction
    ? (direction === "short" ? anchor.range.high : anchor.range.low)
    : undefined;
  // c3FirstQuarter "skip": the entry (a confirm candle's close) waits until C3's first quarter is over.
  const quarterEnd = settings.c3FirstQuarter === "skip" && c3Own && c3FirstIndex >= 0
    ? candle3QuarterEnd(c3Own, anchor.confirmCandles[c3FirstIndex].time, anchor.spec.rangeTf, isCryptoSymbol(context.symbol))
    : undefined;
  const confirmMs = timeframeToMs(anchor.spec.confirmTf);
  const quarterOver = (index: number) => quarterEnd === undefined || anchor.confirmCandles[index].time + confirmMs >= quarterEnd;
  const quarterFirstIndex = quarterEnd === undefined ? undefined : anchor.confirmCandles.findIndex((_, index) => index >= c3FirstIndex && quarterOver(index));
  const readEntry = (manipulation: CrtSetup["manipulation"]) => {
    const chochRead = chochForAnchor(anchor, direction, manipulation, buffer, chochOptions);
    const structuralShift = chochRead.structuralBreak ?? chochRead.confirmation;
    const poi = poiForAnchor(anchor, direction, manipulation, structuralShift);
    const linkedShiftFvg = isShiftFvg(poi, structuralShift);
    // A strong closed internal break is the confirmation. A linked FVG may validate a weaker
    // break, but absence of an FVG must never erase an otherwise valid ChoCH.
    const choch = chochRead.confirmation ?? (linkedShiftFvg ? structuralShift : undefined);
    const oteOption = settings.entryModel === "ote" ? { manipulationIndex: manipulation?.candleIndex } : undefined;
    const plannedEntry = entryLevelForAnchor(anchor, direction, choch, poi, oteOption);
    const reclaimIndex = typeof reclaimEdge === "number" && manipulation
      ? anchor.confirmCandles.findIndex((candle, index) => index >= manipulation.candleIndex && candle.closed !== false
        && (direction === "short" ? candle.close < reclaimEdge : candle.close > reclaimEdge))
      : undefined;
    const reclaimedBy = (index: number) => reclaimIndex === undefined || (reclaimIndex >= 0 && reclaimIndex <= index);
    const retestKnownIndex = choch && reclaimIndex !== -1 && quarterFirstIndex !== -1
      ? Math.max(choch.candleIndex, poi?.candleIndex ?? choch.candleIndex, c3 && c3FirstIndex >= 0 ? c3FirstIndex - 1 : -1, (reclaimIndex ?? 0) - 1, (quarterFirstIndex ?? 0) - 1)
      : undefined;
    const retestFound = typeof retestKnownIndex === "number" && (!c3 || c3FirstIndex >= 0)
      // The fill needs price to reach the ENTRY itself. Touching the FVG's far edge used to count
      // although the entry (the ChoCH level) was never traded (audit B2, 2026-11-14).
      ? findCrtEntryRetestIndex(anchor.confirmCandles, plannedEntry, retestKnownIndex, undefined, entryAtClose ? direction : undefined)
      : undefined;
    // Romeo Entry A (strategy setting entryModel: "model1-close", DEFAULT since 2026-12-06): when the
    // confirmation is Model #1 and its closing candle sits inside Candle 3, the entry is that close
    // itself — no retest. A Model #1 close during C2 is no entry (only C3 is traded): Entry B applies.
    const chochCandle = choch ? anchor.confirmCandles[choch.candleIndex] : undefined;
    // Default since 2026-12-06 (pre-registered rule, funnel run 47697619843: V12 22.50 READY, +3.37R
    // mean over shifts 0..3). entryModel "retest" (or "ote") = Entry B only.
    // entryModel "break-close" (measurement only, 2026-12-12, Romeo channel: MPS entry at the break
    // candle's close): the same close entry for a True MSS break too, not only Model #1.
    const entryA = settings.entryModel ?? "model1-close";
    const model1Entry = Boolean(((entryA === "model1-close" && choch?.kind === "model1") || (entryA === "break-close" && (choch?.kind === "model1" || choch?.kind === "mss"))) && c3 && chochCandle
      && chochCandle.closed !== false && inCandle3(c3, chochCandle.time) === "inside" && reclaimedBy(choch!.candleIndex) && quarterOver(choch!.candleIndex));
    const retestFoundOrA = model1Entry ? choch!.candleIndex : retestFound;
    const retestIndex = typeof retestFoundOrA === "number" && c3 && inCandle3(c3, anchor.confirmCandles[retestFoundOrA].time) === "after"
      ? undefined
      : retestFoundOrA;
    return { chochRead, structuralShift, poi, linkedShiftFvg, choch, plannedEntry, chochCandle, model1Entry, retestIndex };
  };
  // The sweep candle and the True MSS order (CRT Secrets #5: Low → High → Lower Low (sweep) → the break).
  // (a) Owner decision 2026-12-07: the sweep candle is the one that made the sweep's EXTREME, not the
  //     first one past the edge — Model #1's body and True MSS's "last high before the low" are read
  //     from it. Without a break yet, each new extreme gets its turn as the sweep candle.
  // (b) The break must come after that extreme: a new extreme after the break and before the entry
  //     voids the break and the sequence restarts there (2026-12-07, real data: NAS100 1W→4H). Bounded
  //     by the entry, so a filled trade never moves.
  // sweepCandle: "first-pierce" / sweepRestart: "off" = old readings (measurement only).
  const extremeSweep = settings.sweepCandle !== "first-pierce";
  const lastClosedConfirm = anchor.confirmCandles.length - 1;
  let manipulation = rawManipulation;
  let read = readEntry(manipulation);
  for (let guard = 0; manipulation && guard < 96; guard += 1) {
    let next: number | undefined;
    if (extremeSweep) {
      next = read.choch
        ? crtSweepExtremeIndex(anchor.confirmCandles, direction, manipulation.candleIndex, read.choch.candleIndex)
        : crtNextExtremeIndex(anchor.confirmCandles, direction, manipulation.candleIndex, lastClosedConfirm);
      if (next === manipulation.candleIndex) next = undefined;
    }
    if (typeof next !== "number" && read.choch && settings.sweepRestart !== "off") {
      next = crtSweepRestartIndex(anchor.confirmCandles, direction, manipulation.candleIndex, read.choch.candleIndex, read.retestIndex);
    }
    if (typeof next !== "number" || next <= manipulation.candleIndex) break;
    manipulation = { ...manipulation, candleIndex: next };
    read = readEntry(manipulation);
  }
  // Kiss of Death (measurement only, 2026-12-14; owner approved after the source study in
  // knowledge/strategies/crt_romeo_channel_2026-12.md): once EQ (T1) traded before any entry, Romeo
  // keeps fading every counter move on the way to the opposing end (CRT Secrets ep.2, ep.8 "both are
  // valid", tape-reading). The Kiss of Death is the final counter turtle soup: after the EQ touch a
  // confirm swing high (short; low for long) forms, a later CLOSED candle inside Candle 3 trades
  // beyond it and closes back. That candle is read as the sweep candle, so the same Model #1 / True MSS
  // reader gives the entry and the stop sits beyond the trap. Target = T2 (T1 already done).
  let kodEntry = false;
  if (settings.kissOfDeath === "on" && rawManipulation && c3 && c3FirstIndex >= 0) {
    const candles = anchor.confirmCandles;
    const mid = anchor.range.midpoint;
    const eqIndex = candles.findIndex((candle, index) => index >= rawManipulation.candleIndex
      && (direction === "short" ? candle.low <= mid : candle.high >= mid));
    const regularBeforeEq = typeof read.retestIndex === "number" && eqIndex >= 0 && read.retestIndex < eqIndex;
    if (eqIndex >= 0 && !regularBeforeEq) {
      const beyond = (a: number, b: number) => direction === "short" ? a > b : a < b;
      const edge = (candle: Candle) => direction === "short" ? candle.high : candle.low;
      for (let j = Math.max(eqIndex + 2, c3FirstIndex); j <= lastClosedConfirm && !kodEntry; j += 1) {
        const trap = candles[j];
        if (trap.closed === false || inCandle3(c3, trap.time) !== "inside") continue;
        let pool: number | undefined;
        for (let p = j - 1; p > eqIndex; p -= 1) {
          if (beyond(edge(candles[p]), edge(candles[p - 1])) && beyond(edge(candles[p]), edge(candles[p + 1]))) { pool = edge(candles[p]); break; }
        }
        if (typeof pool !== "number" || !beyond(edge(trap), pool) || beyond(trap.close, pool)) continue;
        const trapManipulation = { ...rawManipulation, candleIndex: j, level: edge(trap) };
        const trapRead = readEntry(trapManipulation);
        if (typeof trapRead.retestIndex === "number" && trapRead.retestIndex > j
          && inCandle3(c3, candles[trapRead.retestIndex].time) === "inside") {
          manipulation = trapManipulation;
          read = trapRead;
          kodEntry = true;
        }
      }
    }
  }
  const { chochRead, structuralShift, poi, linkedShiftFvg, choch, plannedEntry, chochCandle, model1Entry } = read;
  // The stop's extreme is frozen at the ENTRY: C2's extreme or the farthest closed Candle 3 confirm
  // candle up to the fill. The raid leg's running extreme keeps following price after the fill, so the
  // stop would run away from every new extreme and an open trade could never be stopped.
  if (manipulation && !kodEntry && !c3VoidsBeyondC2 && c3 && c3FirstIndex >= 0 && anchor.raid?.direction === direction && anchor.raid.closed) {
    const until = read.retestIndex ?? lastClosedConfirm;
    let level = anchor.raid.c2Level;
    for (let index = c3FirstIndex; index <= until; index += 1) {
      const candle = anchor.confirmCandles[index];
      if (candle.closed === false || inCandle3(c3, candle.time) !== "inside") continue;
      level = direction === "short" ? Math.max(level, candle.high) : Math.min(level, candle.low);
    }
    manipulation = { ...manipulation, level };
  }
  // c3BeyondC2: "invalidate" (the 2026-12-07 rule, CRT Secrets #7: stop at C2's extreme): a CLOSED confirm candle inside
  // Candle 3 that trades beyond C2's own extreme before the entry voids the CRT — there is no entry.
  // After the entry the same move is the stop's business.
  const c2Extreme = anchor.raid?.direction === direction && anchor.raid.closed ? anchor.raid.c2Level : undefined;
  const c3BeyondC2Index = c3VoidsBeyondC2 && c3 && c3FirstIndex >= 0 && typeof c2Extreme === "number"
    ? crtC3BeyondC2Index(anchor.confirmCandles, direction, c2Extreme, c3FirstIndex, read.retestIndex, (candle) => inCandle3(c3, candle.time) === "inside")
    : undefined;
  const c3BeyondC2 = typeof c3BeyondC2Index === "number";
  // candle3Plus: after Candle 3 itself closed, a T2 touch before the entry means the CRT is complete.
  const plusT2 = c3Plus ? targetDol(anchor, direction, anchor.range.midpoint) : undefined;
  const plusT2Index = typeof plusT2 === "number" && c3FirstIndex >= 0
    ? anchor.confirmCandles.findIndex((candle, index) => index >= c3FirstIndex && (direction === "short" ? candle.low <= plusT2 : candle.high >= plusT2))
    : -1;
  const plusDone = (index: number) => Boolean(c3Own && plusT2Index >= 0 && plusT2Index < index
    && inCandle3(c3Own, anchor.confirmCandles[index].time) === "after");
  const retestIndex = c3BeyondC2 || (typeof read.retestIndex === "number" && plusDone(read.retestIndex)) ? undefined : read.retestIndex;
  const latestConfirm = anchor.liveConfirmCandles.at(-1) ?? anchor.confirmCandles.at(-1);
  // C3 is over and no entry filled inside it: the CRT is done (no C4+ trades).
  const candle3Expired = Boolean(c3 && typeof retestIndex !== "number" && latestConfirm
    && (inCandle3(c3, latestConfirm.time) === "after" || plusDone(anchor.confirmCandles.length - 1)));
  // Power of 3: C3's opposing wick should form EARLY so the candle has time to expand. A fill in
  // C3's second half leaves little of the distribution candle — quality note, not a gate.
  const lateCandle3Entry = Boolean(c3Own && typeof retestIndex === "number"
    && candle3Progress(c3Own, anchor.confirmCandles[retestIndex].time) > 0.5);
  const fillClose = (entryAtClose || model1Entry) && typeof retestIndex === "number" ? anchor.confirmCandles[retestIndex]?.close : undefined;
  const basePlan = buildAnchorPlan(context, anchor, direction, turtleSoup, manipulation, choch, poi, retestIndex, minimumRR, buffer, executionCostStress(settings), fillClose, model1Entry ? chochCandle!.close : plannedEntry);
  // EQ before the entry fill: by default the setup is consumed. Romeo (CRT Secrets ep.8): reaching the
  // 50% is T1 fulfilled, the CRT may still complete to the opposing end ("both are valid"). Measurement
  // option eqBeforeEntry: "t2-only" (2026-12-14) and every Kiss of Death entry keep the setup and trade
  // the whole position to T2: no half at EQ, the range PD gate does not apply (T1 is behind).
  // Measured from the FIRST sweep: a sweep restart (True MSS order) never un-consumes an EQ touch.
  const eqTouched = isCrtEqConsumed(anchor.confirmCandles, direction, anchor.range.midpoint, rawManipulation?.candleIndex, retestIndex);
  // DEFAULT "t2-only-fx" (2026-12-21, owner: "ayır onları"; 2y 1D/1W/1M all symbols net +3.39R →
  // +5.62R, crypto unchanged by construction): Romeo's reading only for non-crypto symbols (FX/gold/NAS);
  // crypto keeps the consumed rule (t2-only measured worse on 4y crypto). "consumed" = old reading.
  const eqMode = settings.eqBeforeEntry ?? "t2-only-fx";
  const eqT2Only = eqMode === "t2-only" || (eqMode === "t2-only-fx" && !isCryptoSymbol(context.symbol));
  const t2Only = eqTouched && (eqT2Only || kodEntry);
  const plan: TradePlan = t2Only
    ? { ...basePlan, targets: [basePlan.targets[1] ?? basePlan.targets[0], basePlan.targets[1] ?? basePlan.targets[0]], managementRR: basePlan.rr, extensionRR: basePlan.rr,
        planWarnings: [...basePlan.planWarnings, kodEntry ? "Kiss of Death girişi: %50 önceden alındı, pozisyonun tamamı T2'de." : "%50 girişten önce alındı (T1 tamam); pozisyonun tamamı T2'de."] }
    : basePlan;
  // Romeo TPT #2/#4 + CRT Secrets #7 ("every single buy when you're bullish should be below the
  // opening price ... every single sell is above the opening price"; "trade the open of candle 3"):
  // the entry must sit on the trade side of Candle 3's open (long at/below it, short at/above it).
  // DEFAULT since 2026-12-10 (owner's decision after the pre-registered rule passed: 2y 1D/1W/1M all
  // symbols net +3.40R → +6.84R, 4y crypto −19.33R → +1.76R). c3Open: "off" = old reading (funnel V21).
  const c3OpenPrice = c3
    ? anchor.rangeCandles.find((candle) => candle.time === c3.start)?.open ?? (c3FirstIndex >= 0 ? anchor.confirmCandles[c3FirstIndex]?.open : undefined)
    : undefined;
  const c3OpenWrongSide = settings.c3Open !== "off" && typeof retestIndex === "number" && typeof c3OpenPrice === "number"
    && (direction === "long" ? plan.entry > c3OpenPrice : plan.entry < c3OpenPrice);
  // Measurement only (2026-12-10, owner chose the definitions; defaults off):
  // week4: "skip" — Romeo TPT #4 "week four is probably going to be a chopfest which we avoid": no
  //   entry filled on day 22 or later of the month (UTC date of the fill candle; owner's count).
  // cryptoWeekend: "skip" — CRT Secrets #1 "in crypto just pick Monday to Friday": no crypto entry
  //   filled on Saturday/Sunday (UTC). Candles are unchanged.
  const fillTime = typeof retestIndex === "number" ? anchor.confirmCandles[retestIndex]?.time : undefined;
  const week4Fill = settings.week4 === "skip" && typeof fillTime === "number" && new Date(fillTime).getUTCDate() >= 22;
  const weekendFill = settings.cryptoWeekend === "skip" && typeof fillTime === "number" && isCryptoSymbol(context.symbol)
    && [0, 6].includes(new Date(fillTime).getUTCDay());
  // Romeo #8 "avoid picking bearish CRTs in a bullish market and vice versa": no trade against the structure
  // one timeframe above the range. DEFAULT since 2026-12-22 (owner: "romeo tam hali"). Before it a D/W/M CRT
  // alone gave the HTF direction even against that structure. marketTrend "long-only" = only longs are
  // blocked, "off" = old reading (funnel V43 / V44).
  const marketMode = settings.marketTrend ?? "both";
  const againstMarket = marketMode !== "off" && (marketMode !== "long-only" || direction === "long")
    && marketAgainst(context, anchor.spec.rangeTf, direction);
  // EQ before the entry fill = consumed setup (unless t2Only, above); EQ after the fill = the open
  // trade arming BE.
  const eqConsumed = eqTouched && !t2Only;
  const bias = anchorBias(anchor);
  const biasConflict = directionSource === "raid" && bias.direction !== "neutral" && bias.direction !== direction;
  const continuationAgainst = (bias.kind === "bullish-continuation" && direction === "short")
    || (bias.kind === "bearish-continuation" && direction === "long");
  const lastClose = anchor.confirmCandles[anchor.confirmCandles.length - 1].close;
  const crtZone = plan.entry >= anchor.range.midpoint ? "premium" : "discount";
  const pdAligned = t2Only || crtZone === expectedPd(direction);
  const smtAligned = context.smtDivergences.some((item) => item.direction === direction);
  const tp1Valid = direction === "short" ? plan.targets[0] < plan.entry : plan.targets[0] > plan.entry;
  const stopValid = direction === "short" ? plan.stopLoss > plan.entry : plan.stopLoss < plan.entry;
  // The retest must be plausible: an entry sitting further than 1.5R from current price is
  // last month's liquidity grab, not this setup's entry.
  const retestFar = Math.abs(lastClose - plan.entry) > plan.riskDistance * 1.5;
  // EQ is the break-even trigger. If it sits under 0.5R away the stop moves to BE almost at once,
  // so the runner scratches easily before DOL — a size-down note, not a veto.
  const eqDistanceR = Math.abs(plan.targets[0] - plan.entry) / Math.max(plan.riskDistance, 0.000001);
  const managementRR = plan.managementRR ?? eqDistanceR;
  const eqTooClose = tp1Valid && eqDistanceR < 0.5;
  // Measurement option maxCostShare (2026-12-21, off by default, not in the Romeo source): spread +
  // slippage + commission may not eat more than this share of the risk (AUDUSD 1D: 5-pip stop, ~1.7 pips cost).
  const costShare = plan.executionCosts.total / Math.max(plan.riskDistance, 1e-9);
  const costTooHigh = typeof settings.maxCostShare === "number" && costShare > settings.maxCostShare;
  const hasRealTarget = typeof targetDol(anchor, direction, plan.entry) === "number";
  const anchorRanges = anchor.rangeCandles.slice(-20).map((candle) => candle.high - candle.low);
  const anchorAverageRange = anchorRanges.reduce((sum, value) => sum + value, 0) / Math.max(anchorRanges.length, 1);
  const rangeHeight = anchor.range.high - anchor.range.low;
  const rangeTooSmall = anchorAverageRange > 0 && rangeHeight < anchorAverageRange * 0.6;
  const stopInNoise = plan.riskDistance < anchor.atr * 0.6;
  // HTF alignment is the single HTF authority (evaluateCrtHtfAlignment, below): it reads the
  // correct higher-timeframe chain per anchor. The old crude M/W/D/4H vote count (htfNarrative)
  // and the separate two-sided directionalBias engine both re-answered the same "is HTF with
  // us?" question and were removed — one measure, not three.
  const htfAlignment = evaluateCrtHtfAlignment(context, anchor.spec.rangeTf, direction, settings.htfDirection === "dwm-crt" ? "dwm-crt" : "trend");
  // STEP 2: premium/discount discipline. The CRT setup's OWN range PD (pdAligned, below) is the
  // hard gate — that is the range this setup actually trades. The GLOBAL dealing-range PD is a
  // separate, broader structure; when it disagrees it is a size-down note, not a second veto.
  // (HTF narrative already carries broad-context alignment, so vetoing on dealing-range PD too
  // was a third overlapping gate that killed textbook CRT setups sitting correctly in their own
  // range.) Kept as a quality warning only.
  const dealingPdConflict = direction === "long"
    ? context.premiumDiscount.zone === "premium"
    : context.premiumDiscount.zone === "discount";
  const pullback = validCrtPullback(anchor.rangeCandles, direction);
  const raidClosed = Boolean(anchor.raid && anchor.raid.direction === direction && anchor.raid.closed);
  const sweptExtreme = turtleSoup?.sweepLevel ?? (direction === "short" ? anchor.range.high : anchor.range.low);
  // Candle 1 of this CRT among the range candles (latest exact high/low match).
  let referenceIndex = -1;
  for (let index = anchor.rangeCandles.length - 1; index >= 0; index -= 1) {
    if (Math.abs(anchor.rangeCandles[index].high - anchor.range.high) < 1e-9 && Math.abs(anchor.rangeCandles[index].low - anchor.range.low) < 1e-9) {
      referenceIndex = index;
      break;
    }
  }
  const c1Time = anchor.rangeCandles[referenceIndex]?.time ?? anchor.rangeCandles.at(-1)?.time ?? 0;
  // STEP 3+6: key level = an OLD Daily/Weekly/Monthly high/low above the anchor timeframe
  // (htfCrt.ts: never C1's own high/low, never a computed dealing-range edge) or an HTF FVG.
  // Weekly/monthly beats daily beats HTF-FVG.
  const nearSwept = (level: number) => Math.abs(level - sweptExtreme) <= buffer * 3;
  // Romeo, "Key levels that actually work" (CRTology ep.8; default since 2026-12-12, keyLevelSource
  // "htf" = the old reading): "a monthly key level gives a daily expansion, weekly → 4H, daily →
  // hourly" — the key level sits on the CRT's OWN range timeframe (a 1D CRT keys off old DAILY
  // levels), next to the higher D/W/M ones; closes and the 50% of candles count too; and "FVGs are
  // useless except if they are regarded as old highs/lows", so a gap alone is no key level.
  const sourceKeyLevels = settings.keyLevelSource !== "htf";
  const opensFor = settings.keyLevelOpens === "off" ? undefined : direction;
  const beforeC1 = referenceIndex > 0 ? anchor.rangeCandles.slice(0, referenceIndex) : [];
  const rangeTfLevels = sourceKeyLevels
    ? [
      ...beforeC1.slice(-3).flatMap((candle) => candleKeyLevels(candle, opensFor, true)),
      ...(settings.keyLevel === "candles" ? [] : rangeTfSwingLevels(beforeC1.slice(-20)))
    ].filter(nearSwept)
    : [];
  const keyLevels = [
    // Opening prices are key levels too (CRT Secrets #6, default since 2026-12-07; keyLevelOpens
    // "off" turns them off for measurement).
    ...crtKeyLevels(context, anchor.spec.rangeTf, c1Time, opensFor, sourceKeyLevels),
    // Default since 2026-11-28 (pre-registered rule, funnel run 46201532933): Romeo's HTF swing
    // highs/lows are key levels too; keyLevel "candles" = old D/W/M candle extremes only.
    ...(settings.keyLevel === "candles" ? [] : crtSwingKeyLevels(context, anchor.spec.rangeTf, c1Time))
  ].filter((item) => nearSwept(item.level));
  const rangeTfIsWeekly = anchor.spec.rangeTf === "1w" || anchor.spec.rangeTf === "1M";
  const weeklyLocation = keyLevels.some((item) => item.timeframe === "1w" || item.timeframe === "1M") || (rangeTfIsWeekly && rangeTfLevels.length > 0);
  const dailyLocation = keyLevels.some((item) => item.timeframe === "1d") || (!rangeTfIsWeekly && rangeTfLevels.length > 0);
  // FVG key level (2026-12-10): a plain three-candle gap on the range timeframe or any D/W/M above
  // it (XRPUSD 1D: C1's high sat inside a daily bearish FVG the old displacement filter dropped
  // — body 50.7% < 52%, a threshold that is ours, not Romeo's). keyLevelFvg "displacement" = old reading.
  const fvgZones = settings.keyLevelFvg === "displacement"
    ? anchor.htfFvgs
    : keyLevelFvgTimeframes(context, anchor.spec.rangeTf).flatMap((candles) => detectPlainFairValueGaps(candles));
  const fvgConfluence = !sourceKeyLevels && fvgZones.some((gap) => sweptExtreme >= gap.low - buffer && sweptExtreme <= gap.high + buffer);
  const locationTier: CrtSetup["locationTier"] = weeklyLocation ? "weekly" : dailyLocation ? "daily" : fvgConfluence ? "fvg" : "none";
  const anchorAtKeyLevel = weeklyLocation || dailyLocation;
  // STEP 7: the range must be respected — closes since the raid stay inside it.
  const sinceRaid = turtleSoup
    ? anchor.confirmCandles.slice(turtleSoup.turtleCandleIndex)
    : anchor.raid ? anchor.confirmCandles.filter((candle) => candle.time > (anchor.raid as AnchorRaid).time) : [];
  const respectHigh = turtleSoup?.rangeHigh ?? anchor.range.high;
  const respectLow = turtleSoup?.rangeLow ?? anchor.range.low;
  const rangeRespect = sinceRaid.length > 0 && sinceRaid.every((candle) => candle.close <= respectHigh + buffer && candle.close >= respectLow - buffer);
  // STEP 8: displacement after the raid is mandatory.
  const displacementStrength = manipulation ? displacementSince(anchor, direction, manipulation.candleIndex) : "none";
  // #4 Session-timed raid: manipulation landing inside a killzone carries the session-sweep
  // narrative (Asia raided by London, London raided by NY) — applied to every anchor.
  // Master §5: grade the CRT reference candle so an arbitrary doji cannot pose as a real range.
  // Hybrid, not a hard filter: every closed candle is a candidate, but a weak candle scores low.
  const referenceCandle = referenceIndex >= 0
    ? evaluateReferenceCandle({
        candle: anchor.rangeCandles[referenceIndex],
        recentCandles: anchor.rangeCandles.slice(0, referenceIndex),
        atMeaningfulLocation: anchorAtKeyLevel || fvgConfluence
      })
    : undefined;

  const blockers = [
    // CRT core: closed range -> one-side wick raid -> LTF character-shift close ->
    // opposite range edge. Everything else belongs in quality warnings, not this gate list.
    !manipulation ? `Manipulation yok: ${anchor.spec.rangeTf.toUpperCase()} CRT high/low henüz alınmadı.` : undefined,
    manipulation && !manipulation.reclaimed ? `${anchor.spec.rangeTf.toUpperCase()} CRT kenarı alındı ama ${anchor.spec.confirmTf} kapanışı henüz range içine dönmedi (reclaim yok).` : undefined,
    // Direction guessed from the anchor candle's bias (no HTF raid) is context, not a trade:
    // the setup stays WATCH until the anchor range extreme is actually raided.
    directionSource === "bias" ? `${anchor.spec.rangeTf.toUpperCase()} raid yok; yön yalnızca CRT bias'tan — context/WATCH, READY olamaz.` : undefined,
    // CRT Secrets: only Candle 3 is traded. Until the raid candle (C2) itself has closed back
    // inside the range, the setup is WATCH even if the lower timeframe already confirmed.
    manipulation && !raidClosed ? `Candle 2 (${anchor.spec.rangeTf.toUpperCase()} raid mumu) henüz range içinde kapanmadı — sadece Candle 3 işlenir; C2 içeride kapanınca READY.` : undefined,
    // "ChoCH yok" yanıltıcıydı: LTF'de bir ChoCH OLABİLİR ama bu HTF setup'ın onayı, sweep'ten
    // ÖNCEki korunan swing'in kırılmasıdır. Mesaj artık o SEVİYEYİ söyler, böylece "ama grafikte
    // ChoCH var" karışıklığı biter — o küçük LTF kırılımı bu anchor'ı onaylamaz (2026-07-28).
    !choch
      ? (crtChochOptions(settings).reference === "romeo"
          ? `${anchor.spec.confirmTf} ChoCH yok: Model #1 (sweep mumunun gövdesi ötesinde ters gövde kapanışı) ya da True MSS (High → Low → ${direction === "short" ? "Higher High → Low" : "Lower Low → High"} kırılımı) kırılmadı${chochRead.reference ? ` — ilk kırılması gereken ${formatPrice(chochRead.reference.level)}` : ""}.`
          : chochRead.reference
          ? `${anchor.spec.confirmTf} kapanışı bu ${anchor.spec.rangeTf.toUpperCase()} setup'ın gerektirdiği ${direction === "short" ? "swing low" : "swing high"} ${formatPrice(chochRead.reference.level)}'i kırmadı (küçük LTF ChoCH bu setup'ı onaylamaz).`
          : `${anchor.spec.confirmTf} ChoCH/shift mum kapanışı yok.`)
      : undefined,
    // CRT Secrets: HTF yönüne ters CRT kesinlikle işlenmez (istisna yok, 2026-10-02).
    // HTF yönü = üstteki D/W/M CRT (en az biri bu yönde, hiçbiri ters). Nötr yetmez.
    !htfAlignment.aligned ? `HTF yönü yok/ters: ${htfAlignment.summary}` : undefined,
    // CRT Secrets: key level'a (eski D/W/M high/low, mum açılışı, HTF FVG) denk gelmeyen CRT işlenmez.
    !anchorAtKeyLevel && !fvgConfluence ? (sourceKeyLevels
      ? "Key level yok: sweep CRT'nin kendi zaman dilimindeki ya da üstündeki eski high/low'a, mum açılışına, kapanışına ya da %50'sine denk gelmiyor (C1'in kendisi sayılmaz) — key level'sız CRT işlenmez."
      : "Key level yok: sweep üst zaman dilimindeki eski günlük/haftalık/aylık high/low'a, mum açılış fiyatına (C1'in kendisi sayılmaz) veya HTF FVG'ye denk gelmiyor — key level'sız CRT işlenmez.") : undefined,
    !hasRealTarget ? "Gerçek distribution/DOL hedefi yok; entry range'in ötesine taşmış." : undefined,
    !stopValid ? "Stop entry'nin yanlış tarafında; plan geometrisi bozuk, trade edilemez." : undefined,
    !pdAligned ? "CRT range P/D yanlış: long discounttan, short premiumdan gelmeli." : undefined,
    plan.rr < minimumRR
      ? `DOL/TP çıkış net RR yetersiz (${plan.rr.toFixed(2)} < ${minimumRR}).`
      : undefined,
    costTooHigh ? `Stop çok dar: işlem masrafı riskin %${Math.round(costShare * 100)}'i.` : undefined,
    retestFar ? "Fiyat entry alanından uzaklaşmış; kovalanmaz — yeni raid bekle." : undefined,
    // EQ already traded after the raid = setup consumed (CRT Secrets: EQ reached, no expansion).
    // It was a hidden READY gate listed as a warning; now it is a visible blocker.
    candle3Expired ? `Candle 3 (${anchor.spec.rangeTf.toUpperCase()}) kapandı, içinde giriş gelmedi — sadece Candle 3 işlenir; C4 ve sonrası trade edilmez.` : undefined,
    c3BeyondC2 && typeof c2Extreme === "number" ? `Candle 3 (${anchor.spec.rangeTf.toUpperCase()}) girişten önce C2'nin ${direction === "short" ? "tepesini" : "dibini"} (${formatPrice(c2Extreme)}) aştı — CRT geçersiz (Romeo #7: stop C2 ucunda).` : undefined,
    c3OpenWrongSide && typeof c3OpenPrice === "number" ? `Giriş ${formatPrice(plan.entry)} Candle 3 açılışının (${formatPrice(c3OpenPrice)}) ${direction === "long" ? "üstünde" : "altında"} — Romeo: ${direction === "long" ? "alış açılışın altından" : "satış açılışın üstünden"}.` : undefined,
    week4Fill ? "Giriş ayın 4. haftasında (22. gün ve sonrası) — Romeo: 4. hafta chopfest, 1–3. haftalar işlenir." : undefined,
    againstMarket ? `Üst zaman diliminin yapısı ${direction === "long" ? "düşüşte (LH + LL) — düşen piyasada long" : "yükselişte (HH + HL) — yükselen piyasada short"} yok (Romeo #8).` : undefined,
    weekendFill ? "Giriş hafta sonunda — Romeo: kriptoda yalnız Pazartesi–Cuma." : undefined,
    eqConsumed ? `CRT %50/EQ ${formatPrice(anchor.range.midpoint)} raid sonrası görüldü; setup tüketildi, yeni giriş yok.` : undefined,
    settings.avoidNews === true && context.eventRisk.noTrade ? `Haber filtresi açık: ${context.eventRisk.summary}` : undefined,
    context.dataConfidence.score < 35 ? context.dataConfidence.summary : undefined,
    // Live data older than the confirmation needs (exec >60 min / HTF >6 h behind the clock): no
    // READY or alert off a frozen feed. Replay measures against its own moment, so never stale.
    context.dataConfidence.stale ? "Veri eski: son mumlar saatin gerisinde — canlı fiyat değil, READY/alert yok." : undefined
  ].filter((item): item is string => Boolean(item));
  const warnings = [
    turtleSoup ? turtleSoup.summary : undefined,
    htfAlignment.aligned && !htfAlignment.fullyAligned ? `Üstte aktif CRT'si olmayan zaman dilimi var (${htfAlignment.neutral.join(", ")}); yön tek kaynaktan, boyutu küçük tut.` : undefined,
    choch && !poi ? "FVG/OB yok; plan doğrudan kapalı ChoCH mumundan giriş kullanıyor." : undefined,
    choch && poi && !linkedShiftFvg ? "POI var ama shift bacağına bağlı değil; yalnızca kalite notu." : undefined,
    choch && linkedShiftFvg && typeof retestIndex !== "number" ? "Shift FVG var ama retest gelmedi; retest zorunlu, ChoCH kapanışı tek başına giriş onaylamaz — WATCH." : undefined,
    !pullback.valid ? `${pullback.summary} (hard gate değil, kalite notu.)` : undefined,
    context.eventRisk.noTrade && settings.avoidNews !== true ? `${context.eventRisk.summary} (haber filtresi kapalı; manuel risk notu.)` : undefined,
    continuationAgainst ? "HTF continuation setup yönüne ters; hard gate değil, kalite notu." : undefined,
    lateCandle3Entry ? `Giriş Candle 3'ün ikinci yarısında doldu; C3'ün genişlemesi için az süre kaldı (Power of 3: C3'ün ters fitili mumun başında oluşmalı) — boyutu küçük tut.` : undefined,
    rangeTooSmall ? `CRT range mumu ortalama ${anchor.spec.rangeTf} range'in altında; küçük range, false shift riski yüksek.` : undefined,
    manipulation && displacementStrength === "none" && !linkedShiftFvg ? `Raid sonrası ${anchor.spec.confirmTf} displacement zayıf.` : undefined,
    stopInNoise ? `Stop mesafesi ${anchor.spec.confirmTf} gürültü bandının içinde; küçük boyut kullan.` : undefined,
    !tp1Valid ? "Entry EQ seviyesini geçmiş; T1 (EQ) yok, plan doğrudan DOL/TP hedefli." : undefined,
    biasConflict ? "HTF bias raid yönünün tersinde; counter-bias reversal, boyutu küçük tut." : undefined,
    dealingPdConflict ? "Global dealing range PD ters (CRT range PD doğru); geniş resimde ters yarıda, boyutu küçük tut." : undefined,
    context.regime.type === "chop" ? "Chop/low-energy rejim; fake MSS ve zayıf FVG riski, boyutu küçük tut." : undefined,
    context.regime.type === "news-expansion" ? `Haber/spike expansion rejimi: ${context.regime.summary}` : undefined,
    eqTooClose ? `EQ (T1) mesafesi ${eqDistanceR.toFixed(2)}R (0.5R altı); T1 kârı küçük — boyutu küçük tut.` : undefined,
    context.regime.tradeability === "caution" ? context.regime.summary : undefined,
    !smtAligned ? "SMT (correlated pair divergence) yok; en güçlü kurumsal teyit eksik." : undefined,
    ...plan.planWarnings
  ].filter((item): item is string => Boolean(item));
  const score = scoreCrtSetup({
    manipulation: Boolean(manipulation),
    choch: Boolean(choch),
    rr: plan.rr,
    minimumRR,
    htfAlignment,
    smtAligned,
    locationTier,
    referenceCandleScore: referenceCandle?.score,
    displacementStrength,
    shiftFvgOrRetest: linkedShiftFvg || typeof retestIndex === "number",
    rangeRespect,
    pdAligned
  });
  if (referenceCandle && (referenceCandle.grade === "D" || referenceCandle.grade === "C")) {
    warnings.push(`CRT range mumu zayıf (reference_candle_score ${referenceCandle.score}/${referenceCandle.grade}): ${referenceCandle.reasons[0]} Alelade mum güçlü imbalance mumu kadar güvenilir değildir.`);
  }
  if (referenceCandle?.exhausted) {
    warnings.push("CRT range mumu aşırı büyük/tükenmiş; menzil zaten teslim edilmiş olabilir, boyutu küçük tut.");
  }
  if (score < 70) warnings.push(`CRT kalite skoru ${score}; B altı kalite. Görünür kalsın ama küçük boyut/ek teyit gerekir.`);
  // READY = the setup is logically/geometrically valid AND at least tradable quality. Quality
  // gaps (weak location, no SMT, no session raid, medium displacement, tight EQ) only cost
  // score/grade — they no longer block READY, since scoring them twice (score + veto) is what
  // starved the live system to zero signals. Real invalidators still veto.
  const modelFormed = Boolean(manipulation) && Boolean(choch);
  const modelReady = modelFormed && plan.entryStatus === "confirmed";
  const readyEligible = plan.entryStatus === "confirmed"
    && plan.rr >= minimumRR
    && blockers.length === 0
    && pdAligned
    && Boolean(manipulation) && !eqConsumed
    && hasRealTarget && stopValid && !retestFar
    && htfAlignment.aligned
    && modelReady
    && context.dataConfidence.score >= 35;
  const setupPhase: CrtSetup["setupPhase"] = readyEligible
    ? "ready"
    : modelFormed
    ? "model"
    : manipulation
    ? "raid"
    : "context";
  // Master §6: lifecycle bir boolean değil, 10 durumlu bir zincirdir. `setupPhase` (4 durum)
  // sıralama/UI için kalır; bu alan doktrinin tam zincirini deterministik olarak türetir.
  // Yalnızca sistemin GERÇEKTEN bildiği olgulardan üretilir — pozisyon takibi yok, bu yüzden
  // TARGETING_* durumları fiyatın plan seviyelerine göre konumundan okunur.
  const lifecycleState: CrtLifecycleState = eqConsumed
    ? "COMPLETED"
    : readyEligible
      ? (() => {
          const past = direction === "short" ? lastClose < plan.entry : lastClose > plan.entry;
          if (!past) return "CONFIRMED";
          const beyondEq = direction === "short" ? lastClose <= plan.targets[0] : lastClose >= plan.targets[0];
          return beyondEq ? "TARGETING_OPPOSITE_EXTREME" : "TARGETING_MIDPOINT";
        })()
      : choch
        ? "CONFIRMATION_PENDING"
        : manipulation?.reclaimed
          ? "RETURNED_INSIDE"
          : manipulation
            ? "SIDE_SWEPT"
            : anchor.raid
              ? "ACTIVE_RANGE"
              : "CANDIDATE";
  // Blockers gate READY; score remains a quality measure and must retain variation so the
  // radar can distinguish a 61-point early idea from an 89-point setup with one hard issue.
  const visibleScore = Math.max(0, score - Math.min(24, blockers.length * 4));
  return {
    direction,
    directionSource,
    setupPhase,
    lifecycleState,
    manipulation,
    chochReference: chochRead.reference,
    choch,
    poi,
    retestIndex,
    entryAtClose: (entryAtClose || model1Entry) && typeof retestIndex === "number" ? true : undefined,
    entryModel1: model1Entry && typeof retestIndex === "number" ? true : undefined,
    turtleSoup,
    plan: { ...plan, planWarnings: Array.from(new Set(warnings)) },
    warnings,
    blockers,
    score: visibleScore,
    raidClosed,
    anchorAtKeyLevel,
    fvgConfluence,
    htfAlignment,
    displacementStrength,
    locationTier,
    referenceCandle,
    eqConsumed,
    retestFar,
    candle3Expired,
    c3BeyondC2,
    readyEligible
  };
}

export function gradeFromScore(score: number): QualityGrade {
  // Doctrine tiers: 90+ institutional, 80-89 high probability, 70-79 tradable, below reject.
  if (score >= 90) return "A+";
  if (score >= 80) return "A";
  if (score >= 70) return "B";
  if (score >= 50) return "C";
  return "D";
}

function crtChecklist(context: MarketContext, anchor: AnchorCtx, setup: CrtSetup) {
  const direction = setup.direction;
  const crtZone = setup.plan.entry >= anchor.range.midpoint ? "premium" : "discount";
  const pdAligned = crtZone === expectedPd(direction);
  const smtAligned = context.smtDivergences.some((item) => item.direction === direction);
  const bias = anchorBias(anchor);
  return [
    checklistItem(`${anchor.spec.rangeTf.toUpperCase()} Range`, "pass", anchor.range.source),
    checklistItem("Manipulation", setup.manipulation ? "pass" : "fail", setup.manipulation ? `${anchor.spec.rangeTf.toUpperCase()} CRT ${setup.direction === "short" ? "high" : "low"} alındı: ${formatPrice(setup.manipulation.level)}. ${setup.raidClosed ? "C2 range içinde kapandı → Candle 3." : "C2 henüz kapanmadı (sadece Candle 3 işlenir)."}` : `${anchor.spec.rangeTf.toUpperCase()} CRT ${setup.direction === "short" ? "high" : "low"} alınması bekleniyor.`),
    checklistItem("ChoCH / Just", setup.choch ? "pass" : "fail", setup.choch ? `${anchor.spec.confirmTf} kapanış ${formatPrice(setup.choch.level)} seviyesini kırdı.` : `${anchor.spec.confirmTf} kapanışla kırılma bekleniyor.`),
    checklistItem("Entry", setup.plan.entryStatus === "confirmed" ? "pass" : "neutral", setup.plan.entryStatus === "confirmed" ? `${formatPrice(setup.plan.entry)} ${setup.plan.entrySource} entry aktif.` : "ChoCH kapanışı gelmeden entry yok."),
    checklistItem("T2 DOL RR", setup.plan.rr >= (setup.plan.minimumRR ?? DEFAULT_EXIT_MINIMUM_RR) ? "pass" : "fail", `T1 EQ ${formatPrice(setup.plan.targets[0])}: %50 kâr, kalan stop yerinde (EQ RR ${formatR(setup.plan.extensionRR ?? 0)}). T2 DOL ${formatPrice(setup.plan.targets[1])}: net RR ${formatR(setup.plan.rr)}.`),
    checklistItem("POI", setup.poi ? "pass" : "neutral", setup.poi ? `${setup.poi.label} ${formatPrice(setup.poi.low)}-${formatPrice(setup.poi.high)} kalite bonusu.` : "FVG/OB yok; CRT yine ChoCH kapanışıyla geçerli olabilir."),
    checklistItem("CRT Bias / DOL", bias.direction === direction ? "pass" : "neutral", bias.summary),
    checklistItem("Premium / Discount", pdAligned ? "pass" : "fail", `Entry CRT range ${crtZone}; ${expectedPd(direction)} olmalı (long discount, short premium) — hard gate.`),
    checklistItem("HTF Yön Uyumu", setup.htfAlignment.fullyAligned ? "pass" : setup.htfAlignment.aligned ? "neutral" : "fail", setup.htfAlignment.summary),
    checklistItem("SMT", smtAligned ? "pass" : "neutral", smtAligned ? "SMT kalite teyidi var." : "SMT hard şart değil."),
    checklistItem("Data", context.dataConfidence.score >= 68 ? "pass" : context.dataConfidence.score >= 35 ? "neutral" : "fail", context.dataConfidence.summary)
  ];
}

function crtDecisionSummary(context: MarketContext, anchor: AnchorCtx, setup: CrtSetup, grade: QualityGrade, riskWarnings: string[]): DecisionSummary {
  const checklist = crtChecklist(context, anchor, setup);
  const side = setup.direction === "short" ? "Bearish" : "Bullish";
  const fullReasoning = [
    `${context.symbol} ${side} CRT: ${anchor.spec.rangeTf} range ${formatPrice(anchor.range.low)}-${formatPrice(anchor.range.high)}.`,
    setup.manipulation ? `Manipulation ${formatPrice(setup.manipulation.level)} seviyesinde tamam.` : "Manipulation bekleniyor.",
    setup.choch ? `${anchor.spec.confirmTf} dağılım kapanışı ${formatPrice(setup.choch.level)} iç yapısını kırdı.` : `${anchor.spec.confirmTf} iç yapı kapanışı bekleniyor.`,
    `Plan ${formatPrice(setup.plan.entry)} giriş, ${formatPrice(setup.plan.stopLoss)} stop; T1 EQ ${formatPrice(setup.plan.targets[0])}'da %50 kâr (kalan stop yerinde), T2 DOL ${formatPrice(setup.plan.targets[1])}.`,
    `Grade ${grade}, DOL net RR ${formatR(setup.plan.rr)}.`,
    ...riskWarnings
  ].join(" ");
  return {
    shortSummary: `${context.symbol} ${setup.direction.toUpperCase()} · range → manipulation → T1 EQ (%50) → T2 DOL · RR ${formatR(setup.plan.rr)}.`,
    fullReasoning,
    checklist,
    warnings: Array.from(new Set([...setup.warnings, ...riskWarnings])).slice(0, 8),
    invalidation: [`${formatPrice(setup.plan.stopLoss)} stop/invalidation görülürse CRT setup geçersiz olur.`],
    confidence: Math.max(0, Math.min(100, setup.score - setup.blockers.length * 8))
  };
}

function governanceFor(context: MarketContext, anchor: AnchorCtx, setup: CrtSetup): SignalGovernance {
  const status: SignalGovernance["status"] = setup.blockers.length ? "caution" : "allow";
  return {
    status,
    scoreImpact: setup.blockers.length ? -12 : 6,
    blockers: setup.blockers,
    warnings: setup.warnings,
    checklist: crtChecklist(context, anchor, setup),
    summary: setup.blockers[0] ?? (setup.setupPhase === "ready"
      ? "CRT tamam: range, manipulation, dağılım kapanışı ve karşı kenar hedefi hazır."
      : setup.setupPhase === "model"
      ? "Dağılım başladı; RR veya plan geometrisi kontrol ediliyor."
      : setup.setupPhase === "raid"
      ? "Manipulation var; alt zaman iç yapı kapanışı bekleniyor."
      : "CRT range var; bir kenarın sweep edilmesi bekleniyor.")
  };
}

export function findCrtTrackingStartIndex(input: {
  executionCandles: Candle[];
  confirmCandles: Candle[];
  liveConfirmCandles: Candle[];
  confirmTf: AnchorSpec["confirmTf"];
  entrySource: TradePlan["entrySource"];
  chochIndex?: number;
  retestIndex?: number;
  manipulationIndex?: number;
  entryAtClose?: boolean;
}): number {
  const { executionCandles, confirmCandles, liveConfirmCandles, confirmTf, entrySource, chochIndex, retestIndex, manipulationIndex } = input;
  const confirmDuration = confirmTf === "1d" ? 24 * 60 * 60 * 1000 : confirmTf === "4h" ? 4 * 60 * 60 * 1000 : confirmTf === "1h" ? 60 * 60 * 1000 : 15 * 60 * 1000;
  const startTime = typeof retestIndex === "number"
    // Entry at the fill candle's CLOSE: the trade starts with the next candle.
    ? (liveConfirmCandles[retestIndex]?.time ?? 0) + (input.entryAtClose ? confirmDuration : 0)
    : entrySource === "choch-close" && typeof chochIndex === "number"
      ? (confirmCandles[chochIndex]?.time ?? 0) + confirmDuration
      : typeof chochIndex === "number"
        ? confirmCandles[chochIndex]?.time
        : typeof manipulationIndex === "number"
          ? confirmCandles[manipulationIndex]?.time
          : undefined;
  if (typeof startTime !== "number") return Math.max(0, executionCandles.length - 1);
  const index = executionCandles.findIndex((candle) => candle.time >= startTime);
  return index >= 0 ? index : Math.max(0, executionCandles.length - 1);
}

function confirmDurationMs(confirmTf: AnchorSpec["confirmTf"]): number {
  return confirmTf === "1d" ? 24 * 60 * 60 * 1000 : confirmTf === "4h" ? 4 * 60 * 60 * 1000 : confirmTf === "1h" ? 60 * 60 * 1000 : 15 * 60 * 1000;
}

function m15StartIndex(context: MarketContext, anchor: AnchorCtx, setup: CrtSetup): number {
  return findCrtTrackingStartIndex({
    executionCandles: context.timeframes.m15.length ? context.timeframes.m15 : context.timeframes.m5,
    confirmCandles: anchor.confirmCandles,
    liveConfirmCandles: anchor.liveConfirmCandles,
    confirmTf: anchor.spec.confirmTf,
    entrySource: setup.plan.entrySource,
    chochIndex: setup.choch?.candleIndex,
    retestIndex: setup.retestIndex,
    manipulationIndex: setup.manipulation?.candleIndex,
    entryAtClose: setup.entryAtClose
  });
}

// The 15m history is short (days) while a 1M/1W entry can be weeks old. A fill older than it was read as
// "not triggered", so a stop hit before the first 15m candle was never seen (ZECUSD 1M long, 2026-12-26: a
// "CRT oluştu" went out with a stop broken on 14 Dec). The gap is filled with closed confirmation candles.
export function executionCandlesSince(m15: Candle[], confirm: Candle[], start: number): { candles: Candle[]; added: number } {
  const first = m15[0]?.time;
  if (typeof first !== "number" || start >= first) return { candles: m15, added: 0 };
  const gap = confirm.filter((candle) => candle.closed !== false && candle.time >= start && candle.time < first);
  return { candles: [...gap, ...m15], added: gap.length };
}

function outcomeForSetup(context: MarketContext, anchor: AnchorCtx, setup: CrtSetup): SignalOutcome {
  const m15 = context.timeframes.m15;
  const duration = confirmDurationMs(anchor.spec.confirmTf);
  const fill = typeof setup.retestIndex === "number" ? anchor.liveConfirmCandles[setup.retestIndex]?.time : undefined;
  if (setup.plan.entryStatus !== "confirmed" || typeof fill !== "number") return evaluateSignalOutcome(context, setup.direction, setup.plan, m15StartIndex(context, anchor, setup));
  const { candles, added } = executionCandlesSince(m15, anchor.confirmCandles, fill + (setup.entryAtClose ? duration : 0));
  if (!added) return evaluateSignalOutcome(context, setup.direction, setup.plan, m15StartIndex(context, anchor, setup));
  const outcome = evaluateSignalOutcome({ ...context, timeframes: { ...context.timeframes, m15: candles } }, setup.direction, setup.plan, 0);
  // Back to positions on the 15m series; a candle before it gets a negative one, so the entry window ages right.
  const onM15 = (index: number | undefined) => typeof index !== "number" ? undefined
    : index >= added ? index - added : Math.round((candles[index].time - m15[0].time) / (15 * 60 * 1000));
  return { ...outcome, entryCandleIndex: onM15(outcome.entryCandleIndex), exitCandleIndex: onM15(outcome.exitCandleIndex) };
}

function lifecycle(context: MarketContext, anchor: AnchorCtx, setup: CrtSetup, readyCandidate: boolean): { stage: TradingSignal["stage"]; outcome: SignalOutcome; actionWindow: SignalActionWindow } {
  if (setup.plan.entryStatus !== "fallback" && !isCrtPlanGeometryValid(setup.direction, setup.plan)) {
    const outcome: SignalOutcome = {
      status: "not-triggered",
      entryTouched: false,
      maxFavorableR: 0,
      maxAdverseR: 0,
      candlesTracked: 0,
      summary: "Plan geometrisi geçersiz: stop veya DOL entry'nin yanlış tarafında. Setup işlem adayı değildir."
    };
    return { stage: "invalidated", outcome, actionWindow: buildActionWindow(context, setup.plan, outcome, "invalidated") };
  }
  if (setup.c3BeyondC2) {
    const outcome: SignalOutcome = {
      status: "missed",
      entryTouched: false,
      maxFavorableR: 0,
      maxAdverseR: 0,
      candlesTracked: 0,
      summary: `Candle 3 girişten önce C2'nin ucunu aştı; CRT geçersiz (stop C2 ucunda olurdu) — yeni range bekle.`
    };
    return { stage: "invalidated", outcome, actionWindow: buildActionWindow(context, setup.plan, outcome, "invalidated") };
  }
  if (setup.lateReady) {
    const outcome: SignalOutcome = {
      status: "missed",
      entryTouched: false,
      maxFavorableR: 0,
      maxAdverseR: 0,
      candlesTracked: 0,
      summary: LATE_READY_BLOCKER
    };
    return { stage: "missed", outcome, actionWindow: buildActionWindow(context, setup.plan, outcome, "missed") };
  }
  if (setup.candle3Expired) {
    const outcome: SignalOutcome = {
      status: "missed",
      entryTouched: false,
      maxFavorableR: 0,
      maxAdverseR: 0,
      candlesTracked: 0,
      summary: `Candle 3 (${anchor.spec.rangeTf.toUpperCase()}) içinde giriş gelmedi; CRT tamamlandı — C4 ve sonrası işlenmez, yeni range bekle.`
    };
    return { stage: "missed", outcome, actionWindow: buildActionWindow(context, setup.plan, outcome, "missed") };
  }
  if (setup.eqConsumed) {
    const outcome: SignalOutcome = {
      status: "missed",
      entryTouched: false,
      maxFavorableR: 0,
      maxAdverseR: 0,
      candlesTracked: 0,
      summary: `Raid sonrası CRT %50/EQ ${formatPrice(anchor.range.midpoint)} görüldü; setup tüketildi ve yeni giriş aranmaz.`
    };
    return { stage: "missed", outcome, actionWindow: buildActionWindow(context, setup.plan, outcome, "missed") };
  }
  const outcome = outcomeForSetup(context, anchor, setup);
  // Only a confirmed entry can be stopped out; a hypothetical fallback entry running through
  // history must not kill a setup that is still waiting for its ChoCH confirmation.
  if (setup.plan.entryStatus === "confirmed" && outcome.status === "stopped") {
    return { stage: "invalidated", outcome, actionWindow: buildActionWindow(context, setup.plan, outcome, "invalidated") };
  }
  // A hypothetical (unconfirmed) entry cannot be "stopped": no order ever existed. Neutralize
  // the outcome so no UI layer resurrects a false "STOP OLDU" verdict from it.
  const safeOutcome: SignalOutcome = setup.plan.entryStatus !== "confirmed" && outcome.status === "stopped"
    ? { ...outcome, status: "not-triggered", summary: "Onaylı entry yoktu; hipotetik retest seviyesi stop bölgesini gördü. Bu bir trade sonucu değil, setup oluşum aşamasında." }
    : outcome;
  // But "the trade already played out" is real for any concrete entry level (confirmed OR
  // pending POI): if price consumed the level and ran to the targets, the setup is gone —
  // advertising a limit at last month's liquidity grab is chasing in reverse.
  const contextOnlyBiasWatch = setup.directionSource === "bias" && !readyCandidate;
  if (!contextOnlyBiasWatch && setup.plan.entryStatus !== "fallback"
    && (safeOutcome.status === "tp1" || safeOutcome.status === "tp2" || safeOutcome.status === "breakeven" || (safeOutcome.status === "missed" && safeOutcome.entryTouched))) {
    return { stage: "missed", outcome: safeOutcome, actionWindow: buildActionWindow(context, setup.plan, safeOutcome, "missed") };
  }
  // Fresh-entry window scales with the confirmation timeframe (m15 base of 16 bars, like the
  // fill timeout). A READY signal whose window has expired is not READY — it is missed;
  // "Plan hazır" and "süresi doldu" must never appear together.
  const windowCandles = 16 * (anchor.spec.confirmTf === "1d" ? 96 : anchor.spec.confirmTf === "4h" ? 16 : anchor.spec.confirmTf === "1h" ? 4 : 1);
  const stage = readyCandidate ? "ready" : "watch";
  const actionWindow = buildActionWindow(context, setup.plan, safeOutcome, stage, windowCandles);
  if (stage === "ready" && actionWindow.status === "expired") {
    return { stage: "missed", outcome: safeOutcome, actionWindow: buildActionWindow(context, setup.plan, safeOutcome, "missed", windowCandles) };
  }
  return { stage, outcome: safeOutcome, actionWindow };
}

function evidenceFor(context: MarketContext, anchor: AnchorCtx, setup: CrtSetup): SignalEvidenceItem[] {
  const bias = anchorBias(anchor);
  return [
    // Master §6: lifecycle tam zinciriyle kanıt olarak sunulur (yalnız "ready mi" değil).
    { id: "crt-lifecycle", label: "CRT Lifecycle", status: setup.lifecycleState === "INVALIDATED" ? "fail" : setup.lifecycleState === "CONFIRMED" || setup.lifecycleState === "COMPLETED" || setup.lifecycleState.startsWith("TARGETING") ? "pass" : "neutral", detail: `${setup.lifecycleState} — Master §6 zinciri: CANDIDATE → ACTIVE_RANGE → SIDE_SWEPT → RETURNED_INSIDE → CONFIRMATION_PENDING → CONFIRMED → TARGETING_MIDPOINT/OPPOSITE → COMPLETED.`, timeframe: anchor.spec.rangeTf },
    { id: "crt-bias", label: "CRT Bias / DOL", status: bias.direction === setup.direction ? "pass" : "neutral", detail: bias.summary, timeframe: anchor.spec.rangeTf, price: bias.drawLevel },
    { id: "htf-alignment", label: "HTF Yön Uyumu", status: setup.htfAlignment.fullyAligned ? "pass" : setup.htfAlignment.aligned ? "neutral" : "fail", detail: setup.htfAlignment.summary, timeframe: setup.htfAlignment.required[0] },
    { id: "crt-range", label: `${anchor.spec.rangeTf.toUpperCase()} Candle Range`, status: "pass", detail: anchor.range.source, timeframe: anchor.spec.rangeTf, price: anchor.range.midpoint },
    { id: "reference-candle", label: "Reference Candle", status: !setup.referenceCandle ? "neutral" : setup.referenceCandle.grade === "A" || setup.referenceCandle.grade === "B" ? "pass" : "warning", detail: setup.referenceCandle ? `reference_candle_score ${setup.referenceCandle.score}/100 (${setup.referenceCandle.grade}). ${setup.referenceCandle.reasons[0]}` : "Range mumu skorlanamadı.", timeframe: anchor.spec.rangeTf, price: anchor.range.midpoint },
    { id: "valid-pullback", label: "Valid Pullback", status: validCrtPullback(anchor.rangeCandles, setup.direction).valid ? "pass" : "neutral", detail: validCrtPullback(anchor.rangeCandles, setup.direction).summary, timeframe: anchor.spec.rangeTf },
    { id: "poi", label: "POI", status: setup.poi ? "pass" : "neutral", detail: setup.poi ? `${setup.poi.label} kalite bonusu olarak map edildi.` : "FVG/OB yok; ChoCH kapanışı varsa CRT yine geçerlidir.", timeframe: anchor.spec.confirmTf, candleIndex: setup.poi?.candleIndex, price: setup.poi?.midpoint },
    { id: "manipulation", label: "Manipulation", status: setup.manipulation ? "pass" : "fail", detail: setup.manipulation ? `${anchor.spec.rangeTf.toUpperCase()} CRT ${setup.direction === "short" ? "high" : "low"} wick ile alındı; ${setup.raidClosed ? "C2 içeride kapandı → Candle 3." : "C2 kapanışı bekleniyor (sadece Candle 3 işlenir)."}` : `${anchor.spec.rangeTf.toUpperCase()} CRT high/low raid yok.`, timeframe: anchor.spec.rangeTf, candleIndex: setup.manipulation?.candleIndex, price: setup.manipulation?.level },
    {
      id: "choch",
      label: "ChoCH / Just",
      status: setup.choch ? "pass" : "fail",
      detail: setup.choch
        ? `Kapalı displacement mum ${formatPrice(setup.choch.level)} internal swing seviyesini kırdı (${(setup.choch.bodyRatio * 100).toFixed(0)}% body, ${setup.choch.rangeAtr.toFixed(2)}x range).`
        : setup.chochReference
          ? `${formatPrice(setup.chochReference.level)} internal swing seviyesinde güçlü kapanış bekleniyor.`
          : "Raid öncesinde doğrulanmış internal swing bulunamadı.",
      timeframe: anchor.spec.confirmTf,
      candleIndex: setup.choch?.candleIndex ?? setup.chochReference?.candleIndex,
      time: anchor.confirmCandles[setup.choch?.candleIndex ?? setup.chochReference?.candleIndex ?? -1]?.time,
      price: setup.choch?.level ?? setup.chochReference?.level,
      metadata: {
        referenceCandleIndex: setup.choch?.referenceCandleIndex ?? setup.chochReference?.candleIndex,
        confirmationCandleIndex: setup.choch?.candleIndex,
        bodyRatio: setup.choch?.bodyRatio,
        rangeAtr: setup.choch?.rangeAtr
      }
    },
    { id: "entry", label: "Entry", status: setup.plan.entryStatus === "confirmed" ? "pass" : "fail", detail: typeof setup.retestIndex === "number" ? setup.entryModel1 ? `Giriş A: Model #1 mumu C3 içinde gövdeyle kapandı; giriş kapanıştan ${formatPrice(setup.plan.entry)} (retest beklenmedi).` : setup.entryAtClose ? `Retest mumu işlem yönünde kapandı; giriş kapanıştan ${formatPrice(setup.plan.entry)}.` : `ChoCH sonrası ${formatPrice(setup.plan.entry)} retest entry görüldü.` : setup.choch ? `ChoCH kapandı; ${formatPrice(setup.plan.entry)} giriş seviyesine retest teması ve ardından işlem yönünde mum kapanışı bekleniyor (kapanış gelmeden işlem yok).` : "ChoCH kapanışı gelmeden entry yok.", timeframe: anchor.spec.confirmTf, candleIndex: setup.retestIndex ?? setup.choch?.candleIndex, time: (anchor.liveConfirmCandles[setup.retestIndex ?? setup.choch?.candleIndex ?? -1]?.time ?? 0) + (setup.entryAtClose ? confirmDurationMs(anchor.spec.confirmTf) : 0) || undefined, price: setup.plan.entry, ...(setup.entryAtClose ? { metadata: { atClose: true, entryModel: setup.entryModel1 ? "A" : "B" } } : typeof setup.retestIndex === "number" ? { metadata: { entryModel: "B" } } : {}) },
    { id: "eq-management", label: "T1 EQ (%50)", status: "neutral", detail: `T1 EQ ${formatPrice(setup.plan.targets[0])}: pozisyonun %50'si burada kapanır, kalan yarım orijinal stopla T2'ye koşar (EQ RR ${formatR(setup.plan.extensionRR ?? 0)}).`, timeframe: anchor.spec.rangeTf, price: setup.plan.targets[0] },
    { id: "dol-target", label: "T2 DOL / TP", status: setup.plan.rr >= (setup.plan.minimumRR ?? DEFAULT_EXIT_MINIMUM_RR) ? "pass" : "warning", detail: `T2 DOL ${formatPrice(setup.plan.targets[1])}: kalan %50 burada kapanır, DOL net RR ${formatR(setup.plan.rr)}.`, timeframe: anchor.spec.rangeTf, price: setup.plan.targets[1] }
  ];
}

// Owner kuralı (2026-07-26): "sweep gördük diye otomatik ters işlem aramayacağız." Güçlü HTF
// trend + fiyatın swept range kenarının ÖTESİNDE kapanışla KABUL görmesi (reclaim yok) =
// continuation bağlamı; CRT reversal orada bastırılır (gösterilmez). Reclaim'e dayalı gerçek CRT dönüşleri ETKİLENMEZ (onlarda fiyat range'e geri döner,
// kabul yoktur) — yani ölçülmüş "reversal-at-external-liquidity" edge'i korunur; yalnız
// kabul-edilmiş (fiyat geçip tutundu) karşı-trend fade'ler elenir.
function continuationAcceptanceSuppresses(context: MarketContext, anchor: AnchorCtx, setup: CrtSetup): boolean {
  // Yalnız HTF anchor'lara uygula (1d/1w = trendi tanımlayan büyük range'ler). 4h/1h taktik
  // raid'ler HTF trende karşı küçük düzeltmelerdir; onları CRT meşru fade eder. Owner örneği
  // (USDCHF) 1W range idi.
  if (anchor.spec.rangeTf !== "1d" && anchor.spec.rangeTf !== "1w" && anchor.spec.rangeTf !== "1M") return false;
  const daily = context.biasDetail?.daily;
  // Strong VEYA moderate directional daily yeterli (2026-07-27 genişletme: BTC gibi moderate uptrend'de
  // de accepted counter-trend fade bastırılsın). Yalnız weak/neutral bastırmaz.
  if (!daily || daily.confidence === "weak" || daily.bias === "neutral") return false;
  const dailyDir: TradeDirection = daily.bias === "bullish" ? "long" : "short";
  if (dailyDir === setup.direction) return false;          // reversal trend YÖNÜNDE — with-trend, dokunma
  const lastClose = anchor.confirmCandles.at(-1)?.close;
  if (typeof lastClose !== "number") return false;
  // Fiyat swept kenarın ötesinde kapanışla tutunuyor mu? short: range high üstü, long: range low altı.
  // Bu kontrol zaten reclaim-and-back-inside (geçerli dönüş) durumlarını dışlar: gerçek bir CRT
  // dönüşünde fiyat range'e geri dönmüştür (short için lastClose < rangeHigh), o yüzden bastırılmaz.
  return setup.direction === "short" ? lastClose > anchor.range.high : lastClose < anchor.range.low;
}

// The higher timeframes as they stood at `now`: closed candles, the running D/W/M candle with only the prices
// traded so far (`confirm` = confirm candles up to now), and the D/W/M structure read from them.
function contextAsOf(context: MarketContext, now: number, confirm: Candle[]): MarketContext {
  const weekShift = isCryptoSymbol(context.symbol) ? 0 : 12 * 60 * 60 * 1000; // FX week is labelled Monday, opens Sunday evening
  const asOf = (candles: Candle[], shift: number, finer: Candle[]): Candle[] => {
    const recent = candles.slice(-OPEN_TRADE_RANGE_HISTORY);
    const closed = recent.filter((_, index) => (recent[index + 1]?.time ?? Infinity) - shift <= now);
    const running = recent[closed.length];
    const start = running ? running.time - shift : Infinity;
    const inside = finer.filter((item) => item.time >= start);
    return running && inside.length ? [...closed, formingCandle(running, inside, start)] : closed;
  };
  const daily = asOf(context.timeframes.daily, 0, confirm);
  const weekly = asOf(context.timeframes.weekly, weekShift, [...daily, ...confirm]);
  const monthly = asOf(context.timeframes.monthly, 0, [...daily, ...confirm]);
  const biasDetail = context.biasDetail && { ...context.biasDetail, daily: detectStructuralBias(daily), weekly: detectStructuralBias(weekly), monthly: detectStructuralBias(monthly) };
  return {
    ...context,
    timeframes: { ...context.timeframes, daily, weekly, monthly },
    ...(biasDetail ? { biasDetail, bias: { ...context.bias, daily: biasDetail.daily.bias, weekly: biasDetail.weekly.bias, monthly: biasDetail.monthly.bias } } : {}),
    dataConfidence: { ...context.dataConfidence, stale: false }
  };
}

// Candle 3 as it stood while still forming: only its confirm candles so far, never its later high/low
// (and never beyond the candle itself).
function formingCandle(candle: Candle, confirm: Candle[], windowStart: number): Candle {
  const inside = confirm.filter((item) => item.time >= windowStart);
  if (!inside.length) return { ...candle, closed: false };
  return { ...candle, high: Math.min(candle.high, Math.max(...inside.map((item) => item.high))), low: Math.max(candle.low, Math.min(...inside.map((item) => item.low))), close: inside[inside.length - 1].close, closed: false };
}

// A trade is taken when its entry candle closes, or not at all (2026-12-28). A setup whose entry candle closed
// while a rule was still missing (e.g. no HTF direction yet) became READY hours or days later at the OLD entry
// price, which nobody could get any more: 35 of 179 trades of the 2-year test, +12.3R on paper, −7.7R at the
// price of that moment. Re-read with the candles of the entry's close, so an alert that is late only because
// the server was down still goes out. lateReady: "allow" = the old behaviour (measurement).
const LATE_READY_BLOCKER = "Giriş mumu kapandığında kurallar tamam değildi; fiyat kaçtı, kovalanmaz.";
function readyAtItsEntry(context: MarketContext, settings: StrategyInput["settings"], anchor: AnchorCtx, setup: CrtSetup): boolean {
  const index = setup.retestIndex;
  if (typeof index !== "number" || !anchor.raid || settings.candle3Plus === "on") return true; // C3+ is measurement only
  const c3 = candle3Window(anchor.rangeCandles, anchor.raid, anchor.spec.rangeTf, isCryptoSymbol(context.symbol));
  const at = c3 ? anchor.rangeCandles.findIndex((candle) => candle.time === c3.start) : -1;
  const later = anchor.confirmCandles.length - 1 - index;
  if (later <= 0) return true;
  const confirm = anchor.confirmCandles.slice(0, index + 1);
  const range = at < 0 || !c3 ? anchor.rangeCandles : [...anchor.rangeCandles.slice(0, at), formingCandle(anchor.rangeCandles[at], confirm, c3.start - c3.shift)];
  const staleRaid = (settings.staleRaid ?? "hold") as StaleRaidMode;
  const then = buildAnchorCtx(context, anchor.spec, settings.c3BeyondC2 === "invalidate", settings.t2Target !== "opposite", staleRaid, { range, confirm });
  const now = anchor.confirmCandles[index].time + confirmDurationMs(anchor.spec.confirmTf);
  if (!then) return false;
  const thenContext = contextAsOf(context, now, confirm);
  const atEntry = buildAnchorSetup(thenContext, settings, then);
  // A setup hidden at that moment (price accepted beyond the edge with the daily trend) was no trade either.
  return Boolean(atEntry?.readyEligible && !continuationAcceptanceSuppresses(thenContext, then, atEntry));
}

function signalFromAnchor(context: MarketContext, settings: StrategyInput["settings"], anchor: AnchorCtx): TradingSignal | undefined {
  const read = buildAnchorSetup(context, settings, anchor);
  const setup: CrtSetup | undefined = read?.readyEligible && settings.lateReady !== "allow" && !readyAtItsEntry(context, settings, anchor, read)
    ? { ...read, readyEligible: false, lateReady: true, setupPhase: "model", blockers: [...read.blockers, LATE_READY_BLOCKER] }
    : read;
  // Every anchor timeframe (4h/1d/1w) that produces a direction is surfaced — a directional
  // bias with a defined range is a live "raid bekleniyor" read, not noise. directionForAnchor
  // already returns undefined when no raid and no directional bias exist, so a pair with no
  // read on a timeframe simply yields nothing there.
  if (!setup) return undefined;
  // Kabul-edilmiş karşı-trend fade'i bastır (owner 2026-07-26): trend güçlü ve fiyat kenarın
  // ötesinde kabul görmüşse bu reversal değil, continuation'dır.
  if (continuationAcceptanceSuppresses(context, anchor, setup)) return undefined;
  // Do not hide weak-location CRT reads. They are not READY, but they are still useful
  // heads-up context: "daily/weekly CRT is active, wait for LTF confirmation or ignore if
  // key level is missing." Hiding them is why valid-looking Daily CRT ideas never appeared.
  const readyCandidate = setup.readyEligible;
  const life = lifecycle(context, anchor, setup, readyCandidate);
  // Open trade only: opposing SMT + opposing MSS after the fill cancels the DOL (warning only).
  const targetInvalidation = life.outcome.status === "open" && typeof setup.retestIndex === "number"
    ? crtTargetInvalidation({ candles: anchor.confirmCandles, direction: setup.direction, entryIndex: setup.retestIndex, smtDivergences: context.smtDivergences })
    : undefined;
  const grade = gradeFromScore(setup.score);
  // Romeo's CRT is there (owner's heads-up alert, 2026-12-10): C2 closed inside after sweeping C1 in
  // this direction, at a key level, with the HTF direction, and Candle 3 still tradeable.
  const c3Window = anchor.raid?.direction === setup.direction ? candle3Window(anchor.rangeCandles, anchor.raid, anchor.spec.rangeTf, isCryptoSymbol(context.symbol)) : undefined;
  const crtFormed = Boolean(c3Window && setup.raidClosed && setup.directionSource === "raid"
    && (setup.anchorAtKeyLevel || setup.fvgConfluence) && setup.htfAlignment.aligned
    && !setup.candle3Expired && !setup.c3BeyondC2 && !setup.eqConsumed && !setup.retestFar && life.stage !== "invalidated");
  // Trende karşı mı: daily yapısal yön (varsa) sinyal yönüne ters (bilgi; HTF kapısı ayrı).
  const dailyBias = context.biasDetail?.daily?.bias;
  const dailyDir = dailyBias === "bullish" ? "long" : dailyBias === "bearish" ? "short" : "none";
  const counterTrend = dailyDir !== "none" && dailyDir !== setup.direction;
  const position = calculatePositionSize({
    account: accountFromSettings(settings),
    symbol: context.symbol,
    entry: setup.plan.entry,
    stopLoss: setup.plan.stopLoss,
    // Size comes from the stop distance; the gain shown is to the DOL (T2, the runner's target).
    target: setup.plan.targets[1] ?? setup.plan.targets[0],
    grade,
    minimumRR: setup.plan.minimumRR
  });
  return {
    id: `${context.symbol}-${setup.direction}-${anchor.confirmCandles.at(-1)?.time ?? Date.now()}-crt-${anchor.spec.rangeTf}`,
    strategyId: CRT_STRATEGY_ID,
    counterTrend,
    symbol: context.symbol,
    direction: setup.direction,
    stage: life.stage,
    grade,
    score: setup.score,
    createdAt: Date.now(),
    timeframe: anchor.spec.confirmTf,
    plan: setup.plan,
    context,
    decisionSummary: crtDecisionSummary(context, anchor, setup, grade, position.warnings),
    evidence: evidenceFor(context, anchor, setup),
    riskWarnings: position.warnings,
    outcome: life.outcome,
    governance: governanceFor(context, anchor, setup),
    actionWindow: life.actionWindow,
    crtAnchor: {
      rangeTf: anchor.spec.rangeTf,
      confirmTf: anchor.spec.confirmTf,
      raidActive: Boolean(anchor.raid && anchor.raid.direction === setup.direction),
      raidClosed: setup.raidClosed,
      rangeHigh: anchor.range.high,
      rangeLow: anchor.range.low,
      origin: "standard",
      setupPhase: setup.setupPhase,
      // Stage invalidated ise lifecycle de dürüstçe INVALIDATED olur (Master §6).
      lifecycleState: life.stage === "invalidated" ? "INVALIDATED" : setup.lifecycleState,
      crtState: deriveCrtState(setup, life.stage, life.outcome.status),
      referenceCandleScore: setup.referenceCandle?.score,
      referenceCandleGrade: setup.referenceCandle?.grade,
      turtleSoup: Boolean(setup.turtleSoup),
      exitWarning: targetInvalidation?.message,
      crtFormed,
      candle3Start: c3Window?.start
    }
  };
}

// Master §6: derive the CRT lifecycle state from the setup facts + realized outcome.
function deriveCrtState(setup: CrtSetup, stage: TradingSignal["stage"], outcomeStatus: SignalOutcome["status"]): CrtState {
  if (outcomeStatus === "tp2") return "COMPLETED";
  // tp1 = T1 taken at EQ and the rest closed before T2 (stop; old model: break-even); breakeven = the old dol-be scratch.
  if (outcomeStatus === "tp1" || outcomeStatus === "breakeven") return "COMPLETED";
  if (stage === "invalidated" || outcomeStatus === "stopped") return "INVALIDATED";
  if (outcomeStatus === "open") return "TARGETING_MIDPOINT";
  if (setup.plan.entryStatus === "confirmed") return "CONFIRMED";
  if (setup.choch) return "CONFIRMATION_PENDING";
  if (setup.manipulation?.reclaimed) return "RETURNED_INSIDE";
  if (setup.manipulation) return "SIDE_SWEPT";
  return "ACTIVE_RANGE";
}

function anchorSignal(context: MarketContext, settings: StrategyInput["settings"], spec: AnchorSpec): TradingSignal | undefined {
  const voids = settings.c3BeyondC2 === "invalidate";
  const t2C1Open = settings.t2Target !== "opposite";
  const staleRaid = (["yield", "yield-opposite", "yield-target"].includes(String(settings.staleRaid)) ? settings.staleRaid : "hold") as StaleRaidMode;
  const anchor = buildAnchorCtx(context, spec, voids, t2C1Open, staleRaid);
  const signal = anchor ? signalFromAnchor(context, settings, anchor) : undefined;
  if (!voids || !anchor) return signal;
  // Bug fix 2026-12-16 (BNBUSD 1D long, 16 Dec): the raid-level C3-beyond-C2 skip ignores the entry,
  // so a trade that FILLED inside C3 vanished (site, exit warnings) once C3 later traded past C2's
  // extreme. The rule voids the CRT only when the breach comes BEFORE the entry; after it the breach
  // only matters for the stop (at C2's extreme). The setup itself already checks the breach up to the
  // entry (crtC3BeyondC2Index), so re-read the pair without the raid-level skip and keep it when its
  // entry filled, it is still open and not invalidated.
  const kept = buildAnchorCtx(context, spec, false, t2C1Open, staleRaid);
  if (!kept?.raid || (anchor.raid && kept.raid.time === anchor.raid.time && kept.range.high === anchor.range.high && kept.range.low === anchor.range.low)) return signal;
  const filled = signalFromAnchor(context, settings, kept);
  return filled && filled.outcome.entryTouched && filled.outcome.status === "open" && filled.stage !== "invalidated" ? filled : signal;
}

// Bug fix 2026-12-22 (XRPUSD 1D long): an open trade vanished from the site in two ways — a later range
// candle closed outside C1 (the raid is dropped), or the entry was re-read from an FVG that price had
// filled since ("no entry came"). Live scan only (settings.openTrades "keep"; replay and measurement
// record a trade at its fill): walk each recent Candle 3 confirm candle by confirm candle as the live scan
// did, take the first READY, freeze THAT plan and follow it on today's candles. Stage "missed" = no new entry.
const OPEN_TRADE_CONFIRM_HISTORY = 200;
// Range/HTF history each step reads (key levels, swings and averages look back far less).
const OPEN_TRADE_RANGE_HISTORY = 120;

function openTradesAtFill(context: MarketContext, settings: StrategyInput["settings"], spec: AnchorSpec, current: TradingSignal | undefined): TradingSignal[] {
  const staleRaid = (settings.staleRaid ?? "hold") as StaleRaidMode;
  const recent = (candles: Candle[]) => candles.slice(-OPEN_TRADE_RANGE_HISTORY);
  const range = recent(rangeCandlesFor(context, spec));
  const confirm = confirmCandlesFor(context, spec);
  const kept: TradingSignal[] = [];
  for (let c3 = Math.max(2, range.length - RAID_PERSISTENCE_LOOKBACK); c3 < range.length; c3 += 1) {
    const rangeThen = [...range.slice(0, c3), { ...range[c3], closed: false }];
    const { raid } = detectAnchorRaid(rangeThen, spec, { staleRaid });
    const window = raid?.closed && raid.time === range[c3 - 1].time ? candle3Window(range, raid, spec.rangeTf, isCryptoSymbol(context.symbol)) : undefined;
    if (!window) continue;
    const first = confirm.findIndex((candle) => inCandle3(window, candle.time) !== "before");
    if (first < 0) continue;
    const from = Math.max(0, first - OPEN_TRADE_CONFIRM_HISTORY);
    for (let index = first; index < confirm.length && inCandle3(window, confirm[index].time) === "inside"; index += 1) {
      const now = confirm[index].time;
      // The setup's own range candles come from the anchor below; these only feed HTF direction and key levels.
      const then = contextAsOf(context, now + confirmDurationMs(spec.confirmTf), confirm.slice(from, index + 1));
      const anchor = buildAnchorCtx(context, spec, settings.c3BeyondC2 === "invalidate", settings.t2Target !== "opposite", staleRaid, {
        range: [...range.slice(0, c3), formingCandle(range[c3], confirm.slice(first, index + 1), window.start - window.shift)], confirm: confirm.slice(from, index + 1)
      });
      if (!anchor) break;
      const setup = buildAnchorSetup(then, settings, anchor);
      if (!setup?.readyEligible || typeof setup.retestIndex !== "number") continue;
      const outcome = outcomeForSetup(context, anchor, setup);
      const signal = outcome.status === "open" ? signalFromAnchor(then, settings, anchor) : undefined;
      if (signal) {
        const warning = crtTargetInvalidation({ candles: confirm, direction: setup.direction, entryIndex: from + setup.retestIndex, smtDivergences: context.smtDivergences });
        kept.push({
          ...signal,
          id: `${context.symbol}-${setup.direction}-${confirm.at(-1)?.time ?? now}-crt-${spec.rangeTf}-c3-${window.start}`,
          context,
          stage: "missed",
          outcome,
          actionWindow: buildActionWindow(context, setup.plan, outcome, "missed"),
          crtAnchor: signal.crtAnchor ? { ...signal.crtAnchor, crtFormed: false, exitWarning: warning?.message } : undefined
        });
      }
      break; // one trade per Candle 3: the first READY is the one that was sent
    }
  }
  // The current reading of the same Candle 3 wins while it still shows that trade itself: READY, or filled
  // and running ("missed"). A filled trade read as "watch" (e.g. weekend: stale data blocks READY) showed
  // as "Bekle" on the site (AUDUSD 1D, 2026-12-26): then the trade frozen at its fill is shown.
  const sameC3 = (signal: TradingSignal) => Boolean(current?.crtAnchor?.raidActive) && current?.crtAnchor?.candle3Start === signal.crtAnchor?.candle3Start;
  const shown = (signal: TradingSignal) => sameC3(signal) && (current!.stage === "ready" || (current!.stage === "missed" && current!.outcome.entryTouched && current!.outcome.status === "open"));
  const extra = kept.filter((signal) => !shown(signal));
  return current && !extra.some(sameC3) ? [current, ...extra] : extra;
}

const STAGE_RANK: Record<string, number> = { ready: 0, watch: 1, missed: 2, invalidated: 3 };

function signalPriority(signal: TradingSignal): number {
  if (signal.crtAnchor?.raidActive) return 0;
  return 1;
}

const RANGE_TF_RANK: Record<string, number> = { "4h": 0, "1d": 1, "1w": 2, "1M": 3 };

function signalsFromContext(context: MarketContext, settings: StrategyInput["settings"]): TradingSignal[] {
  // Owner decision 2026-12-08: the 4H→15m family is off (source gives no clear 4H confirm TF; one year
  // of crypto: 214 trades, −20R gross / −74.5R net). Off via anchor4h: "off" — set by the live scan, Telegram, site replay and the funnel default; tests and measurement may keep it on.
  const anchors = settings.anchor4h !== "off" ? ANCHORS : ANCHORS.filter((spec) => spec.rangeTf !== "4h");
  const signals = anchors.flatMap((spec) => {
    const current = anchorSignal(context, settings, spec);
    return settings.openTrades === "keep" ? openTradesAtFill(context, settings, spec, current) : [current];
  })
    .filter((signal): signal is TradingSignal => Boolean(signal))
    .sort((a, b) => (STAGE_RANK[a.stage] ?? 9) - (STAGE_RANK[b.stage] ?? 9)
      || (RANGE_TF_RANK[String(a.crtAnchor?.rangeTf)] ?? 9) - (RANGE_TF_RANK[String(b.crtAnchor?.rangeTf)] ?? 9)
      || signalPriority(a) - signalPriority(b)
      || b.score - a.score);
  // Gerçek chop = YALNIZ HTF anchorların (1d/1w) zıt yönlü canlı raid'i (ör. haftalık short vs
  // günlük long). Bir 1d/1w long ile bir LTF (4h/1h) short ÇAKIŞMASI chop DEĞİLDİR — o "HTF trend
  // + LTF pullback"tir ve HTF long asıl okumadır; onu "chop dur"a indirmek gerçek setup'ı siler
  // (2026-07-28: chop-collapse BTC 1d long'unu böyle gizlemişti). Bu yüzden chop determinasyonu
  // sadece 1d/1w raid yönlerine bakar.
  const htfRaidDirections = new Set(
    signals
      .filter((signal) => signal.crtAnchor?.raidActive
        && (signal.crtAnchor?.rangeTf === "1d" || signal.crtAnchor?.rangeTf === "1w" || signal.crtAnchor?.rangeTf === "1M")
        && signal.stage !== "missed" && signal.stage !== "invalidated")
      .map((signal) => signal.direction)
  );
  if (htfRaidDirections.size > 1) {
    const note = "Anchor çatışması: üst timeframe'lerde zıt yönlü canlı raid'ler var; LTF onayı gelmeden yön yok, chop bu çatışmanın kendisi.";
    for (const signal of signals) {
      signal.governance.warnings = Array.from(new Set([note, ...signal.governance.warnings]));
      signal.decisionSummary.warnings = Array.from(new Set([note, ...signal.decisionSummary.warnings])).slice(0, 8);
      // Aktif (watch/ready) sinyaller chop olarak işaretlenir: sıralamada en dibe iner, UI tek
      // "chop, dur" satırına indirir. Missed/invalidated zaten radar dışı.
      if (signal.stage !== "missed" && signal.stage !== "invalidated") signal.chopConflict = true;
    }
  }
  return signals;
}

// Test erişimi: kabul-bastırma saf fonksiyonu doğrudan doğrulanabilsin.
export const __crtInternals = { continuationAcceptanceSuppresses };

export const crtStrategy: StrategyModule = {
  id: CRT_STRATEGY_ID,
  name: "CRT Candle Range",
  description: "Candle Range Theory: range, tek taraflı manipulation, LTF dağılım kapanışı ve karşı range kenarı hedefi.",
  requiredTimeframes: ["1M", "1w", "1d", "4h", "1h", "15m", "5m"],
  defaultSettings: {
    exitMinimumRR: DEFAULT_EXIT_MINIMUM_RR,
    mode: "watch_ready",
    useExecutionCosts: true,
    slippageStress: "normal",
    noAutoExecution: true,
    exitModel: "eq-partial"
  },
  scan(input: StrategyInput): StrategyResult {
    // SMT-only data (DXY, silver, ES, YM) is a partner, never a setup.
    if (SYMBOL_SPEC[input.context.symbol]?.smtOnly) return { signals: [], rejectedSetups: [] };
    const signals = signalsFromContext(input.context, input.settings);
    const best = signals[0];
    return {
      signals,
      rejectedSetups: best && best.stage !== "ready"
        ? [{ symbol: input.context.symbol, strategyId: this.id, reason: best.governance.blockers[0] ?? best.plan.planWarnings[0] ?? "CRT confirmation bekleniyor.", score: best.score }]
        : []
    };
  },
  backtest(input: BacktestInput) {
    return performanceFromSignals(
      input.contexts
        .map((context) => signalsFromContext(context, input.settings)[0])
        .filter((signal): signal is TradingSignal => Boolean(signal))
    );
  }
};
