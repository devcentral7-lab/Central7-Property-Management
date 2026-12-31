import Link from "next/link";
import { notFound } from "next/navigation";
import { ActivityButton } from "@/app/app/properties/activity-button";
import { ExportPdfButton } from "@/app/app/properties/export-pdf-button";
import { UpdateStatusButton } from "@/app/app/properties/update-status-button";
import {
  NotesCards,
  PropertyDetailsView,
} from "@/app/app/properties/property-details-view";
import { requireProfile } from "@/lib/auth";
import { loadFormOptions } from "@/lib/form-options";
import { buildPropertyDetails } from "@/lib/property-details";
import {
  isSocialOnlyViewer,
  propertyOnSocialQueue,
} from "@/lib/social-property-access";
import { loadSocialMediaStatus } from "@/lib/social-status";
import { createClient } from "@/lib/supabase/server";
import { propertyDocumentsConfigured } from "@/lib/property-document-storage";
import { PropertyDocumentsPanel } from "./property-documents-panel";
import { canAssignProperty } from "@/lib/property-assignment";
import { loadPropertyStaffContact } from "@/lib/property-assignment-server";

export async function loadPropertyDetail(refNoRaw: string) {
  const refNo = decodeURIComponent(refNoRaw).toUpperCase();
  const profile = await requireProfile();
  const supabase = await createClient();

  const { data: property, error } = await supabase
    .from("properties")
    .select("*")
    .eq("ref_no", refNo)
    .maybeSingle();

  if (error || !property) notFound();

  const socialOnly = isSocialOnlyViewer(profile);
  if (socialOnly && !(await propertyOnSocialQueue(supabase, refNo))) {
    notFound();
  }

  const isOwner =
    property.created_by === profile.id ||
    (!property.created_by &&
      property.created_by_name === profile.display_name);
  const isAdmin = profile.role === "Admin";
  const canEdit = isAdmin && !socialOnly;
  const canAssign = !socialOnly && canAssignProperty(profile, property);

  const [{ data: lastEvent }, { data: complex }, options, social, staffContact] =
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
      socialOnly ? Promise.resolve(null) : loadPropertyStaffContact(property),
    ]);

  const details = {
    ...buildPropertyDetails(property, {
      complexName: complex?.name ?? null,
      complexAmenities: complex?.amenities ?? [],
      hideContact: socialOnly,
      staffContact,
    }),
    social,
  };

  return {
    property: socialOnly
      ? { ...property, internal_comments: null, contact_name: null, contact_phone_1: null, contact_phone_2: null, contact_email: null, contact_type: null, contact_agent_id: null }
      : property,
    lastPlatforms: (lastEvent?.requested_platforms ?? []) as string[],
    details,
    options,
    canEdit,
    canAssign,
    canChangeStatus: !socialOnly && (isAdmin || isOwner),
    canManageDocuments: !socialOnly && (isAdmin || property.created_by === profile.id),
    socialOnly,
  };
}

type DetailProps = {
  refNo: string;
};

export async function PropertyDetailContent({ refNo }: DetailProps) {
  const {
    property,
    lastPlatforms,
    details,
    options,
    canEdit,
    canAssign,
    canChangeStatus,
    canManageDocuments,
    socialOnly,
  } = await loadPropertyDetail(refNo);

  return (
    <PropertyDetailsView
      model={details}
      actions={
        <>
          {canChangeStatus ? (
            <UpdateStatusButton
              refNo={property.ref_no}
              options={options.statusChangeOptions}
              platforms={options.platforms}
              defaultPlatforms={
                lastPlatforms
              }
            />
          ) : null}
          {!socialOnly ? <ActivityButton key={property.ref_no} refNo={property.ref_no} /> : null}
          {!socialOnly ? <ExportPdfButton refNo={property.ref_no} /> : null}
          {canEdit || canAssign ? (
            <Link
              href={`/app/properties/${property.ref_no}/edit`}
              className="rounded-full border border-[var(--line)] px-4 py-2 text-sm font-semibold hover:bg-[var(--bg-accent)]"
            >
              {canEdit ? "Edit Listing" : "Assign a User"}
            </Link>
          ) : null}
        </>
      }
    >
      <NotesCards
        comments={property.comments}
        internalComments={socialOnly ? null : property.internal_comments}
      />
      {canManageDocuments ? <PropertyDocumentsPanel refNo={property.ref_no} configured={propertyDocumentsConfigured()} /> : null}
    </PropertyDetailsView>
  );
}
