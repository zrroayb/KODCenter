import { useEffect, useMemo, useRef } from "react";
import {
  createChart,
  ColorType,
  CrosshairMode,
  LineStyle,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp
} from "lightweight-charts";
import type { ChartBreakLevel, ChartCrtRange } from "../lib/charts/crtRange";
import type { Candle } from "../lib/ict/types";
import { closedHtfCandles } from "../lib/strategies/crt/htfCrt";
import { formatPrice } from "../lib/ict/format";

type CrtLiteChartProps = {
  candles: Candle[];
  title?: string;
  height?: number;
  // The engine's authoritative direction (single source; see CLAUDE.md §6).
  bias?: "long" | "short" | "neutral";
  // This tab's own CRT range (previous closed candle of THIS timeframe). Nothing else is drawn
  // about ranges — no other timeframe's lines, no break/status overlays.
  crtRange?: ChartCrtRange;
  rangeLabel?: string;
  // "C2 oluşuyor…" / "C3 · … işlem mumu" — where we are in the 3-candle cycle.
  phaseText?: string;
  // Selected signal's plan: entry / stop / T1 EQ (half + break-even) / T2 DOL.
  plan?: { entry: number; stopLoss: number; targets: number[] };
  // The confirmation-TF level a candle must close beyond (ChoCH / True MSS) and its header text.
  breakLevel?: ChartBreakLevel;
  breakText?: string;
  // Mark Candle 1 / 2 / 3 on the candles — only when this chart IS the range timeframe (on a lower
  // timeframe a "C1" marker would sit on one small candle of the higher candle).
  cycleMarkers?: boolean;
};

// App Candle.time is ms; lightweight-charts wants seconds.
function toSeconds(ms: number): UTCTimestamp {
  return Math.floor(ms / 1000) as UTCTimestamp;
}

// Closed + forming candles, ascending, unique times (setData requires it).
function cleanCandles(candles: Candle[]) {
  const seen = new Set<number>();
  const out: { time: UTCTimestamp; open: number; high: number; low: number; close: number }[] = [];
  for (const c of [...candles].sort((a, b) => a.time - b.time)) {
    const t = toSeconds(c.time);
    if (seen.has(t)) continue;
    seen.add(t);
    out.push({ time: t, open: c.open, high: c.high, low: c.low, close: c.close });
  }
  return out;
}

// A few empty bars to the right so the range lines visibly run into the current period.
const RIGHT_PAD_BARS = 6;

const BIAS_META: Record<"long" | "short" | "neutral", { text: string; color: string }> = {
  long: { text: "Yön: long", color: "#089981" },
  short: { text: "Yön: short", color: "#f23645" },
  neutral: { text: "Yön: nötr", color: "#97a3bd" }
};

const RANGE_COLOR = "#c9d1e0";
// Break level (ChoCH / True MSS) — dataviz accent, distinct from the gold range.
const BREAK_COLOR = "#3987e5";
// Open zoomed on the recent bars (not the whole history): last N candles + the right pad.
const VISIBLE_BARS = 90;
// With a CRT range the view opens on THAT cycle: a few candles of context before Candle 1, never
// fewer than MIN_VISIBLE_BARS in view. 90 bars of trend squeezed a 4H/1D range into a few pixels.
const CONTEXT_BARS_BEFORE_C1 = 20;
const MIN_VISIBLE_BARS = 40;

export function CrtLiteChart({ candles, title, height = 460, bias, crtRange, rangeLabel, phaseText, plan, breakLevel, breakText, cycleMarkers }: CrtLiteChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const rangeSeriesRef = useRef<Array<ISeriesApi<"Line">>>([]);
  const breakSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);

  const data = useMemo(() => cleanCandles(candles), [candles]);
  // Whitespace bars after the last candle (same spacing as the last two bars).
  const padded = useMemo(() => {
    if (data.length < 2) return data;
    const step = data[data.length - 1].time - data[data.length - 2].time;
    const last = data[data.length - 1].time;
    const pad = Array.from({ length: RIGHT_PAD_BARS }, (_, i) => ({ time: (last + step * (i + 1)) as UTCTimestamp }));
    return [...data, ...pad];
  }, [data]);

  // Build the chart once.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const chart = createChart(el, {
      layout: { background: { type: ColorType.Solid, color: "#0c0f13" }, textColor: "#a3abb8", fontFamily: "Atkinson Hyperlegible Mono, ui-monospace, monospace" },
      grid: { vertLines: { color: "rgba(151,163,189,0.06)" }, horzLines: { color: "rgba(151,163,189,0.06)" } },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: "rgba(151,163,189,0.18)" },
      timeScale: { borderColor: "rgba(151,163,189,0.18)", timeVisible: true, secondsVisible: false },
      // Explicit locale: an odd browser language (e.g. "C" on some Linux setups) made the chart throw RangeError.
      localization: { locale: "tr-TR" },
      autoSize: true,
      // Phones: a vertical swipe on the chart scrolls the page instead of being swallowed by the chart.
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false }
    });
    const series = chart.addCandlestickSeries({
      upColor: "#089981",
      downColor: "#f23645",
      borderUpColor: "#0bb195",
      borderDownColor: "#f23645",
      wickUpColor: "#0a9981",
      wickDownColor: "#f23645"
    });
    const rangeLine = (style: LineStyle, width: 1 | 2) => chart.addLineSeries({
      color: RANGE_COLOR,
      lineWidth: width,
      lineStyle: style,
      lastValueVisible: true,
      priceLineVisible: false,
      crosshairMarkerVisible: false
    });
    rangeSeriesRef.current = [rangeLine(LineStyle.Solid, 2), rangeLine(LineStyle.Dotted, 1), rangeLine(LineStyle.Solid, 2)];
    breakSeriesRef.current = chart.addLineSeries({
      color: BREAK_COLOR,
      lineWidth: 2,
      lineStyle: LineStyle.Dashed,
      lastValueVisible: true,
      priceLineVisible: false,
      crosshairMarkerVisible: false
    });
    chartRef.current = chart;
    seriesRef.current = series;
    return () => {
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
      rangeSeriesRef.current = [];
      breakSeriesRef.current = null;
    };
  }, []);

  // Candles. The view opens on the active CRT (Candle 1 with some context), else the last bars.
  const focusTime = crtRange ? toSeconds(crtRange.time) : undefined;
  useEffect(() => {
    const series = seriesRef.current;
    const timeScale = chartRef.current?.timeScale();
    if (!series || !timeScale) return;
    series.setData(padded);
    const last = padded.length - 1;
    let from = last - RIGHT_PAD_BARS - VISIBLE_BARS;
    if (focusTime !== undefined) {
      const c1 = padded.findIndex((bar) => bar.time >= focusTime);
      if (c1 >= 0) from = Math.min(c1 - CONTEXT_BARS_BEFORE_C1, last - MIN_VISIBLE_BARS);
    }
    if (from > 0) timeScale.setVisibleLogicalRange({ from, to: last });
    else timeScale.fitContent();
  }, [padded, focusTime]);

  // Candle 1 / 2 / 3 markers (range timeframe only). C3: C1 = the range candle, C2 = the last closed
  // candle (the sweep), C3 = the forming one. C2 phase: C1 = the last closed, C2 = the forming one.
  const markers = useMemo(() => {
    if (!cycleMarkers || !crtRange || !candles.length) return [];
    const sorted = [...candles].sort((a, b) => a.time - b.time);
    const lastClosed = closedHtfCandles(sorted).at(-1);
    const forming = sorted.at(-1) !== lastClosed ? sorted.at(-1) : undefined;
    const marks: Array<{ time: number; text: string }> = [{ time: crtRange.time, text: "C1" }];
    if (crtRange.phase === "c3") {
      if (lastClosed && lastClosed.time !== crtRange.time) marks.push({ time: lastClosed.time, text: "C2" });
      if (forming) marks.push({ time: forming.time, text: "C3" });
    } else if (forming) {
      marks.push({ time: forming.time, text: "C2" });
    }
    return marks;
  }, [cycleMarkers, crtRange?.time, crtRange?.phase, candles]);
  useEffect(() => {
    const series = seriesRef.current;
    if (!series) return;
    series.setMarkers(markers.map((mark) => ({
      time: toSeconds(mark.time),
      position: "aboveBar" as const,
      color: mark.text === "C3" ? "#3987e5" : RANGE_COLOR,
      shape: "arrowDown" as const,
      text: mark.text
    })));
  }, [markers, padded]);

  // This tab's CRT range: High / EQ / Low from the reference candle to the right edge.
  useEffect(() => {
    const [highSeries, eqSeries, lowSeries] = rangeSeriesRef.current;
    if (!highSeries || !eqSeries || !lowSeries) return;
    const end = padded[padded.length - 1]?.time;
    if (!crtRange || end === undefined) {
      highSeries.setData([]);
      eqSeries.setData([]);
      lowSeries.setData([]);
      return;
    }
    const refTime = toSeconds(crtRange.time);
    const firstBar = padded.find((bar) => bar.time >= refTime) ?? padded[0];
    const start = firstBar.time;
    const tag = rangeLabel ?? "CRT";
    const segment = (value: number) => (end > start ? [{ time: start, value }, { time: end, value }] : [{ time: start, value }]);
    highSeries.applyOptions({ title: `${tag} H` });
    eqSeries.applyOptions({ title: `${tag} EQ` });
    lowSeries.applyOptions({ title: `${tag} L` });
    highSeries.setData(segment(crtRange.high));
    eqSeries.setData(segment(crtRange.eq));
    lowSeries.setData(segment(crtRange.low));
  }, [crtRange?.high, crtRange?.low, crtRange?.eq, crtRange?.time, rangeLabel, padded]);

  // The break the setup waits for: from the swing candle to the right edge.
  useEffect(() => {
    const series = breakSeriesRef.current;
    if (!series) return;
    const end = padded[padded.length - 1]?.time;
    if (!breakLevel || end === undefined) {
      series.setData([]);
      return;
    }
    const swingTime = toSeconds(breakLevel.time);
    const start = (padded.find((bar) => bar.time >= swingTime) ?? padded[0]).time;
    series.applyOptions({
      title: breakLevel.done ? "KIRILDI ✓" : `KIRILIM ${breakLevel.side === "above" ? "↑" : "↓"}`,
      lineStyle: breakLevel.done ? LineStyle.Dotted : LineStyle.Dashed
    });
    series.setData(end > start ? [{ time: start, value: breakLevel.level }, { time: end, value: breakLevel.level }] : [{ time: start, value: breakLevel.level }]);
  }, [breakLevel?.level, breakLevel?.time, breakLevel?.side, breakLevel?.done, padded]);

  // Selected signal's plan: Entry / Stop / T1 EQ (half, stop -> BE) / T2 DOL. Single-target plans
  // (continuation) draw only the exit.
  const planEntry = plan?.entry;
  const planStop = plan?.stopLoss;
  const planEq = plan && plan.targets.length > 1 ? plan.targets[0] : undefined;
  const planExit = plan ? plan.targets[1] ?? plan.targets[0] : undefined;
  useEffect(() => {
    const series = seriesRef.current;
    if (!series) return;
    const line = (price: number | undefined, color: string, lineTitle: string, style: LineStyle) =>
      typeof price === "number" && Number.isFinite(price)
        ? series.createPriceLine({ price, color, lineWidth: 1, lineStyle: style, axisLabelVisible: true, title: lineTitle })
        : null;
    const lines = [
      line(planEntry, "#e6e9ef", "GİRİŞ", LineStyle.Solid),
      line(planStop, "#f23645", "STOP", LineStyle.Solid),
      line(planEq, "#8b95a8", "T1 EQ %50, BE", LineStyle.Dashed),
      line(planExit, "#089981", "ÇIKIŞ", LineStyle.Solid)
    ];
    return () => {
      for (const l of lines) if (l) series.removePriceLine(l);
    };
  }, [planEntry, planStop, planEq, planExit]);

  const biasMeta = bias ? BIAS_META[bias] : null;

  return (
    <div className="crt-lite-chart">
      <div className="crt-lite-chart__head">
        <span className="crt-lite-chart__title">{title ?? "CRT"}</span>
        {crtRange ? (
          <span className="crt-lite-chart__range">
            <span>{rangeLabel ?? "CRT"} Candle 1</span>
            <span>H <span className="measured">{formatPrice(crtRange.high)}</span></span>
            <span>EQ <span className="measured">{formatPrice(crtRange.eq)}</span></span>
            <span>L <span className="measured">{formatPrice(crtRange.low)}</span></span>
          </span>
        ) : null}
        {biasMeta ? (
          <span className={`crt-lite-chart__bias is-${bias}`}>
            {biasMeta.text}
          </span>
        ) : null}
      </div>
      {phaseText ? <div className={`crt-lite-chart__phase ${crtRange?.phase ?? ""}`}>{phaseText}</div> : null}
      {breakText ? <div className={`crt-lite-chart__phase break ${breakLevel?.done ? "done" : ""}`}>{breakText}</div> : null}
      <div ref={containerRef} style={{ width: "100%", height }} />
    </div>
  );
}
