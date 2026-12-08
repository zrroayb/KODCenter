import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { signalAnchorTime } from "../lib/charts/selectedSignal";
import { fetchCrtAnalysis, type CrtAnalysisResponse } from "../lib/gemini/crtInterpretation";
import { formatPrice, formatR } from "../lib/ict/format";
import { dataSourceNote } from "../lib/ict/symbolSpec";
import type { TradingSignal } from "../lib/ict/types";
import type { JournalEntry, TradeAction } from "../lib/journal/types";
import { buildStructureAudit } from "../lib/signals/structureAudit";
import { signalDecisionReason, signalIsOpenTrade } from "../lib/signals/signalClassification";
import { waitingRequirementsForMinimumRR } from "../lib/signals/waitingRequirements";
import { GlassButton, GlassTabs } from "@/components/liquid-glass";
import { DirTag, PlanGrid, StageBadge, pairingText, timeText } from "./ui";

function optionalNumber(value: string): number | undefined {
  const normalized = value.trim().replace(",", ".");
  if (!normalized) return undefined;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function tradeR(signal: TradingSignal, entry: number | undefined, exit: number | undefined) {
  if (typeof exit !== "number") return undefined;
  const actualEntry = entry ?? signal.plan.entry;
  const risk = Math.abs(actualEntry - signal.plan.stopLoss);
  if (!Number.isFinite(risk) || risk <= 0) return undefined;
  return (signal.direction === "long" ? exit - actualEntry : actualEntry - exit) / risk;
}

// The provider's overload answer arrives as raw JSON; say it in one sentence.
function aiErrorMessage(error: string | undefined): string {
  const text = error ?? "";
  if (/high demand|UNAVAILABLE|\b503\b|yoğun/i.test(text)) return "AI sağlayıcısı şu an yoğun — birazdan tekrar dene.";
  if (/\b429\b|RESOURCE_EXHAUSTED|kota/i.test(text)) return "AI kotası doldu — birkaç dakika sonra tekrar dene.";
  return text ? `Alınamadı: ${text.slice(0, 160)}` : "Alınamadı.";
}

function AiAnalysis({ signal }: { signal: TradingSignal }) {
  const [state, setState] = useState<CrtAnalysisResponse | "loading">("loading");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setState("loading");
    void fetchCrtAnalysis(signal).then((response) => {
      if (active) setState(response);
    });
    return () => {
      active = false;
    };
  }, [signal.id, attempt]);
  if (state === "loading") return <div className="ai-box"><h3>AI analiz</h3><p className="muted">Kanıt yorumlatılıyor…</p></div>;
  if (state.status === "disabled") return <div className="ai-box"><h3>AI analiz</h3><p className="muted">AI kapalı — sunucuda anahtar tanımlı değil.</p></div>;
  if (state.status !== "ready") {
    return (
      <div className="ai-box">
        <h3>AI analiz</h3>
        <p className="muted">{aiErrorMessage(state.error)}</p>
        <div className="seg"><button type="button" onClick={() => setAttempt((value) => value + 1)}>Tekrar dene</button></div>
      </div>
    );
  }
  const { analysis } = state;
  const confidence = typeof analysis.confidence === "number"
    ? Math.round(analysis.confidence <= 1 ? analysis.confidence * 100 : analysis.confidence)
    : undefined;
  return (
    <div className="ai-box">
      <h3>AI analiz{analysis.bias ? <span className="muted"> · {analysis.bias.toUpperCase()}{confidence !== undefined ? ` · güven %${confidence}` : ""}</span> : null}</h3>
      <p>{analysis.summary ?? "Özet yok."}</p>
      {analysis.contradictions.length > 0 && (
        <><h4>Çelişkiler</h4><ul>{analysis.contradictions.slice(0, 3).map((item) => <li key={item}>{item}</li>)}</ul></>
      )}
      {analysis.missingEvidence.length > 0 && (
        <><h4>Eksik kanıt</h4><ul>{analysis.missingEvidence.slice(0, 3).map((item) => <li key={item}>{item}</li>)}</ul></>
      )}
    </div>
  );
}

export function SignalDetail({
  signal,
  journalEntry,
  onClear,
  onSaveJournal
}: {
  signal: TradingSignal;
  journalEntry?: JournalEntry;
  onClear: () => void;
  onSaveJournal: (signal: TradingSignal, patch: Partial<JournalEntry>) => void;
}) {
  const [notes, setNotes] = useState(journalEntry?.notes ?? "");
  const [action, setAction] = useState<TradeAction>(journalEntry?.tradeAction ?? "watch");
  const [result, setResult] = useState<JournalEntry["result"]>(journalEntry?.result ?? "open");
  const [actualEntry, setActualEntry] = useState(journalEntry?.actualEntry?.toString() ?? "");
  const [actualExit, setActualExit] = useState((journalEntry?.actualExit ?? journalEntry?.exit)?.toString() ?? "");
  useEffect(() => {
    setNotes(journalEntry?.notes ?? "");
    setAction(journalEntry?.tradeAction ?? "watch");
    setResult(journalEntry?.result ?? "open");
    setActualEntry(journalEntry?.actualEntry?.toString() ?? "");
    setActualExit((journalEntry?.actualExit ?? journalEntry?.exit)?.toString() ?? "");
  }, [journalEntry, signal.id]);

  const audit = buildStructureAudit(signal);
  const open = signalIsOpenTrade(signal);
  const needs = signal.stage === "ready" ? [] : waitingRequirementsForMinimumRR(signal, signal.plan.minimumRR ?? 1);
  const calculatedR = tradeR(signal, optionalNumber(actualEntry), optionalNumber(actualExit));

  const save = (nextResult: JournalEntry["result"], nextAction: TradeAction, stopExit = false) => {
    const now = Date.now();
    const taken = nextAction === "taken";
    const normalized = taken ? nextResult : "open";
    const entry = taken ? optionalNumber(actualEntry) ?? signal.plan.entry : undefined;
    const exit = taken ? (stopExit ? signal.plan.stopLoss : optionalNumber(actualExit)) : undefined;
    onSaveJournal(signal, {
      notes,
      tradeAction: nextAction,
      actualEntry: entry,
      actualExit: exit,
      exit,
      rMultiple: taken ? tradeR(signal, entry, exit) : undefined,
      takenAt: taken ? journalEntry?.takenAt ?? now : undefined,
      closedAt: normalized !== "open" ? journalEntry?.closedAt ?? now : undefined,
      result: normalized,
      ruleViolations: signal.decisionSummary.checklist.filter((item) => item.status === "fail").map((item) => item.label)
    });
    setAction(nextAction);
    setResult(normalized);
    if (taken && !actualEntry && entry) setActualEntry(String(entry));
    if (stopExit) setActualExit(String(signal.plan.stopLoss));
  };

  return (
    <aside className="detail">
      <header className="detail-head">
        <div className="card-top">
          <strong className="sym big">{signal.symbol}</strong>
          <DirTag direction={signal.direction} />
          <StageBadge signal={signal} />
          <span className="grow" />
          <GlassButton size="sm" className="w-8 !px-0" icon={<X />} onClick={onClear} aria-label="Seçimi kapat" />
        </div>
        <p className="muted">
          {pairingText(signal)} · kalite {signal.grade} ({signal.score}/100)
          {signal.readyHoldExpiresAt ? " · kilitli READY (en fazla 30 dk)" : ""}
        </p>
      </header>

      <p className="detail-decision">{open ? signalDecisionReason(signal) : audit.decision}</p>
      {signal.crtAnchor?.exitWarning && <p className="card-warn">⚠ {signal.crtAnchor.exitWarning}</p>}

      <PlanGrid signal={signal} />

      {signal.stage === "ready" ? (
        <div className="callout ok">
          <strong>Ne yapacağım?</strong>
          <p>Giriş, stop ve hedefler belli. Yalnız kendi risk limitin uygunsa al. T1'de (EQ) yarısını kapat, kalan stop'u girişe çek.</p>
          <p className="muted">{signal.decisionSummary.invalidation[0] ?? "Stop görülürse plan biter."}</p>
        </div>
      ) : needs.length > 0 && !open ? (
        <div className="callout">
          <strong>Ne bekleniyor?</strong>
          <ul>{needs.map((item) => <li key={item}>{item}</li>)}</ul>
        </div>
      ) : null}

      <div className="journal-quick">
        <span className="muted">Bu setup için</span>
        <GlassTabs
          aria-label="Bu setup için kararım"
          size="md"
          value={result === "loss" ? "loss" : action === "taken" ? "taken" : action === "skipped" ? "skipped" : null}
          onValueChange={(next) => {
            if (next === "taken") save("open", "taken");
            else if (next === "skipped") save("open", "skipped");
            else save("loss", "taken", true);
          }}
          highlightClassName="bg-white/15"
          options={[
            { value: "taken", label: "Aldım" },
            { value: "skipped", label: "Almadım" },
            { value: "loss", label: "Stop oldu" }
          ]}
        />
      </div>

      <details className="more">
        <summary>Not ve sonuç detayı</summary>
        <div className="more-body form">
          <textarea value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Neden aldın / almadın, ne öğrendin?" />
          <div className="form-row">
            <label>Gerçek giriş<input inputMode="decimal" value={actualEntry} onChange={(event) => setActualEntry(event.target.value)} placeholder={formatPrice(signal.plan.entry)} /></label>
            <label>Gerçek çıkış<input inputMode="decimal" value={actualExit} onChange={(event) => setActualExit(event.target.value)} placeholder="kapanış fiyatı" /></label>
          </div>
          <p className="muted">Plan {formatR(signal.plan.rr)}{typeof calculatedR === "number" ? ` · gerçek sonuç ${calculatedR.toFixed(2)}R` : ""}</p>
          <div className="seg">
            <button type="button" onClick={() => save(result, action)}>Notu kaydet</button>
            <button type="button" onClick={() => save("win", "taken")}>Kârla kapandı</button>
            <button type="button" onClick={() => save("breakeven", "taken")}>BE kapandı</button>
            <button type="button" onClick={() => save("loss", "taken", true)}>Stop kapandı</button>
          </div>
        </div>
      </details>

      <AiAnalysis signal={signal} />

      <details className="more">
        <summary>Kontrol listesi</summary>
        <div className="checks">
          {signal.governance.checklist.map((item) => (
            <div key={item.label} className={`check ${item.status}`}>
              <span className="check-mark">{item.status === "pass" ? "✓" : item.status === "fail" ? "✕" : "•"}</span>
              <div><strong>{item.label}</strong><p className="muted">{item.explanation}</p></div>
            </div>
          ))}
        </div>
      </details>

      <details className="more">
        <summary>Kanıt ve zaman çizelgesi</summary>
        <div className="checks">
          {signal.evidence.slice(0, 10).map((item) => (
            <div key={item.id} className={`check ${item.status}`}>
              <span className="check-mark">{item.status === "pass" ? "✓" : item.status === "fail" ? "✕" : "•"}</span>
              <div>
                <strong>{item.label}</strong>
                <p className="muted">
                  {item.time ? `${timeText(item.time)} · ` : ""}
                  {typeof item.price === "number" ? `${formatPrice(item.price)} · ` : ""}
                  {item.detail}
                </p>
              </div>
            </div>
          ))}
          <p className="muted">Sonuç: {signal.outcome.summary}</p>
          <p className="muted">Setup zamanı: {timeText(signalAnchorTime(signal))}</p>
        </div>
      </details>

      <p className="muted small">
        {signal.context.dataFeed.source === "demo" ? "Veri: demo, gerçek fiyat değil." : dataSourceNote(signal.symbol)}
      </p>
    </aside>
  );
}
