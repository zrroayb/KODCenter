import { useEffect, useMemo, useRef, useState } from "react";
import { Sparkles } from "lucide-react";
import type { DemoMarket } from "../data/demoData";
import type { DataHealthReport } from "../lib/data/dataHealth";
import type { MarketDataSource } from "../lib/data/yahooProvider";
import { buildMarketPickPayload, fetchGeminiMarketPick, type GeminiMarketPickResponse } from "../lib/gemini/marketPick";
import type { TradingSignal } from "../lib/ict/types";
import { formatPrice } from "../lib/ict/format";
import { SCAN_SOURCE_NOTE } from "../lib/ict/symbolSpec";
import { compareSignalsByDecision } from "../lib/runtime/scanRuntime";
import { signalSetupIdentity } from "../lib/signals/setupIdentity";
import { signalDecisionReason, signalIsOpenTrade } from "../lib/signals/signalClassification";
import { waitingRequirementsForMinimumRR } from "../lib/signals/waitingRequirements";
import type { RejectedSetup } from "../lib/strategies/types";
import type { TelegramAlertRecord } from "../lib/telegram/alertPayload";
import { DirTag, PlanGrid, Section, StageBadge, pairingText, priceText, stageKey, timeText } from "./ui";

function ReadyCard({ signal, onOpen }: { signal: TradingSignal; onOpen: (signal: TradingSignal) => void }) {
  const open = signalIsOpenTrade(signal);
  return (
    <button type="button" className={`card signal-card ${signal.direction}`} onClick={() => onOpen(signal)}>
      <div className="card-top">
        <strong className="sym">{signal.symbol}</strong>
        <DirTag direction={signal.direction} />
        <span className="muted">{pairingText(signal)}</span>
        <span className="grow" />
        <StageBadge signal={signal} />
      </div>
      <PlanGrid signal={signal} />
      <p className="card-note">
        {open ? signalDecisionReason(signal) : signal.decisionSummary.shortSummary}
      </p>
      {signal.crtAnchor?.exitWarning && <p className="card-warn">⚠ {signal.crtAnchor.exitWarning}</p>}
      {signal.context.dataConfidence.stale && <p className="card-warn">⚠ Veri eski — fiyatı kontrol et.</p>}
    </button>
  );
}

function WatchRow({ signal, minimumRR, onOpen }: { signal: TradingSignal; minimumRR: number; onOpen: (signal: TradingSignal) => void }) {
  const need = waitingRequirementsForMinimumRR(signal, minimumRR)[0] ?? signalDecisionReason(signal);
  return (
    <button type="button" className="row" onClick={() => onOpen(signal)}>
      <span className={`dot ${stageKey(signal)}`} />
      <strong className="sym">{signal.symbol}</strong>
      <DirTag direction={signal.direction} />
      <span className="muted tf">{pairingText(signal)}</span>
      <span className="row-text">{need}</span>
    </button>
  );
}

const ALERT_STAGE: Record<string, string> = {
  ready: "hâlâ READY",
  watch: "şimdi bekle",
  missed: "giriş penceresi kapandı",
  invalidated: "geçersiz"
};

export function AlertRow({ record, onOpen }: { record: TelegramAlertRecord; onOpen: (record: TelegramAlertRecord) => void }) {
  return (
    <button type="button" className="row alert-row" onClick={() => onOpen(record)}>
      <span className="muted time">{timeText(record.sentAt)}</span>
      <strong className="sym">{record.symbol}</strong>
      {record.alertKind === "exit" ? <span className="badge stage-invalidated">ÇIKIŞ UYARISI</span> : <DirTag direction={record.direction} />}
      <span className="muted tf">{record.rangeTf ? `${record.rangeTf.toUpperCase()} → ${record.confirmTf?.toUpperCase() ?? ""}` : ""}</span>
      <span className="row-text">
        Giriş {priceText(record.entry)} · Stop {priceText(record.stopLoss)} · RR {record.rr.toFixed(2)}
        {record.currentStage ? ` · ${ALERT_STAGE[record.currentStage] ?? record.currentStage}` : ""}
      </span>
    </button>
  );
}

function MarketGrid({ markets, signals, onOpenSymbol }: { markets: DemoMarket[]; signals: TradingSignal[]; onOpenSymbol: (symbol: string) => void }) {
  return (
    <div className="market-grid">
      {markets.map((market) => {
        const best = signals.filter((signal) => signal.symbol === market.symbol).sort(compareSignalsByDecision)[0];
        const last = market.timeframes.m15.at(-1)?.close ?? market.timeframes.h1.at(-1)?.close;
        return (
          <button type="button" key={market.symbol} className="market-cell" onClick={() => onOpenSymbol(market.symbol)}>
            <span className={`dot ${best ? stageKey(best) : "none"}`} />
            <strong>{market.symbol}</strong>
            <span className="muted">{typeof last === "number" ? formatPrice(last) : "—"}</span>
          </button>
        );
      })}
    </div>
  );
}

function DeskView({ signals, dataSource, marketCount, loading }: { signals: TradingSignal[]; dataSource: MarketDataSource; marketCount: number; loading: boolean }) {
  // The AI reads the whole board and names one pick — asked again only when the board changes.
  const [view, setView] = useState<GeminiMarketPickResponse | null>(null);
  const key = `${dataSource}:${signals.map((signal) => `${signalSetupIdentity(signal)}-${signal.stage}`).sort().join(",")}`;
  const lastKey = useRef("");
  useEffect(() => {
    if (loading || lastKey.current === key) return;
    lastKey.current = key;
    let cancelled = false;
    void fetchGeminiMarketPick(buildMarketPickPayload(signals, dataSource, marketCount)).then((next) => {
      if (!cancelled) setView(next);
    });
    return () => {
      cancelled = true;
    };
  }, [key, loading, signals, dataSource, marketCount]);
  if (!view?.commentary) return null;
  return (
    <div className="ai-note">
      <Sparkles size={14} />
      <p>{view.commentary}</p>
    </div>
  );
}

export function SignalsView({
  markets,
  signals,
  earlySignals,
  inactiveSignals,
  rejectedSetups,
  telegramAlerts,
  dataHealth,
  dataSource,
  dataLoading,
  dataErrors,
  minimumRR,
  riskBrake,
  onOpenSignal,
  onOpenSymbol,
  onOpenAlert
}: {
  markets: DemoMarket[];
  signals: TradingSignal[];
  earlySignals: TradingSignal[];
  inactiveSignals: TradingSignal[];
  rejectedSetups: RejectedSetup[];
  telegramAlerts: TelegramAlertRecord[];
  dataHealth: DataHealthReport;
  dataSource: MarketDataSource;
  dataLoading: boolean;
  dataErrors: string[];
  minimumRR: number;
  riskBrake?: string;
  onOpenSignal: (signal: TradingSignal) => void;
  onOpenSymbol: (symbol: string) => void;
  onOpenAlert: (record: TelegramAlertRecord) => void;
}) {
  const ready = useMemo(() => signals.filter((signal) => signal.stage === "ready").sort(compareSignalsByDecision), [signals]);
  const openTrades = useMemo(() => inactiveSignals.filter(signalIsOpenTrade), [inactiveSignals]);
  const watch = useMemo(
    () => signals.filter((signal) => signal.stage === "watch" && !signal.chopConflict).sort(compareSignalsByDecision),
    [signals]
  );
  const early = useMemo(() => [...earlySignals].sort(compareSignalsByDecision).slice(0, 8), [earlySignals]);
  const recentAlerts = telegramAlerts.slice(0, 6);
  const nothing = !ready.length && !openTrades.length;

  return (
    <div className="page">
      <div className="hero">
        <div>
          <h1>{dataLoading ? "Veri yükleniyor…" : ready.length ? `${ready.length} setup işlem alınabilir` : openTrades.length ? `${openTrades.length} açık işlem` : "Şu an işlem yok"}</h1>
          <p className="muted">
            {dataLoading
              ? "Piyasalar okunuyor."
              : nothing
                ? "Zorlamıyoruz. Net CRT setup gelince burada ve Telegram'da çıkar."
                : `${watch.length} setup izleniyor · ${markets.length} piyasa taranıyor`}
          </p>
        </div>
        {riskBrake && <p className="card-warn">⚠ {riskBrake}</p>}
      </div>

      {dataSource === "demo" && !dataLoading && (
        <p className="banner warn">Canlı veri alınamadı — ekrandaki fiyatlar demo. Gerçek karar verme.</p>
      )}

      <DeskView signals={signals} dataSource={dataSource} marketCount={markets.length} loading={dataLoading} />

      {ready.length > 0 && (
        <Section title="İşlem alınabilir" count={ready.length}>
          <div className="cards">{ready.map((signal) => <ReadyCard key={signal.id} signal={signal} onOpen={onOpenSignal} />)}</div>
        </Section>
      )}

      {openTrades.length > 0 && (
        <Section title="Açık işlemler" count={openTrades.length}>
          <div className="cards">{openTrades.map((signal) => <ReadyCard key={signal.id} signal={signal} onOpen={onOpenSignal} />)}</div>
        </Section>
      )}

      <Section title="İzleniyor" count={watch.length}>
        {watch.length ? (
          <div className="rows">{watch.map((signal) => <WatchRow key={signal.id} signal={signal} minimumRR={minimumRR} onOpen={onOpenSignal} />)}</div>
        ) : (
          <p className="empty">Bekleyen setup yok.</p>
        )}
      </Section>

      <Section title="Telegram alarmları" count={telegramAlerts.length}>
        {recentAlerts.length ? (
          <div className="rows">{recentAlerts.map((record) => <AlertRow key={record.dedupeKey} record={record} onOpen={onOpenAlert} />)}</div>
        ) : (
          <p className="empty">Henüz alarm yok. Tüm geçmiş Geçmiş → Alarmlar'da.</p>
        )}
      </Section>

      <Section title="Piyasalar" count={markets.length}>
        <MarketGrid markets={markets} signals={[...signals, ...inactiveSignals]} onOpenSymbol={onOpenSymbol} />
      </Section>

      <details className="more">
        <summary>Erken adaylar ve elenenler ({early.length + rejectedSetups.length})</summary>
        <div className="rows">
          {early.map((signal) => <WatchRow key={signal.id} signal={signal} minimumRR={minimumRR} onOpen={onOpenSignal} />)}
          {rejectedSetups.slice(0, 8).map((item, index) => (
            <div className="row static" key={`${item.symbol}-${index}`}>
              <span className="dot none" />
              <strong className="sym">{item.symbol}</strong>
              <span className="row-text">{item.reason}</span>
            </div>
          ))}
          {!early.length && !rejectedSetups.length && <p className="empty">Yok.</p>}
        </div>
      </details>

      <details className="more">
        <summary>Veri durumu · {dataHealth.status === "ok" ? "iyi" : dataHealth.status === "warning" ? "uyarılı" : "zayıf"}</summary>
        <div className="more-body">
          <p className="muted">{SCAN_SOURCE_NOTE}</p>
          {[...dataErrors, ...dataHealth.issues].slice(0, 6).map((issue) => <p key={issue} className="card-warn">{issue}</p>)}
          <div className="rows">
            {dataHealth.rows.map((row) => (
              <div className="row static" key={row.symbol}>
                <strong className="sym">{row.symbol}</strong>
                <span className="row-text muted">
                  {row.source} · 15m gecikme {Number.isFinite(row.executionLagMinutes) ? `${row.executionLagMinutes} dk` : "yok"} · 1D yaşı {Number.isFinite(row.dailyAgeMinutes) ? `${row.dailyAgeMinutes} dk` : "yok"}
                </span>
              </div>
            ))}
          </div>
        </div>
      </details>
    </div>
  );
}
