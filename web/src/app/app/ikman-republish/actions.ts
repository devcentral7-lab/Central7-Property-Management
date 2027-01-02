"use server";

import { revalidatePath } from "next/cache";
import { requireProfile } from "@/lib/auth";
import { toResult, type ActionResult } from "@/lib/action-result";
import { logAudit } from "@/lib/audit";
import {
  extractIkmanRefNos,
  IKMAN_ITEM_STATUSES,
  IKMAN_DECISIONS,
  type IkmanDecision,
  type IkmanItemStatus,
  type IkmanPreviewRow,
} from "@/lib/ikman-republish";
import { createClient } from "@/lib/supabase/server";
import { validateIkmanPerformance, type IkmanPerformanceInput } from "@/lib/ikman-performance";

type PropertyRow = {
  id: string;
  ref_no: string;
  status: string;
  created_by: string | null;
  created_by_name: string | null;
  property_type: string | null;
  opportunity_type: string | null;
  city: string | null;
};

type ItemRow = {
  id: string;
  ref_no: string;
  status: IkmanItemStatus;
  owner_id: string | null;
  owner_name: string | null;
  created_at: string;
};

async function requireAdmin() {
  const profile = await requireProfile();
  if (profile.role !== "Admin") throw new Error("Admin only");
  return profile;
}

function revalidateIkman() {
  revalidatePath("/app/ikman-republish");
  revalidatePath("/app/ikman-decisions");
  revalidatePath("/app/social-queue");
  revalidatePath("/app/my-requests");
  revalidatePath("/app/admin-approvals");
  revalidatePath("/app");
}

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

export async function previewIkmanPaste(rawText: string): Promise<ActionResult<IkmanPreviewRow[]>> {
  return toResult(async () => {
    await requireAdmin();
    const refs = extractIkmanRefNos(rawText);
    if (!refs.length) return [];

    const supabase = await createClient();
    const properties = new Map<string, PropertyRow>();
    const openItems = new Map<string, ItemRow>();
    const latestItems = new Map<string, ItemRow>();

    for (const group of chunk(refs, 100)) {
      const [{ data: props, error: propsError }, { data: items, error: itemsError }] = await Promise.all([
        supabase
          .from("properties")
          .select(
            "id, ref_no, status, created_by, created_by_name, property_type, opportunity_type, city",
          )
          .in("ref_no", group),
        supabase
          .from("ikman_republish_items")
          .select("id, ref_no, status, owner_id, owner_name, created_at")
          .in("ref_no", group)
          .order("created_at", { ascending: false }),
      ]);

      if (propsError || itemsError) throw new Error(propsError?.message || itemsError?.message || "Could not load the preview.");
      for (const p of (props ?? []) as PropertyRow[]) properties.set(p.ref_no, p);
      for (const item of (items ?? []) as ItemRow[]) {
        if (!latestItems.has(item.ref_no)) latestItems.set(item.ref_no, item);
        if (
          (["pending_owner", "approved_by_owner", "approved_by_admin"].includes(item.status)) &&
          !openItems.has(item.ref_no)
        ) {
          openItems.set(item.ref_no, item);
        }
      }
    }

    return refs.map((ref_no): IkmanPreviewRow => {
      const property = properties.get(ref_no) ?? null;
      const open = openItems.get(ref_no) ?? null;
      const latest = latestItems.get(ref_no) ?? null;

      if (!property) {
        return {
          ref_no,
          disposition: "not_found",
          defaultInclude: false,
          property_id: null,
          property_status: null,
          owner_id: null,
          owner_name: null,
          property_type: null,
          opportunity_type: null,
          city: null,
          existing_item_id: latest?.id ?? null,
          existing_status: latest?.status ?? null,
          note: "No matching listing.",
        };
      }

      const owner_id = property.created_by;
      const owner_name = property.created_by_name;
      const base = {
        ref_no,
        property_id: property.id,
        property_status: property.status,
        owner_id,
        owner_name,
        property_type: property.property_type,
        opportunity_type: property.opportunity_type,
        city: property.city,
        existing_item_id: open?.id ?? latest?.id ?? null,
        existing_status: (open?.status ?? latest?.status ?? null) as IkmanItemStatus | null,
      };

      if (property.status !== "Active") {
        return {
          ...base,
          disposition: "not_active",
          defaultInclude: false,
          note: `Listing status is ${property.status}.`,
        };
      }

      if (!owner_id && !owner_name) {
        return {
          ...base,
          disposition: "no_owner",
          defaultInclude: false,
          note: "Listing has no creator to decide.",
        };
      }

      if (open?.status === "pending_owner") {
        return {
          ...base,
          disposition: "pending_owner",
          defaultInclude: false,
          note: "Already waiting on the owner.",
        };
      }

      if (open?.status === "approved_by_owner" || open?.status === "approved_by_admin") {
        return {
          ...base,
          disposition: "pending_admin",
          defaultInclude: false,
          note: open.status === "approved_by_admin" ? "Admin approved, ready to republish." : "Waiting for admin approval.",
        };
      }

      if (latest?.status === "declined_by_owner" || latest?.status === "declined_by_admin") {
        return {
          ...base,
          disposition: "suppressed",
          defaultInclude: false,
          note: "Previously marked not to republish. Force-include to ask again.",
        };
      }

      if (latest?.status === "republished") {
        return {
          ...base,
          disposition: "recently_done",
          defaultInclude: false,
          note: "Already marked republished. Force-include if it expired again.",
        };
      }

      return {
        ...base,
        disposition: "new",
        defaultInclude: true,
        note: "Will send to owner for an Ikman republish decision.",
      };
    });
  });
}

export type EnqueueIkmanInput = {
  rawText: string;
  /** Refs Admin chose to send/force to owners. */
  includeRefs: string[];
  notes?: string;
};

export async function enqueueIkmanBatch(
  input: EnqueueIkmanInput,
): Promise<ActionResult<{ batchId: string; enqueued: number; skipped: number }>> {
  return toResult(async () => {
    const profile = await requireAdmin();
    const refs = [...new Set(input.includeRefs.map((r) => r.trim().toUpperCase()).filter(Boolean))];
    if (!refs.length) throw new Error("Select at least one listing to send to owners.");

    const preview = await previewIkmanPaste(input.rawText);
    if (!preview.ok) throw new Error(preview.error);
    const byRef = new Map(preview.data.map((r) => [r.ref_no, r]));

    const toEnqueue: IkmanPreviewRow[] = [];
    for (const ref of refs) {
      const row = byRef.get(ref);
      if (!row) throw new Error(`${ref} was not in the parsed paste.`);
      if (row.disposition === "not_found" || row.disposition === "not_active" || row.disposition === "no_owner") {
        throw new Error(`${ref} cannot be enqueued (${row.note}).`);
      }
      if (row.disposition === "pending_owner" || row.disposition === "pending_admin") {
        continue; // already open — skip silently on confirm
      }
      // new | suppressed | recently_done (force-include)
      toEnqueue.push(row);
    }

    const supabase = await createClient();
    const parsedCount = extractIkmanRefNos(input.rawText).length;
    const skipped = Math.max(0, parsedCount - toEnqueue.length);

    const { data: batch, error: batchErr } = await supabase
      .from("ikman_republish_batches")
      .insert({
        created_by: profile.id,
        created_by_name: profile.display_name,
        raw_text: input.rawText.slice(0, 200_000),
        parsed_ref_count: parsedCount,
        enqueued_count: toEnqueue.length,
        skipped_count: skipped,
        notes: input.notes?.trim() || null,
      })
      .select("id")
      .single();
    if (batchErr || !batch) throw new Error(batchErr?.message || "Could not create batch.");

    // Cancel prior declined rows we are force-replacing so history stays clear.
    const forceRefs = toEnqueue
      .filter((r) => r.disposition === "suppressed" && r.existing_item_id)
      .map((r) => r.existing_item_id!) ;
    if (forceRefs.length) {
      await supabase
        .from("ikman_republish_items")
        .update({ status: "cancelled", suppressed_until: null })
        .in("id", forceRefs)
        .in("status", ["declined_by_owner", "declined_by_admin"]);
    }

    if (toEnqueue.length) {
      const { error: insertErr } = await supabase.from("ikman_republish_items").insert(
        toEnqueue.map((r) => ({
          batch_id: batch.id,
          ref_no: r.ref_no,
          property_id: r.property_id,
          owner_id: r.owner_id,
          owner_name: r.owner_name,
          status: "pending_owner" as const,
          suppressed_until: null,
        })),
      );
      if (insertErr) throw new Error(insertErr.message);
    }

    await logAudit({
      category: "queue",
      action: "ikman_republish_batch",
      actorName: profile.display_name,
      actorKind: "staff",
      subjectType: "ikman_batch",
      subjectId: batch.id,
      subjectLabel: toEnqueue[0]?.ref_no ?? "Ikman batch",
      summary: `Imported ${parsedCount} refs, sent ${toEnqueue.length} to owners`,
      details: {
        refs: toEnqueue.map((r) => r.ref_no),
        skipped,
        include: toEnqueue.length,
      },
    });

    revalidateIkman();
    return { batchId: batch.id, enqueued: toEnqueue.length, skipped };
  });
}

export async function decideIkmanItem(
  itemId: string,
  decision: IkmanDecision,
  note?: string,
): Promise<ActionResult> {
  return toResult(async () => {
    await requireProfile();
    if (!IKMAN_DECISIONS.includes(decision)) throw new Error("Choose a valid Ikman decision.");
    const supabase = await createClient();
    const { error } = await supabase.rpc("decide_ikman_request", {
      p_item_id: itemId, p_decision: decision, p_note: note?.trim() || null,
    });
    if (error) throw new Error(error.message);
    revalidateIkman();
  });
}

export async function reviewIkmanItem(itemId: string, approve: boolean, note?: string, figures?: IkmanPerformanceInput): Promise<ActionResult> {
  return toResult(async () => {
    await requireAdmin();
    if (typeof approve !== "boolean") throw new Error("Choose approve or decline.");
    const supabase = await createClient();
    const { error } = await supabase.rpc(figures ? "review_ikman_request_with_performance" : "review_ikman_request", {
      p_item_id: itemId, p_approve: approve, p_note: note?.trim() || null,
      ...(figures ? validateIkmanPerformance(figures) : {}),
    });
    if (error) throw new Error(error.message);
    revalidateIkman();
  });
}

export async function markIkmanRepublished(itemIds: string[]): Promise<ActionResult<{ count: number }>> {
  return toResult(async () => {
    await requireAdmin();
    const ids = [...new Set(itemIds.filter(Boolean))];
    if (!ids.length) throw new Error("Select at least one listing.");
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("complete_ikman_requests", { p_item_ids: ids });
    if (error) throw new Error(error.message);
    revalidateIkman();
    return { count: Number(data) };
  });
}

export async function forceReaskIkmanItem(itemId: string): Promise<ActionResult> {
  return toResult(async () => {
    const profile = await requireAdmin();
    const supabase = await createClient();

    const { data: item, error } = await supabase
      .from("ikman_republish_items")
      .select("id, ref_no, status, property_id, owner_id, owner_name")
      .eq("id", itemId)
      .maybeSingle();
    if (error || !item) throw new Error(error?.message || "Item not found.");
    if (!["declined_by_owner", "declined_by_admin"].includes(item.status)) {
      throw new Error("Only declined items can be force re-asked.");
    }

    const { data: open } = await supabase
      .from("ikman_republish_items")
      .select("id")
      .eq("ref_no", item.ref_no)
      .in("status", ["pending_owner", "approved_by_owner", "approved_by_admin"])
      .maybeSingle();
    if (open) throw new Error("This listing already has an open Ikman request.");

    await supabase
      .from("ikman_republish_items")
      .update({ status: "cancelled", suppressed_until: null })
      .eq("id", item.id);

    const { data: batch, error: batchErr } = await supabase
      .from("ikman_republish_batches")
      .insert({
        created_by: profile.id,
        created_by_name: profile.display_name,
        raw_text: null,
        parsed_ref_count: 1,
        enqueued_count: 1,
        skipped_count: 0,
        notes: `Force re-ask for ${item.ref_no}`,
      })
      .select("id")
      .single();
    if (batchErr || !batch) throw new Error(batchErr?.message || "Could not create batch.");

    const { error: insErr } = await supabase.from("ikman_republish_items").insert({
      batch_id: batch.id,
      ref_no: item.ref_no,
      property_id: item.property_id,
      owner_id: item.owner_id,
      owner_name: item.owner_name,
      status: "pending_owner",
    });
    if (insErr) throw new Error(insErr.message);

    await logAudit({
      category: "queue",
      action: "ikman_republish_force_reask",
      actorName: profile.display_name,
      actorKind: "staff",
      subjectType: "property",
      subjectLabel: item.ref_no,
      summary: `Force re-asked Ikman republish for ${item.ref_no}`,
    });

    revalidateIkman();
  });
}

export type IkmanListItem = {
  id: string;
  ref_no: string;
  status: IkmanItemStatus;
  owner_id: string | null;
  owner_name: string | null;
  owner_decision: IkmanDecision | null;
  admin_reviewed_at: string | null;
  admin_reviewed_by_name: string | null;
  admin_review_note: string | null;
  owner_note: string | null;
  owner_decided_at: string | null;
  created_at: string;
  updated_at: string | null;
  batch_id: string | null;
  admin_completed_at: string | null;
  admin_completed_by_name: string | null;
  property_type: string | null;
  opportunity_type: string | null;
  city: string | null;
  listing_status: string | null;
};

export type IkmanBatchRow = {
  id: string;
  created_at: string;
  created_by_name: string | null;
  parsed_ref_count: number;
  enqueued_count: number;
  skipped_count: number;
  notes: string | null;
};

export type IkmanAuditEvent = {
  id: string | number;
  occurred_at: string;
  action: string;
  actor_name: string | null;
  subject_label: string | null;
  summary: string | null;
  details: unknown;
};

export type IkmanHistoryResult = {
  items: IkmanListItem[];
  batches: IkmanBatchRow[];
  events: IkmanAuditEvent[];
  total: number;
  eventsTotal: number;
  statusCounts: Record<IkmanItemStatus, number>;
};

export async function listIkmanItems(
  status: IkmanItemStatus | IkmanItemStatus[],
  opts?: { ownerOnly?: boolean },
): Promise<IkmanListItem[]> {
  const profile = await requireProfile();
  const statuses = Array.isArray(status) ? status : [status];
  const supabase = await createClient();
  // Disambiguate: items have FKs on both property_id and ref_no.
  const select =
    "id, ref_no, status, owner_id, owner_name, owner_decision, admin_reviewed_at, admin_reviewed_by_name, admin_review_note, owner_note, owner_decided_at, created_at, updated_at, batch_id, admin_completed_at, admin_completed_by_name, property:properties!property_id(property_type, opportunity_type, city, status)";

  if (opts?.ownerOnly || profile.role !== "Admin") {
    // Match RLS: owner_id OR owner_name (name match is not limited to null owner_id).
    const [{ data: byId }, { data: byName }] = await Promise.all([
      supabase
        .from("ikman_republish_items")
        .select(select)
        .in("status", statuses)
        .eq("owner_id", profile.id)
        .order("created_at", { ascending: false })
        .limit(200),
      supabase
        .from("ikman_republish_items")
        .select(select)
        .in("status", statuses)
        .eq("owner_name", profile.display_name)
        .order("created_at", { ascending: false })
        .limit(200),
    ]);

    const merged = [...(byId ?? []), ...(byName ?? [])];
    const seen = new Set<string>();
    return merged
      .filter((r) => {
        if (seen.has(r.id)) return false;
        seen.add(r.id);
        return true;
      })
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .map(mapListItem);
  }

  const { data, error } = await supabase
    .from("ikman_republish_items")
    .select(select)
    .in("status", statuses)
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw new Error(error.message);
  return (data ?? []).map(mapListItem);
}

function mapListItem(row: {
  id: string;
  ref_no: string;
  status: IkmanItemStatus;
  owner_id: string | null;
  owner_name: string | null;
  owner_decision: IkmanDecision | null;
  admin_reviewed_at: string | null;
  admin_reviewed_by_name: string | null;
  admin_review_note: string | null;
  owner_note: string | null;
  owner_decided_at: string | null;
  created_at: string;
  updated_at?: string | null;
  batch_id?: string | null;
  admin_completed_at?: string | null;
  admin_completed_by_name?: string | null;
  property:
    | {
        property_type: string | null;
        opportunity_type: string | null;
        city: string | null;
        status: string | null;
      }
    | {
        property_type: string | null;
        opportunity_type: string | null;
        city: string | null;
        status: string | null;
      }[]
    | null;
}): IkmanListItem {
  const property = Array.isArray(row.property) ? row.property[0] : row.property;
  return {
    id: row.id,
    ref_no: row.ref_no,
    status: row.status,
    owner_id: row.owner_id,
    owner_name: row.owner_name,
    owner_decision: row.owner_decision,
    admin_reviewed_at: row.admin_reviewed_at,
    admin_reviewed_by_name: row.admin_reviewed_by_name,
    admin_review_note: row.admin_review_note,
    owner_note: row.owner_note,
    owner_decided_at: row.owner_decided_at,
    created_at: row.created_at,
    updated_at: row.updated_at ?? null,
    batch_id: row.batch_id ?? null,
    admin_completed_at: row.admin_completed_at ?? null,
    admin_completed_by_name: row.admin_completed_by_name ?? null,
    property_type: property?.property_type ?? null,
    opportunity_type: property?.opportunity_type ?? null,
    city: property?.city ?? null,
    listing_status: property?.status ?? null,
  };
}

const IKMAN_AUDIT_ACTIONS = [
  "ikman_ad_figures_updated",
  "ikman_republish_batch",
  "ikman_republish_approved",
  "ikman_republish_declined",
  "ikman_republish_completed",
  "ikman_republish_force_reask",
  "ikman_republish_admin_approved",
  "ikman_republish_admin_declined",
] as const;

/** Full history for Admin analysis: all item statuses + import batches + audit actions. */
export async function loadIkmanHistory(opts: {
  status?: string;
  q?: string;
  page?: number;
  eventsPage?: number;
  pageSize?: number;
}): Promise<IkmanHistoryResult> {
  await requireAdmin();
  const supabase = await createClient();
  const pageSize = opts.pageSize ?? 50;
  const page = Math.max(1, opts.page ?? 1);
  const eventsPage = Math.max(1, opts.eventsPage ?? 1);
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;
  const eventsFrom = (eventsPage - 1) * pageSize;
  const eventsTo = eventsFrom + pageSize - 1;
  const q = (opts.q ?? "").replace(/[%_,()"\\]/g, " ").trim();
  const status = opts.status?.trim() as IkmanItemStatus | "" | undefined;
  const statusFilter =
    status && IKMAN_ITEM_STATUSES.includes(status as IkmanItemStatus)
      ? (status as IkmanItemStatus)
      : null;

  const select =
    "id, ref_no, status, owner_id, owner_name, owner_decision, admin_reviewed_at, admin_reviewed_by_name, admin_review_note, owner_note, owner_decided_at, created_at, updated_at, batch_id, admin_completed_at, admin_completed_by_name, property:properties!property_id(property_type, opportunity_type, city, status)";

  let itemsQuery = supabase
    .from("ikman_republish_items")
    .select(select, { count: "exact" })
    .order("created_at", { ascending: false })
    .range(from, to);
  if (statusFilter) itemsQuery = itemsQuery.eq("status", statusFilter);
  if (q) {
    itemsQuery = itemsQuery.or(
      `ref_no.ilike.%${q}%,owner_name.ilike.%${q}%,owner_note.ilike.%${q}%,admin_completed_by_name.ilike.%${q}%`,
    );
  }

  let eventsQuery = supabase
    .from("audit_log")
    .select(
      "id, occurred_at, action, actor_name, subject_label, summary, details",
      { count: "exact" },
    )
    .in("action", [...IKMAN_AUDIT_ACTIONS])
    .order("occurred_at", { ascending: false })
    .range(eventsFrom, eventsTo);
  if (q) {
    eventsQuery = eventsQuery.or(
      `actor_name.ilike.%${q}%,subject_label.ilike.%${q}%,summary.ilike.%${q}%,action.ilike.%${q}%`,
    );
  }

  const [itemsRes, batchesRes, eventsRes, statusResult] = await Promise.all([
    itemsQuery,
    supabase
      .from("ikman_republish_batches")
      .select(
        "id, created_at, created_by_name, parsed_ref_count, enqueued_count, skipped_count, notes",
      )
      .order("created_at", { ascending: false })
      .limit(50),
    eventsQuery,
    supabase.rpc("ikman_history_status_counts"),
  ]);

  if (itemsRes.error) throw new Error(itemsRes.error.message);
  if (batchesRes.error) throw new Error(batchesRes.error.message);
  if (eventsRes.error) throw new Error(eventsRes.error.message);

  if (statusResult.error) throw new Error(statusResult.error.message);
  const statusCounts = statusResult.data as Record<IkmanItemStatus, number>;

  return {
    items: (itemsRes.data ?? []).map(mapListItem),
    batches: (batchesRes.data ?? []) as IkmanBatchRow[],
    events: (eventsRes.data ?? []) as IkmanAuditEvent[],
    total: itemsRes.count ?? 0,
    eventsTotal: eventsRes.count ?? 0,
    statusCounts,
  };
}

export async function loadIkmanHistoryCounts(): Promise<Record<IkmanItemStatus, number>> {
  await requireAdmin();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("ikman_history_status_counts");
  if (error) throw new Error(error.message || "Could not load history counts.");
  return data as Record<IkmanItemStatus, number>;
}

export async function countIkmanQueues(): Promise<{
  pendingOwner: number;
  readyAdmin: number;
  myPending: number;
}> {
  const profile = await requireProfile();
  const supabase = await createClient();

  if (profile.role === "Admin") {
    const [owner, ready, mine] = await Promise.all([
      supabase
        .from("ikman_republish_items")
        .select("id", { count: "exact", head: true })
        .eq("status", "pending_owner"),
      supabase
        .from("ikman_republish_items")
        .select("id", { count: "exact", head: true })
        .eq("status", "approved_by_admin"),
      supabase
        .from("ikman_republish_items")
        .select("id", { count: "exact", head: true })
        .eq("status", "pending_owner")
        .eq("owner_id", profile.id),
    ]);
    return {
      pendingOwner: owner.count ?? 0,
      readyAdmin: ready.count ?? 0,
      myPending: mine.count ?? 0,
    };
  }

  // Deduped count: fetch ids matched by owner_id or owner_name.
  const [{ data: byId }, { data: byName }] = await Promise.all([
    supabase
      .from("ikman_republish_items")
      .select("id")
      .eq("status", "pending_owner")
      .eq("owner_id", profile.id)
      .limit(500),
    supabase
      .from("ikman_republish_items")
      .select("id")
      .eq("status", "pending_owner")
      .eq("owner_name", profile.display_name)
      .limit(500),
  ]);
  const seen = new Set<string>();
  for (const row of [...(byId ?? []), ...(byName ?? [])]) seen.add(row.id);

  return {
    pendingOwner: 0,
    readyAdmin: 0,
    myPending: seen.size,
  };
}

export type MyIkmanRequest = Pick<IkmanListItem,
  "id" | "ref_no" | "status" | "owner_decision" | "owner_note" | "owner_decided_at" |
  "admin_reviewed_at" | "admin_reviewed_by_name" | "admin_review_note" |
  "admin_completed_at" | "admin_completed_by_name" | "created_at" | "property_type" | "opportunity_type" | "city"
>;

export async function loadMyIkmanRequests(opts: { status?: string; q?: string; page?: number }) {
  await requireProfile();
  const status = IKMAN_ITEM_STATUSES.includes(opts.status as IkmanItemStatus) ? opts.status! : "";
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("my_ikman_requests", {
    p_status: status, p_query: opts.q?.slice(0, 100) || "", p_page: Math.max(1, opts.page || 1),
  });
  if (error) throw new Error(error.message);
  return { ...(data as { rows: MyIkmanRequest[]; counts: Partial<Record<IkmanItemStatus, number>>; total: number; page: number }), status };
}

export async function loadIkmanApprovalPage(opts: { q?: string; page?: number }) {
  await requireAdmin();
  const supabase = await createClient();
  const page = Math.max(1, opts.page || 1);
  const q = (opts.q || "").replace(/[%_,()"\\]/g, " ").trim().slice(0, 100);
  let query = supabase.from("ikman_republish_items")
    .select("id, ref_no, owner_name, owner_decided_by_name, owner_note, owner_decided_at, created_at, property:properties!property_id(property_type, opportunity_type, city)", { count: "exact" })
    .eq("status", "approved_by_owner");
  if (q) query = query.or(`ref_no.ilike.%${q}%,owner_name.ilike.%${q}%,owner_note.ilike.%${q}%`);
  const { data, error, count } = await query.order("owner_decided_at", { ascending: false }).order("id").range((page - 1) * 25, page * 25 - 1);
  if (error) throw new Error(error.message);
  return { rows: data ?? [], total: count ?? 0, page };
}

export async function loadIkmanQueueCounts() {
  await requireAdmin();
  const supabase = await createClient();
  const { count, error } = await supabase.from("ikman_republish_items")
    .select("id", { count: "exact", head: true }).eq("status", "pending_owner");
  if (error) throw new Error(error.message || "Unable to load Ikman queue counts. Check that database migrations 0091 and 0092 have been applied.");
  return { pending: count ?? 0 };
}
