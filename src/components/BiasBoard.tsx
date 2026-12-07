import { Minus, TrendingDown, TrendingUp } from "lucide-react";
import { formatPrice } from "../lib/ict/format";
import { CLUSTER_LABEL, CLUSTER_ORDER, clusterOf, type SymbolCluster } from "../lib/ict/symbols";
import type { ICTBias, MarketContext, MarketSymbol, StructuralBiasRead } from "../lib/ict/types";

// Yapı şeridi: her sembolün 1D/4H yapısal okuması (HH/HL, LH/LL) tek bakışta. Bu bir BİLGİDİR, işlem
// yönü değildir: CRT'de yön motorun (D/W/M CRT + HTF trend, CLAUDE.md §6 "tek yön kaynağı = motor"),
// bu yüzden metin "LONG/SHORT tarafı" değil "yükseliş/düşüş yapısı" der (2026-12-07).
// Kaynak `detectStructuralBias` — yapı çelişkiliyse NÖTR der.

const TF_ORDER: Array<{ key: keyof MarketContext["biasDetail"]; label: string }> = [
  { key: "monthly", label: "1M" },
  { key: "weekly", label: "1W" },
  { key: "daily", label: "1D" },
  { key: "h4", label: "4H" },
  { key: "h1", label: "1H" }
];

const PATTERN_LABEL: Record<StructuralBiasRead["pattern"], string> = {
  uptrend: "HH + HL yükseliş",
  downtrend: "LH + LL düşüş",
  expanding: "genişleyen range",
  contracting: "daralan range",
  unclear: "yapı yok"
};

function biasClass(bias: ICTBias): string {
  return bias === "bullish" ? "bullish" : bias === "bearish" ? "bearish" : "neutral";
}

function BiasIcon({ bias }: { bias: ICTBias }) {
  if (bias === "bullish") return <TrendingUp size={14} />;
  if (bias === "bearish") return <TrendingDown size={14} />;
  return <Minus size={14} />;
}

// Gün yönü = 1D yapısal okuma; 4H onu teyit ediyorsa güçlü, çelişiyorsa çatışma denir.
function dayRead(detail: MarketContext["biasDetail"]): { bias: ICTBias; note: string } {
  const daily = detail.daily;
  const h4 = detail.h4;
  if (daily.bias === "neutral") return { bias: "neutral", note: `1D ${PATTERN_LABEL[daily.pattern]} — yön yok` };
  if (h4.bias === "neutral") return { bias: daily.bias, note: `1D ${PATTERN_LABEL[daily.pattern]}, 4H nötr` };
  if (h4.bias === daily.bias) return { bias: daily.bias, note: `1D + 4H aynı yönde (${daily.confidence})` };
  return { bias: daily.bias, note: "1D ile 4H çatışıyor — LTF onayı şart" };
}

export function BiasBoard({
  contexts,
  activeSymbol,
  onSelectSymbol
}: {
  contexts: MarketContext[];
  activeSymbol: MarketSymbol;
  onSelectSymbol: (symbol: MarketSymbol) => void;
}) {
  if (!contexts.length) return null;
  const reads = contexts.map((context) => ({ context, day: dayRead(context.biasDetail) }));
  const bullish = reads.filter((item) => item.day.bias === "bullish").length;
  const bearish = reads.filter((item) => item.day.bias === "bearish").length;
  const neutral = reads.length - bullish - bearish;
  // Küme içinde güçlü okumalar önce gelsin ki göz önce en net olana gitsin.
  const convictionRank = (item: (typeof reads)[number]) =>
    (item.day.bias === "neutral" ? 0 : 1) * 10 + { strong: 3, moderate: 2, weak: 1 }[item.context.biasDetail.daily.confidence];
  const grouped = CLUSTER_ORDER
    .map((cluster) => {
      const items = reads
        .filter((item) => clusterOf(item.context.symbol) === cluster)
        .sort((a, b) => convictionRank(b) - convictionRank(a) || a.context.symbol.localeCompare(b.context.symbol));
      const long = items.filter((item) => item.day.bias === "bullish").length;
      const short = items.filter((item) => item.day.bias === "bearish").length;
      const consensus = long && !short
        ? { text: `${long} yükseliş — tek yönlü`, className: "bullish" }
        : short && !long
          ? { text: `${short} düşüş — tek yönlü`, className: "bearish" }
          : long || short
            ? { text: `${long} yükseliş / ${short} düşüş — karışık`, className: "mixed" }
            : { text: "yapı net değil", className: "neutral" };
      return { cluster: cluster as SymbolCluster, items, consensus };
    })
    .filter((group) => group.items.length);
  const active = reads.find((item) => item.context.symbol === activeSymbol) ?? reads[0];
  const activeDaily = active.context.biasDetail.daily;
  const invalidation = active.day.bias === "bullish"
    ? activeDaily.protectedLow
    : active.day.bias === "bearish"
      ? activeDaily.protectedHigh
      : undefined;

  return (
    <article className="panel bias-board">
      <header className="bias-board-head">
        <div>
          <span className="eyebrow">1D + 4H yapı · bilgi (yön motordan)</span>
          <h2 className={biasClass(active.day.bias)}>
            <BiasIcon bias={active.day.bias} /> {active.context.symbol} · {active.day.bias === "bullish" ? "yükseliş yapısı" : active.day.bias === "bearish" ? "düşüş yapısı" : "yapı net değil"}
          </h2>
          <p>{active.day.note}. {activeDaily.reasons[0]}</p>
        </div>
        <div className="bias-board-counts">
          <span className="bullish"><strong>{bullish}</strong> yükseliş</span>
          <span className="bearish"><strong>{bearish}</strong> düşüş</span>
          <span className="neutral"><strong>{neutral}</strong> nötr</span>
        </div>
      </header>

      <div className="bias-active-tfs" aria-label={`${active.context.symbol} zaman dilimi yönleri`}>
        {TF_ORDER.map(({ key, label }) => {
          const read = active.context.biasDetail[key];
          return (
            <span className={`bias-tf ${biasClass(read.bias)}`} key={label} title={read.reasons[0]}>
              <small>{label}</small>
              <BiasIcon bias={read.bias} />
            </span>
          );
        })}
        {invalidation !== undefined && (
          <span className="bias-invalidation">
            <small>Yapı bozulur</small>
            <strong>{formatPrice(invalidation)}</strong>
          </span>
        )}
      </div>

      {/* Korelasyon kümesine göre gruplanır: aynı kümedeki semboller aynı makro bahsi paylaşır,
          böylece "tüm dolar kompleksi aynı yönde mi" tek bakışta görünür (korelasyon riski). */}
      <div className="bias-cluster-list">
        {grouped.map(({ cluster, items, consensus }) => (
          <div className="bias-cluster" key={cluster}>
            <div className="bias-cluster-head">
              <small>{CLUSTER_LABEL[cluster]}</small>
              <span className={consensus.className}>{consensus.text}</span>
            </div>
            <div className="bias-symbol-grid">
              {items.map(({ context, day }) => (
                <button
                  className={`bias-symbol ${biasClass(day.bias)} ${context.symbol === activeSymbol ? "active" : ""}`}
                  key={context.symbol}
                  onClick={() => onSelectSymbol(context.symbol)}
                  title={`${day.note}. ${context.biasDetail.daily.reasons[0]}`}
                  type="button"
                >
                  <BiasIcon bias={day.bias} />
                  <span>{context.symbol}</span>
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </article>
  );
}
