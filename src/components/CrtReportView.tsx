// Geçmiş → Site raporu (2026-12-12): how well the CRT site's boxes match Claude's own candle read,
// from the Notion table "CRT Site Karşılaştırma" (filled every weekday evening). Plain CSS bars and
// tables, no chart library: the point is to see which mistake the site makes most.
import { useEffect, useMemo, useState } from "react";
import { type CountRow, type ScoreRow, filterBoxes, summarizeCrtReport } from "../lib/crtReport/crtReport";
import { type CrtReportResponse, fetchCrtReport } from "../lib/crtReport/fetchCrtReport";
import { timeText } from "./ui";

const NOTION_TABLE_URL = "https://www.notion.so/4346ac6eb8e78157b4c0f33ad4255965";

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

  const topError = summary.errors.find((row) => row.count > 0);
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
            <div><dt>Site puanı</dt><dd className={`report-score ${scoreTone(summary.score)}`}>{summary.score === null ? "–" : `${summary.score.toLocaleString("tr-TR")}/100`}</dd></div>
            <div><dt>Kutu</dt><dd>{summary.total}</dd></div>
            <div><dt>Yön isabeti</dt><dd>{summary.directional ? `${summary.directionAgree}/${summary.directional}` : "–"} <span className="muted small">{pct(summary.directionShare)}</span></dd></div>
            <div><dt>Hatalı</dt><dd>{summary.wrong} <span className="muted small">{pct(summary.wrongShare)}</span></dd></div>
            <div><dt>Hedefe ulaştı</dt><dd>{summary.target} <span className="muted small">{pct(summary.targetShare)}</span></dd></div>
            <div><dt>Stop önce kırıldı</dt><dd>{summary.stop} <span className="muted small">{pct(summary.stopShare)}</span></dd></div>
            <div><dt>Ort. range</dt><dd>{num(summary.avgWidth)}</dd></div>
          </dl>

          {topError && (
            <div className="note">
              <h2 className="note-title">En sık hata: {topError.label}</h2>
              <p>{summary.total} kutunun {topError.count} tanesinde ({pct(topError.share)}). Hatasız kutu: {summary.clean}.</p>
              {summary.agreeButStopped > 0 && <p className="muted small">Yönü doğru okunup sonra stop olan kutu: {summary.agreeButStopped}. Bunlar tespit hatası değil, işlemin sonucu.</p>}
            </div>
          )}

          <div className="report-grid">
            <Bars title="Hata türleri" rows={summary.errors} total={summary.total} />
            {summary.distributions.map((dist) => <Bars key={dist.title} title={dist.title} rows={dist.rows} total={summary.total} />)}
            <ScoreBars title="Süpürme zamanına göre puan" rows={summary.bySweep} />
            <ScoreBars title="Mum saatine göre puan (UTC)" rows={summary.byHour} />
            <ScoreBars title="Haftanın gününe göre puan" rows={summary.byWeekday} />
          </div>

          <section className="stack">
            <h3 className="note-title">Etikete göre sonuç</h3>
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
          </section>

          <section className="stack">
            <h3 className="note-title">Günlük</h3>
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
          </section>

          <section className="stack">
            <h3 className="note-title">Sitenin yanıldığı kutular {summary.misses.length}</h3>
            {summary.misses.length ? (
              <div className="table-wrap">
                <table className="ledger report-ledger">
                  <thead><tr><th scope="col">Kutu</th><th scope="col">Mum (UTC)</th><th scope="col">Site</th><th scope="col">Claude</th><th scope="col">Sonuç</th><th scope="col">Hata</th><th scope="col">Not</th></tr></thead>
                  <tbody>
                    {summary.misses.map((box) => (
                      <tr key={`${box.kutu}-${box.rangeMumu}`}>
                        <th scope="row" data-label="Kutu">{box.kutu} <span className="muted small">{box.sembol}</span></th>
                        <td data-label="Mum (UTC)">{box.mum}</td>
                        <td data-label="Site"><span className={`chip-state ${box.siteDogruMu === "Hatalı" ? "is-invalidated" : "is-watch"}`}>{box.siteEtiketi || "–"} · {box.siteDogruMu}</span></td>
                        <td data-label="Claude">{box.benimOkumam || "–"}</td>
                        <td data-label="Sonuç">{box.sonuc || "–"}</td>
                        <td data-label="Hata">{box.hataTurleri.join(", ") || "–"}</td>
                        <td data-label="Not" className="need">{box.not || "–"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p className="empty">Bu filtrede site hiç yanılmamış.</p>}
          </section>
        </>
      )}
    </div>
  );
}
