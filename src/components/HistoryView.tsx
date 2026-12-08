import { Suspense, lazy, useState } from "react";
import { Trash2 } from "lucide-react";
import type { BacktestResult } from "../lib/analytics/performance";
import type { TradingSignal } from "../lib/ict/types";
import { journalSetupKey } from "../lib/journal/journalEntry";
import { journalInsights } from "../lib/journal/journalAnalyzer";
import type { JournalEntry } from "../lib/journal/types";
import type { TelegramAlertRecord } from "../lib/telegram/alertPayload";
import { AlertRow } from "./SignalsView";
import { DirTag, priceText, timeText } from "./ui";

const BacktestView = lazy(() => import("./BacktestView").then((m) => ({ default: m.BacktestView })));

type HistoryTab = "alerts" | "replay" | "journal";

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
      <p className="muted">Romeo'nun günlük kuralı (CRT Secrets #7): kazandın → yaz, tekrarla · kaybettin → yaz, kaçın · kaçırdın → yaz, bir dahakine yakala.</p>
      {entries.length > 0 && (
        <dl className="stats">
          {insights.slice(0, 4).map((insight) => <div key={insight.label}><dt>{insight.label}</dt><dd>{insight.value}</dd></div>)}
        </dl>
      )}
      <div className="rows">
        {entries.map((entry) => {
          const signal = signals.find((item) => item.id === entry.tradeId)
            ?? signals.find((item) => entry.setupKey && journalSetupKey(item) === entry.setupKey);
          return (
            <div className="row static journal-row" key={entry.tradeId}>
              <strong className="sym">{entry.symbol}</strong>
              <DirTag direction={entry.direction} />
              <span className={`badge ${entry.result === "loss" ? "stage-invalidated" : entry.result === "win" ? "stage-ready" : "stage-watch"}`}>{actionText(entry)}</span>
              <span className="row-text">
                {entry.notes || entry.outcomeNote || "Not yok."}
                <small className="muted block">
                  Giriş {priceText(entry.entry)} · Stop {priceText(entry.stopLoss)}{typeof entry.rMultiple === "number" ? ` · ${entry.rMultiple.toFixed(2)}R` : ""}
                </small>
              </span>
              {signal && <button type="button" className="text-btn" onClick={() => onSelectSignal(signal)}>Grafik</button>}
              <button type="button" className="icon-btn" aria-label={`${entry.symbol} notunu sil`} onClick={() => onDelete(entry.tradeId)}><Trash2 size={14} /></button>
            </div>
          );
        })}
        {!entries.length && <p className="empty">Henüz not yok. Grafikte bir setup seçip "Aldım / Almadım" de.</p>}
      </div>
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
      <div className="seg page-tabs" role="tablist">
        <button type="button" className={tab === "alerts" ? "on" : ""} onClick={() => setTab("alerts")}>Alarmlar <span className="count">{telegramAlerts.length}</span></button>
        <button type="button" className={tab === "replay" ? "on" : ""} onClick={() => setTab("replay")}>Replay</button>
        <button type="button" className={tab === "journal" ? "on" : ""} onClick={() => setTab("journal")}>Notlar <span className="count">{journalEntries.length}</span></button>
      </div>
      {tab === "alerts" && (
        <div className="stack">
          <p className="muted">
            Telegram'a giden alarmlar (sunucunun son 7 günü). Her alarmın kalıcı kaydı ve sonucu:{" "}
            <a href={LEDGER_URL} target="_blank" rel="noreferrer">alarm defteri</a>.
          </p>
          <div className="rows">
            {telegramAlerts.map((record) => <AlertRow key={record.dedupeKey} record={record} onOpen={onOpenAlert} />)}
            {!telegramAlerts.length && <p className="empty">Alarm yok.</p>}
          </div>
          {telegramAlerts.length > 0 && <p className="muted small">Son alarm {timeText(telegramAlerts[0].sentAt)}.</p>}
        </div>
      )}
      {tab === "replay" && (
        <Suspense fallback={<p className="empty">Yükleniyor…</p>}>
          <BacktestView result={backtestResult} onRun={onRunBacktest} loading={backtestLoading} />
        </Suspense>
      )}
      {tab === "journal" && <JournalList entries={journalEntries} signals={signals} onSelectSignal={onSelectSignal} onDelete={onDeleteJournal} />}
    </div>
  );
}
