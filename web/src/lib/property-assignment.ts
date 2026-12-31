import type { Profile } from "@/lib/types";

export type AssignmentUser = { id: string; name: string; phone: string | null };
export type PropertyAssignment = { userId: string | null; version: number; users: AssignmentUser[] };
export type StaffContact = { name: string; phone: string | null };

export function canAssignProperty(profile: Profile, property: Record<string, unknown>) {
  return profile.active && ["Admin", "User"].includes(profile.role) && (
    profile.role === "Admin" || property.created_by === profile.id || property.assigned_user_id === profile.id
    || (!property.created_by && property.created_by_name === profile.display_name)
  );
}

export function validStaffPhone(phone: string | null | undefined) {
  return Boolean(phone && /^[+0-9 ()-]+$/.test(phone) && phone.replace(/\D/g, "").length >= 7 && phone.replace(/\D/g, "").length <= 15);
}
