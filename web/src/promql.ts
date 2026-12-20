interface Position { character: string; index: number }
const closing: Record<string, string> = { "(": ")", "[": "]", "{": "}" };
function location(expression: string, index: number): string {
  const lines = expression.slice(0, index).split("\n");
  return `line ${lines.length}, column ${lines[lines.length - 1].length + 1}`;
}
function scan(expression: string) {
  const stack: Position[] = [];
  let quote: Position | undefined;
  let comment = false;
  for (let i = 0; i < expression.length; i++) {
    const character = expression[i];
    if (comment) { if (character === "\n") comment = false; continue; }
    if (quote) {
      if (character === "\\" && quote.character !== "`") i++;
      else if (character === quote.character) quote = undefined;
      continue;
    }
    if (character === "#") { comment = true; continue; }
    if (character === '"' || character === "'" || character === "`") { quote = { character, index: i }; continue; }
    if (closing[character]) stack.push({ character, index: i });
    else if (character === ")" || character === "]" || character === "}") {
      const open = stack[stack.length - 1];
      if (!open || closing[open.character] !== character) return { stack, quote, comment, issue: `Unexpected '${character}' at ${location(expression, i)}.${open ? ` Expected '${closing[open.character]}'.` : ""}` };
      stack.pop();
    }
  }
  return { stack, quote, comment, issue: undefined };
}
export function promqlIssue(expression: string): string | null {
  const result = scan(expression);
  if (result.issue) return result.issue;
  if (result.quote) return `Unclosed quote at ${location(expression, result.quote.index)}.`;
  const open = result.stack[result.stack.length - 1];
  return open ? `Unclosed '${open.character}' at ${location(expression, open.index)}. Expected '${closing[open.character]}'.` : null;
}
const catalog = [
  ...["container_cpu_usage_seconds_total", "container_memory_working_set_bytes", "kube_pod_info", "kube_pod_owner", "kube_replicaset_owner", "kube_pod_status_ready", "kube_pod_status_phase", "kube_node_status_condition", "kube_pod_container_resource_requests", "kube_pod_container_resource_limits", "kube_pod_container_status_restarts_total"].map(label => ({ label, insert: label, kind: "metric" })),
  ...["rate", "irate", "increase", "histogram_quantile", "label_replace", "clamp_min", "clamp_max", "abs", "absent"].map(label => ({ label, insert: `${label}(`, kind: "function" })),
  ...["sum", "max", "min", "avg", "count", "topk", "bottomk", "by", "without"].map(label => ({ label, insert: label, kind: "operator" })),
  ...["namespace", "pod", "container", "node", "owner_name", "owner_kind", "le"].map(label => ({ label, insert: label, kind: "label" })),
];
export function completions(expression: string, caret: number) {
  const before = expression.slice(0, caret);
  const context = scan(before);
  const prefix = before.match(/(?:^|[^A-Za-z0-9_:])([A-Za-z_:][A-Za-z0-9_:]*)$/)?.[1];
  if (!prefix || prefix.length < 2 || context.quote || context.comment || context.issue) return null;
  const start = caret - prefix.length;
  const end = caret + (expression.slice(caret).match(/^[A-Za-z0-9_:]*/)?.[0].length ?? 0);
  const options = catalog.filter(option => option.label.startsWith(prefix) && option.insert !== expression.slice(start, end)).slice(0, 6);
  return options.length ? { start, end, options } : null;
}
export function insertCompletion(expression: string, start: number, end: number, insert: string) {
  const existingParenthesis = insert.endsWith("(") && expression[end] === "(";
  const text = existingParenthesis ? insert.slice(0, -1) : insert;
  return { expression: expression.slice(0, start) + text + expression.slice(end), caret: start + text.length + (existingParenthesis ? 1 : 0) };
}
