import type { ReactNode } from "react";
import { TriangleAlert } from "lucide-react";
import { formatPrice, formatR } from "../lib/ict/format";
import type { TradingSignal } from "../lib/ict/types";
import { signalIsOpenTrade } from "../lib/signals/signalClassification";

// Shared pieces of the UI. One place for stage words, the plan and the meta row so every screen
// says the same thing about a setup.

export type StageKey = "ready" | "open" | "watch" | "missed" | "invalidated";

export function stageKey(signal: TradingSignal): StageKey {
  if (signalIsOpenTrade(signal)) return "open";
  return signal.stage;
}

const STAGE_TEXT: Record<StageKey, string> = {
  ready: "İşlem alınabilir",
  open: "Açık işlem",
  watch: "Bekle",
  missed: "Geçti",
  invalidated: "Geçersiz"
};

export function stageText(signal: TradingSignal) {
  return STAGE_TEXT[stageKey(signal)];
}

export function StageChip({ signal }: { signal: TradingSignal }) {
  const key = stageKey(signal);
  return <span className={`chip-state is-${key}`}>{STAGE_TEXT[key]}</span>;
}

export function DirTag({ direction }: { direction: string }) {
  const long = direction === "long";
  return <span className={`dir ${long ? "is-long" : "is-short"}`}>{long ? "Long" : "Short"}</span>;
}

// A signal's direction as shown in tables (2026-12-10, owner saw a "long" row under a short-looking
// 1D C1/C2/C3): with no CRT raid behind it the engine only carries the candle bias, which is not a
// setup direction — show "CRT yok" instead of Long/Short.
export function SignalDir({ signal }: { signal: TradingSignal }) {
  if (signal.crtAnchor && !signal.crtAnchor.raidActive) return <span className="muted">CRT yok</span>;
  return <DirTag direction={signal.direction} />;
}

export function signalDirText(signal: TradingSignal): string {
  if (signal.crtAnchor && !signal.crtAnchor.raidActive) return "CRT yok";
  return signal.direction === "long" ? "long" : "short";
}

// "1W → 4H": the CRT range timeframe and where it is confirmed.
export function pairingText(signal: TradingSignal): string {
  const anchor = signal.crtAnchor;
  if (!anchor) return signal.timeframe;
  return `${anchor.rangeTf.toUpperCase()} → ${anchor.confirmTf.toUpperCase()}`;
}

// Separate facts sit in their own spans with space between them, never joined by dots.
export function Meta({ items }: { items: Array<ReactNode | false | null | undefined> }) {
  const shown = items.filter((item) => item !== false && item !== null && item !== undefined && item !== "");
  return (
    <span className="meta">
      {shown.map((item, index) => <span key={index}>{item}</span>)}
    </span>
  );
}

export function Warn({ children }: { children: ReactNode }) {
  return (
    <p className="warn">
      <TriangleAlert size={14} aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}

export function PlanGrid({ signal }: { signal: TradingSignal }) {
  const { plan } = signal;
  const twoTargets = typeof plan.targets[1] === "number";
  return (
    <dl className="plan">
      <div><dt>Giriş</dt><dd className="measured">{formatPrice(plan.entry)}</dd></div>
      <div><dt>Stop</dt><dd className="measured is-bad">{formatPrice(plan.stopLoss)}</dd></div>
      {twoTargets && <div><dt>T1, EQ: yarısı kapanır, stop yerinde</dt><dd className="measured">{formatPrice(plan.targets[0])}</dd></div>}
      <div><dt>{twoTargets ? "T2, DOL: kalan yarı" : "Çıkış"}</dt><dd className="measured is-ok">{formatPrice(plan.targets[1] ?? plan.targets[0])}</dd></div>
      <div><dt>RR</dt><dd className="measured">{formatR(plan.rr)}</dd></div>
    </dl>
  );
}

export function Section({ title, count, action, children }: { title: string; count?: number; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="section">
      <header className="section-head">
        <h2>{title}{typeof count === "number" && <span className="count measured">{count}</span>}</h2>
        {action}
      </header>
      {children}
    </section>
  );
}

export function priceText(value: number | undefined) {
  return typeof value === "number" && Number.isFinite(value) ? formatPrice(value) : "yok";
}

export function timeText(ms: number) {
  return new Date(ms).toLocaleString("tr-TR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}
