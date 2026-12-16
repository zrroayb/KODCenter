import type { Candle, MarketContext, TradeDirection } from "../../ict/types";

// HTF direction + key levels come from the Monthly / Weekly / Daily CRT (owner rule 2026-11-14:
// "weekly daily monthly CRT bakacaksın"). Per timeframe, read the textbook 3-candle cycle on the
// last CLOSED candle as C2: it wick-swept exactly ONE side of a C1 up to 6 candles back (not
// necessarily the one right before — owner rule 2026-11-17; every candle in between stayed inside
// C1, so C2 is the first to take it) and closed back inside → that timeframe is in Candle 3 and draws to C1's opposite extreme.
// Swept high → bearish, swept low → bullish. Anything else (no sweep, both sides, close beyond
// = acceptance) is no active CRT on that timeframe.
export type HtfCrtTimeframe = "1d" | "1w" | "1M";

export type HtfCrtRead = {
  timeframe: HtfCrtTimeframe;
  direction?: TradeDirection;
  // The CRT formed but its Candle 3 (still forming) already finished it: "target" = C3 reached
  // C1's opposite extreme (the draw is delivered), "invalidated" = C3 traded beyond the extreme C2
  // swept. Either way this timeframe gives NO direction (audit B7, 2026-11-14).
  spent?: "target" | "invalidated";
  // Candle 1 of the active CRT (when there is one).
  c1?: { high: number; low: number; time: number };
};

const ORDER: HtfCrtTimeframe[] = ["1d", "1w", "1M"];
const RANK: Record<string, number> = { "4h": 0, "1d": 1, "1w": 2, "1M": 3 };

export function htfCandles(context: MarketContext, timeframe: HtfCrtTimeframe): Candle[] {
  if (timeframe === "1d") return context.timeframes.daily;
  if (timeframe === "1w") return context.timeframes.weekly;
  return context.timeframes.monthly;
}

// Same convention as detectAnchorRaid: rows with an explicit closed flag are filtered by it;
// legacy/demo rows without flags treat the last row as the forming candle.
export function closedHtfCandles(candles: Candle[]): Candle[] {
  const hasExplicitState = candles.some((candle) => typeof candle.closed === "boolean");
  return hasExplicitState ? candles.filter((candle) => candle.closed !== false) : candles.slice(0, -1);
}

function formingHtfCandle(candles: Candle[]): Candle | undefined {
  const hasExplicitState = candles.some((candle) => typeof candle.closed === "boolean");
  return hasExplicitState ? candles.filter((candle) => candle.closed === false).at(-1) : candles.at(-1);
}

// Same lookback as the engine's RAID_PERSISTENCE_LOOKBACK.
const C1_LOOKBACK = 6;

export type CrtCycleRead = Omit<HtfCrtRead, "timeframe">;

// THE single 3-candle CRT definition shared by the D/W/M direction read and the chart (audit B6,
// 2026-11-14): C2 = the last CLOSED candle; C1 = a closed candle up to C1_LOOKBACK candles before
// it that C2 is the FIRST to sweep (all candles in between stayed inside C1 — same search as the
// engine's detectAnchorRaid, oldest C1 first). C2 swept exactly one side and closed back inside
// → Candle 3 is live, with the forming candle checked for a spent CRT. Owner rule 2026-11-17:
// C1 does not have to be the candle right before C2.
export function readCrtCycle(candles: Candle[]): CrtCycleRead {
  const closed = closedHtfCandles(candles).filter((candle) => candle.high > candle.low);
  const c2 = closed.at(-1);
  if (!c2) return {};
  const last = closed.length - 1;
  let c1: Candle | undefined;
  for (let index = Math.max(0, last - C1_LOOKBACK); index < last && !c1; index += 1) {
    const candidate = closed[index];
    const between = closed.slice(index + 1, last);
    if (!between.every((candle) => candle.high <= candidate.high && candle.low >= candidate.low)) continue;
    const high = c2.high > candidate.high;
    const low = c2.low < candidate.low;
    const inside = c2.close <= candidate.high && c2.close >= candidate.low;
    if (high !== low && inside) c1 = candidate;
  }
  if (!c1) return {};
  const sweptHigh = c2.high > c1.high;
  const range = { high: c1.high, low: c1.low, time: c1.time };
  const c3 = formingHtfCandle(candles);
  if (c3 && c3.time > c2.time) {
    const targetHit = sweptHigh ? c3.low <= c1.low : c3.high >= c1.high;
    const beyondSweep = sweptHigh ? c3.high > c2.high : c3.low < c2.low;
    if (beyondSweep) return { spent: "invalidated", c1: range };
    if (targetHit) return { spent: "target", c1: range };
  }
  return { direction: sweptHigh ? "short" : "long", c1: range };
}

export function readHtfCrt(candles: Candle[], timeframe: HtfCrtTimeframe): HtfCrtRead {
  return { timeframe, ...readCrtCycle(candles) };
}

// The D/W/M timeframes strictly above an anchor's range timeframe (4H → D/W/M, 1D → W/M,
// 1W → M, 1M → none: the monthly CRT is the top of the chain).
export function higherCrtTimeframes(rangeTf: string): HtfCrtTimeframe[] {
  const rank = RANK[rangeTf] ?? 0;
  return ORDER.filter((timeframe) => RANK[timeframe] > rank);
}

export function readHigherCrts(context: MarketContext, rangeTf: string): HtfCrtRead[] {
  return higherCrtTimeframes(rangeTf).map((timeframe) => readHtfCrt(htfCandles(context, timeframe), timeframe));
}

// Key levels = OLD HTF highs/lows on the D/W/M timeframes ABOVE the anchor: the three closed
// candles of each that ended before the anchor's Candle 1 opened (the higher candle that
// contains C1 is skipped). So C1 can never validate itself — a 1D C1's high is not its own
// "PDH". The monthly anchor (nothing above) uses the ten closed months before C1.
// Opening prices (CRT Secrets #6, DEFAULT since 2026-12-07; pass `opensFor` to include them): the
// same candles' opens — "down close candles as support, up close candles as resistance". A long
// (swept low) gets the opens of down-close candles, a short (swept high) those of up-close candles.
export function crtKeyLevels(
  context: MarketContext,
  rangeTf: string,
  c1Time: number,
  opensFor?: "long" | "short",
  // Romeo, "Key levels that actually work" (CRTology ep.8, 2026-12-12 default): closing prices and
  // the 50% of candles are key levels too, next to highs, lows and opening prices.
  closesAndMid = false
): Array<{ level: number; timeframe: HtfCrtTimeframe }> {
  const levels: Array<{ level: number; timeframe: HtfCrtTimeframe }> = [];
  const push = (candle: Candle, timeframe: HtfCrtTimeframe) => levels.push(...candleKeyLevels(candle, opensFor, closesAndMid).map((level) => ({ level, timeframe })));
  const higher = higherCrtTimeframes(rangeTf);
  if (higher.length === 0) {
    const older = closedHtfCandles(context.timeframes.monthly).filter((candle) => candle.time < c1Time).slice(-10);
    for (const candle of older) push(candle, "1M");
    return levels;
  }
  for (const timeframe of higher) {
    // The higher candle C1 sits in = the latest one (closed or forming) opened at/before C1.
    const all = htfCandles(context, timeframe);
    const container = [...all].reverse().find((candle) => candle.time <= c1Time);
    const before = container ? container.time : c1Time;
    const older = closedHtfCandles(all).filter((candle) => candle.time < before).slice(-3);
    for (const candle of older) push(candle, timeframe);
  }
  return levels;
}

// Price levels one old candle offers as key levels: high, low, the opening price on the side that
// acts as support/resistance (long: a down-close candle's open, short: an up-close candle's open)
// and, with closesAndMid, the close and the 50% of the candle.
export function candleKeyLevels(candle: Candle, opensFor?: "long" | "short", closesAndMid = false): number[] {
  const levels = [candle.high, candle.low];
  const opensSide = opensFor === "long" ? candle.close < candle.open : opensFor === "short" ? candle.close > candle.open : false;
  if (opensSide) levels.push(candle.open);
  if (closesAndMid) levels.push(candle.close, (candle.high + candle.low) / 2);
  return levels;
}

// Romeo key level (DEFAULT since 2026-11-28; keyLevel: "candles" turns it off): HTF swing highs/lows — a closed
// D/W/M candle whose high (low) is above (below) the two candles on each side — among the 20
// closed candles that ended before the higher candle containing C1. Added to crtKeyLevels' old
// candle highs/lows.
export function crtSwingKeyLevels(
  context: MarketContext,
  rangeTf: string,
  c1Time: number
): Array<{ level: number; timeframe: HtfCrtTimeframe }> {
  const levels: Array<{ level: number; timeframe: HtfCrtTimeframe }> = [];
  const timeframes = higherCrtTimeframes(rangeTf);
  for (const timeframe of timeframes.length ? timeframes : (["1M"] as HtfCrtTimeframe[])) {
    const all = htfCandles(context, timeframe);
    const container = [...all].reverse().find((candle) => candle.time <= c1Time);
    const before = timeframes.length && container ? container.time : c1Time;
    const older = closedHtfCandles(all).filter((candle) => candle.time < before).slice(-20);
    for (let index = 2; index < older.length - 2; index += 1) {
      const here = older[index];
      const side = older.slice(index - 2, index + 3).filter((_, k) => k !== 2);
      if (side.every((candle) => here.high > candle.high)) levels.push({ level: here.high, timeframe });
      if (side.every((candle) => here.low < candle.low)) levels.push({ level: here.low, timeframe });
    }
  }
  return levels;
}

// Romeo HTF trend direction (DEFAULT since 2026-11-28, funnel run 46201532933: V8 19.5 READY,
// +9.42R mean, every shift positive; htfDirection: "dwm-crt" = the D/W/M-CRT-only rule): the structural trend of
// the higher timeframes counts as direction too — no D/W/M CRT may point against the setup, and
// either a D/W/M CRT or a higher-timeframe structural bias must point with it.
export function htfTrendBiases(context: MarketContext, rangeTf: string): Array<{ timeframe: HtfCrtTimeframe; direction?: TradeDirection }> {
  return higherCrtTimeframes(rangeTf).map((timeframe) => {
    const bias = timeframe === "1d" ? context.bias.daily : timeframe === "1w" ? context.bias.weekly : context.bias.monthly;
    return { timeframe, direction: bias === "bullish" ? "long" : bias === "bearish" ? "short" : undefined };
  });
}
