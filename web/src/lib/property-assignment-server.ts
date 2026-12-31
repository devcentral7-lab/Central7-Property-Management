import { createClient } from "@/lib/supabase/server";
import { validStaffPhone, type AssignmentUser, type StaffContact } from "@/lib/property-assignment";

export async function loadAssignmentUsers(): Promise<AssignmentUser[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("property_assignment_users");
  if (error) throw new Error(error.message);
  return data ?? [];
}

/** One resolver for the property detail and branded PDF; never use owner contact numbers. */
export async function loadPropertyStaffContact(property: Record<string, unknown>): Promise<StaffContact | null> {
  const id = property.assigned_user_id || property.created_by;
  if (!id && !property.created_by_name) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.from("profiles").select("display_name, mobile_number")
    .eq(id ? "id" : "display_name", id || property.created_by_name)
    .eq("active", true).in("role", ["Admin", "User"]).maybeSingle();
  if (error) throw new Error("Could not load the property's staff contact");
  if (!data) return null;
  return { name: data.display_name, phone: validStaffPhone(data.mobile_number) ? data.mobile_number : null };
}
