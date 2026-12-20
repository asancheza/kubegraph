import { useEffect, useRef } from "react";
import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";
import { alignedSeries, histogramBins, latestValues, rangePosition, seriesLabel, type Panel } from "./panels";
import { numeric, type Snapshot } from "./model";
import type { Theme } from "./theme";

function format(value: number | null): string {
  if (value === null) return "No sample";
  if (value !== 0 && (Math.abs(value) < .001 || Math.abs(value) >= 1e12)) return value.toExponential(3);
  return value.toLocaleString(undefined, { maximumSignificantDigits: 4 });
}
export default function PanelChart({ panel, snapshot, theme }: { panel: Panel; snapshot: Snapshot; theme: Theme }) {
  const host = useRef<HTMLDivElement>(null);
  const samples = snapshot.metrics[0]?.samples ?? [];
  const hasData = samples.some(s => s.values?.some(([, value]) => numeric(value) !== null));
  const temporal = panel.visualization === "line" || panel.visualization === "area";
  const values = !temporal && panel.visualization !== "histogram" ? latestValues(samples, panel.unit, panel.legend) : [];
  const bins = panel.visualization === "histogram" ? histogramBins(samples, panel.unit) : [];
  const scale = Math.max(0, ...values.map(s => Math.abs(s.value ?? 0))) || 1;
  const min = Math.min(0, ...values.map(s => (s.value ?? 0) / scale));
  const max = Math.max(0, ...values.map(s => (s.value ?? 0) / scale));
  const span = max - min || 1, zero = -min / span * 100;
  const gaugeMin = panel.gaugeMin ?? 0, gaugeMax = panel.gaugeMax ?? 100;
  const unit = panel.unit === "bytes" ? "MiB" : panel.unit === "percent" ? "%" : panel.unit === "number" ? "" : panel.unit;
  useEffect(() => {
    if (!host.current || !hasData || !temporal) return;
    const data = alignedSeries(samples, panel.unit);
    const styles = getComputedStyle(document.documentElement);
    const color = (name: string) => styles.getPropertyValue(name).trim();
    const palette = [color("--accent"), color("--green"), color("--amber"), "#ae83bf", "#5295b8", "#bf8170"];
    const chart = new uPlot({
      width: host.current.clientWidth, height: 250, padding: [12, 12, 0, 0],
      series: [{}, ...samples.map((sample, i) => ({ label: seriesLabel(sample, panel.legend), stroke: palette[i % palette.length], fill: panel.visualization === "area" ? `${palette[i % palette.length]}33` : undefined, width: 1.5 }))],
      axes: [
        { stroke: color("--muted"), grid: { stroke: color("--line") }, ticks: { stroke: color("--line") }, font: "11px Inter,system-ui" },
        { stroke: color("--muted"), grid: { stroke: color("--line") }, ticks: { show: false }, size: 58, font: "11px Inter,system-ui", values: (_u, values) => values.map(v => Number(v.toPrecision(3)).toString()) },
      ],
    }, data, host.current);
    const observer = new ResizeObserver(entries => {
      const width = entries[0]?.contentRect.width;
      if (width) chart.setSize({ width, height: 250 });
    });
    observer.observe(host.current);
    return () => { observer.disconnect(); chart.destroy(); };
  }, [snapshot, panel.unit, panel.legend, panel.visualization, theme, hasData, temporal]);
  return <div className="panel-plot" data-visualization={panel.visualization}>
    {!hasData && <div className="empty-state"><h3>No samples returned</h3><p>Check the query, metric availability and selected time range. Missing data is not zero.</p></div>}
    {temporal && <div ref={host} className="plot"/>}
    {hasData && panel.visualization === "bar" && <div className="comparison-bars">
      <p className="visualization-note">Latest sample per series · zero baseline</p>
      {values.map((series, i) => {
        const position = ((series.value ?? 0) / scale - min) / span * 100;
        return <div className="comparison-row" key={i} aria-label={`${series.label}: ${format(series.value)} ${unit}`}>
          <span className="series-name" title={series.label}>{series.label}</span>
          <div className="comparison-track"><span className="zero-line" style={{ left: `${zero}%` }}/>{series.value !== null && <span className="comparison-bar" style={{ left: `${Math.min(zero, position)}%`, width: `${Math.abs(position - zero)}%` }}/>}</div>
          <strong>{format(series.value)}</strong>
        </div>;
      })}
    </div>}
    {hasData && (panel.visualization === "stat" || panel.visualization === "gauge") && <div className={`value-grid ${panel.visualization}-grid`}>
      {values.map((series, i) => {
        const outside = series.value !== null && (series.value < gaugeMin || series.value > gaugeMax);
        const fraction = series.value === null ? 0 : Math.min(1, Math.max(0, rangePosition(series.value, gaugeMin, gaugeMax)));
        return <div className="value-card" key={i}>
          <span className="series-name" title={series.label}>{series.label}</span>
          {panel.visualization === "gauge" && series.value !== null && <svg className={outside ? "gauge outside" : "gauge"} viewBox="0 0 100 100" role="img" aria-label={`${series.label}: ${format(series.value)} ${unit}, range ${format(gaugeMin)} to ${format(gaugeMax)}`}>
            <circle className="gauge-track" cx="50" cy="50" r="40"/><circle className="gauge-fill" cx="50" cy="50" r="40" pathLength="100" strokeDasharray={`${fraction * 100} 100`} transform="rotate(-90 50 50)"/>
          </svg>}
          <strong>{format(series.value)}{series.value !== null && <small> {unit}</small>}</strong>
          {panel.visualization === "gauge" && <span className={outside ? "gauge-warning" : "visualization-note"}>{outside ? "Outside configured range" : `${format(gaugeMin)}–${format(gaugeMax)} ${unit}`}</span>}
        </div>;
      })}
    </div>}
    {hasData && panel.visualization === "histogram" && <>
      <p className="visualization-note">Sample distribution across all series · {bins.reduce((sum, bin) => sum + bin.count, 0)} samples · not Prometheus buckets</p>
      <div className="histogram" role="img" aria-label="Histogram of sampled values; bar height is sample count">
        {bins.map((bin, i) => <div className="histogram-bin" key={i} data-count={bin.count} title={`${format(bin.lower)}–${format(bin.upper)} ${unit}: ${bin.count} samples`}>
          <span>{bin.count}</span><div className="histogram-track"><div style={{ height: `${bin.count / Math.max(...bins.map(b => b.count)) * 100}%` }}/></div><small>{format(bin.lower)}</small>
        </div>)}
      </div><p className="visualization-note">Value range: {format(bins[0].lower)}–{format(bins[bins.length - 1].upper)} {unit}</p>
    </>}
    <span className="panel-unit">{panel.unit === "bytes" ? "MiB (input bytes)" : panel.unit === "percent" ? "% (input 0–100)" : panel.unit} · {samples.length} series</span>
  </div>;
}
