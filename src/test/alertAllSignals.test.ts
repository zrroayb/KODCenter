import { describe, expect, it } from "vitest";
import { alertableCrtSignals, type ScanRuntimeResult } from "../lib/runtime/scanRuntime";
import type { TradingSignal } from "../lib/ict/types";

// 2026-12-20: hidden/inactive lists are cut at 24 for the UI; a "CRT oluştu" signal past the cut
// never paged the phone (BTCUSD 1D short, C3 18 Ara). Alerts must read the uncut list.
describe("alerts read every signal, not the cut UI lists", () => {
  it("a CRT-formed signal outside the 24-item lists still alerts", () => {
    const formed = { id: "btc-1d", stage: "missed", crtAnchor: { crtFormed: true, rangeTf: "1d" } } as unknown as TradingSignal;
    const result: ScanRuntimeResult = { signals: [], hiddenSignals: [], inactiveSignals: [], allSignals: [formed], rejected: [] };
    expect(alertableCrtSignals(result).map((signal) => signal.id)).toEqual(["btc-1d"]);
  });
});
