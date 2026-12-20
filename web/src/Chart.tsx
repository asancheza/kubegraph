import { useEffect, useRef } from "react";
import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";
import { numeric, type Snapshot } from "./model";
import type { Theme } from "./theme";

export function Chart({ snapshot, metric, title, unit, theme }: { snapshot: Snapshot; metric: "cpu" | "memory"; title: string; unit: string; theme: Theme }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!host.current) return;
    const styles = getComputedStyle(document.documentElement);
    const color = (name: string) => styles.getPropertyValue(name).trim();
    const names = [metric, `${metric}Request`, `${metric}Limit`];
    const samples = names.map(name => snapshot.metrics.find(m => m.name === name)?.samples[0]?.values ?? []);
    const times = [...new Set(samples.flatMap(s => s.map(v => v[0])))].sort((a, b) => a - b);
    if (!times.length) return;
    const divisor = metric === "memory" ? 1024 ** 2 : 1;
    const data: uPlot.AlignedData = [times, ...samples.map(values => {
      const map = new Map(values.map(([time, value]) => [time, numeric(value)]));
      return times.map(time => { const value = map.get(time); return value == null ? null : value / divisor; });
    })];
    const chart = new uPlot({
      width: host.current.clientWidth, height: 250,
      padding: [12, 16, 0, 0],
      scales: { y: { range: (_u, min, max) => [0, Math.max(max ?? min ?? 0, .01) * 1.12] } },
      series: [
        {}, { label: "Usage", stroke: color("--green"), width: 2 },
        { label: "Request", stroke: color("--accent"), dash: [5, 5], width: 1.5 },
        { label: "Limit", stroke: color("--amber"), dash: [3, 4], width: 1.5 },
      ],
      axes: [
        { stroke: color("--muted"), grid: { stroke: color("--line") }, ticks: { stroke: color("--line") }, font: "11px Inter, system-ui" },
        { stroke: color("--muted"), grid: { stroke: color("--line") }, ticks: { show: false }, size: 52, font: "11px Inter, system-ui", values: (_u, vals) => vals.map(v => v < 10 ? v.toFixed(2) : v.toFixed(0)) },
      ],
    }, data, host.current);
    const observer = new ResizeObserver(entries => {
      const width = entries[0]?.contentRect.width;
      if (width && width > 0) chart.setSize({ width, height: 250 });
    });
    observer.observe(host.current);
    return () => { observer.disconnect(); chart.destroy(); };
  }, [snapshot, metric, theme]);
  const hasData = snapshot.metrics.find(m => m.name === metric)?.samples.some(s => s.values?.some(v => numeric(v[1]) !== null));
  return <section className="chart-card"><div className="section-heading"><h3>{title}</h3><span className="muted">{unit}</span></div>
    {!hasData && <p className="chart-empty">Usage unavailable. Check the kubelet/cAdvisor scrape.</p>}
    <div ref={host} className="plot" />
  </section>;
}
