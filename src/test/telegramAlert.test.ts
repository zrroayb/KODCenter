import { describe, expect, it } from "vitest";
import { buildTelegramReadyAlertPayload, legacyReadyTelegramDedupeKey, readyTelegramDedupeKey } from "../lib/telegram/alertPayload";
import { alertableReadySignals } from "../lib/runtime/scanRuntime";
import { crtStrategy } from "../lib/strategies/crt/crt.strategy";
import { createStructureContext } from "./strategyFixtures";

function readySignal() {
  const base = createStructureContext();
  // New CRT model reads the raid off the anchor candles directly: h4[21] is the range candle
  // (101/95), h4[22] raids its high and closes back inside, h4[23] delivers lower.
  const h4 = base.timeframes.h4.map((candle, index) =>
    index === 21
      ? { ...candle, open: 100, high: 101, low: 95, close: 99 }
      : index === 22
        ? { ...candle, open: 99, high: 101.15, low: 96, close: 100.2 }
        : index === 23
          ? { ...candle, open: 96.2, high: 96.5, low: 95.5, close: 95.9 }
          : candle
  );
  const mappedM15 = base.timeframes.m15.map((candle, index) =>
    index === 18
      ? { ...candle, low: 99.4 }
    : index === 21
        ? { ...candle, open: 100.4, high: 100.8, low: 99.9, close: 100.6 }
    : index === 22
        ? { ...candle, open: 100.8, high: 101.15, low: 100.2, close: 100.5 }
        : index === 23
          ? { ...candle, open: 100.5, high: 100.6, low: 99.1, close: 99.3 }
          : candle
  );
  const lastM15 = mappedM15[mappedM15.length - 1];
  const m15 = [
    ...mappedM15,
    { ...lastM15, time: lastM15.time + 15 * 60 * 1000, open: 99.3, high: 99.8, low: 99.1, close: 99.4 },
    { ...lastM15, time: lastM15.time + 30 * 60 * 1000, open: 99.5, high: 100, low: 99.3, close: 99.7 }
  ];
  const context = createStructureContext({
    timeframes: { ...base.timeframes, m15, m5: m15, h4 },
    dealingRange: { high: 105, low: 90, midpoint: 97.5, source: "Telegram alert fixture" },
    premiumDiscount: { zone: "premium", positionPct: 0.72, midpoint: 97.5 },
    liquidityPools: [
      { id: "buy-side", side: "buy-side", level: 105, label: "Buy-side", strength: "strong" },
      { id: "sell-side", side: "sell-side", level: 90, label: "Sell-side", strength: "strong" }
    ],
    liquidityObjectives: [
      { id: "PDH", kind: "PDH", side: "buy-side", level: 101.4, label: "PDH", timeframe: "1d", source: "fixture", strength: "strong" },
      { id: "PDL", kind: "PDL", side: "sell-side", level: 95, label: "PDL", timeframe: "1d", source: "fixture", strength: "strong" }
    ],
    sweeps: [{ side: "buy-side", level: 101.3, candleIndex: 22, reclaimed: true }],
    displacements: [{ direction: "short", candleIndex: 23, bodyRatio: 0.8, rangeAtr: 1 }],
    marketStructureShifts: [{ direction: "short", level: 99.8, candleIndex: 23 }],
    fairValueGaps: [{ direction: "short", low: 99.8, high: 100.2, midpoint: 100, candleIndex: 22, mitigated: false }],
    crt: {
      rangeTimeframe: "4h",
      activeRange: { high: 105, low: 90, midpoint: 97.5, source: "Telegram CRT fixture" },
      selectedBias: {
        timeframe: "4h",
        kind: "bearish-reversal",
        direction: "short",
        drawLevel: 90,
        drawSide: "sell-side",
        rangeHigh: 105,
        rangeLow: 90,
        midpoint: 97.5,
        strength: "strong",
        summary: "4h previous high sweep + altında kapanış; DOL current low."
      },
      macroBiases: [],
      validPullback: true,
      pullbackSummary: "Bearish pullback valid.",
      pois: [{ type: "fvg", direction: "short", low: 99.8, high: 100.2, midpoint: 100, candleIndex: 22, mitigated: true, label: "FVG" }]
    }
  });

  const signals = crtStrategy.scan({
    context,
    settings: { ...crtStrategy.defaultSettings, minimumRR: 1.5, useExecutionCosts: false }
  }).signals;
  return signals.find((signal) => signal.crtAnchor?.origin === "standard" && signal.crtAnchor.raidActive) ?? signals[0];
}

describe("Telegram READY alert payload", () => {
  it("formats a READY payload with the DOL (T2) RR as the headline and EQ as T1", () => {
    const signal = readySignal();
    // Exit model = DOL target + BE at EQ, so the live gate is the DOL net RR; the fixture is a
    // valid short. The formatter is exercised on a READY-forced payload regardless.
    expect(["ready", "watch"]).toContain(signal.stage);
    const payload = buildTelegramReadyAlertPayload({ ...signal, stage: "ready" });

    expect(payload.stage).toBe("ready");
    expect(payload.dedupeKey).toBe(readyTelegramDedupeKey(signal));
    expect(payload.symbol).toBe("XAUUSD");
    expect(payload.direction).toBe("short");
    expect(payload.entry).toBe(signal.plan.entry);
    expect(payload.stopLoss).toBe(signal.plan.stopLoss);
    expect(payload.targets).toEqual(signal.plan.targets.slice(0, 2));
    // DOL is the exit: the headline RR is the DOL net RR; EQ is the BE milestone (extensionRR).
    expect(payload.rr).toBe(signal.plan.rr);
    expect(payload.extensionRR).toBe(signal.plan.extensionRR);
    expect(payload.managementRR).toBe(signal.plan.managementRR);
    expect(payload.reasons.join(" ")).toContain("DOL net RR");
    expect(payload.reasons.join(" ")).toContain("T1 EQ");
    expect(payload.exitModel).toBe("eq-partial");
    expect(payload.reasons.join(" ")).toContain("Range hazır");
    expect(payload.reasons.join(" ")).toContain("Manipulation");
    expect(payload.reasons.join(" ")).toContain("ChoCH/Just");
    expect(payload.reasons.join(" ")).toContain("Giriş aktif");
    expect(payload.tradeContext?.symbol).toBe("XAUUSD");
    expect(payload.tradeContext?.checklist.length).toBeGreaterThan(0);
    expect(payload.tradeContext?.evidence.length).toBeGreaterThan(0);
    expect(Object.prototype.hasOwnProperty.call(payload, "chartImages")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(payload, "chartPngDataUrl")).toBe(false);
  });

  it("keeps the same Telegram dedupe key when only the signal id changes", () => {
    const signal = readySignal();
    const refreshedSignal = { ...signal, id: `${signal.id}-refreshed`, createdAt: signal.createdAt + 60_000 };

    expect(readyTelegramDedupeKey(refreshedSignal)).toBe(readyTelegramDedupeKey(signal));
    expect(readyTelegramDedupeKey(signal)).not.toBe(signal.id);
  });

  it("one alert per CRT cycle: a later scan with a moved stop/entry and shifted evidence keeps the key", () => {
    const signal = readySignal();
    expect(signal.crtAnchor).toBeDefined();
    const later = {
      ...signal,
      plan: { ...signal.plan, entry: signal.plan.entry * 1.001, stopLoss: signal.plan.stopLoss * 1.001 },
      evidence: signal.evidence.map((item) => ({ ...item, candleIndex: (item.candleIndex ?? 0) + 3, time: undefined }))
    };
    expect(readyTelegramDedupeKey(later)).toBe(readyTelegramDedupeKey(signal));
    const otherCycle = { ...signal, crtAnchor: { ...signal.crtAnchor!, candle3Start: signal.crtAnchor!.candle3Start! + 86400000 } };
    expect(readyTelegramDedupeKey(otherCycle)).not.toBe(readyTelegramDedupeKey(signal));
  });

  it("the same CRT from another price source keeps the key (SOLUSD Binance vs Yahoo, 2026-12-18)", () => {
    const signal = readySignal();
    expect(typeof signal.crtAnchor?.candle3Start).toBe("number");
    const yahoo = { ...signal, crtAnchor: { ...signal.crtAnchor!, rangeHigh: signal.crtAnchor!.rangeHigh - 0.12, rangeLow: signal.crtAnchor!.rangeLow + 0.03 } };
    expect(readyTelegramDedupeKey(yahoo)).toBe(readyTelegramDedupeKey(signal));
    expect(readyTelegramDedupeKey(signal).startsWith("ready-alert-v6|")).toBe(true);
    expect(legacyReadyTelegramDedupeKey(signal).startsWith("ready-alert-v5|")).toBe(true);
  });

});

describe("Telegram alert visibility parity", () => {
  it("only alerts READY signals the site actually lists — hidden signals never page the phone", () => {
    const ready = (id: string) => ({ id, stage: "ready" }) as unknown as import("../lib/ict/types").TradingSignal;
    const watch = (id: string) => ({ id, stage: "watch" }) as unknown as import("../lib/ict/types").TradingSignal;
    const result = {
      signals: [ready("xau-ready"), watch("eur-watch"), ready("xau-ready")],
      hiddenSignals: [ready("gbp-hidden-ready")],
      inactiveSignals: [],
      rejected: []
    } as unknown as Parameters<typeof alertableReadySignals>[0];

    const alertable = alertableReadySignals(result);

    expect(alertable.map((signal) => signal.id)).toEqual(["xau-ready"]);
  });

  it("4H → 15m READYs never page the phone (owner decision 2026-12-07); 1D/1W/1M still do", () => {
    const ready = (id: string, rangeTf: string) => ({ id, stage: "ready", crtAnchor: { rangeTf } }) as unknown as import("../lib/ict/types").TradingSignal;
    const result = {
      signals: [ready("h4", "4h"), ready("d1", "1d"), ready("w1", "1w"), ready("m1", "1M")],
      hiddenSignals: [], inactiveSignals: [], rejected: []
    } as unknown as Parameters<typeof alertableReadySignals>[0];
    expect(alertableReadySignals(result).map((signal) => signal.id)).toEqual(["d1", "w1", "m1"]);
  });
});
