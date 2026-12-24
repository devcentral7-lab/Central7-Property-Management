import { OPPORTUNITY_TYPES, PROPERTY_TYPES } from "@/lib/constants";
import { loadFormOptions } from "@/lib/form-options";
import { createClient } from "@/lib/supabase/server";
import type { PropertyCard } from "@/lib/types";


export type CountRow = { name: string; count: number };

export type UserDashboardData = {
  total: number;
  active: number;
  addedThisMonth: number;
  addedLast30: number;
  ikmanPending: number;
  byStatus: CountRow[];
  byType: CountRow[];
  byOpportunity: CountRow[];
  recent: PropertyCard[];
  activity: {
    id: string;
    ref_no: string;
    action: string;
    comment: string | null;
    occurred_at: string;
  }[];
};

/** One private summary request; never download inventory to compute counters. */
export async function loadUserDashboard(): Promise<UserDashboardData> {
  const supabase = await createClient();
  const [options, { data, error }] = await Promise.all([
    loadFormOptions(), supabase.rpc("my_dashboard_summary"),
  ]);
  if (error) throw new Error(error.message);
  const summary = data as {
    totals: { total: number; addedThisMonth: number; addedLast30: number };
    ikmanPending: number; byStatus: CountRow[]; byType: CountRow[]; byOpportunity: CountRow[];
    recent: PropertyCard[]; activity: UserDashboardData["activity"];
  };
  const rows = (names: string[], counts: CountRow[]) => names.map((name) => ({
    name, count: Number(counts.find((row) => row.name === name)?.count ?? 0),
  })).filter((row) => row.count > 0);
  const byStatus = rows(options.statuses.length ? options.statuses : ["Active"], summary.byStatus);
  return {
    total: Number(summary.totals.total),
    active: byStatus.find((row) => row.name === "Active")?.count ?? 0,
    addedThisMonth: Number(summary.totals.addedThisMonth),
    addedLast30: Number(summary.totals.addedLast30),
    ikmanPending: Number(summary.ikmanPending),
    byStatus,
    byType: rows(options.propertyTypes.length ? options.propertyTypes : [...PROPERTY_TYPES], summary.byType).sort((a, b) => b.count - a.count),
    byOpportunity: rows(options.opportunityTypes.length ? options.opportunityTypes : [...OPPORTUNITY_TYPES], summary.byOpportunity),
    recent: summary.recent,
    activity: summary.activity,
  };
}
