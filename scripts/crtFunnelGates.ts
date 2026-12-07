import type { TradingSignal } from "../src/lib/ict/types";

// Huni kapıları (scripts/crt-funnel.ts): sinyalin kendi alanlarından ve blocker metinlerinden
// okunur — motor değişmez. Ayrı dosya: testler node tiplerine dokunmadan sınıflandırmayı sınar.
export const GATES = ["raid", "c2Closed", "reclaim", "choch", "poi", "entry", "keyLevel", "htf", "pd", "rr", "other", "ready"] as const;
export type Gate = typeof GATES[number];
export const GATE_LABEL: Record<Gate, string> = {
  raid: "HTF raid var (yön raid'den)",
  c2Closed: "C2 range içinde kapandı",
  reclaim: "reclaim (onay TF kapanışı içeride)",
  choch: "ChoCH / shift onayı",
  poi: "POI (FVG/OB) bulundu",
  entry: "C3'te retest (entry confirmed)",
  keyLevel: "key level",
  htf: "D/W/M yön",
  pd: "CRT range PD",
  rr: "DOL net RR",
  other: "diğer blocker yok (EQ tüketildi, C3 bitti, kovalanmaz, veri)",
  ready: "READY"
};

const has = (signal: TradingSignal, pattern: RegExp) => signal.governance.blockers.some((item) => pattern.test(item));
const KNOWN_BLOCKERS = [/Manipulation yok/, /reclaim yok/, /raid yok; yön yalnızca/, /Candle 2/, /ChoCH|kapanışı bu|shift mum/, /HTF yönü/, /Key level yok/, /P\/D yanlış/, /RR yetersiz/];

export function gateFlags(signal: TradingSignal): Record<Gate, boolean> {
  const evidence = (id: string) => signal.evidence.find((item) => item.id === id)?.status;
  return {
    raid: Boolean(signal.crtAnchor?.raidActive),
    c2Closed: Boolean(signal.crtAnchor?.raidClosed),
    reclaim: !has(signal, /reclaim yok/),
    choch: evidence("choch") === "pass",
    poi: evidence("poi") === "pass",
    entry: signal.plan.entryStatus === "confirmed",
    keyLevel: !has(signal, /Key level yok/),
    htf: !has(signal, /HTF yönü/),
    pd: !has(signal, /P\/D yanlış/),
    rr: !has(signal, /RR yetersiz/),
    other: !signal.governance.blockers.some((item) => !KNOWN_BLOCKERS.some((pattern) => pattern.test(item))),
    ready: signal.stage === "ready"
  };
}

// POI is informative, not a gate; the funnel skips it when computing depth.
export const DEPTH_GATES = GATES.filter((gate) => gate !== "poi");
export function depth(flags: Record<Gate, boolean>): number {
  let reached = 0;
  for (const gate of DEPTH_GATES) {
    if (!flags[gate]) break;
    reached += 1;
  }
  return reached;
}


// Why a setup with a raid did not get its ChoCH. Read from the signal itself (evidence: the
// reference swing and the manipulation candle) and its own confirm-TF candles. It mirrors the
// engine's ChoCH rules (detectCrtChoch) APPROXIMATELY — the close-through floor uses only the
// average-range part — so it is a diagnosis for the report, never a gate.
export type ChochFailure = "no-reference" | "not-broken" | "outside-window" | "weak-break" | "stale-break" | "other";
export const CHOCH_FAILURE_LABEL: Record<ChochFailure, string> = {
  "no-reference": "referans yok (sweep öncesi iç swing bulunamadı)",
  "not-broken": "referans var, kapanışla kırılmadı",
  "outside-window": "kırıldı ama sweep'ten 12 mumdan sonra",
  "weak-break": "kırıldı ama zayıf (gövde < 0.5 veya range < 0.8 × ortalama, bağlı FVG yok)",
  "stale-break": "kırıldı ama son 16 mumdan eski",
  other: "sınıflanamadı"
};

const CHOCH_MAX_DELAY = 12;
const CHOCH_FRESHNESS = 16;

function confirmCandles(signal: TradingSignal) {
  const tf = signal.crtAnchor?.confirmTf;
  const frames = signal.context.timeframes;
  const candles = tf === "15m" ? (frames.m15.length ? frames.m15 : frames.m5)
    : tf === "1h" ? frames.h1
      : tf === "1d" ? frames.daily
        : frames.h4;
  return candles.filter((candle) => candle.closed !== false);
}

export function chochFailureReason(signal: TradingSignal, window: { maxDelay: number; freshness: number } = { maxDelay: CHOCH_MAX_DELAY, freshness: CHOCH_FRESHNESS }): ChochFailure {
  const choch = signal.evidence.find((item) => item.id === "choch");
  const manipulation = signal.evidence.find((item) => item.id === "manipulation");
  if (typeof choch?.price !== "number" || typeof choch.candleIndex !== "number") return "no-reference";
  const manipulationIndex = manipulation?.candleIndex;
  if (typeof manipulationIndex !== "number") return "other";
  const candles = confirmCandles(signal);
  const level = choch.price;
  const short = signal.direction === "short";
  const ranges = candles.slice(-20).map((candle) => candle.high - candle.low);
  const averageRange = ranges.reduce((sum, value) => sum + value, 0) / Math.max(ranges.length, 1);
  const minimumCloseThrough = averageRange * 0.03;
  const from = Math.max(manipulationIndex + 1, choch.candleIndex + 2);
  const breaks: number[] = [];
  for (let index = from; index < candles.length; index += 1) {
    const candle = candles[index];
    const directional = short ? candle.close < candle.open : candle.close > candle.open;
    const through = short ? level - candle.close : candle.close - level;
    if (directional && through >= minimumCloseThrough) breaks.push(index);
  }
  if (!breaks.length) return "not-broken";
  const first = breaks[0];
  if (first > manipulationIndex + window.maxDelay) return "outside-window";
  if (first < candles.length - window.freshness) return "stale-break";
  const candle = candles[first];
  const range = Math.max(candle.high - candle.low, 0.000001);
  const strong = Math.abs(candle.close - candle.open) / range >= 0.5 && range / Math.max(averageRange, 0.000001) >= 0.8;
  return strong ? "other" : "weak-break";
}

// Cumulative READY archive (owner decision: grow the sample beyond Yahoo's ~60-day 15m window).
// One record per setup per variant; an unresolved record ("open" / "not-filled") is updated when a
// later run sees it resolve, a resolved one is never rewritten.
export type ArchivedReady = {
  key: string;
  variant: string;
  symbol: string;
  rangeTf: string;
  direction: string;
  firstSeen: number;
  status: "tp1" | "tp2" | "breakeven" | "stopped" | "open" | "not-filled";
  r: number;
  tags: Record<string, string>;
};

// Resolved = everything but "open" / "not-filled". Under the Romeo T1/T2 exit (2026-12-07) "tp1" is a
// resolved winner (T1 at EQ, rest closed at BE); a hand-written status list missed it and showed only
// tp2 + stops in the archive.
export function isResolvedReady(record: Pick<ArchivedReady, "status">): boolean {
  return record.status !== "open" && record.status !== "not-filled";
}

export function mergeReadyArchive(existing: ArchivedReady[], incoming: ArchivedReady[]): ArchivedReady[] {
  const byKey = new Map(existing.map((record) => [record.key, record]));
  for (const record of incoming) {
    const previous = byKey.get(record.key);
    if (!previous) {
      byKey.set(record.key, record);
    } else if (previous.status === "open" || previous.status === "not-filled") {
      byKey.set(record.key, { ...previous, status: record.status, r: record.r });
    }
  }
  return [...byKey.values()].sort((a, b) => a.firstSeen - b.firstSeen);
}

// Pre-registered decision rule (owner decision, written BEFORE the measurement, 2026-11-14).
// Measure = live rule from the fill, averaged over scan-grid shifts 0..3.
export type FunnelSummary = { variant: string; shift: number; setups: number; choch: number; ready: number; filled: number; totalR: number; totalREqPartial?: number; totalREqFull?: number; totalRDolBe?: number };
export type VariantStats = { variant: string; runs: number; readyMean: number; readyMin: number; readyMax: number; rMean: number; rMin: number; rMax: number; chochMean: number; eqPartialMean?: number; eqFullMean?: number; dolBeMean?: number };

export function variantStats(rows: FunnelSummary[]): VariantStats[] {
  const variants = Array.from(new Set(rows.map((row) => row.variant)));
  return variants.map((variant) => {
    const runs = rows.filter((row) => row.variant === variant);
    const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / Math.max(values.length, 1);
    return {
      variant,
      runs: runs.length,
      readyMean: mean(runs.map((row) => row.ready)),
      readyMin: Math.min(...runs.map((row) => row.ready)),
      readyMax: Math.max(...runs.map((row) => row.ready)),
      rMean: mean(runs.map((row) => row.totalR)),
      rMin: Math.min(...runs.map((row) => row.totalR)),
      rMax: Math.max(...runs.map((row) => row.totalR)),
      chochMean: mean(runs.map((row) => row.choch)),
      ...(runs.every((row) => typeof row.totalREqPartial === "number") ? { eqPartialMean: mean(runs.map((row) => row.totalREqPartial!)), eqFullMean: mean(runs.map((row) => row.totalREqFull ?? 0)) } : {}),
      ...(runs.every((row) => typeof row.totalRDolBe === "number") ? { dolBeMean: mean(runs.map((row) => row.totalRDolBe!)) } : {})
    };
  });
}

export type ChochDecision = { branch: "V1" | "V2" | "none"; reason: string };

export function decideChochDefault(stats: VariantStats[]): ChochDecision {
  const passes = (name: string) => {
    const item = stats.find((row) => row.variant === name);
    return Boolean(item && item.readyMean >= 5 && item.rMean >= 0);
  };
  const describe = (name: string) => {
    const item = stats.find((row) => row.variant === name);
    return item ? `${name}: ortalama READY ${item.readyMean.toFixed(2)}, ortalama toplam ${item.rMean.toFixed(2)}R` : `${name}: ölçülmedi`;
  };
  if (passes("V1")) return { branch: "V1", reason: `${describe("V1")} (≥ 5 READY ve ≥ 0R) → varsayılan chochReference = post-sweep-first-break.` };
  if (passes("V2")) return { branch: "V2", reason: `${describe("V1")} eşiği geçmedi; ${describe("V2")} (≥ 5 READY ve ≥ 0R) → varsayılan chochWindow = wide.` };
  return { branch: "none", reason: `Hiçbir varyant eşiği geçmedi (≥ 5 READY ve ≥ 0R). ${describe("V1")}; ${describe("V2")}. Varsayılanlar değişmez.` };
}

// PRE-REGISTERED 2026-11-28 (before any V4/V5/V6 result was read): Romeo / CRT Secrets.
// V6 = Romeo's own confirmation (Model #1 or True MSS, first break) + close confirmation,
// V5 = True MSS only + close, V4 = current ChoCH + close. Faithfulness first, in that order: the
// first variant that keeps the system trading (mean READY >= 5 and mean total R >= 0) becomes the
// default; none → no change.
export function decideEntryConfirm(stats: VariantStats[]): { branch: "V4" | "V5" | "V6" | "none"; reason: string } {
  const item = (name: string) => stats.find((row) => row.variant === name);
  const passes = (name: string) => { const row = item(name); return Boolean(row && row.readyMean >= 5 && row.rMean >= 0); };
  const describe = (name: string) => { const row = item(name); return row ? `${name}: ortalama READY ${row.readyMean.toFixed(2)}, ortalama toplam ${row.rMean.toFixed(2)}R` : `${name}: ölçülmedi`; };
  if (passes("V6")) return { branch: "V6", reason: `${describe("V6")} → varsayılan chochReference = romeo (Model #1 / True MSS) + entryConfirm = close.` };
  if (passes("V5")) return { branch: "V5", reason: `${describe("V5")} → varsayılan chochReference = pre-sweep + entryConfirm = close (katı Romeo).` };
  if (passes("V4")) return { branch: "V4", reason: `${describe("V5")} eşiği geçmedi; ${describe("V4")} → varsayılan entryConfirm = close.` };
  return { branch: "none", reason: `Eşiği geçen yok (≥ 5 READY ve ≥ 0R). ${describe("V4")}; ${describe("V5")}; ${describe("V6")}. Varsayılan değişmez.` };
}

// PRE-REGISTERED 2026-11-28 (before any V8/V9 result): the last two Romeo deviations.
// V9 = keyLevel "swing" (Romeo: key level = HTF swing high/low) → default if mean READY >= 5 and
//      mean total R >= 0 (faithfulness threshold, as before).
// V8 = htfDirection "trend" (Romeo: HTF trend direction; the owner's explicit rule is the D/W/M
//      CRT) → default only if mean READY >= 5 AND mean total R >= the current default's (V3), so it
//      never replaces the owner's rule with something worse. Evaluated independently.
export function decideHtfAndKeyLevel(stats: VariantStats[]): { keyLevel: boolean; htfTrend: boolean; reason: string } {
  const item = (name: string) => stats.find((row) => row.variant === name);
  const v3 = item("V3");
  const v8 = item("V8");
  const v9 = item("V9");
  const keyLevel = Boolean(v9 && v9.readyMean >= 5 && v9.rMean >= 0);
  const htfTrend = Boolean(v8 && v3 && v8.readyMean >= 5 && v8.rMean >= v3.rMean);
  const describe = (name: string, row?: VariantStats) => row ? `${name}: ortalama READY ${row.readyMean.toFixed(2)}, ortalama toplam ${row.rMean.toFixed(2)}R` : `${name}: ölçülmedi`;
  return {
    keyLevel,
    htfTrend,
    reason: `${describe("V9", v9)} → key level swing ${keyLevel ? "VARSAYILAN" : "değişmez"}; ${describe("V8", v8)} vs ${describe("V3", v3)} → HTF trend ${htfTrend ? "VARSAYILAN" : "değişmez"}.`
  };
}

// APPLIED 2026-12-03 (run 47213203075: V10 21.25 READY / +9.80R → default). PRE-REGISTERED 2026-12-03 (before any V10 result was read): True MSS, full CRT Secrets sequence.
// V10 = HEAD + mssReference "sequence" (Romeo's confirmation set keeps Model #1; only the True MSS
// leg uses High -> Low -> Higher High -> Low break). Faithfulness threshold as for V6/V9: default if
// mean READY >= 5 and mean total R >= 0. V11 (pre-sweep + sequence, True MSS alone) is information
// only.
export function decideMssSequence(stats: VariantStats[]): { adopt: boolean; reason: string } {
  const v10 = stats.find((row) => row.variant === "V10");
  const adopt = Boolean(v10 && v10.readyMean >= 5 && v10.rMean >= 0);
  const text = v10 ? `V10: ortalama READY ${v10.readyMean.toFixed(2)}, ortalama toplam ${v10.rMean.toFixed(2)}R` : "V10: ölçülmedi";
  return { adopt, reason: `${text} → mssReference = sequence ${adopt ? "VARSAYILAN" : "değişmez"} (≥ 5 READY ve ≥ 0R).` };
}

// APPLIED 2026-12-06 (run 47697619843: Entry A default; half at EQ 0/4 shifts → no change). PRE-REGISTERED 2026-12-06 (before any V12 or exit-comparison result was read): Romeo's last two
// rules. (1) Entry A — V12 = HEAD + entryModel "model1-close" (a Model #1 confirmation closing
// inside Candle 3 is the entry, no retest). Source rule, same faithfulness threshold as V6/V9/V10:
// default if mean READY >= 5 and mean total R >= 0. (2) T1 at EQ — both "BE only" (live) and "half
// at EQ + BE, rest to DOL" are readings of the source ("take profit and/or stop to BE"), so the data
// picks between them on the entry chosen in (1): eq-partial becomes the default only if its mean
// total R beats dol-be AND it beats dol-be in at least 3 of the 4 scan shifts. EQ-full is shown,
// never adopted (the source's T2 is the opposite extreme).
export function decideRomeoEntryAndExit(rows: FunnelSummary[]): { entryA: boolean; eqPartial: boolean; reason: string } {
  const stats = variantStats(rows);
  const v12 = stats.find((row) => row.variant === "V12");
  const entryA = Boolean(v12 && v12.readyMean >= 5 && v12.rMean >= 0);
  const base = entryA ? "V12" : "V3";
  const runs = rows.filter((row) => row.variant === base && typeof row.totalREqPartial === "number");
  const wins = runs.filter((row) => row.totalREqPartial! > row.totalR).length;
  const meanBe = runs.reduce((sum, row) => sum + row.totalR, 0) / Math.max(runs.length, 1);
  const meanPartial = runs.reduce((sum, row) => sum + row.totalREqPartial!, 0) / Math.max(runs.length, 1);
  const eqPartial = runs.length === 4 && meanPartial > meanBe && wins >= 3;
  const entryText = v12 ? `V12 (Giriş A): ortalama READY ${v12.readyMean.toFixed(2)}, ortalama toplam ${v12.rMean.toFixed(2)}R → Giriş A ${entryA ? "VARSAYILAN" : "değişmez"}` : "V12 ölçülmedi";
  return {
    entryA,
    eqPartial,
    reason: `${entryText}. Çıkış (${base} girişleriyle): DOL+BE ort. ${meanBe.toFixed(2)}R, EQ'da yarım + BE ort. ${meanPartial.toFixed(2)}R, yarım ${wins}/${runs.length} kaymada önde → EQ'da yarım kâr ${eqPartial ? "VARSAYILAN" : "değişmez"}.`
  };
}

// APPLIED 2026-12-06 (run 47701833206: V13 11.25 READY / −4.81R → rejected). PRE-REGISTERED 2026-12-06 (before any V13 result was read): Romeo's Model #1 needs a THICK candle
// (the XRP short of 2026-12-06 was "confirmed" by a 1-pip close below a doji's body). V13 = HEAD +
// model1Candle "thick" (sweep candle drives into the level, body >= 50% of range, range >= average).
// Source rule → same faithfulness threshold: default if mean READY >= 5 and mean total R >= 0.
export function decideModel1Thick(stats: VariantStats[]): { adopt: boolean; reason: string } {
  const v13 = stats.find((row) => row.variant === "V13");
  const adopt = Boolean(v13 && v13.readyMean >= 5 && v13.rMean >= 0);
  const text = v13 ? `V13 (kalın mumlu Model #1): ortalama READY ${v13.readyMean.toFixed(2)}, ortalama toplam ${v13.rMean.toFixed(2)}R` : "V13 ölçülmedi";
  return { adopt, reason: `${text} → model1Candle = thick ${adopt ? "VARSAYILAN" : "değişmez"} (≥ 5 READY ve ≥ 0R).` };
}
