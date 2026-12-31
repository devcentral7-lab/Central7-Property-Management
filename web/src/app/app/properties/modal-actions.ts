"use server";

import { requireProfile } from "@/lib/auth";
import { loadFormOptions, type FormOptions } from "@/lib/form-options";
import type { PropertyActivityEvent } from "@/lib/property-activity";
import { loadComplexOptions } from "@/lib/complexes-server";
import { buildPropertyDetails, type PropertyDetailsModel } from "@/lib/property-details";
import {
  isSocialOnlyViewer,
  propertyOnSocialQueue,
} from "@/lib/social-property-access";
import { loadSocialMediaStatus } from "@/lib/social-status";
import { createClient } from "@/lib/supabase/server";
import { propertyDocumentsConfigured } from "@/lib/property-document-storage";
import type { ComplexOption } from "@/app/app/properties/new/property-form";
import { canAssignProperty, type PropertyAssignment } from "@/lib/property-assignment";
import { loadAssignmentUsers, loadPropertyStaffContact } from "@/lib/property-assignment-server";

function s(v: unknown): string {
  if (v == null) return "";
  return String(v);
}

export type PropertyModalEvent = PropertyActivityEvent;

export type PropertyModalData = {
  refNo: string;
  headline: string;
  comments: string | null;
  internalComments: string | null;
  details: PropertyDetailsModel;
  events: PropertyModalEvent[];
  canEdit: boolean;
  canAssign: boolean;
  assignment: PropertyAssignment | null;
  editReady: boolean;
  canChangeStatus: boolean;
  canManagePhotos: boolean;
  canManageDocuments: boolean;
  documentsConfigured: boolean;
  /** Social Media Manager: no contact, activity, PDF, or edit tools. */
  restrictedView: boolean;
  statusChangeOptions: string[];
  lastPlatforms: string[];
  complexes: ComplexOption[];
  options: FormOptions;
  initialDoNotPublish: boolean;
  initialAmenities: string[];
  initialValues: Record<string, string>;
};

export type PropertyModalResult =
  | { ok: true; data: PropertyModalData }
  | { ok: false; error: string };

export async function getPropertyModalData(
  refNoRaw: string,
  includeEdit = false,
): Promise<PropertyModalResult> {
  try {
    const profile = await requireProfile();
    const refNo = decodeURIComponent(refNoRaw).toUpperCase();
    const supabase = await createClient();

    const { data: property, error } = await supabase
      .from("properties")
      .select("*")
      .eq("ref_no", refNo)
      .maybeSingle();

    if (error) return { ok: false, error: error.message };
    if (!property) return { ok: false, error: "Property not found" };

    const socialOnly = isSocialOnlyViewer(profile);
    if (socialOnly && !(await propertyOnSocialQueue(supabase, refNo))) {
      return { ok: false, error: "This listing is not on the social media queue." };
    }

    const isOwner =
      property.created_by === profile.id ||
      (!property.created_by &&
        property.created_by_name === profile.display_name);
    const isAdmin = profile.role === "Admin";
    const canEdit = isAdmin;
    const canAssign = !socialOnly && canAssignProperty(profile, property);

    const [{ data: lastEvent }, { data: complex }, options, social, complexes, staffContact, assignmentUsers] =
      await Promise.all([
        socialOnly ? Promise.resolve({ data: null }) : supabase.from("property_status_events").select("requested_platforms").eq("ref_no", refNo).neq("requested_platforms", "{}").is("archived_at", null).order("occurred_at", { ascending: false }).limit(1).maybeSingle(),
        property.apartment_complex_id
          ? supabase
              .from("apartment_complexes")
              .select("name, amenities")
              .eq("id", property.apartment_complex_id)
              .maybeSingle()
          : Promise.resolve({ data: null as { name: string; amenities: string[] | null } | null }),
        loadFormOptions(),
        loadSocialMediaStatus(refNo),
        includeEdit && isAdmin ? loadComplexOptions() : Promise.resolve([]),
        socialOnly ? Promise.resolve(null) : loadPropertyStaffContact(property),
        includeEdit && canAssign ? loadAssignmentUsers() : Promise.resolve([]),
      ]);

    const attrs = (property.type_attributes || {}) as Record<string, unknown>;
    const amenities = (property.amenities || []) as string[];
    const details = {
      ...buildPropertyDetails(property, {
        complexName: complex?.name ?? null,
        complexAmenities: complex?.amenities ?? [],
        hideContact: socialOnly,
        staffContact,
      }),
      social,
    };

    const known = new Set(options.amenities);
    const knownAmenities = amenities.filter((a) => known.has(a));
    const customAmenities = amenities.filter((a) => !known.has(a)).join(", ");

    return {
      ok: true,
      data: {
        refNo: property.ref_no,
        headline: `${property.property_type} · ${property.opportunity_type} · ${property.status}`,
        comments: property.comments,
        internalComments: socialOnly ? null : property.internal_comments,
        details,
        events: [],
        canEdit: canEdit && !socialOnly,
        canAssign,
        assignment: includeEdit && canAssign ? { userId: property.assigned_user_id ?? null, version: property.assignment_version ?? 0, users: assignmentUsers } : null,
        editReady: includeEdit && (isAdmin || canAssign) && !socialOnly,
        canChangeStatus: !socialOnly && (isAdmin || isOwner),
        canManagePhotos: !socialOnly && (isAdmin || isOwner),
        canManageDocuments: !socialOnly && (isAdmin || property.created_by === profile.id),
        documentsConfigured: propertyDocumentsConfigured(),
        restrictedView: socialOnly,
        statusChangeOptions: options.statusChangeOptions,
        lastPlatforms: (lastEvent?.requested_platforms ?? []) as string[],
        complexes: (complexes ?? []) as ComplexOption[],
        options,
        initialDoNotPublish: Boolean(property.do_not_publish),
        initialAmenities: knownAmenities,
        initialValues: includeEdit && isAdmin && !socialOnly ? {
          agent_ref_no: s(attrs.agent_ref_no),
          contact_type: socialOnly ? "" : s(property.contact_type),
          contact_name: socialOnly ? "" : s(property.contact_name),
          contact_phone_1: socialOnly ? "" : s(property.contact_phone_1),
          contact_phone_2: socialOnly ? "" : s(property.contact_phone_2),
          contact_email: socialOnly ? "" : s(property.contact_email),
          opportunity_type:
            s(property.opportunity_type) ||
            options.opportunityTypes[0] ||
            "Sell",
          property_type:
            s(property.property_type) || options.propertyTypes[0] || "House",
          property_subtype: s(property.property_subtype),
          city: s(property.city),
          address: s(property.address),
          purpose: s(property.purpose),
          land_size_perch: s(property.land_size_perch),
          floor_area_sqft: s(property.floor_area_sqft),
          bedrooms: s(property.bedrooms),
          bathrooms: s(property.bathrooms),
          common_bathrooms: s(attrs.common_bathrooms),
          attached_bathrooms: s(attrs.attached_bathrooms),
          number_of_floors: s(property.number_of_floors),
          parking_spaces: s(property.parking_spaces),
          age_years: s(property.age_years),
          apartment_complex_id: s(property.apartment_complex_id),
          apartment_floor: s(property.apartment_floor),
          view: s(property.view),
          location_url: s(property.location_url),
          suitable_for: s(attrs.suitable_for),
          built_up_area: s(attrs.built_up_area),
          currency: s(property.currency) || options.currencies[0] || "LKR",
          furnished: s(property.furnished),
          status: s(property.status) || "Active",
          price_per_perch: s(property.price_per_perch),
          price_per_sqft: s(property.price_per_sqft),
          price_total: s(property.price_total),
          budget: s(property.budget),
          amenities: customAmenities,
          comments: s(property.comments),
          internal_comments: s(property.internal_comments),
        } : {},
      },
    };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "Could not load property",
    };
  }
}
