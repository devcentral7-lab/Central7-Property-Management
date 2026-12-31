import Link from "next/link";
import { redirect } from "next/navigation";
import { canAccessSocialQueue, requireProfile } from "@/lib/auth";
import { loadSocialQueue } from "@/lib/social-queue";
import { QUEUE_HISTORY_TYPES, queueFilters, queueHref } from "@/lib/social-queue-shared";
import { LiveFilterForm } from "@/components/live-filter-form";
import { Pager } from "@/components/pager";
import { QueueTabs } from "./queue-tabs";
import { QueueEntry } from "./queue-entry";
import { QueueCompletionReport } from "./queue-report";

const field = "mt-1.5 w-full rounded-xl border border-[var(--line)] bg-white px-3 py-2.5 text-sm font-normal";
export default async function SocialQueuePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const profile = await requireProfile({ allowSocialManager: true });
  if (!(await canAccessSocialQueue(profile))) redirect("/app");
  const filters = queueFilters(await searchParams);
  const history = filters.tab === "history";
  let data: Awaited<ReturnType<typeof loadSocialQueue>> | null = null;
  let error = "";
  try { data = await loadSocialQueue(filters); }
  catch (cause) { error = cause instanceof Error ? cause.message : "Could not load queue tasks"; }
  return <div className="space-y-4">
    <header><h1 className="font-display text-2xl font-semibold sm:text-3xl">Social Media Queue</h1>
      <p className="mt-2 text-sm text-[var(--muted)]">{history ? "Completed social media and Ikman republish tasks, with completion dates and reports." : "Only pending work appears here. Tick each requested platform, then mark the task done. Completed work moves to History with Reports."}</p>
    </header>
    <QueueTabs active={filters.tab} q={filters.q} counts={data?.pending_counts} />
    <LiveFilterForm action="/app/social-queue" className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-4">
      <input type="hidden" name="tab" value={filters.tab} readOnly />
      <div className={`grid gap-3 ${history ? "sm:grid-cols-2 lg:grid-cols-4" : "sm:grid-cols-[1fr_auto] sm:items-end"}`}>
        <label className="text-sm font-semibold">Search tasks<input type="search" name="q" defaultValue={filters.q} maxLength={100} placeholder="Property reference or task details" className={field} /></label>
        {history ? <>
          <label className="text-sm font-semibold">Date from<input type="date" name="from" defaultValue={filters.from} min="2000-01-01" max={filters.to || "2100-12-31"} className={field} /></label>
          <label className="text-sm font-semibold">Date to<input type="date" name="to" defaultValue={filters.to} min={filters.from || "2000-01-01"} max="2100-12-31" className={field} /></label>
          <label className="text-sm font-semibold">Task type<select name="kind" defaultValue={filters.kind} className={field}><option value="">All task types</option>{QUEUE_HISTORY_TYPES.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
        </> : null}
      </div>
      {filters.q || filters.from || filters.to || filters.kind ? <Link href={queueHref({ tab: filters.tab })} className="mt-3 inline-block text-sm font-semibold text-[var(--brand)]">Clear filters</Link> : null}
    </LiveFilterForm>
    {error ? <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</p> : null}
    {data ? <>
      {history && data.report ? <QueueCompletionReport report={data.report} filters={filters} /> : null}
      <p className="text-sm text-[var(--muted)]">{data.total.toLocaleString()} {history ? "completed" : "pending"} {data.total === 1 ? "task" : "tasks"}{data.total > 25 ? ` · page ${data.page} of ${Math.ceil(data.total / 25)} · 25 per page` : ""}</p>
      {data.rows.length ? <ul aria-label={history ? "Completed tasks" : "Pending tasks"} className="space-y-3">{data.rows.map(row => <QueueEntry key={`${row.source}:${row.id}`} row={row} socialManager={profile.role === "Social Media Manager"} admin={profile.role === "Admin"} />)}</ul> : <p className="rounded-2xl border border-[var(--line)] bg-[var(--card)] px-4 py-8 text-center text-sm text-[var(--muted)]">{history ? "No completed tasks match these filters." : "No pending tasks."}</p>}
      <Pager page={data.page} totalPages={Math.max(1, Math.ceil(data.total / 25))} hrefFor={page => queueHref({ ...filters, page })} />
    </> : null}
  </div>;
}
