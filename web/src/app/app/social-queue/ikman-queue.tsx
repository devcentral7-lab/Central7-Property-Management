import Link from "next/link";
import { PropertyLink } from "@/app/app/properties/property-modal";
import { LiveFilterForm } from "@/components/live-filter-form";
import { Pager } from "@/components/pager";
import { StatusBadge } from "@/components/status-badge";
import { loadIkmanSocialQueue } from "./ikman-actions";
import { IkmanQueueCompleteButton } from "./ikman-queue-actions";

function when(value: string) {
  return new Date(value).toLocaleString("en-GB", { timeZone: "Asia/Colombo", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export async function IkmanQueue({ done, q, page, socialManager }: { done: boolean; q: string; page: number; socialManager: boolean }) {
  const data = await loadIkmanSocialQueue({ done, q, page });
  function hrefFor(nextPage: number, nextDone = done) {
    const params = new URLSearchParams({ channel: "ikman" });
    if (nextDone) params.set("tab", "published");
    if (q) params.set("q", q);
    if (nextPage > 1) params.set("page", String(nextPage));
    return `/app/social-queue?${params}`;
  }
  return <div className="mt-5 space-y-4">
    <div className="flex flex-col gap-3 border-b border-[var(--line)] pb-3 sm:flex-row sm:items-center sm:justify-between">
      <nav aria-label="Ikman queue status" className="flex gap-2">
        {[{ label: "Pending", done: false, count: data.pendingCount }, { label: "Done", done: true, count: data.doneCount }].map((tab) => <Link key={tab.label} href={hrefFor(1, tab.done)} aria-current={done === tab.done ? "page" : undefined} className={`rounded-full px-4 py-2 text-sm font-semibold ${done === tab.done ? "bg-[var(--sidebar)] text-white" : "border border-[var(--line)] text-[var(--muted)]"}`}>{tab.label} <span className="ml-1">{tab.count}</span></Link>)}
      </nav>
      <LiveFilterForm action="/app/social-queue" className="sm:w-72">
        <input type="hidden" name="channel" value="ikman" />
        <input type="hidden" name="tab" value={done ? "published" : ""} />
        <label className="text-sm font-medium">Search properties<input name="q" defaultValue={q} maxLength={100} placeholder="Property reference" className="mt-1 w-full rounded-xl border border-[var(--line)] bg-white px-3 py-2 text-sm" /></label>
      </LiveFilterForm>
    </div>
    <p className="text-sm text-[var(--muted)]">{data.total} {data.total === 1 ? "item" : "items"}{data.total > 25 ? ` · page ${data.page} of ${Math.ceil(data.total / 25)} · 25 per page` : ""}</p>
    <ul className="space-y-3">
      {data.rows.map((row) => <li key={row.id} className="space-y-4 rounded-2xl border border-[var(--line)] bg-[var(--card)] p-4 shadow-sm sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-[var(--brand-deep)]">{socialManager ? row.ref_no : <PropertyLink refNo={row.ref_no}>{row.ref_no}</PropertyLink>}</span>
              <span className="rounded-full bg-[var(--brand)]/10 px-2.5 py-0.5 text-xs font-semibold text-[var(--brand-deep)]">Ikman.lk Republish</span>
              {row.listing_status ? <StatusBadge status={row.listing_status} className="text-xs" /> : null}
            </div>
            <p className="text-sm text-[var(--muted)]">{[row.opportunity_type, row.property_type, row.city].filter(Boolean).join(" · ")}</p>
          </div>
          {done ? <span className="self-start rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800">Republished</span> : <IkmanQueueCompleteButton id={row.id} />}
        </div>
        {row.owner_note || row.admin_review_note ? <div className="space-y-2 rounded-lg border-l-[3px] border-[var(--brand)] bg-[var(--brand)]/[0.06] px-3.5 py-2.5 text-sm">
          {row.owner_note ? <p className="whitespace-pre-wrap">{row.owner_note}</p> : null}
          {row.admin_review_note ? <p className="whitespace-pre-wrap"><span className="font-semibold">Admin note: </span>{row.admin_review_note}</p> : null}
        </div> : null}
        <div className="flex flex-col gap-1 border-t border-[var(--line)] pt-3 text-xs text-[var(--muted)]">
          {row.admin_reviewed_at ? <p>Approved by <span className="font-semibold text-[var(--ink)]">{row.admin_reviewed_by_name || "Not recorded"}</span> · {when(row.admin_reviewed_at)}</p> : <p>Approval details not recorded</p>}
          {row.admin_completed_at ? <p>Republished by <span className="font-semibold text-[var(--ink)]">{row.admin_completed_by_name || "Not recorded"}</span> · {when(row.admin_completed_at)}</p> : null}
        </div>
      </li>)}
    </ul>
    {!data.rows.length ? <p className="rounded-2xl border border-[var(--line)] bg-[var(--card)] px-4 py-8 text-center text-sm text-[var(--muted)]">{done ? "No republished Ikman.lk items found." : "No Ikman.lk items ready to republish."}</p> : null}
    <Pager page={data.page} totalPages={Math.max(1, Math.ceil(data.total / 25))} hrefFor={hrefFor} />
  </div>;
}
