"use client";

import { useEffect, useState } from "react";
import { crmDate, type CrmEvent } from "@/lib/crm";
import { getCrmHistory } from "./actions";

export function CrmHistory({ scope, id }: { scope: "client" | "call" | "inquiry"; id: string }) {
  const [page, setPage] = useState(0);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ page: number; rows: CrmEvent[]; hasMore: boolean; error?: string } | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    getCrmHistory(scope, id, page).then((response) => {
      if (!active) return;
      setResult(response.ok ? { page, ...response.data } : { page, rows: [], hasMore: false, error: response.error });
      setLoading(false);
    }).catch(() => { if (active) { setResult({ page, rows: [], hasMore: false, error: "Could not load history. Please retry." }); setLoading(false); } });
    return () => { active = false; };
  }, [scope, id, page, retry]);
  function navigate(next: number) { setLoading(true); setPage(next); }
  return <div className="space-y-4" aria-busy={loading}>
    {loading ? <p role="status" className="text-sm">Loading history…</p> : result?.error ? <div role="alert" className="space-y-2 text-sm text-[var(--danger)]"><p>{result.error}</p><button className="font-semibold underline" onClick={() => { setLoading(true); setRetry((v) => v + 1); }}>Retry</button></div> : <>
      {!result?.rows.length ? <p className="text-sm text-[var(--muted)]">No history recorded.</p> : null}
      <ol className="space-y-5">{result?.rows.map((event) => <li key={event.id} className="border-l-2 border-[var(--brand)]/20 pl-4">
        <p className="text-sm font-semibold">{event.action}</p><p className="mt-1 text-xs text-[var(--muted)]">{crmDate(event.occurred_at)} · {event.actor_name}</p>
        {event.note ? <p className="mt-2 whitespace-pre-wrap break-words text-sm">{event.note}</p> : null}
        <Changes details={event.details} />
      </li>)}</ol>
    </>}
    <div className="flex items-center justify-between gap-3 text-sm"><button className="rounded-full border border-[var(--line)] px-4 py-2 disabled:opacity-50" disabled={loading || page === 0} onClick={() => navigate(page - 1)}>Newer updates</button><span>Page {page + 1}</span><button className="rounded-full border border-[var(--line)] px-4 py-2 disabled:opacity-50" disabled={loading || !result?.hasMore} onClick={() => navigate(page + 1)}>Older updates</button></div>
  </div>;
}

function Changes({ details }: { details?: Record<string, unknown> }) {
  const before = details?.before;
  const after = details?.after;
  if (!before || !after || typeof before !== "object" || typeof after !== "object") return null;
  const previous = before as Record<string, unknown>; const next = after as Record<string, unknown>;
  const keys = Object.keys(next).filter((key) => !["id", "updated_at", "client_id", "case_id", "property_id", "legacy_case_id"].includes(key) && JSON.stringify(previous[key]) !== JSON.stringify(next[key]));
  if (!keys.length) return null;
  const display = (value: unknown) => value == null || value === "" ? "Empty" : typeof value === "object" ? JSON.stringify(value) : String(value);
  return <dl className="mt-3 space-y-2 rounded-xl bg-[var(--bg)] p-3 text-xs">{keys.map((key) => <div key={key}><dt className="font-semibold capitalize">{key.replaceAll("_", " ")}</dt><dd className="mt-1 whitespace-pre-wrap break-words">{display(previous[key])} → {display(next[key])}</dd></div>)}</dl>;
}
