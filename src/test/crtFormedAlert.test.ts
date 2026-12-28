import { describe, expect, it } from "vitest";
import { crtStrategy } from "../lib/strategies/crt/crt.strategy";
import { buildTelegramCrtAlertPayload } from "../lib/telegram/alertPayload";
import { telegramCaption } from "../../server/telegram";
import { createCrtShortContext } from "./strategyFixtures";
import type { TradingSignal } from "../lib/ict/types";

// Owner, 2026-12-10: "key level'da CRT varsa haber ver" — a heads-up when Candle 3 starts.
const shortSignal = () => crtStrategy.scan({ context: createCrtShortContext(), settings: { ...crtStrategy.defaultSettings } }).signals
  .find((signal) => signal.crtAnchor?.rangeTf === "4h" && signal.direction === "short")!;

const unfilled = (signal: TradingSignal): TradingSignal => ({ ...signal, outcome: { ...signal.outcome, status: "not-triggered", entryTouched: false } });

describe("CRT formed heads-up", () => {
  it("the 4H short CRT at a key level with the HTF direction is flagged as formed", () => {
    const signal = shortSignal();
    expect(signal.crtAnchor?.crtFormed).toBe(true);
    expect(typeof signal.crtAnchor?.candle3Start).toBe("number");
  });

  it("builds one heads-up per CRT cycle, separate from the READY key", () => {
    const payload = buildTelegramCrtAlertPayload(unfilled(shortSignal()))!;
    expect(payload.alertKind).toBe("crt");
    expect(payload.stage).toBe("watch"); // a heads-up is not a trade: the site must not say "işlem alınabilir"
    expect(payload.dedupeKey?.startsWith("crt|ready-alert-v")).toBe(true);
    const caption = telegramCaption(payload as never);
    expect(caption).toContain("CRT OLUŞTU");
    expect(caption).toContain("Henüz işlem değil");
  });

  it("no heads-up once the entry filled (the READY alert already covered the cycle)", () => {
    const signal = shortSignal();
    expect(signal.outcome.entryTouched).toBe(true);
    expect(buildTelegramCrtAlertPayload(signal)).toBeUndefined();
  });

  it("still goes out when price only touched an unconfirmed level (ETHUSD/NAS100 1W, 28 Dec 2026)", () => {
    const signal = shortSignal();
    const pending: TradingSignal = { ...signal, stage: "watch", plan: { ...signal.plan, entryStatus: "pending" } };
    expect(buildTelegramCrtAlertPayload(pending)?.alertKind).toBe("crt");
    expect(buildTelegramCrtAlertPayload({ ...pending, stage: "missed" })).toBeUndefined();
  });

  it("no heads-up when the CRT is not formed", () => {
    const signal = shortSignal();
    expect(buildTelegramCrtAlertPayload({ ...signal, crtAnchor: { ...signal.crtAnchor!, crtFormed: false } })).toBeUndefined();
  });
});
