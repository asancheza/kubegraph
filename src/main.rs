use axum::{
    Json, Router,
    extract::{Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::get,
};
use futures::{StreamExt, stream};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    sync::Arc,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::sync::{Mutex, Semaphore};
use tower_http::services::{ServeDir, ServeFile};

#[derive(Clone)]
struct App {
    client: reqwest::Client,
    prometheus: Option<reqwest::Url>,
    token: Option<String>,
    concurrency: Arc<Semaphore>,
    overview: Arc<Mutex<Option<(Instant, Value)>>>,
    panels: Arc<Mutex<BTreeMap<String, (Instant, Value)>>>,
}

#[derive(Debug)]
struct ApiError(StatusCode, String);
impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        tracing::warn!(status = self.0.as_u16(), error = %self.1, "API request failed");
        (self.0, Json(json!({"error": self.1}))).into_response()
    }
}

#[derive(Deserialize)]
struct PromResponse {
    status: String,
    data: Option<PromData>,
    error: Option<String>,
    #[serde(default)]
    warnings: Vec<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PromData {
    result_type: String,
    result: Vec<Sample>,
}
#[derive(Clone, Deserialize, Serialize)]
struct Sample {
    metric: BTreeMap<String, String>,
    value: Option<(f64, String)>,
    values: Option<Vec<(f64, String)>>,
}
#[derive(Serialize)]
struct MetricResult {
    name: String,
    samples: Vec<Sample>,
    warnings: Vec<String>,
}

const QUERIES: &[(&str, &str)] = &[
    ("inventory", "max by (namespace,pod) (kube_pod_info)"),
    (
        "owners",
        "max by (namespace,pod,owner_name,owner_kind) (kube_pod_owner{owner_is_controller=\"true\"})",
    ),
    (
        "replicasets",
        "max by (namespace,replicaset,owner_name,owner_kind) (kube_replicaset_owner{owner_is_controller=\"true\"})",
    ),
    (
        "cpu",
        "sum by (namespace,pod) (max by (namespace,pod,container) (rate(container_cpu_usage_seconds_total{container!=\"\",container!=\"POD\",pod!=\"\"}[5m])))",
    ),
    (
        "memory",
        "sum by (namespace,pod) (max by (namespace,pod,container) (container_memory_working_set_bytes{container!=\"\",container!=\"POD\",pod!=\"\"}))",
    ),
    (
        "cpuRequest",
        "sum by (namespace,pod) (max by (namespace,pod,container) (kube_pod_container_resource_requests{resource=\"cpu\"}))",
    ),
    (
        "cpuLimit",
        "sum by (namespace,pod) (max by (namespace,pod,container) (kube_pod_container_resource_limits{resource=\"cpu\"}))",
    ),
    (
        "memoryRequest",
        "sum by (namespace,pod) (max by (namespace,pod,container) (kube_pod_container_resource_requests{resource=\"memory\"}))",
    ),
    (
        "memoryLimit",
        "sum by (namespace,pod) (max by (namespace,pod,container) (kube_pod_container_resource_limits{resource=\"memory\"}))",
    ),
    (
        "restarts",
        "sum by (namespace,pod) (max by (namespace,pod,container) (increase(kube_pod_container_status_restarts_total[1h])))",
    ),
    (
        "ready",
        "max by (namespace,pod) (kube_pod_status_ready{condition=\"true\"})",
    ),
    (
        "pending",
        "max by (namespace,pod) (kube_pod_status_phase{phase=\"Pending\"})",
    ),
    (
        "nodes",
        "max by (node) (kube_node_status_condition{condition=\"Ready\",status=\"true\"})",
    ),
];

fn now() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("clock before Unix epoch")
        .as_secs_f64()
}

impl App {
    async fn query(
        &self,
        name: &str,
        expression: &str,
        range: Option<(f64, f64, u64)>,
    ) -> Result<MetricResult, ApiError> {
        let base = self.prometheus.as_ref().ok_or_else(|| {
            ApiError(
                StatusCode::SERVICE_UNAVAILABLE,
                "PROMETHEUS_URL is not configured. Demo mode is available in the UI.".into(),
            )
        })?;
        let _permit = tokio::time::timeout(Duration::from_secs(3), self.concurrency.acquire())
            .await
            .map_err(|_| {
                ApiError(
                    StatusCode::TOO_MANY_REQUESTS,
                    "Query capacity reached; retry or reduce the number of panels".into(),
                )
            })?
            .map_err(|_| {
                ApiError(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "Query service is shutting down".into(),
                )
            })?;
        let endpoint = if range.is_some() {
            "api/v1/query_range"
        } else {
            "api/v1/query"
        };
        let url = base.join(endpoint).map_err(|_| {
            ApiError(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Invalid Prometheus endpoint".into(),
            )
        })?;
        let mut params = vec![("query", expression.to_owned())];
        if let Some((start, end, step)) = range {
            params.extend([
                ("start", start.to_string()),
                ("end", end.to_string()),
                ("step", step.to_string()),
            ]);
        }
        let mut request = self.client.get(url).query(&params);
        if let Some(token) = &self.token {
            request = request.bearer_auth(token);
        }
        let response = request.send().await.map_err(|error| {
            let message = if error.is_timeout() {
                "Prometheus query timed out"
            } else {
                "Could not reach Prometheus"
            };
            ApiError(StatusCode::BAD_GATEWAY, format!("{name}: {message}"))
        })?;
        if !response.status().is_success() {
            return Err(ApiError(
                StatusCode::BAD_GATEWAY,
                format!(
                    "{name}: Prometheus returned HTTP {}",
                    response.status().as_u16()
                ),
            ));
        }
        let bytes = read_bounded(response).await?;
        let body: PromResponse = serde_json::from_slice(&bytes).map_err(|_| {
            ApiError(
                StatusCode::BAD_GATEWAY,
                format!("{name}: Invalid Prometheus response"),
            )
        })?;
        if body.status != "success" {
            return Err(ApiError(
                StatusCode::BAD_GATEWAY,
                format!(
                    "{name}: {}",
                    body.error
                        .unwrap_or_else(|| "Prometheus query failed".into())
                ),
            ));
        }
        let data = body.data.ok_or_else(|| {
            ApiError(
                StatusCode::BAD_GATEWAY,
                format!("{name}: Missing Prometheus data"),
            )
        })?;
        let expected = if range.is_some() { "matrix" } else { "vector" };
        if data.result_type != expected {
            return Err(ApiError(
                StatusCode::BAD_GATEWAY,
                format!("{name}: Unexpected Prometheus result type"),
            ));
        }
        Ok(MetricResult {
            name: name.into(),
            samples: data.result,
            warnings: body.warnings,
        })
    }
}

async fn read_bounded(mut response: reqwest::Response) -> Result<Vec<u8>, ApiError> {
    const MAX_BYTES: usize = 16 * 1024 * 1024;
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| {
        ApiError(
            StatusCode::BAD_GATEWAY,
            "Could not read Prometheus response".into(),
        )
    })? {
        if bytes.len() + chunk.len() > MAX_BYTES {
            return Err(ApiError(
                StatusCode::BAD_GATEWAY,
                "Prometheus response exceeds 16 MiB; narrow the monitored scope".into(),
            ));
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

async fn config(State(app): State<App>) -> Json<Value> {
    Json(
        json!({"mode": if app.prometheus.is_some() { "live" } else { "demo" }, "refreshSeconds": 30}),
    )
}

async fn overview(State(app): State<App>) -> Result<Json<Value>, ApiError> {
    // Holding the lock coalesces concurrent refreshes into one upstream query batch.
    let mut cache = app.overview.lock().await;
    if let Some((created, value)) = cache.as_ref()
        && created.elapsed() < Duration::from_secs(15)
    {
        return Ok(Json(value.clone()));
    }
    let requests: Vec<_> = QUERIES
        .iter()
        .copied()
        .map(|(name, expression)| {
            let app = app.clone();
            async move { app.query(name, expression, None).await }
        })
        .collect();
    let results: Vec<_> = stream::iter(requests).buffer_unordered(4).collect().await;
    let metrics: Vec<_> = results.into_iter().collect::<Result<_, _>>()?;
    let value = json!({"observedAt": now(), "metrics": metrics});
    *cache = Some((Instant::now(), value.clone()));
    Ok(Json(value))
}

#[derive(Deserialize)]
struct DetailQuery {
    namespace: String,
    pod: String,
    #[serde(default = "default_range")]
    range: String,
}
fn default_range() -> String {
    "1h".into()
}

fn range_seconds(range: &str) -> Result<u64, ApiError> {
    match range {
        "1h" => Ok(3600),
        "6h" => Ok(21600),
        "24h" => Ok(86400),
        "7d" => Ok(604800),
        _ => Err(ApiError(
            StatusCode::BAD_REQUEST,
            "Range must be 1h, 6h, 24h or 7d".into(),
        )),
    }
}
fn valid_label(label: &str) -> bool {
    !label.is_empty()
        && label.len() <= 253
        && label
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-' || c == b'.')
}

#[derive(Deserialize)]
struct PanelQuery {
    expression: String,
    #[serde(default = "default_range")]
    range: String,
}

async fn panel(
    State(app): State<App>,
    Query(query): Query<PanelQuery>,
) -> Result<Json<Value>, ApiError> {
    if query.expression.trim().is_empty() || query.expression.len() > 4096 {
        return Err(ApiError(
            StatusCode::BAD_REQUEST,
            "PromQL must contain between 1 and 4096 bytes".into(),
        ));
    }
    let seconds = range_seconds(&query.range)?;
    let step = seconds.div_ceil(360).max(15);
    let end = (now() / step as f64).floor() * step as f64;
    let key = serde_json::to_string(&(&query.expression, &query.range, end))
        .expect("serializable cache key");
    if let Some((created, value)) = app.panels.lock().await.get(&key)
        && created.elapsed() < Duration::from_secs(15)
    {
        return Ok(Json(value.clone()));
    }
    let result = app
        .query(
            "panel",
            &query.expression,
            Some((end - seconds as f64, end, step)),
        )
        .await?;
    if result.samples.len() > 50 {
        return Err(ApiError(
            StatusCode::UNPROCESSABLE_ENTITY,
            "Panel exceeds 50 series. Aggregate your query or use topk() to narrow it.".into(),
        ));
    }
    if result.samples.iter().any(|sample| {
        sample
            .values
            .as_ref()
            .is_some_and(|values| values.len() > 361)
    }) {
        return Err(ApiError(
            StatusCode::BAD_GATEWAY,
            "Prometheus returned more history points than requested".into(),
        ));
    }
    let value = json!({"observedAt": now(), "step": step, "metrics": [result]});
    let mut cache = app.panels.lock().await;
    cache.retain(|_, (created, _)| created.elapsed() < Duration::from_secs(15));
    if cache.len() >= 64 {
        let oldest = cache
            .iter()
            .min_by_key(|(_, (created, _))| *created)
            .map(|(key, _)| key.clone());
        if let Some(oldest) = oldest {
            cache.remove(&oldest);
        }
    }
    cache.insert(key, (Instant::now(), value.clone()));
    Ok(Json(value))
}

async fn detail(
    State(app): State<App>,
    Query(query): Query<DetailQuery>,
) -> Result<Json<Value>, ApiError> {
    if !valid_label(&query.namespace) || !valid_label(&query.pod) {
        return Err(ApiError(
            StatusCode::BAD_REQUEST,
            "Invalid Kubernetes namespace or pod name".into(),
        ));
    }
    let seconds = range_seconds(&query.range)?;
    let step = seconds.div_ceil(360).max(15);
    let end = (now() / step as f64).floor() * step as f64;
    let selector = format!("namespace=\"{}\",pod=\"{}\"", query.namespace, query.pod);
    let expressions = [
        (
            "cpu",
            format!(
                "sum(max by (container) (rate(container_cpu_usage_seconds_total{{{selector},container!=\"\",container!=\"POD\"}}[5m])))"
            ),
        ),
        (
            "memory",
            format!(
                "sum(max by (container) (container_memory_working_set_bytes{{{selector},container!=\"\",container!=\"POD\"}}))"
            ),
        ),
        (
            "cpuRequest",
            format!(
                "sum(max by (container) (kube_pod_container_resource_requests{{{selector},resource=\"cpu\"}}))"
            ),
        ),
        (
            "cpuLimit",
            format!(
                "sum(max by (container) (kube_pod_container_resource_limits{{{selector},resource=\"cpu\"}}))"
            ),
        ),
        (
            "memoryRequest",
            format!(
                "sum(max by (container) (kube_pod_container_resource_requests{{{selector},resource=\"memory\"}}))"
            ),
        ),
        (
            "memoryLimit",
            format!(
                "sum(max by (container) (kube_pod_container_resource_limits{{{selector},resource=\"memory\"}}))"
            ),
        ),
    ];
    let requests: Vec<_> = expressions
        .into_iter()
        .map(|(name, expression)| {
            let app = app.clone();
            async move {
                app.query(name, &expression, Some((end - seconds as f64, end, step)))
                    .await
            }
        })
        .collect();
    let results: Vec<_> = stream::iter(requests).buffer_unordered(4).collect().await;
    let metrics: Vec<_> = results.into_iter().collect::<Result<_, _>>()?;
    Ok(Json(
        json!({"observedAt": now(), "step": step, "metrics": metrics}),
    ))
}

fn router(app: App) -> Router {
    let dist = std::env::var("STATIC_DIR").unwrap_or_else(|_| "web/dist".into());
    Router::new()
        .route("/api/config", get(config))
        .route("/api/overview", get(overview))
        .route("/api/pod", get(detail))
        .route("/api/panel", get(panel))
        .route("/healthz", get(|| async { "ok" }))
        .fallback_service(
            ServeDir::new(&dist).not_found_service(ServeFile::new(format!("{dist}/index.html"))),
        )
        .with_state(app)
}

fn app(prometheus: Option<reqwest::Url>, token: Option<String>) -> App {
    App {
        client: reqwest::Client::builder()
            .timeout(Duration::from_secs(12))
            .connect_timeout(Duration::from_secs(3))
            .build()
            .expect("HTTP client initialization failed"),
        prometheus,
        token,
        concurrency: Arc::new(Semaphore::new(4)),
        overview: Arc::new(Mutex::new(None)),
        panels: Arc::new(Mutex::new(BTreeMap::new())),
    }
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "kubegraph=info".into()),
        )
        .init();
    let prometheus = match std::env::var("PROMETHEUS_URL") {
        Ok(value) => {
            let mut url = reqwest::Url::parse(&value)?;
            if !matches!(url.scheme(), "http" | "https")
                || !url.username().is_empty()
                || url.password().is_some()
                || url.query().is_some()
                || url.fragment().is_some()
            {
                return Err(
                    "PROMETHEUS_URL must be HTTP(S), without credentials, query or fragment".into(),
                );
            }
            if !url.path().ends_with('/') {
                url.set_path(&format!("{}/", url.path()));
            }
            Some(url)
        }
        Err(std::env::VarError::NotPresent) => None,
        Err(error) => return Err(error.into()),
    };
    let address = std::env::var("BIND_ADDR").unwrap_or_else(|_| "127.0.0.1:3100".into());
    let listener = tokio::net::TcpListener::bind(&address).await?;
    tracing::info!(%address, mode = if prometheus.is_some() { "live" } else { "demo" }, "KubeGraph listening");
    axum::serve(
        listener,
        router(app(prometheus, std::env::var("PROMETHEUS_TOKEN").ok())),
    )
    .with_graceful_shutdown(async {
        let _ = tokio::signal::ctrl_c().await;
    })
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[test]
    fn validates_selectors_and_bounds_range_resolution() {
        assert!(valid_label("payments-api-7c4d9"));
        for label in ["", "pod\"}", "../bad", "UPPER"] {
            assert!(!valid_label(label));
        }
        assert!(range_seconds("30d").is_err());
        for range in ["1h", "6h", "24h", "7d"] {
            let seconds = range_seconds(range).unwrap();
            let step = seconds.div_ceil(360).max(15);
            assert!(seconds / step <= 360);
        }
    }

    #[tokio::test]
    async fn detail_uses_bounded_range_and_rejects_injected_selectors() {
        let upstream = Router::new().route("/api/v1/query_range", get(|Query(params): Query<BTreeMap<String, String>>| async move {
                let step: u64 = params["step"].parse().unwrap();
                let start: f64 = params["start"].parse().unwrap();
                let end: f64 = params["end"].parse().unwrap();
                assert!((end - start) / step as f64 <= 360.0);
                assert!(params["query"].contains("namespace=\"payments\",pod=\"api-123\""));
                Json(json!({"status":"success","data":{"resultType":"matrix","result":[{"metric":{},"values":[[start,"0"],[end,"1"]]}]}}))
            }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url =
            reqwest::Url::parse(&format!("http://{}/", listener.local_addr().unwrap())).unwrap();
        let server = tokio::spawn(async move { axum::serve(listener, upstream).await.unwrap() });
        let state = app(Some(url), None);
        let value = detail(
            State(state.clone()),
            Query(DetailQuery {
                namespace: "payments".into(),
                pod: "api-123".into(),
                range: "7d".into(),
            }),
        )
        .await
        .unwrap()
        .0;
        assert_eq!(value["metrics"].as_array().unwrap().len(), 6);
        assert_eq!(value["step"], 1680);
        let invalid = detail(
            State(state),
            Query(DetailQuery {
                namespace: "payments".into(),
                pod: "api\"} or up".into(),
                range: "7d".into(),
            }),
        )
        .await
        .err()
        .unwrap();
        assert_eq!(invalid.0, StatusCode::BAD_REQUEST);
        server.abort();
    }

    #[tokio::test]
    async fn custom_panels_preserve_multiple_series_cache_and_enforce_limits() {
        let count = Arc::new(AtomicUsize::new(0));
        let calls = count.clone();
        let upstream = Router::new().route("/api/v1/query_range", get(move |Query(params): Query<BTreeMap<String, String>>| {
            let calls = calls.clone();
            async move {
                calls.fetch_add(1, Ordering::SeqCst);
                let expression = &params["query"];
                let series = if expression == "too_many" { 51 } else { 2 };
                let result: Vec<_> = (0..series).map(|i| json!({"metric":{"namespace":format!("ns-{i}")},"values":[[1000,"0"],[1015,"NaN"]]})).collect();
                Json(json!({"status":"success","warnings":["partial"],"data":{"resultType":"matrix","result":result}}))
            }
        }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url =
            reqwest::Url::parse(&format!("http://{}/", listener.local_addr().unwrap())).unwrap();
        let server = tokio::spawn(async move { axum::serve(listener, upstream).await.unwrap() });
        let state = app(Some(url), None);
        for _ in 0..2 {
            let value = panel(
                State(state.clone()),
                Query(PanelQuery {
                    expression: "sum by (namespace) (up)".into(),
                    range: "7d".into(),
                }),
            )
            .await
            .unwrap()
            .0;
            assert_eq!(value["metrics"][0]["samples"].as_array().unwrap().len(), 2);
            assert_eq!(value["metrics"][0]["samples"][0]["values"][0][1], "0");
            assert_eq!(value["metrics"][0]["warnings"], json!(["partial"]));
            assert_eq!(value["step"], 1680);
        }
        assert_eq!(count.load(Ordering::SeqCst), 1);
        let error = panel(
            State(state.clone()),
            Query(PanelQuery {
                expression: "too_many".into(),
                range: "1h".into(),
            }),
        )
        .await
        .err()
        .unwrap();
        assert_eq!(error.0, StatusCode::UNPROCESSABLE_ENTITY);
        for expression in ["".to_string(), "a".repeat(4097)] {
            assert_eq!(
                panel(
                    State(state.clone()),
                    Query(PanelQuery {
                        expression,
                        range: "1h".into()
                    })
                )
                .await
                .err()
                .unwrap()
                .0,
                StatusCode::BAD_REQUEST
            );
        }
        server.abort();
    }

    #[tokio::test]
    async fn coalesces_overviews_and_preserves_empty_data_and_warnings() {
        let count = Arc::new(AtomicUsize::new(0));
        let calls = count.clone();
        let upstream = Router::new().route("/api/v1/query", get(move || {
            let calls = calls.clone();
            async move {
                calls.fetch_add(1, Ordering::SeqCst);
                Json(json!({"status":"success","warnings":["partial data"],"data":{"resultType":"vector","result":[]}}))
            }
        }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url =
            reqwest::Url::parse(&format!("http://{}/", listener.local_addr().unwrap())).unwrap();
        let server = tokio::spawn(async move { axum::serve(listener, upstream).await.unwrap() });
        let state = app(Some(url), None);
        let (a, b) = tokio::join!(overview(State(state.clone())), overview(State(state)));
        let a = a.unwrap().0;
        assert_eq!(a, b.unwrap().0);
        assert_eq!(count.load(Ordering::SeqCst), QUERIES.len());
        assert_eq!(a["metrics"][0]["samples"], json!([]));
        assert_eq!(a["metrics"][0]["warnings"], json!(["partial data"]));
        server.abort();
    }

    #[tokio::test]
    async fn reports_upstream_errors_without_success_fallback() {
        let upstream = Router::new().route(
            "/api/v1/query",
            get(|| async { Json(json!({"status":"error","error":"query execution failed"})) }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url =
            reqwest::Url::parse(&format!("http://{}/", listener.local_addr().unwrap())).unwrap();
        let server = tokio::spawn(async move { axum::serve(listener, upstream).await.unwrap() });
        let error = app(Some(url), None)
            .query("cpu", "up", None)
            .await
            .err()
            .unwrap();
        assert_eq!(error.0, StatusCode::BAD_GATEWAY);
        assert!(error.1.contains("query execution failed"));
        assert!(overview(State(app(None, None))).await.is_err());
        server.abort();
    }
}
