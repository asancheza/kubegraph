import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { demoPanel, TEMPLATES, VISUALIZATIONS, type Panel, type Visualization } from "./panels";
import { applyTheme, initialTheme, type Theme } from "./theme";

const PanelChart = lazy(() => import("./PanelChart"));
const descriptions: Record<Visualization, string> = {
  line: "Follow CPU usage over time, with one line per namespace.",
  area: "See CPU trends as translucent, overlaid areas. Series are not stacked.",
  bar: "Compare the latest pod count across namespaces, against a zero baseline.",
  gauge: "See the latest CPU usage per namespace against a configured 0–6 core range.",
  stat: "Read the latest working-set memory per namespace, displayed in MiB.",
  histogram: "Explore the distribution of CPU samples across all namespaces over one hour. These are sampled values, not Prometheus histogram buckets.",
};

export default function PanelExamples() {
  const [visualization, setVisualization] = useState<Visualization>("line");
  const [theme, setTheme] = useState<Theme>(initialTheme);
  useLayoutEffect(() => applyTheme(theme), [theme]);
  useEffect(() => {
    const receive = (event: MessageEvent<unknown>) => {
      if (event.source !== window.parent || event.origin !== location.origin) return;
      const data = event.data;
      if (typeof data === "object" && data !== null && "type" in data && "theme" in data &&
        data.type === "kubegraph-theme" && (data.theme === "light" || data.theme === "dark")) setTheme(data.theme);
    };
    window.addEventListener("message", receive);
    window.parent.postMessage({ type: "kubegraph-examples-ready" }, location.origin);
    return () => window.removeEventListener("message", receive);
  }, []);
  const panel = useMemo<Panel>(() => {
    const template = TEMPLATES[visualization === "bar" ? 2 : visualization === "stat" ? 1 : 0];
    return { id: "example", title: template.title, expression: template.expression, unit: template.unit, legend: template.legend, visualization, gaugeMin: 0, gaugeMax: 6 };
  }, [visualization]);
  const snapshot = useMemo(() => demoPanel(panel, "1h"), [panel]);
  return <div className="panel-examples-shell">
    <aside className="example-definition">
      <div className="eyebrow">CHOOSE A VISUALIZATION</div>
      <div className="example-tabs" role="tablist" aria-label="Panel visualizations" aria-orientation="vertical">
        {VISUALIZATIONS.map((type, i) => <button key={type.value} id={`example-tab-${type.value}`} role="tab" aria-selected={visualization === type.value} aria-controls="example-panel" tabIndex={visualization === type.value ? 0 : -1} onClick={() => setVisualization(type.value)} onKeyDown={event => {
          const delta = event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : event.key === "ArrowUp" || event.key === "ArrowLeft" ? -1 : 0;
          const index = event.key === "Home" ? 0 : event.key === "End" ? VISUALIZATIONS.length - 1 : (i + delta + VISUALIZATIONS.length) % VISUALIZATIONS.length;
          if (!delta && event.key !== "Home" && event.key !== "End") return;
          event.preventDefault();
          const next = VISUALIZATIONS[index].value;
          setVisualization(next);
          document.getElementById(`example-tab-${next}`)?.focus();
        }}>{type.label}<span aria-hidden="true">↗</span></button>)}
      </div>
      <p>{descriptions[visualization]}</p>
      <h3>PromQL</h3><pre>{panel.expression}</pre>
      <p className="example-settings">Unit: {panel.unit} · Legend: {panel.legend}<br/>Range: 1h{visualization === "gauge" && " · Bounds: 0–6 cores"}</p>
      <a className="button" href="./" target="_top">Open dashboard ↗</a>
    </aside>
    <section className="example-preview" id="example-panel" role="tabpanel" aria-labelledby={`example-tab-${visualization}`}>
      <div className="example-heading"><div><div className="eyebrow">LIVE RENDERER · OFFLINE DATA</div><h2>{panel.title}</h2></div><span className="mode-badge demo">Synthetic demo</span></div>
      <div className="dashboard-panel"><Suspense fallback={<div className="empty-state">Loading example…</div>}><PanelChart panel={panel} snapshot={snapshot} theme={theme}/></Suspense></div>
      <p className="visualization-note">The same renderer used in your dashboard. No API requests or cluster connection. Sample data only.</p>
    </section>
  </div>;
}
