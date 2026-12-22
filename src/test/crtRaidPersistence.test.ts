import { describe, expect, it } from "vitest";
import type { Candle } from "../lib/ict/types";
import { createDemoMarkets } from "../data/demoData";
import { buildMarketContext } from "../lib/intelligence/marketContext";
import { attachSmtDivergences } from "../lib/intelligence/smtEngine";
import { crtStrategy, detectAnchorRaid, findFirstCrtConfirmSweepIndex } from "../lib/strategies/crt/crt.strategy";
import { createStructureContext } from "./strategyFixtures";

function bar(high: number, low: number, close: number): Candle {
  return { time: 0, open: (high + low) / 2, high, low, close, volume: 1, closed: true };
}

describe("CRT spent raid does not shadow a newer CRT", () => {
  const day = (iso: string, open: number, high: number, low: number, close: number, closed = true): Candle =>
    ({ time: Date.parse(`${iso}T00:00:00Z`), open, high, low, close, volume: 1, closed });
  // ETHUSD 1D, 2026-12-13 (Binance daily candles): the long C1 10 Dec / C2 11 Dec had its Candle 3 on
  // 12 Dec, which closed without an entry. 12 Dec itself swept 11 Dec's high and closed back inside:
  // a short CRT whose Candle 3 is the forming 13 Dec candle. The engine used to keep the spent long.
  const candles: Candle[] = [
    day("2026-12-06", 1328.86, 1463.95, 1326.38, 1431.57),
    day("2026-12-07", 1431.57, 1517.7, 1415.33, 1442.37),
    day("2026-12-08", 1442.36, 1466.79, 1406.21, 1428.59),
    day("2026-12-09", 1428.58, 1542.13, 1401.27, 1509.29),
    day("2026-12-10", 1509.28, 1509.78, 1435.28, 1448.67),
    day("2026-12-11", 1448.68, 1466.95, 1410.55, 1448.89),
    day("2026-12-12", 1448.9, 1479.62, 1448.5, 1457.51),
    day("2026-12-13", 1457.51, 1479, 1457.08, 1470, false)
  ];
  const spec = { rangeTf: "1d", confirmTf: "1h" } as const;

  it("reads the newer short CRT with staleRaidYields: true (measurement only)", () => {
    const { range, raid } = detectAnchorRaid(candles, spec, { staleRaidYields: true });
    expect(raid?.direction).toBe("short");
    expect(raid?.closed).toBe(true);
    expect(raid?.time).toBe(Date.parse("2026-12-12T00:00:00Z"));
    expect(range.high).toBe(1466.95);
    expect(range.low).toBe(1410.55);
  });

  it("yield-opposite (measurement A) lets the newer CRT through when it points the other way", () => {
    expect(detectAnchorRaid(candles, spec, { staleRaid: "yield-opposite" }).raid?.direction).toBe("short");
  });

  it("holds the older active raid by default (2026-12-15)", () => {
    const { range, raid } = detectAnchorRaid(candles, spec);
    expect(raid?.direction).toBe("long");
    expect(range.high).toBe(1509.78);
  });

  it("still returns the spent raid when no newer CRT exists", () => {
    // 12 Dec stays inside 11 Dec: no newer pair, so the spent long is kept as before.
    const inside = candles.map((candle) => candle.time === Date.parse("2026-12-12T00:00:00Z")
      ? { ...candle, high: 1460, low: 1420, close: 1450 } : candle);
    const { raid } = detectAnchorRaid(inside.slice(0, -1).concat({ ...inside.at(-1)!, high: 1455, low: 1440, open: 1450, close: 1450 }), spec);
    expect(raid?.direction).toBe("long");
  });
});

describe("CRT delayed manipulation", () => {
  it("starts LTF confirmation at the candle that actually sweeps the HTF edge", () => {
    const candles = [
      { ...bar(100, 99, 99.5), time: 10 },
      { ...bar(100.8, 99.4, 100), time: 20 },
      { ...bar(101.2, 99.8, 100.4), time: 30 }
    ];

    expect(findFirstCrtConfirmSweepIndex(candles, 10, "short", 101)).toBe(2);
    expect(findFirstCrtConfirmSweepIndex(candles, 10, "long", 98.8)).toBeUndefined();
  });

  it("accepts a raid that sweeps the range candle several bars later, not only the adjacent one", () => {
    // idx1 is the meaningful range candle (110/100). idx2 and idx3 trade INSIDE it
    // (accumulation), and idx4 sweeps its high three bars on. The manipulation is not the
    // candle immediately after the range candle.
    const candles: Candle[] = [
      { ...bar(100, 90, 95), time: 0 },
      { ...bar(110, 100, 104), time: 1 },
      { ...bar(108, 102, 105), time: 2 },
      { ...bar(107, 101, 103), time: 3 },
      { ...bar(115, 103, 108), time: 4 }
    ];
    const { range, raid } = detectAnchorRaid(candles, { rangeTf: "4h", confirmTf: "15m" });

    expect(range.high).toBe(110);
    expect(range.low).toBe(100);
    expect(raid?.direction).toBe("short");
    expect(raid?.level).toBe(115);
  });

  it("tracks the raid leg's running extreme so the stop anchor never sits inside a printed wick", () => {
    // idx2 raids the range high at 115 and closes back inside. idx3 pokes 118 while its close
    // still holds the reclaim — same raid leg. The manipulation extreme (stop anchor) must be
    // 118; anchoring to the first wick (115) would leave the stop inside proven liquidity.
    const candles: Candle[] = [
      { ...bar(100, 90, 95), time: 0 },
      { ...bar(110, 100, 104), time: 1 },
      { ...bar(115, 103, 108), time: 2 },
      { ...bar(118, 104, 107), time: 3 }
    ];
    const { raid } = detectAnchorRaid(candles, { rangeTf: "4h", confirmTf: "15m" });
    expect(raid?.direction).toBe("short");
    expect(raid?.level).toBe(118);

    // Live-raid parity: the forming candle's wick extends the same leg.
    const withForming: Candle[] = [
      ...candles,
      { ...bar(119, 105, 108), time: 4, closed: false }
    ];
    const formingRead = detectAnchorRaid(withForming, { rangeTf: "4h", confirmTf: "15m" });
    expect(formingRead.raid?.level).toBe(119);
  });

  it("does not pair the range candle with an intervening candle that stayed inside it", () => {
    // If manipulation HAD to be adjacent, this would report idx3 (107) as the range. It must
    // report idx1 (110) — the candle whose liquidity was actually taken.
    const candles: Candle[] = [
      { ...bar(100, 90, 95), time: 0 },
      { ...bar(110, 100, 104), time: 1 },
      { ...bar(108, 102, 105), time: 2 },
      { ...bar(107, 101, 103), time: 3 },
      { ...bar(115, 103, 108), time: 4 }
    ];
    const { range } = detectAnchorRaid(candles, { rangeTf: "4h", confirmTf: "15m" });
    expect(range.high).not.toBe(107);
  });
});

// Regression: a long raid waiting for LTF confirmation must not flip to short just because
// the next range candle poked above the raid candle's high. That poke is the long setup's
// own delivery toward the range high, not a fresh short raid. The raid only releases when
// the reclaim breaks (close beyond the swept extreme) or the target side gets touched.

type CandlePatch = { open: number; high: number; low: number; close: number; closed?: boolean };

function patchCandles<T extends { open: number; high: number; low: number; close: number }>(candles: T[], patches: Record<number, CandlePatch>): T[] {
  return candles.map((candle, index) => patches[index] ? { ...candle, ...patches[index] } : candle);
}

function scanWithH4(patches: Record<number, CandlePatch>, executionClose = 98, extraSettings: Record<string, string> = {}) {
  const base = createStructureContext();
  const patched = patchCandles(base.timeframes.h4, patches);
  // Shift the 4H series one 15m bar earlier: the forming 4H's first 15m candle has closed.
  const h4 = patched.map((candle) => ({ ...candle, time: candle.time - 15 * 60 * 1000 }));
  const liveH4 = h4[h4.length - 1];
  // Keep the confirmation TF's last close consistent with the h4 story. The live 4H extremes
  // print on the last CLOSED 15m candle: state changes (sweep, EQ touch) are read from closed
  // confirm candles only (live == replay), the forming 15m just carries the current price.
  const last = base.timeframes.m15.length - 1;
  const m15 = base.timeframes.m15.map((candle, index) => ({
    ...candle,
    open: executionClose,
    high: index === last - 1 ? Math.max(executionClose + 0.4, liveH4.high) : executionClose + 0.4,
    low: index === last - 1 ? Math.min(executionClose - 0.4, liveH4.low) : executionClose - 0.4,
    close: executionClose,
    closed: index !== last
  }));
  const context = createStructureContext({
    timeframes: { ...base.timeframes, h4, m15, m5: m15 },
    liquidityObjectives: [
      { id: "PDH", kind: "PDH", side: "buy-side", level: 98.5, label: "PDH", timeframe: "1d", source: "fixture", strength: "strong" },
      { id: "PDL", kind: "PDL", side: "sell-side", level: 95, label: "PDL", timeframe: "1d", source: "fixture", strength: "strong" }
    ]
  });
  return crtStrategy.scan({
    context,
    settings: { ...crtStrategy.defaultSettings, minimumRR: 0.1, useExecutionCosts: false, ...extraSettings }
  }).signals[0];
}

describe("CRT direction sources", () => {
  it("emits no CRT signal when the pair's own structure gives no direction", () => {
    // Flat anchor candles: no raid, neutral anchor bias. The premium/discount zone used to
    // fabricate a SHORT here, painting every correlated pair the same side on dollar days —
    // direction must come from the pair's own raid or bias, or there is no signal.
    const context = createStructureContext();
    const result = crtStrategy.scan({
      context,
      settings: { ...crtStrategy.defaultSettings, minimumRR: 0.1, useExecutionCosts: false }
    });

    expect(context.premiumDiscount.zone).toBe("premium");
    expect(result.signals).toHaveLength(0);
  });

  it("surfaces the latest closed 4H CRT context and its stopped entry", () => {
    const usdJpy = attachSmtDivergences(createDemoMarkets().map((market) => buildMarketContext(market.symbol, market.timeframes)))
      .find((context) => context.symbol === "USDJPY");
    if (!usdJpy) throw new Error("USDJPY fixture missing");

    // The demo 4H CRT's Candle 3 trades beyond Candle 2's low; since
    // 2026-12-22 that is a deeper sweep and the CRT stays valid.
    const signal = crtStrategy.scan({
      context: usdJpy,
      settings: { ...crtStrategy.defaultSettings, minimumRR: 1.5 }
    }).signals.find((item) => item.crtAnchor?.rangeTf === "4h")!;

    expect(signal).toBeDefined();
    expect(signal.symbol).toBe("USDJPY");
    // Filled and then stopped: the stop is frozen at the entry (2026-12-22). It used to follow every new
    // low, so this trade showed as still open.
    expect(signal.stage).toBe("invalidated");
    expect(signal.outcome.status).toBe("stopped");
    expect(signal.crtAnchor?.rangeTf).toBe("4h");
    expect(signal.crtAnchor?.raidActive).toBe(true);
    expect(signal.governance.blockers.length).toBeGreaterThan(0);
  });

  it("surfaces a fresh Daily high raid without requiring the Daily raid candle to close", () => {
    const base = createStructureContext();
    const daily = patchCandles(base.timeframes.daily, {
      21: { open: 99, high: 100, low: 94, close: 98 },
      22: { open: 99, high: 101, low: 95, close: 98 },
      23: { open: 100, high: 105, low: 97, close: 102.4 }
    });
    const h1 = patchCandles(base.timeframes.h1, {
      22: { open: 102.2, high: 104, low: 102, close: 103.5 },
      23: { open: 103.5, high: 105.2, low: 103.2, close: 103.4 }
    });
    const context = createStructureContext({
      symbol: "GBPUSD",
      timeframes: { ...base.timeframes, daily, h1 },
      bias: { monthly: "bullish", weekly: "bullish", daily: "bullish", h4: "bullish", h1: "bullish" },
      premiumDiscount: { zone: "premium", positionPct: 0.74, midpoint: 98 },
      liquidityObjectives: [
        { id: "PDH", kind: "PDH", side: "buy-side", level: 105, label: "PDH", timeframe: "1d", source: "fixture", strength: "strong" },
        { id: "PDL", kind: "PDL", side: "sell-side", level: 95, label: "PDL", timeframe: "1d", source: "fixture", strength: "strong" }
      ]
    });

    const result = crtStrategy.scan({
      context,
      settings: { ...crtStrategy.defaultSettings, minimumRR: 1.5, useExecutionCosts: false }
    });
    const dailySignal = result.signals.find((signal) => signal.crtAnchor?.rangeTf === "1d");

    expect(dailySignal).toBeDefined();
    expect(dailySignal?.symbol).toBe("GBPUSD");
    expect(dailySignal?.direction).toBe("short");
    expect(dailySignal?.stage).toBe("watch");
    expect(dailySignal?.score).toBeGreaterThan(0);
    expect(dailySignal?.crtAnchor?.setupPhase).toBe("raid");
    expect(dailySignal?.crtAnchor?.raidActive).toBe(true);
    expect(dailySignal?.evidence.some((item) => item.id === "turtle-soup")).toBe(false);
    expect(dailySignal?.governance.blockers.join(" ")).toContain("1h ChoCH");
  });
});

describe("CRT raid persistence", () => {
  it("opens a SHORT raid watch as soon as a forming 4H candle takes the closed reference high", () => {
    const signal = scanWithH4({
      16: { open: 98, high: 102, low: 94, close: 98 },
      17: { open: 98, high: 102, low: 94, close: 98 },
      18: { open: 98, high: 102, low: 94, close: 98 },
      19: { open: 98, high: 102, low: 94, close: 98 },
      20: { open: 98, high: 102, low: 94, close: 98 },
      21: { open: 98, high: 102, low: 94, close: 98 },
      22: { open: 98, high: 101, low: 95, close: 98, closed: true },
      23: { open: 100, high: 101.2, low: 99, close: 101.1, closed: false }
    }, 101.1);

    expect(signal.direction).toBe("short");
    expect(signal.crtAnchor?.raidActive).toBe(true);
    expect(signal.crtAnchor?.raidClosed).toBe(false);
    expect(signal.crtAnchor?.setupPhase).toBe("raid");
    expect(signal.governance.blockers.join(" ")).toContain("15m ChoCH");
    // Price is still trading above the swept high: the reclaim is measured, not assumed.
    expect(signal.governance.blockers.join(" ")).toContain("reclaim yok");
    expect(signal.governance.blockers.join(" ")).not.toContain("4H CRT origin mumu");
  });

  it("opens the mirrored LONG raid watch without waiting for the forming 4H candle close", () => {
    const signal = scanWithH4({
      16: { open: 98, high: 102, low: 94, close: 98 },
      17: { open: 98, high: 102, low: 94, close: 98 },
      18: { open: 98, high: 102, low: 94, close: 98 },
      19: { open: 98, high: 102, low: 94, close: 98 },
      20: { open: 98, high: 102, low: 94, close: 98 },
      21: { open: 98, high: 102, low: 94, close: 98 },
      22: { open: 98, high: 101, low: 95, close: 98, closed: true },
      23: { open: 96, high: 97.5, low: 94.8, close: 94.9, closed: false }
    }, 94.9);

    expect(signal.direction).toBe("long");
    expect(signal.crtAnchor?.raidActive).toBe(true);
    expect(signal.crtAnchor?.raidClosed).toBe(false);
    expect(signal.crtAnchor?.setupPhase).toBe("raid");
    expect(signal.governance.blockers.join(" ")).toContain("15m ChoCH");
    expect(signal.governance.blockers.join(" ")).toContain("reclaim yok");
  });

  it("eqBeforeEntry t2-only keeps an EQ-touched setup alive and trades the whole position to T2 (Romeo ep.8)", () => {
    const patches = {
      16: { open: 98, high: 102, low: 94, close: 98 },
      17: { open: 98, high: 102, low: 94, close: 98 },
      18: { open: 98, high: 102, low: 94, close: 98 },
      19: { open: 98, high: 102, low: 94, close: 98 },
      20: { open: 98, high: 102, low: 94, close: 98 },
      21: { open: 98, high: 102, low: 94, close: 98 },
      22: { open: 98, high: 101, low: 95, close: 98, closed: true },
      23: { open: 98, high: 101.2, low: 97, close: 100.8, closed: false }
    };
    const consumed = scanWithH4(patches, 98.2, { eqBeforeEntry: "consumed" });
    const kept = scanWithH4(patches, 98.2, { eqBeforeEntry: "t2-only" });
    expect(consumed.governance.blockers.join(" ")).toContain("setup tüketildi");
    expect(kept.governance.blockers.join(" ")).not.toContain("setup tüketildi");
    expect(kept.plan.targets[0]).toBe(kept.plan.targets[1]);
    // Default "t2-only-fx" (2026-12-21): the same reading on a non-crypto symbol (this XAUUSD fixture);
    // crypto keeps "consumed".
    const fx = scanWithH4(patches, 98.2);
    expect(fx.governance.blockers.join(" ")).not.toContain("setup tüketildi");
    expect(fx.plan.targets[0]).toBe(fx.plan.targets[1]);
    const kod = scanWithH4(patches, 98.2, { kissOfDeath: "on" });
    expect(kod.direction).toBe("short");
  });

  it("drops a raided setup once price has already reached the CRT midpoint", () => {
    const signal = scanWithH4({
      16: { open: 98, high: 102, low: 94, close: 98 },
      17: { open: 98, high: 102, low: 94, close: 98 },
      18: { open: 98, high: 102, low: 94, close: 98 },
      19: { open: 98, high: 102, low: 94, close: 98 },
      20: { open: 98, high: 102, low: 94, close: 98 },
      21: { open: 98, high: 102, low: 94, close: 98 },
      22: { open: 98, high: 101, low: 95, close: 98, closed: true },
      23: { open: 98, high: 101.2, low: 97, close: 100.8, closed: false }
    }, 98.2, { eqBeforeEntry: "consumed" });

    expect(signal.direction).toBe("short");
    expect(signal.stage).toBe("missed");
    expect(signal.outcome.summary).toContain("%50/EQ");
    expect(signal.governance.blockers.join(" ")).toContain("setup tüketildi");
  });

  it("drops the mirrored LONG setup once price has already reached the CRT midpoint", () => {
    const signal = scanWithH4({
      16: { open: 98, high: 102, low: 94, close: 98 },
      17: { open: 98, high: 102, low: 94, close: 98 },
      18: { open: 98, high: 102, low: 94, close: 98 },
      19: { open: 98, high: 102, low: 94, close: 98 },
      20: { open: 98, high: 102, low: 94, close: 98 },
      21: { open: 98, high: 102, low: 94, close: 98 },
      22: { open: 98, high: 101, low: 95, close: 98, closed: true },
      23: { open: 98, high: 99, low: 94.8, close: 95.2, closed: false }
    }, 98.2, { eqBeforeEntry: "consumed" });

    expect(signal.direction).toBe("long");
    expect(signal.stage).toBe("missed");
    expect(signal.outcome.summary).toContain("%50/EQ");
  });

  it("keeps the long direction while the raid's reclaim holds and the target is untouched (default, staleRaid hold)", () => {
    // h4[20] is the range candle (101/95), h4[21] raids its low and closes back inside (long),
    // h4[22] pokes above h4[21]'s high — under the old rolling window this read as a fresh
    // short raid and flipped the signal while we were still waiting for the long's ChoCH.
    // Since 2026-12-14 this is the measurement-only reading: h4[22] is the long's Candle 3 and it
    // has closed, so the long can no longer be traded (see the next test).
    const signal = scanWithH4({
      20: { open: 100, high: 101, low: 95, close: 99 },
      21: { open: 98, high: 98.4, low: 94.6, close: 96 },
      22: { open: 96, high: 99, low: 95.8, close: 96.5 },
      23: { open: 96.5, high: 97, low: 96.1, close: 96.5 }
    }, 96.5);

    expect(signal.direction).toBe("long");
    expect(signal.crtAnchor?.rangeHigh).toBe(101);
    expect(signal.crtAnchor?.rangeLow).toBe(95);
    expect(signal.crtAnchor?.raidActive).toBe(true);
  });

  it("a raid whose Candle 3 has closed does not hide the newer CRT with staleRaid yield (measurement only)", () => {
    // Same candles: the long (C1 h4[20], C2 h4[21]) had its Candle 3 in h4[22], which closed without
    // an entry, so it is finished. h4[22] swept h4[21]'s high and closed back inside: C1 h4[21],
    // C2 h4[22] is a fresh short CRT whose Candle 3 (h4[23]) is forming — the chart reads it too.
    const signal = scanWithH4({
      20: { open: 100, high: 101, low: 95, close: 99 },
      21: { open: 98, high: 98.4, low: 94.6, close: 96 },
      22: { open: 96, high: 99, low: 95.8, close: 96.5 },
      23: { open: 96.5, high: 97, low: 96.1, close: 96.5 }
    }, 96.5, { staleRaid: "yield" });

    expect(signal.direction).toBe("short");
    expect(signal.crtAnchor?.rangeHigh).toBe(98.4);
    expect(signal.crtAnchor?.rangeLow).toBe(94.6);
  });

  it("a raid candle that CLOSED beyond the range is acceptance even if price later trades back inside (audit B8)", () => {
    // h4[21] sweeps the range low and closes below it. CRT Secrets: a close outside the range
    // invalidates the CRT. The old engine kept this alive as a "mitigation raid" waiting for C2
    // to close inside, although C2 had already closed — outside.
    const signal = scanWithH4({
      20: { open: 100, high: 101, low: 95, close: 99 },
      21: { open: 98, high: 98.4, low: 94.6, close: 94.8 },
      22: { open: 94.8, high: 97.2, low: 94.7, close: 96 },
      23: { open: 96, high: 98.3, low: 95.8, close: 98 }
    }, 96);

    expect(signal?.crtAnchor?.raidActive && signal.direction === "long" && signal.crtAnchor?.rangeLow === 95).toBeFalsy();
    expect(signal?.stage).not.toBe("ready");
  });

  it("releases the long and accepts the newer short once the long's target side is touched", () => {
    // Same story, but h4[22] tags the range high: the long distribution completed, so the
    // consumed raid no longer pins direction and the fresh short raid at h4[21]'s high wins.
    const signal = scanWithH4({
      20: { open: 100, high: 101, low: 95, close: 99 },
      21: { open: 98, high: 98.4, low: 94.6, close: 96 },
      22: { open: 96, high: 101.2, low: 95.8, close: 98 },
      23: { open: 98, high: 98.3, low: 97.6, close: 98 }
    });

    expect(signal.direction).toBe("short");
  });

  it("treats a closed raid candle that closed beyond the low (no reclaim) as acceptance, not a raid", () => {
    // The older long is consumed, and h4[22] takes h4[21]'s low but CLOSES below it with no
    // later close back inside. That is an accepted breakout (2026-09-26): no long manipulation.
    const signal = scanWithH4({
      20: { open: 100, high: 101, low: 95, close: 99 },
      21: { open: 98, high: 98.4, low: 94.6, close: 96 },
      22: { open: 96, high: 96.5, low: 93.8, close: 94.2 },
      23: { open: 94.2, high: 94.6, low: 93.9, close: 94.3 }
    }, 94.3);

    expect(signal?.stage).not.toBe("ready");
    expect(signal?.crtAnchor?.raidActive && signal.direction === "long" && signal.crtAnchor.rangeLow === 94.6).toBeFalsy();
  });

  it("detectAnchorRaid ignores a closed raid candle that closed beyond the edge", () => {
    const candles: Candle[] = [
      { time: 0, open: 95, high: 100, low: 90, close: 95, volume: 1, closed: true },
      { time: 1, open: 104, high: 110, low: 100, close: 104, volume: 1, closed: true },
      { time: 2, open: 106, high: 114, low: 103, close: 113, volume: 1, closed: true }
    ];
    expect(detectAnchorRaid(candles, { rangeTf: "4h", confirmTf: "15m" }).raid).toBeUndefined();
    // Even when the next candle closes back inside, C2 already closed OUTSIDE: acceptance stays
    // acceptance (audit B8, 2026-11-14) — no CRT from that range candle.
    const reclaimed = [...candles, { time: 3, open: 112, high: 113, low: 106, close: 107, volume: 1, closed: true }];
    const read = detectAnchorRaid(reclaimed, { rangeTf: "4h", confirmTf: "15m" });
    expect(read.raid?.direction === "short" && read.range.high === 100).toBeFalsy();
  });
});

describe("CRT manipulation must be an anchor-range raid", () => {
  it("a bias-only direction (no HTF raid) is context/WATCH and can never be READY", () => {
    const base = createStructureContext();
    const h4 = patchCandles(base.timeframes.h4, {
      21: { open: 96, high: 99, low: 95, close: 98.8, closed: true },
      22: { open: 98.8, high: 101, low: 98.2, close: 100.6, closed: true },
      23: { open: 100.6, high: 100.9, low: 99.6, close: 100, closed: false }
    });
    const context = createStructureContext({ timeframes: { ...base.timeframes, h4 } });
    const signals = crtStrategy.scan({
      context,
      settings: { ...crtStrategy.defaultSettings, minimumRR: 0.1, useExecutionCosts: false }
    }).signals;
    const biasOnly = signals.filter((signal) => signal.governance.blockers.some((blocker) => blocker.includes("yön yalnızca CRT bias")));
    for (const signal of biasOnly) expect(signal.stage).not.toBe("ready");
    const h4Standard = signals.find((signal) => signal.crtAnchor?.rangeTf === "4h" && signal.crtAnchor.origin === "standard");
    expect(h4Standard?.crtAnchor?.raidActive).toBe(false);
    expect(h4Standard?.governance.blockers.join(" ")).toContain("raid yok");
    expect(h4Standard?.stage).not.toBe("ready");
  });
});

describe("EQ consumed only counts BEFORE the entry fill", () => {
  it("EQ reached after the retest entry is the open trade arming BE, not a consumed setup", async () => {
    const { isCrtEqConsumed } = await import("../lib/strategies/crt/crt.strategy");
    const bar = (high: number, low: number) => ({ time: 0, open: low, high, low, close: high, volume: 1, closed: true });
    // Long, EQ 100: raid at 0, entry (retest) at 2, EQ touched at 3.
    const candles = [bar(95, 90), bar(97, 93), bar(96, 94), bar(101, 95)];
    expect(isCrtEqConsumed(candles, "long", 100, 0, 2)).toBe(false);
    // Without an entry yet, the same EQ touch consumes the setup.
    expect(isCrtEqConsumed(candles, "long", 100, 0)).toBe(true);
  });
});
