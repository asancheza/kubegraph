import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { ChartNoAxesCombined, Code, Pencil, Plus, RefreshCw, Trash2, X } from "lucide-react";
import { demoPanel, isUnit, isVisualization, loadPanels, MAX_PANELS, STORAGE_KEY, TEMPLATES, UNITS, VISUALIZATIONS, validatePanel, type Panel } from "./panels";
import type { Snapshot } from "./model";
import type { Theme } from "./theme";

const PanelChart = lazy(() => import("./PanelChart"));
type Mode = "demo" | "live";
async function queryPanel(panel: Panel, range: string, mode: Mode, signal: AbortSignal): Promise<Snapshot> {
  if (mode === "demo") return demoPanel(panel, range);
  const params = new URLSearchParams({ expression: panel.expression, range });
  const response = await fetch(`/api/panel?${params}`, { signal });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.error ?? `Panel query failed: HTTP ${response.status}`);
  }
  return response.json();
}
function GraphPanel({ panel, range, mode, theme, visible, revision, onEdit, onDelete }: {
  panel: Panel; range: string; mode: Mode; theme: Theme; visible: boolean; revision: number; onEdit: () => void; onDelete: () => void;
}) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [inView, setInView] = useState(false);
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    const observer = new IntersectionObserver(entries => setInView(entries[0].isIntersecting), { rootMargin: "100px" });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => { setSnapshot(undefined); setError(""); }, [panel.expression, range, mode]);
  useEffect(() => {
    if (!visible || !inView) return;
    let controller: AbortController | undefined;
    const refresh = async () => {
      controller?.abort();
      controller = new AbortController();
      const current = controller;
      setLoading(true);
      try {
        const next = await queryPanel(panel, range, mode, current.signal);
        if (!current.signal.aborted) { setSnapshot(next); setError(""); }
      } catch (error) { if (!current.signal.aborted) setError(String(error)); }
      finally { if (!current.signal.aborted) setLoading(false); }
    };
    void refresh();
    const timer = window.setInterval(refresh, 30000);
    return () => { clearInterval(timer); controller?.abort(); };
  }, [panel.expression, range, mode, visible, inView, revision]);
  return <section ref={ref} className="dashboard-panel" aria-label={`Panel ${panel.title}`}>
    <div className="section-heading"><h2>{panel.title}</h2><div className="panel-actions">
      <button className="icon-button" aria-label={`Edit ${panel.title}`} onClick={onEdit}><Pencil size={15}/></button>
      <button className="icon-button" aria-label={`Delete ${panel.title}`} onClick={onDelete}><Trash2 size={15}/></button>
    </div></div>
    {error && <div className="error-banner" role="alert">{error}{snapshot && " Last successful chart retained; see snapshot time below."}</div>}
    {snapshot ? <Suspense fallback={<div className="empty-state">Loading chart renderer…</div>}><PanelChart panel={panel} snapshot={snapshot} theme={theme}/></Suspense>
      : !error && <div className="empty-state">{loading ? "Running query…" : "Chart loads when visible."}</div>}
    {snapshot?.metrics.flatMap(m => m.warnings).map((warning, i) => <div className="warning-banner" key={i}>Prometheus warning: {warning}</div>)}
    <div className="panel-meta"><span>{mode === "demo" ? "Synthetic preview" : "Prometheus"}{snapshot ? ` · snapshot ${new Date(snapshot.observedAt * 1000).toLocaleTimeString()}` : ""}{loading ? " · refreshing" : ""}</span><details><summary><Code size={12}/> PromQL</summary><pre>{panel.expression}</pre></details></div>
  </section>;
}
function PanelEditor({ initial, creating, mode, theme, visible, saveError, onSave, onClose }: {
  initial: Panel; creating: boolean; mode: Mode; theme: Theme; visible: boolean; saveError: string; onSave: (panel: Panel) => void; onClose: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<Snapshot>();
  const [loading, setLoading] = useState(false);
  const controller = useRef<AbortController | undefined>(undefined);
  const dialog = useRef<HTMLElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const root = dialog.current;
    root?.querySelector<HTMLInputElement>("input")?.focus();
    const keyboard = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); onCloseRef.current(); }
      if (event.key === "Tab") {
        const elements = [...(root?.querySelectorAll<HTMLElement>("button:not(:disabled),input,textarea,select") ?? [])];
        const first = elements[0], last = elements[elements.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    };
    root?.addEventListener("keydown", keyboard);
    return () => { controller.current?.abort(); root?.removeEventListener("keydown", keyboard); previous?.focus(); };
  }, []);
  useEffect(() => {
    controller.current?.abort(); setPreview(undefined); setLoading(false); setError("");
  }, [draft.expression, draft.unit]);
  useEffect(() => { if (!visible) { controller.current?.abort(); setLoading(false); } }, [visible]);
  const run = async () => {
    const error = validatePanel(draft);
    if (error) { setError(error); return; }
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setLoading(true); setError("");
    try {
      const result = await queryPanel(draft, "1h", mode, current.signal);
      if (!current.signal.aborted) setPreview(result);
    } catch (error) { if (!current.signal.aborted) setError(String(error)); }
    finally { if (!current.signal.aborted) setLoading(false); }
  };
  return <div className="modal-shade" onClick={onClose}><section ref={dialog} className="help-modal panel-editor" role="dialog" aria-modal="true" aria-label="Panel editor" onClick={e => e.stopPropagation()}>
    <div className="section-heading"><h2>{creating ? "Create panel" : "Edit panel"}</h2><button className="icon-button" aria-label="Close panel editor" onClick={onClose}><X size={19}/></button></div>
    <p>Define a graph panel. Your configuration is saved in this browser, separately from Prometheus.</p>
    <form onSubmit={e => { e.preventDefault(); const error = validatePanel(draft); if (error) setError(error); else onSave({ ...draft, title: draft.title.trim(), expression: draft.expression.trim() }); }}>
      <label className="editor-field">Panel title<input required maxLength={80} value={draft.title} onChange={e => setDraft(p => ({ ...p, title: e.target.value }))}/></label>
      <label className="editor-field">Visualization<select value={draft.visualization} onChange={e => { const visualization = e.target.value; if (isVisualization(visualization)) setDraft(p => ({ ...p, visualization })); }}>{VISUALIZATIONS.map(type => <option key={type.value} value={type.value}>{type.label}</option>)}</select></label>
      <p className="editor-hint">{draft.visualization === "line" || draft.visualization === "area" ? "Time series over the selected range. Areas are overlaid, not stacked." : draft.visualization === "histogram" ? "Distribution of finite sampled values across all series in the selected range. This is not a Prometheus bucket histogram." : "Latest sample per series. A missing or non-finite latest sample stays unknown, not zero."}</p>
      {draft.visualization === "gauge" && <div className="editor-columns"><label className="editor-field">Gauge minimum<input type="number" required step="any" value={Number.isFinite(draft.gaugeMin ?? 0) ? draft.gaugeMin ?? 0 : ""} onChange={e => setDraft(p => ({ ...p, gaugeMin: e.target.valueAsNumber }))}/></label><label className="editor-field">Gauge maximum<input type="number" required step="any" value={Number.isFinite(draft.gaugeMax ?? 100) ? draft.gaugeMax ?? 100 : ""} onChange={e => setDraft(p => ({ ...p, gaugeMax: e.target.valueAsNumber }))}/></label><p className="editor-hint">Bounds use displayed units (MiB for bytes). Values outside the range are explicitly marked.</p></div>}
      <label className="editor-field">Start from a query template<select value="" onChange={e => {
        const template = TEMPLATES.find(t => t.title === e.target.value);
        if (template) setDraft(p => ({ ...p, title: template.title, expression: template.expression, unit: template.unit, legend: template.legend }));
      }}><option value="">Choose template…</option>{TEMPLATES.map(t => <option key={t.title}>{t.title}</option>)}</select></label>
      <label className="editor-field">PromQL query<textarea required rows={4} value={draft.expression} onChange={e => setDraft(p => ({ ...p, expression: e.target.value }))}/></label>
      <div className="editor-columns"><label className="editor-field">Unit<select value={draft.unit} onChange={e => { const unit = e.target.value; if (isUnit(unit)) setDraft(p => ({ ...p, unit })); }}>{UNITS.map(u => <option key={u}>{u}</option>)}</select></label>
      <label className="editor-field">Legend<input maxLength={120} placeholder="{{namespace}} / {{pod}}" value={draft.legend} onChange={e => setDraft(p => ({ ...p, legend: e.target.value }))}/></label></div>
      <p className="editor-hint">Legend supports Prometheus labels such as {"{{namespace}}"}; blank shows all labels. Percent expects 0–100: multiply a ratio by 100 in PromQL.</p>
      {mode === "demo" && <div className="warning-banner">Offline demo: only the three templates produce synthetic previews. Other queries can be saved, but are not evaluated here.</div>}
      {error && <div className="error-banner" role="alert">{error}</div>}
      {saveError && <div className="error-banner" role="alert">{saveError}</div>}
      {preview && !validatePanel(draft) && <Suspense fallback={<div className="empty-state">Loading preview…</div>}><PanelChart panel={draft} snapshot={preview} theme={theme}/></Suspense>}
      <div className="editor-footer"><button type="button" className="button" onClick={run} disabled={loading || !visible}><ChartNoAxesCombined size={14}/>{loading ? "Running…" : "Run preview · 1h"}</button><button type="submit" className="button primary">Save panel</button></div>
    </form>
  </section></div>;
}
export default function Dashboard({ mode, theme, visible }: { mode: Mode | undefined; theme: Theme; visible: boolean }) {
  const [loaded] = useState(loadPanels);
  const [panels, setPanels] = useState(loaded.panels);
  const [error, setError] = useState(loaded.error);
  const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState<Panel>();
  const [deleting, setDeleting] = useState<Panel>();
  const [range, setRange] = useState("1h");
  const [revision, setRevision] = useState(0);
  const save = (next: Panel[]): boolean => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); }
    catch (error) { setError(`Could not save dashboard. Changes were not applied. ${String(error)}`); return false; }
    setPanels(next); setError(""); setNotice("Dashboard saved in this browser.");
    return true;
  };
  return <>
    <div className="dashboard-content" inert={Boolean(editing || deleting)}>
      <div className="page-heading"><div><div className="eyebrow">YOUR QUERIES. YOUR GRAPHS.</div><h1>My dashboard.</h1><p>Create panels with PromQL, six visualizations and label-based legends.</p></div><div className="dashboard-buttons"><button className="button" onClick={() => setRevision(r => r + 1)}><RefreshCw size={14}/> Refresh</button><button className="button primary" disabled={!mode || panels.length >= MAX_PANELS || Boolean(loaded.error && error)} onClick={() => setEditing({ id: `panel-${crypto.randomUUID()}`, title: "", expression: TEMPLATES[0].expression, unit: "cores", legend: "{{namespace}}", visualization: "line" })}><Plus size={15}/> New panel</button></div></div>
      {mode === "demo" && <div className="demo-banner">Synthetic demo. Create and save panels here; arbitrary PromQL requires a locally running Rust backend connected to Prometheus.</div>}
      {error && <div className="error-banner" role="alert">{error}{loaded.error && <button className="button" onClick={() => { if (save([])) setNotice("Stored dashboard replaced with an empty dashboard."); }}>Replace stored dashboard with empty dashboard</button>}</div>}
      {notice && <p className="dashboard-notice" role="status">{notice}</p>}
      <div className="toolbar"><div className="range-controls dashboard-range"><h3>Time range</h3><div>{["1h", "6h", "24h", "7d"].map(r => <button key={r} className={range === r ? "selected" : ""} onClick={() => setRange(r)}>{r}</button>)}</div></div><span className="freshness">{panels.length}/{MAX_PANELS} panels · 30s refresh · visible panels only</span></div>
      {!panels.length && <div className="workloads-panel empty-state"><ChartNoAxesCombined size={30}/><h3>Your dashboard starts here</h3><p>Choose New panel, write a query or use a Kubernetes template, then save.</p></div>}
      <div className="dashboard-grid">{mode && panels.map(panel => <GraphPanel key={panel.id} panel={panel} range={range} mode={mode} theme={theme} visible={visible && !editing && !deleting} revision={revision} onEdit={() => setEditing(panel)} onDelete={() => setDeleting(panel)}/>)}</div>
      <p className="dashboard-footnote">Definitions are stored in this browser, not on the server. Queries execute against the configured datasource. Max 50 series and 361 points per series; aggregate high-cardinality queries.</p>
    </div>
    {editing && mode && <PanelEditor initial={editing} creating={!panels.some(p => p.id === editing.id)} mode={mode} theme={theme} visible={visible} saveError={error} onClose={() => setEditing(undefined)} onSave={panel => { if (save(panels.some(p => p.id === panel.id) ? panels.map(p => p.id === panel.id ? panel : p) : [...panels, panel])) setEditing(undefined); }}/>}
    {deleting && <div className="modal-shade"><section className="help-modal" role="dialog" aria-modal="true" aria-label="Delete panel"><h2>Delete “{deleting.title}”?</h2><p>This removes the panel definition from this browser, not any Prometheus data.</p>{error && <div className="error-banner" role="alert">{error}</div>}<div className="editor-footer"><button className="button" autoFocus onClick={() => setDeleting(undefined)}>Cancel</button><button className="button" onClick={() => { if (save(panels.filter(p => p.id !== deleting.id))) setDeleting(undefined); }}>Delete panel</button></div></section></div>}
  </>;
}
