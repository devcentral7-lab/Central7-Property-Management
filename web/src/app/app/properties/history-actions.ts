"use server";

import { requireProfile } from "@/lib/auth";
import { toResult } from "@/lib/action-result";
import { isSocialOnlyViewer } from "@/lib/social-property-access";
import { createClient } from "@/lib/supabase/server";
import { loadPropertyActivity } from "@/lib/property-activity";

export async function getPropertyHistory(refNo: string) {
  return toResult(async () => {
    const profile = await requireProfile();
    if (isSocialOnlyViewer(profile)) throw new Error("History is not available for this role");
    const supabase = await createClient();
    const { data, error } = await supabase.from("properties").select("id").eq("ref_no", refNo).maybeSingle();
    if (error || !data) throw new Error("Property not found");
    return loadPropertyActivity(refNo);
  });
}
