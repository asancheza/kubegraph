import React, { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Activity, ArrowDown, ArrowLeft, ArrowRight, Box, Check, ChevronRight, CircleHelp, Cpu, Database, ExternalLink, Layers, LayoutDashboard, Moon, Network, RefreshCw, Search, Server, ShieldCheck, SlidersHorizontal, Sun, X, Zap } from "lucide-react";
import { cpu, memory, filterPods, key, numeric, podsFrom, reason, signal, sumKnown, type Pod, type Snapshot } from "./model";
import { demoDetail, demoOverview } from "./demo";
import "./style.css";
import { applyTheme, initialTheme } from "./theme";
import Dashboard from "./Dashboard";

const Chart = lazy(() => import("./Chart").then(m => ({ default: m.Chart })));
const PanelExamples = lazy(() => import("./PanelExamples"));
const staticDemo = import.meta.env.VITE_PAGES === "true";
type Mode = "demo" | "live";
async function fetchJson<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.error ?? `Request failed: HTTP ${response.status}`);
  }
  return response.json();
}

function App() {
  const [theme, setTheme] = useState(initialTheme);
  const [view, setView] = useState<"overview" | "dashboard">("dashboard");
  const [mode, setMode] = useState<Mode>();
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [revision, setRevision] = useState(0);
  const [namespace, setNamespace] = useState("all");
  const [search, setSearch] = useState("");
  const [attention, setAttention] = useState(false);
  const [sort, setSort] = useState<"signal" | "cpu" | "memory">("signal");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<string>();
  const [range, setRange] = useState("1h");
  const [detail, setDetail] = useState<Snapshot>();
  const [detailError, setDetailError] = useState("");
  const [help, setHelp] = useState(false);
  const [visible, setVisible] = useState(!document.hidden);
  const [clock, setClock] = useState(Date.now() / 1000);
  const searchRef = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => applyTheme(theme), [theme]);
  useEffect(() => {
    if (!selected && !help) return;
    const dialog = document.querySelector<HTMLElement>(help ? ".help-modal" : ".detail-drawer");
    if (!dialog) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusable = () => [...dialog.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],select,input,[tabindex="0"]')];
    focusable()[0]?.focus();
    const trap = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const elements = focusable();
      const first = elements[0], last = elements[elements.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    dialog.addEventListener("keydown", trap);
    return () => { dialog.removeEventListener("keydown", trap); if (previous?.isConnected) previous.focus(); };
  }, [selected, help]);
  useEffect(() => {
    const visibility = () => setVisible(!document.hidden);
    const keyboard = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setSelected(undefined); setHelp(false); }
      if ((event.metaKey || event.ctrlKey) && event.key === "k") { event.preventDefault(); searchRef.current?.focus(); }
    };
    document.addEventListener("visibilitychange", visibility);
    document.addEventListener("keydown", keyboard);
    const timer = window.setInterval(() => setClock(Date.now() / 1000), 10000);
    return () => { document.removeEventListener("visibilitychange", visibility); document.removeEventListener("keydown", keyboard); clearInterval(timer); };
  }, []);

  useEffect(() => {
    if (staticDemo) { setMode("demo"); return; }
    const controller = new AbortController();
    fetchJson<{ mode: Mode }>("/api/config", controller.signal).then(config => setMode(config.mode)).catch(error => {
      if (!controller.signal.aborted) setError(String(error));
    });
    return () => controller.abort();
  }, [revision]);

  useEffect(() => {
    if (!mode || !visible || view !== "overview") return;
    let controller: AbortController | undefined;
    const refresh = async () => {
      controller?.abort();
      controller = new AbortController();
      const current = controller;
      setLoading(true);
      try {
        const next = mode === "demo" ? demoOverview() : await fetchJson<Snapshot>("/api/overview", current.signal);
        if (!current.signal.aborted) { setSnapshot(next); setError(""); }
      } catch (error) {
        if (!current.signal.aborted) setError(String(error));
      } finally { if (!current.signal.aborted) setLoading(false); }
    };
    void refresh();
    const timer = window.setInterval(refresh, 30000);
    return () => { clearInterval(timer); controller?.abort(); };
  }, [mode, visible, revision, view]);

  const pods = useMemo(() => snapshot ? podsFrom(snapshot) : [], [snapshot]);
  const at = Math.max(clock, snapshot?.observedAt ?? clock);
  const namespaces = useMemo(() => [...new Set(pods.map(p => p.namespace))].sort(), [pods]);
  const scoped = useMemo(() => filterPods(pods, namespace, "", false, at), [pods, namespace, at]);
  const filtered = useMemo(() => filterPods(pods, namespace, search, attention, at).sort((a, b) => {
    if (sort !== "signal") return (b[sort] ?? -1) - (a[sort] ?? -1);
    const rank = { Attention: 0, Unknown: 1, Healthy: 2 };
    return rank[signal(a, at)] - rank[signal(b, at)] || a.workload.localeCompare(b.workload);
  }), [pods, namespace, search, attention, sort, at]);
  useEffect(() => setPage(0), [namespace, search, attention, sort]);
  const maxPage = Math.max(0, Math.ceil(filtered.length / 50) - 1);
  const currentPage = Math.min(page, maxPage);
  const currentPod = pods.find(p => key(p.namespace, p.name) === selected);

  useEffect(() => {
    setDetail(undefined); setDetailError("");
    if (!currentPod || !mode || !visible) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ namespace: currentPod.namespace, pod: currentPod.name, range });
    if (mode === "demo") setDetail(demoDetail(currentPod, range));
    else fetchJson<Snapshot>(`/api/pod?${query}`, controller.signal).then(setDetail).catch(error => {
      if (!controller.signal.aborted) setDetailError(String(error));
    });
    return () => controller.abort();
  }, [selected, range, mode, snapshot, visible]);

  const attentionCount = scoped.filter(p => signal(p, at) === "Attention").length;
  const unknownCount = scoped.filter(p => signal(p, at) === "Unknown").length;
  const workloadCount = new Set(scoped.map(p => `${p.namespace}/${p.kind}/${p.workload}`)).size;
  const nodes = snapshot?.metrics.find(m => m.name === "nodes")?.samples ?? [];
  const readyNodes = nodes.filter(s => s.value && at - s.value[0] <= 120 && numeric(s.value[1]) === 1).length;
  const warnings = [...new Set(snapshot?.metrics.flatMap(m => m.warnings) ?? [])];
  const freshScoped = scoped.filter(p => at - p.timestamp <= 120);
  const totalCpu = sumKnown(freshScoped, "cpu"), totalMemory = sumKnown(freshScoped, "memory");
  const metricsIncomplete = freshScoped.length !== scoped.length || freshScoped.some(p => p.cpu === null || p.memory === null);

  return <div className="app-shell">
    <aside className="sidebar" inert={Boolean(selected || help)}>
      <a className="brand" href={staticDemo ? "../" : "/"} aria-label="KubeGraph home"><span className="brand-mark"><Network size={23} /></span><span>kube<span className="brand-light">graph</span><small>KUBERNETES, IN FOCUS</small></span></a>
      <div className="workspace"><span className="workspace-icon"><Box size={18}/></span><div>{mode === "demo" ? "Sandbox cluster" : "Connected cluster"}<small>{mode === "demo" ? "Sample environment" : "Prometheus datasource"}</small></div><span className="dot"/></div>
      <div className="nav-label">EXPLORE</div>
      <button className={view === "dashboard" ? "nav-item active" : "nav-item"} onClick={() => { setView("dashboard"); setSelected(undefined); }}><LayoutDashboard size={18}/> My dashboard</button>
      <button className={view === "overview" && !attention ? "nav-item active" : "nav-item"} onClick={() => { setView("overview"); setAttention(false); setSelected(undefined); }}><Layers size={18}/> Overview</button>
      <button className={view === "overview" && attention ? "nav-item active" : "nav-item"} onClick={() => { setView("overview"); setAttention(true); setSelected(undefined); }}><Activity size={18}/> Needs attention {snapshot && <span className="nav-count">{attentionCount}</span>}</button>
      <div className="sidebar-note"><Zap size={19}/><h4>Your queries. Your graphs.</h4><p>Build your own panels, or explore the Kubernetes views ready to use.</p></div>
      <button className="nav-item sidebar-help" onClick={() => setHelp(true)}><CircleHelp size={18}/> Connection & metrics</button>
      <div className="sidebar-footer"><ShieldCheck size={14}/> Read-only by design <span>v0.1</span></div>
    </aside>
    <main className="main" inert={Boolean(selected || help)}>
      <header className="topbar"><div className="breadcrumb">Workspace <ChevronRight size={14}/><span>{view === "dashboard" ? "My dashboard" : attention ? "Needs attention" : "Overview"}</span></div><div className="topbar-right"><button className="icon-button theme-toggle" aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`} onClick={() => setTheme(t => t === "dark" ? "light" : "dark")}>{theme === "dark" ? <Sun size={19}/> : <Moon size={19}/>}</button><span className={`mode-badge ${mode === "demo" ? "demo" : ""}`}><span className="dot"/>{mode === "demo" ? "DEMO DATA" : mode === "live" ? "PROMETHEUS LIVE" : "CONNECTING"}</span><button className="icon-button" onClick={() => setHelp(true)} aria-label="Connection help"><CircleHelp size={18}/></button></div></header>
      <div className="content">
        {view === "dashboard" ? <>{error && <div className="error-banner" role="alert">{error}</div>}<Dashboard mode={mode} theme={theme} visible={visible}/></> : <>
        <div className="page-heading"><div><div className="eyebrow">YOUR CLUSTER AT A GLANCE</div><h1>{attention ? "Focus on what matters." : "Kubernetes, in focus."}</h1><p>Understand your workloads. Find the signal. Skip the dashboard sprawl.</p></div><button className="button refresh" onClick={() => setRevision(r => r + 1)} disabled={loading}><RefreshCw size={15} className={loading ? "spin" : ""}/>{loading ? "Refreshing" : "Refresh"}</button></div>
        {mode === "demo" && <div className="demo-banner"><Zap size={16}/><span><strong>You're exploring a demo.</strong> These are synthetic metrics, not your Kubernetes cluster.</span><button onClick={() => setHelp(true)}>Connect Prometheus <ArrowRight size={14}/></button></div>}
        {error && <div className="error-banner" role="alert">{error}. {snapshot ? "Last successful snapshot remains visible; freshness is indicated below." : "No cluster data loaded."}</div>}
        {warnings.map(w => <div className="warning-banner" role="status" key={w}>Prometheus warning: {w}</div>)}
        <div className="toolbar"><label className="select-label"><Layers size={16}/><select aria-label="Namespace" value={namespace} onChange={e => setNamespace(e.target.value)}><option value="all">All namespaces</option>{namespaces.map(n => <option key={n}>{n}</option>)}</select></label><span className="toolbar-description">Scope your view, keep your context.</span><span className="freshness"><span className={`dot ${error || (snapshot && at - snapshot.observedAt > 120) ? "amber" : ""}`}/>{snapshot ? `${Math.max(0, Math.floor(at - snapshot.observedAt))}s since snapshot` : "Waiting for data"} · 30s refresh</span></div>
        <div className="stats">
          <Stat icon={<Layers size={18}/>} label="WORKLOADS" value={snapshot ? String(workloadCount) : "—"} detail={`${scoped.length} pods · ${namespace === "all" ? namespaces.length + " namespaces" : namespace}`} />
          <Stat icon={<Cpu size={18}/>} label="CPU USAGE" value={cpu(totalCpu)} detail={metricsIncomplete ? "Partial data · observed pod usage" : "Observed pod usage · 5m rate"} />
          <Stat icon={<Database size={18}/>} label="MEMORY USAGE" value={memory(totalMemory)} detail={metricsIncomplete ? "Partial data · working set" : "Pod working set · not allocation"} />
          <Stat icon={<Activity size={18}/>} label="NEEDS ATTENTION" value={snapshot ? String(attentionCount) : "—"} detail={`${unknownCount} pods with unknown health`} attention={attentionCount > 0} onClick={() => setAttention(!attention)} />
        </div>
        <div className="insight-strip"><span className="insight-icon"><Server size={17}/></span><strong>{nodes.length ? `${readyNodes}/${nodes.length} nodes ready` : "Node readiness unavailable"}</strong><span className="separator"/><span>Signals use readiness, pending state, restarts and proximity to limits.</span><button onClick={() => setHelp(true)}>How it works <ArrowRight size={14}/></button></div>
        <section className="workloads-panel">
          <div className="section-heading"><div><h2>Workload explorer <span className="count-chip">{filtered.length} pods</span></h2><p>Start with a signal. Select a pod to see the full picture.</p></div><span className="read-only"><ShieldCheck size={14}/> READ ONLY</span></div>
          <div className="table-controls"><label className="search"><Search size={17}/><input ref={searchRef} placeholder="Search workloads, pods, namespaces…" value={search} onChange={e => setSearch(e.target.value)} aria-label="Search workloads"/><kbd>⌘ K</kbd></label><button className={`button filter ${attention ? "selected" : ""}`} onClick={() => setAttention(!attention)}><SlidersHorizontal size={15}/> Needs attention {attention && <Check size={14}/>}</button><label className="sort-label">Sort <select aria-label="Sort workloads" value={sort} onChange={e => setSort(e.target.value as typeof sort)}><option value="signal">Signal first</option><option value="cpu">CPU usage</option><option value="memory">Memory usage</option></select></label></div>
          <div className="table-scroll"><table><thead><tr><th>WORKLOAD / POD</th><th>NAMESPACE</th><th>SIGNAL</th><th>CPU <ArrowDown size={12}/></th><th>MEMORY</th><th>RESTARTS · 1H</th><th><span className="sr-only">Details</span></th></tr></thead><tbody>
            {filtered.slice(currentPage * 50, (currentPage + 1) * 50).map(p => <tr key={key(p.namespace, p.name)}>
              <td><button className="pod-link" onClick={() => setSelected(key(p.namespace, p.name))}><span className="pod-icon"><Box size={17}/></span><span><strong>{p.workload}</strong><small>{p.name}</small></span></button></td><td><span className="namespace-tag">{p.namespace}</span></td>
              <td><span className={`signal ${signal(p, at).toLowerCase()}`}><span className="dot"/>{signal(p, at)}</span><small className="signal-reason">{reason(p, at)}</small></td>
              <td><Resource value={p.cpu} limit={p.cpuLimit} format={cpu}/></td><td><Resource value={p.memory} limit={p.memoryLimit} format={memory}/></td><td><span className={(p.restarts ?? 0) >= 1 ? "restart-warning" : "muted"}>{p.restarts === null ? "—" : Math.round(p.restarts)}</span></td>
              <td><button className="icon-button" aria-label={`Inspect ${p.name}`} onClick={() => setSelected(key(p.namespace, p.name))}><ChevronRight size={17}/></button></td>
            </tr>)}
          </tbody></table></div>
          {!filtered.length && <div className="empty-state"><Search size={28}/><h3>{loading ? "Reading your cluster…" : pods.length ? "No matching pods" : "No pod inventory available"}</h3><p>{pods.length ? "Try a different namespace, search or signal filter." : mode === "live" ? "Ensure kube-state-metrics is scraped by Prometheus, including kube_pod_info." : "Connect to the backend to load the demo."}</p></div>}
          <div className="table-footer"><span>{filtered.length ? `${currentPage * 50 + 1}–${Math.min((currentPage + 1) * 50, filtered.length)} of ${filtered.length} pods` : "0 pods"} <span className="muted">· max 50 rendered per page</span></span><div><button className="icon-button" disabled={currentPage === 0} aria-label="Previous page" onClick={() => setPage(currentPage - 1)}><ArrowLeft size={15}/></button><button className="icon-button" disabled={currentPage === maxPage} aria-label="Next page" onClick={() => setPage(currentPage + 1)}><ArrowRight size={15}/></button></div></div>
        </section>
        <footer className="page-footer"><span><Network size={14}/> Built for Kubernetes. Powered by Prometheus.</span><span>No agents. No cluster mutations.</span></footer>
        </>}
      </div>
    </main>
    {selected && <div className="drawer-shade" onClick={() => setSelected(undefined)}><aside className="detail-drawer" role="dialog" aria-modal="true" aria-label="Pod detail" onClick={e => e.stopPropagation()}><div className="drawer-top"><span className="eyebrow">POD INSPECTOR</span><button className="icon-button" aria-label="Close pod detail" onClick={() => setSelected(undefined)}><X size={20}/></button></div>
      {currentPod ? <><div className="detail-heading"><span className="pod-icon large"><Box size={25}/></span><h2>{currentPod.workload}</h2><p>{currentPod.kind} · {currentPod.namespace}</p><code>{currentPod.name}</code></div><div className="detail-signal"><span className={`signal ${signal(currentPod, at).toLowerCase()}`}><span className="dot"/>{signal(currentPod, at)}</span><span>{reason(currentPod, at)}</span></div><div className="range-controls"><h3>Resource history</h3><div>{["1h", "6h", "24h", "7d"].map(r => <button key={r} className={range === r ? "selected" : ""} onClick={() => setRange(r)}>{r}</button>)}</div></div>
      {detailError && <div className="error-banner" role="alert">{detailError}</div>}{!detail && !detailError && <div className="empty-state">Loading resource history…</div>}
      {detail && <Suspense fallback={<div className="empty-state">Loading charts…</div>}><Chart snapshot={detail} theme={theme} metric="cpu" title="CPU" unit="cores"/><Chart snapshot={detail} theme={theme} metric="memory" title="Memory working set" unit="MiB"/></Suspense>}
      {detail?.metrics.flatMap(m => m.warnings.map(w => <p className="warning-banner" key={`${m.name}/${w}`}>{m.name}: {w}</p>))}
      <div className="detail-note"><CircleHelp size={18}/><p>Dashed lines show requests and limits when reported. Missing series are not zero. Usage above a request is not, by itself, a failure.</p></div></> : <div className="empty-state">This pod is no longer present in the current inventory.</div>}
    </aside></div>}
    {help && <div className="modal-shade" onClick={() => setHelp(false)}><section className="help-modal" role="dialog" aria-modal="true" aria-label="Connection and metrics" onClick={e => e.stopPropagation()}><div className="section-heading"><h2>Connect your cluster</h2><button className="icon-button" aria-label="Close connection help" onClick={() => setHelp(false)}><X size={20}/></button></div><p>KubeGraph queries one Prometheus datasource on the server. Credentials never go to the browser.</p><h3>Start with a reachable Prometheus</h3><pre>kubectl -n monitoring port-forward svc/prometheus 9090:9090</pre><p>Replace the service and namespace with your installation. Then start KubeGraph:</p><pre>PROMETHEUS_URL=http://127.0.0.1:9090 cargo run</pre><h3>Required collectors</h3><p><strong>kube-state-metrics</strong> provides inventory, owners, readiness, requests, limits and restarts. <strong>kubelet/cAdvisor</strong> provides CPU and working-set memory.</p><h3>What signals mean</h3><p>Attention: pod not ready or pending, at least one restart in the last hour, or usage at/above 85% of a positive limit. Unknown: stale inventory (&gt;120s) or missing readiness/usage. These are signals, not root-cause diagnoses.</p><p className="muted">v0.1 expects one cluster per datasource. No logs, events, authentication or cluster actions yet. Keep access private.</p><a className="docs-link" href="https://prometheus.io/docs/prometheus/latest/querying/api/" target="_blank" rel="noreferrer">Prometheus API documentation <ExternalLink size={14}/></a></section></div>}
  </div>;
}

function Stat({ icon, label, value, detail, attention, onClick }: { icon: React.ReactNode; label: string; value: string; detail: string; attention?: boolean; onClick?: () => void }) {
  const content = <><div className="stat-label">{label}<span className={attention ? "stat-icon amber-text" : "stat-icon"}>{icon}</span></div><div className={`stat-value ${attention ? "amber-text" : ""}`}>{value}</div><div className="stat-detail">{detail}</div></>;
  return onClick ? <button className="stat-card actionable" onClick={onClick}>{content}</button> : <div className="stat-card">{content}</div>;
}
function Resource({ value, limit, format }: { value: number | null; limit: number | null; format: (n: number | null) => string }) {
  const ratio = value !== null && limit !== null && limit > 0 ? value / limit : null;
  return <div className="resource"><span>{format(value)}</span>{ratio !== null ? <div className={`resource-track ${ratio >= .85 ? "warn" : ""}`} title={`${Math.round(ratio * 100)}% of limit`}><span style={{ width: `${Math.min(100, Math.max(0, ratio * 100))}%` }}/></div> : <small className="muted">{value === null ? "No usage data" : "No positive limit"}</small>}</div>;
}
createRoot(document.getElementById("root")!).render(<React.StrictMode>{new URLSearchParams(location.search).has("examples") ? <Suspense fallback={<div className="empty-state">Loading panel examples…</div>}><PanelExamples/></Suspense> : <App/>}</React.StrictMode>);
