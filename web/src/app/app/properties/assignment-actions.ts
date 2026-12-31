"use server";

import { revalidatePath } from "next/cache";
import { requireProfile } from "@/lib/auth";
import { toResult } from "@/lib/action-result";
import { createClient } from "@/lib/supabase/server";

export async function assignPropertyUser(refNo: string, userId: string | null, version: number) {
  return toResult(async () => {
    await requireProfile();
    if (!/^C7-\d+$/i.test(refNo) || (userId !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) || !Number.isSafeInteger(version) || version < 0) {
      throw new Error("Invalid property assignment");
    }
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("assign_property_user", { p_ref: refNo, p_user: userId, p_expected_version: version });
    if (error) throw error;
    revalidatePath(`/app/properties/${refNo}`);
    revalidatePath("/app/properties");
    revalidatePath("/app/my-properties");
    return data as { userId: string | null; version: number };
  });
}
