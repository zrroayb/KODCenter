// Geçmiş → Site raporu (2026-12-12): how well the CRT site's boxes match Claude's own candle read,
// from the Notion table "CRT Site Karşılaştırma" (filled every weekday evening). Since 2026-12-22 a
// dashboard with two parts: "Kâr / zarar" (TradeDashboard) and "Tespit" (this table).
import { useEffect, useMemo, useState } from "react";
import { type CountRow, type ScoreRow, filterBoxes, summarizeCrtReport } from "../lib/crtReport/crtReport";
import { type CrtReportResponse, fetchCrtReport } from "../lib/crtReport/fetchCrtReport";
import { GlassTabs } from "@/components/liquid-glass";
import { Panel, type Part, PartsBar } from "./ReportCharts";
import { TradeDashboard } from "./TradeDashboard";
import { timeText } from "./ui";

const NOTION_TABLE_URL = "https://www.notion.so/4346ac6eb8e78157b4c0f33ad4255965";

const rText = (value: number | null) => (value === null ? "–" : `${value > 0 ? "+" : ""}${value.toLocaleString("tr-TR")}R`);
const rTone = (value: number | null) => (value === null ? "" : value > 0 ? "is-ok" : value < 0 ? "is-bad" : "");
const pct = (value: number | null) => (value === null ? "–" : `%${Math.round(value)}`);
const num = (value: number | null) => (value === null ? "–" : value.toLocaleString("tr-TR"));
const scoreTone = (score: number | null) => (score === null ? "" : score >= 70 ? "is-good" : score >= 40 ? "is-mid" : "is-bad");

function Bars({ title, rows, total }: { title: string; rows: CountRow[]; total: number }) {
  return (
    <section className="report-card">
      <h3 className="note-title">{title}</h3>
      <ul className="bars">
        {rows.map((row) => (
          <li key={row.label}>
            <span className="bars-label">{row.label}</span>
            <span className="bars-track" aria-hidden="true"><span className="bars-fill" style={{ width: `${total ? (row.count / total) * 100 : 0}%` }} /></span>
            <span className="bars-value">{row.count} <span className="muted">{pct(row.share)}</span></span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ScoreBars({ title, rows }: { title: string; rows: ScoreRow[] }) {
  const shown = rows.filter((row) => row.n > 0);
  return (
    <section className="report-card">
      <h3 className="note-title">{title}</h3>
      {shown.length ? (
        <ul className="bars">
          {shown.map((row) => (
            <li key={row.label}>
              <span className="bars-label">{row.label} <span className="muted">({row.n})</span></span>
              <span className="bars-track" aria-hidden="true"><span className={`bars-fill ${scoreTone(row.score)}`} style={{ width: `${row.score ?? 0}%` }} /></span>
              <span className="bars-value">{row.score === null ? "–" : `${Math.round(row.score)}/100`}</span>
            </li>
          ))}
        </ul>
      ) : <p className="empty">Veri yok.</p>}
    </section>
  );
}

export function CrtReportView() {
  const [part, setPart] = useState<"profit" | "detection">("profit");
  return (
    <div className="stack">
      <div className="page-tabs">
        <GlassTabs aria-label="Site raporu bölümü" size="sm" value={part} onValueChange={setPart} highlightClassName="bg-lens"
          options={[{ value: "profit", label: "Kâr / zarar" }, { value: "detection", label: "Tespit doğruluğu" }]} />
      </div>
      {part === "profit" ? <TradeDashboard /> : <DetectionReport />}
    </div>
  );
}

function DetectionReport() {
  const [data, setData] = useState<CrtReportResponse | null>(null);
  const [sembol, setSembol] = useState("");
  const [bas, setBas] = useState("");
  const [bit, setBit] = useState("");

  useEffect(() => {
    let alive = true;
    void fetchCrtReport().then((result) => { if (alive) setData(result); });
    return () => { alive = false; };
  }, []);

  const rows = data?.rows ?? [];
  const symbols = useMemo(() => [...new Set(rows.map((row) => row.sembol).filter(Boolean))].sort(), [rows]);
  const boxes = useMemo(() => filterBoxes(rows, { sembol, bas, bit }), [rows, sembol, bas, bit]);
  const summary = useMemo(() => summarizeCrtReport(boxes), [boxes]);

  if (!data) return <p className="empty">Yükleniyor…</p>;
  if (data.status === "disabled") {
    return (
      <div className="note">
        <h2 className="note-title">Site raporu henüz bağlı değil</h2>
        <p>Rapor, Notion’daki <a href={NOTION_TABLE_URL} target="_blank" rel="noreferrer">CRT Site Karşılaştırma</a> tablosundan okunur. Bağlamak için:</p>
        <ol className="plain-list">
          <li>Notion’da bir integration aç (Settings → Connections → Develop or manage integrations) ve token’ını kopyala.</li>
          <li>Tabloyu o integration ile paylaş (tablo sayfası → ••• → Connections).</li>
          <li>Render’da kod-center → Environment’a <code>NOTION_TOKEN</code> olarak ekle.</li>
        </ol>
      </div>
    );
  }
  if (data.status === "error") return <p className="empty">Notion’dan okunamadı ({data.error}). Biraz sonra tekrar dene.</p>;
  if (!rows.length) return <p className="empty">Tabloda henüz satır yok. Akşam raporu her hafta içi 20:47’de satır ekliyor.</p>;

  const graded = (label: string) => boxes.filter((box) => box.siteDogruMu === label).length;
  const gradeParts: Part[] = [{ label: "Doğru", count: graded("Doğru"), tone: "ok" }, { label: "Kısmen", count: graded("Kısmen"), tone: "mid" }, { label: "Hatalı", count: graded("Hatalı"), tone: "bad" }];
  const ended = (label: string) => boxes.filter((box) => box.sonuc === label).length;
  const resultParts: Part[] = [{ label: "Hedefe ulaştı", count: ended("Hedefe ulaştı"), tone: "ok" }, { label: "Stop önce", count: ended("Stop önce kırıldı"), tone: "bad" }, { label: "Açık", count: ended("Açık"), tone: "none" }];
  const mostPerDay = Math.max(1, ...summary.byDay.map((day) => day.n));
  const topError = summary.errors.find((row) => row.count > 0);
  const boxKey = (box: { kutu: string; rangeMumu: string | null }) => `${box.kutu}-${box.rangeMumu}`;
  return (
    <div className="stack">
      <p className="muted">
        Sitenin çizdiği CRT kutuları, Claude’un mum okumasıyla karşılaştırılıyor. Kaynak: <a href={NOTION_TABLE_URL} target="_blank" rel="noreferrer">Notion tablosu</a>, son okuma {timeText(Date.parse(data.fetchedAt))}.
      </p>

      <div className="form-row form">
        <label>Sembol
          <select className="report-select" value={sembol} onChange={(event) => setSembol(event.target.value)}>
            <option value="">Hepsi</option>
            {symbols.map((symbol) => <option key={symbol} value={symbol}>{symbol}</option>)}
          </select>
        </label>
        <label>Başlangıç<input type="date" value={bas} onChange={(event) => setBas(event.target.value)} /></label>
        <label>Bitiş<input type="date" value={bit} onChange={(event) => setBit(event.target.value)} /></label>
      </div>

      {boxes.length === 0 ? <p className="empty">Bu filtrede kutu yok.</p> : (
        <>
          <dl className="stats">
            <div><dt>Tespit puanı</dt><dd className={`report-score ${scoreTone(summary.score)}`}>{summary.score === null ? "–" : `${summary.score.toLocaleString("tr-TR")}/100`}</dd></div>
            <div><dt>Kutu</dt><dd>{summary.total} <span className="muted small">{summary.scored} puanlı</span></dd></div>
            <div><dt>Yön isabeti</dt><dd>{summary.directional ? `${summary.directionAgree}/${summary.directional}` : "–"} <span className="muted small">{pct(summary.directionShare)}</span></dd></div>
            <div><dt>Dolan işlem</dt><dd>{summary.trades.filled} <span className="muted small">{summary.trades.notFilled} dolmadı</span></dd></div>
            <div><dt>Toplam R</dt><dd className={rTone(summary.trades.totalR)}>{rText(summary.trades.totalR)} <span className="muted small">ort. {rText(summary.trades.avgR)}</span></dd></div>
            <div><dt>Kazanan</dt><dd>{summary.trades.closed ? `${summary.trades.wins}/${summary.trades.closed}` : "–"} <span className="muted small">{pct(summary.trades.winShare)}</span></dd></div>
            <div><dt>Hedefe ulaştı</dt><dd>{summary.target} <span className="muted small">{pct(summary.targetShare)}</span></dd></div>
            <div><dt>Stop önce kırıldı</dt><dd>{summary.stop} <span className="muted small">{pct(summary.stopShare)}</span></dd></div>
          </dl>
          <div className="report-grid">
            <Panel title="Site CRT'yi doğru buldu mu"><PartsBar name="Tespit" parts={gradeParts} /></Panel>
            <Panel title="Kutular nasıl bitti"><PartsBar name="Sonuç" parts={resultParts} /></Panel>
            <Panel title="Son günler" hint="Her satır bir gün: doğru, kısmen, hatalı kutu sayısı." wide>
              <ul className="day-parts">{summary.byDay.slice(-14).reverse().map((day) => (
                <li key={day.date}><span className="muted small">{day.date.slice(8, 10)}.{day.date.slice(5, 7)}</span>
                  <span className="parts-bar is-thin" role="img" aria-label={`${day.correct} doğru, ${day.partial} kısmen, ${day.wrong} hatalı`} style={{ width: `${(day.n / mostPerDay) * 100}%` }}>
                    {day.correct > 0 && <span className="part is-ok" style={{ flexGrow: day.correct }} />}{day.partial > 0 && <span className="part is-mid" style={{ flexGrow: day.partial }} />}{day.wrong > 0 && <span className="part is-bad" style={{ flexGrow: day.wrong }} />}
                  </span>
                  <span className="num small">{day.correct} / {day.partial} / {day.wrong}</span></li>
              ))}</ul>
            </Panel>
          </div>

          {summary.running.length > 0 && (
            <section className="stack">
              <h3 className="note-title">Devam eden işlemler ({summary.running.length})</h3>
              <div className="table-wrap">
                <table className="ledger report-ledger">
                  <thead><tr><th scope="col">Kutu</th><th scope="col">Yön</th><th scope="col" className="num">Şu anki R</th><th scope="col">Not</th></tr></thead>
                  <tbody>
                    {summary.running.map((box) => (
                      <tr key={boxKey(box)}>
                        <th scope="row" data-label="Kutu">{box.kutu} <span className="muted small">{box.sembol}</span></th>
                        <td data-label="Yön">{box.siteEtiketi || "–"}</td>
                        <td data-label="Şu anki R" className={`num ${rTone(box.r)}`}>{box.r === null ? "–" : rText(box.r)}</td>
                        <td data-label="Not" className="need">{box.not || "–"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <p className="muted small">Tespit puanı yalnız sitenin CRT'yi doğru bulup bulmadığını ölçer; stop olmak hata sayılmaz, “tükendi” kutular puanlanmaz. İşlem sonucu R ile ayrı.</p>

          {summary.byReason.length > 0 && (
            <section className="stack">
              <h3 className="note-title">Neyden kazanıyoruz, neyden kaybediyoruz</h3>
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th scope="col">Neden</th><th scope="col" className="num">Kutu</th><th scope="col" className="num">Toplam R</th><th scope="col" className="num">Ort. R</th></tr></thead>
                  <tbody>
                    {summary.byReason.map((row) => (
                      <tr key={row.label}><th scope="row">{row.label}</th><td className="num">{row.count}</td><td className={`num ${rTone(row.totalR)}`}>{rText(row.totalR)}</td><td className="num">{rText(row.avgR)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {summary.rules.length > 0 && (
            <section className="stack">
              <h3 className="note-title">Kural kontrolü (OpenMarket mumlarıyla)</h3>
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th scope="col">Kural</th><th scope="col" className="num">Uydu</th><th scope="col" className="num">Uymadı</th><th scope="col" className="num">Uymayıp stop olan</th></tr></thead>
                  <tbody>
                    {summary.rules.map((row) => (
                      <tr key={row.label}><th scope="row">{row.label}</th><td className="num">{row.ok}</td><td className="num">{row.failed}</td><td className="num">{row.failedStopped}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {topError && (
            <div className="note">
              <h2 className="note-title">En sık hata: {topError.label}</h2>
              <p>{summary.total} kutunun {topError.count} tanesinde. Hatasız kutu: {summary.clean}.</p>
              {summary.agreeButStopped > 0 && <p className="muted small">Yönü doğru okunup sonra stop olan kutu: {summary.agreeButStopped}. Bunlar tespit hatası değil, işlemin sonucu.</p>}
            </div>
          )}

          <div className="report-grid">
            <Bars title="Hata türleri (yalnız tespit)" rows={summary.errors} total={summary.scored} />
            {summary.openMarket.some((row) => row.count > 0) && <Bars title="OpenMarket'te CRT görüldü mü" rows={summary.openMarket} total={summary.openMarket.reduce((sum, row) => sum + row.count, 0)} />}
            {summary.distributions.filter((dist) => !["Site doğru mu?", "Sonuç"].includes(dist.title)).map((dist) => <Bars key={dist.title} title={dist.title} rows={dist.rows} total={summary.total} />)}
            <ScoreBars title="Süpürme zamanına göre puan" rows={summary.bySweep} />
            <ScoreBars title="Mum saatine göre puan (UTC)" rows={summary.byHour} />
            <ScoreBars title="Haftanın gününe göre puan" rows={summary.byWeekday} />
          </div>

          <details className="report-details">
            <summary>Etikete göre sonuç</summary>
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th scope="col">Site etiketi</th><th scope="col" className="num">Kutu</th><th scope="col" className="num">Hedef</th><th scope="col" className="num">Stop</th><th scope="col" className="num">Açık</th></tr></thead>
                <tbody>
                  {summary.byLabel.filter((row) => row.n > 0).map((row) => (
                    <tr key={row.label}><th scope="row">{row.label}</th><td className="num">{row.n}</td><td className="num">{row.target}</td><td className="num">{row.stop}</td><td className="num">{row.open}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>

          <details className="report-details">
            <summary>Günlük</summary>
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th scope="col">Gün</th><th scope="col" className="num">Kutu</th><th scope="col" className="num">Doğru</th><th scope="col" className="num">Kısmen</th><th scope="col" className="num">Hatalı</th><th scope="col" className="num">Puan</th></tr></thead>
                <tbody>
                  {summary.byDay.map((day) => (
                    <tr key={day.date}><th scope="row">{day.date}</th><td className="num">{day.n}</td><td className="num">{day.correct}</td><td className="num">{day.partial}</td><td className="num">{day.wrong}</td><td className="num">{day.score === null ? "–" : Math.round(day.score)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>

          <details className="report-details">
            <summary>Tüm kutular, ayrıntılı ({summary.all.length})</summary>
            <div className="table-wrap">
              <table className="ledger report-ledger">
                <thead><tr><th scope="col">Kutu</th><th scope="col">Mum (UTC)</th><th scope="col">Site</th><th scope="col">OpenMarket</th><th scope="col">Giriş</th><th scope="col">Sonuç</th><th scope="col">Neden</th><th scope="col">Uymayan kural</th><th scope="col">Not</th></tr></thead>
                <tbody>
                  {summary.all.map((box) => (
                    <tr key={boxKey(box)}>
                      <th scope="row" data-label="Kutu">{box.kutu} <span className="muted small">{box.sembol}</span></th>
                      <td data-label="Mum (UTC)">{box.mum}</td>
                      <td data-label="Site"><span className={`chip-state ${box.siteDogruMu === "Hatalı" ? "is-invalidated" : box.siteDogruMu === "Kısmen" ? "is-watch" : "is-ready"}`}>{box.siteEtiketi || "–"}: {box.siteDogruMu || "–"}</span></td>
                      <td data-label="OpenMarket">{box.openMarketCrt || box.benimOkumam || "–"}</td>
                      <td data-label="Giriş">{box.giris || "–"}</td>
                      <td data-label="Sonuç">{box.sonuc || "–"} <span className={`small ${rTone(box.r)}`}>{box.r === null ? "" : rText(box.r)}</span></td>
                      <td data-label="Neden">{box.neden.join(", ") || "–"}</td>
                      <td data-label="Uymayan kural">{box.uymayanKurallar.join(", ") || "–"}</td>
                      <td data-label="Not" className="need">{box.not || "–"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </div>
  );
}
