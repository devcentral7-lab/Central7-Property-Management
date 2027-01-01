"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { unstable_isUnrecognizedActionError, useRouter } from "next/navigation";
import {
  createPropertyForAttachmentUpload,
  extractPropertyFromParagraph,
  updateProperty,
} from "@/app/app/actions";
import {
  ConfirmDialog,
  type ConfirmRequest,
} from "@/app/app/user-management/dialogs";
import { COMMERCIAL_SUBTYPES, FURNISHABLE_TYPES } from "@/lib/constants";
import { MoneyInput } from "@/components/money-input";
import { CitySelect } from "@/components/city-select";
import { SearchSelect } from "@/components/search-select";
import type { FormOptions } from "@/lib/form-options";
import { parseMapsLink } from "@/lib/maps-link";
import { PropertyImageAttachments } from "@/components/property-image-attachments";
import { uploadPropertyPhotosAction } from "@/app/app/properties/photo-actions";
import { PropertyDocumentAttachments } from "@/components/property-document-attachments";
import type { QueuedPropertyDocument } from "@/lib/property-documents";
import { uploadPropertyDocument } from "@/lib/upload-property-document";
import { isImageMime } from "@/lib/drive/constants";
import { getApartmentComplexAmenities } from "@/app/app/properties/complex-actions";
import { PropertyAgentSearch } from "./property-agent-search";
import type { PropertyAgentSuggestion } from "@/lib/property-agent";
import { LISTING_OPPORTUNITY_TYPES, opportunityChoiceLabel } from "@/lib/opportunity";
import { validStaffPhone, type AssignmentUser } from "@/lib/property-assignment";

export type ComplexOption = { id: string; name: string };

export type PropertyFormValues = Record<string, string>;

const EMPTY: PropertyFormValues = {
  agent_ref_no: "",
  contact_type: "",
  contact_name: "",
  contact_agent_id: "",
  contact_phone_1: "",
  contact_phone_2: "",
  contact_email: "",
  opportunity_type: "",
  property_type: "",
  property_subtype: "",
  city: "",
  address: "",
  purpose: "",
  land_size_perch: "",
  floor_area_sqft: "",
  bedrooms: "",
  bathrooms: "",
  common_bathrooms: "",
  attached_bathrooms: "",
  number_of_floors: "",
  parking_spaces: "",
  age_years: "",
  apartment_complex_id: "",
  apartment_floor: "",
  view: "",
  location_url: "",
  suitable_for: "",
  built_up_area: "",
  currency: "LKR",
  furnished: "",
  status: "Active",
  price_per_perch: "",
  price_per_sqft: "",
  price_total: "",
  budget: "",
  amenities: "",
  comments: "",
  internal_comments: "",
};

function splitList(value: string | undefined): string[] {
  return (value ?? "").split(",").map((s) => s.trim()).filter(Boolean);
}

const INTEGER_FIELDS = new Set(["bedrooms", "bathrooms", "common_bathrooms", "attached_bathrooms", "number_of_floors", "parking_spaces", "apartment_floor"]);
const DECIMAL_FIELDS = new Set(["land_size_perch", "floor_area_sqft", "age_years", "built_up_area"]);
const PHONE_FIELDS = new Set(["contact_phone_1", "contact_phone_2"]);

function digitsOnly(value: string) {
  return value.replace(/\D/g, "");
}

function decimalOnly(value: string) {
  const [whole, ...rest] = value.replace(/[^\d.]/g, "").split(".");
  return rest.length ? `${whole}.${rest.join("")}` : whole;
}

function phoneOnly(value: string) {
  return value.replace(/[^\d+]/g, "");
}

/** Keeps number and phone fields free of letters, including values filled by AI. */
function cleanField(name: string, value: string) {
  if (INTEGER_FIELDS.has(name)) return digitsOnly(value);
  if (DECIMAL_FIELDS.has(name)) return decimalOnly(value.replace(/,/g, ""));
  if (PHONE_FIELDS.has(name)) return phoneOnly(value);
  return value;
}

type Props = {
  mode?: "create" | "edit";
  refNo?: string;
  /** Create mode: preview of the ref the system will assign on save. */
  nextRef?: string | null;
  driveConfigured?: boolean;
  documentsConfigured?: boolean;
  initialValues?: Partial<PropertyFormValues>;
  initialAmenities?: string[];
  initialPlatforms?: string[];
  initialDoNotPublish?: boolean;
  complexes: ComplexOption[];
  options: FormOptions;
  /** Create mode: optional staff contact, using the same users as the assignment editor. */
  assignmentUsers?: AssignmentUser[];
  /** Edit mode: called after a successful save. */
  onSaved?: () => void;
};

export function PropertyForm(props: Props) {
  const [resetKey, setResetKey] = useState(0);
  const topRef = useRef<HTMLDivElement>(null);

  function reset() {
    setResetKey((k) => k + 1);
    topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  return (
    <div ref={topRef} className="scroll-mt-4">
      <PropertyFormInner
        key={resetKey}
        {...props}
        onReset={props.mode === "edit" ? undefined : reset}
      />
    </div>
  );
}

function PropertyFormInner({
  mode = "create",
  refNo,
  nextRef,
  driveConfigured = false,
  documentsConfigured = false,
  initialValues,
  initialAmenities = [],
  initialPlatforms = [],
  initialDoNotPublish = false,
  complexes,
  options,
  assignmentUsers = [],
  onSaved,
  onReset,
}: Props & { onReset?: () => void }) {
  const router = useRouter();
  const [assignedUserId, setAssignedUserId] = useState("");
  const assignedUser = assignmentUsers.find(user => user.id === assignedUserId);
  const [imageFiles, setImageFiles] = useState<File[]>([]);
  const [hasUploadedImage, setHasUploadedImage] = useState(false);
  const [documentFiles, setDocumentFiles] = useState<QueuedPropertyDocument[]>([]);
  const [preparingDocuments, setPreparingDocuments] = useState(false);
  const [preparingImages, setPreparingImages] = useState(false);
  const [savingImages, setSavingImages] = useState(false);
  const [savedRef, setSavedRef] = useState<string | null>(null);
  const savedProperty = useRef<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [outdatedPage, setOutdatedPage] = useState(false);
  const [submitting, startSave] = useTransition();
  const [loadingComplex, setLoadingComplex] = useState(false);
  const [complexError, setComplexError] = useState<string | null>(null);
  const complexRequest = useRef(0);
  const inheritedAmenities = useRef<{ checks: string[]; extras: string[] }>({ checks: [], extras: [] });
  const complexAmenityCache = useRef(new Map<string, string[]>());
  const [imageProgress, setImageProgress] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const [values, setValues] = useState<PropertyFormValues>(() => ({
    ...EMPTY,
    currency: options.currencies[0] || "LKR",
    status: options.statuses.includes("Active")
      ? "Active"
      : options.statuses[0] || "Active",
    ...Object.fromEntries(
      Object.entries(initialValues ?? {}).map(([k, v]) => [k, v ?? ""]),
    ),
  }));
  const selectedContactAgent = useRef<PropertyAgentSuggestion | null>(null);
  const [paragraph, setParagraph] = useState("");
  const [aiMessage, setAiMessage] = useState<string | null>(null);
  const [aiError, setAiError] = useState(false);
  const [aiNotes, setAiNotes] = useState<string[]>([]);
  const [pending, startTransition] = useTransition();
  const [amenityChecks, setAmenityChecks] = useState<Record<string, boolean>>(
    () =>
      Object.fromEntries(
        options.amenities.map((a) => [a, initialAmenities.includes(a)]),
      ),
  );
  const [platforms, setPlatforms] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(
      options.platforms.map((p) => [p, initialPlatforms.includes(p)]),
    ),
  );
  const [doNotPublish, setDoNotPublish] = useState(initialDoNotPublish);
  const [priceError, setPriceError] = useState(false);
  const [aiFilled, setAiFilled] = useState<Record<string, boolean>>({});
  const pricingRef = useRef<HTMLDivElement>(null);
  const aiHighlightTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      complexRequest.current++;
      if (aiHighlightTimer.current) clearTimeout(aiHighlightTimer.current);
    },
    [],
  );

  const propertyType = values.property_type;
  const isLand = propertyType === "Land";
  const isApartment = propertyType === "Apartment";
  const hasBathroomBreakdown = values.common_bathrooms !== "" || values.attached_bathrooms !== "";
  const apartmentBathroomsTotal = hasBathroomBreakdown
    ? String(Number(values.common_bathrooms || 0) + Number(values.attached_bathrooms || 0))
    : values.bathrooms;
  const isCommercial = propertyType === "Commercial Property";
  const isHouseLike = propertyType === "House";
  const furnishable = FURNISHABLE_TYPES.includes(propertyType);
  const isPartner = values.contact_type === "Partner";
  const typeLabel = propertyType || "Property";

  function clearAiHighlight(name: string) {
    setAiFilled((prev) => {
      if (!prev[name]) return prev;
      const next = { ...prev };
      delete next[name];
      return next;
    });
  }

  function setField(name: string, value: string) {
    if (name === "amenities") inheritedAmenities.current.extras = [];
    clearAiHighlight(name);
    const clearAgent = selectedContactAgent.current && (name === "contact_name" || name === "contact_type");
    const clearIdentity = ["contact_name", "contact_type", "contact_phone_1", "contact_phone_2"].includes(name);
    if (clearIdentity) selectedContactAgent.current = null;
    setValues((prev) => ({ ...prev, ...(clearAgent ? { contact_phone_1: "", contact_phone_2: "", contact_email: "", agent_ref_no: "" } : {}), ...(clearIdentity ? { contact_agent_id: "" } : {}), [name]: value }));
  }

  function selectContactAgent(agent: PropertyAgentSuggestion) {
    selectedContactAgent.current = agent;
    for (const field of ["contact_name", "contact_phone_1", "contact_phone_2", "contact_email", "agent_ref_no"]) clearAiHighlight(field);
    setValues(prev => ({ ...prev, contact_agent_id: agent.id, contact_name: agent.name, contact_phone_1: phoneOnly(agent.phone), contact_phone_2: phoneOnly(agent.phone_2), contact_email: "", agent_ref_no: "" }));
  }

  function markAiFilled(names: string[]) {
    const next = Object.fromEntries(names.filter(Boolean).map((n) => [n, true]));
    setAiFilled(next);
    if (aiHighlightTimer.current) clearTimeout(aiHighlightTimer.current);
    aiHighlightTimer.current = setTimeout(() => setAiFilled({}), 30_000);
  }

  function fieldClass(name: string, extra = "") {
    return `${inputBase} ${aiFilled[name] ? AI_FILLED : ""} ${extra}`.replace(/\s+/g, " ").trim();
  }

  function typeReset(nextType: string): PropertyFormValues {
    return {
      ...(nextType === "Land" ? { amenities: "" } : {}),
      ...(FURNISHABLE_TYPES.includes(nextType) ? {} : { furnished: "" }),
      property_type: nextType,
      purpose: "",
      land_size_perch: "",
      floor_area_sqft: "",
      bedrooms: "",
      bathrooms: "",
      common_bathrooms: "",
      attached_bathrooms: "",
      number_of_floors: "",
      parking_spaces: "",
      age_years: "",
      apartment_complex_id: "",
      apartment_floor: "",
      view: "",
      suitable_for: "",
      built_up_area: "",
    };
  }

  function clearAmenityChecks() {
    setAmenityChecks((prev) =>
      Object.fromEntries(Object.keys(prev).map((k) => [k, false])),
    );
  }

  function onPropertyTypeChange(nextType: string) {
    void onComplexChange("");
    if (nextType === "Land") clearAmenityChecks();
    clearAiHighlight("property_type");
    setValues((prev) => ({ ...prev, ...typeReset(nextType) }));
  }

  async function onComplexChange(id: string) {
    const request = ++complexRequest.current;
    const previous = inheritedAmenities.current;
    const baseChecks = { ...amenityChecks };
    for (const name of previous.checks) baseChecks[name] = false;
    const baseExtras = splitList(values.amenities).filter((name) => !previous.extras.includes(name));
    inheritedAmenities.current = { checks: [], extras: [] };
    setAmenityChecks(baseChecks);
    clearAiHighlight("apartment_complex_id");
    setValues((prev) => ({ ...prev, apartment_complex_id: id, amenities: baseExtras.join(", ") }));
    setComplexError(null);
    setLoadingComplex(Boolean(id));
    if (!id) return;
    try {
      let amenities = complexAmenityCache.current.get(id);
      if (!amenities) {
        const result = await getApartmentComplexAmenities(id);
        if (!result.ok) throw new Error(result.error);
        amenities = result.data;
        complexAmenityCache.current.set(id, amenities);
      }
      if (request !== complexRequest.current) return;
      const listed = new Map(options.amenities.map((name) => [name.trim().toLowerCase(), name]));
      const checks: string[] = [];
      const extras: string[] = [];
      const knownExtras = new Set(baseExtras.map((name) => name.toLowerCase()));
      for (const amenity of amenities) {
        const name = listed.get(amenity.toLowerCase());
        if (name) {
          if (!baseChecks[name]) checks.push(name);
          baseChecks[name] = true;
        } else if (!knownExtras.has(amenity.toLowerCase())) {
          extras.push(amenity);
          knownExtras.add(amenity.toLowerCase());
        }
      }
      inheritedAmenities.current = { checks, extras };
      setAmenityChecks(baseChecks);
      setValues((prev) => ({ ...prev, amenities: [...baseExtras, ...extras].join(", ") }));
    } catch (error) {
      if (request === complexRequest.current) setComplexError(error instanceof Error ? error.message : "Could not load complex amenities.");
    } finally {
      if (request === complexRequest.current) setLoadingComplex(false);
    }
  }

  function runExtract() {
    setAiMessage(null);
    setAiNotes([]);
    setAiError(false);
    startTransition(async () => {
      const result = await extractPropertyFromParagraph(paragraph);
      if (!result.ok) {
        setAiError(true);
        setAiMessage(result.error);
        return;
      }
      const { fields, notes } = result;
      const keys = Object.keys(fields);
      if (!keys.length) {
        setAiError(true);
        setAiMessage("No fields found in that text. Try a richer paragraph.");
        setAiNotes(notes);
        return;
      }

      const typeChanged = Boolean(fields.property_type) && fields.property_type !== values.property_type;
      const parts = (fields.amenities ?? "").split(",").map((a) => a.trim()).filter(Boolean);
      const isListed = (p: string) => options.amenities.some((a) => a.toLowerCase() === p.toLowerCase());

      if (typeChanged && fields.property_type === "Land") clearAmenityChecks();
      if (parts.length && (fields.property_type || values.property_type) !== "Land") {
        setAmenityChecks((checks) => {
          const updated = { ...checks };
          for (const a of options.amenities) {
            if (parts.some((p) => p.toLowerCase() === a.toLowerCase())) updated[a] = true;
          }
          return updated;
        });
      }

      // Build highlight list outside setState — after `await`, React may defer the updater.
      const highlighted = Object.entries(fields)
        .filter(([k, v]) => Boolean(v) && k !== "amenities")
        .map(([k]) => k);
      const extras = parts.filter((p) => !isListed(p));
      if (extras.length && (fields.property_type || values.property_type) !== "Land") {
        highlighted.push("amenities");
      }
      if (!fields.comments && paragraph.trim()) highlighted.push("internal_comments");
      if (parts.some((p) => isListed(p))) highlighted.push("amenity_checks");

      setValues((prev) => {
        const next = typeChanged ? { ...prev, ...typeReset(fields.property_type) } : { ...prev };
        for (const [k, v] of Object.entries(fields)) {
          if (v && k !== "amenities") next[k] = cleanField(k, v);
        }
        if (next.property_type === "Apartment" && (fields.bathrooms || fields.common_bathrooms || fields.attached_bathrooms)) {
          next.common_bathrooms = fields.common_bathrooms ?? "";
          next.attached_bathrooms = fields.attached_bathrooms ?? "";
        }
        if (extras.length && next.property_type !== "Land") {
          next.amenities = [...new Set([...splitList(next.amenities), ...extras])].join(", ");
        }
        // Raw notes can hold owner names and numbers, so they only go to staff-only comments.
        if (!fields.comments && paragraph.trim() && !next.internal_comments) {
          next.internal_comments = paragraph.trim();
        }
        return next;
      });
      markAiFilled(highlighted);
      setAiError(false);
      setAiNotes(notes);
      setAiMessage(
        `Filled ${keys.length} field${keys.length === 1 ? "" : "s"} from the paragraph. Highlighted fields were AI-filled.`,
      );
    });
  }

  function showSaveFailure(error: unknown) {
    if (unstable_isUnrecognizedActionError(error)) {
      setOutdatedPage(true);
      setSaveError(savedProperty.current
        ? `Property ${savedProperty.current} is already saved, but this page is out of date. Open the saved property to upload the remaining files.`
        : "This form is out of date. Copy your unsaved details, then reload the page and attach your files again before saving.");
      return;
    }
    const message = error instanceof Error ? error.message : "Save failed. Please try again.";
    setSaveError(savedProperty.current
      ? `Property ${savedProperty.current} is saved. Some files could not upload: ${message} Retry to upload the remaining files.`
      : message);
  }

  async function formAction(formData: FormData) {
    if (outdatedPage || loadingComplex || complexError) return;
    setSaveError(null);
    setPriceError(false);
    const firstImage = imageFiles.find((file) => isImageMime(file.type) && file.size > 0);
    if (mode === "create" && !hasUploadedImage && !firstImage) {
      setSaveError("Attach at least one property image before adding a new property.");
      return;
    }
    if (!savedProperty.current && !["price_total", "price_per_perch", "price_per_sqft"].some((k) => String(formData.get(k) ?? "").trim())) {
      setPriceError(true);
      pricingRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      pricingRef.current?.querySelector<HTMLInputElement>("input[name='price_total']")?.focus({ preventScroll: true });
      return;
    }
    if (mode === "edit") {
      try {
        const result = await updateProperty(formData);
        if (result && !result.ok) setSaveError(result.error);
        else onSaved?.();
      } catch (error) {
        showSaveFailure(error);
      }
      return;
    }
    setSavingImages(true);
    try {
      if (!savedProperty.current) {
        formData.set("required_image", firstImage!);
        const result = await createPropertyForAttachmentUpload(formData);
        if (!result.ok) throw new Error(result.error);
        savedProperty.current = result.data.ref_no;
        setSavedRef(result.data.ref_no);
      }
      const finalRef = savedProperty.current;
      let imageUploaded = hasUploadedImage;
      const uploadFiles = [...imageFiles.filter((file) => isImageMime(file.type)), ...imageFiles.filter((file) => !isImageMime(file.type))];
      for (let index = 0; index < uploadFiles.length; index++) {
        setImageProgress(`Uploading file ${index + 1} of ${uploadFiles.length}…`);
        const uploadData = new FormData();
        uploadData.append("files", uploadFiles[index]);
        try {
          const result = await uploadPropertyPhotosAction(finalRef, uploadData);
          if (!result.ok) throw new Error(result.error);
          if (isImageMime(uploadFiles[index].type)) { imageUploaded = true; setHasUploadedImage(true); }
        } catch (error) {
          // Keep only unfinished uploads; the saved property is reused on retry.
          setImageFiles(uploadFiles.slice(index));
          throw error;
        }
      }
      if (!imageUploaded) throw new Error("Upload at least one property image to finish adding this property.");
      setImageFiles([]);
      for (let index = 0; index < documentFiles.length; index++) {
        setImageProgress(`Uploading confidential document ${index + 1} of ${documentFiles.length}…`);
        try { await uploadPropertyDocument(finalRef, documentFiles[index]); }
        catch (error) { setDocumentFiles(documentFiles.slice(index)); throw error; }
      }
      setDocumentFiles([]);
      router.push(`/app/properties/${finalRef}`);
      router.refresh();
    } catch (error) {
      showSaveFailure(error);
    } finally {
      setSavingImages(false);
      setImageProgress(null);
    }
  }
  const currency = values.currency || "LKR";
  const priceLabels = ["Price", ...(isApartment ? [] : ["Price per Perch"]), ...(isLand ? [] : ["Price per Sqft"])];
  const hasTypeDetails = isHouseLike || isLand || isApartment || isCommercial;

  function bind(name: string, extraClass = "") {
    return {
      name,
      value: values[name] ?? "",
      className: fieldClass(name, extraClass),
      onChange: (
        e: React.ChangeEvent<
          HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
        >,
      ) => setField(name, cleanField(name, e.target.value)),
    };
  }

  function bindNumber(name: string, extraClass = "") {
    return {
      ...bind(name, extraClass),
      inputMode: INTEGER_FIELDS.has(name) ? ("numeric" as const) : ("decimal" as const),
      autoComplete: "off",
    };
  }

  return (
    <div className="w-full space-y-5 sm:space-y-6">
      {mode === "create" && !savedRef && !savingImages ? (
        <section className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-4 sm:p-6">
          <div className="flex items-start gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--brand)]/10 text-[var(--brand)]">
              <SparkleIcon />
            </span>
            <div className="min-w-0">
              <h2 className="font-display text-base font-semibold leading-tight">
                Quick Fill With AI
              </h2>
              <p className="mt-0.5 text-xs text-[var(--muted)] sm:text-sm">
                Paste listing notes and we&apos;ll fill in the fields below.
                Review everything before saving.
              </p>
            </div>
          </div>
          <textarea
            value={paragraph}
            onChange={(e) => setParagraph(e.target.value)}
            rows={3}
            placeholder="e.g. 4 bed house in Kandy for sale, 12 perch, 2800 sqft, Rs 45M, contact Nimal 077…"
            className={`${inputBase} mt-4 resize-y`}
          />
          <div className="mt-3 flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              {aiMessage ? (
                <p
                  className={`rounded-lg px-3 py-2 text-sm ${
                    aiError
                      ? "bg-red-50 text-[var(--danger)]"
                      : "bg-emerald-50 text-emerald-800"
                  }`}
                >
                  {aiMessage}
                </p>
              ) : null}
              {aiNotes.length ? (
                <ul className="mt-2 space-y-1 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
                  {aiNotes.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              ) : null}
            </div>
            <button
              type="button"
              onClick={runExtract}
              disabled={pending || !paragraph.trim()}
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-full bg-[var(--brand)] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[var(--brand-deep)] disabled:opacity-50"
            >
              <SparkleIcon className="h-4 w-4" />
              {pending ? "Extracting…" : "Fill form with AI"}
            </button>
          </div>
        </section>
      ) : null}

      {/* Explicit submission keeps a failed action from resetting the draft. */}
      <form method="post" onSubmit={(event) => {
        event.preventDefault();
        if (submitting || outdatedPage) return;
        const data = new FormData(event.currentTarget);
        startSave(() => formAction(data));
      }} className="space-y-5 sm:space-y-6">
        <fieldset disabled={Boolean(savedRef) || savingImages || submitting} className="min-w-0 space-y-5 sm:space-y-6">
        {mode === "edit" && refNo ? (
          <input type="hidden" name="ref_no" value={refNo} />
        ) : null}
        {mode === "create" ? (
          <input type="hidden" name="status" value="Active" />
        ) : null}

        <FormSection step={1} title="Property Details">
          <div className={grid3}>
            <div className="min-w-0">
              <FieldLabel>Ref No.</FieldLabel>
              <div
                className="mt-1.5 flex w-full cursor-not-allowed items-center justify-between gap-2 rounded-lg border border-dashed border-[var(--line)] bg-[var(--bg-accent)]/60 px-3 py-2 text-sm"
                aria-readonly="true"
                title="Assigned automatically by the system"
              >
                <span className="font-semibold tabular-nums text-[var(--ink)]">
                  {mode === "edit" ? refNo || "—" : savedRef || nextRef || "Auto-assigned"}
                </span>
                <LockIcon />
              </div>
              <FieldHint>
                {mode === "create"
                  ? "Assigned by the system when you save."
                  : "Reference numbers can't be changed."}
              </FieldHint>
            </div>
            <Field label="Opportunity" required>
              {mode === "edit" && ["Buy", "Rent Wanted"].includes(values.opportunity_type) && (
                <input type="hidden" name="opportunity_type" value={values.opportunity_type} />
              )}
              <select required {...bind("opportunity_type")} name={mode === "edit" && ["Buy", "Rent Wanted"].includes(values.opportunity_type) ? undefined : "opportunity_type"}>
                <option value="">Select Opportunity</option>
                {mode === "edit" && ["Buy", "Rent Wanted"].includes(values.opportunity_type) && (
                  <option value={values.opportunity_type} disabled>{values.opportunity_type} (historical, unchanged)</option>
                )}
                {LISTING_OPPORTUNITY_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {opportunityChoiceLabel(t)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Property Type" required>
              <select
                name="property_type"
                required
                value={values.property_type}
                onChange={(e) => onPropertyTypeChange(e.target.value)}
                className={fieldClass("property_type")}
              >
                <option value="">Select Type</option>
                {options.propertyTypes.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </Field>
            {isCommercial ? (
              <Field label="Property Sub-type">
                <select {...bind("property_subtype")}>
                  <option value="">Select Sub-Type</option>
                  {values.property_subtype &&
                  !(COMMERCIAL_SUBTYPES as readonly string[]).includes(
                    values.property_subtype,
                  ) ? (
                    <option value={values.property_subtype}>
                      {values.property_subtype}
                    </option>
                  ) : null}
                  {COMMERCIAL_SUBTYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </Field>
            ) : (
              <input type="hidden" name="property_subtype" value="" />
            )}
            {furnishable || !propertyType ? (
              <Field label="Furnished">
                <select {...bind("furnished")}>
                  <option value="">Select Furnished Status</option>
                  {options.furnished.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </Field>
            ) : null}
            {mode === "edit" ? (
              <Field label="Status">
                <select {...bind("status")}>
                  {options.statuses.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </Field>
            ) : null}
          </div>

          <SubHeading>Location</SubHeading>
          <div className={grid3}>
            <CitySelect
              value={values.city ?? ""}
              onChange={(city) => setField("city", city)}
              className={fieldClass("city")}
            />
            <Field label="Address">
              <input {...bind("address")} placeholder="Street, Area" />
            </Field>
            <LocationLinkField
              className="sm:col-span-2 lg:col-span-1"
              value={values.location_url}
              highlighted={Boolean(aiFilled.location_url)}
              onChange={(v) => setField("location_url", v)}
            />
          </div>
        </FormSection>

        <FormSection step={2} title="Contact Details">
          <input type="hidden" name="contact_agent_id" value={isPartner ? values.contact_agent_id : ""} />
          <div className={grid3}>
            <Field label="Contact Type" required>
              <select required {...bind("contact_type")}>
                <option value="">Select Type</option>
                {options.contactTypes.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </Field>
            {isPartner ? <PropertyAgentSearch value={values.contact_name} className={fieldClass("contact_name")}
              onChange={name => setField("contact_name", name)} onSelect={selectContactAgent} /> : <Field label="Name of Contact" required>
              <input required {...bind("contact_name")} autoComplete="off" />
            </Field>}
            <Field label="Contact No 1" required>
              <input
                type="tel"
                inputMode="tel"
                required
                {...bind("contact_phone_1")}
                placeholder="07XXXXXXXX"
                autoComplete="off"
              />
            </Field>
            <Field label="Contact No 2">
              <input
                type="tel"
                inputMode="tel"
                {...bind("contact_phone_2")}
                placeholder="Optional"
                autoComplete="off"
              />
            </Field>
            <Field label="Email">
              <input
                type="email"
                {...bind("contact_email")}
                placeholder="name@example.com"
                autoComplete="off"
              />
            </Field>
            {isPartner ? (
              <Field label="Partner Ref No">
                <input
                  {...bind("agent_ref_no")}
                  maxLength={50}
                  placeholder="Partner's Own Reference (Optional)"
                />
              </Field>
            ) : null}
          </div>
        </FormSection>

        {mode === "create" ? (
          <section aria-label="Staff assignment" className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-4 sm:p-6">
            <h2 className="font-display text-base font-semibold">Assign a User (Optional)</h2>
            <p className="mt-1 text-sm text-[var(--muted)]">Choose the staff contact for this property and its client PDF. Leave blank to use your contact details.</p>
            <label className="mt-4 block text-sm font-medium sm:max-w-md">
              Assigned user
              <select name="assigned_user_id" value={assignedUserId} onChange={event => setAssignedUserId(event.target.value)}
                className="mt-1.5 block w-full rounded-xl border border-[var(--line)] bg-white px-3 py-2.5 font-normal">
                <option value="">Original listing contact (you)</option>
                {assignmentUsers.map(user => <option key={user.id} value={user.id} disabled={!validStaffPhone(user.phone)}>{user.name}{!validStaffPhone(user.phone) ? " — add a profile mobile number first" : ""}</option>)}
              </select>
            </label>
            {assignedUser?.phone ? <p className="mt-2 text-sm text-[var(--muted)]">Staff phone: {assignedUser.phone}</p> : null}
          </section>
        ) : null}

        <FormSection step={3} title={`${typeLabel} Details`}>
          {!hasTypeDetails ? (
            <p className="text-sm text-[var(--muted)]">
              No extra details for this property type.
            </p>
          ) : null}

          {isHouseLike ? (
            <div className={grid4}>
              <input type="hidden" name="purpose" value={values.purpose} />
              <Field label="Land Size">
                <LandSizeInput
                  value={values.land_size_perch}
                  highlighted={Boolean(aiFilled.land_size_perch)}
                  onChange={(v) => setField("land_size_perch", v)}
                />
              </Field>
              <Field label="Floor Area">
                <FloorAreaInput
                  value={values.floor_area_sqft}
                  highlighted={Boolean(aiFilled.floor_area_sqft)}
                  onChange={(v) => setField("floor_area_sqft", v)}
                />
              </Field>
              <Field label="Bedrooms">
                <input {...bindNumber("bedrooms")} />
              </Field>
              <Field label="Bathrooms">
                <input {...bindNumber("bathrooms")} />
              </Field>
              <Field label="Number of Floors">
                <input {...bindNumber("number_of_floors")} />
              </Field>
              <Field label="Parking Spaces">
                <input {...bindNumber("parking_spaces")} />
              </Field>
              <Field label="Age of the House">
                <Affix suffix="years">
                  <input {...bindNumber("age_years", "pr-16")} />
                </Affix>
              </Field>
            </div>
          ) : null}

          {isLand ? (
            <div className={grid4}>
              <Field label="Land Size">
                <LandSizeInput
                  value={values.land_size_perch}
                  highlighted={Boolean(aiFilled.land_size_perch)}
                  onChange={(v) => setField("land_size_perch", v)}
                />
              </Field>
              <Field label="Suitable for" className="sm:col-span-1 lg:col-span-3">
                <input {...bind("suitable_for")} placeholder="E.g. Residential, Commercial" />
              </Field>
            </div>
          ) : null}

          {isApartment ? (
            <div className={grid4}>
              <Field label="Apartment Complex">
                <SearchSelect
                  name="apartment_complex_id"
                  aria-label="Apartment Complex"
                  value={values.apartment_complex_id ?? ""}
                  onChange={(id) => { void onComplexChange(id); }}
                  options={complexes.map((c) => ({ value: c.id, label: c.name }))}
                  placeholder="Select Complex"
                  emptyLabel="No complexes found"
                  className={fieldClass("apartment_complex_id")}
                />
                {loadingComplex ? <p role="status" className="mt-2 text-xs text-[var(--muted)]">Loading complex amenities…</p> : null}
                {complexError ? <p role="alert" className="mt-2 text-xs text-[var(--danger)]">{complexError} <button type="button" className="font-semibold underline" onClick={() => { void onComplexChange(values.apartment_complex_id); }}>Retry</button></p> : null}
              </Field>
              <Field label="Floor">
                <input {...bindNumber("apartment_floor")} />
              </Field>
              <Field label="Floor Area">
                <FloorAreaInput
                  value={values.floor_area_sqft}
                  highlighted={Boolean(aiFilled.floor_area_sqft)}
                  onChange={(v) => setField("floor_area_sqft", v)}
                />
              </Field>
              <Field label="Number of Rooms">
                <input {...bindNumber("bedrooms")} />
              </Field>
              <Field label="Number of Common Bathrooms">
                <input {...bindNumber("common_bathrooms")} />
              </Field>
              <Field label="Number of Attached Bathrooms">
                <input {...bindNumber("attached_bathrooms")} />
              </Field>
              <input type="hidden" name="bathrooms" value={apartmentBathroomsTotal} />
              {apartmentBathroomsTotal !== "" ? <p className="self-end pb-2 text-xs text-[var(--muted)]">
                {hasBathroomBreakdown ? `Total bathrooms: ${apartmentBathroomsTotal}` : `Recorded total: ${apartmentBathroomsTotal}. Bathroom breakdown not specified.`}
              </p> : null}
              <Field label="Dedicated Parking Slots">
                <input {...bindNumber("parking_spaces")} />
              </Field>
              <Field label="View">
                <input {...bind("view")} placeholder="E.g. Sea, City" />
              </Field>
            </div>
          ) : null}

          {isCommercial ? (
            <div className={grid4}>
              <Field label="Suitable for" className="sm:col-span-2">
                <input {...bind("suitable_for")} placeholder="E.g. Office, Retail, Warehouse" />
              </Field>
              <Field label="Land Size">
                <LandSizeInput
                  value={values.land_size_perch}
                  highlighted={Boolean(aiFilled.land_size_perch)}
                  onChange={(v) => setField("land_size_perch", v)}
                />
              </Field>
              <Field label="Built-up Area">
                <input {...bindNumber("built_up_area")} />
              </Field>
            </div>
          ) : null}

          {!isHouseLike ? (
            <input type="hidden" name="purpose" value="" />
          ) : null}
          {!isHouseLike && !isLand && !isCommercial ? (
            <input type="hidden" name="land_size_perch" value="" />
          ) : null}
          {!isHouseLike && !isApartment ? (
            <>
              <input type="hidden" name="floor_area_sqft" value="" />
              <input type="hidden" name="bedrooms" value="" />
              <input type="hidden" name="bathrooms" value="" />
              <input type="hidden" name="parking_spaces" value="" />
            </>
          ) : null}
          {!isHouseLike ? (
            <>
              <input type="hidden" name="number_of_floors" value="" />
              <input type="hidden" name="age_years" value="" />
            </>
          ) : null}
          {!isApartment ? (
            <>
              <input type="hidden" name="apartment_complex_id" value="" />
              <input type="hidden" name="apartment_floor" value="" />
              <input type="hidden" name="view" value="" />
            </>
          ) : null}
          {!isLand && !isCommercial ? (
            <input type="hidden" name="suitable_for" value="" />
          ) : null}
          {!isCommercial ? (
            <input type="hidden" name="built_up_area" value="" />
          ) : null}
        </FormSection>

        <FormSection step={4} title="Pricing Details">
          <div
            ref={pricingRef}
            className={`grid gap-x-4 gap-y-5 sm:grid-cols-2 ${isLand || isApartment ? "lg:grid-cols-3" : "xl:grid-cols-4"}`}
          >
            <Field label="Currency">
              <select {...bind("currency")}>
                {options.currencies.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </Field>
            {(
              [
                ["Price", "price_total", true],
                ["Price per Perch", "price_per_perch", !isApartment],
                ["Price per Sqft", "price_per_sqft", !isLand],
              ] as const
            ).map(([label, name, shown]) =>
              shown ? (
                <Field key={name} label={label}>
                  <CurrencyInput
                    name={name}
                    value={values[name] ?? ""}
                    currency={currency}
                    highlighted={Boolean(aiFilled[name])}
                    onChange={(v) => {
                      setField(name, v);
                      if (v) setPriceError(false);
                    }}
                  />
                </Field>
              ) : (
                <input key={name} type="hidden" name={name} value={values[name] ?? ""} />
              ),
            )}
          </div>
          {/* Budget is no longer entered here; existing values are kept on save. */}
          <input type="hidden" name="budget" value={values.budget ?? ""} />
          {priceError ? (
            <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-[var(--danger)]">
              Enter at least one price: {priceLabels.slice(0, -1).join(", ")} or {priceLabels.at(-1)}.
            </p>
          ) : null}
        </FormSection>

        {isLand ? (
          <>
            {options.amenities
              .filter((a) => amenityChecks[a])
              .map((a) => (
                <input key={a} type="hidden" name="amenity" value={a} />
              ))}
            <input type="hidden" name="amenities" value={values.amenities} />
          </>
        ) : null}

        </fieldset>
        <div
          className={`grid items-stretch gap-5 sm:gap-6 ${isLand ? "" : "xl:grid-cols-2"}`}
        >
          {!isLand ? (
          <fieldset disabled={Boolean(savedRef) || savingImages || submitting || loadingComplex} className="min-w-0">
          <FormSection step={5} title="Amenities">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {options.amenities.map((a) => (
                <CheckChip
                  key={a}
                  name="amenity"
                  value={a}
                  checked={Boolean(amenityChecks[a])}
                  highlighted={Boolean(aiFilled.amenity_checks && amenityChecks[a])}
                  onChange={(e) => {
                    inheritedAmenities.current.checks = inheritedAmenities.current.checks.filter((name) => name !== a);
                    clearAiHighlight("amenity_checks");
                    setAmenityChecks((prev) => ({
                      ...prev,
                      [a]: e.target.checked,
                    }));
                  }}
                >
                  {a}
                </CheckChip>
              ))}
            </div>
            <div className="mt-5">
              <Field
                label="Other Amenities"
                hint="Separate extras with commas."
              >
                <input {...bind("amenities")} placeholder="Any Extras Not Listed Above" />
              </Field>
            </div>
          </FormSection>
          </fieldset>
          ) : null}
          <fieldset disabled={Boolean(savedRef) || savingImages || submitting}
            className="flex min-w-0 flex-col">
          <FormSection
            step={isLand ? 5 : 6}
            className="flex-1"
            title="Additional Information & Publishing"
          >
            <div className="grid gap-5">
              <Field
                label="Additional Information"
                hint="These details may appear in published listings."
              >
                <textarea
                  {...bind("comments", "resize-y")}
                  rows={8}
                  placeholder="Access, Viewing Times, Special Terms…"
                />
              </Field>
              <Field
                label="Internal Notes"
                hint="For internal use only. Never published."
              >
                <textarea
                  {...bind("internal_comments", "resize-y")}
                  rows={2}
                  placeholder="Owner Notes, Negotiation, Follow-Ups…"
                />
              </Field>
            </div>

            <div className="mt-5 rounded-xl border border-[var(--line)] bg-[var(--bg)]/60 p-3 sm:p-4">
              <label className="flex cursor-pointer items-start gap-3">
                <input
                  type="checkbox"
                  name="do_not_publish"
                  checked={doNotPublish}
                  onChange={(e) => setDoNotPublish(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--brand)]"
                />
                <span className="min-w-0">
                  <span className="block text-sm font-medium">Do Not Publish</span>
                  <span className="block text-xs text-[var(--muted)]">
                    Keep this property in Pulse without publishing it.
                  </span>
                </span>
              </label>
            </div>

            <div className="mt-5">
              <FieldLabel>Publishing Platforms</FieldLabel>
              <div
                className={`mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3 ${
                  doNotPublish ? "opacity-60" : ""
                }`}
              >
                {options.platforms.map((p) => (
                  <CheckChip
                    key={p}
                    name={`platform_${p}`}
                    checked={Boolean(platforms[p])}
                    disabled={doNotPublish}
                    onChange={(e) =>
                      setPlatforms((prev) => ({
                        ...prev,
                        [p]: e.target.checked,
                      }))
                    }
                  >
                    {p}
                  </CheckChip>
                ))}
              </div>
              <FieldHint>
                {doNotPublish
                  ? mode === "edit"
                    ? "Saving will queue a take-down on social media for the previous platforms."
                    : "This property will remain unpublished."
                  : "Select at least one platform, or choose Do Not Publish."}
              </FieldHint>
            </div>
          </FormSection>
          </fieldset>
        </div>
        {mode === "create" ? (
          <div className="grid items-stretch gap-5 sm:gap-6 xl:grid-cols-2">
            <PropertyImageAttachments files={imageFiles} configured={driveConfigured} disabled={savingImages || submitting}
              requireImage={!hasUploadedImage}
              onChange={setImageFiles} onPreparing={setPreparingImages} />
            <PropertyDocumentAttachments files={documentFiles} configured={documentsConfigured} disabled={savingImages || submitting}
              onChange={setDocumentFiles} onPreparing={setPreparingDocuments} />
          </div>
        ) : null}
        {imageProgress ? <p role="status" className="text-sm font-medium text-[var(--brand)]">{imageProgress}</p> : null}
        {saveError ? <div role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-[var(--danger)]">
          <p>{saveError}</p>
          {outdatedPage && !savedRef ? <button type="button" className="mt-2 font-semibold underline" onClick={() => setConfirm({
            title: "Reload This Form?",
            body: "Copy your unsaved details first. Reloading clears this form and its selected files.",
            confirmLabel: "Reload page",
            onConfirm: () => window.location.reload(),
          })}>Reload latest version</button> : null}
        </div> : null}
        {savedRef && !savingImages ? (
          <a href={`/app/properties/${savedRef}`} className="inline-block text-sm font-semibold text-[var(--brand)] hover:underline">Open Saved Property {savedRef}</a>
        ) : null}
        <div className="sticky bottom-3 z-10 flex gap-3">
          {onReset && !savedRef ? (
            <ResetButton
              pending={submitting}
              onClick={() =>
                setConfirm({
                  title: "Reset The Form?",
                  body: "This clears every field and tick box, including the AI notes. You can't undo this.",
                  confirmLabel: "Reset form",
                  danger: true,
                  onConfirm: onReset,
                })
              }
            />
          ) : null}
          <SubmitButton pending={submitting} disabled={outdatedPage || loadingComplex || Boolean(complexError) || preparingImages || preparingDocuments || savingImages || mode === "create" && !hasUploadedImage && !imageFiles.some((file) => isImageMime(file.type) && file.size > 0)} label={savedRef ? "Retry file upload" : mode === "edit" ? "Save changes" : "Save listing"} />
        </div>
      </form>
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}

const inputBase =
  "block w-full rounded-lg border border-[var(--line)] bg-white px-3 py-2 text-sm text-[var(--ink)] transition placeholder:text-[var(--muted)]/60 hover:border-stone-300 focus:border-[var(--brand)] focus:outline-none focus:ring-2 focus:ring-[var(--brand)]/15 disabled:cursor-not-allowed disabled:bg-[var(--bg-accent)]/60 disabled:text-[var(--muted)] disabled:hover:border-[var(--line)]";
const AI_FILLED =
  "border-emerald-500 bg-emerald-50 shadow-[0_0_0_3px_rgba(16,185,129,0.35)]";
const grid3 = "grid gap-x-4 gap-y-5 sm:grid-cols-2 lg:grid-cols-3";
const grid4 = "grid gap-x-4 gap-y-5 sm:grid-cols-2 lg:grid-cols-4";

function FormSection({
  step,
  title,
  description,
  children,
  className = "",
}: {
  step: number;
  title: string;
  description?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`min-w-0 rounded-2xl border border-[var(--line)] bg-[var(--card)] ${className}`}>
      <header className="flex items-start gap-3 border-b border-[var(--line)] px-4 py-4 sm:px-6">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--brand)]/10 text-xs font-bold text-[var(--brand)]">
          {step}
        </span>
        <div className="min-w-0">
          <h2 className="font-display text-base font-semibold leading-tight">
            {title}
          </h2>
          {description ? (
            <p className="mt-0.5 text-xs text-[var(--muted)] sm:text-sm">
              {description}
            </p>
          ) : null}
        </div>
      </header>
      <div className="px-4 py-5 sm:px-6 sm:py-6">{children}</div>
    </section>
  );
}

function SubHeading({ children }: { children: React.ReactNode }) {
  return (
    <div className="mb-4 mt-7 flex items-center gap-3">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
        {children}
      </h3>
      <span className="h-px flex-1 bg-[var(--line)]" />
    </div>
  );
}

function FieldLabel({
  children,
  required,
}: {
  children: React.ReactNode;
  required?: boolean;
}) {
  return (
    <span className="block text-[13px] font-semibold tracking-wide text-[var(--ink)]">
      {children}
      {required ? (
        <span className="ml-0.5 text-[var(--brand)]" aria-hidden>
          *
        </span>
      ) : null}
    </span>
  );
}

function FieldHint({ children }: { children: React.ReactNode }) {
  return (
    <span className="mt-1.5 block text-xs text-[var(--muted)]">{children}</span>
  );
}

function Field({
  label,
  required,
  hint,
  className = "",
  children,
}: {
  label: string;
  required?: boolean;
  hint?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <label className={`block min-w-0 ${className}`}>
      <FieldLabel required={required}>{label}</FieldLabel>
      <span className="mt-1.5 block">{children}</span>
      {hint ? <FieldHint>{hint}</FieldHint> : null}
    </label>
  );
}

function LocationLinkField({
  value,
  onChange,
  className = "",
  highlighted = false,
}: {
  value: string;
  onChange: (value: string) => void;
  className?: string;
  highlighted?: boolean;
}) {
  const parsed = parseMapsLink(value);
  const error = parsed.ok ? null : parsed.error;

  return (
    <label className={`block min-w-0 ${className}`}>
      <FieldLabel>Location</FieldLabel>
      <span className="mt-1.5 block">
        <input
          name="location_url"
          type="text"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          value={value}
          placeholder="Paste Google Maps Link"
          aria-invalid={Boolean(error)}
          ref={(el) => el?.setCustomValidity(error ?? "")}
          onChange={(e) => onChange(e.target.value)}
          onBlur={() => {
            if (parsed.ok && parsed.url && parsed.url !== value) onChange(parsed.url);
          }}
          className={`${inputBase} ${highlighted ? AI_FILLED : ""} ${error ? "border-[var(--danger)] focus:border-[var(--danger)] focus:ring-[var(--danger)]/15" : ""}`}
        />
      </span>
      {error ? (
        <span className="mt-1.5 block text-xs text-[var(--danger)]">{error}</span>
      ) : null}
    </label>
  );
}

function CurrencyInput({
  name,
  value,
  currency,
  highlighted = false,
  onChange,
}: {
  name: string;
  value: string;
  currency: string;
  highlighted?: boolean;
  onChange: (raw: string) => void;
}) {
  return (
    <span className="relative block">
      <MoneyInput
        name={name}
        value={value}
        className={`${inputBase} pr-14 tabular-nums ${highlighted ? AI_FILLED : ""}`}
        onValueChange={onChange}
      />
      <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs font-medium text-[var(--muted)]">
        {currency}
      </span>
    </span>
  );
}

function FloorAreaInput({
  value,
  highlighted = false,
  onChange,
}: {
  value: string | undefined;
  highlighted?: boolean;
  onChange: (raw: string) => void;
}) {
  return (
    <Affix suffix="sqft">
      <MoneyInput
        name="floor_area_sqft"
        value={value ?? ""}
        className={`${inputBase} pr-14 tabular-nums ${highlighted ? AI_FILLED : ""}`}
        autoComplete="off"
        onValueChange={onChange}
      />
    </Affix>
  );
}

function LandSizeInput({
  value,
  highlighted = false,
  onChange,
}: {
  value: string | undefined;
  highlighted?: boolean;
  onChange: (raw: string) => void;
}) {
  return (
    <Affix suffix="perch">
      <MoneyInput
        name="land_size_perch"
        value={value ?? ""}
        className={`${inputBase} pr-16 tabular-nums ${highlighted ? AI_FILLED : ""}`}
        autoComplete="off"
        onValueChange={onChange}
      />
    </Affix>
  );
}

function Affix({
  suffix,
  children,
}: {
  suffix: string;
  children: React.ReactNode;
}) {
  return (
    <span className="relative block">
      {children}
      <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs font-medium text-[var(--muted)]">
        {suffix}
      </span>
    </span>
  );
}

function CheckChip({
  children,
  highlighted = false,
  ...inputProps
}: React.InputHTMLAttributes<HTMLInputElement> & {
  children: React.ReactNode;
  highlighted?: boolean;
}) {
  return (
    <label
      className={`flex min-w-0 cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-sm transition hover:border-stone-300 has-[:checked]:border-[var(--brand)] has-[:checked]:bg-[var(--brand)]/5 has-[:disabled]:cursor-not-allowed ${
        highlighted
          ? "border-emerald-500 bg-emerald-50 shadow-[0_0_0_3px_rgba(16,185,129,0.35)]"
          : "border-[var(--line)] bg-white"
      }`}
    >
      <input
        type="checkbox"
        {...inputProps}
        className="h-4 w-4 shrink-0 accent-[var(--brand)]"
      />
      <span className="min-w-0 truncate">{children}</span>
    </label>
  );
}

function SubmitButton({ label, disabled = false, pending }: { label: string; disabled?: boolean; pending: boolean }) {
  return (
    <button
      type="submit"
      disabled={pending || disabled}
      className="flex w-full items-center justify-center rounded-xl bg-[var(--brand)] px-6 py-3.5 text-base font-semibold text-white shadow-lg transition hover:bg-[var(--brand-deep)] disabled:cursor-wait disabled:opacity-70"
    >
      {pending ? "Saving…" : label}
    </button>
  );
}

function ResetButton({ onClick, pending }: { onClick: () => void; pending: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={pending}
      className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl border border-[var(--line)] bg-white px-5 py-3.5 text-base font-semibold text-[var(--ink)] shadow-lg transition hover:bg-[var(--bg-accent)] disabled:opacity-60"
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        className="h-4 w-4"
        aria-hidden
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5"
        />
      </svg>
      Reset
    </button>
  );
}

function SparkleIcon({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      className={className}
      aria-hidden
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M12 3v2m0 14v2M3 12h2m14 0h2M12 7l1.5 3.5L17 12l-3.5 1.5L12 17l-1.5-3.5L7 12l3.5-1.5L12 7Z"
      />
    </svg>
  );
}

function LockIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]"
      aria-hidden
    >
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path strokeLinecap="round" d="M8 11V8a4 4 0 1 1 8 0v3" />
    </svg>
  );
}
