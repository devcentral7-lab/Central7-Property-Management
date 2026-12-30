import Link from "next/link";
import { LiveFilterForm } from "@/components/live-filter-form";
import { Pager, pageFromParam } from "@/components/pager";
import { loadMyRequests } from "@/lib/my-requests";
import { myRequestsTab, myRequestStatuses } from "@/lib/my-requests-shared";
import { RequestTaskList } from "./request-task-list";
import { RefreshTasksButton } from "./refresh-tasks-button";
import { RequestTabs } from "./request-tabs";
import { IkmanRequestCard } from "./ikman-request-card";

export default async function MyRequestsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const one = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] ?? "" : value ?? "";
  const tab = myRequestsTab(one(sp.tab));
  const q = one(sp.q).trim().slice(0, 100);
  const data = await loadMyRequests({ tab, status: one(sp.status), q, page: pageFromParam(sp.page) });
  const history = tab === "history";
  const statuses = myRequestStatuses(tab);
  const hrefFor = (page: number, status = data.status, query = q) => {
    const params = new URLSearchParams();
    if (tab !== "all") params.set("tab", tab);
    if (status) params.set("status", status);
    if (query) params.set("q", query);
    if (page > 1) params.set("page", String(page));
    return `/app/my-requests${params.size ? `?${params}` : ""}`;
  };
  return (
    <div className="space-y-5 sm:space-y-6">
      <div className="flex items-center justify-between gap-3"><h1 className="font-display text-2xl font-semibold sm:text-3xl">My Requests</h1><RefreshTasksButton /></div>
      <RequestTabs active={tab} />
      <p className="text-sm text-[var(--muted)]">{history ? "Your complete request history, including the latest status of requests still being processed." : "Outstanding work only. Completed tasks and submitted Ikman decisions are available in History."}</p>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {statuses.filter(status => data.counts[status.value] || data.status === status.value).map(status => <Link key={status.value} href={hrefFor(1, status.value)} className={`rounded-2xl border p-4 ${status.style} ${data.status === status.value ? "ring-2 ring-[var(--brand)]" : ""}`}><p className="text-sm font-medium">{status.label}</p><p className="mt-1 font-display text-2xl font-semibold">{data.counts[status.value] || 0}</p></Link>)}
      </div>
      <LiveFilterForm action="/app/my-requests" className="flex flex-col gap-3 rounded-2xl border border-[var(--line)] bg-[var(--card)] p-4 sm:flex-row">
        {tab !== "all" ? <input type="hidden" name="tab" value={tab} /> : null}
        <label className="min-w-0 flex-1 text-sm font-medium">Search requests<input name="q" defaultValue={q} maxLength={100} placeholder="Property reference or request details" className="mt-1 w-full rounded-xl border border-[var(--line)] px-3 py-2" /></label>
        <label className="text-sm font-medium">Status<select name="status" aria-label="Status" defaultValue={data.status} className="mt-1 block w-full rounded-xl border border-[var(--line)] bg-white px-3 py-2 sm:w-56"><option value="">{history ? "All statuses" : "All outstanding requests"}</option>{statuses.map(status => <option key={status.value} value={status.value}>{status.label}</option>)}</select></label>
      </LiveFilterForm>
      {data.status || q ? <Link href={hrefFor(1, "", "")} className="inline-block text-sm font-semibold text-[var(--brand)]">Clear filters</Link> : null}
      <p className="text-sm text-[var(--muted)]">{data.total} {history ? "historical" : "outstanding"} {data.total === 1 ? "request" : "requests"}</p>
      <div className="space-y-3">
        {data.rows.map(entry => entry.category === "change"
          ? <RequestTaskList key={`change-${entry.task.id}`} tasks={[entry.task]} />
          : <ul key={`ikman-${entry.task.id}`}><IkmanRequestCard row={entry.task} allowDecision={!history} /></ul>)}
      </div>
      {!data.rows.length ? <div className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-8 text-center text-sm text-[var(--muted)]">
        <p>{history ? "No request history found." : q || data.status ? "No outstanding requests match these filters." : "No outstanding requests."}</p>
        {!history ? <Link href="/app/my-requests?tab=history" className="mt-2 inline-block font-semibold text-[var(--brand)]">View History</Link> : null}
      </div> : null}
      <Pager page={data.page} totalPages={Math.max(1, Math.ceil(data.total / 25))} hrefFor={hrefFor} />
    </div>
  );
}
