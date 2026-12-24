import { unstable_cache } from "next/cache";
import { cache } from "react";
import { createAdminClient } from "@/lib/supabase/admin";

export const LOOKUP_CACHE_TAG = "property-lookups";
type LookupSnapshot = {
  curated_cities: unknown;
  used_cities: string[];
  form_lists: { key: string; value: unknown }[];
  complexes: { id: string; name: string; location: string | null }[];
  creators: string[];
  first_created_at: string | null;
};

// Only shared dropdown metadata belongs here. Never add sessions, contacts,
// document links, CRM records or permissions to this cross-request cache.
export const loadLookupSnapshot = cache(unstable_cache(async (): Promise<LookupSnapshot> => {
  const { data, error } = await createAdminClient().rpc("property_lookup_snapshot");
  if (error) throw new Error("Could not load property dropdowns");
  return data as LookupSnapshot;
}, ["property-lookups-v1", process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL ?? ""], { revalidate: 300, tags: [LOOKUP_CACHE_TAG] }));
