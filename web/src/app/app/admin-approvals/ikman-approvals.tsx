import { PropertyLink } from "@/app/app/properties/property-modal";
import { loadIkmanApprovalPage } from "@/app/app/ikman-republish/actions";
import { AdminIkmanReviewButtons } from "@/app/app/ikman-republish/item-actions";
import { LiveFilterForm } from "@/components/live-filter-form";
import { Pager } from "@/components/pager";
import { loadIkmanPerformance } from "@/app/app/ikman-republish/performance-actions";

export async function IkmanApprovals({ q, page, pendingOnly = true }: { q: string; page: number; pendingOnly?: boolean }) {
  const data = await loadIkmanApprovalPage({ q, page });
  const performance = new Map((await loadIkmanPerformance(data.rows.map(row => row.ref_no))).map(row => [row.ref_no, row]));
  function hrefFor(nextPage: number) {
    const params = new URLSearchParams({ tab: "ikman" });
    params.set("pending", pendingOnly ? "1" : "0");
    if (q) params.set("q", q);
    if (nextPage > 1) params.set("page", String(nextPage));
    return `/app/admin-approvals?${params}`;
  }
  return <div className="mt-5 space-y-4">
    <LiveFilterForm action="/app/admin-approvals" className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-4">
      <input type="hidden" name="tab" value="ikman" />
      <input type="hidden" name="pending" value={pendingOnly ? "1" : "0"} />
      <label className="text-sm font-medium">Search<input name="q" defaultValue={q} maxLength={100} placeholder="Property reference, user or notes" className="mt-1 w-full rounded-xl border border-[var(--line)] px-3 py-2" /></label>
    </LiveFilterForm>
    <p className="text-sm text-[var(--muted)]">{data.total} {data.total === 1 ? "request awaiting approval" : "requests awaiting approval"}</p>
    <ul className="space-y-3">
      {data.rows.map((row) => {
        const property = Array.isArray(row.property) ? row.property[0] : row.property;
        return <li key={row.id} className="flex flex-col gap-4 rounded-2xl border border-[var(--line)] bg-[var(--card)] p-4 sm:flex-row sm:justify-between sm:p-5">
          <div className="min-w-0 space-y-2">
            <PropertyLink refNo={row.ref_no}>{row.ref_no}</PropertyLink>
            <p className="text-sm">Requested by {row.owner_decided_by_name || row.owner_name || "Assigned user"}</p>
            <p className="text-sm text-[var(--muted)]">{[property?.property_type, property?.opportunity_type, property?.city].filter(Boolean).join(" · ")}</p>
            {row.owner_note ? <p className="whitespace-pre-wrap text-sm">{row.owner_note}</p> : null}
            <p className="text-xs text-[var(--muted)]">{new Date(row.owner_decided_at || row.created_at).toLocaleString("en-GB", { timeZone: "Asia/Colombo" })}</p>
          </div>
          <div className="w-full sm:max-w-xl sm:flex-1"><AdminIkmanReviewButtons id={row.id} performance={performance.get(row.ref_no)} /></div>
        </li>;
      })}
    </ul>
    {!data.rows.length ? <p className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-8 text-center text-sm text-[var(--muted)]">No Ikman.lk republish requests awaiting approval.</p> : null}
    <Pager page={data.page} totalPages={Math.max(1, Math.ceil(data.total / 25))} hrefFor={hrefFor} />
  </div>;
}
