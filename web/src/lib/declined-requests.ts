import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export type DeclinedRequest = {
  id: string;
  ref_no: string;
  request_action: string;
  reason: string | null;
  declined_by_name: string;
  occurred_at: string;
};

export async function loadMyDeclinedRequests(): Promise<{ requests: DeclinedRequest[]; total: number }> {
  const profile = await requireProfile();
  const supabase = await createClient();
  const { data, count, error } = await supabase
    .from("declined_requests")
    .select("id, ref_no, request_action, reason, declined_by_name, occurred_at", { count: "exact" })
    .eq("recipient_id", profile.id)
    .order("occurred_at", { ascending: false })
    .limit(8);
  if (error) throw new Error("Could not load your declined requests. Please refresh to try again.");
  return { requests: (data ?? []) as DeclinedRequest[], total: count ?? 0 };
}
