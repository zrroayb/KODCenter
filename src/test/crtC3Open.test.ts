import { describe, expect, it } from "vitest";
import { crtStrategy, marketAgainst } from "../lib/strategies/crt/crt.strategy";
import { holdMustRelease } from "../lib/signals/readyHold";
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

// Key-level FVG = plain three-candle gap (2026-12-10, XRPUSD 1D: a daily bearish FVG with a 50.7%
// body middle candle was dropped by the displacement filter).
import { detectPlainFairValueGaps } from "../lib/intelligence/structureEngine";
describe("plain FVG for key levels", () => {
  const bar = (time: number, open: number, high: number, low: number, close: number) => ({ time, open, high, low, close, volume: 1, closed: true });
  it("keeps the XRPUSD daily bearish gap the displacement filter dropped", () => {
    const day = 86_400_000;
    const gaps = detectPlainFairValueGaps([
      bar(0, 0.9273, 0.9349, 0.8359, 0.8506),
      bar(day, 0.8507, 0.8732, 0.6461, 0.7356),
      bar(2 * day, 0.7357, 0.7641, 0.6996, 0.7380)
    ]);
    expect(gaps).toEqual([{ low: 0.7641, high: 0.8359 }]);
    expect(gaps[0].low <= 0.8162 && 0.8162 <= gaps[0].high).toBe(true); // XRP C1 high inside it
  });
  it("ignores a forming third candle", () => {
    expect(detectPlainFairValueGaps([bar(0, 1, 2, 1, 1.5), bar(1, 2, 4, 2, 3.5), { ...bar(2, 3.5, 4, 3, 3.8), closed: false }])).toEqual([]);
  });
});

// Measurement setting (2026-12-21): costs may not eat more than maxCostShare of the risk.
describe("narrow stop filter (maxCostShare, measurement, default off)", () => {
  const scanWith = (settings: Record<string, number>) =>
    crtStrategy.scan({ context: createCrtShortContext(), settings: { ...crtStrategy.defaultSettings, ...settings } }).signals
      .find((signal) => signal.crtAnchor?.rangeTf === "4h" && signal.direction === "short")!;
  const blocked = (signal: ReturnType<typeof scanWith>) => signal.governance.blockers.some((item) => item.includes("Stop çok dar"));
  it("blocks only above the limit", () => {
    const base = scanWith({});
    const share = base.plan.executionCosts.total / base.plan.riskDistance;
    expect(share).toBeGreaterThan(0);
    expect(blocked(base)).toBe(false);
    expect(blocked(scanWith({ maxCostShare: share * 1.01 }))).toBe(false);
    expect(blocked(scanWith({ maxCostShare: share * 0.99 }))).toBe(true);
  });
});

describe("marketTrend (default on): no trade against the structure above", () => {
  const market = (weekly: string, monthly: string) => ({ biasDetail: { weekly: { bias: weekly }, monthly: { bias: monthly } } }) as unknown as Parameters<typeof marketAgainst>[0];
  it("reads one timeframe above the range: 1D → weekly, 1W → monthly, 1M → none", () => {
    expect(marketAgainst(market("bearish", "bullish"), "1d", "long")).toBe(true);
    expect(marketAgainst(market("bearish", "bullish"), "1w", "long")).toBe(false);
    expect(marketAgainst(market("bearish", "bullish"), "1w", "short")).toBe(true);
    expect(marketAgainst(market("bearish", "bearish"), "1M", "long")).toBe(false);
    expect(marketAgainst(market("neutral", "neutral"), "1d", "long")).toBe(false); // mixed structure: no veto
  });
  it("blocks the short by default when the structure above rises, and lets the READY hold go", () => {
    const base = createCrtShortContext();
    const context = { ...base, biasDetail: { ...base.biasDetail!, daily: { ...base.biasDetail!.daily, bias: "bullish" as const } } };
    const signal = shortSignal(context)!;
    expect(signal.stage).not.toBe("ready");
    expect(signal.governance.blockers.some((item) => item.includes("yükselen piyasada short yok"))).toBe(true);
    expect(holdMustRelease(signal)).toBe(true);
    expect(holdMustRelease({ ...signal, governance: { ...signal.governance, blockers: ["HTF yönü yok/ters: test"] } })).toBe(true);
  });
});
