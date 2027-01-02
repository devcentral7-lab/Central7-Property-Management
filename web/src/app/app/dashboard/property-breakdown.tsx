import Link from "next/link";
import type { PropertyBreakdownRow } from "@/lib/analytics";
import { propertyBreakdownRangeLabel, type PropertyBreakdownRange, type PropertyBreakdownStatus } from "@/lib/property-breakdown-range";
import { PropertyBreakdownFilters } from "./property-breakdown-filters";

const COLUMNS = [
  { label: "Apartment", type: "Apartment" },
  { label: "House", type: "House" },
  { label: "Land", type: "Land" },
  { label: "Commercial", type: "Commercial Property" },
];
const ROWS = [
  { label: "Rent", opportunity: "Rent Out" },
  { label: "Sale", opportunity: "Sell" },
];

export function PropertyBreakdown({ rows = [], range = { from: "", to: "" }, status = "", currentYear, firstYear }: {
  rows: PropertyBreakdownRow[]; range?: PropertyBreakdownRange; status?: PropertyBreakdownStatus; currentYear?: number; firstYear?: number;
}) {
  return (
    <>
    <PropertyBreakdownFilters key={`${range.from}:${range.to}:${status}`} range={range} status={status} currentYear={currentYear} firstYear={firstYear} />
    <div className="overflow-x-auto rounded-xl border border-[var(--line)]" role="region" aria-label="Property breakdown by opportunity and type" tabIndex={0}>
      <table className="w-full min-w-[32rem] text-sm">
        <caption className="sr-only">Current property counts by Rent and Sale, {propertyBreakdownRangeLabel(range)}, {status || "all statuses"}</caption>
        <thead>
          <tr className="bg-[var(--bg-accent)] text-[var(--muted)]">
            <th scope="col" className="sticky left-0 z-10 bg-[var(--bg-accent)] px-4 py-3 text-left font-semibold">Listing</th>
            {COLUMNS.map(column => <th key={column.type} scope="col" className="px-4 py-3 text-center font-semibold">{column.label}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--line)]">
          {ROWS.map(row => (
            <tr key={row.opportunity} className="hover:bg-[var(--bg-accent)]/40">
              <th scope="row" className="sticky left-0 z-10 bg-[var(--card)] px-4 py-4 text-left font-semibold text-[var(--ink)]">{row.label}</th>
              {COLUMNS.map(column => {
                const count = rows.filter(item => item.opportunity === row.opportunity && item.type === column.type)
                  .reduce((total, item) => total + item.value, 0);
                // An explicit empty status means all statuses; a missing status defaults to Active.
                const params = new URLSearchParams({ opportunity_type: row.opportunity, property_type: column.type, status });
                if (range.from) params.set("added_from", range.from);
                if (range.to) params.set("added_to", range.to);
                return (
                  <td key={column.type} className="px-4 py-3 text-center">
                    <Link href={`/app/properties?${params}`} aria-label={`${row.label} ${column.label}: ${count.toLocaleString()} properties`}
                      className={`inline-block min-w-12 rounded-lg px-2 py-1.5 text-lg font-semibold tabular-nums transition hover:bg-[var(--brand)]/10 hover:text-[var(--brand)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)] ${count ? "text-[var(--ink)]" : "text-[var(--muted)]"}`}>
                      {count.toLocaleString()}
                    </Link>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    </>
  );
}
