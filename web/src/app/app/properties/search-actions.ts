"use server";

import { requireProfile } from "@/lib/auth";
import { loadCities } from "@/lib/cities-server";
import { loadComplexOptions } from "@/lib/complexes-server";
import { loadFormOptions } from "@/lib/form-options";
import {
  extractPropertyFieldsWithGemini,
  isGeminiConfigured,
} from "@/lib/gemini/extract-property";
import { paragraphFieldsToFilters, quickSearchFilters } from "@/lib/paragraph-search-filters";
import {
  extractPropertyRefNos,
  looksLikeRefList,
} from "@/lib/property-search-filters";
import type { SearchFilterValues } from "./property-search-form";
import { createClient } from "@/lib/supabase/server";

export type ParagraphSearchResult =
  | {
      ok: true;
      filters: Partial<SearchFilterValues>;
    }
  | { ok: false; error: string };

export type RefMatch = {
  ref_no: string;
  property_type: string | null;
  opportunity_type: string | null;
  city: string | null;
  status: string | null;
};

export async function searchRefNumbers(term: string): Promise<RefMatch[]> {
  await requireProfile();
  const q = term.trim().toUpperCase().replace(/[^A-Z0-9-]/g, "");
  if (!q) return [];

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("properties")
    .select("ref_no, property_type, opportunity_type, city, status")
    .ilike("ref_no", `%${q}%`)
    .order("created_at", { ascending: false })
    .limit(20);
  if (error) throw new Error(error.message);

  const rank = (ref: string) => {
    const r = ref.toUpperCase();
    if (r === q || r.replace(/^C7-?/, "") === q) return 0;
    if (r.startsWith(q) || r.replace(/^C7-?/, "").startsWith(q)) return 1;
    return 2;
  };
  return ((data ?? []) as RefMatch[])
    .sort((a, b) => rank(a.ref_no) - rank(b.ref_no))
    .slice(0, 8);
}

export async function searchPropertiesByParagraph(
  paragraph: string,
  includeAdvanced = false,
): Promise<ParagraphSearchResult> {
  try {
    await requireProfile();
  } catch {
    return { ok: false, error: "Sign in required." };
  }
  const text = paragraph.trim();
  const refs = extractPropertyRefNos(text);
  if (looksLikeRefList(text, refs)) {
    return {
      ok: true,
      filters: {
        refs: refs.join(","),
        // Exact ref lookup should not be limited to Active.
        status: "",
      },
    };
  }
  if (text.length < 12) {
    return { ok: false, error: "Paste a longer property description, or reference numbers such as 11354 or C7-11354." };
  }
  if (!isGeminiConfigured()) {
    return { ok: false, error: "Gemini API key is not configured." };
  }
  try {
    const [options, cities, complexes] = await Promise.all([loadFormOptions(), loadCities(), loadComplexOptions()]);
    const { fields } = await extractPropertyFieldsWithGemini(text, options, true, { cities, complexes });
    const extracted = paragraphFieldsToFilters(fields);
    const filters = includeAdvanced ? extracted : quickSearchFilters(extracted);
    if (!Object.keys(filters).length) {
      return { ok: false, error: "No filter details found. Include a city, property type, opportunity, furnishing, price, or paste reference numbers such as 11354 or C7-11354." };
    }
    return { ok: true, filters };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not parse description." };
  }
}
