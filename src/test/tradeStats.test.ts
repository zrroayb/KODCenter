import { describe, expect, it } from "vitest";
import backtest from "../data/backtestTrades.json";
import { byPeriod, filterTrades, groupStat, rHistogram, summarizeTrades, tradesFromAlerts, tradesFromBacktest, type BacktestFile, type ReportTrade } from "../lib/crtReport/tradeStats";
import type { TelegramAlertRecord } from "../lib/telegram/alertPayload";

const DAY = 24 * 60 * 60 * 1000;
const trade = (r: number, day = 0, patch: Partial<ReportTrade> = {}): ReportTrade => ({ time: Date.UTC(2026, 0, 1) + day * DAY, symbol: "EURUSD", asset: "FX", tf: "1d", direction: "long", status: r > 0 ? "tp2" : "stopped", r, best: null, rr: 2, ...patch });

describe("trade dashboard maths", () => {
  it("totals, drawdown, streak, profit factor and break-even win rate", () => {
    const summary = summarizeTrades([trade(2, 0), trade(-1, 1), trade(-1, 2), trade(-1, 3), trade(3, 4)]);
    expect(summary).toMatchObject({ n: 5, total: 2, maxDrawdown: 3, losingStreak: 3, avgWin: 2.5, avgLoss: 1, winRate: 0.4 });
    expect(summary.profitFactor).toBeCloseTo(5 / 3);
    expect(summary.breakEvenRate).toBeCloseTo(1 / 3.5);
    expect(summary.curve.map((point) => point.total)).toEqual([2, 1, 0, -1, 2]);
  });
  it("only calls a group profitable when enough trades put the whole 95% range above zero", () => {
    const mixed = (n: number, win: number) => Array.from({ length: n }, (_, i) => trade(i % 2 ? win : -1, i));
    expect(groupStat("a", mixed(20, 3)).verdict).toBe("az işlem");
    expect(groupStat("a", mixed(60, 3)).verdict).toBe("kârlı");
    expect(groupStat("a", mixed(60, 1.1)).verdict).toBe("belirsiz");
    expect(groupStat("a", mixed(60, -0.5)).verdict).toBe("zararlı");
  });
  it("filters by period, asset and direction; every trade lands in one bucket and one period", () => {
    const rows = [trade(1, 0), trade(-1, 40), trade(2, 80, { asset: "Kripto", symbol: "BTCUSD", direction: "short" })];
    expect(filterTrades(rows, { days: 50 }, rows[2].time)).toHaveLength(2);
    expect(filterTrades(rows, { asset: "Kripto", direction: "short" }, 0)).toHaveLength(1);
    expect(rHistogram(rows).reduce((sum, row) => sum + row.count, 0)).toBe(3);
    expect(byPeriod(rows).map((row) => row.n)).toEqual([1, 1, 1]);
  });
  it("live trades: scored READY only, a second send of the same CRT once", () => {
    const alert = (key: string, sentAt: number, patch: Partial<TelegramAlertRecord> = {}) => ({ dedupeKey: key, signalId: key, symbol: "SOLUSD", direction: "short", rangeTf: "1d", sentAt, rr: 2, alertKind: "ready", result: { status: "stopped", r: -1 }, ...patch }) as TelegramAlertRecord;
    const rows = tradesFromAlerts([alert("ready-alert-v5|a", 1000), alert("ready-alert-v5|b", 2000), alert("crt|x", 1, { alertKind: "crt", result: undefined }), alert("ready-alert-v6|c", 9e9, { result: undefined })]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ asset: "Kripto", tf: "1d", r: -1 });
  });
  it("the bundled backtest file reads cleanly", () => {
    const rows = tradesFromBacktest(backtest as BacktestFile);
    expect(rows.length).toBeGreaterThan(300);
    expect(rows.every((row) => Number.isFinite(row.r) && Number.isFinite(row.time) && ["1d", "1w", "1M"].includes(row.tf))).toBe(true);
    const summary = summarizeTrades(rows);
    expect(byPeriod(rows).reduce((sum, row) => sum + row.total, 0)).toBeCloseTo(summary.total);
  });
});
