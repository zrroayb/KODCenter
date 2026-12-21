import { describe, expect, it } from "vitest";
import type { Candle } from "../lib/ict/types";
import { managedReadyPlans, managePayloadFromPlan, planManageStep, type SentReadyPlan } from "../lib/telegram/manageFromPlan";

// 2026-12-21, AUDUSD 1D short: stop at C2's extreme, the engine dropped the stopped trade and no
// "STOP OLDU" went out. Close messages are now also read from the sent plan and the candles.
const M15 = 15 * 60 * 1000;
const plan: SentReadyPlan = { dedupeKey: "ready-alert-v6|crt|AUDUSD|short|1d|c3:2026-12-21T05:00", symbol: "AUDUSD", direction: "short", sentAt: 10 * M15, entry: 100, stopLoss: 101, targets: [98, 96], exitModel: "eq-partial", alertKind: "ready" };
const bar = (i: number, high: number, low: number): Candle => ({ time: i * M15, open: (high + low) / 2, high, low, close: (high + low) / 2, volume: 1, closed: true });

describe("trade management from the sent plan", () => {
  it("stop before T1 = STOP OLDU −1R", () => {
    expect(planManageStep(plan, [bar(10, 100.5, 99.5), bar(11, 101.2, 100)])).toEqual({ step: "stop", r: -1 });
  });
  it("T1 then still open = %50 kâr al", () => {
    expect(planManageStep(plan, [bar(10, 100.2, 97.9)])).toEqual({ step: "t1", r: 1 });
  });
  it("T1 then stop = kalan yarım stop; T2 = kalanı kapat", () => {
    expect(planManageStep(plan, [bar(10, 100.2, 97.9), bar(11, 101.1, 99)])).toEqual({ step: "rest-stop", r: 0.5 });
    expect(planManageStep(plan, [bar(10, 100.2, 97.9), bar(11, 99, 95.9)])).toEqual({ step: "t2", r: 3 });
  });
  it("candles before the send do not count; nothing happened = no message", () => {
    expect(planManageStep(plan, [bar(5, 102, 95), bar(10, 100.4, 99.6)])).toBeUndefined();
  });
  it("same dedupe keys as the engine path; only eq-partial READYs since the cut-off", () => {
    expect(managePayloadFromPlan(plan, "stop", -1).dedupeKey).toBe(`manage-close|${plan.dedupeKey}`);
    expect(managePayloadFromPlan(plan, "t1", 1).dedupeKey).toBe(`manage-t1|${plan.dedupeKey}`);
    const rows = [plan, { ...plan, sentAt: 0 }, { ...plan, alertKind: "crt", dedupeKey: `crt|${plan.dedupeKey}` }, { ...plan, exitModel: "eq-partial-be" }];
    expect(managedReadyPlans(rows, 5 * M15)).toHaveLength(1);
  });
});
