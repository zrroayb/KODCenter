import { describe, expect, it } from "vitest";
import { waitingRequirements } from "../lib/signals/waitingRequirements";
import { createCrtSignal } from "./strategyFixtures";

describe("scanner waiting requirements", () => {
  it("explains what a watch signal needs before it is tradeable", async () => {
    const signal = await createCrtSignal();
    const watchSignal = {
      ...signal,
      stage: "watch" as const,
      plan: {
        ...signal.plan,
        entryStatus: "pending" as const,
        entryModel: { ...signal.plan.entryModel, cisdConfirmed: false, retested: false }
      },
      // The same CRT before its raid: manipulation not seen yet, C2 not closed.
      crtAnchor: { ...signal.crtAnchor!, raidActive: false, raidClosed: false },
      decisionSummary: {
        ...signal.decisionSummary,
        checklist: signal.decisionSummary.checklist.map((item) => item.label === "Manipulation" ? { ...item, status: "fail" as const } : item)
      },
      evidence: signal.evidence.map((item) => item.id === "choch" ? { ...item, status: "fail" as const, metadata: {} } : item),
      context: {
        ...signal.context,
        sweeps: [],
        displacements: [],
        marketStructureShifts: [],
        fairValueGaps: []
      }
    };

    const requirements = waitingRequirements(watchSignal);

    expect(requirements.join(" ")).toContain("4H CRT high fitille alınsın");
    // CRT Secrets: only Candle 3 is traded — the waiting list asks for C2 to close back inside.
    expect(requirements.join(" ")).toContain("C2 mumu range içinde kapansın");
    expect(requirements.join(" ")).toContain("15m mum");
    expect(requirements.join(" ")).toContain("kapanmalı");
    expect(requirements.join(" ")).toContain("Son kapalı mum");
    expect(requirements.join(" ")).not.toContain("giriş boşluğu");
    expect(requirements.join(" ")).not.toContain("retest");
  });

  it("does not describe invalidated signals as waiting trade candidates", async () => {
    const signal = await createCrtSignal();
    const invalidatedSignal = {
      ...signal,
      stage: "invalidated" as const
    };

    expect(waitingRequirements(invalidatedSignal).join(" ")).toContain("Kovalamadan");
  });

  it("does not ask crypto signals to wait for a session", async () => {
    const signal = await createCrtSignal();
    const cryptoWatch = {
      ...signal,
      symbol: "BTCUSD" as const,
      stage: "watch" as const,
      context: {
        ...signal.context,
        symbol: "BTCUSD" as const,
        killzones: [{ name: "Outside" as const, active: true, startHourUtc: 0, endHourUtc: 0 }]
      }
    };

    expect(waitingRequirements(cryptoWatch).join(" ")).not.toContain("Doğru saat");
  });

  it("asks for the confirmation close before an entry retest", async () => {
    const signal = await createCrtSignal();
    const watchSignal = {
      ...signal,
      stage: "watch" as const,
      plan: {
        ...signal.plan,
        entryStatus: "pending" as const,
        entryModel: { ...signal.plan.entryModel, cisdConfirmed: false }
      }
    };
    const requirements = waitingRequirements(watchSignal);
    const closeIndex = requirements.findIndex((item) => item.toLowerCase().includes("kapan"));
    const retestIndex = requirements.findIndex((item) => item.toLowerCase().includes("dokun") || item.toLowerCase().includes("retest"));

    expect(closeIndex).toBeGreaterThanOrEqual(0);
    if (retestIndex >= 0) expect(closeIndex).toBeLessThan(retestIndex);
  });
});
