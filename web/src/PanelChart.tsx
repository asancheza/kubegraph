import { useEffect, useRef } from "react";
import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";
import { alignedSeries, seriesLabel, type Panel } from "./panels";
import { numeric, type Snapshot } from "./model";
import type { Theme } from "./theme";

export default function PanelChart({ panel, snapshot, theme }: { panel: Panel; snapshot: Snapshot; theme: Theme }) {
  const host = useRef<HTMLDivElement>(null);
  const samples = snapshot.metrics[0]?.samples ?? [];
  const hasData = samples.some(s => s.values?.some(([, value]) => numeric(value) !== null));
  useEffect(() => {
    if (!host.current || !hasData) return;
    const data = alignedSeries(samples, panel.unit);
    const styles = getComputedStyle(document.documentElement);
    const color = (name: string) => styles.getPropertyValue(name).trim();
    const palette = [color("--accent"), color("--green"), color("--amber"), "#ae83bf", "#5295b8", "#bf8170"];
    const chart = new uPlot({
      width: host.current.clientWidth, height: 250, padding: [12, 12, 0, 0],
      series: [{}, ...samples.map((sample, i) => ({ label: seriesLabel(sample, panel.legend), stroke: palette[i % palette.length], width: 1.5 }))],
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
  }, [snapshot, panel.unit, panel.legend, theme, hasData]);
  return <div className="panel-plot">
    {!hasData && <div className="empty-state"><h3>No samples returned</h3><p>Check the query, metric availability and selected time range. Missing data is not zero.</p></div>}
    <div ref={host} className="plot"/>
    <span className="panel-unit">{panel.unit === "bytes" ? "MiB (input bytes)" : panel.unit === "percent" ? "% (input 0–100)" : panel.unit} · {samples.length} series</span>
  </div>;
}
