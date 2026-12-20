import { numeric, type Sample, type Snapshot } from "./model";
import { demoOverview } from "./demo";

export const UNITS = ["number", "cores", "bytes", "percent", "seconds"] as const;
export type Unit = typeof UNITS[number];
export const VISUALIZATIONS = [
  { value: "line", label: "Lines" }, { value: "area", label: "Areas" },
  { value: "bar", label: "Bars" }, { value: "gauge", label: "Gauges" },
  { value: "stat", label: "Value cards" }, { value: "histogram", label: "Histogram" },
] as const;
export type Visualization = typeof VISUALIZATIONS[number]["value"];
export interface Panel { id: string; title: string; expression: string; unit: Unit; legend: string; visualization: Visualization; gaugeMin?: number; gaugeMax?: number }
export const MAX_PANELS = 12;
export const STORAGE_KEY = "kubegraph-panels-v1";
export const MAX_DASHBOARD_BYTES = 512 * 1024;
export const TEMPLATES = [
  { title: "CPU by namespace", expression: 'sum by (namespace) (max by (namespace,pod,container) (rate(container_cpu_usage_seconds_total{container!="",container!="POD",pod!=""}[5m])))', unit: "cores", legend: "{{namespace}}", metric: "cpu" },
  { title: "Memory by namespace", expression: 'sum by (namespace) (max by (namespace,pod,container) (container_memory_working_set_bytes{container!="",container!="POD",pod!=""}))', unit: "bytes", legend: "{{namespace}}", metric: "memory" },
  { title: "Pod inventory by namespace", expression: "count by (namespace) (max by (namespace,pod) (kube_pod_info))", unit: "number", legend: "{{namespace}}", metric: "inventory" },
] as const;
export function starterPanels(): Panel[] {
  return TEMPLATES.slice(0, 2).map((template, i) => ({ id: `starter-${i}`, title: template.title, expression: template.expression, unit: template.unit, legend: template.legend, visualization: "line" }));
}
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
export function isUnit(value: string): value is Unit { return UNITS.some(unit => unit === value); }
export function isVisualization(value: unknown): value is Visualization { return VISUALIZATIONS.some(type => type.value === value); }
export function validatePanel(panel: Panel): string | null {
  if (!panel.title.trim() || panel.title.length > 80) return "Title must contain 1–80 characters.";
  if (!panel.expression.trim() || new TextEncoder().encode(panel.expression).length > 4096) return "PromQL must contain 1–4096 bytes.";
  if (panel.legend.length > 120) return "Legend must contain at most 120 characters.";
  if (!isUnit(panel.unit)) return "Choose a supported unit.";
  if (!isVisualization(panel.visualization)) return "Choose a supported visualization.";
  if ((panel.gaugeMin !== undefined && !Number.isFinite(panel.gaugeMin)) ||
      (panel.gaugeMax !== undefined && !Number.isFinite(panel.gaugeMax))) return "Gauge bounds must be finite numbers.";
  if (panel.visualization === "gauge" && (panel.gaugeMin ?? 0) >= (panel.gaugeMax ?? 100)) return "Gauge maximum must be greater than minimum.";
  return null;
}
export function parsePanels(text: string): Panel[] {
  return validatedPanels(JSON.parse(text));
}
function validatedPanels(value: unknown): Panel[] {
  if (!Array.isArray(value) || value.length > MAX_PANELS) throw new Error(`Dashboard must contain at most ${MAX_PANELS} panels.`);
  const panels = value.map((item: unknown) => {
    if (!record(item) || typeof item.id !== "string" || !item.id || item.id.length > 100 ||
      typeof item.title !== "string" || typeof item.expression !== "string" ||
      typeof item.unit !== "string" || !isUnit(item.unit) || typeof item.legend !== "string") {
      throw new Error("Stored dashboard has an invalid panel definition.");
    }
    const visualization = item.visualization === undefined ? "line" : item.visualization;
    if (!isVisualization(visualization) ||
      (item.gaugeMin !== undefined && typeof item.gaugeMin !== "number") ||
      (item.gaugeMax !== undefined && typeof item.gaugeMax !== "number")) throw new Error("Stored dashboard has an invalid visualization.");
    const panel: Panel = { id: item.id, title: item.title, expression: item.expression, unit: item.unit, legend: item.legend, visualization,
      ...(item.gaugeMin !== undefined ? { gaugeMin: item.gaugeMin } : {}),
      ...(item.gaugeMax !== undefined ? { gaugeMax: item.gaugeMax } : {}) };
    const error = validatePanel(panel);
    if (error) throw new Error(error);
    return panel;
  });
  if (new Set(panels.map(p => p.id)).size !== panels.length) throw new Error("Panel IDs must be unique.");
  return panels;
}
export function exportDashboard(panels: Panel[]): string {
  return JSON.stringify({ format: "kubegraph-dashboard", version: 1, panels: validatedPanels(panels) }, null, 2);
}
export function importDashboard(text: string): Panel[] {
  if (new TextEncoder().encode(text).length > MAX_DASHBOARD_BYTES) throw new Error("Dashboard file must be at most 512 KiB.");
  const value: unknown = JSON.parse(text.replace(/^\uFEFF/, ""));
  if (!record(value) || value.format !== "kubegraph-dashboard") throw new Error("Choose a KubeGraph dashboard JSON export.");
  if (value.version !== 1) throw new Error("Unsupported dashboard version. This app supports version 1.");
  return validatedPanels(value.panels);
}
export function loadPanels(): { panels: Panel[]; error: string } {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return { panels: saved === null ? starterPanels() : parsePanels(saved), error: "" };
  } catch (error) {
    return { panels: [], error: `Could not load saved panels. Existing storage was left untouched. ${String(error)}` };
  }
}
export function seriesLabel(sample: Sample, legend: string): string {
  const labels = Object.entries(sample.metric).filter(([name]) => name !== "__name__");
  const fallback = labels.map(([name, value]) => `${name}=${value}`).join(", ") || "Value";
  return legend.trim() ? legend.replace(/\{\{([a-zA-Z_][a-zA-Z0-9_]*)\}\}/g, (_, name: string) => sample.metric[name] ?? `{{${name}}}`) : fallback;
}
export function alignedSeries(samples: Sample[], unit: Unit): [number[], ...(number | null)[][]] {
  const times = [...new Set(samples.flatMap(s => (s.values ?? []).map(([time]) => time)))].sort((a, b) => a - b);
  const divisor = unit === "bytes" ? 1024 ** 2 : 1;
  return [times, ...samples.map(sample => {
    const indexed = new Map((sample.values ?? []).map(([time, value]) => [time, numeric(value)]));
    return times.map(time => { const value = indexed.get(time); return value == null ? null : value / divisor; });
  })];
}
export function latestValues(samples: Sample[], unit: Unit, legend: string): { label: string; value: number | null }[] {
  return samples.map(sample => {
    const latest = (sample.values ?? []).reduce<[number, string] | undefined>((latest, point) => !latest || point[0] >= latest[0] ? point : latest, undefined);
    const value = numeric(latest?.[1]);
    return { label: seriesLabel(sample, legend), value: value === null ? null : value / (unit === "bytes" ? 1024 ** 2 : 1) };
  });
}
export function histogramBins(samples: Sample[], unit: Unit): { lower: number; upper: number; count: number }[] {
  const values = samples.flatMap(sample => (sample.values ?? []).flatMap(([, raw]) => {
    const value = numeric(raw);
    return value === null ? [] : [value / (unit === "bytes" ? 1024 ** 2 : 1)];
  }));
  if (!values.length) return [];
  const min = Math.min(...values), max = Math.max(...values);
  if (min === max) return [{ lower: min, upper: max, count: values.length }];
  const bins = Array.from({ length: 10 }, (_, i) => ({
    lower: min * (1 - i / 10) + max * (i / 10),
    upper: min * (1 - (i + 1) / 10) + max * ((i + 1) / 10), count: 0,
  }));
  values.forEach(value => { bins[Math.min(9, Math.max(0, Math.floor(rangePosition(value, min, max) * 10)))].count++; });
  return bins;
}
export function rangePosition(value: number, min: number, max: number): number {
  const span = max - min;
  return Number.isFinite(span) ? (value - min) / span : (value / 2 - min / 2) / (max / 2 - min / 2);
}
export function demoPanel(panel: Panel, range: string): Snapshot {
  const template = TEMPLATES.find(t => t.expression === panel.expression.trim());
  if (!template) throw new Error("The offline demo previews the three provided query templates only. Custom PromQL is saved, but requires the Rust backend and Prometheus to execute.");
  const seconds = { "1h": 3600, "6h": 21600, "24h": 86400, "7d": 604800 }[range];
  if (!seconds) throw new Error("Unsupported range.");
  const source = demoOverview();
  const totals = new Map<string, number>();
  source.metrics.find(m => m.name === template.metric)?.samples.forEach(sample => {
    const namespace = sample.metric.namespace;
    const value = numeric(sample.value?.[1]);
    if (value !== null) totals.set(namespace, (totals.get(namespace) ?? 0) + value);
  });
  return {
    observedAt: source.observedAt,
    metrics: [{ name: "panel", warnings: [], samples: [...totals].map(([namespace, total], index) => ({
      metric: { namespace }, values: Array.from({ length: 241 }, (_, i): [number, string] => [
        source.observedAt - seconds + i * seconds / 240,
        String(template.metric === "inventory" ? total : total * (.85 + .1 * Math.sin(i / 19 + index) + .03 * Math.sin(i / 5))),
      ]),
    })) }],
  };
}
