import { describe, expect, it } from "vitest";
import { demoOverview } from "./demo";
import { filterPods, numeric, podsFrom, signal, sumKnown, type Snapshot } from "./model";

describe("Kubernetes signal model", () => {
  it("keeps missing and non-finite values distinct from zero", () => {
    expect(numeric("0")).toBe(0);
    for (const value of [undefined, "", "NaN", "+Inf", "abc"]) expect(numeric(value)).toBeNull();
    expect(sumKnown([], "cpu")).toBeNull();
  });
  it("filters by namespace, workload and attention", () => {
    const snapshot = demoOverview(), pods = podsFrom(snapshot);
    const filtered = filterPods(pods, "production", "payment", true, snapshot.observedAt);
    expect(filtered.length).toBeGreaterThan(0);
    expect(filtered.every(p => p.namespace === "production" && p.workload === "payment-worker")).toBe(true);
    expect(filterPods(pods, "staging", "payment", false, snapshot.observedAt)).toEqual([]);
  });
  it("maps ReplicaSets to Deployments without guessing from pod names", () => {
    const snapshot: Snapshot = { observedAt: 1000, metrics: [
      { name: "inventory", warnings: [], samples: [{ metric: { namespace: "a", pod: "web-123" }, value: [1000, "1"] }] },
      { name: "owners", warnings: [], samples: [{ metric: { namespace: "a", pod: "web-123", owner_kind: "ReplicaSet", owner_name: "web-rs" }, value: [1000, "1"] }] },
      { name: "replicasets", warnings: [], samples: [{ metric: { namespace: "a", replicaset: "web-rs", owner_kind: "Deployment", owner_name: "web" }, value: [1000, "1"] }] },
    ] };
    const pod = podsFrom(snapshot)[0];
    expect(pod.workload).toBe("web");
    expect(pod.kind).toBe("Deployment");
    expect(pod.cpu).toBeNull();
    expect(signal(pod, 1000)).toBe("Unknown");
  });
  it("marks stale inventory unknown and does not flag usage above requests alone", () => {
    const snapshot = demoOverview();
    const pod = { ...podsFrom(snapshot)[0], cpu: .6, cpuRequest: .2, cpuLimit: 1, memory: 100, memoryLimit: 1000, restarts: 0, ready: 1 };
    expect(signal(pod, snapshot.observedAt)).toBe("Healthy");
    expect(signal({ ...pod, cpu: .85 }, snapshot.observedAt)).toBe("Attention");
    expect(signal({ ...pod, cpuLimit: 0 }, snapshot.observedAt)).toBe("Healthy");
    expect(signal(pod, snapshot.observedAt + 121)).toBe("Unknown");
  });
});
