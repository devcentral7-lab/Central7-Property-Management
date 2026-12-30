import { PropertyLink } from "@/app/app/properties/property-modal";
import { StatusBadge } from "@/components/status-badge";
import { queueCategoryLabel, type SocialQueueEntry } from "@/lib/social-queue-shared";
import { QueueItemCard } from "./queue-actions";
import { IkmanQueueCompleteButton } from "./ikman-queue-actions";

function when(value: string | null) {
  return value ? new Date(value).toLocaleString("en-GB", { timeZone: "Asia/Colombo", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
}

export function QueueEntry({ row, socialManager, admin }: { row: SocialQueueEntry; socialManager: boolean; admin: boolean }) {
  const done = Boolean(row.completed_at);
  const property = row.property || {};
  const heading = <>
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-base font-semibold text-[var(--brand-deep)]">{socialManager ? row.ref_no : <PropertyLink refNo={row.ref_no}>{row.ref_no}</PropertyLink>}</span>
      <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${["Drop", "Lost", "Closed", "Hold", "Do Not Publish"].includes(row.action || "") ? "bg-[var(--sidebar)] text-white" : "bg-[var(--brand)]/10 text-[var(--brand-deep)]"}`}>{row.category === "other" ? row.action || "Other request" : queueCategoryLabel(row.category)}</span>
      {property.status ? <StatusBadge status={property.status} className="text-xs" /> : null}
    </div>
    <p className="mt-1 text-sm text-[var(--muted)]">{[property.opportunity_type, property.property_type, property.city].filter(Boolean).join(" · ")}</p>
    {row.owner_note || row.comment ? <div className="mt-3 space-y-2 rounded-lg border-l-[3px] border-[var(--brand)] bg-[var(--brand)]/[0.06] px-3.5 py-2.5 text-sm">
      {row.owner_note ? <p className="whitespace-pre-wrap">{row.owner_note}</p> : null}
      {row.comment ? <div><p className="text-[11px] font-bold uppercase tracking-wider text-[var(--brand)]">{row.action === "Data Change" ? "What changed" : row.source === "ikman" ? "Admin note" : "Note"}</p><p className="mt-0.5 whitespace-pre-wrap">{row.comment}</p></div> : null}
    </div> : null}
  </>;
  const meta = <span className="inline-flex flex-col items-start gap-1 text-left">
    <span>{row.approved_by === "System (automatic routing)" ? "Automatically routed" : <>Approved by - <span className="font-semibold text-[var(--ink)]">{row.approved_by || "Not recorded"}</span></>}{row.approved_at ? ` · ${when(row.approved_at)}` : ""}</span>
    {done ? <span>{row.source === "ikman" ? "Republished by" : ["new", "republish"].includes(row.category) ? "Published by" : "Completed by"} <span className="font-semibold text-[var(--ink)]">{row.completed_by || "Not recorded"}</span> · {when(row.completed_at)}</span> : null}
  </span>;
  return <li className="rounded-2xl border border-[var(--line)] bg-[var(--card)] shadow-sm">
    {row.source === "social" ? <QueueItemCard id={row.source_id} refNo={row.ref_no} done={done} readOnly={done} canDecline={admin && !done} platforms={row.platforms || []} dates={row.platform_dates || {}} meta={meta}>{heading}</QueueItemCard> : <div className="space-y-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-4"><div className="min-w-0 flex-1">{heading}</div>
        {done ? <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800">Republished</span> : <IkmanQueueCompleteButton id={row.source_id} />}
      </div><div className="border-t border-[var(--line)] pt-3 text-xs text-[var(--muted)]">{meta}</div>
    </div>}
  </li>;
}
