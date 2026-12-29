import Link from "next/link";
import { LiveFilterForm } from "@/components/live-filter-form";
import { Pager, pageFromParam } from "@/components/pager";
import { loadMyRequestTasks } from "@/lib/request-tasks";
import { REQUEST_TASK_LABELS, REQUEST_TASK_STATUSES, REQUEST_TASK_STYLES } from "@/lib/request-task-shared";
import { RequestTaskList } from "./request-task-list";
import { RefreshTasksButton } from "./refresh-tasks-button";
import { RequestTabs } from "./request-tabs";
import { IkmanRequests } from "./ikman-requests";

export default async function MyRequestsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const one = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] ?? "" : value ?? "";
  const q = one(sp.q).slice(0, 100);
  if (one(sp.tab) === "ikman") return <div className="space-y-5 sm:space-y-6">
    <div className="flex items-center justify-between gap-3"><h1 className="font-display text-2xl font-semibold sm:text-3xl">My Requests</h1><RefreshTasksButton /></div>
    <RequestTabs active="ikman" />
    <IkmanRequests q={q} status={one(sp.status)} page={pageFromParam(sp.page)} />
  </div>;
  const data = await loadMyRequestTasks({ page: pageFromParam(sp.page), status: one(sp.status), q });
  const hrefFor = (page: number, status = data.status) => {
    const params = new URLSearchParams();
    if (status) params.set("status", status);
    if (q) params.set("q", q);
    if (page > 1) params.set("page", String(page));
    return `/app/my-requests${params.size ? `?${params}` : ""}`;
  };
  return (
    <div className="space-y-5 sm:space-y-6">
      <div className="flex items-center justify-between gap-3"><h1 className="font-display text-2xl font-semibold sm:text-3xl">My Requests</h1><RefreshTasksButton /></div>
      <RequestTabs active="general" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {REQUEST_TASK_STATUSES.map((status) => <Link key={status} href={hrefFor(1, status)} className={`rounded-2xl border p-4 ${REQUEST_TASK_STYLES[status]} ${data.status === status ? "ring-2 ring-[var(--brand)]" : ""}`}><p className="text-sm font-medium">{REQUEST_TASK_LABELS[status]}</p><p className="mt-1 font-display text-2xl font-semibold">{data.counts[status]}</p></Link>)}
      </div>
      <LiveFilterForm action="/app/my-requests" className="flex flex-col gap-3 rounded-2xl border border-[var(--line)] bg-[var(--card)] p-4 sm:flex-row">
        <label className="min-w-0 flex-1 text-sm font-medium">Search requests<input name="q" defaultValue={q} maxLength={100} placeholder="Property reference or request details" className="mt-1 w-full rounded-xl border border-[var(--line)] px-3 py-2" /></label>
        <label className="text-sm font-medium">Status<select name="status" aria-label="Status" defaultValue={data.status} className="mt-1 block w-full rounded-xl border border-[var(--line)] bg-white px-3 py-2 sm:w-48"><option value="">All requests</option>{REQUEST_TASK_STATUSES.map((status) => <option key={status} value={status}>{REQUEST_TASK_LABELS[status]}</option>)}</select></label>
      </LiveFilterForm>
      {data.status ? <Link href={hrefFor(1, "")} className="inline-block text-sm font-semibold text-[var(--brand)]">Show all requests</Link> : null}
      <p className="text-sm text-[var(--muted)]">{data.total} {data.total === 1 ? "request" : "requests"}</p>
      <RequestTaskList tasks={data.tasks} />
      <Pager page={data.page} totalPages={Math.max(1, Math.ceil(data.total / 25))} hrefFor={hrefFor} />
    </div>
  );
}
