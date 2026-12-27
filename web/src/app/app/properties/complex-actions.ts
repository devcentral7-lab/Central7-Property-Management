"use server";

import { requireProfile } from "@/lib/auth";
import { toResult } from "@/lib/action-result";
import { createClient } from "@/lib/supabase/server";

/** Fetch only the selected complex's amenities, without contact/private fields. */
export async function getApartmentComplexAmenities(id: string) {
  return toResult(async () => {
    const profile = await requireProfile();
    if (profile.role === "Social Media Manager") throw new Error("Not authorized");
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      throw new Error("Choose a valid apartment complex.");
    }
    const supabase = await createClient();
    const { data, error } = await supabase.from("apartment_complexes").select("amenities").eq("id", id).maybeSingle();
    if (error) throw error;
    if (!data) throw new Error("Apartment complex not found.");
    return [...new Set((data.amenities ?? []).map((amenity: string) => amenity.trim()).filter(Boolean))] as string[];
  });
}
