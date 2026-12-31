import Link from "next/link";
import { redirect } from "next/navigation";
import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { PropertyLink } from "@/app/app/properties/property-modal";
import { LegacyReviewForm } from "./review-form";

type Event = { action: string; occurred_at: string; comment: string | null; assigned_to: string | null; requested_platforms: string[]; property_id: string };
type Review = { id: string; ref_no: string; reason: string; status: string; review_note: string | null; reviewed_at: string | null; event: Event | Event[] | null };
export default async function WorkReviewPage({ searchParams }: { searchParams: Promise<Record<string,string|string[]|undefined>> }) {
  const profile = await requireProfile();
  if (profile.role !== "Admin") redirect("/app");
  const params = await searchParams;
  const history = params.tab === "history", page = Math.min(10000, Math.max(1, Number(params.page) || 1));
  const supabase = await createClient();
  let query = supabase.from("legacy_work_reviews").select("id,ref_no,reason,status,review_note,reviewed_at,event:property_status_events!event_id(action,occurred_at,comment,assigned_to,requested_platforms,property_id)", { count: "exact" });
  query = history ? query.neq("status", "pending") : query.eq("status", "pending");
  const { data, count, error } = await query.order("created_at", { ascending: false }).order("id").range((page-1)*25,page*25-1);
  if (error) throw new Error("Could not load work awaiting review");
  const rows = (data ?? []) as unknown as Review[];
  const ids = rows.flatMap(r => { const e = Array.isArray(r.event) ? r.event[0] : r.event; return e?.property_id ? [e.property_id] : []; });
  const { data: properties, error: propertyError } = ids.length ? await supabase.from("properties").select("id,status,do_not_publish").in("id",ids) : { data: [], error: null };
  if (propertyError) throw new Error("Could not load current property status");
  return <div className="space-y-5">
    <header><h1 className="font-display text-2xl font-semibold">Work Review</h1>
      <p className="mt-1 text-sm text-[var(--muted)]">Earlier requests that need confirmed instructions before they can continue. Every decision is recorded.</p>
    </header>
    <nav className="flex gap-2">{[["pending","Pending review"],["history","Review history"]].map(([tab,label]) =>
      <Link key={tab} href={`/app/work-review?tab=${tab}`} className={`rounded-full border px-4 py-2 text-sm font-semibold ${(tab==="history")===history ? "bg-[var(--brand)] text-white" : "bg-[var(--card)]"}`}>{label}</Link>)}</nav>
    <p className="text-sm text-[var(--muted)]">{count ?? 0} {history ? "reviewed requests" : "requests awaiting review"}</p>
    {rows.map(row => {
      const event = Array.isArray(row.event) ? row.event[0] : row.event;
      const property = properties?.find(p => p.id === event?.property_id);
      const removal = ["Lost","Drop","Closed"].includes(event?.action ?? "");
      const eligible = !!property && (removal ? property.status !== "Active" : property.status === "Active" && !property.do_not_publish);
      return <article key={row.id} className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-5">
        <div className="flex flex-wrap items-center gap-3"><PropertyLink refNo={row.ref_no}>{row.ref_no}</PropertyLink><strong>{event?.action}</strong><span className="text-sm text-[var(--muted)]">{property?.status ?? "Property unavailable"}</span></div>
        <p className="mt-2 text-sm">{row.reason}</p>
        {event?.comment && <p className="mt-2 whitespace-pre-wrap text-sm text-[var(--muted)]">{event.comment}</p>}
        <p className="mt-2 text-xs text-[var(--muted)]">Requested {event ? new Date(event.occurred_at).toLocaleString("en-GB",{ timeZone:"Asia/Colombo" }) : "—"}{event?.assigned_to ? ` · Assigned to ${event.assigned_to}` : ""}</p>
        {history ? <p className="mt-3 whitespace-pre-wrap text-sm"><strong>{row.status}</strong> · {row.review_note}</p> : <LegacyReviewForm id={row.id} action={event?.action ?? ""} eligible={eligible} removal={removal} platforms={event?.requested_platforms ?? []} />}
      </article>;
    })}
    {!rows.length && <p className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-8 text-center text-[var(--muted)]">{history ? "No reviewed work yet." : "No work awaiting review."}</p>}
    <div className="flex gap-4 text-sm">{page>1 && <Link href={`?tab=${history?"history":"pending"}&page=${page-1}`}>← Previous</Link>}{page*25<(count??0) && <Link href={`?tab=${history?"history":"pending"}&page=${page+1}`}>Next →</Link>}</div>
  </div>;
}
