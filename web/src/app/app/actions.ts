"use server";

import { revalidatePath, updateTag } from "next/cache";
import { LOOKUP_CACHE_TAG } from "@/lib/lookup-cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireProfile } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { toResult, type ActionResult } from "@/lib/action-result";
import { loadFormOptions } from "@/lib/form-options";
import { FURNISHABLE_TYPES } from "@/lib/constants";
import { allowedListingOpportunity } from "@/lib/opportunity";
import { loadCities } from "@/lib/cities-server";
import { matchCities, stripCountryFromCity } from "@/lib/cities";
import { loadComplexOptions } from "@/lib/complexes-server";
import { parseMapsLink } from "@/lib/maps-link";
import { getOrCreatePropertyFolder, isDriveConfigured } from "@/lib/drive/photos";
import {
  extractPropertyFieldsWithGemini,
  isGeminiConfigured,
} from "@/lib/gemini/extract-property";
import { diffPropertyFields } from "@/lib/property-field-diff";
import { validateRequiredPropertyImage } from "@/lib/required-property-image";
import { parseApartmentBathrooms } from "@/lib/apartment-bathrooms";

export type ExtractPropertyResult =
  | { ok: true; fields: Record<string, string>; notes: string[]; configured: true }
  | { ok: false; error: string; configured: boolean };

export async function extractPropertyFromParagraph(
  paragraph: string,
): Promise<ExtractPropertyResult> {
  try {
    await requireProfile();
  } catch {
    return { ok: false, error: "Sign in required.", configured: isGeminiConfigured() };
  }

  if (!isGeminiConfigured()) {
    return {
      ok: false,
      configured: false,
      error:
        "Gemini is not configured yet. Add GEMINI_API_KEY to web/.env.local and restart the server — you can still fill the form manually.",
    };
  }

  try {
    const [options, cities, complexes] = await Promise.all([loadFormOptions(), loadCities(), loadComplexOptions()]);
    const { fields, notes } = await extractPropertyFieldsWithGemini(paragraph, options, false, { cities, complexes });
    return { ok: true, fields, notes, configured: true };
  } catch (e) {
    const message = e instanceof Error ? e.message : "Extraction failed.";
    return { ok: false, error: message, configured: true };
  }
}

export async function signOut() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) {
    await logAudit({
      category: "auth",
      action: "logout",
      summary: "Signed out",
      subjectType: "session",
      subjectLabel: user.email ?? user.id,
      details: { auth_user_id: user.id, email: user.email },
    });
  }
  await supabase.auth.signOut();
  redirect("/login");
}

function num(v: FormDataEntryValue | null): number | null {
  const s = String(v ?? "").trim();
  if (!s) return null;
  const n = Number(s.replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

function str(v: FormDataEntryValue | null): string {
  return String(v ?? "").trim();
}

async function buildPropertyPayload(formData: FormData, originalOpportunity?: string) {
  const [options, cities] = await Promise.all([loadFormOptions(), loadCities()]);
  const propertyType = str(formData.get("property_type"));
  const opportunityType = str(formData.get("opportunity_type"));
  const contactType = str(formData.get("contact_type"));
  const contactName = str(formData.get("contact_name"));
  const contact1 = str(formData.get("contact_phone_1"));
  const typedCity = stripCountryFromCity(str(formData.get("city")));
  const city = typedCity && (matchCities([typedCity], cities)[0] ?? typedCity);

  if (!contactName || !contact1 || !opportunityType || !propertyType || !city || !contactType) {
    throw new Error("Contact type, contact name, phone, opportunity, type, and city are required.");
  }
  if (!options.contactTypes.includes(contactType)) {
    throw new Error("Invalid contact type");
  }
  if (!allowedListingOpportunity(opportunityType, originalOpportunity)) {
    throw new Error("Invalid opportunity type");
  }
  if (!options.propertyTypes.includes(propertyType)) {
    throw new Error("Invalid property type");
  }

  const amenitiesRaw = str(formData.get("amenities"));
  const amenitiesFromBoxes = formData
    .getAll("amenity")
    .map((v) => String(v).trim())
    .filter((a) => a && options.amenities.includes(a));
  const amenities = [
    ...new Set([
      ...amenitiesFromBoxes,
      ...amenitiesRaw
        .split(",")
        .map((a) => a.trim())
        .filter(Boolean),
    ]),
  ];

  const type_attributes: Record<string, unknown> = {};
  let bathrooms = num(formData.get("bathrooms"));
  if (propertyType === "Apartment") {
    const counts = parseApartmentBathrooms(formData.get("common_bathrooms"), formData.get("attached_bathrooms"), bathrooms);
    bathrooms = counts.total;
    if (counts.common !== null) type_attributes.common_bathrooms = counts.common;
    if (counts.attached !== null) type_attributes.attached_bathrooms = counts.attached;
  }
  const partnerRefNo = contactType === "Partner" ? str(formData.get("agent_ref_no")).slice(0, 50) : "";
  if (partnerRefNo) type_attributes.agent_ref_no = partnerRefNo;
  if (propertyType === "Land" || propertyType === "Commercial Property") {
    type_attributes.suitable_for = str(formData.get("suitable_for")) || null;
  }

  let floor_area_sqft = num(formData.get("floor_area_sqft"));
  if (propertyType === "Commercial Property") {
    const builtUp = num(formData.get("built_up_area"));
    type_attributes.built_up_area = builtUp;
    // Legacy used built-up as the commercial floor-area value.
    if (builtUp != null) floor_area_sqft = builtUp;
  }

  let contact_type: string | null = str(formData.get("contact_type")) || null;
  if (contact_type && !options.contactTypes.includes(contact_type)) {
    contact_type = null;
  }

  let furnished: string | null = str(formData.get("furnished")) || null;
  if (furnished && (!options.furnished.includes(furnished) || !FURNISHABLE_TYPES.includes(propertyType))) {
    furnished = null;
  }

  const price_total = num(formData.get("price_total"));
  const price_per_perch = num(formData.get("price_per_perch"));
  const price_per_sqft = num(formData.get("price_per_sqft"));
  if (price_total == null && price_per_perch == null && price_per_sqft == null) {
    throw new Error("Enter at least one price: Price, Price per Perch or Price per Sqft.");
  }

  let currency = str(formData.get("currency")) || "LKR";
  if (!options.currencies.includes(currency)) {
    currency = options.currencies[0] || "LKR";
  }

  let status = str(formData.get("status")) || "Active";
  if (!options.statuses.includes(status)) {
    status = options.statuses.includes("Active")
      ? "Active"
      : options.statuses[0] || "Active";
  }

  const complexId = str(formData.get("apartment_complex_id"));
  const contactAgentId = contactType === "Partner" ? str(formData.get("contact_agent_id")) : "";
  if (contactAgentId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(contactAgentId)) throw new Error("Select a valid agent.");
  const mapsLink = parseMapsLink(str(formData.get("location_url")));
  if (!mapsLink.ok) throw new Error(mapsLink.error);

  return {
    row: {
      contact_type,
      contact_name: contactName,
      contact_agent_id: contactAgentId || null,
      contact_phone_1: contact1,
      contact_phone_2: str(formData.get("contact_phone_2")) || null,
      contact_email: str(formData.get("contact_email")) || null,
      opportunity_type: opportunityType,
      property_type: propertyType,
      purpose: str(formData.get("purpose")) || null,
      property_subtype: str(formData.get("property_subtype")) || null,
      address: str(formData.get("address")) || null,
      city,
      location_url: mapsLink.url,
      land_size_perch: num(formData.get("land_size_perch")),
      floor_area_sqft,
      bedrooms: num(formData.get("bedrooms")),
      bathrooms,
      number_of_floors: num(formData.get("number_of_floors")),
      parking_spaces: num(formData.get("parking_spaces")),
      age_years: num(formData.get("age_years")),
      apartment_complex_id: complexId || null,
      apartment_floor: str(formData.get("apartment_floor")) || null,
      view: str(formData.get("view")) || null,
      currency,
      price_per_perch,
      price_per_sqft,
      price_total,
      budget: num(formData.get("budget")),
      furnished,
      status,
      do_not_publish: formData.get("do_not_publish") === "on",
      amenities,
      comments: str(formData.get("comments")) || null,
      internal_comments: str(formData.get("internal_comments")) || null,
      type_attributes,
    },
    platforms: options.platforms.filter(
      (p) => formData.get(`platform_${p}`) === "on",
    ),
  };
}

export async function createProperty(formData: FormData): Promise<ActionResult> {
  const result = await toResult(() => saveProperty(formData));
  if (!result.ok) return result;
  redirect("/app/my-properties");
}

export async function createPropertyForImageUpload(
  formData: FormData,
): Promise<ActionResult<{ id: string; ref_no: string }>> {
  return toResult(async () => {
    await requireProfile();
    if (!isDriveConfigured()) {
      throw new Error("Image uploads are not configured. Please contact an administrator.");
    }
    return saveProperty(formData);
  });
}

/** Save once with a validated required image; upload retries reuse the resulting ref. */
export async function createPropertyForAttachmentUpload(formData: FormData): Promise<ActionResult<{ id: string; ref_no: string }>> {
  return toResult(() => saveProperty(formData));
}

async function saveProperty(formData: FormData) {
  const profile = await requireProfile();
  await validateRequiredPropertyImage(formData);
  if (!isDriveConfigured()) throw new Error("Image uploads are not configured. Please contact an administrator.");
  const assignedUserId = str(formData.get("assigned_user_id"));
  if (assignedUserId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(assignedUserId)) {
    throw new Error("Select a valid assigned user.");
  }
  const supabase = await createClient();
  const { row, platforms } = await buildPropertyPayload(formData);

  if (!row.do_not_publish && platforms.length === 0) {
    throw new Error("Select at least one platform, or mark Do Not Publish.");
  }

  // Ref numbers are max+1, so two simultaneous saves can pick the same one;
  // the unique constraint rejects the loser and we retry with the next number.
  let property: { id: string; ref_no: string } | null = null;
  for (let attempt = 0; attempt < 5 && !property; attempt++) {
    const { data: refRow, error: refErr } = await supabase.rpc("next_property_ref");
    if (refErr) throw refErr;
    const ref = Array.isArray(refRow) ? refRow[0] : refRow;

    const { data, error } = await supabase
      .from("properties")
      .insert({
        ...row,
        ref_no: ref?.ref_no as string,
        ref_seq: ref?.ref_seq as number,
        created_by: profile.id,
        created_by_name: profile.display_name,
        // The database validates the recipient and sets assignment history metadata
        // in this same insert, so an invalid assignment cannot leave a saved property.
        assigned_user_id: assignedUserId || null,
      })
      .select("id, ref_no")
      .single();
    if (error) {
      if (error.code === "23505" && /ref_(no|seq)/.test(error.message)) continue;
      throw error;
    }
    property = data;
  }
  if (!property) {
    throw new Error("Could not assign a reference number. Please try again.");
  }
  updateTag(LOOKUP_CACHE_TAG);

  if (!row.do_not_publish) {
    const { error: eventErr } = await supabase.from("property_status_events").insert({
      property_id: property.id,
      ref_no: property.ref_no,
      actor_id: profile.id,
      actor_name: profile.display_name,
      action: "Publish",
      comment: "",
      requested_platforms: platforms,
    });
    if (eventErr) console.error("saveProperty status event", eventErr.message);

    if (platforms.length > 0) {
      // Only Admin may write the queue under RLS; any staff member may list a property.
      const { error: queueErr } = await createAdminClient().from("social_media_queue").upsert(
        {
          property_id: property.id,
          ref_no: property.ref_no,
          approved_action: "Publish",
          approved_by: null,
          approved_at: null,
          requested_platforms: platforms,
          platform_dates: {},
          completed_at: null,
        },
        { onConflict: "ref_no" },
      );
      if (queueErr) throw queueErr;
    }
  }

  // Always create the Drive folder on add, even when no files are attached yet.
  if (isDriveConfigured()) {
    try {
      await getOrCreatePropertyFolder(property.ref_no);
    } catch (e) {
      console.error(
        "saveProperty drive folder",
        e instanceof Error ? e.message : e,
      );
    }
  }

  await logAudit({
    category: "property",
    action: "create",
    actorName: profile.display_name,
    actorKind: "staff",
    subjectType: "property",
    subjectId: property.id,
    subjectLabel: property.ref_no,
    summary: `Created listing ${property.ref_no} (${row.property_type} · ${row.city})`,
    details: {
      property_type: row.property_type,
      opportunity_type: row.opportunity_type,
      city: row.city,
      status: row.status,
      do_not_publish: row.do_not_publish,
      platforms,
      assigned_user_id: assignedUserId || null,
    },
  });

  revalidatePath("/app/properties");
  revalidatePath("/app/my-properties");
  revalidatePath("/app");
  revalidatePath("/app/activity");
  revalidatePath("/app/social-queue");
  return property;
}

export async function updateProperty(formData: FormData): Promise<ActionResult> {
  return toResult(() => editProperty(formData));
}

async function editProperty(formData: FormData) {
  const profile = await requireProfile();
  if (profile.role !== "Admin") {
    throw new Error("Only Admins can edit listings. Use Change Request → Data Change to request a change.");
  }
  const supabase = await createClient();
  const refNo = str(formData.get("ref_no")).toUpperCase();
  if (!refNo) throw new Error("Missing ref");

  const { data: existing, error: findErr } = await supabase
    .from("properties")
    .select("*")
    .eq("ref_no", refNo)
    .single();
  if (findErr || !existing) throw findErr ?? new Error("Property not found");

  const { row, platforms } = await buildPropertyPayload(formData, existing.opportunity_type);
  if (!row.do_not_publish && platforms.length === 0) {
    throw new Error("Select at least one platform, or mark Do Not Publish.");
  }

  const fieldChanges = diffPropertyFields(
    existing as Record<string, unknown>,
    row as Record<string, unknown>,
  );

  const { error } = await supabase
    .from("properties")
    .update(row)
    .eq("id", existing.id);
  if (error) throw error;

  const wasDoNotPublish = Boolean(existing.do_not_publish);
  updateTag(LOOKUP_CACHE_TAG);
  const nowDoNotPublish = Boolean(row.do_not_publish);
  const publishToggledOn = wasDoNotPublish && !nowDoNotPublish;
  const publishToggledOff = !wasDoNotPublish && nowDoNotPublish;
  const service = createAdminClient();

  if (publishToggledOn) {
    const { error: eventErr } = await supabase.from("property_status_events").insert({
      property_id: existing.id,
      ref_no: existing.ref_no,
      actor_id: profile.id,
      actor_name: profile.display_name,
      action: "Publish",
      comment: "Do Not Publish turned off",
      requested_platforms: platforms,
    });
    if (eventErr) console.error("editProperty status event", eventErr.message);

    const { error: queueErr } = await service.from("social_media_queue").upsert(
      {
        property_id: existing.id,
        ref_no: existing.ref_no,
        approved_action: "Publish",
        approved_by: null,
        approved_at: null,
        requested_platforms: platforms,
        platform_dates: {},
        completed_at: null,
      },
      { onConflict: "ref_no" },
    );
    if (queueErr) throw queueErr;
  } else if (publishToggledOff) {
    let takeDownPlatforms = platforms;
    if (!takeDownPlatforms.length) {
      const { data: queueRow } = await service
        .from("social_media_queue")
        .select("requested_platforms")
        .eq("ref_no", existing.ref_no)
        .maybeSingle();
      takeDownPlatforms = (queueRow?.requested_platforms ?? []) as string[];
    }
    if (!takeDownPlatforms.length) {
      const { data: lastRequest } = await supabase
        .from("property_status_events")
        .select("requested_platforms")
        .eq("ref_no", existing.ref_no)
        .neq("requested_platforms", "{}")
        .order("occurred_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      takeDownPlatforms = (lastRequest?.requested_platforms ?? []) as string[];
    }

    if (takeDownPlatforms.length) {
      const { error: eventErr } = await supabase.from("property_status_events").insert({
        property_id: existing.id,
        ref_no: existing.ref_no,
        actor_id: profile.id,
        actor_name: profile.display_name,
        action: "Do Not Publish",
        comment: "Do Not Publish turned on",
        requested_platforms: takeDownPlatforms,
      });
      if (eventErr) console.error("editProperty status event", eventErr.message);

      const { error: queueErr } = await service.from("social_media_queue").upsert(
        {
          property_id: existing.id,
          ref_no: existing.ref_no,
          approved_action: "Do Not Publish",
          approved_by: null,
          approved_at: null,
          requested_platforms: takeDownPlatforms,
          platform_dates: {},
          completed_at: null,
        },
        { onConflict: "ref_no" },
      );
      if (queueErr) throw queueErr;
    }
  }

  await logAudit({
    category: "property",
    action: "update",
    actorName: profile.display_name,
    actorKind: "staff",
    subjectType: "property",
    subjectId: existing.id,
    subjectLabel: refNo,
    summary: `Updated listing ${refNo}`,
    details: {
      property_type: row.property_type,
      status: row.status,
      city: row.city,
      do_not_publish: row.do_not_publish,
      previous_do_not_publish: wasDoNotPublish,
      platforms,
      queued:
        publishToggledOn ? "Publish" : publishToggledOff ? "Do Not Publish" : null,
      changes: fieldChanges,
    },
  });

  revalidatePath(`/app/properties/${refNo}`);
  revalidatePath("/app/properties");
  revalidatePath("/app/activity");
  revalidatePath("/app/social-queue");
  revalidatePath("/app/admin-approvals");
}

export async function updatePropertyStatus(formData: FormData): Promise<ActionResult> {
  return toResult(() => changePropertyStatus(formData));
}

async function changePropertyStatus(formData: FormData) {
  const profile = await requireProfile();
  const supabase = await createClient();
  const options = await loadFormOptions();
  const refNo = str(formData.get("ref_no")).toUpperCase();
  const action = str(formData.get("action"));
  const comment = str(formData.get("comment"));

  if (!options.statusChangeOptions.includes(action)) {
    throw new Error("Invalid status action");
  }
  if (action === "Data Change" && !comment) {
    throw new Error("Describe what needs to change.");
  }
  const chosenPlatforms = new Set(formData.getAll("platforms").map((v) => str(v)));
  const republishPlatforms = options.platforms.filter((p) => chosenPlatforms.has(p));
  if (action === "Republish" && !republishPlatforms.length) {
    throw new Error("Select at least one social media platform for Republish.");
  }

  const { data: property, error } = await supabase
    .from("properties")
    .select("id, ref_no, status, created_by, created_by_name")
    .eq("ref_no", refNo)
    .single();
  if (error || !property) throw error ?? new Error("Property not found");

  const isOwner =
    property.created_by === profile.id ||
    (!property.created_by &&
      property.created_by_name === profile.display_name);
  if (profile.role !== "Admin" && !isOwner) {
    throw new Error("Only owner or Admin can change status");
  }

  let nextStatus = property.status as string;
  if (action === "Data Change") {
    // no status change
  } else if (["Publish", "Republish", "New Ad Published"].includes(action)) {
    nextStatus = options.statuses.includes("Active")
      ? "Active"
      : property.status;
  } else if (options.statuses.includes(action)) {
    nextStatus = action;
  }

  // RLS lets only Admin edit listings and the queue; owners were checked above.
  const service = createAdminClient();

  if (nextStatus !== property.status) {
    const { error: upErr } = await service
      .from("properties")
      .update({ status: nextStatus })
      .eq("id", property.id);
    if (upErr) throw upErr;
  }

  const { data: requestEvent, error: eventErr } = await supabase.from("property_status_events").insert({
    property_id: property.id,
    ref_no: property.ref_no,
    actor_id: profile.id,
    actor_name: profile.display_name,
    action,
    comment,
    requested_platforms: action === "Republish" ? republishPlatforms : [],
  }).select("id").single();
  if (eventErr) throw eventErr;
  if (!requestEvent) throw new Error("Could not record the change request");

  await logAudit({
    category: "property",
    action: `status:${action}`,
    actorName: profile.display_name,
    actorKind: "staff",
    subjectType: "property",
    subjectId: property.id,
    subjectLabel: property.ref_no,
    summary: `${action} on ${property.ref_no}`,
    details: {
      previous_status: property.status,
      next_status: nextStatus,
      comment: comment || null,
      platforms: action === "Republish" ? republishPlatforms : undefined,
    },
  });

  if (["Drop", "Lost", "Hold", "Closed"].includes(action)) {
    const { data: existing } = await service
      .from("social_media_queue")
      .select("requested_platforms")
      .eq("ref_no", property.ref_no)
      .maybeSingle();
    let platforms = (existing?.requested_platforms ?? []) as string[];
    if (!platforms.length) {
      const { data: lastRequest } = await supabase
        .from("property_status_events")
        .select("requested_platforms")
        .eq("ref_no", property.ref_no)
        .neq("requested_platforms", "{}")
        .order("occurred_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      platforms = (lastRequest?.requested_platforms ?? []) as string[];
    }
    // Never posted anywhere: nothing to take down.
    if (platforms.length) {
      const directToSocial = ["Drop", "Lost", "Closed"].includes(action);
      const { error: queueErr } = await service.from("social_media_queue").upsert(
        {
          property_id: property.id,
          ref_no: property.ref_no,
          approved_action: action,
          source_request_id: requestEvent.id,
          approved_by: directToSocial ? "System (automatic routing)" : null,
          approved_at: directToSocial ? new Date().toISOString() : null,
          requested_platforms: platforms,
          platform_dates: {},
          completed_at: null,
        },
        { onConflict: "ref_no" },
      );
      if (queueErr) throw queueErr;
    } else {
      const { error: taskError } = await service.from("change_request_tasks").update({
        status: "completed", completed_at: new Date().toISOString(),
        status_note: "Property status updated; no social media work required", updated_at: new Date().toISOString(), updated_by_name: profile.display_name,
      }).eq("request_event_id", requestEvent.id);
      if (taskError) throw taskError;
    }
  } else if (action === "Republish") {
    const { error: queueErr } = await service.from("social_media_queue").upsert(
      {
        property_id: property.id,
        ref_no: property.ref_no,
        approved_action: "Republish",
        source_request_id: requestEvent.id,
        approved_by: null,
        approved_at: null,
        requested_platforms: republishPlatforms,
        platform_dates: {},
        completed_at: null,
      },
      { onConflict: "ref_no" },
    );
    if (queueErr) throw queueErr;
  } else if (action !== "Data Change") {
    const { error: taskError } = await service.from("change_request_tasks").update({
      status: "completed", completed_at: new Date().toISOString(),
      status_note: "Property status updated", updated_at: new Date().toISOString(), updated_by_name: profile.display_name,
    }).eq("request_event_id", requestEvent.id);
    if (taskError) throw taskError;
  }

  revalidatePath(`/app/properties/${refNo}`);
  revalidatePath("/app/activity");
  revalidatePath("/app/social-queue");
  revalidatePath("/app/admin-approvals");
  revalidatePath("/app/my-requests");
  revalidatePath("/app");
}
