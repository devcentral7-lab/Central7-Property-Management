import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { REQUEST_TASK_STATUSES, type RequestTask, type RequestTaskStatus } from "@/lib/request-task-shared";

export async function loadMyRequestTasks({ page = 1, status = "", q = "", limit = 25 } = {}) {
  const profile = await requireProfile();
  const supabase = await createClient();
  const selectedStatus = REQUEST_TASK_STATUSES.includes(status as RequestTaskStatus) ? status as RequestTaskStatus : "";
  const size = Math.max(1, Math.min(25, limit));
  const currentPage = Math.max(1, Math.min(10000, Math.floor(page)));
  let query = supabase.from("change_request_tasks")
    .select("id, ref_no, request_action, request_notes, status, status_note, platforms, platforms_done, started_at, started_by_name, updated_by_name, completed_at, created_at, updated_at", { count: "exact" })
    .eq("requester_id", profile.id);
  if (selectedStatus) query = query.eq("status", selectedStatus);
  const term = q.slice(0, 100).replace(/[%_,()"\\]/g, " ").trim();
  if (term) query = query.or(["ref_no", "request_action", "request_notes"].map((column) => `${column}.ilike.%${term}%`).join(","));
  const [result, counts] = await Promise.all([
    query.order("created_at", { ascending: false }).order("id", { ascending: false }).range((currentPage - 1) * size, currentPage * size - 1),
    supabase.rpc("my_request_task_counts"),
  ]);
  if (result.error || counts.error) throw new Error("Could not load your request tasks. Please refresh to try again.");
  const totals = (counts.data ?? {}) as Record<string, number>;
  return { tasks: (result.data ?? []) as RequestTask[], total: result.count ?? 0, counts: Object.fromEntries(REQUEST_TASK_STATUSES.map((key) => [key, Number(totals[key] ?? 0)])) as Record<RequestTaskStatus, number>, status: selectedStatus, page: currentPage };
}
