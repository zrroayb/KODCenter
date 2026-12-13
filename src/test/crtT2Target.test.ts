import { describe, expect, it } from "vitest";
import { crtStrategy } from "../lib/strategies/crt/crt.strategy";
import { createCrtShortContext } from "./strategyFixtures";

// Default since 2026-12-13 (Romeo "What is CRT": T2A = Candle 1's open, T2B = the opposite end,
// whichever hits first). t2Target: "opposite" = old reading.
const shortSignal = (context = createCrtShortContext(), t2Target?: string) =>
  crtStrategy.scan({ context, settings: { ...crtStrategy.defaultSettings, ...(t2Target ? { t2Target } : {}) } }).signals
    .find((signal) => signal.crtAnchor?.rangeTf === "4h" && signal.direction === "short");

describe("T2 target (t2Target)", () => {
  it("\"opposite\" keeps Candle 1's far end; the default uses C1's open only when it sits past EQ", () => {
    const base = shortSignal(undefined, "opposite")!;
    const c1 = createCrtShortContext().timeframes.h4.find((candle) => candle.low === base.plan.targets[1] && candle.high > base.plan.targets[0])!;
    expect(c1).toBeDefined();
    const variant = shortSignal()!;
    const pastEq = c1.open < base.plan.targets[0] && c1.open > base.plan.targets[1];
    expect(variant.plan.targets[1]).toBe(pastEq ? c1.open : base.plan.targets[1]);
    expect(variant.plan.targets[0]).toBe(base.plan.targets[0]);
  });

  it("a C1 that opens past EQ moves T2 to its open (default)", () => {
    const ctx = createCrtShortContext();
    const base = shortSignal(ctx, "opposite")!;
    const eq = base.plan.targets[0];
    const far = base.plan.targets[1];
    const h4 = ctx.timeframes.h4.map((candle) => candle.low === far && candle.high > eq ? { ...candle, open: (eq + far) / 2 } : candle);
    const variant = shortSignal({ ...ctx, timeframes: { ...ctx.timeframes, h4 } })!;
    expect(variant.plan.targets[1]).toBeCloseTo((eq + far) / 2, 8);
  });
});
