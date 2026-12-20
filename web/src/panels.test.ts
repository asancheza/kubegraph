import { afterEach, describe, expect, it, vi } from "vitest";
import { alignedSeries, demoPanel, exportDashboard, histogramBins, importDashboard, latestValues, loadPanels, MAX_DASHBOARD_BYTES, MAX_PANELS, parsePanels, rangePosition, seriesLabel, starterPanels, TEMPLATES, validatePanel, VISUALIZATIONS } from "./panels";

afterEach(() => vi.unstubAllGlobals());
describe("editable panels", () => {
  it("round-trips definitions and preserves an intentionally empty dashboard", () => {
    expect(parsePanels(JSON.stringify(starterPanels()))).toEqual(starterPanels());
    vi.stubGlobal("localStorage", { getItem: () => "[]" });
    expect(loadPanels()).toEqual({ panels: [], error: "" });
    vi.stubGlobal("localStorage", { getItem: () => null });
    expect(loadPanels().panels).toEqual(starterPanels());
  });
  it("rejects corrupt storage without overwriting it", () => {
    const setItem = vi.fn();
    vi.stubGlobal("localStorage", { getItem: () => "broken-json", setItem });
    expect(loadPanels().error).toContain("left untouched");
    expect(setItem).not.toHaveBeenCalled();
    expect(() => parsePanels(JSON.stringify([...starterPanels(), starterPanels()[0]]))).toThrow("unique");
    expect(() => parsePanels(JSON.stringify(Array.from({ length: MAX_PANELS + 1 }, () => starterPanels()[0])))).toThrow("at most");
    expect(() => parsePanels(JSON.stringify([{ ...starterPanels()[0], unit: "invalid" }]))).toThrow();
  });
  it("enforces query byte limits and title requirements", () => {
    expect(validatePanel({ ...starterPanels()[0], title: "" })).toContain("Title");
    expect(validatePanel({ ...starterPanels()[0], expression: "é".repeat(2049) })).toContain("4096");
    expect(validatePanel({ ...starterPanels()[0], expression: "up" })).toBeNull();
  });
  it("aligns sparse multi-series data without turning missing values into zero", () => {
    const samples = [
      { metric: { namespace: "prod" }, values: [[10, "0"], [30, "NaN"]] as [number, string][] },
      { metric: { namespace: "stage" }, values: [[20, "1048576"], [30, "+Inf"]] as [number, string][] },
    ];
    expect(alignedSeries(samples, "bytes")).toEqual([[10, 20, 30], [0, null, null], [null, 1, null]]);
    expect(seriesLabel(samples[0], "{{namespace}} / {{pod}}")).toBe("prod / {{pod}}");
    expect(seriesLabel(samples[0], "")).toBe("namespace=prod");
  });
  it("only produces synthetic data for explicitly supported demo queries", () => {
    const panel = starterPanels()[0];
    const data = demoPanel(panel, "7d");
    expect(data.metrics[0].samples).toHaveLength(3);
    expect(data.metrics[0].samples[0].values).toHaveLength(241);
    expect(() => demoPanel({ ...panel, expression: "up" }, "1h")).toThrow("requires");
    expect(demoPanel({ ...panel, expression: TEMPLATES[2].expression }, "1h").metrics[0].samples.map(s => s.values?.[0][1])).toEqual(["12", "3", "3"]);
  });
  it("migrates existing panels to lines and round-trips all visualization settings", () => {
    expect(parsePanels(JSON.stringify(starterPanels().map(panel => ({ ...panel, visualization: undefined }))))).toEqual(starterPanels());
    const panels = VISUALIZATIONS.map((type, i) => ({ ...starterPanels()[0], id: `type-${i}`, visualization: type.value, gaugeMin: -10, gaugeMax: 20 }));
    expect(parsePanels(JSON.stringify(panels))).toEqual(panels);
    expect(() => parsePanels(JSON.stringify([{ ...panels[0], visualization: "unknown" }]))).toThrow("visualization");
    expect(validatePanel({ ...panels[3], gaugeMin: 20, gaugeMax: 20 })).toContain("greater");
    expect(validatePanel({ ...panels[3], gaugeMin: NaN })).toContain("finite");
    expect(() => parsePanels(JSON.stringify([{ ...panels[3], gaugeMax: Infinity }]))).toThrow("visualization");
  });
  it("uses the latest timestamp without replacing missing latest samples with older data or zero", () => {
    expect(latestValues([
      { metric: { namespace: "prod" }, values: [[30, "NaN"], [10, "1048576"]] },
      { metric: { namespace: "stage" }, values: [[10, "1048576"], [30, "0"], [20, "2097152"]] },
      { metric: { namespace: "dev" }, values: [[10, "1048576"]] },
      { metric: { namespace: "empty" }, values: [] },
    ], "bytes", "{{namespace}}")).toEqual([
      { label: "prod", value: null }, { label: "stage", value: 0 }, { label: "dev", value: 1 }, { label: "empty", value: null },
    ]);
  });
  it("bins finite observations, includes both boundaries, and handles constants and extreme ranges", () => {
    const samples = [{ metric: {}, values: [[0, "-1048576"], [1, "0"], [2, "1048576"], [3, "NaN"], [4, "+Inf"]] as [number, string][] }];
    const bins = histogramBins(samples, "bytes");
    expect(bins[0]).toMatchObject({ lower: -1, count: 1 });
    expect(bins[9]).toMatchObject({ upper: 1, count: 1 });
    expect(bins.reduce((sum, bin) => sum + bin.count, 0)).toBe(3);
    expect(histogramBins([{ metric: {}, values: [[0, "2"], [1, "2"]] }], "number")).toEqual([{ lower: 2, upper: 2, count: 2 }]);
    expect(histogramBins([{ metric: {}, values: [[0, "NaN"]] }], "number")).toEqual([]);
    for (const limit of [1e308, Number.MIN_VALUE]) {
      const extreme = histogramBins([{ metric: {}, values: [[0, String(-limit)], [1, "0"], [2, String(limit)]] }], "number");
      expect(extreme.reduce((sum, bin) => sum + bin.count, 0)).toBe(3);
    }
    expect(rangePosition(0, -1e308, 1e308)).toBe(.5);
    expect(rangePosition(120, 0, 100)).toBe(1.2);
  });
  it("round-trips versioned dashboard exports, empty dashboards and legacy panel definitions", () => {
    const panels = VISUALIZATIONS.map((type, i) => ({ ...starterPanels()[0], id: `export-${i}`, visualization: type.value, gaugeMin: -5, gaugeMax: 6 }));
    expect(importDashboard(exportDashboard(panels))).toEqual(panels);
    expect(importDashboard(exportDashboard([]))).toEqual([]);
    const legacy = { format: "kubegraph-dashboard", version: 1, panels: starterPanels().map(panel => ({ ...panel, visualization: undefined })) };
    expect(importDashboard("\uFEFF" + JSON.stringify(legacy))).toEqual(starterPanels());
  });
  it("rejects malformed, oversized and incompatible files before accepting panel definitions", () => {
    const file = { format: "kubegraph-dashboard", version: 1, panels: starterPanels() };
    expect(() => importDashboard("not JSON")).toThrow();
    expect(() => importDashboard(JSON.stringify(starterPanels()))).toThrow("export");
    expect(() => importDashboard(JSON.stringify({ ...file, version: 2 }))).toThrow("version");
    expect(() => importDashboard(JSON.stringify({ ...file, panels: [...file.panels, file.panels[0]] }))).toThrow("unique");
    expect(() => importDashboard(JSON.stringify({ ...file, panels: [{ ...file.panels[0], visualization: "unsupported" }] }))).toThrow("visualization");
    expect(() => importDashboard(" ".repeat(MAX_DASHBOARD_BYTES + 1))).toThrow("512 KiB");
    const largestEscapedQueries = Array.from({ length: MAX_PANELS }, (_, i) => ({ ...file.panels[0], id: `large-${i}`, expression: "\u0000".repeat(4096) }));
    expect(importDashboard(exportDashboard(largestEscapedQueries))).toEqual(largestEscapedQueries);
  });
});
