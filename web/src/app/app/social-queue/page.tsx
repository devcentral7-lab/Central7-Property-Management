import { redirect } from "next/navigation";
import Link from "next/link";
import { canAccessSocialQueue, requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { PropertyLink } from "@/app/app/properties/property-modal";
import { StatusBadge } from "@/components/status-badge";
import { LiveFilterForm } from "@/components/live-filter-form";
import { Pager, pageFromParam } from "@/components/pager";
import { PAGE_SIZE } from "@/lib/constants";
import { statusChangeLabel } from "@/lib/ikman-republish";
import {
  QueueItemCard,
  type PlatformDates,
} from "@/app/app/social-queue/queue-actions";
import { QueueTabs } from "./queue-tabs";
import { IkmanQueue } from "./ikman-queue";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

type QueueProperty = {
  opportunity_type: string | null;
  property_type: string | null;
  city: string | null;
  status: string | null;
} | null;

const QUEUE_SELECT = "id, ref_no, approved_action, approved_by, approved_at, completed_at, completed_by, requested_platforms, platform_dates, comment";
const SELECT = `${QUEUE_SELECT}, property:properties(opportunity_type, property_type, city, status)`;
type QueueRow = {
  id: string;
  ref_no: string;
  approved_action: string | null;
  approved_by: string | null;
  approved_at: string | null;
  completed_at: string | null;
  completed_by: string | null;
  requested_platforms: string[] | null;
  platform_dates: PlatformDates | null;
  comment: string | null;
  property?: QueueProperty | Exclude<QueueProperty, null>[];
};

const STATUS_OPTIONS = [
  "Publish",
  "New Ad Published",
  "Republish",
  "Data Change",
  "Drop",
  "Lost",
  "Hold",
  "Closed",
  "Do Not Publish",
];

/** Requests that take the listing off social media; styled apart from posting requests. */
const TAKE_DOWN = new Set(["Drop", "Lost", "Hold", "Closed", "Do Not Publish"]);

function one(v: string | string[] | undefined) {
  return Array.isArray(v) ? (v[0] ?? "") : (v ?? "");
}

function formatDateTime(iso: string | null) {
  if (!iso) return "";
  return new Date(iso).toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Colombo",
  });
}

export default async function SocialQueuePage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const profile = await requireProfile({ allowSocialManager: true });
  if (!(await canAccessSocialQueue(profile))) {
    redirect("/app");
  }

  const sp = await searchParams;
  const tab =
    one(sp.tab).toLowerCase() === "published" ? "published" : "pending";
  if (one(sp.channel).toLowerCase() === "ikman") return <div>
    <h1 className="font-display text-2xl font-semibold sm:text-3xl">Social Media Queue</h1>
    <QueueTabs active="ikman" />
    <IkmanQueue done={tab === "published"} q={one(sp.q).slice(0, 100)} page={pageFromParam(sp.page)} socialManager={profile.role === "Social Media Manager"} />
  </div>;
  const requestedStatus = one(sp.status);
  const status = STATUS_OPTIONS.includes(requestedStatus) ? requestedStatus : "";
  const supabase = await createClient();
  const socialManager = profile.role === "Social Media Manager";
  const select = socialManager ? QUEUE_SELECT : SELECT;

  const statusMatch = status ? { approved_action: status } : {};
  const page = pageFromParam(sp.page);
  const from = (page - 1) * PAGE_SIZE;
  const to = from + PAGE_SIZE - 1;

  // Only approved (or done) items appear here — pending approval stays on Admin Approvals.
  // Separate query chains avoid Supabase TS "excessively deep" errors.
  const { data, count, error } =
    tab === "published"
      ? await supabase
          .from("social_media_queue")
          .select(select, { count: "exact" })
          .not("approved_at", "is", null)
          .not("completed_at", "is", null)
          .match(statusMatch)
          .order("completed_at", { ascending: false })
          .range(from, to)
      : await supabase
          .from("social_media_queue")
          .select(select, { count: "exact" })
          .not("approved_at", "is", null)
          .is("completed_at", null)
          .match(statusMatch)
          .order("approved_at", { ascending: false })
          .range(from, to);

  if (error) return <p className="text-[var(--danger)]">{error.message}</p>;

  const total = count ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  function hrefFor(p: number) {
    const params = new URLSearchParams();
    if (tab === "published") params.set("tab", "published");
    if (status) params.set("status", status);
    if (p > 1) params.set("page", String(p));
    const s = params.toString();
    return s ? `/app/social-queue?${s}` : "/app/social-queue";
  }

  const statusQs = status ? `status=${encodeURIComponent(status)}` : "";
  const tabs = [
    {
      id: "pending" as const,
      label: "Pending",
      href: `/app/social-queue${statusQs ? `?${statusQs}` : ""}`,
    },
    {
      id: "published" as const,
      label: "Done",
      href: `/app/social-queue?tab=published${statusQs ? `&${statusQs}` : ""}`,
    },
  ];

  const rows = (data ?? []) as unknown as QueueRow[];
  const summaries = new Map<string, QueueProperty>();
  if (socialManager && rows.length) {
    // This view exposes only queue-card summary fields, without property access.
    const result = await supabase.from("social_queue_listing_summaries")
      .select("ref_no, opportunity_type, property_type, city, status")
      .in("ref_no", rows.map((row) => row.ref_no));
    if (result.error) return <p className="text-[var(--danger)]">Could not load queue listings. Please refresh.</p>;
    for (const summary of result.data ?? []) summaries.set(summary.ref_no, summary);
  }

  return (
    <div>
      <h1 className="font-display text-2xl font-semibold sm:text-3xl">Social Media Queue</h1>
      <QueueTabs active="social" />
      <p className="mt-2 text-sm text-[var(--muted)]">
        Items appear here after approval on Admin Approvals. Tick each platform
        as you post it — Done unlocks once every platform is ticked.
      </p>

      <div className="mt-5 flex flex-col gap-3 border-b border-[var(--line)] pb-3 sm:mt-6 sm:flex-row sm:items-center sm:justify-between">
      <div className="tab-scroll -mx-4 px-4 sm:mx-0 sm:px-0">
        {tabs.map((t) => {
          const active = t.id === tab;
          return (
            <Link
              key={t.id}
              href={t.href}
              className={`rounded-full px-4 py-2 text-sm font-semibold transition ${
                active
                  ? "bg-[var(--brand)] text-white"
                  : "border border-[var(--line)] text-[var(--muted)] hover:bg-[var(--bg-accent)] hover:text-[var(--ink)]"
              }`}
            >
              {t.label}
            </Link>
          );
        })}
      </div>

      <LiveFilterForm action="/app/social-queue" className="sm:shrink-0">
        <input type="hidden" name="tab" value={tab === "published" ? "published" : ""} readOnly />
        <label className="flex items-center gap-2 text-sm font-medium">
          Status
          <select
            name="status"
            defaultValue={status}
            className="w-full rounded-xl border border-[var(--line)] bg-white px-3 py-2 text-sm sm:w-48"
          >
            <option value="">All statuses</option>
            {STATUS_OPTIONS.map((s) => (
              <option key={s} value={s}>
                {statusChangeLabel(s)}
              </option>
            ))}
          </select>
        </label>
      </LiveFilterForm>
      </div>

      <p className="mt-4 text-sm text-[var(--muted)]">
        {total.toLocaleString()} {total === 1 ? "item" : "items"}
        {totalPages > 1 ? ` · page ${page} of ${totalPages} · ${PAGE_SIZE} per page` : ""}
      </p>

      <ul className="mt-3 space-y-3">
        {rows.map((row) => {
          const property = ((Array.isArray(row.property)
            ? row.property[0]
            : row.property) as QueueProperty | undefined) ?? summaries.get(row.ref_no) ?? null;
          const platforms = (row.requested_platforms ?? []) as string[];
          const dates = (row.platform_dates ?? {}) as PlatformDates;
          const summary = [
            property?.opportunity_type,
            property?.property_type,
            property?.city,
          ].filter(Boolean);

          return (
            <li
              key={row.id}
              className="rounded-2xl border border-[var(--line)] bg-[var(--card)] shadow-sm transition hover:shadow-md"
            >
              <QueueItemCard
                id={row.id}
                refNo={row.ref_no}
                done={Boolean(row.completed_at)}
                canDecline={profile.role === "Admin"}
                platforms={platforms}
                dates={dates}
                meta={
                  <span className="inline-flex flex-col items-start gap-0.5 text-left">
                    {row.approved_at || row.approved_by ? (
                      <span>
                        {row.approved_by === "System (automatic routing)" ? "Automatically routed" : (
                          <>
                            Approved by -{" "}
                            <span className="font-semibold text-[var(--ink)]">{row.approved_by || "Not recorded"}</span>
                          </>
                        )}
                        {row.approved_at ? ` · ${formatDateTime(row.approved_at)}` : ""}
                      </span>
                    ) : null}
                    {row.completed_at ? (
                      <span>
                        Published by{" "}
                        <span className="font-semibold text-[var(--ink)]">{row.completed_by || "Not recorded"}</span>
                      </span>
                    ) : null}
                    {row.completed_at ? (
                      <span>Done {formatDateTime(row.completed_at)}</span>
                    ) : null}
                  </span>
                }
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-base font-semibold">
                    {socialManager ? row.ref_no : <PropertyLink refNo={row.ref_no}>{row.ref_no}</PropertyLink>}
                  </span>
                  {row.approved_action ? (
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                        TAKE_DOWN.has(row.approved_action)
                          ? "bg-[var(--sidebar)] text-white"
                          : "bg-[var(--brand)]/10 text-[var(--brand-deep)]"
                      }`}
                    >
                      <span
                        aria-hidden
                        className={`h-1.5 w-1.5 rounded-full ${
                          TAKE_DOWN.has(row.approved_action) ? "bg-white/70" : "bg-[var(--brand)]"
                        }`}
                      />
                      {statusChangeLabel(row.approved_action)}
                    </span>
                  ) : null}
                  {property?.status ? <StatusBadge status={property.status} className="text-xs" /> : null}
                </div>
                {summary.length ? (
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-[var(--muted)]">
                    <span>{summary.join(" · ")}</span>
                  </div>
                ) : null}

                {row.comment ? (
                  <div className="mt-3 rounded-lg border-l-[3px] border-[var(--brand)] bg-[var(--brand)]/[0.06] px-3.5 py-2.5">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--brand)]">
                      {row.approved_action === "Data Change" ? "What changed" : "Note"}
                    </p>
                    <p className="mt-0.5 whitespace-pre-line text-sm font-medium text-[var(--ink)]">
                      {row.comment}
                    </p>
                  </div>
                ) : null}
              </QueueItemCard>
            </li>
          );
        })}
        {!rows.length ? (
          <li className="rounded-2xl border border-[var(--line)] bg-[var(--card)] px-4 py-8 text-center text-sm text-[var(--muted)]">
            {status
              ? `No ${tab === "published" ? "done" : "pending"} ${status} items.`
              : tab === "published"
              ? "No done items yet."
              : "No pending items. Approve requests from Admin Approvals first."}
          </li>
        ) : null}
      </ul>

      <Pager page={page} totalPages={totalPages} hrefFor={hrefFor} className="mt-4" />
    </div>
  );
}
