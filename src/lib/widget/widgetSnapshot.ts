// Home Screen widget feed (2026-12-14): a small JSON of what the phone widget shows — open trades
// and possible setups — built from the same scan the Telegram alerts come from. Read-only; the
// widget never acts on anything (KODCenter is not a trade bot).
import type { TradingSignal } from "../ict/types";
import type { ScanRuntimeResult } from "../runtime/scanRuntime";
import type { WidgetSetup, WidgetSnapshot, WidgetTrade } from "./widgetTypes";

export type { WidgetSetup, WidgetSnapshot, WidgetTrade } from "./widgetTypes";

function pairing(signal: TradingSignal): string {
  const anchor = signal.crtAnchor;
  return anchor ? `${anchor.rangeTf.toUpperCase()} → ${anchor.confirmTf.toUpperCase()}` : signal.timeframe.toUpperCase();
}

function filledAt(signal: TradingSignal): number | undefined {
  const time = signal.evidence.find((item) => item.id === "entry")?.time;
  return typeof time === "number" ? time : undefined;
}

function round(value: number | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? Number(value.toPrecision(6)) : undefined;
}

export function isOpenTrade(signal: TradingSignal): boolean {
  return Boolean(signal.crtAnchor?.raidActive) && signal.outcome.entryTouched && signal.outcome.status === "open";
}

export function buildWidgetSnapshot(result: ScanRuntimeResult, scannedAt: number, markets: number): WidgetSnapshot {
  const all = result.allSignals ?? [...new Map([...result.signals, ...result.hiddenSignals, ...result.inactiveSignals].map((signal) => [signal.id, signal])).values()];
  const open: WidgetTrade[] = all.filter(isOpenTrade).map((signal) => ({
    id: signal.id,
    symbol: signal.symbol,
    direction: signal.direction,
    pairing: pairing(signal),
    entry: round(signal.plan.entry) ?? 0,
    stop: round(signal.plan.stopLoss) ?? 0,
    t1: round(signal.plan.targets[0]),
    t2: round(signal.plan.targets[1] ?? signal.plan.targets[0]),
    rr: Number(signal.plan.rr.toFixed(2)),
    grade: signal.grade,
    filledAt: filledAt(signal)
  }));
  const openIds = new Set(open.map((trade) => trade.id));
  const setups: WidgetSetup[] = all
    .filter((signal) => !openIds.has(signal.id) && !signal.outcome.entryTouched)
    .filter((signal) => signal.stage === "ready" || (signal.stage === "watch" && signal.crtAnchor?.crtFormed))
    .map((signal): WidgetSetup => {
      const ready = signal.stage === "ready";
      return {
        id: signal.id,
        symbol: signal.symbol,
        direction: signal.direction,
        pairing: pairing(signal),
        state: ready ? "ready" : "crt",
        entry: ready ? round(signal.plan.entry) : undefined,
        stop: ready ? round(signal.plan.stopLoss) : undefined,
        rr: ready ? Number(signal.plan.rr.toFixed(2)) : undefined,
        grade: signal.grade,
        since: signal.crtAnchor?.candle3Start
      };
    })
    // Confirmed setups first, then the newest CRT.
    .sort((a, b) => (a.state === b.state ? (b.since ?? 0) - (a.since ?? 0) : a.state === "ready" ? -1 : 1));
  return { version: 1, scannedAt, markets, open: open.slice(0, 20), setups: setups.slice(0, 20) };
}
