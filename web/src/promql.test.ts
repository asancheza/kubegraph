import { describe, expect, it } from "vitest";
import { completions, insertCompletion, promqlIssue } from "./promql";

describe("PromQL editor assistance", () => {
  it("checks structure without treating quoted regexes, raw strings or comments as delimiters", () => {
    expect(promqlIssue('sum by (namespace) (rate(metric{pod=~"worker-(a|b)\\\\["}[5m])) # ) }\n')).toBeNull();
    expect(promqlIssue("metric{pod='a[)'}")).toBeNull();
    expect(promqlIssue("metric{pod=`raw\\[)\nvalue`}")).toBeNull();
    expect(promqlIssue('metric{pod="escaped\\\"value"}')).toBeNull();
  });
  it("reports the offending bracket or unfinished quote with its line and column", () => {
    expect(promqlIssue("sum(\n metric]")).toContain("Unexpected ']' at line 2, column 8");
    expect(promqlIssue("rate(metric[5m]")).toContain("Unclosed '(' at line 1, column 5");
    expect(promqlIssue('metric{pod="unfinished}')).toContain("Unclosed quote at line 1, column 12");
  });
  it("suggests known metrics, functions and labels but not quoted values or comments", () => {
    expect(completions("container_cp", 12)?.options.map(option => option.label)).toContain("container_cpu_usage_seconds_total");
    expect(completions("ra", 2)?.options[0].insert).toBe("rate(");
    expect(completions("sum by (nam", 11)?.options[0].label).toBe("namespace");
    expect(completions('metric{pod="container_cp', 23)).toBeNull();
    expect(completions("# container_cp", 14)).toBeNull();
    expect(completions("123container_cp", 15)).toBeNull();
    expect(completions("container_cpu_usage_seconds_total", 33)).toBeNull();
  });
  it("replaces the full token at the caret without duplicating its suffix or an existing parenthesis", () => {
    const expression = "container_cpu_old + other";
    const context = completions(expression, "container_cp".length);
    expect(context).not.toBeNull();
    if (!context) throw new Error("Missing completion");
    const next = insertCompletion(expression, context.start, context.end, context.options[0].insert);
    expect(next.expression).toBe("container_cpu_usage_seconds_total + other");
    expect(next.caret).toBe("container_cpu_usage_seconds_total".length);
    expect(insertCompletion("ra(metric)", 0, 2, "rate(")).toEqual({ expression: "rate(metric)", caret: 5 });
  });
});
