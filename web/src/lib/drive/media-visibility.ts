import { createAdminClient } from "@/lib/supabase/admin";

/** Confirmed exclusions are local to this application; shared Drive files stay intact. */
export async function hiddenMediaIds(refNo: string): Promise<Set<string>> {
  const { data, error } = await createAdminClient().rpc("property_hidden_media", { p_ref: refNo.toUpperCase() });
  if (error) throw new Error("Could not verify photo visibility");
  return new Set((data ?? []) as string[]);
}
