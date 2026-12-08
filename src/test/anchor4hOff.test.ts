import { describe, expect, it } from "vitest";
import { crtStrategy } from "../lib/strategies/crt/crt.strategy";
import { scanContexts } from "../lib/runtime/scanRuntime";
import { defaultRules } from "../lib/userRules/defaultRules";
import { createCrtShortContext } from "./strategyFixtures";

// Owner decision 2026-12-08: the 4H→15m family is off live (site + Telegram); the engine keeps it for
// measurement (anchor4h on / unset).
describe("4H range family is off in the live scan", () => {
  it("the engine still finds the 4H setup when asked", () => {
    const signals = crtStrategy.scan({ context: createCrtShortContext(), settings: { ...crtStrategy.defaultSettings } }).signals;
    expect(signals.some((signal) => signal.crtAnchor?.rangeTf === "4h")).toBe(true);
  });
  it("the live scan never lists a 4H setup", () => {
    const result = scanContexts([createCrtShortContext()], "crt", defaultRules);
    const all = [...result.signals, ...result.hiddenSignals, ...result.inactiveSignals];
    expect(all.some((signal) => signal.crtAnchor?.rangeTf === "4h")).toBe(false);
  });
});
