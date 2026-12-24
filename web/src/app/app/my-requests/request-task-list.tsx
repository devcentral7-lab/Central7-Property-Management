"use client";

import { useState } from "react";
import { PropertyLink } from "@/app/app/properties/property-modal";
import { PopupDialog } from "@/components/popup-dialog";
import { REQUEST_TASK_LABELS, REQUEST_TASK_STYLES, type RequestTask } from "@/lib/request-task-shared";

const WHEN = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Colombo" });
const when = (value: string | null) => value ? WHEN.format(new Date(value)) : "—";

export function RequestTaskList({ tasks }: { tasks: RequestTask[] }) {
  const [selected, setSelected] = useState<RequestTask | null>(null);
  if (!tasks.length) return <p className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-8 text-center text-sm text-[var(--muted)]">No requests found.</p>;
  return (
    <>
      <ul className="space-y-3">
        {tasks.map((task) => (
          <li key={task.id} className="min-w-0 rounded-2xl border border-[var(--line)] bg-[var(--card)] p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <PropertyLink refNo={task.ref_no}>{task.ref_no}</PropertyLink>
                <span className="text-sm font-semibold">{task.request_action}</span>
                <span className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${REQUEST_TASK_STYLES[task.status]}`}>{REQUEST_TASK_LABELS[task.status]}</span>
              </div>
              <button type="button" onClick={() => setSelected(task)} className="rounded-full border border-[var(--line)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--bg-accent)]" aria-label={`View ${task.request_action} request for ${task.ref_no}`}>View details</button>
            </div>
            {task.request_notes ? <p className="mt-2 line-clamp-2 break-words text-sm">{task.request_notes}</p> : null}
            {task.status_note ? <p className="mt-2 break-words text-sm text-[var(--muted)]">{task.status_note}</p> : null}
            <p className="mt-3 text-xs text-[var(--muted)]">Submitted {when(task.created_at)}</p>
          </li>
        ))}
      </ul>
      <PopupDialog open={Boolean(selected)} onClose={() => setSelected(null)} title="Request Details" subtitle={selected ? `${selected.ref_no} · ${selected.request_action}` : undefined} size="lg">
        {selected ? (
          <div className="space-y-4 text-sm">
            <span className={`inline-flex rounded-full border px-3 py-1 font-semibold ${REQUEST_TASK_STYLES[selected.status]}`}>{REQUEST_TASK_LABELS[selected.status]}</span>
            <div><p className="text-xs text-[var(--muted)]">Your request</p><p className="mt-1 whitespace-pre-wrap break-words">{selected.request_notes || "No additional details provided."}</p></div>
            <div><p className="text-xs text-[var(--muted)]">Latest update</p><p className="mt-1 whitespace-pre-wrap break-words">{selected.status_note || REQUEST_TASK_LABELS[selected.status]}</p></div>
            {selected.platforms.length ? <div><p className="text-xs text-[var(--muted)]">Platforms</p><ul className="mt-1 flex flex-wrap gap-2">{selected.platforms.map((platform) => <li key={platform} className="rounded-lg bg-[var(--bg)] px-2 py-1">{platform}{selected.platforms_done.includes(platform) ? " ✓" : ""}</li>)}</ul></div> : null}
            <dl className="grid gap-3 border-t border-[var(--line)] pt-4 sm:grid-cols-2">
              <div><dt className="text-xs text-[var(--muted)]">Submitted</dt><dd>{when(selected.created_at)}</dd></div>
              <div><dt className="text-xs text-[var(--muted)]">Last updated</dt><dd>{when(selected.updated_at)}{selected.updated_by_name ? ` · ${selected.updated_by_name}` : ""}</dd></div>
              <div><dt className="text-xs text-[var(--muted)]">Started</dt><dd>{when(selected.started_at)}{selected.started_at && selected.started_by_name ? ` · ${selected.started_by_name}` : ""}</dd></div>
              <div><dt className="text-xs text-[var(--muted)]">Completed</dt><dd>{when(selected.completed_at)}</dd></div>
            </dl>
          </div>
        ) : null}
      </PopupDialog>
    </>
  );
}
