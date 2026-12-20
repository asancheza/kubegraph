import type { MetricResult, Snapshot } from "./model";

const workloads = [
  ["production", "checkout-api", 4, .46, 380, 1, 512],
  ["production", "payment-worker", 3, .88, 470, 1, 512],
  ["production", "storefront", 3, .18, 210, .5, 512],
  ["platform", "ingress-nginx", 2, .32, 180, 1, 512],
  ["platform", "prometheus", 1, .65, 1450, 2, 2048],
  ["staging", "catalog-api", 2, .12, 130, .5, 256],
  ["production", "inventory-sync", 2, .22, 230, .5, 512],
  ["staging", "preview-web", 1, .03, 85, .5, 256],
] as const;

export function demoOverview(): Snapshot {
  const at = Date.now() / 1000;
  const metrics = new Map<string, MetricResult>();
  const add = (name: string, labels: Record<string, string>, value: number) => {
    if (!metrics.has(name)) metrics.set(name, { name, samples: [], warnings: [] });
    metrics.get(name)!.samples.push({ metric: labels, value: [at, String(value)] });
  };
  workloads.forEach(([namespace, workload, count, usage, mib, limit, memoryLimit], wi) => {
    for (let i = 0; i < count; i++) {
      const labels = { namespace, pod: `${workload}-7c8f9d-${["ax2kt", "nm4qw", "rp6jz", "vb8hs"][i]}` };
      const variation = 1 - i * .07;
      add("inventory", labels, 1);
      add("owners", { ...labels, owner_name: workload, owner_kind: "Deployment" }, 1);
      Object.entries({
        cpu: usage * variation, memory: mib * 1024 ** 2 * variation,
        cpuRequest: limit * .5, cpuLimit: limit,
        memoryRequest: memoryLimit * 1024 ** 2 * .5, memoryLimit: memoryLimit * 1024 ** 2,
        restarts: wi === 1 && i === 0 ? 3 : 0, ready: wi === 7 ? 0 : 1, pending: wi === 7 ? 1 : 0,
      }).forEach(([name, value]) => add(name, labels, value));
    }
  });
  for (let i = 1; i <= 6; i++) add("nodes", { node: `demo-node-${i}` }, 1);
  return { observedAt: at, metrics: [...metrics.values()] };
}

export function demoDetail(pod: { cpu: number | null; memory: number | null; cpuRequest: number | null; cpuLimit: number | null; memoryRequest: number | null; memoryLimit: number | null }, range: string): Snapshot {
  const seconds = { "1h": 3600, "6h": 21600, "24h": 86400, "7d": 604800 }[range] ?? 3600;
  const at = Date.now() / 1000;
  const metrics = (["cpu", "memory", "cpuRequest", "cpuLimit", "memoryRequest", "memoryLimit"] as const).map(name => ({
    name, warnings: [], samples: [{ metric: {}, values: Array.from({ length: 241 }, (_, i): [number, string] => {
      const value = pod[name];
      const wave = name === "cpu" || name === "memory" ? .77 + .13 * Math.sin(i / 19) + .06 * Math.sin(i / 4) + .04 * i / 240 : 1;
      return [at - seconds + i * seconds / 240, value === null ? "NaN" : String(value * wave)];
    }) }],
  }));
  return { observedAt: at, metrics };
}
