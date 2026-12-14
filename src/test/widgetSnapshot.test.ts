import { describe, expect, it } from "vitest";
import { buildWidgetSnapshot } from "../lib/widget/widgetSnapshot";
import type { ScanRuntimeResult } from "../lib/runtime/scanRuntime";
import type { TradingSignal } from "../lib/ict/types";
import { isWidgetSnapshot } from "../lib/widget/widgetTypes";
import { createCrtSignal } from "./strategyFixtures";

function result(signals: TradingSignal[], inactive: TradingSignal[] = []): ScanRuntimeResult {
  return { signals, hiddenSignals: [], inactiveSignals: inactive, rejected: [] } as unknown as ScanRuntimeResult;
}

describe("widget snapshot", () => {
  it("lists a READY with an unfilled entry as a setup with its plan", async () => {
    const base = await createCrtSignal();
    const ready: TradingSignal = { ...base, id: "r1", stage: "ready", outcome: { ...base.outcome, entryTouched: false, status: "not-triggered" } };
    const snapshot = buildWidgetSnapshot(result([ready]), 1000, 12);
    expect(snapshot.open).toHaveLength(0);
    expect(snapshot.setups).toHaveLength(1);
    expect(snapshot.setups[0]).toMatchObject({ id: "r1", state: "ready", direction: "short", pairing: "4H → 15M" });
    expect(snapshot.setups[0].entry).toBeTypeOf("number");
    expect(isWidgetSnapshot(snapshot)).toBe(true);
  });

  it("lists a filled running trade as open, also when its window expired (missed), never as a setup", async () => {
    const base = await createCrtSignal();
    const anchor = { ...base.crtAnchor!, raidActive: true };
    const open: TradingSignal = { ...base, id: "o1", stage: "missed", crtAnchor: anchor, outcome: { ...base.outcome, entryTouched: true, status: "open" } };
    const closed: TradingSignal = { ...base, id: "c1", stage: "missed", crtAnchor: anchor, outcome: { ...base.outcome, entryTouched: true, status: "stopped" } };
    const snapshot = buildWidgetSnapshot(result([], [open, closed]), 1000, 12);
    expect(snapshot.open.map((trade) => trade.id)).toEqual(["o1"]);
    expect(snapshot.setups).toHaveLength(0);
  });

  it("lists a CRT formed at a key level as a setup without a plan; plain WATCH is left out", async () => {
    const base = await createCrtSignal();
    const formed: TradingSignal = { ...base, id: "f1", stage: "watch", crtAnchor: { ...base.crtAnchor!, crtFormed: true, candle3Start: 5 }, outcome: { ...base.outcome, entryTouched: false, status: "not-triggered" } };
    const plain: TradingSignal = { ...base, id: "w1", stage: "watch", crtAnchor: { ...base.crtAnchor!, crtFormed: false }, outcome: { ...base.outcome, entryTouched: false, status: "not-triggered" } };
    const snapshot = buildWidgetSnapshot(result([formed, plain]), 1000, 12);
    expect(snapshot.setups.map((setup) => setup.id)).toEqual(["f1"]);
    expect(snapshot.setups[0]).toMatchObject({ state: "crt", since: 5 });
    expect(snapshot.setups[0].entry).toBeUndefined();
  });
});
