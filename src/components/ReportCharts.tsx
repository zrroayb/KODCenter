// Charts of Geçmiş → Site raporu. Plain SVG/HTML, theme tokens only. Every chart has a hover/focus
// readout and its numbers are also in a table, so nothing is only in a tooltip.
import { type KeyboardEvent, type PointerEvent, type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";
import type { Bucket, GroupStat, PeriodRow, Summary, Verdict } from "../lib/crtReport/tradeStats";

export const signed = (value: number, digits = 1) => `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value).toLocaleString("tr-TR", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
export const percent = (value: number) => `%${Math.round(value * 100)}`;
const dateText = (time: number) => new Date(time).toLocaleDateString("tr-TR", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export function Panel({ title, hint, wide, children }: { title: string; hint?: ReactNode; wide?: boolean; children: ReactNode }) {
  return (
    <section className={`report-card${wide ? " is-wide" : ""}`}>
      <header className="panel-head"><h3 className="note-title">{title}</h3>{hint && <p className="muted small">{hint}</p>}</header>
      {children}
    </section>
  );
}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    const read = () => setWidth(Math.max(240, node.clientWidth));
    read();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(read);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

function ticks(min: number, max: number, count = 4): number[] {
  const raw = (max - min || 1) / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((unit) => unit * power).find((unit) => unit >= raw) ?? raw;
  const list: number[] = [];
  for (let value = Math.ceil(min / step) * step; value <= max + step / 1e6; value += step) list.push(Math.round(value * 1e6) / 1e6 + 0);
  return list;
}

// Running total of R, trade by trade.
export function EquityChart({ summary }: { summary: Summary }) {
  const [ref, width] = useWidth();
  const [active, setActive] = useState<number | null>(null);
  const height = 260; const left = 44; const right = 64; const top = 12; const bottom = 26;
  const { curve } = summary;
  const values = [0, ...curve.map((point) => point.total)];
  const min = Math.min(...values); const max = Math.max(...values, min + 1);
  const x = (index: number) => left + ((index + 1) / Math.max(curve.length, 1)) * (width - left - right);
  const y = (value: number) => top + ((max - value) / (max - min)) * (height - top - bottom);
  const line = `M${left},${y(0)}${curve.map((point, index) => `L${x(index).toFixed(1)},${y(point.total).toFixed(1)}`).join("")}`;
  const last = curve.length - 1;
  const point = active === null ? undefined : curve[Math.min(active, last)];
  const move = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const share = (event.clientX - box.left - left) / (width - left - right);
    setActive(Math.max(0, Math.min(last, Math.round(share * curve.length) - 1)));
  };
  const key = (event: KeyboardEvent<SVGSVGElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    setActive((now) => Math.max(0, Math.min(last, (now ?? last) + (event.key === "ArrowLeft" ? -1 : 1))));
  };
  const tipLeft = point ? Math.min(width - 190, Math.max(0, x(Math.min(active!, last)) - 90)) : 0;
  return (
    <div className="plot" ref={ref}>
      <svg width={width} height={height} role="img" tabIndex={0} aria-label={`Biriken R: ${curve.length} işlem sonunda ${signed(summary.total)}R. Ok tuşlarıyla işlem işlem gez.`}
        onPointerMove={move} onPointerDown={move} onPointerLeave={() => setActive(null)} onBlur={() => setActive(null)} onKeyDown={key}>
        {ticks(min, max, 5).map((tick) => (
          <g key={tick}><line className={tick === 0 ? "axis-zero" : "grid-line"} x1={left} x2={width - right} y1={y(tick)} y2={y(tick)} /><text className="axis-text" x={left - 8} y={y(tick)} dy="0.32em" textAnchor="end">{signed(tick, 0)}</text></g>
        ))}
        <path className="equity-area" d={`${line}L${x(last)},${y(0)}Z`} />
        <path className="equity-line" d={line} />
        <circle className="equity-dot" cx={x(last)} cy={y(curve[last].total)} r={4.5} />
        <text className="direct-label" x={x(last) + 10} y={y(curve[last].total)} dy="0.32em">{signed(summary.total)}R</text>
        <text className="axis-text" x={left} y={height - 6}>{dateText(curve[0].time)}</text>
        <text className="axis-text" x={width - right} y={height - 6} textAnchor="end">{dateText(curve[last].time)}</text>
        {point && <><line className="crosshair" x1={x(Math.min(active!, last))} x2={x(Math.min(active!, last))} y1={top} y2={height - bottom} /><circle className="equity-dot" cx={x(Math.min(active!, last))} cy={y(point.total)} r={4.5} /></>}
      </svg>
      {point && (
        <div className="plot-tip" style={{ left: tipLeft }} aria-live="polite">
          <strong>{signed(point.total)}R</strong>
          <span>{Math.min(active!, last) + 1}. işlem, {dateText(point.time)}</span>
          <span>{point.trade.symbol} {point.trade.tf.toUpperCase()} {point.trade.direction}: {signed(point.trade.r, 2)}R</span>
          <span>Tepeden düşüş: {signed(point.drawdown)}R</span>
        </div>
      )}
    </div>
  );
}

const VERDICT_TEXT: Record<Verdict, string> = { "kârlı": "Kârlı", "zararlı": "Zararlı", "belirsiz": "Belirsiz", "az işlem": "Az işlem" };

// Average R per trade with its 95% range. A range that crosses zero means "not proven either way".
export function RangeChart({ rows, name }: { rows: GroupStat[]; name: string }) {
  const solid = rows.filter((row) => row.n > 1);
  const bound = Math.min(3, Math.max(0.5, ...solid.flatMap((row) => [Math.abs(row.low), Math.abs(row.high)]), ...rows.map((row) => Math.abs(row.avg))));
  const at = (value: number) => 50 + (Math.max(-bound, Math.min(bound, value)) / bound) * 50;
  return (
    <div className="range-chart" role="table" aria-label={`${name}: işlem başı R`}>
      <div className="range-row is-head" role="row">
        <span role="columnheader">{name}</span><span className="range-scale" role="columnheader" aria-label="işlem başı R"><i>−{bound.toLocaleString("tr-TR", { maximumFractionDigits: 1 })}</i><i>0</i><i>+{bound.toLocaleString("tr-TR", { maximumFractionDigits: 1 })}</i></span>
        <span role="columnheader" className="num">Ort. R</span><span role="columnheader" className="num">Toplam</span><span role="columnheader" className="num">Kazanma</span><span role="columnheader">Sonuç</span>
      </div>
      {rows.map((row) => (
        <div className={`range-row${row.verdict === "az işlem" ? " is-thin" : ""}`} role="row" key={row.label} title={`${row.label}: ${row.n} işlem, ort. ${signed(row.avg, 2)}R, %95 aralık ${signed(row.low, 2)} ile ${signed(row.high, 2)}R`}>
          <span role="rowheader">{row.label} <span className="muted">{row.n}</span></span>
          <span className="range-track" aria-hidden="true">
            {row.n > 1 && <span className="range-span" style={{ left: `${at(row.low)}%`, right: `${100 - at(row.high)}%` }} />}
            <span className={`range-dot ${row.avg >= 0 ? "is-plus" : "is-minus"}`} style={{ left: `${at(row.avg)}%` }} />
          </span>
          <span role="cell" className="num">{signed(row.avg, 2)}</span><span role="cell" className="num">{signed(row.total)}</span><span role="cell" className="num">{percent(row.winRate)}</span>
          <span role="cell" className={`verdict is-${row.verdict === "kârlı" ? "ok" : row.verdict === "zararlı" ? "bad" : "none"}`}>{VERDICT_TEXT[row.verdict]}</span>
        </div>
      ))}
    </div>
  );
}

type Column = { key: string; label: string; value: number; tip: string };
// Columns from a zero line: up = plus, down = minus.
function Columns({ rows, format, label, everyLabel }: { rows: Column[]; format: (value: number) => string; label: string; everyLabel?: boolean }) {
  const [ref, width] = useWidth();
  const [active, setActive] = useState<number | null>(null);
  const id = useId();
  const height = 210; const top = 20; const bottom = 26; const left = 34;
  const min = Math.min(0, ...rows.map((row) => row.value)); const max = Math.max(0, ...rows.map((row) => row.value), min + 1);
  const pad = min < 0 ? 14 : 0;
  const y = (value: number) => top + ((max - value) / (max - min)) * (height - top - bottom - pad);
  const band = (width - left) / rows.length;
  const bar = Math.min(24, Math.max(3, band - 2));
  const skip = everyLabel ? 1 : Math.max(1, Math.ceil(78 / band));
  const best = rows.reduce((top_, row, index) => (row.value > rows[top_].value ? index : top_), 0);
  const worst = rows.reduce((low, row, index) => (row.value < rows[low].value ? index : low), 0);
  const shape = (row: Column, index: number) => {
    const x0 = left + band * index + (band - bar) / 2; const x1 = x0 + bar; const y0 = y(0); const y1 = y(row.value);
    const r = Math.min(4, bar / 2, Math.abs(y1 - y0)); const dir = y1 < y0 ? 1 : -1;
    return `M${x0},${y0}V${y1 + dir * r}Q${x0},${y1} ${x0 + r},${y1}H${x1 - r}Q${x1},${y1} ${x1},${y1 + dir * r}V${y0}Z`;
  };
  return (
    <div className="plot" ref={ref}>
      <svg width={width} height={height} role="group" aria-labelledby={id}>
        <title id={id}>{label}</title>
        {ticks(min, max, 3).map((tick) => <g key={tick}><line className={tick === 0 ? "axis-zero" : "grid-line"} x1={left} x2={width} y1={y(tick)} y2={y(tick)} /><text className="axis-text" x={left - 6} y={y(tick)} dy="0.32em" textAnchor="end">{tick.toLocaleString("tr-TR")}</text></g>)}
        {rows.map((row, index) => (
          <g key={row.key} tabIndex={0} role="img" aria-label={row.tip} className={`col${active === index ? " is-active" : ""}`}
            onPointerEnter={() => setActive(index)} onPointerLeave={() => setActive(null)} onFocus={() => setActive(index)} onBlur={() => setActive(null)}>
            <rect x={left + band * index} y={0} width={band} height={height - bottom} fill="transparent" />
            {row.value !== 0 && <path className={row.value > 0 ? "col-plus" : "col-minus"} d={shape(row, index)} />}
            {(everyLabel || index === best || index === worst) && row.value !== 0 && <text className="direct-label is-small" x={left + band * (index + 0.5)} y={row.value > 0 ? y(row.value) - 6 : y(row.value) + 14} textAnchor="middle">{format(row.value)}</text>}
            {index % skip === 0 && left + band * (index + 0.5) < width - 20 && <text className="axis-text" x={left + band * (index + 0.5)} y={height - 6} textAnchor="middle">{row.label}</text>}
          </g>
        ))}
      </svg>
      {active !== null && rows[active] && <div className="plot-tip" style={{ left: Math.min(width - 190, Math.max(0, left + band * active - 80)) }}><span>{rows[active].tip}</span></div>}
    </div>
  );
}

export function PeriodChart({ rows }: { rows: PeriodRow[] }) {
  const short = (label: string) => label.replace(/(\d)\. çeyrek 20(\d\d)/, "Ç$1 '$2").replace(/ 20(\d\d)$/, " '$1");
  return <Columns label="Döneme göre toplam R" format={(value) => signed(value)} rows={rows.map((row) => ({ key: row.key, label: short(row.label), value: row.total, tip: `${row.label}: ${signed(row.total)}R, ${row.n} işlem` }))} />;
}

// How often each result size came up. Loss buckets are drawn in the loss colour, same baseline.
export function HistogramChart({ rows }: { rows: Bucket[] }) {
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  const max = Math.max(1, ...rows.map((row) => row.count));
  return (
    <ul className="bars">
      {rows.map((row) => (
        <li key={row.label}>
          <span className="bars-label">{row.label}</span>
          <span className="bars-track" aria-hidden="true"><span className={`bars-fill ${row.from < -0.001 ? "is-bad" : "is-good"}`} style={{ width: `${(row.count / max) * 100}%` }} /></span>
          <span className="bars-value">{row.count} <span className="muted">{percent(total ? row.count / total : 0)}</span></span>
        </li>
      ))}
    </ul>
  );
}

export type Part = { label: string; count: number; tone: "ok" | "ok-soft" | "bad" | "mid" | "none" };
// One whole split into parts; the legend carries name, count and share.
export function PartsBar({ parts, name }: { parts: Part[]; name: string }) {
  const shown = parts.filter((part) => part.count > 0);
  const total = shown.reduce((sum, part) => sum + part.count, 0);
  if (!total) return <p className="empty">Veri yok.</p>;
  return (
    <div className="parts" role="group" aria-label={name}>
      <div className="parts-bar" aria-hidden="true">{shown.map((part) => <span key={part.label} className={`part is-${part.tone}`} style={{ flexGrow: part.count }} title={`${part.label}: ${part.count} (${percent(part.count / total)})`} />)}</div>
      <ul className="parts-legend">{shown.map((part) => <li key={part.label}><i className={`part-key is-${part.tone}`} aria-hidden="true" />{part.label} <strong>{part.count}</strong> <span className="muted">{percent(part.count / total)}</span></li>)}</ul>
    </div>
  );
}

// Average R per row × column; colour strength = size of the average, faded when there are few trades.
export function HeatTable({ rows, cols, cell, corner }: { rows: string[]; cols: string[]; cell: (row: string, col: string) => GroupStat; corner: string }) {
  return (
    <div className="table-wrap">
      <table className="heat">
        <thead><tr><th scope="col">{corner}</th>{cols.map((col) => <th scope="col" key={col}>{col}</th>)}</tr></thead>
        <tbody>{rows.map((row) => (
          <tr key={row}><th scope="row">{row}</th>{cols.map((col) => {
            const stat = cell(row, col);
            if (!stat.n) return <td key={col} className="muted">–</td>;
            const strength = Math.min(1, Math.abs(stat.avg) / 0.8) * 48 + 6;
            return (
              <td key={col} style={{ background: `color-mix(in oklab, var(${stat.avg >= 0 ? "--color-ok" : "--color-bad"}) ${Math.round(strength)}%, var(--color-paper-2))` }} title={`${row}, ${col}: ${stat.n} işlem, toplam ${signed(stat.total)}R, kazanma ${percent(stat.winRate)}`}>
                <strong>{signed(stat.avg, 2)}</strong><span>{stat.n} işlem{stat.n < 30 ? ", az" : ""}</span>
              </td>
            );
          })}</tr>
        ))}</tbody>
      </table>
    </div>
  );
}
