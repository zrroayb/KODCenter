import type { Candle, Timeframe } from "../ict/types";
import { timeframeToMs } from "./timeframes";
import { tzOffsetHours } from "../session/sessionClock";

const HOUR_MS = 60 * 60 * 1000;

// FX / futures daily candle = New York calendar day, 00:00 → 00:00 NY (owner, 2026-12-13: "Romeo'ya
// uy full"; Romeo "What is CRT": "a reset tomorrow at midnight New York", daily C3 opens Monday
// midnight New York). Before: the 17:00 NY close (TradingView FX daily). The funnel can go back with
// --daily-anchor ny-close (17). Crypto (utc) is untouched; 4H stays on the 17:00 session grid.
let nyDailyAnchorHour = 0;
export function setNyDailyAnchorHour(hour: number) {
  nyDailyAnchorHour = hour;
}

function bucketEnd(bucketTime: number, targetTimeframe: Timeframe): number {
  if (targetTimeframe === "1M") {
    const date = new Date(bucketTime);
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
  }
  return bucketTime + timeframeToMs(targetTimeframe);
}

function sourceStep(candles: Candle[]): number {
  const diffs = candles
    .slice(1)
    .map((candle, index) => candle.time - candles[index].time)
    .filter((value) => value > 0)
    .sort((a, b) => a - b);
  return diffs[Math.floor(diffs.length / 2)] ?? 0;
}

function mergeBucket(bucket: Candle[], bucketTime: number, targetTimeframe: Timeframe, latestSourceClose: number, laterBucketExists = false): Candle {
  const first = bucket[0];
  const last = bucket[bucket.length - 1];
  return {
    time: bucketTime,
    open: first.open,
    high: Math.max(...bucket.map((candle) => candle.high)),
    low: Math.min(...bucket.map((candle) => candle.low)),
    close: last.close,
    volume: bucket.reduce((sum, candle) => sum + candle.volume, 0),
    // A bucket is over once a LATER bucket has started, whatever its nominal end says: an FX/futures
    // week labeled Monday 00:00 UTC ends at its nominal end, but the next week's first New York
    // session opens Sunday 22:00 UTC and stays forming until Monday 22:00 — the old end-only test kept
    // LAST week "forming" all Monday, so every weekly CRT was blind on Candle 3's first day (2026-12-07,
    // NAS100 1W→4H READY never alerted).
    closed: bucket.every((candle) => candle.closed !== false) && (laterBucketExists || bucketEnd(bucketTime, targetTimeframe) <= latestSourceClose)
  };
}

export type AggregationOptions = {
  // FX / futures weeks open Sunday ~17:00 New York: a Sunday-dated bar is the NEW week's first
  // session, not the old week's last (2026-09-26). Crypto (Binance) weeks run Monday–Sunday UTC,
  // so it keeps the default.
  sundayOpensWeek?: boolean;
  // Crypto (2026-12-06): 4H and daily candles on plain UTC buckets (00/04/08… UTC), as Binance and
  // TradingView draw them. The New York-close anchor is an FX/futures convention; on crypto it gave
  // 22/02/06… UTC 4H candles that exist on nobody's chart and did not even nest in the UTC daily.
  utc?: boolean;
};

function bucketStart(time: number, targetTimeframe: Timeframe, options: AggregationOptions = {}): number {
  // Weekly and monthly candles must align to the calendar: epoch-based 7d buckets start on
  // Thursdays and fixed 30d "months" drift across real month boundaries, which corrupts any
  // HTF bias read from those candles.
  // Calendar buckets read the candle's TRADE DATE: a New York-session daily opens the evening
  // before (Monday's session opens Sunday 17:00 NY = Sunday 21:00 UTC), so +12h lands it on its
  // trade day. A midnight-dated daily bar stays on its own date (+12h never crosses midnight).
  if (targetTimeframe === "1w") {
    const date = new Date(time + 12 * HOUR_MS);
    const day = date.getUTCDay();
    // Buckets stay labeled by their Monday date; a Sunday bar moves to the following Monday.
    const daysFromMonday = options.sundayOpensWeek && day === 0 ? -1 : (day + 6) % 7;
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - daysFromMonday);
  }
  if (targetTimeframe === "1M") {
    const date = new Date(time + 12 * HOUR_MS);
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
  }
  if (options.utc && (targetTimeframe === "1d" || targetTimeframe === "4h")) {
    const bucketSize = timeframeToMs(targetTimeframe);
    return Math.floor(time / bucketSize) * bucketSize;
  }
  if (targetTimeframe === "1d") {
    // FX / futures daily = New York day from nyDailyAnchorHour (00:00 NY by default, see above).
    // DST only flips on a Sunday 02:00 NY, while the market is shut, so per-candle offset is safe.
    const offset = tzOffsetHours("America/New_York", time);
    const anchorShift = ((((nyDailyAnchorHour - offset) % 24) + 24) % 24) * HOUR_MS;
    const bucketSize = timeframeToMs("1d");
    return Math.floor((time - anchorShift) / bucketSize) * bucketSize + anchorShift;
  }
  if (targetTimeframe === "4h") {
    // CRT reads 4H candles off New York-close charts: the daily opens at 17:00 New York, so
    // 4H candles open at 17/21/01/05/09/13 NY — the 01/05/09 trio are the session candles
    // the doctrine is built around. Epoch-UTC buckets point at entirely different candles.
    const offset = tzOffsetHours("America/New_York", time);
    const anchorShift = ((((17 - offset) % 24) + 24) % 24) * HOUR_MS;
    const bucketSize = timeframeToMs("4h");
    return Math.floor((time - anchorShift) / bucketSize) * bucketSize + anchorShift;
  }
  const bucketSize = timeframeToMs(targetTimeframe);
  return Math.floor(time / bucketSize) * bucketSize;
}

export function aggregateCandles(candles: Candle[], targetTimeframe: Timeframe, options: AggregationOptions = {}): Candle[] {
  if (candles.length === 0) return [];
  const sorted = [...candles].sort((a, b) => a.time - b.time);
  const step = sourceStep(sorted);
  const latest = sorted.at(-1)!;
  const latestSourceClose = latest.closed === false ? latest.time : latest.time + step;
  const buckets = new Map<number, Candle[]>();

  for (const candle of sorted) {
    const bucketTime = bucketStart(candle.time, targetTimeframe, options);
    const bucket = buckets.get(bucketTime) ?? [];
    bucket.push(candle);
    buckets.set(bucketTime, bucket);
  }

  const entries = [...buckets.entries()].sort(([a], [b]) => a - b);
  return entries.map(([bucketTime, bucket], index) => mergeBucket(bucket, bucketTime, targetTimeframe, latestSourceClose, index < entries.length - 1));
}

export function trimCandles(candles: Candle[], count: number): Candle[] {
  return candles.slice(Math.max(candles.length - count, 0));
}
