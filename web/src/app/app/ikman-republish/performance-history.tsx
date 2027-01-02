import { PropertyLink } from "@/app/app/properties/property-modal";
import { Pager } from "@/components/pager";
import { loadIkmanPerformancePage } from "./performance-actions";
import { IkmanPerformanceEditor } from "./performance-editor";

export async function IkmanPerformanceHistory({ q, status, page }: { q: string; status: string; page: number }) {
  const data = await loadIkmanPerformancePage({ q, status, page });
  function hrefFor(next: number) {
    const params = new URLSearchParams({ tab: "history" });
    if (q) params.set("q", q);
    if (status) params.set("status", status);
    if (next > 1) params.set("reportPage", String(next));
    return `/app/ikman-republish?${params}`;
  }
  return <section aria-label="Ikman property performance history" className="space-y-3">
    <h2 className="text-base font-semibold">Property ad history <span className="text-sm font-normal text-[var(--muted)]">({data.total} properties)</span></h2>
    <p className="text-xs text-[var(--muted)]">One row per property. Views and leads are the latest figures entered from Ikman, not totals added across requests. Publication totals include confirmed system republishes. “Recorded” means only the system count is known. Spreadsheet decisions are kept as history and do not count as completed publications.</p>
    <div className="overflow-x-auto rounded-2xl border border-[var(--line)] bg-[var(--card)]">
      <table className="w-full min-w-[950px] text-left text-sm">
        <caption className="sr-only">Ikman property views, leads and publication history</caption>
        <thead className="border-b border-[var(--line)] bg-[var(--bg-accent)]/60"><tr>
          {["Ref No", "Description of the Property", "Agent", "No of views", "No of leads", "No of times published"].map(label => <th key={label} scope="col" className="px-4 py-3 font-bold">{label}</th>)}
        </tr></thead>
        <tbody>{data.rows.map(row => <tr key={row.ref_no} className="border-b border-[var(--line)] align-top last:border-0">
          <td className="whitespace-nowrap px-4 py-3"><PropertyLink refNo={row.ref_no}>{row.ref_no}</PropertyLink></td>
          <td className="min-w-48 px-4 py-3">{row.description || "Not recorded"}</td>
          <td className="px-4 py-3">{row.agent || "Not recorded"}</td>
          <td className="px-4 py-3 tabular-nums">{row.views === null ? "Not recorded" : row.views.toLocaleString()}</td>
          <td className="px-4 py-3 tabular-nums">{row.leads === null ? "Not recorded" : row.leads.toLocaleString()}</td>
          <td className="px-4 py-3">
            <span className="tabular-nums">{row.publication_total_known ? row.published_count.toLocaleString() : row.completed_count ? `${row.completed_count.toLocaleString()} recorded` : "Not recorded"}</span>
            <details className="mt-2"><summary className="cursor-pointer text-xs font-semibold text-[var(--brand)]">Update figures</summary>
              <div className="mt-3 min-w-64 max-w-md"><IkmanPerformanceEditor key={`${row.ref_no}:${row.revision}:${row.completed_count}`} initial={row} /></div>
            </details>
          </td>
        </tr>)}</tbody>
      </table>
      {!data.rows.length ? <p className="px-4 py-8 text-center text-sm text-[var(--muted)]">No matching property ad history.</p> : null}
    </div>
    <Pager page={data.page} totalPages={Math.max(1, Math.ceil(data.total / 50))} hrefFor={hrefFor} />
  </section>;
}
