"use client";
import { queueCategoryLabel, queueReportCsv, type QueueFilters, type QueueReport } from "@/lib/social-queue-shared";

export function QueueCompletionReport({ report, filters }: { report: QueueReport; filters: QueueFilters }) {
  return <section aria-label="Completion report" className="space-y-4 rounded-2xl border border-[var(--line)] bg-[var(--card)] p-4 sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-display text-lg font-semibold">Completed work report</h2><p className="mt-1 text-xs text-[var(--muted)]">Totals cover every completed task matching the filters, across all pages.</p></div>
      <button type="button" className="rounded-full border border-[var(--line)] px-4 py-2 text-sm font-semibold hover:bg-[var(--bg-accent)]" onClick={() => {
        const url = URL.createObjectURL(new Blob([queueReportCsv(report, filters)], { type: "text/csv;charset=utf-8" }));
        const link = document.createElement("a"); link.href = url; link.download = `Social_Media_Completion_Report_${filters.from || "all"}_${filters.to || "dates"}.csv`;
        document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      }}>Download report (CSV)</button>
    </div>
    <dl className="grid gap-3 sm:grid-cols-3">{[["Completed tasks", report.total], ["Social media tasks", report.social], ["Ikman republish tasks", report.ikman]].map(([label, count]) => <div key={label} className="rounded-xl border border-[var(--line)] p-4"><dt className="text-sm text-[var(--muted)]">{label}</dt><dd className="mt-2 font-display text-2xl font-semibold tabular-nums">{Number(count).toLocaleString()}</dd></div>)}</dl>
    {report.total ? <div className="grid gap-4 sm:grid-cols-2">
      <div><h3 className="text-sm font-semibold">By task type</h3><ul className="mt-2 divide-y divide-[var(--line)]">{report.by_type.map(row => <li key={row.category} className="flex justify-between gap-3 py-2 text-sm"><span>{queueCategoryLabel(row.category)}</span><span className="font-semibold tabular-nums">{row.count.toLocaleString()}</span></li>)}</ul></div>
      <div><h3 className="text-sm font-semibold">Completed by</h3><ul className="mt-2 divide-y divide-[var(--line)]">{report.by_member.map(row => <li key={row.name} className="flex justify-between gap-3 py-2 text-sm"><span>{row.name}</span><span className="font-semibold tabular-nums">{row.count.toLocaleString()}</span></li>)}</ul></div>
    </div> : null}
  </section>;
}
