"use server";

import { requireProfile } from "@/lib/auth";
import { toResult } from "@/lib/action-result";
import { createClient } from "@/lib/supabase/server";
import type { PropertyAgentSuggestion } from "@/lib/property-agent";

export async function searchPropertyAgents(term: string) {
  return toResult(async () => {
    const profile = await requireProfile();
    if (profile.role !== "Admin" && profile.role !== "User") throw new Error("Not authorized");
    if (typeof term !== "string") throw new Error("Enter an agent name.");
    const query = term.trim().slice(0, 100);
    if (!query) return [] as PropertyAgentSuggestion[];
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("search_property_agents", { p_query: query });
    if (error) throw error;
    return (data ?? []) as PropertyAgentSuggestion[];
  });
}
