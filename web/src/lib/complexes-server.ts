import type { NamedOption } from "@/lib/listing-match";
import { requireProfile } from "@/lib/auth";
import { loadLookupSnapshot } from "@/lib/lookup-cache";

export async function loadComplexOptions(): Promise<NamedOption[]> {
  await requireProfile();
  try {
    return (await loadLookupSnapshot()).complexes as NamedOption[];
  } catch {
    console.error("loadComplexOptions: shared lookup unavailable");
    return [];
  }
}
