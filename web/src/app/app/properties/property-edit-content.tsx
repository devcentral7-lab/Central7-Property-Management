import { notFound } from "next/navigation";
import { PropertyForm } from "@/app/app/properties/new/property-form";
import { requireProfile } from "@/lib/auth";
import { loadFormOptions } from "@/lib/form-options";
import { createClient } from "@/lib/supabase/server";
import { loadComplexOptions } from "@/lib/complexes-server";
import { canAssignProperty } from "@/lib/property-assignment";
import { loadAssignmentUsers } from "@/lib/property-assignment-server";
import { PropertyAssignmentEditor } from "./property-assignment-editor";

function s(v: unknown): string {
  if (v == null) return "";
  return String(v);
}

export async function PropertyEditContent({ refNoRaw }: { refNoRaw: string }) {
  const refNo = decodeURIComponent(refNoRaw).toUpperCase();
  const profile = await requireProfile();
  const supabase = await createClient();

  const { data: property, error } = await supabase
    .from("properties")
    .select("*")
    .eq("ref_no", refNo)
    .maybeSingle();

  if (error || !property) notFound();

  if (!canAssignProperty(profile, property)) notFound();
  const users = await loadAssignmentUsers();
  const assignment = { userId: property.assigned_user_id ?? null, version: property.assignment_version ?? 0, users };
  if (profile.role !== "Admin") return <div><h1 className="mb-4 font-display text-2xl font-semibold">Assign {property.ref_no}</h1><PropertyAssignmentEditor refNo={property.ref_no} assignment={assignment} /></div>;

  const [complexes, options, { data: lastPlatformEvent }, { data: queueRow }] =
    await Promise.all([
      loadComplexOptions(),
      loadFormOptions(),
      supabase
        .from("property_status_events")
        .select("requested_platforms")
        .eq("ref_no", refNo)
        .neq("requested_platforms", "{}")
        .order("occurred_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase
        .from("social_media_queue")
        .select("requested_platforms")
        .eq("ref_no", refNo)
        .maybeSingle(),
    ]);

  const attrs = (property.type_attributes || {}) as Record<string, unknown>;
  const amenities = (property.amenities || []) as string[];
  const known = new Set(options.amenities);
  const knownAmenities = amenities.filter((a) => known.has(a));
  const customAmenities = amenities.filter((a) => !known.has(a)).join(", ");
  const initialPlatforms = (
    (Array.isArray(queueRow?.requested_platforms) && queueRow.requested_platforms.length
      ? queueRow.requested_platforms
      : lastPlatformEvent?.requested_platforms) ?? []
  ).map(String);

  return (
    <div>
      <h1 className="font-display text-2xl font-semibold">
        Edit {property.ref_no}
      </h1>
      <div className="mt-4">
        <PropertyAssignmentEditor refNo={property.ref_no} assignment={assignment} />
        <PropertyForm
          mode="edit"
          refNo={property.ref_no}
          complexes={complexes ?? []}
          options={options}
          initialDoNotPublish={Boolean(property.do_not_publish)}
          initialPlatforms={initialPlatforms}
          initialAmenities={knownAmenities}
          initialValues={{
            agent_ref_no: s(attrs.agent_ref_no),
            contact_type: s(property.contact_type),
            contact_name: s(property.contact_name),
            contact_agent_id: s(property.contact_agent_id),
            contact_phone_1: s(property.contact_phone_1),
            contact_phone_2: s(property.contact_phone_2),
            contact_email: s(property.contact_email),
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
          }}
        />
      </div>
    </div>
  );
}
