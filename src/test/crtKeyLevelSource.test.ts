import { describe, expect, it } from "vitest";
import { candleKeyLevels } from "../lib/strategies/crt/htfCrt";
import { crtStrategy } from "../lib/strategies/crt/crt.strategy";
import { createCrtShortContext } from "./strategyFixtures";

// Romeo, "Key levels that actually work" (CRTology ep.8, 2026-12-12): highs, lows, opening prices,
// closing prices and the 50% of candles are key levels; the key level sits on the CRT's own range
// timeframe; an FVG alone is no key level.
describe("source key levels (keyLevelSource)", () => {
  const down = { time: 0, open: 110, high: 112, low: 100, close: 102, volume: 0 };
  const up = { time: 0, open: 100, high: 112, low: 98, close: 110, volume: 0 };

  it("an old candle offers high, low, open on its side, close and 50%", () => {
    expect(candleKeyLevels(down, "long", true)).toEqual([112, 100, 110, 102, 106]);
    expect(candleKeyLevels(up, "long", true)).toEqual([112, 98, 110, 105]);
    expect(candleKeyLevels(up, "short", true)).toEqual([112, 98, 100, 110, 105]);
  });

  it("the old reading keeps highs, lows and side opens only", () => {
    expect(candleKeyLevels(down, "long")).toEqual([112, 100, 110]);
    expect(candleKeyLevels(down)).toEqual([112, 100]);
  });

  it("the source reading never needs more than the old one to find a key level on the fixture", () => {
    const run = (keyLevelSource?: string) => crtStrategy.scan({
      context: createCrtShortContext(),
      settings: { ...crtStrategy.defaultSettings, ...(keyLevelSource ? { keyLevelSource } : {}) }
    }).signals.find((signal) => signal.crtAnchor?.rangeTf === "4h" && signal.direction === "short");
    const source = run();
    const old = run("htf");
    expect(source).toBeDefined();
    expect(old).toBeDefined();
    const missing = (signal: typeof source) => (signal?.governance.blockers ?? []).some((item) => item.startsWith("Key level yok"));
    // The fixture's sweep sits on an old D/W/M level, so both readings find it.
    expect(missing(old)).toBe(false);
    expect(missing(source)).toBe(false);
  });
});
