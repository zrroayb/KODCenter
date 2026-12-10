// The synthetic scenarios fill on the far side of Candle 3's open; c3Open "off" keeps them
// testing their own rule (the C3 open filter has its own test, crtC3Open.test.ts).
import { describe, expect, it } from "vitest";
import type { TradingSignal } from "../lib/ict/types";
import { crtStrategy } from "../lib/strategies/crt/crt.strategy";
import { auditShortScenario, type AuditScenarioOptions } from "./crtAuditScenario";
import { decideRomeoEntryAndExit, type FunnelSummary } from "../../scripts/crtFunnelGates";

// Romeo Entry A (entryModel "model1-close", DEFAULT since 2026-12-06): a Model #1 confirmation that
// closes inside Candle 3 is the entry itself; no retest. entryModel "retest" = Entry B only.
// The scenario was built so Model #1 breaks before the True MSS; with the source's last-swing True MSS
// (default since 2026-12-07) both break on the same candle and MSS wins, so the test pins "sequence".
function scan(options: AuditScenarioOptions, settings: Record<string, string> = {}) {
  const { context } = auditShortScenario(options);
  return crtStrategy.scan({ context, settings: { ...crtStrategy.defaultSettings, useExecutionCosts: false, mssReference: "sequence", c3Open: "off", ...settings } })
    .signals.find((item) => item.crtAnchor?.rangeTf === "4h" && item.direction === "short") as TradingSignal;
}
const ENTRY_A = { entryModel: "model1-close" };
const ENTRY_B = { entryModel: "retest" };

describe("Romeo Entry A: Model #1 close inside Candle 3", () => {
  it("Model #1 inside C3 fills at its close without a retest", () => {
    const entryB = scan({ chochInC3: true }, ENTRY_B);
    const entryA = scan({ chochInC3: true }, ENTRY_A);
    expect(entryB.plan.entryStatus).toBe("pending");
    expect(entryA.plan.entryStatus).toBe("confirmed");
    expect(entryA.stage).toBe("ready");
    expect(entryA.plan.entry).toBeCloseTo(0.992, 6);
    const entry = entryA.evidence.find((item) => item.id === "entry");
    expect(entry?.detail).toContain("Giriş A");
    expect(entry?.metadata?.atClose).toBe(true);
  });

  it("Model #1 inside C2 is no entry: Entry B (retest + close) still decides", () => {
    const entryB = scan({}, ENTRY_B);
    const entryA = scan({}, ENTRY_A);
    expect(entryA.plan.entryStatus).toBe(entryB.plan.entryStatus);
    expect(entryA.plan.entry).toBe(entryB.plan.entry);
    expect(entryA.stage).toBe(entryB.stage);
  });

  it("is the default (no setting = Entry A)", () => {
    expect(scan({ chochInC3: true }).plan.entry).toBeCloseTo(scan({ chochInC3: true }, ENTRY_A).plan.entry, 9);
    expect(scan({ chochInC3: true }).stage).toBe("ready");
  });
});

describe("pre-registered Romeo Entry A + T1 rule", () => {
  const run = (variant: string, shift: number, ready: number, totalR: number, totalREqPartial: number) =>
    ({ variant, shift, setups: 0, choch: 0, ready, filled: ready, totalR, totalREqPartial, totalREqFull: 0 } as FunnelSummary);
  it("Entry A adopted at >= 5 READY and >= 0R; exit judged on V12 then", () => {
    const rows = [0, 1, 2, 3].flatMap((s) => [run("V3", s, 20, 3, 2), run("V12", s, 22, 4, 6)]);
    const decision = decideRomeoEntryAndExit(rows);
    expect(decision.entryA).toBe(true);
    expect(decision.eqPartial).toBe(true);
  });
  it("half at EQ needs to win in 3 of 4 shifts, not only on average", () => {
    const rows = [run("V3", 0, 20, 1, 9), run("V3", 1, 20, 3, 2), run("V3", 2, 20, 3, 2), run("V3", 3, 20, 3, 2), ...[0, 1, 2, 3].map((s) => run("V12", s, 3, 1, 1))];
    const decision = decideRomeoEntryAndExit(rows);
    expect(decision.entryA).toBe(false);
    expect(decision.eqPartial).toBe(false);
  });
});
