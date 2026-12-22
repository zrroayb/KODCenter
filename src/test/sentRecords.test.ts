import { describe, expect, it } from "vitest";
import { isDuplicateSend } from "../../scripts/alert-ledger";
import { readyTelegramDedupeKey } from "../lib/telegram/alertPayload";
import { mergeSentRecords, readyWasSent } from "../lib/telegram/sentAlertState";
import { createCrtSignal } from "./strategyFixtures";

describe("sent READY records (2026-12-21)", () => {
  it("exit warnings only follow a READY Telegram got", async () => {
    const signal = await createCrtSignal();
    expect(readyWasSent({}, signal)).toBe(false);
    expect(readyWasSent({ [`crt|${readyTelegramDedupeKey(signal)}`]: 1 }, signal)).toBe(false);
    expect(readyWasSent({ [readyTelegramDedupeKey(signal)]: 1 }, signal)).toBe(true);
  });
  it("server alerts missing from the ledger are added once", () => {
    const merged = mergeSentRecords([{ dedupeKey: "a", result: 1 }], [{ dedupeKey: "a" }, { dedupeKey: "b" }, null]);
    expect(merged).toEqual([{ dedupeKey: "a", result: 1 }, { dedupeKey: "b" }]);
  });
  it("one CRT sent twice under the old key is one trade", () => {
    const base = { symbol: "SOLUSD", direction: "short", rangeTf: "1d", entry: 1, stopLoss: 2, targets: [0], rr: 1 };
    const first = { ...base, dedupeKey: "ready-alert-v5|x|1", sentAt: 0 };
    const second = { ...base, dedupeKey: "ready-alert-v5|x|2", sentAt: 2 * 3600e3 };
    const later = { ...base, dedupeKey: "ready-alert-v6|x|3", sentAt: 3 * 3600e3 };
    expect([first, second, later].map((row) => isDuplicateSend(row, [first, second, later]))).toEqual([false, true, false]);
  });
});
