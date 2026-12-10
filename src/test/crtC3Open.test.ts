import { describe, expect, it } from "vitest";
import { crtStrategy } from "../lib/strategies/crt/crt.strategy";
import { createCrtShortContext } from "./strategyFixtures";

// Romeo TPT #2/#4 + CRT Secrets #7: "every single sell is above the opening price". Default since
// 2026-12-10: the entry must sit on the trade side of Candle 3's open; c3Open: "off" = old reading.
const shortSignal = (context = createCrtShortContext(), c3Open?: string) =>
  crtStrategy.scan({ context, settings: { ...crtStrategy.defaultSettings, ...(c3Open ? { c3Open } : {}) } }).signals
    .find((signal) => signal.crtAnchor?.rangeTf === "4h" && signal.direction === "short");
const blocked = (signal: ReturnType<typeof shortSignal>) => (signal?.governance.blockers ?? []).some((item) => item.includes("Candle 3 açılışının"));

describe("C3 open filter (c3Open)", () => {
  it("a short entry above Candle 3's open passes (default on)", () => {
    const signal = shortSignal();
    expect(signal!.plan.entry).toBeGreaterThan(96.2); // C3 (h4[23]) opens at 96.2
    expect(blocked(signal)).toBe(false);
  });

  it("a short entry below Candle 3's open is blocked by default, same plan otherwise", () => {
    const base = createCrtShortContext();
    const h4 = base.timeframes.h4.map((candle, index) => index === 23 ? { ...candle, open: 100.9, high: 101 } : candle);
    const context = { ...base, timeframes: { ...base.timeframes, h4 } };
    const on = shortSignal(context);
    const off = shortSignal(context, "off");
    expect(on!.plan.entry).toBe(off!.plan.entry);
    expect(on!.plan.entry).toBeLessThan(100.9);
    expect(blocked(on)).toBe(true);
    expect(blocked(off)).toBe(false);
    expect(on!.stage).not.toBe("ready");
  });
});

// Measurement settings (2026-12-10): week4 "skip" (day 22+ of the month) and cryptoWeekend "skip".
describe("week 4 and crypto weekend filters (measurement, default off)", () => {
  const blockedBy = (signal: ReturnType<typeof shortSignal>, text: string) => (signal?.governance.blockers ?? []).some((item) => item.includes(text));
  const scanWith = (settings: Record<string, string>) =>
    crtStrategy.scan({ context: createCrtShortContext(), settings: { ...crtStrategy.defaultSettings, ...settings } }).signals
      .find((signal) => signal.crtAnchor?.rangeTf === "4h" && signal.direction === "short");
  it("off by default", () => {
    const signal = scanWith({});
    expect(blockedBy(signal, "4. haftasında")).toBe(false);
    expect(blockedBy(signal, "hafta sonunda")).toBe(false);
  });
  it("week4 skip blocks only a fill on day 22 or later", () => {
    const signal = scanWith({ week4: "skip" });
    const fillDay = new Date(createCrtShortContext().timeframes.m15.at(-1)!.time).getUTCDate();
    expect(blockedBy(signal, "4. haftasında")).toBe(fillDay >= 22);
  });
  it("crypto weekend skip never touches a non-crypto symbol", () => {
    expect(blockedBy(scanWith({ cryptoWeekend: "skip" }), "hafta sonunda")).toBe(false);
  });
});
