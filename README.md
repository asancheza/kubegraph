# KubeGraph

A focused, read-only Kubernetes metrics explorer. React + TypeScript, on-demand uPlot charts, and a Rust/Axum backend querying Prometheus.

**Early preview:** editable graph panels with PromQL, namespace filtering, workload-owner grouping, pod search, signal-first sorting, CPU/memory summaries, and pod history with reported requests/limits. No claim of outperforming Grafana has been verified.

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
- Custom graph panels: one range query per panel, successful-result 15-second cache capped at 64 entries, maximum 50 returned series and 361 points per series. Waiting more than three seconds for query capacity returns an explicit 429 error. High-cardinality queries must be aggregated; a result cap cannot prevent upstream PromQL evaluation costs.
- Frontend: 30-second refresh, polling suspended in hidden tabs, superseded requests cancelled, charts lazy-loaded, 50 table rows per page, no external fonts.

Overview still downloads all pod inventory and sorts/filters it in the browser. Pod-inspector history is not cached. Client cancellation does not guarantee upstream query cancellation. Multiple backend replicas do not share caches or concurrency limits. Large-cluster scalability and comparisons against a properly configured Grafana remain unmeasured.

## Creating graph panels

Open **My dashboard → New panel**. Set a title, visualization, PromQL query, unit and optional label-based legend (for example `{{namespace}} / {{pod}}`). Run a one-hour preview, then save. Edit and delete controls appear on each panel. The dashboard supports 12 panels, with a shared 1h/6h/24h/7d range. Only visible panels poll; editors issue queries only when you explicitly run a preview. Changing visualization reuses the same query results.

The PromQL editor offers a curated catalog of Kubernetes metrics, labels and common functions, not discovery from your datasource. Type at least two identifier characters; use arrow keys and Enter/Tab to insert a suggestion, Escape to dismiss it, and Ctrl/Cmd+Enter to preview. Basic bracket/quote errors include line/column positions and block preview/save; Prometheus validates full syntax in live mode. A byte counter shows the 4096-byte query limit.

Six visualizations are available: **lines**, **overlaid areas** (not stacked), **bars**, **gauges**, **value cards**, and **histograms**. Bars, gauges and value cards use the latest timestamp per series; an invalid latest value is unknown, not replaced with an older sample. Gauges have configurable minimum/maximum in displayed units and explicitly flag out-of-range values. Histograms distribute finite sampled values across all returned series over the selected range into ten equal-width bins (one for constant values); they are not a rendering of Prometheus histogram buckets or quantiles. Missing/non-finite samples are excluded, not counted as zero. Existing saved panels without a visualization remain lines.

Definitions are saved in browser localStorage under `kubegraph-panels-v1`. They survive reloads on that origin, but are not automatically shared across browsers, devices or HTTP/HTTPS origins. There is no server-side dashboard database, drag-and-drop layout, multi-query panel or TUI yet. Storage failures are surfaced rather than claiming a successful save.

Use **Export JSON** to download a versioned file (`format: "kubegraph-dashboard"`, `version: 1`, `panels: [...]`). Use **Import JSON** to select a file up to 512 KiB, review its panel titles/settings, then explicitly confirm replacement of your current dashboard. Export first if you need a backup; import replaces, not merges. Cancelling, invalid files, unsupported versions and storage failures leave existing panels untouched. A change to stored data while confirmation is open blocks replacement until you cancel/reload. Empty dashboards and old panel definitions without a visualization are supported. Files contain definitions/queries, not metrics, datasource credentials or the selected time range; review queries for sensitive labels before sharing. Import validates format/settings, not metric availability or full PromQL syntax; queries execute after confirmation against the configured datasource (only the three supported templates in demo mode).

Units: number, cores, bytes (rendered as MiB), percent (input 0–100), seconds. Multiple returned Prometheus series are plotted with label-based legends; missing/non-finite samples remain gaps. Empty results and query errors are explicit.

The hosted demo only previews the three provided templates using synthetic data. Arbitrary queries can be saved there, but show an explicit unsupported-preview message; they are never silently substituted with unrelated fake metrics. In live mode, `/api/panel` executes user-written read-only PromQL against the administrator-configured datasource. Treat that endpoint as privileged metrics access and keep the app private behind authentication.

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

The **Docs** navigation opens `guide/`: a dedicated documentation page with section navigation, installation and Prometheus setup, panel editing, working visualization examples, PromQL recipes, server configuration/API, deployment/security, performance boundaries and troubleshooting. It shares the site's local font and dark/light theme.

The **Examples** navigation opens a tabbed panel showcase: query definitions on the left and working charts on the right. Its lazy-loaded `demo/?examples` embed reuses the app's renderers, query templates and synthetic data, never calls `/api`, and follows the landing's theme. It does not modify saved dashboard definitions.

After building Pages and serving `docs` at localhost port 3177, run `cd web && npm run test:browser` to check all six renderers, saved-panel migration/persistence, gauge validation, keyboard tabs, dark/light synchronization, Docs and desktop/mobile layouts. It also checks editor completion/diagnostics/keyboard preview, real JSON downloads, import confirmation/cancellation, invalid files, corrupt storage, concurrent changes and quota failures. Requires Playwright Chromium; `DEMO_URL` can override the served demo URL.

```sh
cd web
npm ci
npm run build:pages
```

Publish the `docs` directory from the `main` branch using GitHub Pages (the same branch-based pattern as kube-commander). Commit regenerated `docs/demo` assets when updating the app. The Pages build never requests `/api` or Prometheus and contains no credentials. Local/server builds continue to use the real Rust API.

The landing GIF is a real recording of the browser interface using synthetic metrics, with separate dark/light recordings and static PNG alternatives for reduced motion. To regenerate it, serve `docs` on localhost port 3177, then run `cd web && npm run record:demo` (Playwright Chromium and ffmpeg required). The recorder verifies create/preview/save/reload/edit/delete, blocks external/API traffic, and caps each GIF at 5 MiB. `DEMO_URL` can override the local demo URL.

## Checks

```sh
cargo test
cargo clippy --all-targets -- -D warnings
cd web
npm test
npm run build
npm run build:pages
```
