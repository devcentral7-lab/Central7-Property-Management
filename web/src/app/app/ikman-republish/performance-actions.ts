"use server";

import { revalidatePath } from "next/cache";
import { requireProfile } from "@/lib/auth";
import { toResult } from "@/lib/action-result";
import { createClient } from "@/lib/supabase/server";
import { validateIkmanPerformance, type IkmanAdPerformance, type IkmanPerformanceInput } from "@/lib/ikman-performance";

async function adminClient() {
  const profile = await requireProfile();
  if (profile.role !== "Admin") throw new Error("Admin only");
  return createClient();
}

export async function loadIkmanPerformance(refs: string[]): Promise<IkmanAdPerformance[]> {
  if (!refs.length) return [];
  const supabase = await adminClient();
  const unique = [...new Set(refs)];
  const rows: IkmanAdPerformance[] = [];
  for (let index = 0; index < unique.length; index += 50) {
    const { data, error } = await supabase.rpc("ikman_ad_performance_for_refs", { p_refs: unique.slice(index, index + 50) });
    if (error) throw new Error(error.message || "Could not load Ikman ad figures.");
    rows.push(...(data as IkmanAdPerformance[]));
  }
  return rows;
}

export async function loadIkmanPerformancePage({ q = "", status = "", page = 1 }: { q?: string; status?: string; page?: number }) {
  const supabase = await adminClient();
  const { data, error } = await supabase.rpc("ikman_ad_performance_page", { p_query: q.trim().slice(0, 100), p_status: status, p_page: Math.max(1, page) });
  if (error) throw new Error(error.message || "Could not load Ikman ad history.");
  return data as { rows: IkmanAdPerformance[]; total: number; page: number };
}

export async function saveIkmanPerformance(refNo: string, input: IkmanPerformanceInput) {
  return toResult(async () => {
    const supabase = await adminClient();
    const { data, error } = await supabase.rpc("save_ikman_ad_performance", { p_ref_no: refNo, ...validateIkmanPerformance(input) });
    if (error) throw new Error(error.message || "Could not save Ikman ad figures.");
    revalidatePath("/app/ikman-republish");
    revalidatePath("/app/admin-approvals");
    return data as IkmanAdPerformance;
  });
}
