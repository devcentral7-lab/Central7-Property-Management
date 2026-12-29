import type { DayCount, NamedCount, SocialDailyRow } from "@/lib/analytics";
import {
  COLOMBO_OFFSET_MS,
  colomboYear,
  type DashboardRange,
} from "@/lib/dashboard-period";
import { createClient } from "@/lib/supabase/server";

const MAX_TREND_DAYS = 400;

export type SocialManagerDashboard = {
  rangeLabel: string;
  period: DashboardRange["period"];
  year: number;
  currentYear: number;
  firstYear: number;
  socialDaily: SocialDailyRow[];
  socialUnit: "day" | "month";
  /** Completed queue work by action in the selected period. */
  doneByAction: NamedCount[];
  /** Done items (publish + republish + other) per day/month. */
  doneTrend: DayCount[];
  /** Remaining-to-publish backlog over the period. */
  remainingPublishTrend: DayCount[];
  /** Current queue snapshot (not period-filtered). */
  queueNow: {
    pendingPublish: number;
    pendingRepublish: number;
    pendingOther: number;
    doneTotal: number;
    ikmanPending: number;
    ikmanDone: number;
  };
};

function num(v: unknown): number {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

function colomboMidnight(y: number, m: number, d = 1): Date {
  return new Date(Date.UTC(y, m, d) - COLOMBO_OFFSET_MS);
}

function periodBounds(range: DashboardRange, now: Date, first: Date): { from: Date; to: Date } {
  const local = new Date(now.getTime() + COLOMBO_OFFSET_MS);
  if (range.period === "all") return { from: first < now ? first : now, to: now };
  if (range.period === "month") {
    return { from: colomboMidnight(local.getUTCFullYear(), local.getUTCMonth()), to: now };
  }
  const from = colomboMidnight(range.year, 0);
  const end = colomboMidnight(range.year + 1, 0);
  return { from, to: end < now ? end : now };
}

function periodLabel(range: DashboardRange, now: Date): string {
  if (range.period === "all") return "All time";
  if (range.period === "year") return String(range.year);
  return new Date(now.getTime() + COLOMBO_OFFSET_MS).toLocaleString("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

function groupSocialByMonth(rows: SocialDailyRow[]): SocialDailyRow[] {
  const months = new Map<string, SocialDailyRow>();
  for (const r of rows) {
    const day = `${r.day.slice(0, 7)}-01`;
    const m = months.get(day);
    if (!m) {
      months.set(day, { ...r, day });
      continue;
    }
    m.published += r.published;
    m.republished += r.republished;
    m.drop += r.drop;
    m.lost += r.lost;
    m.hold += r.hold;
    m.closed += r.closed;
    m.dataChange += r.dataChange;
    m.remainingPublish = r.remainingPublish;
    m.remainingRepublish = r.remainingRepublish;
  }
  return [...months.values()];
}

function buildSocialRows(raw: {
  social_done?: { day: string; action: string; value: number | string }[];
  social_backlog?: { day: string; publish: number | string; republish: number | string }[];
}): { socialDaily: SocialDailyRow[]; socialUnit: "day" | "month" } {
  const done = new Map<string, Record<string, number>>();
  for (const r of raw.social_done ?? []) {
    const day = String(r.day).slice(0, 10);
    const bucket = (done.get(day) ?? {}) as Record<string, number>;
    bucket[r.action] = (bucket[r.action] ?? 0) + num(r.value);
    done.set(day, bucket);
  }
  const socialDaily: SocialDailyRow[] = (raw.social_backlog ?? []).map((b) => {
    const day = String(b.day).slice(0, 10);
    const d = done.get(day) ?? {};
    return {
      day,
      published: (d["Publish"] ?? 0) + (d["New Ad Published"] ?? 0),
      republished: d["Republish"] ?? 0,
      drop: d["Drop"] ?? 0,
      lost: d["Lost"] ?? 0,
      hold: d["Hold"] ?? 0,
      closed: d["Closed"] ?? 0,
      dataChange: d["Data Change"] ?? 0,
      remainingPublish: num(b.publish),
      remainingRepublish: num(b.republish),
    };
  });
  const socialMonthly = socialDaily.length > MAX_TREND_DAYS;
  return {
    socialDaily: socialMonthly ? groupSocialByMonth(socialDaily) : socialDaily,
    socialUnit: socialMonthly ? "month" : "day",
  };
}

function chartsFromDaily(social: SocialDailyRow[], unit: "day" | "month") {
  const totals = {
    Published: 0,
    Republished: 0,
    Drop: 0,
    Lost: 0,
    Hold: 0,
    Closed: 0,
    "Data change": 0,
  };
  for (const r of social) {
    totals.Published += r.published;
    totals.Republished += r.republished;
    totals.Drop += r.drop;
    totals.Lost += r.lost;
    totals.Hold += r.hold;
    totals.Closed += r.closed;
    totals["Data change"] += r.dataChange;
  }
  const doneByAction: NamedCount[] = Object.entries(totals)
    .filter(([, v]) => v > 0)
    .map(([name, value]) => ({ name, value }));

  const doneTrend: DayCount[] = social.map((r) => ({
    day: r.day,
    count: r.published + r.republished + r.drop + r.lost + r.hold + r.closed + r.dataChange,
  }));

  // Keep backlog trend readable: sample every nth point on long daily ranges.
  const step = unit === "day" && social.length > 45 ? Math.ceil(social.length / 45) : 1;
  const remainingPublishTrend: DayCount[] = social
    .filter((_, i) => i % step === 0 || i === social.length - 1)
    .map((r) => ({ day: r.day, count: r.remainingPublish }));

  return { doneByAction, doneTrend, remainingPublishTrend };
}

/** Social Media Manager home: queue activity for the selected period only. */
export async function loadSocialManagerDashboard(
  range: DashboardRange,
): Promise<SocialManagerDashboard> {
  const supabase = await createClient();
  const now = new Date();
  const currentYear = colomboYear(now);

  const { data: rawSummary, error: summaryError } = await supabase.rpc("social_dashboard_queue_summary");
  if (summaryError) throw summaryError;
  const summary = rawSummary as { first_done: string | null; first_approved: string | null; pendingPublish: number; pendingRepublish: number; pendingOther: number; doneTotal: number; ikmanPending?: number; ikmanDone?: number };
  const firstDone = { completed_at: summary.first_done };
  const firstApproved = { approved_at: summary.first_approved };

  const stamps = [firstDone?.completed_at, firstApproved?.approved_at]
    .filter(Boolean)
    .map((s) => new Date(s as string));
  const first = stamps.length ? new Date(Math.min(...stamps.map((d) => d.getTime()))) : now;
  const { from, to } = periodBounds(range, now, first);

  const detailsRes = await supabase.rpc("social_media_dashboard_details", {
    p_from: from.toISOString(), p_to: to.toISOString(),
  });
  if (detailsRes.error) throw detailsRes.error;

  const built = buildSocialRows((detailsRes.data ?? {}) as Parameters<typeof buildSocialRows>[0]);
  const charts = chartsFromDaily(built.socialDaily, built.socialUnit);

  const { pendingPublish, pendingRepublish, pendingOther } = summary;

  return {
    rangeLabel: periodLabel(range, now),
    period: range.period,
    year: range.year,
    currentYear,
    firstYear: colomboYear(first),
    ...built,
    ...charts,
    queueNow: {
      pendingPublish,
      pendingRepublish,
      pendingOther,
      doneTotal: Number(summary.doneTotal),
      ikmanPending: num(summary.ikmanPending),
      ikmanDone: num(summary.ikmanDone),
    },
  };
}
