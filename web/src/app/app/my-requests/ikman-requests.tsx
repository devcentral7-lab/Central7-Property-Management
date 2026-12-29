import Link from "next/link";
import { PropertyLink } from "@/app/app/properties/property-modal";
import { loadMyIkmanRequests } from "@/app/app/ikman-republish/actions";
import { OwnerDecideButtons } from "@/app/app/ikman-republish/item-actions";
import { LiveFilterForm } from "@/components/live-filter-form";
import { Pager } from "@/components/pager";
import { IKMAN_ITEM_STATUSES, ikmanStatusLabel } from "@/lib/ikman-republish";

function when(value: string) {
  return new Date(value).toLocaleString("en-GB", { timeZone: "Asia/Colombo", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export async function IkmanRequests({ q, status, page }: { q: string; status: string; page: number }) {
  const data = await loadMyIkmanRequests({ q, status, page });
  function hrefFor(nextPage: number, nextStatus = data.status) {
    const params = new URLSearchParams({ tab: "ikman" });
    if (q) params.set("q", q);
    if (nextStatus) params.set("status", nextStatus);
    if (nextPage > 1) params.set("page", String(nextPage));
    return `/app/my-requests?${params}`;
  }
  return <>
    <div className="flex flex-wrap gap-2">
      {IKMAN_ITEM_STATUSES.filter((s) => s !== "cancelled").map((s) => <Link key={s} href={hrefFor(1, s)} className={`rounded-xl border px-3 py-2 text-sm ${data.status === s ? "border-[var(--brand)] bg-[var(--brand)] text-white" : "border-[var(--line)] bg-[var(--card)]"}`}>{ikmanStatusLabel(s)} <span className="ml-2 font-semibold">{data.counts[s] || 0}</span></Link>)}
    </div>
    <LiveFilterForm action="/app/my-requests" className="flex flex-col gap-3 rounded-2xl border border-[var(--line)] bg-[var(--card)] p-4 sm:flex-row">
      <input type="hidden" name="tab" value="ikman" />
      <label className="min-w-0 flex-1 text-sm font-medium">Search requests<input name="q" defaultValue={q} maxLength={100} placeholder="Property reference or notes" className="mt-1 w-full rounded-xl border border-[var(--line)] px-3 py-2" /></label>
      <label className="text-sm font-medium">Status<select name="status" aria-label="Status" defaultValue={data.status} className="mt-1 block w-full rounded-xl border border-[var(--line)] bg-white px-3 py-2 sm:w-56"><option value="">All requests</option>{IKMAN_ITEM_STATUSES.map((s) => <option key={s} value={s}>{ikmanStatusLabel(s)}</option>)}</select></label>
    </LiveFilterForm>
    <p className="text-sm text-[var(--muted)]">{data.total} {data.total === 1 ? "request" : "requests"}</p>
    <ul className="space-y-3">
      {data.rows.map((row) => <li key={row.id} className="space-y-3 rounded-2xl border border-[var(--line)] bg-[var(--card)] p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-3">
          <PropertyLink refNo={row.ref_no}>{row.ref_no}</PropertyLink>
          <span className={`rounded-full px-3 py-1 text-xs font-semibold ${row.status === "declined_by_admin" ? "bg-rose-50 text-rose-800" : row.status === "republished" ? "bg-emerald-50 text-emerald-800" : "bg-sky-50 text-sky-800"}`}>{ikmanStatusLabel(row.status)}</span>
          {row.owner_decision ? <span className="text-sm font-medium">Decision: {row.owner_decision}</span> : null}
        </div>
        <p className="text-sm text-[var(--muted)]">{[row.property_type, row.opportunity_type, row.city].filter(Boolean).join(" · ")}</p>
        <p className="text-xs text-[var(--muted)]">Requested {when(row.created_at)}</p>
        {row.status === "pending_owner" ? <div className="max-w-md"><OwnerDecideButtons id={row.id} /></div> : <>
          {row.owner_note ? <p className="whitespace-pre-wrap text-sm">{row.owner_note}</p> : null}
          {row.admin_reviewed_at ? <p className="text-xs text-[var(--muted)]">Reviewed by {row.admin_reviewed_by_name || "Admin"} · {when(row.admin_reviewed_at)}</p> : null}
          {row.admin_review_note ? <p className="whitespace-pre-wrap text-sm">{row.admin_review_note}</p> : null}
          {row.admin_completed_at ? <p className="text-xs text-[var(--muted)]">Republished by {row.admin_completed_by_name || "Admin"} · {when(row.admin_completed_at)}</p> : null}
        </>}
      </li>)}
    </ul>
    {!data.rows.length ? <p className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-8 text-center text-sm text-[var(--muted)]">No Ikman.lk requests found.</p> : null}
    <Pager page={data.page} totalPages={Math.max(1, Math.ceil(data.total / 25))} hrefFor={hrefFor} />
  </>;
}
