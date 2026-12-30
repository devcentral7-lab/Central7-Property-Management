import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { myRequestsTab, myRequestStatuses, type MyRequestEntry, type MyRequestsTab } from "@/lib/my-requests-shared";

export async function loadMyRequests({ tab = "all", status = "", q = "", page = 1 } = {}) {
  await requireProfile();
  const selectedTab = myRequestsTab(tab);
  const selectedStatus = myRequestStatuses(selectedTab).some(option => option.value === status) ? status : "";
  const currentPage = Number.isFinite(page) ? Math.max(1, Math.min(10000, Math.floor(page))) : 1;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("my_requests_page", {
    p_tab: selectedTab, p_status: selectedStatus, p_query: q.trim().slice(0, 100), p_page: currentPage,
  });
  if (error || !data) throw new Error("Could not load your requests. Please refresh to try again.");
  const result = data as { rows: MyRequestEntry[]; total: number; page: number; counts: Record<string, number>; tabs: Record<MyRequestsTab, number> };
  return { ...result, tab: selectedTab, status: selectedStatus };
}
