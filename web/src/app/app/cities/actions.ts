"use server";

import { revalidatePath, updateTag } from "next/cache";
import { LOOKUP_CACHE_TAG } from "@/lib/lookup-cache";
import { requireProfile } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import {
  CITIES_SETTING_KEY,
  cityKey,
  citySpellingKey,
  cleanCityName,
  isBlockedCityName,
  sortCities,
  stripCountryFromCity,
} from "@/lib/cities";
import { loadCities } from "@/lib/cities-server";
import { createClient } from "@/lib/supabase/server";

export type CityTypeCount = { name: string; count: number };

export type CityStatsRow = {
  name: string;
  inList: boolean;
  total: number;
  active: number;
  sell: number;
  rent: number;
  types: CityTypeCount[];
};

export type CityStats = {
  rows: CityStatsRow[];
  listCount: number;
  totalListings: number;
  noCity: number;
};

type Result = { ok: true } | { ok: false; error: string };

const MAX_NAME = 60;

async function requireAdmin() {
  const profile = await requireProfile();
  if (profile.role !== "Admin") throw new Error("Admin only");
  return profile;
}

async function saveCities(list: string[]) {
  const supabase = await createClient();
  const { error } = await supabase
    .from("app_settings")
    .upsert({ key: CITIES_SETTING_KEY, value: sortCities(list), updated_at: new Date().toISOString() });
  if (error) throw new Error(error.message);
  updateTag(LOOKUP_CACHE_TAG);
  revalidatePath("/app", "layout");
}

export async function addCity(raw: string): Promise<Result> {
  try {
    await requireAdmin();
    const name = cleanCityName(raw);
    if (!name) return { ok: false, error: "Enter a city name." };
    if (isBlockedCityName(name)) {
      return { ok: false, error: "Use a numbered Colombo city (Colombo 01–15)." };
    }
    if (name.length > MAX_NAME) return { ok: false, error: `City names can be at most ${MAX_NAME} characters.` };
    const cities = await loadCities();
    const existing = cities.find((c) => citySpellingKey(c) === citySpellingKey(name));
    if (existing) return { ok: false, error: `${existing} is already on the list.` };

    await saveCities([...cities, name]);
    await logAudit({
      category: "settings",
      action: "city_add",
      subjectType: "city",
      subjectId: name,
      subjectLabel: name,
      summary: `Added city ${name}`,
      details: { city_count: cities.length + 1 },
    });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed." };
  }
}

/**
 * Any staff member: if this city is not on the curated list yet (e.g. picked from
 * Google Places), add it. Idempotent — already-listed names succeed quietly.
 */
export async function ensureCity(raw: string): Promise<Result & { name?: string }> {
  try {
    await requireProfile();
    const name = stripCountryFromCity(raw);
    if (!name) return { ok: false, error: "Enter a city name." };
    if (isBlockedCityName(name)) {
      return { ok: false, error: "Use a numbered Colombo city (Colombo 01–15)." };
    }
    if (name.length > MAX_NAME) return { ok: false, error: `City names can be at most ${MAX_NAME} characters.` };
    const cities = await loadCities();
    const existing = cities.find((c) => citySpellingKey(c) === citySpellingKey(name));
    if (existing) return { ok: true, name: existing };

    await saveCities([...cities, name]);
    await logAudit({
      category: "settings",
      action: "city_add",
      subjectType: "city",
      subjectId: name,
      subjectLabel: name,
      summary: `Added city ${name} (from Places)`,
      details: { city_count: cities.length + 1, source: "places" },
    });
    return { ok: true, name };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed." };
  }
}

export async function removeCity(raw: string): Promise<Result> {
  try {
    await requireAdmin();
    const cities = await loadCities();
    const target = cities.find((c) => cityKey(c) === cityKey(raw));
    if (!target) return { ok: false, error: "That city is not on the list." };

    const rest = cities.filter((c) => c !== target);
    await saveCities(rest);
    await logAudit({
      category: "settings",
      action: "city_remove",
      subjectType: "city",
      subjectId: target,
      subjectLabel: target,
      summary: `Removed city ${target}`,
      details: { city_count: rest.length },
    });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed." };
  }
}

type Bucket = CityStatsRow & { typeCounts: Map<string, number> };

/** Listing counts per city. Cities on the list appear even with no listings; other city names are flagged. */
export async function loadCityStats(): Promise<CityStats> {
  await requireAdmin();
  const supabase = await createClient();
  const [cities, { data: grouped, error: statsError }] = await Promise.all([
    loadCities(), supabase.rpc("admin_city_counts"),
  ]);
  if (statsError) throw new Error(statsError.message);

  const buckets = new Map<string, Bucket>();
  const bucket = (name: string, inList: boolean) => {
    const key = cityKey(name);
    let b = buckets.get(key);
    if (!b) {
      b = { name, inList, total: 0, active: 0, sell: 0, rent: 0, types: [], typeCounts: new Map() };
      buckets.set(key, b);
    }
    return b;
  };
  for (const c of cities) bucket(c, true);

  let totalListings = 0;
  let noCity = 0;
  for (const p of (grouped ?? []) as { city: string | null; status: string; opportunity_type: string; property_type: string; count: number }[]) {
    const amount = Number(p.count);
    totalListings += amount;
    const city = cleanCityName(String(p.city ?? ""));
    if (!city) {
      noCity += amount;
      continue;
    }
    const b = bucket(city, false);
    b.total += amount;
    if (p.status === "Active") b.active += amount;
    if (p.opportunity_type === "Sell") b.sell += amount;
    else if (String(p.opportunity_type ?? "").startsWith("Rent")) b.rent += amount;
    const type = String(p.property_type ?? "").trim();
    if (type) b.typeCounts.set(type, (b.typeCounts.get(type) ?? 0) + amount);
  }

  const rows = [...buckets.values()].map(({ typeCounts, ...row }) => ({
    ...row,
    types: [...typeCounts.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count),
  }));
  rows.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));

  return { rows, listCount: cities.length, totalListings, noCity };
}
