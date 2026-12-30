import { canAccessSocialQueue, requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { queueFilters, type QueueFilters, type SocialQueuePageData } from "@/lib/social-queue-shared";

export async function loadSocialQueue(filters: QueueFilters): Promise<SocialQueuePageData> {
  const profile = await requireProfile({ allowSocialManager: true });
  if (!(await canAccessSocialQueue(profile))) throw new Error("You don't have access to the social media queue");
  const safe = queueFilters({ ...filters, page: String(filters.page) });
  if (safe.from && safe.to && safe.from > safe.to) throw new Error("Date from must be before date to");
  const client = await createClient();
  const { data, error } = await client.rpc("social_queue_page", { p_tab: safe.tab, p_query: safe.q, p_page: safe.page, p_from: safe.from || null, p_to: safe.to || null, p_kind: safe.kind });
  if (error) throw new Error(error.message || "Could not load the social media queue");
  return data as SocialQueuePageData;
}
