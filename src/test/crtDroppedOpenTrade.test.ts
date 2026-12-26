// Bug fix 2026-12-22 (XRPUSD 1D long, 21 Dec): a filled trade vanished once a later range candle closed
// outside C1. And the measurement option entryReclaim "inside". c3Open "off": see crtSweepRestart.test.ts.
import { describe, expect, it } from "vitest";
import type { Candle, MarketContext } from "../lib/ict/types";
import { crtStrategy } from "../lib/strategies/crt/crt.strategy";
import { signalIsOpenTrade } from "../lib/signals/signalClassification";
import { auditShortScenario, type AuditScenarioOptions } from "./crtAuditScenario";

const M15 = 15 * 60 * 1000;
const H4 = 16 * M15;
type Ohlc = [number, number, number, number];

function scan(context: MarketContext, settings: Record<string, string>) {
  return crtStrategy.scan({ context, settings: { ...crtStrategy.defaultSettings, useExecutionCosts: false, c3Open: "off", ...settings } })
    .signals.filter((item) => item.crtAnchor?.rangeTf === "4h");
}

// The trade fills in C3, then C3 climbs and closes at 101.3: outside C1 (101), below the stop (>101.6).
function closedOutside(lastBar: Ohlc = [101.2, 101.35, 101.1, 101.3], daily?: AuditScenarioOptions["daily"]): MarketContext {
  const climb: Ohlc[] = Array.from({ length: 14 }, (_, i) => {
    const at = 99.7 + i * 0.1;
    return [at, at + 0.15, at - 0.05, at + 0.1];
  });
  const { context, c3Open } = auditShortScenario({ after: [...climb, lastBar], daily });
  const c4: Candle = { time: c3Open + H4, open: 1.013, high: 1.0135, low: 1.011, close: 1.012, volume: 1000, closed: true };
  const m15 = [...context.timeframes.m15, c4];
  const h4 = [...context.timeframes.h4.slice(0, -1), { ...context.timeframes.h4.at(-1)!, closed: true }, { ...c4, closed: false }];
  return { ...context, timeframes: { ...context.timeframes, h4, m15, m5: m15 } };
}

describe("filled trade whose C3 closed outside C1", () => {
  const isTrade = (item: { direction: string; crtAnchor?: { rangeHigh?: number } }) => item.direction === "short" && Math.abs((item.crtAnchor?.rangeHigh ?? 0) - 1.01) < 1e-6;

  it("stays listed as an open trade next to the current reading", () => {
    expect(scan(closedOutside(), {}).some(isTrade)).toBe(false); // the bug / what replay and measurement read
    const signals = scan(closedOutside(), { openTrades: "keep" });
    const trades = signals.filter(isTrade);
    expect(trades).toHaveLength(1);
    expect(signalIsOpenTrade(trades[0])).toBe(true);
    expect(trades[0].crtAnchor?.crtFormed).toBe(false);
    expect(new Set(signals.map((item) => item.id)).size).toBe(signals.length);
  });

  it("is gone once the stop was hit", () => {
    expect(scan(closedOutside([101.2, 102.6, 101.1, 101.3]), { openTrades: "keep" }).some(isTrade)).toBe(false);
  });

  it("is not invented for a setup that was never tradeable (HTF direction against it)", () => {
    expect(scan(closedOutside(undefined, "long"), { openTrades: "keep" }).some(isTrade)).toBe(false);
  });

  it("stays an open trade when stale weekend data blocks READY (AUDUSD 1D, 26 Dec 2026)", () => {
    const { context } = auditShortScenario({});
    const weekend = { ...context, dataConfidence: { ...context.dataConfidence, stale: true } };
    expect(scan(weekend, {}).find(isTrade)?.stage).toBe("watch"); // the bug
    const trades = scan(weekend, { openTrades: "keep" }).filter(isTrade);
    expect(trades).toHaveLength(1);
    expect(signalIsOpenTrade(trades[0])).toBe(true);
  });

  it("does not duplicate a trade the engine still holds", () => {
    const { context } = auditShortScenario({});
    expect(scan(context, { openTrades: "keep" })).toHaveLength(scan(context, {}).length);
  });
});

describe("entryReclaim \"inside\" (measurement only)", () => {
  // C3 sweeps deeper to 102.9, then a candle closes at 101.5: Model #1 confirms, still outside C1 (101).
  const OUTSIDE: AuditScenarioOptions = { c3Before: [[102, 102.9, 101.9, 102.8], [102.8, 102.8, 101.4, 101.5]] };
  const short = (options: AuditScenarioOptions, settings: Record<string, string>) =>
    scan(auditShortScenario(options).context, settings).find((item) => item.direction === "short")!;

  it("default enters outside C1; the option waits for the close back inside", () => {
    const now = short(OUTSIDE, {});
    expect(now.plan.entryStatus).toBe("confirmed");
    expect(now.plan.entry).toBeGreaterThan(1.01);
    expect(short(OUTSIDE, { entryReclaim: "inside" }).plan.entryStatus).toBe("pending");
  });

  it("changes nothing when the entry already follows the reclaim", () => {
    expect(short({}, { entryReclaim: "inside" }).plan).toEqual(short({}, {}).plan);
  });
});
