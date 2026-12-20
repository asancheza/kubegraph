import { useRef, useState } from "react";
import { completions, insertCompletion } from "./promql";

export default function PromQLInput({ value, onChange, onPreview }: { value: string; onChange: (value: string) => void; onPreview: () => void }) {
  const input = useRef<HTMLTextAreaElement>(null);
  const [caret, setCaret] = useState(0);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [active, setActive] = useState(0);
  const completion = focused && !dismissed ? completions(value, caret) : null;
  const selected = completion ? Math.min(active, completion.options.length - 1) : 0;
  const bytes = new TextEncoder().encode(value).length;
  const accept = (index: number) => {
    if (!completion) return;
    const next = insertCompletion(value, completion.start, completion.end, completion.options[index].insert);
    onChange(next.expression); setDismissed(true); setCaret(next.caret);
    requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(next.caret, next.caret); });
  };
  return <div className="editor-field promql-field">
    <label htmlFor="promql-query">PromQL query</label>
    <textarea ref={input} id="promql-query" required rows={5} value={value} spellCheck={false} aria-describedby="promql-help" aria-autocomplete="list" aria-controls={completion ? "promql-suggestions" : undefined} aria-activedescendant={completion ? `promql-option-${selected}` : undefined} onChange={event => {
      onChange(event.target.value); setCaret(event.target.selectionStart); setDismissed(false); setActive(0);
    }} onFocus={() => { setFocused(true); setCaret(input.current?.selectionStart ?? 0); }} onBlur={() => setFocused(false)} onSelect={event => {
      if (event.currentTarget.selectionStart !== caret) { setCaret(event.currentTarget.selectionStart); setDismissed(false); setActive(0); }
      if (event.currentTarget.selectionStart !== event.currentTarget.selectionEnd) setDismissed(true);
    }} onKeyDown={event => {
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); event.stopPropagation(); onPreview(); return; }
      if (!completion) return;
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setDismissed(true); }
      else if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); setActive((selected + (event.key === "ArrowDown" ? 1 : -1) + completion.options.length) % completion.options.length); }
      else if (event.key === "Enter" || event.key === "Tab") { event.preventDefault(); event.stopPropagation(); accept(selected); }
    }}/>
    {completion && <div className="promql-completions"><div>Curated suggestions · not datasource discovery</div><div id="promql-suggestions" role="listbox" aria-label="PromQL suggestions">{completion.options.map((option, i) => <button key={option.label} id={`promql-option-${i}`} type="button" role="option" aria-selected={selected === i} tabIndex={-1} onMouseDown={event => event.preventDefault()} onClick={() => accept(i)}><code>{option.label}</code><span>{option.kind}</span></button>)}</div></div>}
    <div id="promql-help" className="promql-help"><span className={bytes > 4096 ? "query-too-long" : ""}>{bytes}/4096 bytes</span><span>Ctrl/⌘ Enter: preview · ↑↓: select · Enter/Tab: insert · Esc: dismiss</span></div>
    <p className="editor-hint">Basic bracket and quote checks run before preview/save. Prometheus validates full syntax in live mode.</p>
  </div>;
}
