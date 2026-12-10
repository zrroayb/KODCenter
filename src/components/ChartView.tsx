import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { DemoMarket } from "../data/demoData";
import { activeCrtRange, breakLevelText, chartBreakLevel, crtPhaseText, signalCrtRange } from "../lib/charts/crtRange";
import { signalConfirmTimeframe } from "../lib/charts/selectedSignal";
import type { Candle, MarketContext, TradingSignal } from "../lib/ict/types";
import { formatPrice } from "../lib/ict/format";
import type { JournalEntry } from "../lib/journal/types";
import { compareSignalsByDecision } from "../lib/runtime/scanRuntime";
import { signalIsOpenTrade } from "../lib/signals/signalClassification";
import { weeklyProfileNote } from "../lib/session/weeklyProfile";
import { GlassButton, GlassTabs } from "@/components/liquid-glass";
import { CrtLiteChart } from "./CrtLiteChart";
import { SignalDetail } from "./SignalDetail";
import { DirTag, SignalDir, signalDirText, StageChip, pairingText, stageKey, stageText } from "./ui";

type ChartTab = "m15" | "h1" | "h4" | "daily" | "weekly" | "monthly";

// One CRT range per tab. 4H / 1D / 1W / 1M draw their own active Candle 1; 15m / 1h show the HTF
// range they model. A selected signal shows ITS range on its confirmation tab.
const RANGE_SOURCE: Record<ChartTab, { tab: ChartTab; label: string }> = {
  m15: { tab: "h4", label: "4H" },
  h1: { tab: "daily", label: "1D" },
  h4: { tab: "h4", label: "4H" },
  daily: { tab: "daily", label: "1D" },
  weekly: { tab: "weekly", label: "1W" },
  monthly: { tab: "monthly", label: "1M" }
};

const TABS: Array<{ id: ChartTab; label: string }> = [
  { id: "m15", label: "15m" },
  { id: "h1", label: "1H" },
  { id: "h4", label: "4H" },
  { id: "daily", label: "1D" },
  { id: "weekly", label: "1W" },
  { id: "monthly", label: "1M" }
];

const ANCHOR_TAB: Record<string, ChartTab> = { "4h": "h4", "1d": "daily", "1w": "weekly", "1M": "monthly" };

function candlesFor(market: DemoMarket, tab: ChartTab): Candle[] {
  if (tab === "m15") return market.timeframes.m15;
  if (tab === "h1") return market.timeframes.h1;
  if (tab === "h4") return market.timeframes.h4;
  if (tab === "weekly") return market.timeframes.weekly;
  if (tab === "monthly") return market.timeframes.monthly;
  return market.timeframes.daily;
}

function confirmTabFor(signal: TradingSignal): ChartTab {
  const tf = signalConfirmTimeframe(signal);
  return tf === "1d" ? "daily" : tf === "4h" ? "h4" : tf === "1h" ? "h1" : "m15";
}

function tabHint(tab: ChartTab, signal: TradingSignal | null): string | undefined {
  if (!signal?.crtAnchor) return undefined;
  if (ANCHOR_TAB[signal.crtAnchor.rangeTf] === tab) return "range";
  if (confirmTabFor(signal) === tab) return "onay";
  return undefined;
}

function MarketSummary({ context, signals, onOpen }: { context: MarketContext; signals: TradingSignal[]; onOpen: (signal: TradingSignal) => void }) {
  const smt = context.smtDivergences[0];
  const sorted = [...signals].sort(compareSignalsByDecision);
  return (
    <aside className="detail">
      <header className="detail-head">
        <h2>{context.symbol}</h2>
        <p className="muted">Seçili setup yok. Aşağıdan birini seç ya da grafiği incele.</p>
      </header>
      {sorted.length > 0 ? (
        <ul className="pick-list">
          {sorted.map((signal) => (
            <li key={signal.id}>
              <button type="button" className="pick" onClick={() => onOpen(signal)}>
                <SignalDir signal={signal} />
                <span className="measured muted">{pairingText(signal)}</span>
                <span className="grow" />
                <StageChip signal={signal} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="empty">Bu piyasada CRT setup yok.</p>
      )}
      <dl className="facts">
        <div><dt>Aylık / Haftalık</dt><dd>{context.bias.monthly} / {context.bias.weekly}</dd></div>
        <div><dt>Günlük / 4H</dt><dd>{context.bias.daily} / {context.bias.h4}</dd></div>
        <div><dt>SMT</dt><dd>{smt ? `${smt.direction}, ${smt.partner}` : "yok"}</dd></div>
        <div><dt>Haber</dt><dd>{context.eventRisk.level}</dd></div>
        <div><dt>Veri güveni</dt><dd className="measured">%{context.dataConfidence.score}</dd></div>
      </dl>
      <p className="muted small">{weeklyProfileNote(Date.now())}</p>
      <p className="muted small">{context.eventRisk.summary}</p>
    </aside>
  );
}

export function ChartView({
  market,
  context,
  signals,
  selectedSignal,
  journalEntry,
  symbols,
  onSelectSymbol,
  onSelectSignal,
  onClearSelection,
  onStep,
  onSaveJournal
}: {
  market: DemoMarket;
  context: MarketContext;
  signals: TradingSignal[];
  selectedSignal: TradingSignal | null;
  journalEntry?: JournalEntry;
  symbols: string[];
  onSelectSymbol: (symbol: string) => void;
  onSelectSignal: (signal: TradingSignal) => void;
  onClearSelection: () => void;
  onStep: (step: 1 | -1) => void;
  onSaveJournal: (signal: TradingSignal, patch: Partial<JournalEntry>) => void;
}) {
  const [tab, setTab] = useState<ChartTab>("h4");
  const selected = selectedSignal?.symbol === market.symbol ? selectedSignal : null;
  const confirmTab = selected ? confirmTabFor(selected) : null;
  // Selecting a signal jumps to its confirmation tab, where its ChoCH / entry structure lives.
  useEffect(() => {
    if (confirmTab) setTab(confirmTab);
  }, [selected?.id, confirmTab]);

  const signalRangeTab = selected?.crtAnchor ? ANCHOR_TAB[selected.crtAnchor.rangeTf] : undefined;
  const showSignalRange = Boolean(selected?.crtAnchor && signalRangeTab && tab === confirmTab);
  const rangeLabel = showSignalRange && selected?.crtAnchor ? selected.crtAnchor.rangeTf.toUpperCase() : RANGE_SOURCE[tab].label;
  const range = useMemo(() => {
    if (showSignalRange && selected?.crtAnchor && signalRangeTab) {
      return signalCrtRange(candlesFor(market, signalRangeTab), selected.crtAnchor, selected.direction);
    }
    return activeCrtRange(candlesFor(market, RANGE_SOURCE[tab].tab));
  }, [market, tab, showSignalRange, signalRangeTab, selected]);
  const live = Boolean(selected && (selected.stage === "ready" || selected.stage === "watch" || signalIsOpenTrade(selected)));
  const breakLevel = useMemo(
    () => (selected && live && tab === confirmTab ? chartBreakLevel(selected) : undefined),
    [selected, live, tab, confirmTab]
  );
  // Plan lines only for a live plan: a consumed/invalid setup's far-away levels squash the chart.
  const livePlan = live ? selected?.plan : undefined;
  const chartHeight = typeof window !== "undefined" && window.innerWidth < 720 ? 380 : 560;
  const symbolSignals = signals.filter((signal) => signal.symbol === market.symbol);

  return (
    <div className="chart-page">
      <div className="chart-bar">
        <div className="symbols" role="tablist" aria-label="Piyasa">
          {symbols.map((symbol) => {
            const best = signals.filter((signal) => signal.symbol === symbol).sort(compareSignalsByDecision)[0];
            return (
              <button key={symbol} type="button" role="tab" aria-selected={symbol === market.symbol} className={`symbol${best ? ` has-${stageKey(best)}` : ""}`} onClick={() => onSelectSymbol(symbol)} title={best ? stageText(best) : "setup yok"}>
                {symbol}
              </button>
            );
          })}
        </div>
        <div className="chart-bar-row">
          <div className="tfs">
            <GlassTabs
              aria-label="Zaman dilimi"
              size="md"
              value={tab}
              onValueChange={setTab}
              highlightClassName="bg-lens"
              options={TABS.map((item) => {
                const hint = tabHint(item.id, selected);
                return { value: item.id, label: hint ? `${item.label} ${hint}` : item.label };
              })}
            />
          </div>
          <span className="grow" />
          <GlassButton size="md" className="w-10 !px-0" icon={<ChevronLeft aria-hidden="true" />} onClick={() => onStep(-1)} disabled={!signals.length} aria-label="Önceki setup" />
          <GlassButton size="md" className="w-10 !px-0" icon={<ChevronRight aria-hidden="true" />} onClick={() => onStep(1)} disabled={!signals.length} aria-label="Sonraki setup" />
        </div>
      </div>
      <div className="chart-layout">
        <div className="chart-box">
          <CrtLiteChart
            candles={candlesFor(market, tab)}
            crtRange={range}
            rangeLabel={rangeLabel}
            phaseText={range ? crtPhaseText(range, rangeLabel) : undefined}
            title={`${market.symbol} ${TABS.find((item) => item.id === tab)?.label ?? ""}${market.symbol === "XAUUSD" || market.symbol === "NAS100" ? ", vadeli fiyatı" : ""}`}
            bias={selected ? selected.direction : context.crt.selectedBias.direction}
            plan={livePlan}
            height={chartHeight}
            breakLevel={breakLevel}
            breakText={breakLevel ? breakLevelText(breakLevel, formatPrice) : undefined}
            cycleMarkers={!showSignalRange && RANGE_SOURCE[tab].tab === tab}
          />
        </div>
        {selected ? (
          <SignalDetail signal={selected} journalEntry={journalEntry} onClear={onClearSelection} onSaveJournal={onSaveJournal} />
        ) : (
          <MarketSummary context={context} signals={symbolSignals} onOpen={onSelectSignal} />
        )}
      </div>
    </div>
  );
}
