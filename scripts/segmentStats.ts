// Which rule pays more in which asset class (measurement only, 2026-12-22, owner's request). Pure helpers
// for scripts/crt-segments.ts. The acceptance rule is written before any result is seen: many rules × few
// classes = some look better by luck, so a class needs enough trades, a real gap and a gap that repeats in time.
export type SegmentTrade = {
  time: number; symbol: string; cluster: string; rangeTf: string; direction: string;
  r: number; eqFull: number; withBe: number; dolBe: number; t2Only: number;
};
export type SegmentRun = { variant: string; start: number; end: number; trades: SegmentTrade[] };
export type Row = { time: number; r: number };
export type Verdict = "aday" | "belirsiz" | "geçmedi" | "az işlem";
export type Comparison = { n: number; total: number; avg: number; diff: number; periodsBetter: number; t: number; verdict: Verdict };

export const MIN_TRADES = 30;
export const MIN_GAIN_R = 5;
export const PERIODS = 4;
export const MIN_T = 2;

const sum = (rows: Row[]) => rows.reduce((total, row) => total + row.r, 0);
const DAYS_30 = 30 * 24 * 60 * 60 * 1000;

// t statistic of the 30-day R differences: how large the gap is against its own month-to-month noise.
export function monthlyT(base: Row[], other: Row[], start: number, end: number): number {
  const n = Math.max(1, Math.ceil((end - start) / DAYS_30));
  const diffs = Array.from({ length: n }, () => 0);
  const add = (rows: Row[], sign: number) => rows.forEach((row) => { diffs[Math.min(n - 1, Math.max(0, Math.floor((row.time - start) / DAYS_30)))] += sign * row.r; });
  add(other, 1);
  add(base, -1);
  const mean = diffs.reduce((a, b) => a + b, 0) / n;
  const variance = diffs.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, n - 1);
  return variance > 1e-12 ? mean / Math.sqrt(variance / n) : Math.sign(mean) * 99;
}

export function compare(base: Row[], other: Row[], start: number, end: number): Comparison {
  const total = sum(other);
  const diff = total - sum(base);
  const avg = other.length ? total / other.length : 0;
  const baseAvg = base.length ? sum(base) / base.length : 0;
  const span = (end - start) / PERIODS;
  const inPeriod = (rows: Row[], k: number) => rows.filter((row) => Math.min(PERIODS - 1, Math.max(0, Math.floor((row.time - start) / span))) === k);
  const periodsBetter = Array.from({ length: PERIODS }, (_, k) => sum(inPeriod(other, k)) - sum(inPeriod(base, k))).filter((value) => value > 0).length;
  const t = monthlyT(base, other, start, end);
  const passes = diff >= MIN_GAIN_R && total > 0 && periodsBetter >= PERIODS - 1 && avg >= 0.8 * baseAvg;
  const verdict: Verdict = Math.min(base.length, other.length) < MIN_TRADES ? "az işlem" : !passes ? "geçmedi" : t >= MIN_T ? "aday" : "belirsiz";
  return { n: other.length, total, avg, diff, periodsBetter, t, verdict };
}

// 95% interval of R per trade, resampling whole weeks (trades of one week move together).
export function interval(rows: Row[]): [number, number] {
  const weeks = [...rows.reduce((map, row) => {
    const key = Math.floor(row.time / (7 * 86_400_000));
    return map.set(key, [...(map.get(key) ?? []), row]);
  }, new Map<number, Row[]>()).values()].map((week) => [sum(week), week.length]);
  let seed = 7;
  const random = () => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return seed / 2_147_483_648; };
  const means = Array.from({ length: 4000 }, () => {
    let r = 0; let n = 0;
    for (let index = 0; index < weeks.length; index += 1) { const week = weeks[Math.floor(random() * weeks.length)]; r += week[0]; n += week[1]; }
    return r / n;
  }).sort((a, b) => a - b);
  return [means[100], means[3899]];
}
