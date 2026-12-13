import { describe, expect, it } from "vitest";
import { __runtimeReplayInternals } from "../lib/backtest/runtimeReplay";
import { activeCrtRange } from "../lib/charts/crtRange";
import type { Candle, TradingSignal } from "../lib/ict/types";
import { crtStrategy, detectAnchorRaid, evaluateCrtHtfAlignment, scoreCrtSetup } from "../lib/strategies/crt/crt.strategy";
import { readHtfCrt } from "../lib/strategies/crt/htfCrt";
import { auditShortScenario, type AuditScenarioOptions } from "./crtAuditScenario";
import { createCrtSignal, createStructureContext, withHtfCrts } from "./strategyFixtures";
import { chochFailureReason, decideChochDefault, DEPTH_GATES, depth, gateFlags, isResolvedReady, mergeReadyArchive, variantStats, type ArchivedReady, type FunnelSummary } from "../../scripts/crtFunnelGates";

// CRT DENETİMİ 2026-11 (docs/CRT_DENETIM_2026-11.md). Bu testler motorun BUGÜNKÜ davranışını
// sabitler. Her test bir şüphenin karşı-örneğidir. "DÜZELTİLDİ" yazanlar düzeltmeden sonra
// ters çevrildi (B1 replay, B2 dolum, B3/B4 True MSS); "DOĞRULANDI" yazanlar henüz açık.

const H4 = 4 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 5, 1, 21);
const k = (index: number, open: number, high: number, low: number, close: number, closed = true): Candle =>
  ({ time: T0 + index * H4, open, high, low, close, volume: 1, closed });
const SPEC_4H = { rangeTf: "4h", confirmTf: "15m" } as const;

// The audit scenario is built around a TRUE MSS (pre-sweep swing low 99.3), so these tests pin the
// "pre-sweep" ChoCH mode explicitly. Since 2026-11-14 the engine DEFAULT is
// "post-sweep-first-break" (pre-registered rule on real data); its behaviour — fixed reference, fill
// at the entry level, no drift — is pinned in crtChochVariants.test.ts.
// Audit tests pin the strict True MSS + touch fill they were written for; the 2026-11-28 default
// (romeo + close) is pinned in crtEntryConfirm.test.ts.
const TRUE_MSS = { t2Target: "opposite", chochReference: "pre-sweep", entryConfirm: "touch", htfDirection: "dwm-crt", keyLevel: "candles", mssReference: "last-swing", c3Open: "off" };
function scanShort(options: AuditScenarioOptions = {}) {
  const scenario = auditShortScenario(options);
  const signal = crtStrategy.scan({ context: scenario.context, settings: { ...crtStrategy.defaultSettings, useExecutionCosts: false, ...TRUE_MSS } })
    .signals.find((item) => item.crtAnchor?.rangeTf === "4h" && item.direction === "short") as TradingSignal;
  return { ...scenario, signal };
}

describe("CRT denetimi — şüphe 1 (B6): CRT tanımları", () => {
  it("DÜZELTİLDİ (kısmen): grafik ve D/W/M okuması tek fonksiyon (readCrtCycle) — aynı C1'i verir", () => {
    const candles = [
      k(0, 98, 99, 97, 98),
      k(1, 96, 101, 95, 100),
      k(2, 99, 100, 97, 98.5), // iç mum
      k(3, 98.5, 101.6, 98, 99), // ikisini de süpürüp içeride kapanan mum
      k(4, 99, 99.2, 98.8, 99, false)
    ];
    const htf = readHtfCrt(candles, "1d");
    const chart = activeCrtRange(candles);
    expect(htf.direction).toBe("short");
    expect(chart?.phase).toBe("c3");
    expect(chart?.high).toBe(htf.c1?.high);
    expect(chart?.low).toBe(htf.c1?.low);
  });

  it("DÜZELTİLDİ 2026-11-17: C1 tam önceki mum olmak zorunda değil — grafik ve D/W/M, motorla aynı C1'i seçer", () => {
    const candles = [
      k(0, 98, 99, 97, 98),
      k(1, 96, 101, 95, 100), // motorun C1'i
      k(2, 99, 100, 97, 98.5),
      k(3, 98.5, 101.6, 98, 99),
      k(4, 99, 99.2, 98.8, 99, false)
    ];
    const engine = detectAnchorRaid(candles, SPEC_4H);
    expect(engine.raid?.direction).toBe("short");
    expect(engine.range.high).toBe(101);
    expect(activeCrtRange(candles)?.high).toBe(101);
    expect(readHtfCrt(candles, "1d").c1?.high).toBe(101);
  });

  it("arada C1'in dışına çıkan mum varsa o mum C1 değildir (C2 onu ilk alan mum olmalı)", () => {
    const candles = [
      k(0, 96, 101, 95, 100),
      k(1, 100, 101.3, 99, 100.5), // C1'in tepesini zaten aldı
      k(2, 100.5, 101.6, 100, 100.2), // k1'i süpürüp içeride kapanır
      k(3, 100, 100.2, 99.8, 100, false)
    ];
    const read = readHtfCrt(candles, "1d");
    expect(read.direction).toBe("short");
    expect(read.c1?.high).toBe(101.3);
  });
});

describe("CRT denetimi — şüphe 2: C2 dışarıda kapanırsa", () => {
  it("DÜZELTİLDİ (B8): C2 range dışında kapanınca sonraki mum içeri dönse de o C1'den raid yok (acceptance)", () => {
    const candles = [
      k(0, 98, 99, 97, 98),
      k(1, 96, 101, 95, 100), // C1
      k(2, 100, 102, 99.8, 101.8), // C2: range ÜSTÜNDE kapandı = acceptance
      k(3, 101.8, 101.9, 98.5, 99), // sonraki mum içeri döndü
      k(4, 99, 99.2, 98.8, 99, false)
    ];
    const read = detectAnchorRaid(candles, SPEC_4H);
    // Kaynak: dışarıda kapanış = CRT geçersiz. Artık C1 (101/95) için raid yok.
    expect(read.raid?.direction === "short" && read.range.high === 101).toBeFalsy();
  });
});

describe("CRT denetimi — şüphe 3/4: ChoCH = True MSS modu (chochReference pre-sweep)", () => {
  it("DÜZELTİLDİ: onay sweep ÖNCESİ swing low'un (99.3) kırılmasıdır", () => {
    const { signal } = scanShort();
    expect(signal.stage).toBe("ready");
    const choch = signal.evidence.find((item) => item.id === "choch");
    expect(choch?.price).toBeCloseTo(0.993, 6);
  });

  it("DÜZELTİLDİ: yalnız sweep sonrası mikro pivotu (100.3) kıran displacement artık onay değil", () => {
    const { signal } = scanShort({ breakSwing: false });
    expect(signal.stage).not.toBe("ready");
    expect(signal.evidence.find((item) => item.id === "choch")?.status).toBe("fail");
    expect(signal.governance.blockers.join(" ")).toContain("0.99300");
  });

  it("DÜZELTİLDİ: referans sabit — işlem sürerken yeni mikro pivotlar girişi kaydırmaz", () => {
    const grind: Array<[number, number, number, number]> = [
      [99.8, 99.85, 99.3, 99.4], [99.4, 99.6, 99.35, 99.5], [99.5, 99.55, 99.0, 99.1]
    ];
    const entries = [0, 1, 2, 3].map((n) => scanShort({ retestHigh: 100.0, after: grind.slice(0, n) }).signal);
    for (const signal of entries.slice(1)) {
      expect(signal.plan.entry).toBeCloseTo(entries[1].plan.entry, 9);
      expect(signal.plan.entryStatus).toBe("confirmed");
      expect(signal.stage).toBe("ready");
      expect(signal.outcome.status).toBe("open");
    }
  });
});

describe("CRT denetimi — şüphe 5 (B5): sıra", () => {
  it("DOĞRULANDI (açık): ChoCH Candle 2'nin İÇİNDE oluşmuşken READY", () => {
    const { signal, c3Open } = scanShort();
    expect(signal.stage).toBe("ready");
    expect(signal.evidence.find((item) => item.id === "choch")?.time).toBeLessThan(c3Open);
  });

  it("karşılaştırma: ChoCH C3 içinde olunca da READY (motor iki sırayı ayırmıyor)", () => {
    const { signal, c3Open } = scanShort({ chochInC3: true });
    expect(signal.stage).toBe("ready");
    expect(signal.evidence.find((item) => item.id === "choch")?.time).toBeGreaterThanOrEqual(c3Open);
  });
});

describe("CRT denetimi — şüphe 5 (B2): giriş / dolum (düzeltildi)", () => {
  it("DÜZELTİLDİ: FVG bölgesine dokunuş yetmez; dolum için fiyat GİRİŞ seviyesine (MSS 99.3) ulaşmalı", () => {
    // FVG 99.2-100.45, near edge below the MSS level → entry = 99.3. A retest high of 99.25
    // touches the zone but never the entry.
    const touchOnly = scanShort({ fvgLow: 99.2, retestHigh: 99.25, retestClose: 99.0 }).signal;
    expect(touchOnly.plan.entry).toBeCloseTo(0.993, 6);
    expect(touchOnly.plan.entryStatus).toBe("pending");
    expect(touchOnly.stage).not.toBe("ready");
    const reached = scanShort({ fvgLow: 99.2, retestHigh: 99.35, retestClose: 99.0 }).signal;
    expect(reached.plan.entryStatus).toBe("confirmed");
    expect(reached.stage).toBe("ready");
  });

  it("READY'nin girişi gerçekten işlem görmüştür (canlı sonuç motoru dolumu görür)", () => {
    const { signal } = scanShort();
    expect(signal.stage).toBe("ready");
    expect(signal.outcome.status).toBe("open");
    expect(signal.outcome.entryTouched).toBe(true);
  });
});

describe("CRT denetimi — şüphe 6: D/W/M yön kapısı", () => {
  const dwm = (formingHigh: number, formingLow: number) => [
    k(0, 98, 99, 97, 98),
    k(1, 96, 101, 95, 100), // C1
    k(2, 100, 101.4, 97, 99), // C2: high süpürüldü, içeride kapandı → short
    k(3, 99, formingHigh, formingLow, (formingHigh + formingLow) / 2, false) // C3 (oluşuyor)
  ];

  it("DÜZELTİLDİ (B7): üst CRT'nin C3'ü hedefi (C1 low) çoktan aldıysa o zaman dilimi yön vermez", () => {
    const read = readHtfCrt(dwm(99.5, 94), "1d");
    expect(read.direction).toBeUndefined();
    expect(read.spent).toBe("target");
    expect(readHtfCrt(dwm(99.5, 96), "1d").direction).toBe("short"); // hedefe varmadı → hâlâ yön
  });

  it("DÜZELTİLDİ (B7): C3, C2'nin süpürdüğü ucu (101.4) aşmışsa o zaman dilimi yön vermez", () => {
    const read = readHtfCrt(dwm(102.5, 98), "1d");
    expect(read.direction).toBeUndefined();
    expect(read.spent).toBe("invalidated");
  });

  it("DÜZELTİLDİ (B7): tükenmiş üst CRT kapıyı geçirmez ve özet nedeni söyler", () => {
    const base = withHtfCrts(createStructureContext(), { daily: "short" });
    const daily = base.timeframes.daily;
    const spent = { ...base, timeframes: { ...base.timeframes, daily: daily.map((candle, index) => index === daily.length - 1 ? { ...candle, low: 93 } : candle) } };
    const read = evaluateCrtHtfAlignment(spent, "4h", "short");
    expect(read.aligned).toBe(false);
    expect(read.summary).toContain("hedefi aldı");
  });

  it("DOĞRULANDI: 1W setup'ın yönü yalnız aylık CRT'den gelir", () => {
    const context = withHtfCrts(createStructureContext(), { daily: "short", weekly: "short" });
    const read = evaluateCrtHtfAlignment(context, "1w", "short");
    expect(read.required).toEqual(["1M"]);
    expect(read.aligned).toBe(false); // günlük ve haftalık short olsa da aylık CRT yok → blocker
  });
});

describe("CRT denetimi — şüphe 7 (B10): hedef yedeği — yedek silindi, READY hedefi değişmedi", () => {
  it("ÇÜRÜTÜLDÜ (READY için): giriş her zaman range içinde, hedef her zaman C1'in karşı ucu", () => {
    const { signal } = scanShort();
    expect(signal.plan.targets[1]).toBeCloseTo(signal.crtAnchor!.rangeLow, 9);
  });

  it("ÇÜRÜTÜLDÜ (READY için): fikstür sinyalinde de hedef = range low", async () => {
    const signal = await createCrtSignal();
    expect(signal.stage).toBe("ready");
    expect(signal.plan.targets[1]).toBeCloseTo(signal.crtAnchor!.rangeLow, 9);
  });
});

describe("CRT denetimi — şüphe 8: skor/grade", () => {
  const base = {
    manipulation: true, choch: true, rr: 1.2, minimumRR: 1,
    htfAlignment: { aligned: true, fullyAligned: false }, smtAligned: false,
    locationTier: "fvg" as const, referenceCandleScore: 0, displacementStrength: "none" as const,
    shiftFvgOrRetest: false, rangeRespect: false, pdAligned: true
  };

  it("KISMEN: READY olabilen en zayıf setup 75 (B), en güçlüsü 100 (A+); kalite payı en fazla 31, yorumdaki 38 değil", () => {
    // READY için zorunlu: manipulation + ChoCH + RR + HTF aligned + key level (FVG en az) + PD.
    expect(scoreCrtSetup(base)).toBe(75);
    expect(scoreCrtSetup({
      ...base,
      htfAlignment: { aligned: true, fullyAligned: true }, smtAligned: true, locationTier: "weekly",
      referenceCandleScore: 100, displacementStrength: "strong", shiftFvgOrRetest: true, rangeRespect: true
    })).toBe(100);
  });
});

const RUN_TO_DOL: Array<[number, number, number, number]> = [
  [99.7, 99.8, 99.0, 99.1], [99.1, 99.2, 97.5, 97.6], [97.6, 97.7, 96.0, 96.1], [96.1, 96.2, 94.8, 95.0]
];

describe("CRT denetimi — B1: replay ölçümü (düzeltildi)", () => {
  it("DÜZELTİLDİ: READY'nin dolumu sinyalin kendi retest mumundan gelir; girişe dönmeden DOL'a giden işlem replay'de de tp2", () => {
    const atFill = scanShort({ after: [] }).signal;
    expect(atFill.stage).toBe("ready");
    expect(atFill.outcome.status).toBe("open");
    const future = scanShort({ after: RUN_TO_DOL }).context.timeframes.m15.slice(-RUN_TO_DOL.length);
    expect(Math.min(...future.map((candle) => candle.low))).toBeLessThanOrEqual(atFill.plan.targets[1]);
    expect(future.every((candle) => candle.high < atFill.plan.entry)).toBe(true);
    const replay = __runtimeReplayInternals.evaluateForwardOutcome(atFill, future);
    expect(replay.status).toBe("tp2");
    expect(replay.rMultiple).toBeGreaterThan(0);
  });
});

describe("CRT denetimi — B3: geçmiş yeniden yazılmıyor (düzeltildi)", () => {
  it("DÜZELTİLDİ: dolmuş ve DOL'a gitmiş işlem sonraki taramada aynı giriş ve tp2 ile kalır, 'tüketildi' olmaz", () => {
    const early = scanShort({ after: [] }).signal;
    const later = scanShort({ after: RUN_TO_DOL }).signal;
    expect(later.plan.entry).toBeCloseTo(early.plan.entry, 9);
    expect(later.plan.entryStatus).toBe("confirmed");
    expect(later.outcome.status).toBe("tp2");
    expect(later.governance.blockers.join(" ")).not.toContain("tüketildi");
  });
});

describe("huni scripti kapı sınıflandırması (scripts/crtFunnelGates.ts)", () => {
  it("ChoCH teşhisi: yalnız sweep sonrası pivotu kıran displacement → 'referans var, kırılmadı'", () => {
    const signal = scanShort({ breakSwing: false }).signal;
    expect(gateFlags(signal).choch).toBe(false);
    expect(chochFailureReason(signal)).toBe("not-broken");
  });

  it("READY setup tüm kapılardan geçer", () => {
    const flags = gateFlags(scanShort().signal);
    expect(depth(flags)).toBe(DEPTH_GATES.length);
  });

  it("üstte aktif D/W/M CRT yoksa setup D/W/M kapısında takılır", () => {
    const signal = scanShort({ daily: "none" }).signal;
    const flags = gateFlags(signal);
    expect(signal.stage).not.toBe("ready");
    expect(flags.entry).toBe(true);
    expect(flags.htf).toBe(false);
    expect(DEPTH_GATES[depth(flags)]).toBe("htf"); // günlük C1 high (1.01) hâlâ key level
  });
});

describe("önceden yazılmış ChoCH karar kuralı ve birikimli arşiv (scripts/crtFunnelGates.ts)", () => {
  const run = (variant: string, shift: number, ready: number, totalR: number): FunnelSummary => ({ variant, shift, setups: 100, choch: 10, ready, filled: ready, totalR });

  it("V1 ≥ 5 READY ve ≥ 0R ise V1 seçilir; V1 geçmezse V2'ye bakılır; ikisi de geçmezse değişiklik yok", () => {
    const v1Pass = variantStats([run("V1", 0, 6, 1), run("V1", 1, 5, -0.5), run("V2", 0, 9, 3)]);
    expect(decideChochDefault(v1Pass).branch).toBe("V1");
    const v2Pass = variantStats([run("V1", 0, 6, -2), run("V1", 1, 6, -1), run("V2", 0, 5, 0), run("V2", 1, 5, 0)]);
    expect(decideChochDefault(v2Pass).branch).toBe("V2");
    const none = variantStats([run("V1", 0, 4, 5), run("V2", 0, 9, -0.1)]);
    expect(decideChochDefault(none).branch).toBe("none");
  });

  it("ortalama kayma koşularının ortalamasıdır; min–max korunur", () => {
    const [stats] = variantStats([run("V1", 0, 4, 2), run("V1", 1, 6, -1), run("V1", 2, 5, 0), run("V1", 3, 5, 3)]);
    expect(stats.readyMean).toBe(5);
    expect(stats.readyMin).toBe(4);
    expect(stats.readyMax).toBe(6);
    expect(stats.rMean).toBe(1);
  });

  it("arşiv: aynı setup iki kez sayılmaz; açık kalan sonradan sonuçlanınca güncellenir, sonuçlanmış olan değişmez", () => {
    const record = (key: string, status: ArchivedReady["status"], r: number): ArchivedReady =>
      ({ key, variant: "V3", symbol: "EURUSD", rangeTf: "4h", direction: "short", firstSeen: 1, status, r, tags: {} });
    let archive = mergeReadyArchive([], [record("a", "open", 0.4), record("b", "tp2", 2.1)]);
    archive = mergeReadyArchive(archive, [record("a", "stopped", -1), record("b", "stopped", -1), record("c", "breakeven", 0)]);
    expect(archive.map((item) => [item.key, item.status, item.r])).toEqual([["a", "stopped", -1], ["b", "tp2", 2.1], ["c", "breakeven", 0]]);
  });

  it("counts a Romeo T1 win (tp1) as resolved; only open / not-filled are pending", () => {
    const record = (status: ArchivedReady["status"]): ArchivedReady =>
      ({ key: status, variant: "V3", symbol: "EURUSD", rangeTf: "4h", direction: "short", firstSeen: 1, status, r: 0, tags: {} });
    expect((["tp1", "tp2", "breakeven", "stopped"] as const).every((status) => isResolvedReady(record(status)))).toBe(true);
    expect(isResolvedReady(record("open"))).toBe(false);
    expect(isResolvedReady(record("not-filled"))).toBe(false);
  });
});
