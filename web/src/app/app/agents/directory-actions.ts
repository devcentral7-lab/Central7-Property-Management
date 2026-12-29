"use server";

import { revalidatePath } from "next/cache";
import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { crmPhoneKey } from "@/lib/crm";
import { AGENT_FILTERS, type AgentDirectoryCommand, type AgentDirectoryData, type AgentDirectoryResult, type AgentFilter, type DirectoryAgent } from "@/lib/agent-directory";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COLUMNS = "id, customer_name, company_name, phone, phone_2, agent_active, agent_phone_needs_review, updated_at";
async function requireAdmin() {
  const profile = await requireProfile();
  if (profile.role !== "Admin") throw new Error("Admin only");
}
function errorMessage(error: unknown) {
  const text = error && typeof error === "object" && "message" in error ? String(error.message) : "Could not save agent changes.";
  if (/already belongs|phone_key.*unique/i.test(text)) return "This phone number belongs to an existing contact. Edit that contact instead.";
  if (/agent_active|crm_manage_agent|crm_agent_directory_summary/i.test(text)) return "Agent management setup is pending. Apply database migration 0086_agent_directory_management.sql.";
  return text;
}

export async function loadAgentDirectory(q: string, filter: AgentFilter, page: number): Promise<AgentDirectoryData> {
  await requireAdmin();
  if (!AGENT_FILTERS.includes(filter)) throw new Error("Invalid agent filter");
  const currentPage = Number.isInteger(page) && page > 0 ? Math.min(page, 10000) : 1;
  const supabase = await createClient();
  let query = supabase.from("crm_clients").select(COLUMNS, { count: "exact" }).eq("call_type", "agent");
  if (filter !== "all") query = query.eq("agent_active", filter !== "archived");
  if (filter === "review") query = query.eq("agent_phone_needs_review", true);
  const term = q.replace(/[^\p{L}\p{N} +@.-]/gu, " ").trim().slice(0, 100);
  if (term) {
    const key = crmPhoneKey(term);
    query = query.or(`customer_name.ilike.%${term}%,company_name.ilike.%${term}%,phone.ilike.%${term}%,phone_2.ilike.%${term}%` + (key.length >= 2 ? `,phone_key.ilike.%${key}%` : ""));
  }
  const [list, summary] = await Promise.all([
    query.order("customer_name").order("id").range((currentPage - 1) * 25, currentPage * 25 - 1),
    supabase.rpc("crm_agent_directory_summary"),
  ]);
  if (list.error || summary.error) throw new Error(errorMessage(list.error ?? summary.error));
  return { rows: (list.data ?? []) as DirectoryAgent[], total: list.count ?? 0, stats: summary.data };
}

export async function manageDirectoryAgent(command: AgentDirectoryCommand, id: string | null, input: Record<string, unknown>): Promise<AgentDirectoryResult> {
  try {
    await requireAdmin();
    if (!["create", "update", "archive", "restore"].includes(command)) throw new Error("Invalid agent action");
    if (command !== "create" && (!id || !UUID.test(id))) throw new Error("Invalid agent");
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Invalid agent details");
    const data: Record<string, unknown> = {};
    if (command !== "create") {
      if (typeof input.expected_updated_at !== "string" || !Number.isFinite(Date.parse(input.expected_updated_at))) throw new Error("Refresh the page before saving this agent.");
      data.expected_updated_at = input.expected_updated_at;
    }
    if (command === "create" || command === "update") {
      for (const [field, max] of [["name", 200], ["company_name", 500], ["phone", 40], ["phone_2", 40]] as const) {
        if (typeof input[field] !== "string" || input[field].length > max) throw new Error(`Enter valid ${field.replaceAll("_", " ")}.`);
        data[field] = input[field].trim();
      }
      if (!data.name) throw new Error("Agent name is required.");
      for (const key of ["phone", "phone_2"]) {
        const phone = String(data[key]);
        if (key === "phone_2" && !phone) continue;
        if (!/^[+\d ()-]+$/.test(phone) || crmPhoneKey(phone).length < 7) throw new Error("Enter valid phone numbers.");
      }
      if (typeof input.phone_verified !== "boolean") throw new Error("Invalid phone verification.");
      data.phone_verified = input.phone_verified;
    }
    const supabase = await createClient();
    const { error } = await supabase.rpc("crm_manage_agent", { p_action: command, p_id: command === "create" ? null : id, p_data: data });
    if (error) throw error;
    revalidatePath("/app/agents"); revalidatePath("/app/crm");
    return { ok: true };
  } catch (error) { return { ok: false, error: errorMessage(error) }; }
}
