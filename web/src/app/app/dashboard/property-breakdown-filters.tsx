"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { PROPERTY_BREAKDOWN_STATUSES, propertyBreakdownRangeLabel, type PropertyBreakdownRange, type PropertyBreakdownStatus } from "@/lib/property-breakdown-range";

export function PropertyBreakdownFilters({ range, status = "" }: { range: PropertyBreakdownRange; status?: PropertyBreakdownStatus }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [values, setValues] = useState({ ...range, status });
  const [pending, startTransition] = useTransition();
  function apply(next: PropertyBreakdownRange & { status: PropertyBreakdownStatus }) {
    const params = new URLSearchParams(searchParams.toString());
    for (const key of ["from", "to", "status"] as const) {
      if (next[key]) params.set(`breakdown_${key}`, next[key]);
      else params.delete(`breakdown_${key}`);
    }
    startTransition(() => router.replace(`/app?${params}`, { scroll: false }));
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    apply(values);
  }
  const inputClass = "mt-1 w-full rounded-lg border border-[var(--line)] bg-[var(--card)] px-3 py-2 text-sm outline-none focus:border-[var(--brand)]";
  return (
    <form onSubmit={submit} aria-label="Filter property breakdown by added date and status" aria-busy={pending} className="mb-5 space-y-2">
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-40 flex-1 sm:max-w-64">
          <span className="text-sm font-semibold">From</span>
          <input type="date" lang="en-GB" aria-label="Property added from" min="1900-01-01" max={values.to || "9999-12-31"} value={values.from}
            onChange={event => setValues({ ...values, from: event.target.value })} className={inputClass} />
        </label>
        <label className="min-w-40 flex-1 sm:max-w-64">
          <span className="text-sm font-semibold">To</span>
          <input type="date" lang="en-GB" aria-label="Property added to" min={values.from || "1900-01-01"} max="9999-12-31" value={values.to}
            onChange={event => setValues({ ...values, to: event.target.value })} className={inputClass} />
        </label>
        <label className="min-w-40 flex-1 sm:max-w-64">
          <span className="text-sm font-semibold">Status</span>
          <select aria-label="Property breakdown status" value={values.status} onChange={event => setValues({ ...values, status: event.target.value as PropertyBreakdownStatus })} className={inputClass}>
            <option value="">All statuses</option>
            {PROPERTY_BREAKDOWN_STATUSES.map(option => <option key={option} value={option}>{option}</option>)}
          </select>
        </label>
        <button type="submit" disabled={pending} className="rounded-full bg-[var(--brand)] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{pending ? "Applying…" : "Apply"}</button>
        <button type="button" disabled={pending} onClick={() => { const next = { from: "", to: "", status: "" as const }; setValues(next); apply(next); }}
          className="rounded-full border border-[var(--line)] px-4 py-2 text-sm font-semibold disabled:opacity-50">Clear</button>
      </div>
      <p className="text-xs text-[var(--muted)]">Property added date · {propertyBreakdownRangeLabel(range)} · {status || "All statuses"} · Sri Lanka time</p>
    </form>
  );
}
