"use server";

import { revalidatePath } from "next/cache";
import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import type { CrmDashboardData } from "@/lib/crm-dashboard";
import { CRM_CALL_TYPES, type CrmCallType, type CrmContactSuggestion, type CrmDeal, type CrmLegalNote, type CrmMember } from "@/lib/crm";
import {
  APPOINTMENT_STATUSES, CRM_CALL_STATUSES, CRM_CONTACT_SOURCES, CRM_INQUIRY_STATUSES, CRM_PRIORITIES, CRM_TAB_STAGES, crmMonth, crmWeek, shiftCrmDay, validCrmDay, hasCrmRequirements, normalizeCrmFilters, crmPhoneKey,
  type CrmCalendarData, type CrmCalendarEvent, type CrmCase, type CrmCommand, type CrmDetail, type CrmMatch, type CrmResult, type CrmTab,
  type CrmClient, type CrmClientDetail, type CrmCallRecord, type CrmContactCommand, type CrmContactSaved, type CrmEvent,
} from "@/lib/crm";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Keep raw spreadsheet import metadata out of routine page/search downloads.
const CLIENT_COLUMNS = "id, customer_name, phone, contact_source, remarks, feedback, created_by_name, created_at, updated_at, call_type, company_name, phone_2, agent_phone_needs_review";
const COMMANDS: CrmCommand[] = ["create", "details", "promote", "inquiry", "inquiry_status", "inquiry_priority", "call", "call_update", "outside", "option", "remove_option", "appointment", "close", "reopen", "offer", "accept_offer", "legal_note", "mark_won"];

async function requireAdmin() {
  const profile = await requireProfile();
  if (profile.role !== "Admin") throw new Error("Only Admin can access CRM");
  return profile;
}

export async function getCrmDashboard(): Promise<CrmResult<CrmDashboardData>> {
  try {
    await requireAdmin();
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("crm_dashboard_summary");
    if (error) throw error;
    if (!data) throw new Error("Could not load CRM dashboard");
    return { ok: true, data: data as CrmDashboardData };
  } catch (error) { return { ok: false, error: message(error) }; }
}
export async function getCrmMembers(): Promise<CrmMember[]> {
  await requireAdmin();
  const supabase = await createClient();
  const { data, error } = await supabase.from("profiles").select("id, display_name").eq("active", true).in("role", ["Admin", "User"]).order("display_name").limit(250);
  if (error) throw error;
  return data ?? [];
}
export async function getCrmLegalNotes(caseId: string, page = 0): Promise<CrmResult<{ rows: CrmLegalNote[]; hasMore: boolean }>> {
  try {
    await requireAdmin();
    if (!UUID.test(caseId) || !Number.isInteger(page) || page < 0 || page > 10000) throw new Error("Invalid legal history request");
    const supabase = await createClient();
    const { data, error } = await supabase.from("crm_legal_notes").select("id, note, actor_name, created_at").eq("case_id", caseId).order("created_at", { ascending: false }).order("id").range(page * 25, page * 25 + 25);
    if (error) throw error;
    return { ok: true, data: { rows: (data ?? []).slice(0, 25), hasMore: (data?.length ?? 0) > 25 } };
  } catch (error) { return { ok: false, error: message(error) }; }
}
function message(error: unknown): string {
  const raw = error && typeof error === "object" && "message" in error ? String(error.message) : "Could not save CRM changes";
  if (/company_name|phone_2|agent_phone_needs_review|agent_import_/i.test(raw)) return "Agent directory setup is pending. Apply database migration 0085_crm_agent_import.sql.";
  if (raw.includes("Choose Existing Client")) return "This phone number already belongs to an existing contact. Use that contact's record.";
  if (/crm_deals|crm_legal_notes|call_type|member_id|member_name/i.test(raw)) return "CRM sale workflow setup is pending. Apply database migration 0084_crm_call_to_sale_workflow.sql.";
  if (/phone_key|crm_client_events\.details|crm_calls\.updated_at/i.test(raw)) return "CRM update is pending. Apply database migration 0072_crm_audit_fixes.sql.";
  if (/crm_clients|crm_contact_mutate|client_id.*schema cache/i.test(raw)) return "Client and call setup is pending. Apply database migration 0070_crm_clients_and_calls.sql.";
  if (/crm_calls\.status|call_status.*schema cache/i.test(raw)) return "Calendar setup is pending. Apply database migration 0069_crm_calendar_calls.sql.";
  if (/crm_(cases|mutate|find_matches).*does not exist|schema cache|relation .*crm_.*does not exist/i.test(raw)) {
    return "CRM setup is pending. Apply database migration 0064_admin_crm.sql.";
  }
  return raw;
}
function textField(data: Record<string, unknown>, key: string, max = 8000) {
  const value = data[key];
  if (value !== undefined && typeof value !== "string") throw new Error(`Invalid ${key.replaceAll("_", " ")}`);
  if (typeof value === "string" && value.length > max) throw new Error(`${key.replaceAll("_", " ")} is too long`);
}
function contactSearch(term: string): string {
  const phone = crmPhoneKey(term);
  return `customer_name.ilike.%${term}%,phone.ilike.%${term}%` + (phone.length >= 2 ? `,phone_key.ilike.%${phone}%` : "");
}

export async function listCrmCases(tab: CrmTab, q: string, page: number, clientId?: string) {
  await requireAdmin();
  if (!Object.hasOwn(CRM_TAB_STAGES, tab)) throw new Error("Invalid CRM tab");
  const supabase = await createClient();
  const currentPage = Math.max(1, Math.min(10_000, Math.floor(page) || 1));
  let query = supabase.from("crm_cases").select("*", { count: "exact" });
  query = query.neq("stage", "call");
  if (clientId) { if (!UUID.test(clientId)) throw new Error("Invalid client"); query = query.eq("client_id", clientId); }
  const stages = CRM_TAB_STAGES[tab];
  if (stages.length) query = query.in("stage", stages);
  const term = q.replace(/[^\p{L}\p{N} +@.-]/gu, " ").trim().slice(0, 150);
  if (term) query = query.or(contactSearch(term));
  const { data, count, error } = await query.order("updated_at", { ascending: false }).order("id").range((currentPage - 1) * 25, currentPage * 25 - 1);
  if (error) throw new Error(message(error));
  return { rows: (data ?? []) as CrmCase[], total: count ?? 0 };
}

export async function getCrmDetail(id: string): Promise<CrmDetail> {
  await requireAdmin();
  if (!UUID.test(id)) throw new Error("Invalid client record");
  const supabase = await createClient();
  const results = await Promise.all([
    supabase.from("crm_cases").select("*").eq("id", id).single(),
    supabase.from("crm_options").select("*").eq("case_id", id).order("match_percent", { ascending: false, nullsFirst: false }).order("created_at"),
    supabase.from("crm_appointments").select("*").eq("case_id", id).order("scheduled_at", { ascending: false }),
    supabase.from("crm_calls").select("*").eq("case_id", id).order("called_at", { ascending: false }),
    supabase.from("crm_events").select("id, action, note, details, actor_name, occurred_at").eq("case_id", id).order("occurred_at", { ascending: false }).order("id", { ascending: false }).limit(50),
    supabase.from("crm_deals").select("*").eq("case_id", id).maybeSingle(),
  ]);
  for (const result of results) if (result.error) throw new Error(message(result.error));
  return { record: results[0].data, options: results[1].data, appointments: results[2].data, calls: results[3].data, events: results[4].data, deal: results[5].data as CrmDeal | null } as CrmDetail;
}

export async function listCrmClients(q: string, page: number) {
  await requireAdmin();
  const supabase = await createClient();
  const term = q.replace(/[^\p{L}\p{N} +@.-]/gu, " ").trim().slice(0, 150);
  const currentPage = Math.max(1, Math.min(10_000, Math.floor(page) || 1));
  let query = supabase.from("crm_clients").select(CLIENT_COLUMNS, { count: "exact" });
  if (term) query = query.or(contactSearch(term));
  const { data, count, error } = await query.order("updated_at", { ascending: false }).order("id").range((currentPage - 1) * 25, currentPage * 25 - 1);
  if (error) throw new Error(message(error));
  return { rows: (data ?? []) as CrmClient[], total: count ?? 0 };
}

export async function listCrmCalls(q: string, page: number, clientId?: string) {
  await requireAdmin();
  if (clientId && !UUID.test(clientId)) throw new Error("Invalid client");
  const supabase = await createClient();
  const currentPage = Math.max(1, Math.min(10_000, Math.floor(page) || 1));
  const term = q.replace(/[^\p{L}\p{N} +@.-]/gu, " ").trim().slice(0, 150);
  let query = supabase.from("crm_calls").select("*, crm_clients!inner(customer_name, phone)", { count: "exact" });
  if (term) query = query.or(contactSearch(term), { referencedTable: "crm_clients" });
  if (clientId) query = query.eq("client_id", clientId);
  const { data, count, error } = await query.order("called_at", { ascending: false }).order("id").range((currentPage - 1) * 25, currentPage * 25 - 1);
  if (error) throw new Error(message(error));
  const rows = (data ?? []).map((row) => {
    const parent = (Array.isArray(row.crm_clients) ? row.crm_clients[0] : row.crm_clients) as { customer_name: string; phone: string };
    return { ...row, ...parent } as CrmCallRecord;
  });
  return { rows, total: count ?? 0 };
}

export async function getCrmClient(id: string): Promise<CrmResult<CrmClientDetail>> {
  try {
    await requireAdmin();
    if (!UUID.test(id)) throw new Error("Invalid client");
    const supabase = await createClient();
    const [client, calls, inquiries] = await Promise.all([
      supabase.from("crm_clients").select(CLIENT_COLUMNS).eq("id", id).single(),
      supabase.from("crm_calls").select("id", { count: "exact", head: true }).eq("client_id", id),
      supabase.from("crm_cases").select("id", { count: "exact", head: true }).eq("client_id", id).neq("stage", "call"),
    ]);
    for (const result of [client, calls, inquiries]) if (result.error) throw result.error;
    return { ok: true, data: { record: client.data as CrmClient, callCount: calls.count ?? 0, inquiryCount: inquiries.count ?? 0 } };
  } catch (error) { return { ok: false, error: message(error) }; }
}

export async function getCrmCall(id: string): Promise<CrmResult<CrmCallRecord>> {
  try {
    await requireAdmin();
    if (!UUID.test(id)) throw new Error("Invalid call");
    const supabase = await createClient();
    const { data, error } = await supabase.from("crm_calls").select("*, crm_clients!inner(customer_name, phone)").eq("id", id).single();
    if (error) throw error;
    const parent = (Array.isArray(data.crm_clients) ? data.crm_clients[0] : data.crm_clients) as { customer_name: string; phone: string };
    return { ok: true, data: { ...data, ...parent } as CrmCallRecord };
  } catch (error) { return { ok: false, error: message(error) }; }
}

export async function searchCrmInquiries(clientId: string, term = "", page = 0): Promise<CrmResult<{ rows: Pick<CrmCase, "id" | "title">[]; hasMore: boolean }>> {
  try {
    await requireAdmin();
    if (!UUID.test(clientId) || !Number.isInteger(page) || page < 0 || page > 10_000) throw new Error("Invalid inquiry search");
    const supabase = await createClient();
    let query = supabase.from("crm_cases").select("id, title").eq("client_id", clientId).is("closed_at", null).neq("stage", "call").eq("inquiry_status", "Active");
    const text = term.replace(/[^\p{L}\p{N} .-]/gu, " ").trim().slice(0, 100);
    if (text) query = query.ilike("title", `%${text}%`);
    const { data, error } = await query.order("updated_at", { ascending: false }).order("id").range(page * 25, page * 25 + 25);
    if (error) throw error;
    return { ok: true, data: { rows: (data ?? []).slice(0, 25), hasMore: (data?.length ?? 0) > 25 } };
  } catch (error) { return { ok: false, error: message(error) }; }
}

export async function getCrmHistory(scope: "client" | "call" | "inquiry", id: string, page = 0): Promise<CrmResult<{ rows: CrmEvent[]; hasMore: boolean }>> {
  try {
    await requireAdmin();
    if (!["client", "call", "inquiry"].includes(scope) || !UUID.test(id) || !Number.isInteger(page) || page < 0 || page > 100_000) throw new Error("Invalid history request");
    const supabase = await createClient();
    const { data, error } = await supabase.from(scope === "inquiry" ? "crm_events" : "crm_client_events")
      .select("id, action, note, details, actor_name, occurred_at").eq(scope === "inquiry" ? "case_id" : scope === "client" ? "client_id" : "call_id", id)
      .order("occurred_at", { ascending: false }).order("id", { ascending: false }).range(page * 50, page * 50 + 50);
    if (error) throw error;
    return { ok: true, data: { rows: (data ?? []).slice(0, 50) as CrmEvent[], hasMore: (data?.length ?? 0) > 50 } };
  } catch (error) { return { ok: false, error: message(error) }; }
}

export async function mutateCrmContact(command: CrmContactCommand, id: string | null, input: Record<string, unknown>): Promise<CrmResult<CrmContactSaved>> {
  try {
    await requireAdmin();
    if (!["record_call", "client_details", "convert_call", "update_call", "link_call", "book_appointment"].includes(command)) throw new Error("Invalid client or call action");
    if ((command !== "record_call" || id !== null) && (!id || !UUID.test(id))) throw new Error("Invalid client or call");
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Invalid CRM data");
    const data = { ...input };
    for (const key of ["call_notes", "remarks", "feedback"]) textField(data, key);
    for (const key of ["called_at", "expected_updated_at"]) {
      textField(data, key, 50);
      if (data[key] && !Number.isFinite(Date.parse(String(data[key])))) throw new Error("Enter a valid date and time");
    }
    if (command === "client_details" || command === "record_call" && !id) {
      textField(data, "customer_name", 200); textField(data, "phone", 40);
      data.customer_name = String(data.customer_name ?? "").trim(); data.phone = String(data.phone ?? "").trim();
      if (!data.customer_name) throw new Error("Customer name is required");
      if (!/^[+\d ()-]+$/.test(String(data.phone)) || String(data.phone).replace(/\D/g, "").length < 7) throw new Error("Enter a valid customer phone number");
    }
    if (data.contact_source !== undefined) {
      if (data.contact_source !== null && typeof data.contact_source !== "string") throw new Error("Choose a valid contact source");
      const source = String(data.contact_source ?? "").trim();
      if (source && !CRM_CONTACT_SOURCES.includes(source as typeof CRM_CONTACT_SOURCES[number])) throw new Error("Choose a valid contact source");
      data.contact_source = source || null;
    }
    if (data.case_id && (typeof data.case_id !== "string" || !UUID.test(data.case_id))) throw new Error("Choose a valid inquiry");
    if (data.call_type !== undefined && !CRM_CALL_TYPES.includes(data.call_type as typeof CRM_CALL_TYPES[number])) throw new Error("Choose Direct call or Agent call");
    if (command === "book_appointment") {
      if (!/^C7-\d+$/.test(String(data.ref_no ?? "").trim().toUpperCase()) || !UUID.test(String(data.member_id ?? "")) || !Number.isFinite(Date.parse(String(data.scheduled_at ?? "")))) throw new Error("Choose a property, appointment date and time, and member");
      data.ref_no = String(data.ref_no).trim().toUpperCase();
      textField(data, "notes");
    }
    if (command === "link_call" && !data.case_id) throw new Error("Choose an existing inquiry");
    if (command === "record_call" || command === "update_call" && data.called_at) {
      if (!(command === "record_call" ? ["scheduled", "completed"] : CRM_CALL_STATUSES).includes(String(data.call_status) as typeof CRM_CALL_STATUSES[number]) || !["incoming", "outgoing"].includes(String(data.direction))) throw new Error("Choose a call direction and status");
      if (!data.called_at) throw new Error("Choose the call time");
      textField(data, "ref_no", 30);
      const ref = String(data.ref_no ?? "").trim().toUpperCase();
      if (ref && !/^C7-\d+$/.test(ref)) throw new Error("Use a reference such as C7-7983 or leave it blank");
      data.ref_no = ref;
    }
    if (command === "update_call" && !data.called_at && !["completed", "cancelled"].includes(String(data.call_status))) throw new Error("Choose completed or cancelled");
    if (command === "convert_call") { textField(data, "title", 200); data.title = String(data.title ?? "").trim() || "Property inquiry"; }
    const supabase = await createClient();
    const { data: saved, error } = await supabase.rpc("crm_contact_mutate", { p_action: command, p_id: id, p_data: data });
    if (error) throw error;
    revalidatePath("/app/crm");
    if (command === "book_appointment") revalidatePath("/app/properties", "layout");
    return { ok: true, data: saved as CrmContactSaved };
  } catch (error) { return { ok: false, error: message(error) }; }
}

export async function previewCrmMatches(input: unknown): Promise<CrmResult<CrmMatch[]>> {
  try {
    await requireAdmin();
    const filters = normalizeCrmFilters(input);
    if (!hasCrmRequirements(filters)) return { ok: true, data: [] };
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("crm_find_matches", { p_filters: filters });
    if (error) throw error;
    return { ok: true, data: (data ?? []) as CrmMatch[] };
  } catch (error) { return { ok: false, error: message(error) }; }
}

export async function searchCrmClients(term: string, callType?: CrmCallType): Promise<CrmResult<CrmContactSuggestion[]>> {
  try {
    await requireAdmin();
    if (callType !== undefined && !CRM_CALL_TYPES.includes(callType)) throw new Error("Choose Client Call or Agent Call");
    const query = term.replace(/[^\p{L}\p{N} +@.-]/gu, " ").trim().slice(0, 100);
    if (!query) return { ok: true, data: [] };
    const supabase = await createClient();
    let search = supabase.from("crm_clients").select("id, customer_name, phone, updated_at, call_type, contact_source, company_name, phone_2, agent_phone_needs_review")
      .or(contactSearch(query)+`,company_name.ilike.%${query}%,phone_2.ilike.%${query}%`);
    if (callType) search = search.eq("call_type", callType);
    if (callType === "agent") search = search.eq("agent_active", true);
    const { data, error } = await search.order("updated_at", { ascending: false }).limit(10);
    if (error) throw error;
    return { ok: true, data: data ?? [] };
  } catch (error) { return { ok: false, error: message(error) }; }
}

/** A bounded calendar period, independent of client-list filters and pagination. */
export async function getCrmCalendar(day: string, period: "week" | "month" = "week"): Promise<CrmResult<CrmCalendarData>> {
  try {
    await requireAdmin();
    if (!validCrmDay(day)) throw new Error("Choose a valid calendar date");
    if (period !== "week" && period !== "month") throw new Error("Choose a valid calendar view");
    const days = period === "month" ? crmMonth(day) : crmWeek(day);
    const start = `${days[0]}T00:00:00+05:30`;
    const end = `${shiftCrmDay(days[days.length - 1], 1)}T00:00:00+05:30`;
    const supabase = await createClient();
    const [calls, appointments, followUps] = await Promise.all([
      supabase.from("crm_calls").select("id, case_id, client_id, called_at, status, direction, crm_clients!inner(customer_name, phone)", { count: "exact" })
        .gte("called_at", start).lt("called_at", end).order("called_at").limit(500),
      supabase.from("crm_appointments").select("id, case_id, scheduled_at, status, crm_cases!inner(customer_name, phone, priority, client_id), crm_options!inner(label)", { count: "exact" })
        .gte("scheduled_at", start).lt("scheduled_at", end).order("scheduled_at").limit(500),
      supabase.from("crm_cases").select("id, client_id, stage, customer_name, phone, priority, next_follow_up_at", { count: "exact" })
        .is("closed_at", null).gte("next_follow_up_at", start).lt("next_follow_up_at", end).order("next_follow_up_at").limit(500),
    ]);
    for (const result of [calls, appointments, followUps]) if (result.error) throw result.error;
    type Parent = { customer_name: string; phone: string; priority: CrmCase["priority"]; client_id: string };
    const parent = (row: unknown) => (Array.isArray(row) ? row[0] : row) as Parent;
    const events: CrmCalendarEvent[] = [
      ...(calls.data ?? []).map((row) => ({ id: row.id, case_id: row.case_id, client_id: row.client_id, customer_name: parent(row.crm_clients).customer_name, phone: parent(row.crm_clients).phone, priority: "Normal" as const, at: row.called_at, kind: "call" as const, status: row.status, label: `${row.direction === "incoming" ? "Incoming" : "Outgoing"} call` })),
      ...(appointments.data ?? []).map((row) => ({ id: row.id, case_id: row.case_id, ...parent(row.crm_cases), at: row.scheduled_at, kind: "appointment" as const, status: row.status, label: `Viewing · ${((Array.isArray(row.crm_options) ? row.crm_options[0] : row.crm_options) as { label: string }).label}` })),
      ...(followUps.data ?? []).map((row) => ({ id: `follow-${row.id}`, case_id: row.stage === "call" ? null : row.id, client_id: row.client_id, customer_name: row.customer_name, phone: row.phone, priority: row.priority, at: row.next_follow_up_at!, kind: "follow_up" as const, status: "scheduled", label: "Follow-up due" })),
    ];
    return { ok: true, data: { events: events.sort((a, b) => Date.parse(a.at) - Date.parse(b.at)), truncated: [calls, appointments, followUps].some((r) => (r.count ?? 0) > 500) } };
  } catch (error) { return { ok: false, error: message(error) }; }
}

export async function mutateCrm(command: CrmCommand, caseId: string | null, input: Record<string, unknown>): Promise<CrmResult<string>> {
  try {
    await requireAdmin();
    if (!COMMANDS.includes(command)) throw new Error("Invalid CRM action");
    if (command !== "create" && (!caseId || !UUID.test(caseId))) throw new Error("Invalid client record");
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Invalid CRM data");
    const data = { ...input };
    for (const key of ["notes", "note", "remarks", "feedback", "reason", "description", "call_notes"]) textField(data, key);
    for (const key of ["option_id", "id", "call_id"]) if (data[key] && (typeof data[key] !== "string" || !UUID.test(data[key] as string))) throw new Error("Invalid CRM option or appointment");
    for (const key of ["next_follow_up_at", "called_at", "scheduled_at", "expected_updated_at", "expected_call_updated_at"]) {
      textField(data, key, 50);
      if (data[key] && !Number.isFinite(Date.parse(String(data[key])))) throw new Error("Enter a valid date and time");
    }
    if (command === "create" || command === "details") {
      if (data.contact_source !== undefined) {
        if (data.contact_source !== null && typeof data.contact_source !== "string") throw new Error("Choose a valid contact source");
        const source = typeof data.contact_source === "string" ? data.contact_source.trim() : "";
        if (source && !CRM_CONTACT_SOURCES.includes(source as typeof CRM_CONTACT_SOURCES[number])) throw new Error("Choose a valid contact source");
        data.contact_source = source || null;
      }
      textField(data, "customer_name", 200); textField(data, "phone", 40);
      const name = String(data.customer_name ?? "").trim();
      const phone = String(data.phone ?? "").trim();
      if (!name) throw new Error("Customer name is required");
      if (!/^[+\d ()-]+$/.test(phone) || phone.replace(/\D/g, "").length < 7) throw new Error("Enter a valid customer phone number");
      data.customer_name = name; data.phone = phone;
    }
    if (command === "create") {
      textField(data, "ref_no", 30);
      const ref = String(data.ref_no ?? "").trim().toUpperCase();
      if (ref && !/^C7-\d+$/.test(ref)) throw new Error("Use a reference such as C7-7983, or leave it blank for a general inquiry");
      data.ref_no = ref;
    }
    if (command === "inquiry") {
      data.filters = normalizeCrmFilters(data.filters);
      if (!hasCrmRequirements(data.filters as ReturnType<typeof normalizeCrmFilters>)) throw new Error("Enter at least one inquiry requirement");
      if (Object.hasOwn(data, "selected_property_ids")) {
        if (!Array.isArray(data.selected_property_ids) || data.selected_property_ids.length > 100 || data.selected_property_ids.some((id) => typeof id !== "string" || !UUID.test(id))) throw new Error("Select up to 100 matching properties");
        data.selected_property_ids = [...new Set(data.selected_property_ids)];
      }
    }
    if (command === "inquiry_status") {
      if (!CRM_INQUIRY_STATUSES.includes(data.inquiry_status as typeof CRM_INQUIRY_STATUSES[number])) throw new Error("Choose a valid inquiry status");
      if (data.inquiry_status === "Closed" || data.inquiry_status === "Lost") {
        if (data.inquiry_status === "Lost") data.stage = "closed_lost";
        if (!["closed_won", "closed_lost"].includes(String(data.stage))) throw new Error("Choose a closure outcome");
        if (!String(data.reason ?? "").trim()) throw new Error("Add a closure summary");
      }
    }
    if (command === "inquiry_priority" && !CRM_PRIORITIES.includes(data.priority as typeof CRM_PRIORITIES[number])) throw new Error("Choose a valid inquiry priority");
    if (command === "outside" && (!Number.isInteger(data.count) || Number(data.count) < 0 || Number(data.count) > 100)) throw new Error("Outside option count must be between 0 and 100");
    if (command === "option") {
      textField(data, "label", 200);
      if (!data.option_id || typeof data.offered !== "boolean") throw new Error("Choose a property option");
    }
    if (command === "appointment") {
      if (!data.option_id || !Number.isFinite(Date.parse(String(data.scheduled_at ?? ""))) || !UUID.test(String(data.member_id ?? ""))) throw new Error("Choose a property option, appointment date and time, and member");
      if (!APPOINTMENT_STATUSES.includes(data.status as typeof APPOINTMENT_STATUSES[number])) throw new Error("Choose an appointment status");
    }
    if (command === "offer") {
      if (!UUID.test(String(data.appointment_id ?? "")) || !["LKR", "USD"].includes(String(data.currency))) throw new Error("Choose an appointment and currency");
      for (const key of ["buyer_offer", "seller_expected", "settled_amount"]) {
        if (key === "settled_amount" && !data[key]) continue;
        if (!Number.isFinite(Number(data[key])) || Number(data[key]) <= 0) throw new Error("Enter valid positive offer amounts");
      }
    }
    if (command === "accept_offer") {
      if (![data.settled_amount, data.advance_amount].every((value) => Number.isFinite(Number(value)) && Number(value) > 0) || Number(data.advance_amount) > Number(data.settled_amount) || !Number.isFinite(Date.parse(String(data.advance_paid_at)))) throw new Error("Enter settlement, advance paid and payment date");
    }
    if (command === "legal_note" && !String(data.note ?? "").trim()) throw new Error("Enter a legal note");
    if (command === "mark_won" && !String(data.reason ?? "").trim()) throw new Error("Add sale completion notes");
    if (command === "call" && !["incoming", "outgoing"].includes(String(data.direction))) throw new Error("Choose a call direction");
    if ((command === "create" || command === "call" || command === "call_update") && data.call_status !== undefined && !CRM_CALL_STATUSES.includes(data.call_status as typeof CRM_CALL_STATUSES[number])) throw new Error("Choose a valid call status");
    if ((command === "create" || command === "call") && data.call_status === "cancelled") throw new Error("Choose scheduled or completed for a new call");
    if (command === "call_update" && data.call_status === "scheduled" && !data.called_at) throw new Error("Choose completed or cancelled");
    if (command === "create" && data.direction !== undefined && !["incoming", "outgoing"].includes(String(data.direction))) throw new Error("Choose a call direction");
    if (command === "call_update" && (!data.call_id || !data.call_status)) throw new Error("Choose a call and its status");
    const supabase = await createClient();
    const { data: id, error } = await supabase.rpc("crm_mutate", { p_action: command, p_case_id: caseId, p_data: data });
    if (error) throw error;
    revalidatePath("/app/crm");
    // Property history is fetched on demand; invalidate its standalone view as well.
    if (command === "appointment") revalidatePath("/app/properties", "layout");
    return { ok: true, data: String(id) };
  } catch (error) { return { ok: false, error: message(error) }; }
}
