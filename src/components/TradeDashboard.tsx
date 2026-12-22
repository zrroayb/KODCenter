// Geçmiş → Site raporu → Kâr / zarar (2026-12-22): where the rules make and lose money, live Telegram trades
// or the long backtest, with the same filters and the same maths (lib/crtReport/tradeStats.ts).
import { useEffect, useMemo, useState } from "react";
import backtest from "../data/backtestTrades.json";
import { fetchLiveTrades } from "../lib/crtReport/fetchCrtReport";
import {
  ASSETS, ENOUGH, TFS, byPeriod, filterTrades, groupBy, groupStat, rHistogram, summarizeTrades, tradesFromAlerts, tradesFromBacktest,
  type BacktestFile, type GroupStat, type ReportTrade, type TradeSource, type TradeStatus
} from "../lib/crtReport/tradeStats";
import { EquityChart, HeatTable, HistogramChart, Panel, PartsBar, PeriodChart, RangeChart, percent, signed } from "./ReportCharts";
import { DirTag } from "./ui";

const TEST_TRADES = tradesFromBacktest(backtest as BacktestFile);
const TEST_END = Math.max(...TEST_TRADES.map((trade) => trade.time));
const STATUS: Record<TradeStatus, string> = { tp2: "T2 hedef", tp1: "T1, kalanı stop", stopped: "Stop", breakeven: "Başabaş", open: "Süre doldu" };
const PERIODS: Array<[number, string]> = [[0, "Tümü"], [30, "30 gün"], [90, "90 gün"], [365, "1 yıl"]];
const PAGE = 50;

function Choice({ label, value, options, onChange }: { label: string; value: string; options: Array<[string, string]>; onChange: (value: string) => void }) {
  return <label>{label}<select className="report-select" value={value} onChange={(event) => onChange(event.target.value)}>{options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}</select></label>;
}

function Headline({ stat, symbols }: { stat: GroupStat; symbols: GroupStat[] }) {
  const sorted = [...symbols].sort((a, b) => b.total - a.total);
  const best = sorted[0]; const worst = sorted[sorted.length - 1];
  const tone = stat.verdict === "kârlı" ? "Kâr istatistiksel olarak sıfırın üstünde." : stat.verdict === "zararlı" ? "Zarar istatistiksel olarak sıfırın altında."
    : stat.verdict === "belirsiz" ? "Aralık sıfırı kapsıyor: kâr ya da zarar henüz kanıtlı değil." : `${ENOUGH} işlemden az: karar için yetersiz.`;
  return (
    <div className="note">
      <h2 className="note-title">{stat.n} işlemde {signed(stat.total)}R, işlem başı {signed(stat.avg, 2)}R</h2>
      <p>{tone} {stat.n > 1 && <>%95 aralık: {signed(stat.low, 2)} ile {signed(stat.high, 2)}R.</>}</p>
      {symbols.length > 1 && best && worst && <p className="muted">En çok kazandıran {best.label} ({signed(best.total)}R, {best.n} işlem), en zayıf {worst.label} ({signed(worst.total)}R, {worst.n} işlem).</p>}
    </div>
  );
}

function TradeTable({ trades }: { trades: ReportTrade[] }) {
  const [limit, setLimit] = useState(PAGE);
  const rows = [...trades].sort((a, b) => b.time - a.time);
  return (
    <details className="report-details">
      <summary>İşlem listesi ({trades.length})</summary>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th scope="col">Giriş (UTC)</th><th scope="col">Sembol</th><th scope="col">TF</th><th scope="col">Yön</th><th scope="col">Sonuç</th><th scope="col" className="num">Plan RR</th><th scope="col" className="num">En iyi R</th><th scope="col" className="num">R</th></tr></thead>
          <tbody>{rows.slice(0, limit).map((trade) => (
            <tr key={`${trade.time}-${trade.symbol}-${trade.tf}-${trade.direction}`}>
              <td className="measured">{new Date(trade.time).toISOString().slice(0, 16).replace("T", " ")}</td><th scope="row">{trade.symbol}</th><td>{trade.tf.toUpperCase()}</td><td><DirTag direction={trade.direction} /></td>
              <td>{STATUS[trade.status]}</td><td className="num">{trade.rr.toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td><td className="num">{trade.best === null ? "–" : signed(trade.best, 2)}</td><td className={`num ${trade.r > 0 ? "is-ok" : trade.r < 0 ? "is-bad" : ""}`}>{signed(trade.r, 2)}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      {rows.length > limit && <button type="button" className="btn" onClick={() => setLimit(limit + PAGE)}>{Math.min(PAGE, rows.length - limit)} işlem daha</button>}
    </details>
  );
}

export function TradeDashboard() {
  const [source, setSource] = useState<TradeSource>("test");
  const [live, setLive] = useState<ReportTrade[] | null | undefined>(undefined);
  const [asset, setAsset] = useState("");
  const [symbol, setSymbol] = useState("");
  const [tf, setTf] = useState("");
  const [direction, setDirection] = useState("");
  const [days, setDays] = useState(0);
  const [now] = useState(() => Date.now());

  useEffect(() => {
    let alive = true;
    void fetchLiveTrades().then((records) => { if (alive) setLive(records ? tradesFromAlerts(records) : null); });
    return () => { alive = false; };
  }, []);

  const all = source === "test" ? TEST_TRADES : live ?? [];
  const symbols = useMemo(() => Array.from(new Set(all.filter((trade) => !asset || trade.asset === asset).map((trade) => trade.symbol))).sort(), [all, asset]);
  const picked = useMemo(() => filterTrades(all, { asset, symbol, tf, direction, days }, source === "test" ? TEST_END : now), [all, asset, symbol, tf, direction, days, source, now]);
  // Live trades still running are not a result yet; in the backtest "open" means closed at the time limit.
  const trades = useMemo(() => (source === "live" ? picked.filter((trade) => trade.status !== "open") : picked), [picked, source]);
  const running = picked.length - trades.length;
  const summary = useMemo(() => summarizeTrades(trades), [trades]);
  const bySymbol = useMemo(() => groupBy(trades, (trade) => trade.symbol).sort((a, b) => b.total - a.total), [trades]);
  const groups = useMemo(() => [
    ...groupBy(trades, (trade) => trade.asset, ASSETS),
    ...groupBy(trades, (trade) => trade.tf.toUpperCase(), ["4H", "1D", "1W", "1M"]),
    ...groupBy(trades, (trade) => (trade.direction === "long" ? "Long" : "Short"), ["Long", "Short"])
  ], [trades]);
  const count = (status: TradeStatus) => trades.filter((trade) => trade.status === status).length;
  
  return (
    <div className="stack">
      <div className="form-row form">
        <Choice label="Veri" value={source} onChange={(value) => { setSource(value as TradeSource); setSymbol(""); }} options={[["test", "Geçmiş test (2–4 yıl)"], ["live", "Canlı (Telegram)"]]} />
        <Choice label="Dönem" value={String(days)} onChange={(value) => setDays(Number(value))} options={PERIODS.map(([key, text]) => [String(key), text])} />
        <Choice label="Varlık" value={asset} onChange={(value) => { setAsset(value); setSymbol(""); }} options={[["", "Hepsi"], ...ASSETS.map((item) => [item, item] as [string, string])]} />
        <Choice label="Sembol" value={symbol} onChange={setSymbol} options={[["", "Hepsi"], ...symbols.map((item) => [item, item] as [string, string])]} />
        <Choice label="CRT" value={tf} onChange={setTf} options={[["", "Hepsi"], ...TFS.map((item) => [item, item.toUpperCase()] as [string, string])]} />
        <Choice label="Yön" value={direction} onChange={setDirection} options={[["", "Hepsi"], ["long", "Long"], ["short", "Short"]]} />
      </div>
      <p className="muted small">
        {source === "test"
          ? `Kuralların geçmiş mumlardaki sonucu, "piyasaya ters işlem yok" kuralından önceki hâliyle (yenisi ölçülüyor): kripto son 4 yıl, FX, altın ve Nasdaq son 2 yıl. Ölçüm ${backtest.measured}. Gerçek işlem değildir; kurallar bu veriye bakılarak seçildi, canlı sonuç daha zayıf olabilir.`
          : "Telegram'a giden ve sonuçlanan her işlem, gönderildiği gün geçerli olan çıkış kuralıyla."}{" "}
        R: risk birimi, stop = −1R. Masraf düşülmedi.{running > 0 && ` ${running} işlem hâlâ açık, sayılmadı.`}
      </p>

      {source === "live" && live === undefined ? <p className="empty">Yükleniyor…</p>
        : source === "live" && live === null ? <p className="empty">Canlı sonuçlar okunamadı. Sayfayı yenile ya da geçmiş teste bak.</p>
        : !trades.length ? <p className="empty">Bu filtrede sonuçlanmış işlem yok.</p> : (
          <>
            <Headline stat={summary} symbols={bySymbol} />
            <dl className="stats">
              <div><dt>Toplam R</dt><dd className={summary.total > 0 ? "is-ok" : summary.total < 0 ? "is-bad" : ""}>{signed(summary.total)}</dd></div>
              <div><dt>İşlem başı R</dt><dd>{signed(summary.avg, 2)}</dd></div>
              <div><dt>İşlem</dt><dd>{summary.n}</dd></div>
              <div><dt>Kazanma</dt><dd>{percent(summary.winRate)} <span className="muted small">{summary.breakEvenRate === null ? "" : `başabaş ${percent(summary.breakEvenRate)}`}</span></dd></div>
              <div><dt>Ort. kazanç / kayıp</dt><dd>{signed(summary.avgWin, 2)} <span className="muted small">{signed(-summary.avgLoss, 2)}R</span></dd></div>
              <div><dt>Kâr faktörü</dt><dd>{summary.profitFactor === null ? "–" : summary.profitFactor.toLocaleString("tr-TR", { maximumFractionDigits: 2 })}</dd></div>
              <div><dt>En derin düşüş</dt><dd>{signed(-summary.maxDrawdown)}R</dd></div>
              <div><dt>Üst üste kayıp</dt><dd>{summary.losingStreak}</dd></div>
            </dl>

            <div className="report-grid">
              <Panel title="Biriken R" hint="Her nokta bir işlem. Yukarı gidiyorsa kazanıyoruz." wide><EquityChart summary={summary} /></Panel>
              <Panel title="Döneme göre R" hint="Kazanç birkaç aya mı sıkışmış, yayılmış mı?" wide><PeriodChart rows={byPeriod(trades)} /></Panel>
              <Panel title="Nerede kazanıyoruz" hint={`Nokta: işlem başı ortalama R. Çizgi: %95 güven aralığı. Çizgi sıfırı kesiyorsa sonuç kanıtlı değil. ${ENOUGH} işlemden azı “az işlem”.`} wide><RangeChart name="Grup" rows={groups} /></Panel>
              <Panel title="Sembol sembol" hint="Toplam R'a göre sıralı." wide><RangeChart name="Sembol" rows={bySymbol} /></Panel>
              <Panel title="Varlık ve CRT" hint="İşlem başı ortalama R."><HeatTable corner="Varlık" rows={ASSETS.filter((item) => trades.some((trade) => trade.asset === item))} cols={["1D", "1W", "1M"]} cell={(row, col) => groupStat("", trades.filter((trade) => trade.asset === row && trade.tf.toUpperCase() === col))} /></Panel>
              <Panel title="Varlık ve yön" hint="İşlem başı ortalama R."><HeatTable corner="Varlık" rows={ASSETS.filter((item) => trades.some((trade) => trade.asset === item))} cols={["Long", "Short"]} cell={(row, col) => groupStat("", trades.filter((trade) => trade.asset === row && trade.direction === col.toLowerCase()))} /></Panel>
              <Panel title="İşlemler nasıl bitti" wide><PartsBar name="Bitiş" parts={[
                { label: STATUS.tp2, count: count("tp2"), tone: "ok" }, { label: STATUS.tp1, count: count("tp1"), tone: "ok-soft" }, { label: STATUS.open, count: count("open"), tone: "none" },
                { label: STATUS.breakeven, count: count("breakeven"), tone: "mid" }, { label: STATUS.stopped, count: count("stopped"), tone: "bad" }]} /></Panel>
              <Panel title="Sonuçların dağılımı" hint="Hangi büyüklükte kaç işlem var." wide><HistogramChart rows={rHistogram(trades)} /></Panel>
            </div>
            <TradeTable key={`${source}-${asset}-${symbol}-${tf}-${direction}-${days}`} trades={trades} />
          </>
        )}
    </div>
  );
}
