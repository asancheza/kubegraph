import { afterEach, describe, expect, it, vi } from "vitest";
import { alignedSeries, demoPanel, loadPanels, MAX_PANELS, parsePanels, seriesLabel, starterPanels, TEMPLATES, validatePanel } from "./panels";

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
});
