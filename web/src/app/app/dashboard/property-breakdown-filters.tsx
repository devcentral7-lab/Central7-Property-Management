"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { PROPERTY_BREAKDOWN_STATUSES, propertyBreakdownCalendar, propertyBreakdownCalendarRange, propertyBreakdownRangeLabel, type PropertyBreakdownCalendar, type PropertyBreakdownRange, type PropertyBreakdownStatus } from "@/lib/property-breakdown-range";
import { MONTH_NAMES } from "@/lib/finance-shared";
import { colomboYear } from "@/lib/dashboard-period";

export function PropertyBreakdownFilters({ range, status = "", currentYear = colomboYear(), firstYear = currentYear - 10 }: {
  range: PropertyBreakdownRange; status?: PropertyBreakdownStatus; currentYear?: number; firstYear?: number;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [values, setValues] = useState({ ...propertyBreakdownCalendar(range), status });
  const [pending, startTransition] = useTransition();
  const startYear = Math.min(firstYear, currentYear, Number(values.year) || currentYear);
  const endYear = Math.max(currentYear, Number(values.year) || currentYear);
  const years = Array.from({ length: endYear - startYear + 1 }, (_, index) => endYear - index);
  function apply(next: PropertyBreakdownCalendar & { status: PropertyBreakdownStatus }) {
    const dates = propertyBreakdownCalendarRange(next);
    const filters = { ...dates, status: next.status };
    const params = new URLSearchParams(searchParams.toString());
    for (const key of ["from", "to", "status"] as const) {
      if (filters[key]) params.set(`breakdown_${key}`, filters[key]);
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
    <form onSubmit={submit} aria-label="Filter property breakdown by month, year and status" aria-busy={pending} className="mb-5 space-y-2">
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-40 flex-1 sm:max-w-64">
          <span className="text-sm font-semibold">Month</span>
          <select aria-label="Property added month" value={values.month} onChange={event => {
            const month = event.target.value;
            setValues({ ...values, month, year: month ? values.year || String(currentYear) : values.year });
          }} className={inputClass}>
            <option value="">All months</option>
            {MONTH_NAMES.map((month, index) => <option key={month} value={String(index + 1)}>{month}</option>)}
          </select>
        </label>
        <label className="min-w-40 flex-1 sm:max-w-64">
          <span className="text-sm font-semibold">Year</span>
          <select aria-label="Property added year" value={values.year} onChange={event => {
            const year = event.target.value;
            setValues({ ...values, year, month: year ? values.month : "" });
          }} className={inputClass}>
            <option value="">All years</option>
            {years.map(year => <option key={year} value={String(year)}>{year}</option>)}
          </select>
        </label>
        <label className="min-w-40 flex-1 sm:max-w-64">
          <span className="text-sm font-semibold">Status</span>
          <select aria-label="Property breakdown status" value={values.status} onChange={event => setValues({ ...values, status: event.target.value as PropertyBreakdownStatus })} className={inputClass}>
            <option value="">All statuses</option>
            {PROPERTY_BREAKDOWN_STATUSES.map(option => <option key={option} value={option}>{option}</option>)}
          </select>
        </label>
        <button type="submit" disabled={pending} className="rounded-full bg-[var(--brand)] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{pending ? "Applying…" : "Apply"}</button>
        <button type="button" disabled={pending} onClick={() => { const next = { month: "", year: "", status: "" as const }; setValues(next); apply(next); }}
          className="rounded-full border border-[var(--line)] px-4 py-2 text-sm font-semibold disabled:opacity-50">Clear</button>
      </div>
      <p className="text-xs text-[var(--muted)]">Property added date · {propertyBreakdownRangeLabel(range)} · {status || "All statuses"} · Sri Lanka time</p>
    </form>
  );
}
