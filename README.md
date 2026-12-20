# KubeGraph

A focused, read-only Kubernetes metrics explorer. React + TypeScript, on-demand uPlot charts, and a Rust/Axum backend querying Prometheus.

**Early preview:** namespace filtering, workload-owner grouping, pod search, signal-first sorting, CPU/memory summaries, and pod history with reported requests/limits. No claim of outperforming Grafana has been verified.

The app and product site follow kube-commander's Linear-inspired visual direction: neutral surfaces, compact controls, locally bundled Inter (SIL OFL license included), and shared dark/light preference. Color is reserved for status and chart series.

## Run locally

Requires Rust 1.88+ and Node.js 22+.

```sh
cd web
npm ci
npm run build
cd ..
cargo run --release
```

Open `http://127.0.0.1:3100`. Without `PROMETHEUS_URL`, the app explicitly uses synthetic demo data and does not contact a cluster.

For frontend development, run the backend plus `cd web && npm run dev` in a second terminal. Vite proxies `/api` to port 3100.

## Connecting Prometheus

Configure the server, not the browser:

```sh
PROMETHEUS_URL=http://127.0.0.1:9090 cargo run --release
```

To reach an in-cluster endpoint locally, use your installation's actual service/namespace:

```sh
kubectl -n monitoring port-forward svc/prometheus 9090:9090
```

Environment:

| Variable | Default | Purpose |
| --- | --- | --- |
| `PROMETHEUS_URL` | unset | HTTP(S) base URL; trailing slash normalized, path prefixes supported |
| `PROMETHEUS_TOKEN` | unset | Optional upstream bearer token; keep it in a Secret, never the frontend |
| `BIND_ADDR` | `127.0.0.1:3100` | Listen address; use `0.0.0.0:3100` in a container |
| `STATIC_DIR` | `web/dist` | Built frontend location |
| `RUST_LOG` | `kubegraph=info` | Server logging |

Required metric sources:

- **kube-state-metrics:** `kube_pod_info`, `kube_pod_owner`, `kube_replicaset_owner`, `kube_pod_status_ready`, `kube_pod_status_phase`, `kube_pod_container_resource_requests`, `kube_pod_container_resource_limits`, `kube_pod_container_status_restarts_total`, `kube_node_status_condition`.
- **kubelet/cAdvisor:** `container_cpu_usage_seconds_total`, `container_memory_working_set_bytes`, with namespace/pod/container labels.

Prometheus being installed does not guarantee these metrics exist. Empty metrics stay absent, non-finite values stay unknown, and upstream failures/warnings are displayed. Inventory and instant metrics older than 120 seconds are treated as stale. PromQL aggregation timestamps reflect evaluation time, not necessarily the original scrape time; detecting collector-level scrape staleness is not implemented.

Signals are heuristics, not diagnoses: attention means pending/not-ready, at least one estimated restart in the last hour, or usage at/above 85% of a positive reported limit. Healthy only means no tracked issue with readiness and usage present. Missing restart/limit series do not prevent that state, so it is not an overall health guarantee. Requests are allocations, not failure thresholds. Pod totals reflect reported container requests/limits; mixed limited/unlimited containers require care.

## Performance boundaries

- Four simultaneous upstream queries per backend instance; 12-second request timeout, 3-second connect timeout, 16 MiB cap per upstream response.
- Overview: 13 aggregated instant queries, shared 15-second successful-result cache, concurrent refresh coalescing.
- Pod history: six queries on selection; supported windows 1h/6h/24h/7d, at most 361 points per series.
- Frontend: 30-second refresh, polling suspended in hidden tabs, superseded requests cancelled, charts lazy-loaded, 50 table rows per page, no external fonts.

Overview still downloads all pod inventory and sorts/filters it in the browser. Historical requests are not cached. Client cancellation does not guarantee upstream query cancellation. Multiple backend replicas do not share caches or concurrency limits. Large-cluster scalability and comparisons against a properly configured Grafana remain unmeasured.

## Deployment

```sh
docker build -t kubegraph:0.1 .
docker run --rm -p 127.0.0.1:3100:3100 \
  -e PROMETHEUS_URL=http://host.docker.internal:9090 kubegraph:0.1
```

`deploy/kubernetes.yaml` is an example Deployment/ClusterIP Service; adjust the image and Prometheus URL before applying. There is no Kubernetes API client, RBAC, database, collector or write operation.

**Keep access private.** This preview has no authentication, authorization or rate limiting. Do not expose it publicly without an authenticated proxy and appropriate network policies. Only point it at a trusted Prometheus endpoint. One cluster per datasource is required; federated multi-cluster isolation, logs/events, full replica availability, saved dashboards and multi-user preferences are not implemented.

## GitHub Pages

The product landing lives in `docs/`, with a completely offline interactive demo in `docs/demo/`.

```sh
cd web
npm ci
npm run build:pages
```

Publish the `docs` directory from the `main` branch using GitHub Pages (the same branch-based pattern as kube-commander). Commit regenerated `docs/demo` assets when updating the app. The Pages build never requests `/api` or Prometheus and contains no credentials. Local/server builds continue to use the real Rust API.

## Checks

```sh
cargo test
cargo clippy --all-targets -- -D warnings
cd web
npm test
npm run build
npm run build:pages
```
