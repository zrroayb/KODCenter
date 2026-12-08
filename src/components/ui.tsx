import type { ReactNode } from "react";
import { formatPrice, formatR } from "../lib/ict/format";
import type { TradingSignal } from "../lib/ict/types";
import { signalIsOpenTrade } from "../lib/signals/signalClassification";

// Small shared pieces of the UI. One place for stage words and the plan grid so every screen
// says the same thing about a setup.

export type StageKey = "ready" | "open" | "watch" | "missed" | "invalidated";

export function stageKey(signal: TradingSignal): StageKey {
  if (signalIsOpenTrade(signal)) return "open";
  return signal.stage;
}

const STAGE_TEXT: Record<StageKey, string> = {
  ready: "READY",
  open: "AÇIK İŞLEM",
  watch: "BEKLE",
  missed: "GEÇTİ",
  invalidated: "GEÇERSİZ"
};

export function StageBadge({ signal }: { signal: TradingSignal }) {
  const key = stageKey(signal);
  return <span className={`badge stage-${key}`}>{STAGE_TEXT[key]}</span>;
}

export function DirTag({ direction }: { direction: string }) {
  const long = direction === "long";
  return <span className={`dir ${long ? "long" : "short"}`}>{long ? "LONG" : "SHORT"}</span>;
}

// "1W → 4H": the CRT range timeframe and where it is confirmed.
export function pairingText(signal: TradingSignal): string {
  const anchor = signal.crtAnchor;
  if (!anchor) return signal.timeframe;
  return `${anchor.rangeTf.toUpperCase()} → ${anchor.confirmTf.toUpperCase()}`;
}

export function PlanGrid({ signal }: { signal: TradingSignal }) {
  const { plan } = signal;
  const twoTargets = typeof plan.targets[1] === "number";
  return (
    <dl className="plan">
      <div><dt>Giriş</dt><dd>{formatPrice(plan.entry)}</dd></div>
      <div><dt>Stop</dt><dd className="neg">{formatPrice(plan.stopLoss)}</dd></div>
      {twoTargets && <div><dt>T1 EQ · %50 + BE</dt><dd>{formatPrice(plan.targets[0])}</dd></div>}
      <div><dt>{twoTargets ? "T2 DOL · %50" : "Çıkış"}</dt><dd className="pos">{formatPrice(plan.targets[1] ?? plan.targets[0])}</dd></div>
      <div><dt>RR</dt><dd>{formatR(plan.rr)}</dd></div>
    </dl>
  );
}

export function Section({ title, count, action, children }: { title: string; count?: number; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="section">
      <header className="section-head">
        <h2>{title}{typeof count === "number" && <span className="count">{count}</span>}</h2>
        {action}
      </header>
      {children}
    </section>
  );
}

export function priceText(value: number | undefined) {
  return typeof value === "number" && Number.isFinite(value) ? formatPrice(value) : "—";
}

export function timeText(ms: number) {
  return new Date(ms).toLocaleString("tr-TR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}
