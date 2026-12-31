import type { PlatformDates } from "@/app/app/social-queue/queue-actions";

export const SOCIAL_QUEUE_TABS = [
  { id: "all", label: "All" }, { id: "new", label: "New Ads" },
  { id: "republish", label: "Republish" }, { id: "data-change", label: "Data Change" },
  { id: "drop", label: "Drop" }, { id: "lost", label: "Lost" }, { id: "closed", label: "Closed" },
  { id: "ikman", label: "Ikman Republish" }, { id: "history", label: "History with Reports" },
] as const;
export type SocialQueueTab = (typeof SOCIAL_QUEUE_TABS)[number]["id"];
export type QueuePendingCounts = Record<Exclude<SocialQueueTab, "history">, number>;
export const QUEUE_HISTORY_TYPES = [...SOCIAL_QUEUE_TABS.filter(tab => !["all", "history"].includes(tab.id)), { id: "other", label: "Other requests" }];
export type QueueFilters = { tab: SocialQueueTab; q: string; page: number; from: string; to: string; kind: string };
export type SocialQueueEntry = {
  id: string; source_id: string; source: "social" | "ikman"; ref_no: string; category: string; action: string | null;
  approved_by: string | null; approved_at: string | null; completed_by: string | null; completed_at: string | null;
  platforms: string[]; platform_dates: PlatformDates; comment: string | null; owner_note: string | null;
  property: { opportunity_type?: string | null; property_type?: string | null; city?: string | null; status?: string | null };
};
export type QueueReport = { total: number; social: number; ikman: number; by_type: { category: string; count: number }[]; by_member: { name: string; count: number }[] };
export type SocialQueuePageData = { rows: SocialQueueEntry[]; total: number; page: number; report: QueueReport | null; pending_counts: QueuePendingCounts };
export function queueCategoryLabel(id: string) {
  return QUEUE_HISTORY_TYPES.find(tab => tab.id === id)?.label || "Other requests";
}
function date(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value && value >= "2000-01-01" && value <= "2100-12-31" ? value : "";
}
export function queueFilters(params: Record<string, string | string[] | undefined>): QueueFilters {
  const one = (key: string) => (Array.isArray(params[key]) ? params[key][0] : params[key]) || "";
  let tab = one("tab");
  // Existing bookmarks/dashboard links keep their meaning.
  const legacy = one("channel") === "ikman" ? "ikman" : ({ Publish: "new", "New Ad Published": "new", Republish: "republish", "Data Change": "data-change", Drop: "drop", Lost: "lost", Closed: "closed" } as Record<string, string>)[one("status")];
  const kind = one("kind") || (tab === "published" ? legacy : "") || "";
  if (tab === "published") tab = "history";
  else if (!SOCIAL_QUEUE_TABS.some(item => item.id === tab)) tab = legacy || "all";
  const history = tab === "history";
  return { tab: tab as SocialQueueTab, q: one("q").trim().slice(0, 100), page: Math.min(10000, Math.max(1, Math.floor(Number(one("page"))) || 1)),
    from: history ? date(one("from")) : "", to: history ? date(one("to")) : "", kind: history && QUEUE_HISTORY_TYPES.some(item => item.id === kind) ? kind : "" };
}
export function queueHref(filters: Partial<QueueFilters> = {}) {
  const query = new URLSearchParams();
  if (filters.tab && filters.tab !== "all") query.set("tab", filters.tab);
  if (filters.q) query.set("q", filters.q);
  if (filters.tab === "history") for (const key of ["from", "to", "kind"] as const) if (filters[key]) query.set(key, filters[key]);
  if (filters.page && filters.page > 1) query.set("page", String(filters.page));
  return `/app/social-queue${query.size ? `?${query}` : ""}`;
}
export function queueReportCsv(report: QueueReport, filters: QueueFilters) {
  const cell = (value: string | number) => '"' + String(value).replace(/^[\s]*[=+@-]/, "'$&").replaceAll('"', '""') + '"';
  const rows: (string | number)[][] = [["Social Media Queue — Completed Work Report"], ["From", filters.from || "All dates"], ["To", filters.to || "All dates"], ["Task type", filters.kind ? queueCategoryLabel(filters.kind) : "All types"], ["Search", filters.q], [], ["Summary", "Completed tasks"], ["Total", report.total], ["Social media", report.social], ["Ikman Republish", report.ikman], [], ["Task type", "Completed tasks"], ...report.by_type.map(row => [queueCategoryLabel(row.category), row.count]), [], ["Completed by", "Completed tasks"], ...report.by_member.map(row => [row.name, row.count])];
  return "\uFEFF" + rows.map(row => row.map(cell).join(",")).join("\r\n");
}
