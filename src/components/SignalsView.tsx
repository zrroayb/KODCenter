import { useEffect, useMemo, useRef, useState } from "react";
import type { DemoMarket } from "../data/demoData";
import type { DataHealthReport } from "../lib/data/dataHealth";
import type { MarketDataSource } from "../lib/data/yahooProvider";
import { buildMarketPickPayload, fetchGeminiMarketPick, type GeminiMarketPickResponse } from "../lib/gemini/marketPick";
import type { TradingSignal } from "../lib/ict/types";
import { formatPrice, formatR } from "../lib/ict/format";
import { SCAN_SOURCE_NOTE } from "../lib/ict/symbolSpec";
import { compareSignalsByDecision } from "../lib/runtime/scanRuntime";
import { signalSetupIdentity } from "../lib/signals/setupIdentity";
import { signalDecisionReason, signalIsOpenTrade } from "../lib/signals/signalClassification";
import { waitingRequirementsForMinimumRR } from "../lib/signals/waitingRequirements";
import type { RejectedSetup } from "../lib/strategies/types";
import type { TelegramAlertRecord } from "../lib/telegram/alertPayload";
import { DirTag, SignalDir, signalDirText, PlanGrid, Section, StageChip, Warn, pairingText, priceText, stageText, timeText } from "./ui";

// The lead: the one setup that can be traded now, read like an instrument reading.
function LeadReading({ signal, onOpen }: { signal: TradingSignal; onOpen: (signal: TradingSignal) => void }) {
  return (
    <article className="reading-panel">
      <header className="reading-head">
        <h2>{signal.symbol}</h2>
        <SignalDir signal={signal} />
        <span className="muted">{pairingText(signal)}</span>
        <StageChip signal={signal} />
      </header>
      <div className="reading-value">
        <span className="label">Giriş</span>
        <span className="reading measured">{formatPrice(signal.plan.entry)}</span>
      </div>
      <PlanGrid signal={signal} />
      <p className="muted">{signalIsOpenTrade(signal) ? signalDecisionReason(signal) : signal.decisionSummary.shortSummary}</p>
      {signal.crtAnchor?.exitWarning && <Warn>{signal.crtAnchor.exitWarning}</Warn>}
      {signal.context.dataConfidence.stale && <Warn>Veri eski, fiyatı kontrol et.</Warn>}
      <div><button type="button" className="btn btn-primary" onClick={() => onOpen(signal)}>Grafikte aç</button></div>
    </article>
  );
}

// The ledger: every live setup in one table, READY and open trades first.
function Ledger({ rows, minimumRR, onOpen }: { rows: TradingSignal[]; minimumRR: number; onOpen: (signal: TradingSignal) => void }) {
  return (
    <div className="table-wrap">
      <table className="ledger">
        <thead>
          <tr>
            <th scope="col">Piyasa</th>
            <th scope="col">Yön</th>
            <th scope="col">Range, onay</th>
            <th scope="col">Durum</th>
            <th scope="col" className="num">Giriş</th>
            <th scope="col" className="num">Stop</th>
            <th scope="col" className="num">RR</th>
            <th scope="col">Beklenen</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((signal) => {
            // Without a raid the plan is only the bias' guess: no entry, stop or RR to show.
            const noCrt = Boolean(signal.crtAnchor && !signal.crtAnchor.raidActive);
            const need = signal.stage === "ready" || signalIsOpenTrade(signal)
              ? signalIsOpenTrade(signal) ? "T1 ve T2'yi yönet" : "Plan hazır"
              : waitingRequirementsForMinimumRR(signal, minimumRR)[0] ?? signalDecisionReason(signal);
            return (
              <tr key={signal.id} className={`is-${signal.stage}`} onClick={() => onOpen(signal)}>
                <th scope="row" data-label="Piyasa">
                  <button type="button" className="row-link" onClick={(event) => { event.stopPropagation(); onOpen(signal); }}>{signal.symbol}</button>
                </th>
                <td data-label="Yön"><SignalDir signal={signal} /></td>
                <td data-label="Range, onay" className="measured">{pairingText(signal)}</td>
                <td data-label="Durum"><StageChip signal={signal} /></td>
                <td data-label="Giriş" className="num measured">{noCrt ? "–" : formatPrice(signal.plan.entry)}</td>
                <td data-label="Stop" className="num measured">{noCrt ? "–" : formatPrice(signal.plan.stopLoss)}</td>
                <td data-label="RR" className="num measured">{noCrt ? "–" : formatR(signal.plan.rr)}</td>
                <td data-label="Beklenen" className="need">{need}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const RESULT_TEXT: Record<string, string> = {
  tp2: "T2 (DOL) alındı",
  tp1: "T1 alındı, kalanı girişte kapandı",
  breakeven: "girişte kapandı",
  stopped: "stop oldu",
  open: "işlem açık"
};

const ALERT_STAGE: Record<string, string> = {
  ready: "hâlâ işlem alınabilir",
  watch: "şimdi bekle",
  missed: "giriş penceresi kapandı",
  invalidated: "geçersiz"
};

// A "CRT oluştu" heads-up is not a trade: show where the setup stands now, never "işlem alınabilir"
// from the send-time payload (older records carried stage "ready" by mistake).
function crtAlertStageText(record: TelegramAlertRecord): string | undefined {
  if (record.alertKind !== "crt") return undefined;
  const reconciled = Boolean(record.lastSeenAt && record.lastSeenAt !== record.sentAt);
  if (reconciled && record.currentStage === "ready") return "READY oldu, ayrı alarm";
  if (reconciled && record.currentStage && record.currentStage !== "watch") return ALERT_STAGE[record.currentStage];
  return "onay bekleniyor";
}

const MANAGE_CHIP: Record<string, string> = { t1: "T1: %50 kâr al", t2: "T2: kalanı kapat", "rest-stop": "Kalan yarım stop", stop: "Stop" };

// One entry of the alert trail: the time the instrument sent it, the market, the plan, the state now.
export function AlertRow({ record, onOpen }: { record: TelegramAlertRecord; onOpen: (record: TelegramAlertRecord) => void }) {
  return (
    <li className="trail-entry">
      <span className="trail-time measured">{timeText(record.sentAt)}</span>
      <span className="trail-main">
        <button type="button" className="row-link" onClick={() => onOpen(record)}>{record.symbol}</button>
        {record.alertKind === "exit" ? <span className="chip-state is-invalidated">Çıkış uyarısı</span> : <DirTag direction={record.direction} />}
        {record.alertKind === "crt" && <span className="chip-state is-watch">CRT oluştu</span>}
        {record.alertKind === "manage" && <span className={`chip-state ${record.manage === "stop" || record.manage === "rest-stop" ? "is-invalidated" : "is-ready"}`}>{MANAGE_CHIP[record.manage ?? ""] ?? "Yönetim"}</span>}
        {record.rangeTf && <span className="measured muted">{record.rangeTf.toUpperCase()} → {record.confirmTf?.toUpperCase() ?? ""}</span>}
      </span>
      <span className="trail-plan">
        <span>Giriş <span className="measured">{priceText(record.entry)}</span></span>
        <span>Stop <span className="measured">{priceText(record.stopLoss)}</span></span>
        <span>RR <span className="measured">{record.rr.toFixed(2)}</span></span>
        {record.result ? (
          <span className={record.result.r > 0 ? "is-ok" : record.result.r < 0 ? "is-bad" : "muted"}>
            {RESULT_TEXT[record.result.status] ?? record.result.status} <span className="measured">{record.result.r >= 0 ? "+" : ""}{record.result.r.toFixed(2)}R</span>
          </span>
        ) : record.currentStage && record.alertKind !== "exit" && record.alertKind !== "manage" ? <span className="muted">{crtAlertStageText(record) ?? ALERT_STAGE[record.currentStage] ?? record.currentStage}</span> : null}
      </span>
    </li>
  );
}

function Markets({ markets, signals, onOpenSymbol }: { markets: DemoMarket[]; signals: TradingSignal[]; onOpenSymbol: (symbol: string) => void }) {
  return (
    <div className="table-wrap">
      <table className="ledger markets">
        <thead><tr><th scope="col">Piyasa</th><th scope="col" className="num">Son fiyat</th><th scope="col">En iyi setup</th></tr></thead>
        <tbody>
          {markets.map((market) => {
            const best = signals.filter((signal) => signal.symbol === market.symbol).sort(compareSignalsByDecision)[0];
            const last = market.timeframes.m15.at(-1)?.close ?? market.timeframes.h1.at(-1)?.close;
            return (
              <tr key={market.symbol} onClick={() => onOpenSymbol(market.symbol)}>
                <th scope="row" data-label="Piyasa"><button type="button" className="row-link" onClick={(event) => { event.stopPropagation(); onOpenSymbol(market.symbol); }}>{market.symbol}</button></th>
                <td data-label="Son fiyat" className="num measured">{typeof last === "number" ? formatPrice(last) : "yok"}</td>
                <td data-label="En iyi setup" className="muted">{best ? `${stageText(best)}, ${signalDirText(best)}, ${pairingText(best)}` : "setup yok"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function DeskView({ signals, dataSource, marketCount, loading }: { signals: TradingSignal[]; dataSource: MarketDataSource; marketCount: number; loading: boolean }) {
  // The AI reads the whole board and names one pick; asked again only when the board changes.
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
    <aside className="note">
      <h2 className="note-title">AI masa görüşü</h2>
      <p>{view.commentary}</p>
    </aside>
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
  const ledgerRows = [...ready, ...openTrades, ...watch];
  const lead = ready[0] ?? openTrades[0];
  const early = useMemo(() => [...earlySignals].sort(compareSignalsByDecision).slice(0, 8), [earlySignals]);
  const recentAlerts = telegramAlerts.slice(0, 6);

  const title = dataLoading
    ? "Veri yükleniyor"
    : ready.length
      ? `${ready.length} setup işlem alınabilir`
      : openTrades.length
        ? `${openTrades.length} açık işlem`
        : "Şu an işlem yok";
  const sub = dataLoading
    ? "Piyasalar okunuyor."
    : !lead
      ? "Zorlamıyoruz. Net bir CRT setup gelince burada ve Telegram'da çıkar."
      : `${watch.length} setup izleniyor, ${markets.length} piyasa taranıyor.`;

  return (
    <div className="page">
      <header className="page-head">
        <h1>{title}</h1>
        <p className="lead">{sub}</p>
        {riskBrake && <Warn>{riskBrake}</Warn>}
      </header>

      {dataSource === "demo" && !dataLoading && (
        <p className="banner">Canlı veri alınamadı. Ekrandaki fiyatlar demo; gerçek karar verme.</p>
      )}

      {lead && <LeadReading signal={lead} onOpen={onOpenSignal} />}

      <Section title="Setup defteri" count={ledgerRows.length}>
        {ledgerRows.length ? (
          <Ledger rows={ledgerRows} minimumRR={minimumRR} onOpen={onOpenSignal} />
        ) : (
          <p className="empty">{dataLoading ? "Setup'lar yükleniyor." : "Bekleyen setup yok. Motor her taramada yeniden bakar."}</p>
        )}
      </Section>

      <DeskView signals={signals} dataSource={dataSource} marketCount={markets.length} loading={dataLoading} />

      <Section title="Telegram alarmları" count={telegramAlerts.length}>
        {recentAlerts.length ? (
          <ol className="trail">{recentAlerts.map((record) => <AlertRow key={record.dedupeKey} record={record} onOpen={onOpenAlert} />)}</ol>
        ) : (
          <p className="empty">Henüz alarm yok. Tüm geçmiş, Geçmiş ekranında.</p>
        )}
      </Section>

      <Section title="Piyasalar" count={markets.length}>
        <Markets markets={markets} signals={[...signals, ...inactiveSignals]} onOpenSymbol={onOpenSymbol} />
      </Section>

      <details className="disclosure">
        <summary>Erken adaylar ve elenenler <span className="measured">{early.length + rejectedSetups.length}</span></summary>
        <ul className="plain-list">
          {early.map((signal) => (
            <li key={signal.id}>
              <button type="button" className="row-link" onClick={() => onOpenSignal(signal)}>{signal.symbol}</button>
              <SignalDir signal={signal} />
              <span className="measured muted">{pairingText(signal)}</span>
              <span className="muted">{waitingRequirementsForMinimumRR(signal, minimumRR)[0] ?? signalDecisionReason(signal)}</span>
            </li>
          ))}
          {rejectedSetups.slice(0, 8).map((item, index) => (
            <li key={`${item.symbol}-${index}`}><strong>{item.symbol}</strong><span className="muted">{item.reason}</span></li>
          ))}
          {!early.length && !rejectedSetups.length && <li className="muted">Yok.</li>}
        </ul>
      </details>

      <details className="disclosure">
        <summary>Veri durumu: {dataHealth.status === "ok" ? "iyi" : dataHealth.status === "warning" ? "uyarılı" : "zayıf"}</summary>
        <div className="disclosure-body">
          <p className="muted">{SCAN_SOURCE_NOTE}</p>
          {[...dataErrors, ...dataHealth.issues].slice(0, 6).map((issue) => <Warn key={issue}>{issue}</Warn>)}
          <div className="table-wrap">
            <table className="ledger">
              <thead><tr><th scope="col">Piyasa</th><th scope="col">Kaynak</th><th scope="col" className="num">15m gecikme</th><th scope="col" className="num">1D yaşı</th></tr></thead>
              <tbody>
                {dataHealth.rows.map((row) => (
                  <tr key={row.symbol}>
                    <th scope="row" data-label="Piyasa">{row.symbol}</th>
                    <td data-label="Kaynak">{row.source}</td>
                    <td data-label="15m gecikme" className="num measured">{Number.isFinite(row.executionLagMinutes) ? `${row.executionLagMinutes} dk` : "yok"}</td>
                    <td data-label="1D yaşı" className="num measured">{Number.isFinite(row.dailyAgeMinutes) ? `${row.dailyAgeMinutes} dk` : "yok"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </details>
    </div>
  );
}
