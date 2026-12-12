import { Suspense, useState } from "react";
import { lazyWithReload } from "../lib/lazyReload";
import { Trash2 } from "lucide-react";
import type { BacktestResult } from "../lib/analytics/performance";
import type { TradingSignal } from "../lib/ict/types";
import { journalSetupKey } from "../lib/journal/journalEntry";
import { journalInsights } from "../lib/journal/journalAnalyzer";
import type { JournalEntry } from "../lib/journal/types";
import type { TelegramAlertRecord } from "../lib/telegram/alertPayload";
import { GlassTabs } from "@/components/liquid-glass";
import { AlertRow } from "./SignalsView";
import { DirTag, priceText, timeText } from "./ui";

const BacktestView = lazyWithReload(() => import("./BacktestView").then((m) => ({ default: m.BacktestView })));
const CrtReportView = lazyWithReload(() => import("./CrtReportView").then((m) => ({ default: m.CrtReportView })));

type HistoryTab = "alerts" | "replay" | "journal" | "report";

const LEDGER_URL = "https://github.com/zrroayb/KODCenter/tree/alert-ledger";

function actionText(entry: JournalEntry) {
  if (entry.result === "loss") return "Stop oldu";
  if (entry.result === "win") return "Kârla kapandı";
  if (entry.result === "breakeven") return "BE kapandı";
  if (entry.tradeAction === "taken") return "Aldım";
  if (entry.tradeAction === "skipped") return "Almadım";
  if (entry.tradeAction === "missed") return "Kaçtı";
  return "İzliyorum";
}

function JournalList({ entries, signals, onSelectSignal, onDelete }: { entries: JournalEntry[]; signals: TradingSignal[]; onSelectSignal: (signal: TradingSignal) => void; onDelete: (tradeId: string) => void }) {
  const insights = journalInsights(entries);
  return (
    <div className="stack">
      <div className="note">
        <h2 className="note-title">Romeo’nun günlük kuralı, CRT Secrets #7</h2>
        <ul className="plain-list">
          <li>Kazandın: yaz, tekrarla.</li>
          <li>Kaybettin: yaz, kaçın.</li>
          <li>Kaçırdın: yaz, bir dahakine yakala.</li>
        </ul>
      </div>
      {entries.length > 0 && (
        <dl className="stats">
          {insights.slice(0, 4).map((insight) => <div key={insight.label}><dt>{insight.label}</dt><dd>{insight.value}</dd></div>)}
        </dl>
      )}
      {entries.length ? (
        <div className="table-wrap">
          <table className="ledger">
            <thead>
              <tr><th scope="col">Piyasa</th><th scope="col">Yön</th><th scope="col">Karar</th><th scope="col" className="num">Giriş</th><th scope="col" className="num">Stop</th><th scope="col" className="num">R</th><th scope="col">Not</th><th scope="col"><span className="visually-hidden">İşlemler</span></th></tr>
            </thead>
            <tbody>
              {entries.map((entry) => {
                const signal = signals.find((item) => item.id === entry.tradeId)
                  ?? signals.find((item) => entry.setupKey && journalSetupKey(item) === entry.setupKey);
                return (
                  <tr key={entry.tradeId}>
                    <th scope="row" data-label="Piyasa">{entry.symbol}</th>
                    <td data-label="Yön"><DirTag direction={entry.direction} /></td>
                    <td data-label="Karar"><span className={`chip-state ${entry.result === "loss" ? "is-invalidated" : entry.result === "win" ? "is-open" : "is-watch"}`}>{actionText(entry)}</span></td>
                    <td data-label="Giriş" className="num measured">{priceText(entry.entry)}</td>
                    <td data-label="Stop" className="num measured">{priceText(entry.stopLoss)}</td>
                    <td data-label="R" className="num measured">{typeof entry.rMultiple === "number" ? entry.rMultiple.toFixed(2) : "açık"}</td>
                    <td data-label="Not" className="need">{entry.notes || entry.outcomeNote || "Not yok."}</td>
                    <td data-label="İşlemler" className="row-actions">
                      {signal && <button type="button" className="btn btn-quiet" onClick={() => onSelectSignal(signal)}>Grafik</button>}
                      <button type="button" className="btn btn-quiet" aria-label={`${entry.symbol} notunu sil`} onClick={() => onDelete(entry.tradeId)}><Trash2 size={14} aria-hidden="true" /></button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="empty">Henüz not yok. Grafikte bir setup seçip “Aldım” ya da “Almadım” de.</p>
      )}
    </div>
  );
}

export function HistoryView({
  telegramAlerts,
  backtestResult,
  backtestLoading,
  onRunBacktest,
  journalEntries,
  signals,
  onSelectSignal,
  onDeleteJournal,
  onOpenAlert
}: {
  telegramAlerts: TelegramAlertRecord[];
  backtestResult: BacktestResult;
  backtestLoading: boolean;
  onRunBacktest: () => void;
  journalEntries: JournalEntry[];
  signals: TradingSignal[];
  onSelectSignal: (signal: TradingSignal) => void;
  onDeleteJournal: (tradeId: string) => void;
  onOpenAlert: (record: TelegramAlertRecord) => void;
}) {
  const [tab, setTab] = useState<HistoryTab>("alerts");
  return (
    <div className="page">
      <div className="page-tabs">
        <GlassTabs
          aria-label="Geçmiş"
          size="md"
          value={tab}
          onValueChange={setTab}
          highlightClassName="bg-lens"
          options={[
            { value: "alerts", label: `Alarmlar ${telegramAlerts.length}` },
            { value: "replay", label: "Replay" },
            { value: "journal", label: `Notlar ${journalEntries.length}` },
            { value: "report", label: "Site raporu" }
          ]}
        />
      </div>
      {tab === "alerts" && (
        <div className="stack">
          <p className="muted">
            Telegram’a giden alarmlar, sunucunun son 7 günü. Her alarmın kalıcı kaydı ve sonucu:{" "}
            <a href={LEDGER_URL} target="_blank" rel="noreferrer">alarm defteri</a>.
          </p>
          {telegramAlerts.length ? (
            <ol className="trail">{telegramAlerts.map((record) => <AlertRow key={record.dedupeKey} record={record} onOpen={onOpenAlert} />)}</ol>
          ) : (
            <p className="empty">Alarm yok.</p>
          )}
          {telegramAlerts.length > 0 && <p className="muted small">Son alarm {timeText(telegramAlerts[0].sentAt)}.</p>}
        </div>
      )}
      {tab === "replay" && (
        <Suspense fallback={<p className="empty">Yükleniyor…</p>}>
          <BacktestView result={backtestResult} onRun={onRunBacktest} loading={backtestLoading} />
        </Suspense>
      )}
      {tab === "report" && (
        <Suspense fallback={<p className="empty">Yükleniyor…</p>}>
          <CrtReportView />
        </Suspense>
      )}
      {tab === "journal" && <JournalList entries={journalEntries} signals={signals} onSelectSignal={onSelectSignal} onDelete={onDeleteJournal} />}
    </div>
  );
}
