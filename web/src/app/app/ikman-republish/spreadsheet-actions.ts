"use server";

import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export type SpreadsheetHistoryRow = {
  id: string; ref_no: string; staff_name: string; decision: string | null; raw_decision: string;
  source_sheet: string; source_row: number; source_order: number; reference_state: string;
  matched_ref_no: string | null; issues: string[]; source_file: string; imported_at: string;
};
export type SpreadsheetHistoryPage = {
  rows: SpreadsheetHistoryRow[]; total: number; page: number; staff: string[];
  imports: { source_file: string; row_count: number; imported_at: string }[];
};

export async function loadIkmanSpreadsheetHistory(opts: { q: string; decision: string; staff: string; match: string; page: number }): Promise<SpreadsheetHistoryPage> {
  const profile = await requireProfile();
  if (profile.role !== "Admin") throw new Error("Admin only");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("ikman_spreadsheet_history_page", {
    p_query: opts.q.slice(0, 100), p_decision: opts.decision.slice(0, 40), p_staff: opts.staff.slice(0, 200),
    p_match: opts.match.slice(0, 40), p_page: Math.max(1, opts.page || 1),
  });
  if (error) throw new Error(error.message || "Unable to load spreadsheet history. Check that migration 0094 has been applied.");
  return data as SpreadsheetHistoryPage;
}
