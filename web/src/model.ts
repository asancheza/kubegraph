export interface Sample {
  metric: Record<string, string>;
  value?: [number, string] | null;
  values?: [number, string][] | null;
}
export interface MetricResult { name: string; samples: Sample[]; warnings: string[] }
export interface Snapshot { observedAt: number; metrics: MetricResult[] }
export interface Pod {
  namespace: string; name: string; workload: string; kind: string; timestamp: number;
  cpu: number | null; memory: number | null; cpuRequest: number | null; cpuLimit: number | null;
  memoryRequest: number | null; memoryLimit: number | null; restarts: number | null;
  ready: number | null; pending: number | null;
}
export type Signal = "Attention" | "Healthy" | "Unknown";
export const key = (namespace: string, pod: string) => `${namespace}/${pod}`;
export function numeric(value: string | undefined): number | null {
  if (value === undefined || value.trim() === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
export function podsFrom(snapshot: Snapshot): Pod[] {
  const indexed = new Map(snapshot.metrics.map(m => [m.name, m.samples]));
  const maps = new Map([...indexed].map(([name, samples]) => [name, new Map(samples.map(s => [key(s.metric.namespace, s.metric.pod), s]))]));
  const replicasets = new Map((indexed.get("replicasets") ?? []).map(s => [key(s.metric.namespace, s.metric.replicaset), s.metric]));
  const fields = ["cpu", "memory", "cpuRequest", "cpuLimit", "memoryRequest", "memoryLimit", "restarts", "ready", "pending"] as const;
  return (indexed.get("inventory") ?? []).map(sample => {
    const id = key(sample.metric.namespace, sample.metric.pod);
    let owner = maps.get("owners")?.get(id)?.metric;
    if (owner?.owner_kind === "ReplicaSet") owner = replicasets.get(key(sample.metric.namespace, owner.owner_name)) ?? owner;
    const values = Object.fromEntries(fields.map(field => {
      const s = maps.get(field)?.get(id);
      return [field, s?.value && snapshot.observedAt - s.value[0] <= 120 ? numeric(s.value[1]) : null];
    })) as Pick<Pod, typeof fields[number]>;
    return {
      namespace: sample.metric.namespace, name: sample.metric.pod,
      workload: owner?.owner_name ?? sample.metric.pod, kind: owner?.owner_kind ?? "Pod",
      timestamp: sample.value?.[0] ?? 0, ...values,
    };
  });
}
export function signal(p: Pod, at: number): Signal {
  if (at - p.timestamp > 120) return "Unknown";
  if (p.pending === 1 || p.ready === 0 || (p.restarts ?? 0) >= 1 ||
      (p.cpu !== null && p.cpuLimit !== null && p.cpuLimit > 0 && p.cpu / p.cpuLimit >= .85) ||
      (p.memory !== null && p.memoryLimit !== null && p.memoryLimit > 0 && p.memory / p.memoryLimit >= .85)) return "Attention";
  return p.ready === 1 && p.cpu !== null && p.memory !== null ? "Healthy" : "Unknown";
}
export function reason(p: Pod, at: number): string {
  if (at - p.timestamp > 120) return "Stale inventory";
  if (p.pending === 1) return "Pod pending";
  if (p.ready === 0) return "Pod not ready";
  if ((p.restarts ?? 0) >= 1) return `${Math.round(p.restarts!)} restarts · last hour`;
  if (p.memory !== null && p.memoryLimit && p.memory / p.memoryLimit >= .85) return "Memory near limit";
  if (p.cpu !== null && p.cpuLimit && p.cpu / p.cpuLimit >= .85) return "CPU near limit";
  return signal(p, at) === "Unknown" ? "Metrics unavailable" : "No tracked issues";
}
export function filterPods(pods: Pod[], namespace: string, search: string, attention: boolean, at: number): Pod[] {
  const query = search.trim().toLowerCase();
  return pods.filter(p => (namespace === "all" || p.namespace === namespace) &&
    (!query || `${p.name} ${p.workload} ${p.namespace}`.toLowerCase().includes(query)) &&
    (!attention || signal(p, at) === "Attention"));
}
export const cpu = (n: number | null) => n === null ? "—" : `${n.toFixed(2)} cores`;
export const memory = (n: number | null) => n === null ? "—" : n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(2)} GiB` : `${(n / 1024 ** 2).toFixed(0)} MiB`;
export function sumKnown(pods: Pod[], field: "cpu" | "memory" | "restarts"): number | null {
  const values = pods.flatMap(p => p[field] === null ? [] : [p[field]!]);
  return values.length ? values.reduce((a, b) => a + b, 0) : null;
}
