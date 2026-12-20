import { beforeAll, describe, expect, it } from "vitest";
import { buildTelegramManageAlertPayload, manageStepFor, readyTelegramDedupeKey } from "../lib/telegram/alertPayload";
import { telegramCaption } from "../../server/telegram";
import type { TradingSignal } from "../lib/ict/types";
import { createCrtSignal } from "./strategyFixtures";

// Owner, 2026-12-20: "Telegram'dan kâr al, şunu yap demiyorsun" — T1 / T2 / stop messages.
let base: TradingSignal;
function withOutcome(status: TradingSignal["outcome"]["status"], t1Taken = false): TradingSignal {
  const signal = base;
  return { ...signal, outcome: { ...signal.outcome, status, entryTouched: true, t1Taken } };
}

describe("Telegram trade management", () => {
  beforeAll(async () => { base = await createCrtSignal(); });

  it("maps the live outcome to the step the owner must take", () => {
    expect(manageStepFor(withOutcome("open"))).toBeUndefined();
    expect(manageStepFor(withOutcome("open", true))).toBe("t1");
    expect(manageStepFor(withOutcome("tp2", true))).toBe("t2");
    expect(manageStepFor(withOutcome("tp1", true))).toBe("rest-stop");
    expect(manageStepFor(withOutcome("stopped"))).toBe("stop");
    const notFilled = base;
    expect(manageStepFor({ ...notFilled, outcome: { ...notFilled.outcome, entryTouched: false } })).toBeUndefined();
  });

  it("one T1 message and one closing message per trade, keyed on the READY alert", () => {
    const t1 = buildTelegramManageAlertPayload(withOutcome("open", true))!;
    const close = buildTelegramManageAlertPayload(withOutcome("tp2", true))!;
    const stop = buildTelegramManageAlertPayload(withOutcome("stopped"))!;
    const readyKey = readyTelegramDedupeKey(withOutcome("open"));
    expect(t1.dedupeKey).toBe(`manage-t1|${readyKey}`);
    expect(close.dedupeKey).toBe(`manage-close|${readyKey}`);
    expect(stop.dedupeKey).toBe(close.dedupeKey);
    expect(stop.realizedR).toBe(-1);
    expect(close.realizedR).toBeGreaterThan(t1.realizedR!);
  });

  it("tells the owner what to do, never that it traded", () => {
    const t1 = telegramCaption(buildTelegramManageAlertPayload(withOutcome("open", true))!);
    expect(t1).toContain("%50 KÂR AL");
    expect(t1).toContain("stop'u yerinde");
    expect(telegramCaption(buildTelegramManageAlertPayload(withOutcome("tp2", true))!)).toContain("KALANI KAPAT");
    expect(telegramCaption(buildTelegramManageAlertPayload(withOutcome("stopped"))!)).toContain("STOP OLDU");
    expect(t1).toContain("Otomatik işlem yok");
  });
});
