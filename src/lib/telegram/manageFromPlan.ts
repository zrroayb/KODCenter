// Trade management from the sent READY plan (2026-12-21, AUDUSD 1D short): the stop sits at C2's
// extreme, so a stop-out also breaches C2 and the engine re-reads that CRT as a different setup. The
// trade then vanished from the scan and its "STOP OLDU" message never went out. This reads the plan
// the READY was sent with (entry, stop, T1, T2) against closed 15m candles, the same way the alert
// ledger scores it, so close messages do not depend on the engine still listing the trade.
// Exit rule "eq-partial": T1 (EQ) = half closed, the rest keeps the original stop. A candle that
// touches the stop and a target counts as the stop.
import type { Candle } from "../ict/types";
import type { TelegramManageStep, TelegramReadyAlertPayload } from "./alertPayload";

export type SentReadyPlan = {
  dedupeKey: string;
  symbol: string;
  direction: string;
  sentAt: number;
  entry: number;
  stopLoss: number;
  targets: number[];
  rr?: number;
  grade?: string;
  score?: number;
  rangeTf?: string;
  confirmTf?: string;
  exitModel?: string;
  alertKind?: string;
};

const M15 = 15 * 60 * 1000;

export function planManageStep(plan: SentReadyPlan, m15: Candle[]): { step: TelegramManageStep; r: number } | undefined {
  const short = plan.direction === "short";
  const risk = Math.abs(plan.entry - plan.stopLoss);
  if (!(risk > 0) || typeof plan.targets[0] !== "number") return undefined;
  const t1 = plan.targets[0];
  const t2 = plan.targets[1] ?? t1;
  const t1R = Math.abs(t1 - plan.entry) / risk;
  const t2R = Math.abs(t2 - plan.entry) / risk;
  const round = (value: number) => Math.round(value * 100) / 100;
  const start = Math.floor(plan.sentAt / M15) * M15;
  let t1Taken = false;
  for (const candle of m15) {
    if (candle.time < start || candle.closed === false) continue;
    if (short ? candle.high >= plan.stopLoss : candle.low <= plan.stopLoss) {
      return t1Taken ? { step: "rest-stop", r: round(0.5 * t1R - 0.5) } : { step: "stop", r: -1 };
    }
    if (short ? candle.low <= t2 : candle.high >= t2) return { step: "t2", r: round(0.5 * t1R + 0.5 * t2R) };
    if (short ? candle.low <= t1 : candle.high >= t1) t1Taken = true;
  }
  return t1Taken ? { step: "t1", r: round(0.5 * t1R) } : undefined;
}

export function managePayloadFromPlan(plan: SentReadyPlan, step: TelegramManageStep, r: number): TelegramReadyAlertPayload {
  return {
    id: `manage|${plan.dedupeKey}`,
    dedupeKey: `manage-${step === "t1" ? "t1" : "close"}|${plan.dedupeKey}`,
    symbol: plan.symbol,
    direction: plan.direction,
    grade: plan.grade ?? "-",
    score: plan.score ?? 0,
    stage: "watch",
    alertKind: "manage",
    manage: step,
    realizedR: r,
    createdAt: plan.sentAt,
    entry: plan.entry,
    stopLoss: plan.stopLoss,
    targets: plan.targets.slice(0, 2),
    rr: plan.rr ?? 0,
    grossRR: plan.rr ?? 0,
    exitModel: "eq-partial",
    rangeTf: plan.rangeTf,
    confirmTf: plan.confirmTf,
    reasons: []
  };
}

// READY records of the public alert ledger that are managed under the current exit rule.
export function managedReadyPlans(ledger: unknown, since: number): SentReadyPlan[] {
  const rows = Array.isArray(ledger) ? ledger : Array.isArray((ledger as { alerts?: unknown })?.alerts) ? (ledger as { alerts: unknown[] }).alerts : [];
  return rows.filter((row): row is SentReadyPlan => {
    const plan = row as Partial<SentReadyPlan>;
    return typeof plan.dedupeKey === "string" && plan.dedupeKey.startsWith("ready-alert-")
      && (plan.alertKind ?? "ready") === "ready" && plan.exitModel === "eq-partial"
      && typeof plan.sentAt === "number" && plan.sentAt >= since
      && typeof plan.entry === "number" && typeof plan.stopLoss === "number" && Array.isArray(plan.targets);
  });
}
