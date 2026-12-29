"use server";

import { revalidatePath } from "next/cache";
import { canAccessSocialQueue, requireProfile } from "@/lib/auth";
import { toResult, type ActionResult } from "@/lib/action-result";
import { createClient } from "@/lib/supabase/server";

export type IkmanQueueItem = {
  id: string;
  ref_no: string;
  owner_note: string | null;
  admin_reviewed_at: string | null;
  admin_reviewed_by_name: string | null;
  admin_review_note: string | null;
  admin_completed_at: string | null;
  admin_completed_by_name: string | null;
  property_type: string | null;
  opportunity_type: string | null;
  city: string | null;
  listing_status: string | null;
};

export type IkmanQueuePage = {
  rows: IkmanQueueItem[];
  total: number;
  page: number;
  pendingCount: number;
  doneCount: number;
};

async function requireQueueOperator() {
  const profile = await requireProfile({ allowSocialManager: true });
  if (!(await canAccessSocialQueue(profile))) throw new Error("You don't have access to the social media queue.");
  return profile;
}

export async function loadIkmanSocialQueue(opts: { done?: boolean; q?: string; page?: number }): Promise<IkmanQueuePage> {
  await requireQueueOperator();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("ikman_social_queue", {
    p_done: Boolean(opts.done), p_query: opts.q?.slice(0, 100) || "", p_page: Math.max(1, opts.page || 1),
  });
  if (error) throw new Error(error.message || "Unable to load Ikman work. Check that database migration 0093 has been applied.");
  return data as IkmanQueuePage;
}

export async function markIkmanQueueRepublished(itemId: string): Promise<ActionResult> {
  return toResult(async () => {
    await requireQueueOperator();
    if (!itemId?.trim()) throw new Error("Missing Ikman request.");
    const supabase = await createClient();
    const { error } = await supabase.rpc("complete_ikman_requests", { p_item_ids: [itemId] });
    if (error) throw new Error(error.message || "Unable to complete this Ikman request. Please refresh and try again.");
    for (const path of ["/app/social-queue", "/app/ikman-republish", "/app/my-requests", "/app/admin-approvals", "/app"]) revalidatePath(path);
  });
}
