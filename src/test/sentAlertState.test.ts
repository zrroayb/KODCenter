import { lateLine } from "../../server/telegram";
import { describe, expect, it } from "vitest";
import { alertWasDelivered, parseSentAlertState, SENT_ALERT_RETENTION_MS, seedSentStateFromLedger } from "../lib/telegram/sentAlertState";

describe("scanner sent-alert memory (Render free plan forgets its log while asleep)", () => {
  it("keeps fresh keys, drops expired ones and survives bad input", () => {
    const now = 1_000_000_000_000;
    const raw = JSON.stringify({ fresh: now - 1000, old: now - SENT_ALERT_RETENTION_MS - 1, junk: "x" });
    expect(parseSentAlertState(raw, now)).toEqual({ fresh: now - 1000 });
    expect(parseSentAlertState("not json", now)).toEqual({});
    expect(parseSentAlertState(undefined, now)).toEqual({});
    expect(parseSentAlertState("[1,2]", now)).toEqual({});
  });

  it("records only alerts Telegram actually has", () => {
    expect(alertWasDelivered("sent")).toBe(true);
    expect(alertWasDelivered("duplicate")).toBe(true);
    expect(alertWasDelivered("disabled")).toBe(false);
    expect(alertWasDelivered("error")).toBe(false);
    expect(alertWasDelivered(undefined)).toBe(false);
  });
});

describe("seed sent-alert memory from the public alert ledger", () => {
  const now = Date.parse("2026-12-07T21:00:00Z");
  it("adds every recent ledger key so a restarted server does not resend it", () => {
    const state: Record<string, number> = { kept: now - 1000 };
    const added = seedSentStateFromLedger(state, [
      { dedupeKey: "ready-alert-v5|NAS100|short|1w|27137|25027.5", sentAt: now - 3600000 },
      { dedupeKey: "old", sentAt: now - SENT_ALERT_RETENTION_MS - 1 },
      { dedupeKey: "kept", sentAt: now - 5000 },
      { nothing: true }
    ], now);
    expect(added).toBe(1);
    expect(state["ready-alert-v5|NAS100|short|1w|27137|25027.5"]).toBe(now - 3600000);
    expect(state.old).toBeUndefined();
    expect(state.kept).toBe(now - 1000);
  });
  it("still knows a stop message a week later (AUDUSD, 21 Dec sent again on 28 Dec 2026)", () => {
    const state: Record<string, number> = {};
    seedSentStateFromLedger(state, [{ dedupeKey: "manage-close|x", sentAt: now - 7 * 24 * 3600000 - 1 }], now);
    expect(state["manage-close|x"]).toBeDefined();
  });
  it("ignores a ledger that is not a list", () => {
    expect(seedSentStateFromLedger({}, { alerts: [] }, now)).toBe(0);
  });
});

describe("late READY caption", () => {
  const now = Date.parse("2026-12-07T21:00:00Z");
  it("marks a READY first sent long after its fill", () => {
    expect(lateLine(Date.parse("2026-12-07T02:00:00Z"), now)[0]).toContain("<b>GEÇ ALARM</b>: giriş 2026-12-07 02:00 UTC'de doldu (19.0 sa önce)");
    expect(lateLine(now - 30 * 60000, now)).toEqual([]);
    expect(lateLine(undefined, now)).toEqual([]);
  });
});
