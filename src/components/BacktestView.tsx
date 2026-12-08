import { useState } from "react";
import { RefreshCcw } from "lucide-react";
import type { BacktestResult } from "../lib/analytics/performance";
import { fetchGeminiReplayReview, type GeminiReplayReviewResponse } from "../lib/gemini/replayReview";
import { formatPrice } from "../lib/ict/format";

function reasonText(reason: string) {
  if (reason === "clean-model") return "Temiz model";
  if (reason === "dol-be") return "DOL tam çıkış (EQ'da BE)";
  if (reason === "eq-full") return "EQ tam çıkış";
  if (reason === "eq-then-be") return "EQ sonra BE";
  if (reason === "dol-missed") return "DOL gelmedi";
  if (reason === "stop-too-tight") return "Stop / risk problemi";
  if (reason === "no-follow-through") return "Momentum EQ'ya taşımadı";
  if (reason === "be-scratch") return "BE scratch (0R)";
  if (reason === "event-risk") return "Event riski";
  if (reason === "range-chop") return "Range / chop";
  if (reason === "htf-conflict") return "HTF ters";
  if (reason === "partial-htf-conflict") return "HTF kısmi ters (D veya 4H)";
  if (reason === "entry-not-filled") return "Entry dolmadı";
  if (reason === "entry-expired") return "Retest emri zaman aşımı";
  if (reason === "expired") return "Süre doldu";
  return "Bilinmeyen";
}

function verdictText(verdict: string) {
  if (verdict === "edge") return "Edge";
  if (verdict === "avoid") return "Uzak dur";
  if (verdict === "neutral") return "Nötr";
  if (verdict === "needs-data") return "Az veri";
  if (verdict === "tighten") return "Sıkılaştır";
  if (verdict === "keep") return "Koru";
  if (verdict === "relax") return "Gevşet";
  return "İncele";
}

function managementVerdictText(item: { live: boolean; verdict: string; deltaR: number }) {
  if (item.live) return "Canlı model";
  if (item.verdict === "needs-data") return "Az veri";
  if (item.verdict === "better") return `Daha iyi (+${item.deltaR.toFixed(2)}R)`;
  if (item.verdict === "worse") return `Daha kötü (${item.deltaR.toFixed(2)}R)`;
  return "Benzer";
}

function plainAiCommentary(value: string): string {
  return value
    .replace(/\*\*/g, "")
    .replace(/^\s*[-*]\s+/gm, "")
    .trim();
}

export function BacktestView({ result, onRun, loading = false }: { result: BacktestResult; onRun: (strategyId?: string) => void; loading?: boolean; strategyId?: string }) {
  const [aiReview, setAiReview] = useState<GeminiReplayReviewResponse>({ status: "disabled", reason: "Henüz yorum alınmadı." });
  const [aiLoading, setAiLoading] = useState(false);
  const replay = result.replay;
  const minimumReliableSample = 20;
  const sampleReliable = Boolean(replay && replay.triggeredTrades >= minimumReliableSample);
  const metrics = replay ? [
    ["Ölçülen trade", `${replay.triggeredTrades}`],
    ["Expectancy", `${replay.expectancyR.toFixed(2)}R`],
    ["Profit factor", result.profitFactor.toFixed(2)],
    ["Max drawdown", `${result.maxDrawdown.toFixed(2)}R`],
    ["Win rate", `${result.winRate.toFixed(1)}%`],
    ["Veri güveni", sampleReliable ? "Ölçülebilir" : "Ön sonuç"]
  ] : [
    // Before the replay worker answers there is only the first-paint seed (the visible signals'
    // own outcomes): a handful of trades, never a result. It used to read "3 işlem · %100 · PF 2.85".
    ["Ön tahmin", `${result.totalTrades} işlem`],
    ["Durum", loading ? "Replay hesaplanıyor" : "Replay henüz çalışmadı"]
  ];
  const runAiReview = async () => {
    if (!replay || aiLoading) return;
    setAiLoading(true);
    setAiReview({ status: "disabled", reason: "Gemini replay datasını okuyor." });
    try {
      setAiReview(await fetchGeminiReplayReview(result));
    } finally {
      setAiLoading(false);
    }
  };
  return (
    <div className="replay">
      <div className="replay-head">
        <div>
          <h2>{replay ? `Son ${replay.availableDays.toFixed(0)} günün replay'i` : "Replay: son 1-2 ay, canlı kurallarla"}</h2>
          <p className="muted">Motor geçmiş mumlarda canlı tarama gibi oynatılır; her READY canlı çıkış kuralıyla (T1 EQ %50 + BE, T2 DOL) puanlanır.</p>
        </div>
        <div className="seg">
          {replay && <button type="button" onClick={runAiReview} disabled={aiLoading}>{aiLoading ? "AI okuyor…" : "AI yorumu"}</button>}
          <button type="button" className="on" onClick={() => onRun()} disabled={loading}><RefreshCcw className={loading ? "spin" : ""} size={14} /> {loading ? "Çalışıyor…" : "Replay çalıştır"}</button>
        </div>
      </div>
      <dl className="stats">{metrics.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      {replay && (
        <>
          <p className={`banner ${sampleReliable ? "" : "warn"}`}>
            <strong>{sampleReliable ? "Örneklem yeterli" : `Ön sonuç · ${replay.triggeredTrades}/${minimumReliableSample}`}</strong>{" "}
            {sampleReliable ? "Kural karşılaştırmaları değerlendirilebilir." : "Bu veriyle sembol kapatılmaz veya strateji kuralı değiştirilmez."}
          </p>
          <p className="muted">
            {replay.liveReadyEntries} READY · {replay.watchAlerts} WATCH · {replay.tp1Trades + replay.tp2Trades} hedef / {replay.stoppedTrades} stop · toplam {replay.totalR.toFixed(2)}R
          </p>
          {replay.sampleWarning && <p className="banner warn">{replay.sampleWarning}</p>}
          <div className="ai-box">
            <h3>AI replay yorumu</h3>
            {aiReview.commentary
              ? <p>{plainAiCommentary(aiReview.commentary)}</p>
              : <p className="muted">{aiReview.reason ?? "Replay çalıştır, sonra AI'a yorumlat."}</p>}
          </div>
          <div className="exit-compare">
            <h3>Çıkış modeli karşılaştırması</h3>
            <p className="muted">Aynı girişler, aynı mumlar — yalnız çıkış kuralı farklı.</p>
            {replay.exitSample?.archived && (
              <p className="muted">
                Örnek: bu tarayıcıda biriken {replay.exitSample.trades} kapanmış işlem
                {replay.exitSample.since ? ` (${new Date(replay.exitSample.since).toLocaleDateString("tr-TR")} itibarıyla)` : ""}.
              </p>
            )}
            {replay.managementDecision && (
              <div className="progress-line">
                <div className="progress"><span style={{ width: `${Math.min(100, (replay.managementDecision.sample / replay.managementDecision.required) * 100)}%` }} /></div>
                <strong>{replay.managementDecision.sample}/{replay.managementDecision.required} işlem</strong>
                <p className="muted">{replay.managementDecision.summary}</p>
              </div>
            )}
            {(replay.managementScenarios ?? []).length > 0 ? (
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>Model</th><th>Beklenti</th><th>Toplam</th><th>Kazanç / BE / Kayıp</th><th>Max DD</th></tr></thead>
                  <tbody>
                    {(replay.managementScenarios ?? []).map((item) => (
                      <tr key={item.id} className={item.live ? "live" : ""}>
                        <td><strong>{item.label}</strong>{item.live && <span className="badge stage-ready">canlı</span>}<small className="muted block">{item.description}</small></td>
                        <td>{item.expectancyR.toFixed(2)}R</td>
                        <td>{item.totalR.toFixed(2)}R</td>
                        <td>%{item.winRate.toFixed(0)} / %{item.scratchRate.toFixed(0)} / %{item.lossRate.toFixed(0)}</td>
                        <td>{item.maxDrawdown.toFixed(2)}R{!item.live && item.verdict !== "needs-data" ? <small className="muted block">{managementVerdictText(item)}</small> : null}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted">Karşılaştırma için tetiklenen CRT işlemi yok.</p>
            )}
          </div>
          <details className="more">
            <summary>Detaylı replay analizi</summary>
            <div className="more-body deep">
          <div className="strategy-learning-list replay-diagnosis-list">
            <strong>Replay teşhisi</strong>
            {replay.replayDiagnosis.map((item) => (
              <div key={item}>
                <span>{item}</span>
              </div>
            ))}
          </div>
          <div className="strategy-learning-list replay-filter-list">
            <strong>Filtre denemesi</strong>
            {replay.filterScenarios.map((item) => (
              <div key={item.id}>
                <span>{item.label}</span>
                <b>{verdictText(item.verdict)} · {item.expectancyR.toFixed(2)}R · PF {item.profitFactor.toFixed(2)}</b>
                <small>{item.triggered}/{item.sample} tetik · WR {item.winRate.toFixed(1)}% · DD {item.maxDrawdown.toFixed(2)}R · {item.description}</small>
              </div>
            ))}
          </div>
          <div className="strategy-learning-list replay-review-measurements">
            <strong>30+ işlem incelemesi ölçümleri</strong>
            {replay.reviewMeasurements ? (
              <>
                <div>
                  <span>EQ-RR (T1: EQ'da %50 kâr + kalan stop BE; T2 DOL'da)</span>
                  <b>ort. {replay.reviewMeasurements.eqRr.mean.toFixed(2)}R · {replay.reviewMeasurements.eqRr.sample} işlem</b>
                  <small>{replay.reviewMeasurements.eqRr.below1} işlem &lt;1R · {replay.reviewMeasurements.eqRr.below1_5} işlem &lt;1.5R — EQ çok yakınsa T1 kârı küçük kalır ve stop erken BE'ye gelir.</small>
                </div>
                {replay.reviewMeasurements.unfilled && (
                  <div>
                    <span>Dolmayan girişlerin bıraktığı para</span>
                    <b>{replay.reviewMeasurements.unfilled.count} emir dolmadı · karşı-olgu {replay.reviewMeasurements.unfilled.cfTotalR.toFixed(2)}R</b>
                    <small>{replay.reviewMeasurements.unfilled.withCounterfactual} ölçülebilir · ort. {replay.reviewMeasurements.unfilled.cfAvgR.toFixed(2)}R · {replay.reviewMeasurements.unfilled.cfWins} kazanan — retest beklerken kaçan işlemler kapanıştan girilseydi.</small>
                  </div>
                )}
                {replay.reviewMeasurements.clusterDays.slice(0, 5).map((group) => (
                  <div key={`${group.day}-${group.cluster}-${group.exposure}`}>
                    <span>Küme günü · {group.day} · {group.cluster} ({group.exposure})</span>
                    <b>{group.trades} işlem aynı yönde · {group.totalR.toFixed(2)}R</b>
                    <small>{group.symbols.join(", ")} — korele risk tek -2R freniyle taşındı.</small>
                  </div>
                ))}
                {!replay.reviewMeasurements.clusterDays.length && (
                  <div><span>Küme günü</span><b>yok</b><small>Aynı gün aynı yönde ≥2 korele işlem oluşmadı.</small></div>
                )}
                {replay.reviewMeasurements.gradeBuckets.map((bucket) => (
                  <div key={`grade-${bucket.grade}`}>
                    <span>Grade {bucket.grade}</span>
                    <b>{bucket.trades} işlem · {bucket.expectancyR.toFixed(2)}R/işlem</b>
                    <small>toplam {bucket.totalR.toFixed(2)}R — sizing eğrisi doğrulaması.</small>
                  </div>
                ))}
                {replay.reviewMeasurements.killzoneBuckets.map((bucket) => (
                  <div key={`kz-${bucket.session}`}>
                    <span>Killzone {bucket.session}</span>
                    <b>{bucket.trades} işlem · {bucket.expectancyR.toFixed(2)}R/işlem</b>
                    <small>toplam {bucket.totalR.toFixed(2)}R — konfluens-değil-veto kararının katkısı.</small>
                  </div>
                ))}
              </>
            ) : <p className="muted-note">Replay çalıştırınca ölçümler burada birikir.</p>}
          </div>
          <div className="strategy-learning-list replay-symbol-list">
            <strong>Symbol bazlı sonuç</strong>
            {replay.bySymbol.map((row) => (
              <div key={row.symbol}>
                <span>{row.symbol}</span>
                <b>{row.watchAlerts} WATCH · {row.readyAlerts} replay entry</b>
                <small>{row.triggeredTrades} tetik · {row.totalR.toFixed(2)}R · ort. kalite {row.avgScore.toFixed(0)} · win {row.winRate.toFixed(1)}%</small>
              </div>
            ))}
            {!replay.bySymbol.length && <p className="muted-note">Bu ay hiç setup adayı oluşmadı; veri/saat aralığı veya strateji filtresi kontrol edilmeli.</p>}
          </div>
          <div className="strategy-learning-list replay-breakdown-list">
            <strong>Setup kırılımı</strong>
            {replay.setupBreakdowns.slice(0, 10).map((item) => (
              <div key={item.key}>
                <span>{item.label}</span>
                <b>{verdictText(item.verdict)} · {item.expectancyR.toFixed(2)}R · WR {item.winRate.toFixed(1)}%</b>
                <small>{item.sample} örnek · MFE {item.avgMfeR.toFixed(2)}R · MAE {item.avgMaeR.toFixed(2)}R · {item.note}</small>
              </div>
            ))}
            {!replay.setupBreakdowns.length && <p className="muted-note">Kırılım için yeterli replay trade yok.</p>}
          </div>
          <div className="strategy-learning-list replay-calibration-list">
            <strong>Kalibrasyon önerisi</strong>
            {replay.calibration.map((item) => (
              <div key={`${item.label}-${item.value}-${item.verdict}`}>
                <span>{item.label}</span>
                <b>{verdictText(item.verdict)} · {item.value}</b>
                <small>{item.detail}</small>
              </div>
            ))}
          </div>
          <div className="strategy-learning-list replay-watch-reason-list">
            <strong>WATCH neden kaldı?</strong>
            {replay.watchReasonSummary.map((item) => (
              <div key={item.reason}>
                <span>{item.reason}</span>
                <b>{item.count} WATCH</b>
                <small>Bu madde çok tekrar ediyorsa entry şartı fazla sıkı, veri kötü ya da chart gerçekten hazır değil.</small>
              </div>
            ))}
            {!replay.watchReasonSummary.length && <p className="muted-note">WATCH sebebi yok; replay entry listesine bak.</p>}
          </div>
          <div className="strategy-learning-list replay-failure-list">
            <strong>Neden patladı / neden dolmadı?</strong>
            {replay.failureReasons.slice(0, 6).map((item) => (
              <div key={item.reason}>
                <span>{reasonText(item.reason)}</span>
                <b>{item.count} kez · {item.totalR.toFixed(2)}R</b>
                <small>Bu sebep artıyorsa ilgili filtre READY yerine WATCH olmalı.</small>
              </div>
            ))}
            {!replay.failureReasons.length && <p className="muted-note">Kayıp sebebi yok; ya trade yok ya da sonuçlar pozitif.</p>}
          </div>
          <div className="journal-entry-list replay-failure-case-list">
            <strong>Patlayan örnekler</strong>
            {replay.failureCases.slice(0, 8).map((trade) => (
              <div key={trade.id}>
                <strong>{trade.symbol} {trade.direction.toUpperCase()} · READY · {trade.status.toUpperCase()} · {trade.rMultiple.toFixed(2)}R</strong>
                <span>{new Date(trade.signalTime).toLocaleString()} · {trade.entrySource}/{trade.entryStatus} · {trade.sessionReference ?? "NONE"}→{trade.sessionTrigger ?? trade.session} · PD {trade.premiumDiscount} · HTF {trade.dailyBias}/{trade.h4Bias}</span>
                <small>MFE {trade.maxFavorableR.toFixed(2)}R · MAE {trade.maxAdverseR.toFixed(2)}R · RR {trade.rr.toFixed(2)} · {reasonText(trade.outcomeReason)}</small>
                <small>{trade.diagnosis}</small>
              </div>
            ))}
            {!replay.failureCases.length && <p className="muted-note">Negatif örnek yok; daha uzun pencereyle doğrula.</p>}
          </div>
          <div className="journal-entry-list replay-trade-list">
            {replay.trades.slice(0, 8).map((trade) => (
              <div key={trade.id}>
                <strong>{trade.symbol} {trade.direction.toUpperCase()} · LIVE READY · {trade.status.toUpperCase()} · {trade.rMultiple.toFixed(2)}R</strong>
                <span>{new Date(trade.signalTime).toLocaleString()} · kalite {trade.grade}/{trade.score} · {trade.entrySource}/{trade.stopSource}</span>
                <small>Entry {formatPrice(trade.entry)} · SL {formatPrice(trade.stopLoss)} · DOL {formatPrice(trade.target)} · MFE {trade.maxFavorableR.toFixed(2)}R · MAE {trade.maxAdverseR.toFixed(2)}R · {reasonText(trade.outcomeReason)} · {trade.note}</small>
              </div>
            ))}
            {!replay.trades.length && <p className="muted-note">Son 1 ayda replay entry tetiklenmedi; WATCH sayısına ve şartlara bak.</p>}
          </div>
          <div className="journal-entry-list replay-candidate-list">
            <strong>Aylık setup akışı</strong>
            {replay.candidates.slice(0, 18).map((candidate) => (
              <div key={candidate.id}>
                <strong>{candidate.symbol} {candidate.direction.toUpperCase()} · {candidate.stage.toUpperCase()} · Kalite {candidate.grade}/{candidate.score}</strong>
                <span>{new Date(candidate.signalTime).toLocaleString()} · {candidate.entrySource}/{candidate.entryStatus} · {candidate.sessionReference ?? "NONE"}→{candidate.sessionTrigger ?? "OUTSIDE"} · {candidate.governance}/{candidate.actionWindow}</span>
                {candidate.entryStatus === "fallback"
                  ? <small>Henüz plan yok · {candidate.decision}</small>
                  : <small>Entry {formatPrice(candidate.entry)} · SL {formatPrice(candidate.stopLoss)} · DOL {formatPrice(candidate.target)} · RR {candidate.rr.toFixed(2)} · {candidate.decision}</small>}
                {candidate.reasons.length > 0 && <small>Eksik: {candidate.reasons.slice(0, 3).join(" · ")}</small>}
              </div>
            ))}
            {!replay.candidates.length && <p className="muted-note">Replay scan çalıştı ama aday kaydı yok. Bu durumda veri warmup veya rule filtreleri çok sıkı olabilir.</p>}
          </div>
            </div>
          </details>
        </>
      )}
    </div>
  );
}
