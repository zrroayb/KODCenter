import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createAlertStore } from "../../server/alertGate";
import { telegramCaption } from "../../server/telegram";
import { healthLine, missedAlerts, scoreAlert } from "../../scripts/alert-ledger";
import { readyTelegramDedupeKey } from "../lib/telegram/alertPayload";
import type { Candle, TradingSignal } from "../lib/ict/types";

// Alert ledger + /10 rating + entry type in the message (2026-12-07).
const M15 = 15 * 60 * 1000;
const t0 = Date.UTC(2026, 11, 7, 10);
const bar = (i: number, high: number, low: number, close = (high + low) / 2): Candle =>
  ({ time: t0 + i * M15, open: close, high, low, close, volume: 1, closed: true });
const shortAlert = { dedupeKey: "k", symbol: "XRPUSD", direction: "short", sentAt: t0 + 60_000, entry: 100, stopLoss: 102, targets: [98, 94], rr: 3 };

describe("alert ledger scoring (live exit rule)", () => {
  it("DOL reached = full DOL R", () => {
    const result = scoreAlert(shortAlert, [bar(0, 100.5, 99), bar(1, 99.5, 97.5), bar(2, 98, 93.8)]);
    expect(result.status).toBe("tp2");
    expect(result.r).toBe(3);
  });
  it("EQ printed then back to entry = 0R", () => {
    expect(scoreAlert(shortAlert, [bar(0, 100.5, 97.9), bar(1, 100.2, 99)]).status).toBe("breakeven");
  });
  it("stop before EQ = −1R; stop and target in one candle counts as stop", () => {
    expect(scoreAlert(shortAlert, [bar(0, 102.1, 99.5)]).r).toBe(-1);
    expect(scoreAlert(shortAlert, [bar(0, 102.1, 93)]).status).toBe("stopped");
  });
  it("no result yet = open, marked to the last close", () => {
    const result = scoreAlert(shortAlert, [bar(0, 100.5, 99.4, 99)]);
    expect(result.status).toBe("open");
    expect(result.r).toBeCloseTo(0.5, 6);
  });
});

describe("alert ledger scoring (Romeo T1 alerts, exitModel eq-partial-be, 2026-12-07)", () => {
  const halfAlert = { ...shortAlert, exitModel: "eq-partial-be" as const };
  it("EQ then back to entry = half of the EQ R (T1 taken, rest at BE)", () => {
    const result = scoreAlert(halfAlert, [bar(0, 100.5, 97.9), bar(1, 100.2, 99)]);
    expect(result.status).toBe("tp1");
    expect(result.r).toBeCloseTo(0.5, 6);
  });
  it("DOL = half the EQ R + half the DOL R", () => {
    const result = scoreAlert(halfAlert, [bar(0, 100.5, 99), bar(1, 99.5, 97.5), bar(2, 98, 93.8)]);
    expect(result.status).toBe("tp2");
    expect(result.r).toBeCloseTo(0.5 * 1 + 0.5 * 3, 6);
  });
  it("stop before EQ is still −1R", () => {
    expect(scoreAlert(halfAlert, [bar(0, 102.1, 99.5)]).r).toBe(-1);
  });
});

describe("alert ledger scoring (exitModel eq-partial, no break-even, 2026-12-16)", () => {
  const noBeAlert = { ...shortAlert, exitModel: "eq-partial" as const };
  it("EQ then back to entry is not an exit; EQ then stop = half EQ R − 0.5", () => {
    expect(scoreAlert(noBeAlert, [bar(0, 100.5, 97.9), bar(1, 100.2, 99)]).status).toBe("open");
    const result = scoreAlert(noBeAlert, [bar(0, 100.5, 97.9), bar(1, 100.2, 99), bar(2, 102.1, 100)]);
    expect(result.status).toBe("tp1");
    expect(result.r).toBeCloseTo(0.5 * 1 - 0.5, 6);
  });
});

describe("server keeps the full 7-day history for the ledger", () => {
  it("history() returns sent records older than the 24h UI window", () => {
    const store = createAlertStore(join(mkdtempSync(join(tmpdir(), "ledger-")), "log.json"));
    store.claim("old", 1_000);
    store.markSent("old", { dedupeKey: "old" }, 1_000);
    const twoDays = 1_000 + 2 * 24 * 60 * 60 * 1000;
    expect(store.recent(twoDays)).toHaveLength(0);
    expect(store.history(twoDays)).toHaveLength(1);
  });
});

describe("Telegram message: rating out of 10 and entry type", () => {
  it("shows Puan x/10 and Giriş A/B", () => {
    const caption = telegramCaption({ symbol: "XRPUSD", direction: "short", grade: "A", score: 84, rr: 1.88, strategyId: "crt", entry: 1, stopLoss: 1.1, targets: [0.9, 0.8], entryType: "B" } as never);
    expect(caption).toContain("Puan <b>8.4/10</b>");
    expect(caption).toContain("Giriş B");
    // Romeo T1/T2 (2026-12-07): half at EQ + stop BE, rest at DOL.
    expect(caption).toContain("T1 EQ");
    expect(caption).toContain("%50 kâr al");
    expect(caption).toContain("T2 DOL");
  });
});

describe("alert ledger server health line", () => {
  const now = Date.parse("2026-12-07T20:00:00Z");
  it("says the scan runs and when it last ran", () => {
    const line = healthLine({ uptimeSec: 3600, scan: { enabled: true, lastRunAt: "2026-12-07T19:57:00Z", lastExit: 0, intervalMin: 5, lastResult: "READY 0" }, config: { scanToken: true, telegramBot: true } }, now);
    expect(line).toContain("tarama açık, son koşu 3 dk önce (çıkış 0)");
    expect(line).toContain("ayarlar tam");
    expect(line).not.toContain("HATA");
  });
  it("turns the scan's JSON result into words", () => {
    const line = healthLine({ scan: { enabled: true, lastRunAt: "2026-12-07T19:57:00Z", lastExit: 0, lastResult: JSON.stringify({ status: "ok", markets: 12, ready: 0, watch: 8, exitWarnings: 0, errors: [], alerts: [] }) } }, now);
    expect(line).toContain("12 piyasa · READY 0 · WATCH 8 · çıkış uyarısı 0 · bu taramada gönderilen 0 · hata yok");
  });
  it("reads a JSON result the server cut at 300 characters and ignores optional settings", () => {
    const cut = '{"status":"ok","scannedAt":1796743732087,"markets":12,"ready":3,"calendarEvents":0,"exitWarnings":0,"watch":10,"errors":[],"alerts":[{"symbol":"GBPUSD","status":"already-sent","httpStatus":200},{"symb';
    const line = healthLine({ scan: { enabled: true, lastRunAt: "2026-12-07T19:57:00Z", lastExit: 0, lastResult: cut }, config: { scanToken: true, gemini: true, ai: false, externalUrl: true } }, now);
    expect(line).toContain("12 piyasa · READY 3 · WATCH 10");
    expect(line).toContain("ayarlar tam");
  });
  it("flags a stopped, failing or late scan and missing settings", () => {
    expect(healthLine({ scan: { enabled: false, disabledReason: "SCAN_TOKEN missing on the server" }, config: { scanToken: false } }, now))
      .toContain("tarama KAPALI (SCAN_TOKEN missing on the server)");
    expect(healthLine({ scan: { enabled: true, lastRunAt: "2026-12-07T19:00:00Z", lastExit: 1, intervalMin: 5 }, config: { telegramChat: false } }, now))
      .toMatch(/HATA — GECİKMİŞ · .*eksik ayar: telegramChat/);
    expect(healthLine(undefined, now)).toContain("okunamadı");
  });
});

describe("missed-alert check", () => {
  const now = Date.parse("2026-12-07T21:00:00Z");
  const signal = (symbol: string, rangeTf: string, stage = "ready") => ({
    symbol, direction: "short", stage, strategyId: "crt",
    crtAnchor: { rangeTf, confirmTf: "4h", rangeHigh: 27137, rangeLow: 25027.5 },
    plan: { entry: 26887 }
  }) as unknown as TradingSignal;
  it("lists an alertable READY whose key is not in the ledger, once", () => {
    const nas = signal("NAS100", "1w");
    const sent = signal("XAUUSD", "1d");
    const readys = [
      { signal: nas, time: Date.parse("2026-12-07T02:00:00Z") },
      { signal: nas, time: Date.parse("2026-12-07T02:15:00Z") },
      { signal: sent, time: Date.parse("2026-12-07T03:00:00Z") },
      { signal: signal("BNBUSD", "4h"), time: Date.parse("2026-12-07T03:00:00Z") },
      { signal: signal("EURUSD", "1d"), time: now - 10 * 60000 },
      { signal: signal("GBPUSD", "1d", "watch"), time: Date.parse("2026-12-07T03:00:00Z") }
    ];
    const missed = missedAlerts(readys, new Set([readyTelegramDedupeKey(sent)]), now);
    expect(missed.map((item) => [item.symbol, item.rangeTf, item.firstReady])).toEqual([["NAS100", "1w", Date.parse("2026-12-07T02:00:00Z")]]);
  });
});
