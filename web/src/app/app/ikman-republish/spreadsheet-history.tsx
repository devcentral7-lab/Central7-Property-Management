import { PropertyLink } from "@/app/app/properties/property-modal";
import { LiveFilterForm } from "@/components/live-filter-form";
import { Pager } from "@/components/pager";
import { loadIkmanSpreadsheetHistory } from "./spreadsheet-actions";

const DECISIONS = ["Republish", "Drop", "Lost", "Hold", "Closed", "New Ad Published"];

export async function SpreadsheetHistory(props: { q: string; decision: string; staff: string; match: string; page: number }) {
  const data = await loadIkmanSpreadsheetHistory(props);
  function hrefFor(page: number) {
    const params = new URLSearchParams({ tab: "history", source: "spreadsheet" });
    for (const key of ["q", "decision", "staff", "match"] as const) if (props[key]) params.set(key, props[key]);
    if (page > 1) params.set("page", String(page));
    return `/app/ikman-republish?${params}`;
  }
  return <section className="space-y-4" aria-label="Spreadsheet History">
    <div className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-4">
      <h2 className="font-display text-lg font-semibold">Imported Spreadsheet History</h2>
      <p className="mt-1 text-sm text-[var(--muted)]">Original spreadsheet rows, including repeats. Original event dates were not provided.</p>
      {data.imports.map((file) => <p key={file.source_file + file.imported_at} className="mt-2 text-xs text-[var(--muted)]">{file.source_file} · {file.row_count.toLocaleString()} rows · Imported {new Date(file.imported_at).toLocaleString("en-GB", { timeZone: "Asia/Colombo" })}</p>)}
    </div>
    <LiveFilterForm action="/app/ikman-republish" className="grid gap-3 rounded-2xl border border-[var(--line)] bg-[var(--card)] p-4 sm:grid-cols-2 lg:grid-cols-4">
      <input type="hidden" name="tab" value="history" /><input type="hidden" name="source" value="spreadsheet" />
      <label className="text-sm font-medium">Search<input name="q" defaultValue={props.q} maxLength={100} placeholder="Property reference or staff" className="mt-1 w-full rounded-xl border border-[var(--line)] px-3 py-2" /></label>
      <label className="text-sm font-medium">Decision<select aria-label="Decision" name="decision" defaultValue={props.decision} className="mt-1 w-full rounded-xl border border-[var(--line)] bg-white px-3 py-2"><option value="">All decisions</option>{DECISIONS.map((decision) => <option key={decision}>{decision}</option>)}<option value="blank">No decision recorded</option></select></label>
      <label className="text-sm font-medium">Staff<select aria-label="Staff" name="staff" defaultValue={props.staff} className="mt-1 w-full rounded-xl border border-[var(--line)] bg-white px-3 py-2"><option value="">All staff</option>{data.staff.map((staff) => <option key={staff}>{staff}</option>)}</select></label>
      <label className="text-sm font-medium">Property match<select aria-label="Property match" name="match" defaultValue={props.match} className="mt-1 w-full rounded-xl border border-[var(--line)] bg-white px-3 py-2"><option value="">All rows</option><option value="matched">Linked to property</option><option value="unmatched">Property not found</option><option value="invalid">Invalid reference</option><option value="ambiguous">Ambiguous reference</option><option value="review">Needs review</option></select></label>
    </LiveFilterForm>
    <p className="text-sm text-[var(--muted)]">{data.total.toLocaleString()} rows · Spreadsheet order</p>
    <ul className="space-y-3">
      {data.rows.map((row) => <li key={row.id} className="space-y-2 rounded-2xl border border-[var(--line)] bg-[var(--card)] p-4">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-semibold text-[var(--brand-deep)]">{row.matched_ref_no && row.reference_state === "matched" ? <PropertyLink refNo={row.matched_ref_no}>{row.ref_no}</PropertyLink> : row.ref_no || "Missing reference"}</span>
          <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${row.decision === "Republish" ? "bg-sky-50 text-sky-800" : "bg-stone-100 text-stone-700"}`}>{row.decision || row.raw_decision || "No decision recorded"}</span>
          <span className="text-sm">{row.staff_name || "Staff not recorded"}</span>
        </div>
        <p className="text-xs text-[var(--muted)]">{row.source_file} · {row.source_sheet} · Row {row.source_row}</p>
        {row.issues.length ? <p className="text-xs text-amber-800">{row.issues.join(" · ")}</p> : null}
      </li>)}
    </ul>
    {!data.rows.length ? <p className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-8 text-center text-sm text-[var(--muted)]">No spreadsheet history rows found.</p> : null}
    <Pager page={data.page} totalPages={Math.max(1, Math.ceil(data.total / 25))} hrefFor={hrefFor} />
  </section>;
}
