"use client";

import { useEffect, useId, useState } from "react";
import { searchPropertyAgents } from "@/app/app/properties/agent-actions";
import type { PropertyAgentSuggestion } from "@/lib/property-agent";

export function PropertyAgentSearch({ value, className, onChange, onSelect }: {
  value: string;
  className: string;
  onChange: (name: string) => void;
  onSelect: (agent: PropertyAgentSuggestion) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ key: string; rows: PropertyAgentSuggestion[]; error?: string } | null>(null);
  const query = value.trim();
  const searching = open && query.length > 0;
  const key = JSON.stringify([query, retry]);
  const loading = result?.key !== key;
  const rows = loading ? [] : result?.rows ?? [];

  useEffect(() => {
    if (!searching) return;
    let current = true;
    const timer = setTimeout(() => {
      searchPropertyAgents(query).then(response => {
        if (current) setResult(response.ok ? { key, rows: response.data } : { key, rows: [], error: response.error });
      }).catch(() => {
        if (current) setResult({ key, rows: [], error: "Could not search agents. Try again or enter the contact manually." });
      });
    }, 250);
    return () => { current = false; clearTimeout(timer); };
  }, [searching, query, key]);

  function select(agent: PropertyAgentSuggestion) {
    onSelect(agent);
    setOpen(false);
    setActive(-1);
  }

  return <div className="min-w-0" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
    <label htmlFor={id} className="block text-[13px] font-semibold tracking-wide text-[var(--ink)]">Name of Contact<span className="ml-0.5 text-[var(--brand)]" aria-hidden>*</span></label>
    <div className="relative mt-1.5">
      <input id={id} name="contact_name" required maxLength={200} autoComplete="off" value={value} className={className}
        placeholder="Search agent name" role="combobox" aria-autocomplete="list" aria-expanded={searching}
        aria-controls={searching ? `${id}-results` : undefined} aria-activedescendant={searching && rows[active] ? `${id}-${active}` : undefined}
        onFocus={() => setOpen(true)} onChange={event => { onChange(event.target.value); setOpen(true); setActive(-1); }}
        onKeyDown={event => {
          if (event.key === "Escape" && open) { event.preventDefault(); event.stopPropagation(); setOpen(false); }
          else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault(); setOpen(true);
            if (!rows.length) return;
            const next = event.key === "ArrowDown" ? Math.min(active + 1, rows.length - 1) : active < 0 ? rows.length - 1 : Math.max(active - 1, 0);
            setActive(next); document.getElementById(`${id}-${next}`)?.scrollIntoView({ block: "nearest" });
          } else if (event.key === "Enter" && searching) {
            event.preventDefault();
            const agent = rows[active] ?? (rows.length === 1 ? rows[0] : undefined);
            if (agent) select(agent);
          }
        }} />
      {searching ? <div className="absolute inset-x-0 top-full z-40 mt-1 overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--card)] shadow-lg">
        <ul id={`${id}-results`} role="listbox" aria-label="Agent suggestions" aria-busy={loading} className="max-h-60 overflow-y-auto overscroll-contain">
          {rows.map((agent, index) => <li key={agent.id} role="presentation"><button type="button" role="option" id={`${id}-${index}`} aria-selected={active === index}
            className={`w-full break-words px-3 py-2.5 text-left text-sm hover:bg-[var(--bg-accent)] ${active === index ? "bg-[var(--bg-accent)]" : ""}`}
            onMouseDown={event => event.preventDefault()} onClick={() => select(agent)}>
            <span className="block font-semibold">{agent.name}</span><span className="block text-xs text-[var(--muted)]">{[agent.company_name, agent.phone, agent.phone_2].filter(Boolean).join(" · ")}</span>
            {agent.needs_review ? <span className="block text-xs text-amber-700">Phone number needs verification</span> : null}
          </button></li>)}
          {loading ? <li role="status" className="px-3 py-2.5 text-sm text-[var(--muted)]">Searching…</li>
            : result?.error ? <li className="px-3 py-2.5 text-sm"><span role="alert">{result.error}</span> <button type="button" className="underline" onClick={() => setRetry(n => n + 1)}>Retry</button></li>
            : !rows.length ? <li role="status" className="px-3 py-2.5 text-sm text-[var(--muted)]">No agents found. Enter contact details manually.</li> : null}
        </ul>
      </div> : null}
    </div>
  </div>;
}
