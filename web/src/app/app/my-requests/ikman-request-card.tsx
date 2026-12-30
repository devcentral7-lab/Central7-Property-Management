import { PropertyLink } from "@/app/app/properties/property-modal";
import { OwnerDecideButtons } from "@/app/app/ikman-republish/item-actions";
import type { MyIkmanRequest } from "@/app/app/ikman-republish/actions";
import { ikmanStatusLabel } from "@/lib/ikman-republish";

const when = (value: string) => new Date(value).toLocaleString("en-GB", { timeZone: "Asia/Colombo", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
export function IkmanRequestCard({ row, allowDecision = true }: { row: MyIkmanRequest; allowDecision?: boolean }) {
  return <li className="min-w-0 space-y-3 rounded-2xl border border-[var(--line)] bg-[var(--card)] p-4 sm:p-5">
    <div className="flex flex-wrap items-center gap-3">
      <PropertyLink refNo={row.ref_no}>{row.ref_no}</PropertyLink>
      <span className="text-sm font-semibold">Ikman Republish Request</span>
      <span className={`rounded-full px-3 py-1 text-xs font-semibold ${row.status.startsWith("declined") ? "bg-rose-50 text-rose-800" : row.status === "republished" ? "bg-emerald-50 text-emerald-800" : "bg-sky-50 text-sky-800"}`}>{ikmanStatusLabel(row.status)}</span>
      {row.owner_decision ? <span className="text-sm font-medium">Decision: {row.owner_decision}</span> : null}
    </div>
    <p className="text-sm text-[var(--muted)]">{[row.property_type, row.opportunity_type, row.city].filter(Boolean).join(" · ")}</p>
    <p className="text-xs text-[var(--muted)]">Requested {when(row.created_at)}</p>
    {row.owner_note ? <p className="whitespace-pre-wrap break-words text-sm">{row.owner_note}</p> : null}
    {row.owner_decided_at ? <p className="text-xs text-[var(--muted)]">Decision submitted {when(row.owner_decided_at)}</p> : null}
    {row.status === "pending_owner" && allowDecision ? <div className="max-w-md"><OwnerDecideButtons id={row.id} /></div> : null}
    {row.admin_reviewed_at ? <p className="text-xs text-[var(--muted)]">Reviewed by {row.admin_reviewed_by_name || "Admin"} · {when(row.admin_reviewed_at)}</p> : null}
    {row.admin_review_note ? <p className="whitespace-pre-wrap break-words text-sm">{row.admin_review_note}</p> : null}
    {row.admin_completed_at ? <p className="text-xs text-[var(--muted)]">Republished by {row.admin_completed_by_name || "Social media manager"} · {when(row.admin_completed_at)}</p> : null}
  </li>;
}
