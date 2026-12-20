import { numeric, type Sample, type Snapshot } from "./model";
import { demoOverview } from "./demo";

export const UNITS = ["number", "cores", "bytes", "percent", "seconds"] as const;
export type Unit = typeof UNITS[number];
export interface Panel { id: string; title: string; expression: string; unit: Unit; legend: string }
export const MAX_PANELS = 12;
export const STORAGE_KEY = "kubegraph-panels-v1";
export const TEMPLATES = [
  { title: "CPU by namespace", expression: 'sum by (namespace) (max by (namespace,pod,container) (rate(container_cpu_usage_seconds_total{container!="",container!="POD",pod!=""}[5m])))', unit: "cores", legend: "{{namespace}}", metric: "cpu" },
  { title: "Memory by namespace", expression: 'sum by (namespace) (max by (namespace,pod,container) (container_memory_working_set_bytes{container!="",container!="POD",pod!=""}))', unit: "bytes", legend: "{{namespace}}", metric: "memory" },
  { title: "Pod inventory by namespace", expression: "count by (namespace) (max by (namespace,pod) (kube_pod_info))", unit: "number", legend: "{{namespace}}", metric: "inventory" },
] as const;
export function starterPanels(): Panel[] {
  return TEMPLATES.slice(0, 2).map((template, i) => ({ id: `starter-${i}`, title: template.title, expression: template.expression, unit: template.unit, legend: template.legend }));
}
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
export function isUnit(value: string): value is Unit { return UNITS.some(unit => unit === value); }
export function validatePanel(panel: Panel): string | null {
  if (!panel.title.trim() || panel.title.length > 80) return "Title must contain 1–80 characters.";
  if (!panel.expression.trim() || new TextEncoder().encode(panel.expression).length > 4096) return "PromQL must contain 1–4096 bytes.";
  if (panel.legend.length > 120) return "Legend must contain at most 120 characters.";
  if (!isUnit(panel.unit)) return "Choose a supported unit.";
  return null;
}
export function parsePanels(text: string): Panel[] {
  const value: unknown = JSON.parse(text);
  if (!Array.isArray(value) || value.length > MAX_PANELS) throw new Error(`Dashboard must contain at most ${MAX_PANELS} panels.`);
  const panels = value.map((item: unknown) => {
    if (!record(item) || typeof item.id !== "string" || !item.id || item.id.length > 100 ||
      typeof item.title !== "string" || typeof item.expression !== "string" ||
      typeof item.unit !== "string" || !isUnit(item.unit) || typeof item.legend !== "string") {
      throw new Error("Stored dashboard has an invalid panel definition.");
    }
    const panel: Panel = { id: item.id, title: item.title, expression: item.expression, unit: item.unit, legend: item.legend };
    const error = validatePanel(panel);
    if (error) throw new Error(error);
    return panel;
  });
  if (new Set(panels.map(p => p.id)).size !== panels.length) throw new Error("Panel IDs must be unique.");
  return panels;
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
