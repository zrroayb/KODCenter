// Numbers behind Geçmiş → Site raporu → Kâr / zarar (2026-12-22, owner: "işimiz istatistik, her şey
// matematik"). Pure functions: the same maths for the live Telegram trades and the long backtest.
import type { TelegramAlertRecord } from "../telegram/alertPayload";
import { isDuplicateSend } from "../telegram/duplicateSend";
import { symbolSpec } from "../ict/symbolSpec";

export type AssetClass = "FX" | "Altın" | "Nasdaq" | "Kripto";
export type TradeStatus = "tp2" | "tp1" | "stopped" | "breakeven" | "open";
export type ReportTrade = { time: number; symbol: string; asset: AssetClass; tf: string; direction: "long" | "short"; status: TradeStatus; r: number; best: number | null; rr: number };
export type TradeSource = "live" | "test";
export type BacktestFile = { engine: string; measured: string; trades: Array<Array<string | number>> };

export const ASSETS: AssetClass[] = ["FX", "Altın", "Nasdaq", "Kripto"];
export const TFS = ["1d", "1w", "1M"];
export const ENOUGH = 30;
const DAY = 24 * 60 * 60 * 1000;

export function assetOf(symbol: string): AssetClass {
  const cluster = symbolSpec(symbol)?.cluster;
  return cluster === "crypto" ? "Kripto" : cluster === "metal" ? "Altın" : cluster === "index" ? "Nasdaq" : "FX";
}

export function tradesFromBacktest(file: BacktestFile): ReportTrade[] {
  return file.trades.map(([time, symbol, tf, side, status, r, best, rr]) => ({
    time: Number(time) * 1000, symbol: String(symbol), asset: assetOf(String(symbol)), tf: String(tf), direction: side === "L" ? "long" as const : "short" as const,
    status: status as TradeStatus, r: Number(r), best: Number(best), rr: Number(rr)
  }));
}

// READY alerts with a scored result. Unscored ones and a second send of the same CRT are not trades.
export function tradesFromAlerts(records: TelegramAlertRecord[]): ReportTrade[] {
  const ready = records.filter((record) => (record.alertKind ?? "ready") === "ready");
  return ready.filter((record) => record.result && !isDuplicateSend(record, ready)).map((record) => ({
    time: record.sentAt, symbol: record.symbol, asset: assetOf(record.symbol), tf: record.rangeTf ?? "", direction: record.direction === "long" ? "long" as const : "short" as const,
    status: record.result!.status, r: record.result!.r, best: record.result!.mfeR ?? null, rr: record.rr
  })).sort((a, b) => a.time - b.time);
}

export type TradeFilter = { asset?: string; symbol?: string; tf?: string; direction?: string; days?: number };
// The period counts back from the last trade of the data for the backtest, from now for live trades.
export function filterTrades(trades: ReportTrade[], filter: TradeFilter, end: number): ReportTrade[] {
  return trades.filter((trade) => (!filter.asset || trade.asset === filter.asset) && (!filter.symbol || trade.symbol === filter.symbol)
    && (!filter.tf || trade.tf === filter.tf) && (!filter.direction || trade.direction === filter.direction)
    && (!filter.days || trade.time >= end - filter.days * DAY));
}

export type Verdict = "az işlem" | "kârlı" | "zararlı" | "belirsiz";
export type GroupStat = { label: string; n: number; total: number; avg: number; low: number; high: number; winRate: number; verdict: Verdict };

// Average R with its 95% confidence interval (normal approximation). The verdict only says "kârlı" /
// "zararlı" when the whole interval sits on one side of zero and the sample is large enough.
export function groupStat(label: string, trades: ReportTrade[]): GroupStat {
  const n = trades.length;
  const total = trades.reduce((sum, trade) => sum + trade.r, 0);
  const avg = n ? total / n : 0;
  const variance = n > 1 ? trades.reduce((sum, trade) => sum + (trade.r - avg) ** 2, 0) / (n - 1) : 0;
  const margin = n > 1 ? 1.96 * Math.sqrt(variance / n) : 0;
  const low = avg - margin;
  const high = avg + margin;
  const verdict: Verdict = n < ENOUGH ? "az işlem" : low > 0 ? "kârlı" : high < 0 ? "zararlı" : "belirsiz";
  return { label, n, total, avg, low, high, winRate: n ? trades.filter((trade) => trade.r > 0).length / n : 0, verdict };
}

export function groupBy(trades: ReportTrade[], key: (trade: ReportTrade) => string, order?: string[]): GroupStat[] {
  const labels = order ?? Array.from(new Set(trades.map(key)));
  return labels.map((label) => groupStat(label, trades.filter((trade) => key(trade) === label))).filter((row) => row.n > 0);
}

export type Summary = GroupStat & {
  profitFactor: number | null; maxDrawdown: number; losingStreak: number; avgWin: number; avgLoss: number; breakEvenRate: number | null;
  curve: Array<{ time: number; total: number; drawdown: number; trade: ReportTrade }>;
};

export function summarizeTrades(trades: ReportTrade[]): Summary {
  const sorted = [...trades].sort((a, b) => a.time - b.time);
  const wins = sorted.filter((trade) => trade.r > 0);
  const losses = sorted.filter((trade) => trade.r < 0);
  const gross = (rows: ReportTrade[]) => rows.reduce((sum, trade) => sum + trade.r, 0);
  let total = 0; let peak = 0; let maxDrawdown = 0; let streak = 0; let losingStreak = 0;
  const curve = sorted.map((trade) => {
    total += trade.r;
    peak = Math.max(peak, total);
    maxDrawdown = Math.max(maxDrawdown, peak - total);
    streak = trade.r < 0 ? streak + 1 : 0;
    losingStreak = Math.max(losingStreak, streak);
    return { time: trade.time, total, drawdown: total - peak, trade };
  });
  const avgWin = wins.length ? gross(wins) / wins.length : 0;
  const avgLoss = losses.length ? -gross(losses) / losses.length : 0;
  return {
    ...groupStat("Toplam", sorted), curve, maxDrawdown, losingStreak, avgWin, avgLoss,
    profitFactor: losses.length ? gross(wins) / -gross(losses) : null,
    // Win rate that would exactly break even with these average wins and losses.
    breakEvenRate: avgWin + avgLoss > 0 && wins.length && losses.length ? avgLoss / (avgWin + avgLoss) : null
  };
}

export type Bucket = { label: string; from: number; count: number };
export function rHistogram(trades: ReportTrade[]): Bucket[] {
  const edges: Array<[number, number, string]> = [
    [-Infinity, -0.75, "−1R"], [-0.75, -0.001, "−1…0"], [-0.001, 0.5, "0…0,5"], [0.5, 1, "0,5…1"], [1, 1.5, "1…1,5"], [1.5, 2, "1,5…2"], [2, 3, "2…3"], [3, Infinity, "3R+"]
  ];
  return edges.map(([from, to, label]) => ({ label, from, count: trades.filter((trade) => trade.r >= from && trade.r < to).length }));
}

export type PeriodRow = { label: string; key: string; n: number; total: number };
// Months, or quarters once there are more than 15 months to show. Empty periods stay (gaps are information).
export function byPeriod(trades: ReportTrade[]): PeriodRow[] {
  if (!trades.length) return [];
  const months = trades.map((trade) => { const date = new Date(trade.time); return date.getUTCFullYear() * 12 + date.getUTCMonth(); });
  const first = Math.min(...months); const last = Math.max(...months);
  const step = last - first + 1 > 15 ? 3 : 1;
  const rows: PeriodRow[] = [];
  for (let bucket = Math.floor(first / step); bucket <= Math.floor(last / step); bucket += 1) {
    const inside = trades.filter((_, index) => Math.floor(months[index] / step) === bucket);
    const year = Math.floor((bucket * step) / 12); const month = (bucket * step) % 12;
    const name = step === 3 ? `${month / 3 + 1}. çeyrek ${year}` : `${["Oca", "Şub", "Mar", "Nis", "May", "Haz", "Tem", "Ağu", "Eyl", "Eki", "Kas", "Ara"][month]} ${year}`;
    rows.push({ key: `${bucket}`, label: name, n: inside.length, total: inside.reduce((sum, trade) => sum + trade.r, 0) });
  }
  return rows;
}
