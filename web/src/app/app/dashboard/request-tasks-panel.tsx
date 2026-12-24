import Link from "next/link";
import { loadMyRequestTasks } from "@/lib/request-tasks";
import { REQUEST_TASK_LABELS, REQUEST_TASK_STYLES } from "@/lib/request-task-shared";
import { PropertyLink } from "@/app/app/properties/property-modal";

export async function RequestTasksPanel() {
  const result = await loadMyRequestTasks({ limit: 4 }).then((data) => ({ data, error: null }), () => ({ data: null, error: "Could not load your requests. Please refresh to try again." }));
  return (
    <section className="min-w-0 overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--card)]" aria-label="My Requests">
      <div className="flex items-center justify-between gap-3 border-b border-[var(--line)] p-4 sm:px-5"><h2 className="font-display text-base font-semibold">My Requests</h2><Link href="/app/my-requests" className="text-sm font-semibold text-[var(--brand)]">View all</Link></div>
      {result.error ? <p role="status" className="p-4 text-sm text-[var(--muted)]">{result.error}</p> : result.data?.tasks.length ? <ul className="divide-y divide-[var(--line)]">{result.data.tasks.map((task) => <li key={task.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-5"><span className="flex flex-wrap items-center gap-2 text-sm"><PropertyLink refNo={task.ref_no}>{task.ref_no}</PropertyLink>{task.request_action}</span><span className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${REQUEST_TASK_STYLES[task.status]}`}>{REQUEST_TASK_LABELS[task.status]}</span>{task.status_note ? <p className="w-full break-words text-xs text-[var(--muted)]">{task.status_note}</p> : null}</li>)}</ul> : <p className="p-4 text-sm text-[var(--muted)]">No change requests yet.</p>}
    </section>
  );
}
