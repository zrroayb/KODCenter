import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { lazyWithReload } from "./lib/lazyReload";
import { CandlestickChart, History, ListChecks, RefreshCcw, Settings, X } from "lucide-react";
import type { ComponentType } from "react";
import { SignalsView } from "./components/SignalsView";
import { GlassButton, GlassTabs } from "@/components/liquid-glass";
// The chart and history screens are not needed on first paint; they get their own chunks.
const ChartView = lazyWithReload(() => import("./components/ChartView").then((m) => ({ default: m.ChartView })));
const HistoryView = lazyWithReload(() => import("./components/HistoryView").then((m) => ({ default: m.HistoryView })));
const SettingsView = lazyWithReload(() => import("./components/SettingsView").then((m) => ({ default: m.SettingsView })));
import { createDemoMarkets } from "./data/demoData";
import { runDemoBacktest } from "./lib/backtest/backtestEngine";
import { focusChartOnSignal, type SelectedSignalState } from "./lib/charts/selectedSignal";
import { buildDataHealthReport } from "./lib/data/dataHealth";
import { loadYahooMarkets, type MarketDataLoadResult } from "./lib/data/yahooProvider";
import type { MarketSymbol, TradingSignal } from "./lib/ict/types";
import { buildMarketContext } from "./lib/intelligence/marketContext";
import { attachSmtDivergences } from "./lib/intelligence/smtEngine";
import { loadJournalEntries, saveJournalEntries, upsertJournalEntry } from "./lib/journal/localJournal";
import type { JournalEntry } from "./lib/journal/types";
import { compareSignalsByDecision, scanContexts } from "./lib/runtime/scanRuntime";
import { mergeReadyHoldSignals, type ReadyHoldRecord } from "./lib/signals/readyHold";
import type { RejectedSetup } from "./lib/strategies/types";
import { getStrategy, strategyRegistry } from "./lib/strategies/registry";
import {
  fetchCloudTelegramAlertHistory,
  loadTelegramAlertHistory,
  matchingSignalForAlert,
  mergeTelegramAlertHistories,
  reconcileTelegramAlertHistory,
  saveTelegramAlertHistory
} from "./lib/telegram/alertHistory";
import { type TelegramAlertRecord } from "./lib/telegram/alertPayload";
import { dailyBrakeMessage } from "./lib/risk/portfolioRisk";
import { ruleAllowsSignal } from "./lib/userRules/applyRules";
import { loadUserRules, saveUserRules } from "./lib/userRules/localRules";
import { refreshLiveCalendar } from "./lib/data/economicCalendar";
import { loadReplayArchive, saveReplayArchive, type ReplayArchive } from "./lib/backtest/replayArchive";
import { MIN_VISIBLE_SIGNAL_SCORE } from "./lib/userRules/scorePolicy";
import type { UserRules } from "./lib/userRules/userRules";

export type ViewId = "signals" | "chart" | "history";

// Three screens (2026-12-08 redesign): signals (today + setups + alerts), chart (with the selected
// setup's detail and note beside it) and history (alerts, replay, notes). Settings is a sheet.
const NAV: Array<{ id: ViewId; label: string; icon: ComponentType<{ size?: number }> }> = [
  { id: "signals", label: "Sinyaller", icon: ListChecks },
  { id: "chart", label: "Grafik", icon: CandlestickChart },
  { id: "history", label: "Geçmiş", icon: History }
];
const AUTO_REFRESH_MS = 60_000;
function bestScanSignal(signals: TradingSignal[]): TradingSignal | undefined {
  return [...signals]
    .filter((signal) => signal.stage === "ready" || signal.stage === "watch")
    .sort(compareSignalsByDecision)[0];
}

export default function App() {
  const demoMarkets = useMemo(() => createDemoMarkets(), []);
  const [markets, setMarkets] = useState(demoMarkets);
  // SMT-only partner data (DXY, silver, ES, YM): used for SMT, never listed or scanned.
  const [smtMarkets, setSmtMarkets] = useState<typeof demoMarkets>([]);
  const [dataState, setDataState] = useState<Omit<MarketDataLoadResult, "markets">>({
    source: "demo",
    feedMode: "demo",
    loadedAt: Date.now(),
    errors: []
  });
  const [dataLoading, setDataLoading] = useState(true);
  const [dataRefreshing, setDataRefreshing] = useState(false);
  const refreshInFlightRef = useRef(false);
  const hasLoadedDataRef = useRef(false);
  const contexts = useMemo(
    () => attachSmtDivergences(
      markets.map((market) => buildMarketContext(market.symbol, market.timeframes, Date.now())),
      smtMarkets
    ),
    [markets, smtMarkets]
  );
  const [activeView, setActiveView] = useState<ViewId>("signals");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [activeSymbol, setActiveSymbol] = useState<MarketSymbol>("XAUUSD");
  const [strategyId] = useState(strategyRegistry[0].id);
  const [rules, setRules] = useState<UserRules>(() => loadUserRules());
  const [selectedSignalState, setSelectedSignalState] = useState<SelectedSignalState>({
    selectedSignalId: null,
    showSelectedSignalOnly: true
  });
  // scanContexts tüm sembollerde ~2sn sürüyor. Bu değer yalnızca aşağıdaki state'leri TOHUMLAMAK
  // için kullanılıyordu, ama useMemo her contexts/rules değişiminde (yani her 60sn'lik veri
  // yenilemesinde) yeniden koşup sonucu çöpe atıyordu: render sırasında 2sn blocking, üstelik
  // hemen ardından aynı bağımlılıklarla çalışan useEffect taramayı zaten bir kez daha yapıyor.
  // State'i boş başlatıp ilk taramayı da o effect'e bırakıyoruz: döngü başına iki tarama yerine bir.
  const [signals, setSignals] = useState<TradingSignal[]>([]);
  const [hiddenSignals, setHiddenSignals] = useState<TradingSignal[]>([]);
  const [inactiveSignals, setInactiveSignals] = useState<TradingSignal[]>([]);
  const [rejectedSetups, setRejectedSetups] = useState<RejectedSetup[]>([]);
  const [journalEntries, setJournalEntries] = useState<JournalEntry[]>(() => loadJournalEntries());
  const [telegramAlerts, setTelegramAlerts] = useState<TelegramAlertRecord[]>(() => loadTelegramAlertHistory());
  const [lastScanTime, setLastScanTime] = useState(Date.now());
  const [clockNow, setClockNow] = useState(Date.now());
  const [backtestResult, setBacktestResult] = useState(runDemoBacktest(contexts));
  const [backtestLoading, setBacktestLoading] = useState(false);
  const [backtestStrategyId, setBacktestStrategyId] = useState("crt");
  const replayWorkerRef = useRef<Worker | null>(null);
  const readyHoldRef = useRef<Record<string, ReadyHoldRecord>>({});
  const activeContext = contexts.find((context) => context.symbol === activeSymbol) ?? contexts[0];
  const activeMarket = markets.find((market) => market.symbol === activeSymbol) ?? markets[0];
  const dataHealth = useMemo(() => buildDataHealthReport(markets, dataState), [dataState, markets]);
  const visibleSignals = useMemo(() => signals.filter((signal) => ruleAllowsSignal(signal, rules)), [rules, signals]);
  const chartSignals = useMemo(() => [...visibleSignals, ...hiddenSignals], [hiddenSignals, visibleSignals]);
  const selectableSignals = useMemo(() => [...chartSignals, ...inactiveSignals], [chartSignals, inactiveSignals]);
  const allRuntimeSignals = useMemo(
    () => [...signals, ...hiddenSignals, ...inactiveSignals],
    [hiddenSignals, inactiveSignals, signals]
  );
  const selectedSignal = selectableSignals.find((signal) => signal.id === selectedSignalState.selectedSignalId) ?? null;
  const readyCount = visibleSignals.filter((signal) => signal.stage === "ready").length;
  const watchCount = visibleSignals.filter((signal) => signal.stage === "watch").length;
  const secondsToAutoRefresh = Math.max(0, Math.ceil((dataState.loadedAt + AUTO_REFRESH_MS - clockNow) / 1000));
  useEffect(() => {
    setRules((current) => current.minimumScore < MIN_VISIBLE_SIGNAL_SCORE
      ? { ...current, minimumScore: MIN_VISIBLE_SIGNAL_SCORE }
      : current);
  }, []);

  useEffect(() => {
    saveUserRules(rules);
  }, [rules]);

  useEffect(() => () => replayWorkerRef.current?.terminate(), []);

  const refreshMarketData = useCallback(async ({ background = false }: { background?: boolean } = {}) => {
    if (refreshInFlightRef.current) return;
    refreshInFlightRef.current = true;
    const shouldStayVisible = background && hasLoadedDataRef.current;
    if (shouldStayVisible) {
      setDataRefreshing(true);
    } else {
      setDataLoading(true);
    }
    try {
      // Calendar first so the contexts built from the new markets see this week's releases.
      await refreshLiveCalendar();
      const result = await loadYahooMarkets();
      setMarkets(result.markets);
      setSmtMarkets(result.smtMarkets ?? []);
      setDataState({
        source: result.source,
        feedMode: result.feedMode,
        loadedAt: result.loadedAt,
        errors: result.errors
      });
    } catch (error) {
      setMarkets(demoMarkets);
      setDataState({
        source: "demo",
        feedMode: "demo",
        loadedAt: Date.now(),
        errors: [error instanceof Error ? error.message : String(error)]
      });
    } finally {
      hasLoadedDataRef.current = true;
      setDataLoading(false);
      setDataRefreshing(false);
      refreshInFlightRef.current = false;
    }
  }, [demoMarkets]);

  useEffect(() => {
    void refreshMarketData();
  }, [refreshMarketData]);

  useEffect(() => {
    const intervalId = window.setInterval(() => setClockNow(Date.now()), 1_000);
    return () => window.clearInterval(intervalId);
  }, []);

  useEffect(() => {
    const refreshIfVisible = () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      void refreshMarketData({ background: true });
    };
    const handleVisibilityChange = () => {
      if (typeof document === "undefined") return;
      if (document.visibilityState === "visible" && Date.now() - dataState.loadedAt >= AUTO_REFRESH_MS) {
        refreshIfVisible();
      }
    };

    const intervalId = window.setInterval(refreshIfVisible, AUTO_REFRESH_MS);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityChange);
    }

    return () => {
      window.clearInterval(intervalId);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibilityChange);
      }
    };
  }, [dataState.loadedAt, refreshMarketData]);

  useEffect(() => {
    const result = scanContexts(contexts, strategyId, rules);
    const scanTime = Date.now();
    const held = mergeReadyHoldSignals(result.signals, readyHoldRef.current, scanTime);
    readyHoldRef.current = held.records;
    setSignals(held.signals);
    setHiddenSignals(result.hiddenSignals);
    setInactiveSignals(result.inactiveSignals);
    setRejectedSetups(result.rejected);
    setLastScanTime(scanTime);
  }, [contexts, rules, strategyId]);

  useEffect(() => {
    saveJournalEntries(journalEntries);
  }, [journalEntries]);

  useEffect(() => {
    setTelegramAlerts((current) => {
      const next = reconcileTelegramAlertHistory(current, allRuntimeSignals);
      return saveTelegramAlertHistory(next);
    });
  }, [allRuntimeSignals]);

  useEffect(() => {
    let active = true;
    void fetchCloudTelegramAlertHistory().then((cloudAlerts) => {
      if (!active || !cloudAlerts.length) return;
      setTelegramAlerts((current) => saveTelegramAlertHistory(
        reconcileTelegramAlertHistory(mergeTelegramAlertHistories(current, cloudAlerts), allRuntimeSignals)
      ));
    });
    return () => {
      active = false;
    };
    // Refetch the server-side alert history once per scan.
  }, [lastScanTime]);

  // Telegram alerts are sent ONLY by the server-side scanner (GitHub Actions → /api/telegram/
  // ready-alert with SCAN_TOKEN, deduped on the server). The browser used to send them itself:
  // no scan when the tab was hidden, and every device deduped separately (duplicates).

  useEffect(() => {
    setSelectedSignalState((current) => {
      if (!current.selectedSignalId) return current;
      return selectableSignals.some((signal) => signal.id === current.selectedSignalId)
        ? current
        : { selectedSignalId: null, showSelectedSignalOnly: current.showSelectedSignalOnly };
    });
  }, [selectableSignals]);

  const runScan = () => {
    const result = scanContexts(contexts, strategyId, rules);
    const scanTime = Date.now();
    const held = mergeReadyHoldSignals(result.signals, readyHoldRef.current, scanTime);
    readyHoldRef.current = held.records;
    setSignals(held.signals);
    setHiddenSignals(result.hiddenSignals);
    setInactiveSignals(result.inactiveSignals);
    setRejectedSetups(result.rejected);
    setLastScanTime(scanTime);
    const firstSignal = bestScanSignal(held.signals);
    if (firstSignal) {
      setActiveSymbol(firstSignal.symbol);
      setSelectedSignalState((current) => ({
        selectedSignalId: firstSignal.id,
        focusedTimeRange: focusChartOnSignal(firstSignal),
        showSelectedSignalOnly: current.showSelectedSignalOnly
      }));
    } else {
      clearSelection();
    }
  };

  const refreshAndScan = async () => {
    await refreshMarketData({ background: hasLoadedDataRef.current });
    runScan();
  };

  const runBacktest = (playbookId: string = backtestStrategyId) => {
    const strategy = getStrategy(playbookId);
    setBacktestStrategyId(strategy.id);
    replayWorkerRef.current?.terminate();
    const worker = new Worker(new URL("./workers/replay.worker.ts", import.meta.url), { type: "module" });
    replayWorkerRef.current = worker;
    setBacktestLoading(true);
    worker.onmessage = (event: MessageEvent<{ ok: boolean; result?: typeof backtestResult; error?: string; archive?: ReplayArchive }>) => {
      if (event.data.ok && event.data.result) setBacktestResult(event.data.result);
      if (event.data.ok && event.data.archive) saveReplayArchive(event.data.archive);
      else console.warn("Replay worker failed", event.data.error);
      setBacktestLoading(false);
      worker.terminate();
      if (replayWorkerRef.current === worker) replayWorkerRef.current = null;
    };
    worker.onerror = (event) => {
      console.warn("Replay worker failed", event.message);
      setBacktestLoading(false);
      worker.terminate();
      if (replayWorkerRef.current === worker) replayWorkerRef.current = null;
    };
    worker.postMessage({
      markets,
      smtMarkets,
      strategyId: strategy.id,
      archive: loadReplayArchive(),
      settings: {
        ...strategy.defaultSettings,
        anchor4h: "off",
        minimumRR: rules.minimumRR,
        exitMinimumRR: rules.crtExitMinimumRR,
        stopProfile: rules.stopProfile,
        useExecutionCosts: rules.useExecutionCosts,
        slippageStress: rules.slippageStress,
        maxDailyRiskPct: rules.maxDailyRiskPct,
        accountSize: rules.accountSize,
        riskPerTradePct: rules.riskPerTradePct,
        maxTradesPerDay: rules.maxTradesPerDay,
        avoidNews: rules.avoidNews
      }
    });
  };

  const clearSelection = () => {
    setSelectedSignalState((current) => ({
      selectedSignalId: null,
      showSelectedSignalOnly: current.showSelectedSignalOnly
    }));
  };

  const selectSignal = (signal: TradingSignal) => {
    setActiveSymbol(signal.symbol);
    setSelectedSignalState((current) => ({
      selectedSignalId: signal.id,
      focusedTimeRange: focusChartOnSignal(signal),
      showSelectedSignalOnly: current.showSelectedSignalOnly
    }));
    setActiveView("chart");
  };

  const openTelegramAlert = (record: TelegramAlertRecord) => {
    const signal = matchingSignalForAlert(record, selectableSignals);
    if (signal) {
      selectSignal(signal);
      return;
    }
    const market = markets.find((item) => item.symbol === record.symbol);
    if (market) setActiveSymbol(market.symbol);
    clearSelection();
    setActiveView("chart");
  };

  // Picking a pair from the chart rail switches to it and auto-opens its most tradeable setup
  // (live READY beats watch, higher score breaks ties) so the "en mantıklı CRT" shows at once.
  const selectSymbolBest = (symbol: MarketSymbol) => {
    setActiveSymbol(symbol);
    const best = chartSignals
      .filter((signal) => signal.symbol === symbol)
      .sort(compareSignalsByDecision)[0];
    if (best) {
      setSelectedSignalState((current) => ({
        selectedSignalId: best.id,
        focusedTimeRange: focusChartOnSignal(best),
        showSelectedSignalOnly: current.showSelectedSignalOnly
      }));
    } else {
      setSelectedSignalState((current) => ({ ...current, selectedSignalId: null, focusedTimeRange: undefined }));
    }
  };

  const saveSignalJournal = (signal: TradingSignal, patch: Partial<JournalEntry>) => {
    setJournalEntries((current) => upsertJournalEntry(current, signal, patch));
  };

  const deleteJournalEntry = (tradeId: string) => {
    setJournalEntries((current) => current.filter((entry) => entry.tradeId !== tradeId));
  };

  const selectAdjacentSignal = (step: 1 | -1) => {
    if (!chartSignals.length) return;
    const currentIndex = selectedSignal ? chartSignals.findIndex((signal) => signal.id === selectedSignal.id) : -1;
    const nextIndex = (currentIndex + step + chartSignals.length) % chartSignals.length;
    selectSignal(chartSignals[nextIndex]);
  };

  const dataLabel = dataLoading
    ? "yükleniyor"
    : dataRefreshing
      ? "güncelleniyor"
      : dataState.source === "yahoo-live"
        ? "canlı"
        : dataState.source === "mixed"
          ? "kısmen canlı"
          : "demo";
  const buildText = new Date(__BUILD_TIME__).toLocaleString("tr-TR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

  // Screen switch: the kit's GlassTabs (a lens travels to the chosen screen).
  const navTabs = (size: "md" | "lg") => (
    <GlassTabs
      aria-label="Ekranlar"
      size={size}
      value={activeView}
      onValueChange={setActiveView}
      highlightClassName="bg-lens"
      options={NAV.map((item) => {
        const Icon = item.icon;
        return {
          value: item.id,
          icon: <Icon size={16} aria-hidden="true" />,
          label: item.id === "signals" && readyCount > 0 ? `${item.label} ${readyCount}` : item.label
        };
      })}
    />
  );

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">KOD</div>
        <nav className="nav">{navTabs("md")}</nav>
        <div className="status">
          <span className={`chip-state ${dataState.source === "yahoo-live" ? "is-live" : "is-watch"}`} title="Sayfa açıkken veri her dakika yenilenir.">
            Veri {dataLabel}{!dataLoading && !dataRefreshing ? <span className="measured"> {secondsToAutoRefresh}s</span> : null}
          </span>
          <span className="build" title={`Bu sürüm ${new Date(__BUILD_TIME__).toLocaleString("tr-TR")} tarihinde derlendi.`}>sürüm {buildText}</span>
          <GlassButton size="md" className="w-10 !px-0" icon={<RefreshCcw aria-hidden="true" className={dataRefreshing ? "spin" : ""} />} onClick={() => void refreshAndScan()} disabled={dataLoading || dataRefreshing} aria-label="Yenile ve tara" title="Yenile ve tara" />
          <GlassButton size="md" className="w-10 !px-0" icon={<Settings aria-hidden="true" />} onClick={() => setSettingsOpen(true)} aria-label="Ayarlar" title="Ayarlar" />
        </div>
      </header>

      <main className="main">
        <Suspense fallback={<p className="empty">Yükleniyor…</p>}>
          {activeView === "signals" && (
            <SignalsView
              markets={markets}
              signals={visibleSignals}
              earlySignals={hiddenSignals}
              inactiveSignals={inactiveSignals}
              rejectedSetups={rejectedSetups}
              telegramAlerts={telegramAlerts}
              dataHealth={dataHealth}
              dataSource={dataState.source}
              dataLoading={dataLoading}
              dataErrors={dataState.errors}
              minimumRR={rules.crtExitMinimumRR}
              riskBrake={dailyBrakeMessage(journalEntries, lastScanTime || Date.now())}
              onOpenSignal={selectSignal}
              onOpenSymbol={(symbol) => {
                selectSymbolBest(symbol as MarketSymbol);
                setActiveView("chart");
              }}
              onOpenAlert={openTelegramAlert}
            />
          )}
          {activeView === "chart" && (
            <ChartView
              market={activeMarket}
              context={activeContext}
              signals={selectableSignals}
              selectedSignal={selectedSignal}
              journalEntry={selectedSignal ? journalEntries.find((entry) => entry.tradeId === selectedSignal.id) : undefined}
              symbols={markets.map((market) => market.symbol)}
              onSelectSymbol={(symbol) => selectSymbolBest(symbol as MarketSymbol)}
              onSelectSignal={selectSignal}
              onClearSelection={clearSelection}
              onStep={selectAdjacentSignal}
              onSaveJournal={saveSignalJournal}
            />
          )}
          {activeView === "history" && (
            <HistoryView
              telegramAlerts={telegramAlerts}
              backtestResult={backtestResult}
              backtestLoading={backtestLoading}
              onRunBacktest={() => runBacktest()}
              journalEntries={journalEntries}
              signals={selectableSignals}
              onSelectSignal={selectSignal}
              onDeleteJournal={deleteJournalEntry}
              onOpenAlert={openTelegramAlert}
            />
          )}
        </Suspense>
        <footer className="footnote">Analiz ve eğitim aracıdır; finansal tavsiye vermez, işlem açmaz.</footer>
      </main>
      {/* Phones: the same three screens as a floating glass tab bar at the bottom. */}
      <nav className="tabbar">{navTabs("lg")}</nav>

      {settingsOpen && (
        <div className="sheet-backdrop" onClick={() => setSettingsOpen(false)}>
          <div className="sheet" role="dialog" aria-label="Ayarlar" onClick={(event) => event.stopPropagation()}>
            <header className="sheet-head">
              <h2>Ayarlar</h2>
              <GlassButton size="md" className="w-10 !px-0" icon={<X aria-hidden="true" />} onClick={() => setSettingsOpen(false)} aria-label="Kapat" />
            </header>
            <Suspense fallback={<p className="empty">Yükleniyor…</p>}>
              <SettingsView rules={rules} onRulesChange={setRules} />
            </Suspense>
            <p className="muted small">Sürüm {new Date(__BUILD_TIME__).toLocaleString("tr-TR")}, veri {dataLabel}</p>
          </div>
        </div>
      )}
    </div>
  );
}
