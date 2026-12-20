import { lazy, Suspense, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ChartNoAxesCombined, Code, Download, Pencil, Plus, RefreshCw, Trash2, Upload, X } from "lucide-react";
import { demoPanel, exportDashboard, importDashboard, isUnit, isVisualization, loadPanels, MAX_DASHBOARD_BYTES, MAX_PANELS, STORAGE_KEY, TEMPLATES, UNITS, VISUALIZATIONS, validatePanel, type Panel } from "./panels";
import type { Snapshot } from "./model";
import type { Theme } from "./theme";
import { promqlIssue } from "./promql";
import PromQLInput from "./PromQLInput";

const PanelChart = lazy(() => import("./PanelChart"));
type Mode = "demo" | "live";
function dialogKeyboard(event: KeyboardEvent<HTMLElement>, close: () => void) {
  if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); }
  if (event.key !== "Tab") return;
  const elements = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled):not([tabindex="-1"]),input:not(:disabled),textarea,select')];
  const first = elements[0], last = elements[elements.length - 1];
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
}
function useDialogFocus() {
  const dialog = useRef<HTMLElement>(null);
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    (dialog.current?.querySelector<HTMLElement>("input,textarea") ?? dialog.current?.querySelector<HTMLButtonElement>("button"))?.focus();
    return () => { if (previous?.isConnected) previous.focus(); };
  }, []);
  return dialog;
}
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
  const dialog = useDialogFocus();
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    controller.current?.abort(); setPreview(undefined); setLoading(false); setError("");
  }, [draft.expression, draft.unit]);
  useEffect(() => { if (!visible) { controller.current?.abort(); setLoading(false); } }, [visible]);
  const run = async () => {
    const error = validatePanel(draft) ?? promqlIssue(draft.expression);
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
  return <div className="modal-shade" onClick={onClose}><section ref={dialog} className="help-modal panel-editor" role="dialog" aria-modal="true" aria-label="Panel editor" onKeyDown={event => dialogKeyboard(event, onClose)} onClick={e => e.stopPropagation()}>
    <div className="section-heading"><h2>{creating ? "Create panel" : "Edit panel"}</h2><button className="icon-button" aria-label="Close panel editor" onClick={onClose}><X size={19}/></button></div>
    <p>Define a graph panel. Your configuration is saved in this browser, separately from Prometheus.</p>
    <form onSubmit={e => { e.preventDefault(); const error = validatePanel(draft) ?? promqlIssue(draft.expression); if (error) setError(error); else onSave({ ...draft, title: draft.title.trim(), expression: draft.expression.trim() }); }}>
      <label className="editor-field">Panel title<input required maxLength={80} value={draft.title} onChange={e => setDraft(p => ({ ...p, title: e.target.value }))}/></label>
      <label className="editor-field">Visualization<select value={draft.visualization} onChange={e => { const visualization = e.target.value; if (isVisualization(visualization)) setDraft(p => ({ ...p, visualization })); }}>{VISUALIZATIONS.map(type => <option key={type.value} value={type.value}>{type.label}</option>)}</select></label>
      <p className="editor-hint">{draft.visualization === "line" || draft.visualization === "area" ? "Time series over the selected range. Areas are overlaid, not stacked." : draft.visualization === "histogram" ? "Distribution of finite sampled values across all series in the selected range. This is not a Prometheus bucket histogram." : "Latest sample per series. A missing or non-finite latest sample stays unknown, not zero."}</p>
      {draft.visualization === "gauge" && <div className="editor-columns"><label className="editor-field">Gauge minimum<input type="number" required step="any" value={Number.isFinite(draft.gaugeMin ?? 0) ? draft.gaugeMin ?? 0 : ""} onChange={e => setDraft(p => ({ ...p, gaugeMin: e.target.valueAsNumber }))}/></label><label className="editor-field">Gauge maximum<input type="number" required step="any" value={Number.isFinite(draft.gaugeMax ?? 100) ? draft.gaugeMax ?? 100 : ""} onChange={e => setDraft(p => ({ ...p, gaugeMax: e.target.valueAsNumber }))}/></label><p className="editor-hint">Bounds use displayed units (MiB for bytes). Values outside the range are explicitly marked.</p></div>}
      <label className="editor-field">Start from a query template<select value="" onChange={e => {
        const template = TEMPLATES.find(t => t.title === e.target.value);
        if (template) setDraft(p => ({ ...p, title: template.title, expression: template.expression, unit: template.unit, legend: template.legend }));
      }}><option value="">Choose template…</option>{TEMPLATES.map(t => <option key={t.title}>{t.title}</option>)}</select></label>
      <PromQLInput value={draft.expression} onChange={expression => setDraft(p => ({ ...p, expression }))} onPreview={() => { if (!loading && visible) void run(); }}/>
      <div className="editor-columns"><label className="editor-field">Unit<select value={draft.unit} onChange={e => { const unit = e.target.value; if (isUnit(unit)) setDraft(p => ({ ...p, unit })); }}>{UNITS.map(u => <option key={u}>{u}</option>)}</select></label>
      <label className="editor-field">Legend<input maxLength={120} placeholder="{{namespace}} / {{pod}}" value={draft.legend} onChange={e => setDraft(p => ({ ...p, legend: e.target.value }))}/></label></div>
      <p className="editor-hint">Legend supports Prometheus labels such as {"{{namespace}}"}; blank shows all labels. Percent expects 0–100: multiply a ratio by 100 in PromQL.</p>
      {mode === "demo" && <div className="warning-banner">Offline demo: only the three templates produce synthetic previews. Other queries can be saved, but are not evaluated here.</div>}
      {error && <div className="error-banner" role="alert">{error}</div>}
      {saveError && <div className="error-banner" role="alert">{saveError}</div>}
      {preview && !validatePanel(draft) && !promqlIssue(draft.expression) && <Suspense fallback={<div className="empty-state">Loading preview…</div>}><PanelChart panel={draft} snapshot={preview} theme={theme}/></Suspense>}
      <div className="editor-footer"><button type="button" className="button" onClick={run} disabled={loading || !visible}><ChartNoAxesCombined size={14}/>{loading ? "Running…" : "Run preview · 1h"}</button><button type="submit" className="button primary">Save panel</button></div>
    </form>
  </section></div>;
}
interface PendingImport { panels: Panel[]; name: string; base: string | null }
function ImportConfirmation({ incoming, currentCount, unreadable, error, onClose, onConfirm }: {
  incoming: PendingImport; currentCount: number; unreadable: boolean; error: string; onClose: () => void; onConfirm: () => void;
}) {
  const dialog = useDialogFocus();
  return <div className="modal-shade" onClick={onClose}><section ref={dialog} className="help-modal import-dialog" role="dialog" aria-modal="true" aria-label="Import dashboard" onClick={event => event.stopPropagation()} onKeyDown={event => dialogKeyboard(event, onClose)}>
    <h2>Replace dashboard?</h2><p><strong>{incoming.name}</strong> contains {incoming.panels.length} panels. {unreadable ? "This replaces the unreadable saved dashboard." : `This replaces your ${currentCount} current panels.`} Cancel leaves storage untouched.</p>
    <ul className="import-panel-list">{incoming.panels.map(panel => <li key={panel.id}><strong>{panel.title}</strong><span>{VISUALIZATIONS.find(type => type.value === panel.visualization)?.label} · {panel.unit}</span></li>)}</ul>
    {!incoming.panels.length && <p>This file creates an empty dashboard.</p>}
    <p>Definitions only, no metrics or credentials. Imported queries run against your configured datasource after confirmation; the offline demo only evaluates its three templates.</p>
    {error && <div className="error-banner" role="alert">{error}</div>}
    <div className="editor-footer"><button className="button" onClick={onClose}>Cancel</button><button className="button primary" onClick={onConfirm}>Replace dashboard</button></div>
  </section></div>;
}
export default function Dashboard({ mode, theme, visible }: { mode: Mode | undefined; theme: Theme; visible: boolean }) {
  const [loaded] = useState(loadPanels);
  const [panels, setPanels] = useState(loaded.panels);
  const [error, setError] = useState("");
  const [unreadable, setUnreadable] = useState(Boolean(loaded.error));
  const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState<Panel>();
  const [deleting, setDeleting] = useState<Panel>();
  const [range, setRange] = useState("1h");
  const [revision, setRevision] = useState(0);
  const [incoming, setIncoming] = useState<PendingImport>();
  const [importBusy, setImportBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const importButton = useRef<HTMLButtonElement>(null);
  const closeImport = () => { setIncoming(undefined); requestAnimationFrame(() => importButton.current?.focus()); };
  const save = (next: Panel[]): boolean => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); }
    catch (error) { setError(`Could not save dashboard. Changes were not applied. ${String(error)}`); return false; }
    setPanels(next); setUnreadable(false); setError(""); setNotice("Dashboard saved in this browser.");
    return true;
  };
  const download = () => {
    try {
      const url = URL.createObjectURL(new Blob([exportDashboard(panels)], { type: "application/json" }));
      const link = document.createElement("a");
      try { link.href = url; link.download = "kubegraph-dashboard.json"; document.body.append(link); link.click(); }
      finally { link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1000); }
      setError(""); setNotice("Download requested: kubegraph-dashboard.json. Review query labels before sharing.");
    } catch (error) { setError(`Could not export dashboard. ${error instanceof Error ? error.message : String(error)}`); }
  };
  const readImport = async (file: File) => {
    setImportBusy(true); setError(""); setNotice("");
    try {
      if (file.size > MAX_DASHBOARD_BYTES) throw new Error("Dashboard file must be at most 512 KiB.");
      const base = localStorage.getItem(STORAGE_KEY);
      const panels = importDashboard(await file.text());
      setIncoming({ panels, name: file.name, base });
    } catch (error) { setError(`Could not import dashboard. Existing panels were not changed. ${error instanceof Error ? error.message : String(error)}`); }
    finally { setImportBusy(false); }
  };
  const confirmImport = () => {
    if (!incoming) return;
    try {
      if (localStorage.getItem(STORAGE_KEY) !== incoming.base) throw new Error("Dashboard storage changed while the import was open. Cancel and reload before retrying.");
      if (save(incoming.panels)) { setNotice(`Imported ${incoming.panels.length} panels from ${incoming.name}.`); closeImport(); }
    } catch (error) { setError(`Import was not applied. ${error instanceof Error ? error.message : String(error)}`); }
  };
  return <>
    <div className="dashboard-content" inert={Boolean(editing || deleting || incoming || importBusy)}>
      <div className="page-heading"><div><div className="eyebrow">YOUR QUERIES. YOUR GRAPHS.</div><h1>My dashboard.</h1><p>Create panels with PromQL, six visualizations and label-based legends.</p></div><div className="dashboard-buttons"><button className="button" onClick={() => setRevision(r => r + 1)}><RefreshCw size={14}/> Refresh</button><button className="button" disabled={unreadable} onClick={download}><Download size={14}/> Export JSON</button><button ref={importButton} className="button" disabled={importBusy} onClick={() => fileInput.current?.click()}><Upload size={14}/> Import JSON</button><input ref={fileInput} type="file" accept=".json,application/json" hidden aria-label="Dashboard JSON file" disabled={importBusy} onChange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; if (file) void readImport(file); }}/><button className="button primary" disabled={!mode || panels.length >= MAX_PANELS || unreadable} onClick={() => { setError(""); setEditing({ id: `panel-${crypto.randomUUID()}`, title: "", expression: TEMPLATES[0].expression, unit: "cores", legend: "{{namespace}}", visualization: "line" }); }}><Plus size={15}/> New panel</button></div></div>
      {mode === "demo" && <div className="demo-banner">Synthetic demo. Create and save panels here; arbitrary PromQL requires a locally running Rust backend connected to Prometheus.</div>}
      {unreadable && <div className="error-banner" role="alert">{loaded.error}<button className="button" onClick={() => { if (save([])) setNotice("Stored dashboard replaced with an empty dashboard."); }}>Replace stored dashboard with empty dashboard</button></div>}
      {error && <div className="error-banner" role="alert">{error}</div>}
      {notice && <p className="dashboard-notice" role="status">{notice}</p>}
      <div className="toolbar"><div className="range-controls dashboard-range"><h3>Time range</h3><div>{["1h", "6h", "24h", "7d"].map(r => <button key={r} className={range === r ? "selected" : ""} onClick={() => setRange(r)}>{r}</button>)}</div></div><span className="freshness">{panels.length}/{MAX_PANELS} panels · 30s refresh · visible panels only</span></div>
      {!panels.length && <div className="workloads-panel empty-state"><ChartNoAxesCombined size={30}/><h3>Your dashboard starts here</h3><p>Choose New panel, write a query or use a Kubernetes template, then save.</p></div>}
      <div className="dashboard-grid">{mode && panels.map(panel => <GraphPanel key={panel.id} panel={panel} range={range} mode={mode} theme={theme} visible={visible && !editing && !deleting && !incoming && !importBusy} revision={revision} onEdit={() => { setError(""); setEditing(panel); }} onDelete={() => setDeleting(panel)}/>)}</div>
      <p className="dashboard-footnote">Definitions are stored in this browser, not on the server. Queries execute against the configured datasource. Max 50 series and 361 points per series; aggregate high-cardinality queries.</p>
    </div>
    {editing && mode && <PanelEditor initial={editing} creating={!panels.some(p => p.id === editing.id)} mode={mode} theme={theme} visible={visible} saveError={error} onClose={() => setEditing(undefined)} onSave={panel => { if (save(panels.some(p => p.id === panel.id) ? panels.map(p => p.id === panel.id ? panel : p) : [...panels, panel])) setEditing(undefined); }}/>}
    {importBusy && <p className="dashboard-notice" role="status">Reading dashboard file…</p>}
    {incoming && <ImportConfirmation incoming={incoming} currentCount={panels.length} unreadable={unreadable} error={error} onClose={closeImport} onConfirm={confirmImport}/>}
    {deleting && <div className="modal-shade"><section className="help-modal" role="dialog" aria-modal="true" aria-label="Delete panel"><h2>Delete “{deleting.title}”?</h2><p>This removes the panel definition from this browser, not any Prometheus data.</p>{error && <div className="error-banner" role="alert">{error}</div>}<div className="editor-footer"><button className="button" autoFocus onClick={() => setDeleting(undefined)}>Cancel</button><button className="button" onClick={() => { if (save(panels.filter(p => p.id !== deleting.id))) setDeleting(undefined); }}>Delete panel</button></div></section></div>}
  </>;
}
