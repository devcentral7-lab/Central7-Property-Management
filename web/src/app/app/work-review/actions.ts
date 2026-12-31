"use server";
import { revalidatePath } from "next/cache";
import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export async function reviewLegacyWork(form: FormData): Promise<{ ok: boolean; error?: string }> {
  try {
    const profile = await requireProfile();
    if (profile.role !== "Admin") return { ok: false, error: "Admin only" };
    const id = String(form.get("id") ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, error: "Invalid review" };
    const supabase = await createClient();
    const { error } = await supabase.rpc("review_legacy_work", {
      p_id: id, p_action: String(form.get("action") ?? ""),
      p_platforms: form.getAll("platform").map(String), p_note: String(form.get("note") ?? "").trim(),
    });
    if (error) return { ok: false, error: error.message };
    for (const route of ["/app/work-review", "/app/my-requests", "/app/admin-approvals", "/app/social-queue", "/app"])
      revalidatePath(route);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not save review" };
  }
}
