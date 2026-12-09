import { describe, expect, it } from "vitest";
import { mergeAlertHistory } from "../../server/telegram";
import { mergeTelegramAlertHistories, TELEGRAM_ALERT_RETENTION_MS } from "../lib/telegram/alertHistory";
import type { TelegramAlertRecord } from "../lib/telegram/alertPayload";

const day = 24 * 60 * 60 * 1000;
const base = (key: string, sentAt: number, extra: Partial<TelegramAlertRecord> = {}): TelegramAlertRecord => ({
  dedupeKey: key, signalId: key, symbol: "XAUUSD", direction: "short", grade: "A", score: 86, sentAt, createdAt: sentAt,
  entry: 3802, stopLoss: 3851, targets: [3737, 3653], rr: 2.96, reasons: [], alertKind: "ready", ...extra
});

describe("alert history keeps what the ledger wrote down", () => {
  it("a server restart (empty store) still returns the ledger's alerts, newest first, with results", () => {
    const ledger = [
      { ...base("gold-short", 1_000), result: { status: "open", r: -0.16 } },
      { ...base("gold-long", 2_000, { direction: "long" }), result: { status: "stopped", r: -1 } }
    ] as unknown as Array<Record<string, unknown>>;
    const merged = mergeAlertHistory([], ledger);
    expect(merged.map((record) => record.dedupeKey)).toEqual(["gold-long", "gold-short"]);
    expect((merged[0].result as { status: string }).status).toBe("stopped");
  });

  it("the server's fresher copy wins but keeps the ledger's result", () => {
    const ledger = [{ ...base("gold-short", 1_000), result: { status: "tp1", r: 0.4 } }] as unknown as Array<Record<string, unknown>>;
    const merged = mergeAlertHistory([{ ...base("gold-short", 1_000), currentStage: "missed" }], ledger);
    expect(merged).toHaveLength(1);
    expect(merged[0].currentStage).toBe("missed");
    expect((merged[0].result as { r: number }).r).toBe(0.4);
  });

  it("the browser keeps alerts for 30 days and does not drop a result for a copy without one", () => {
    expect(TELEGRAM_ALERT_RETENTION_MS).toBe(30 * day);
    const withResult = base("gold-short", 5_000, { result: { status: "stopped", r: -1 } });
    const local = base("gold-short", 5_000);
    expect(mergeTelegramAlertHistories([withResult], [local])[0].result?.status).toBe("stopped");
  });
});
