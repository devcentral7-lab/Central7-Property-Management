"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { fieldClass, labelClass } from "@/app/app/user-management/ui";
import type { CrmResult } from "@/lib/crm";

type SearchPage<T> = { rows: T[]; hasMore: boolean };

/** A bounded, debounced record search. Results stay local to this form. */
export function RecordSearch<T extends { id: string }>({
  label, placeholder, name, required = false, showRecent = false, selected,
  onSelect, load, getLabel, emptyLabel, selectionLabel,
  allowCustomValue = false, inputName, getInputLabel = getLabel,
}: {
  label: string;
  placeholder: string;
  name?: string;
  required?: boolean;
  showRecent?: boolean;
  selected: T | null;
  onSelect: (record: T | null) => void;
  load: (term: string, page: number) => Promise<CrmResult<SearchPage<T>>>;
  getLabel: (record: T) => string;
  emptyLabel: string;
  selectionLabel: string;
  allowCustomValue?: boolean;
  inputName?: string;
  getInputLabel?: (record: T) => string;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [term, setTerm] = useState("");
  const [page, setPage] = useState(0);
  const [retry, setRetry] = useState(0);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [result, setResult] = useState<({ key: string; error?: string } & SearchPage<T>) | null>(null);
  const query = term.trim();
  const searching = open && !selected && (showRecent || query.length > 0);
  const key = JSON.stringify([query, page, retry]);
  const loading = result?.key !== key;
  const rows = loading ? [] : result?.rows ?? [];

  useEffect(() => {
    if (!searching) return;
    let current = true;
    const timer = setTimeout(() => {
      load(query, page).then((response) => {
        if (current) setResult(response.ok ? { key, ...response.data } : { key, rows: [], hasMore: false, error: response.error });
      }).catch(() => {
        if (current) setResult({ key, rows: [], hasMore: false, error: "Could not search. Please try again." });
      });
    }, 250);
    return () => { current = false; clearTimeout(timer); };
  }, [searching, query, page, key, load]);

  useEffect(() => {
    input.current?.setCustomValidity(required && !allowCustomValue && !selected ? "Select an inquiry from the results." : "");
  }, [required, selected, allowCustomValue]);

  function choose(record: T) {
    onSelect(record);
    setTerm("");
    setOpen(false);
    setActive(-1);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      if (!rows.length) return;
      const index = event.key === "ArrowDown" ? Math.min(active + 1, rows.length - 1) : active < 0 ? rows.length - 1 : Math.max(active - 1, 0);
      setActive(index);
      document.getElementById(`${id}-${index}`)?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter" && searching) {
      event.preventDefault();
      const record = rows[active] ?? (rows.length === 1 ? rows[0] : undefined);
      if (record) choose(record);
    }
  }

  return <div className="relative" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
    <label htmlFor={id} className={labelClass}>{label}{required ? " *" : ""}</label>
    {name ? <input type="hidden" name={name} value={selected?.id ?? ""} /> : null}
    <div className="relative">
      <input ref={input} id={id} name={inputName} type="text" role="combobox" aria-label={allowCustomValue && required ? `${label} *` : label} aria-autocomplete="list" aria-expanded={searching}
        aria-controls={searching ? `${id}-results` : undefined} aria-activedescendant={searching && rows[active] ? `${id}-${active}` : undefined}
        autoComplete="off" required={required} maxLength={200} value={selected ? getInputLabel(selected) : term}
        placeholder={placeholder} className={`${fieldClass} pr-12`} onFocus={() => setOpen(true)} onKeyDown={onKeyDown}
        onChange={(event) => { setTerm(event.target.value); setPage(0); setActive(-1); setOpen(true); onSelect(null); }} />
      {selected || term ? <button type="button" aria-label={`Clear ${selectionLabel} selection`} className="absolute inset-y-0 right-0 mt-1 rounded-r-xl px-4 text-[var(--muted)] hover:text-[var(--brand)]"
        onClick={() => { onSelect(null); setTerm(""); setPage(0); setActive(-1); setOpen(true); input.current?.focus(); }}>×</button> : null}
    </div>
    {searching ? <div className="absolute inset-x-0 top-full z-40 mt-1 overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--card)] shadow-lg">
      <ul id={`${id}-results`} role="listbox" aria-label={`${label} results`} aria-busy={loading} className="max-h-52 overflow-y-auto overscroll-contain">
        {rows.map((record, index) => <li key={record.id} role="presentation"><button id={`${id}-${index}`} type="button" role="option" aria-selected={active === index}
          className={`w-full break-words px-3 py-2.5 text-left text-sm hover:bg-[var(--bg-accent)] ${active === index ? "bg-[var(--bg-accent)]" : ""}`}
          onMouseDown={(event) => event.preventDefault()} onClick={() => choose(record)}>{getLabel(record)}</button></li>)}
        {loading ? <li role="presentation" className="px-3 py-3 text-sm text-[var(--muted)]"><span role="status">Searching…</span></li>
          : result?.error ? <li role="presentation" className="px-3 py-3 text-sm text-[var(--danger)]"><span role="alert">{result.error}</span> <button type="button" className="underline" onClick={() => setRetry((value) => value + 1)}>Retry</button></li>
          : !rows.length ? <li role="presentation" className="px-3 py-3 text-sm text-[var(--muted)]"><span role="status">{emptyLabel}</span></li> : null}
      </ul>
      {!loading && !result?.error && (page > 0 || result?.hasMore) ? <div className="flex justify-between border-t border-[var(--line)] px-3 py-2 text-xs">
        <button type="button" disabled={page === 0} onClick={() => { setPage((value) => value - 1); setActive(-1); }}>Previous results</button>
        <button type="button" disabled={!result?.hasMore} onClick={() => { setPage((value) => value + 1); setActive(-1); }}>More results</button>
      </div> : null}
    </div> : null}
  </div>;
}
