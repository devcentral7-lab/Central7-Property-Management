import {
  LEGACY_CITIES,
  cleanCityName,
  citySpellingKey,
  isBlockedCityName,
  sortCities,
} from "@/lib/cities";
import { requireProfile } from "@/lib/auth";
import { loadLookupSnapshot } from "@/lib/lookup-cache";

/**
 * Curated cities plus distinct names already on properties.
 * Used as the "known" half of hybrid City suggestions (before Google Places).
 */
export async function loadCities(): Promise<string[]> {
  await requireProfile();
  let curated: readonly unknown[];
  let used: string[];
  try {
    const data = await loadLookupSnapshot();
    curated = Array.isArray(data.curated_cities) ? data.curated_cities : LEGACY_CITIES;
    used = data.used_cities;
  } catch {
    console.error("loadCities: shared lookup unavailable");
    return [...LEGACY_CITIES];
  }
  const byKey = new Map<string, string>();
  for (const value of [...curated, ...used]) {
    const name = cleanCityName(String(value ?? ""));
    if (!name || isBlockedCityName(name)) continue;
    const key = citySpellingKey(name);
    if (key && !byKey.has(key)) byKey.set(key, name);
  }
  return sortCities([...byKey.values()]);
}
