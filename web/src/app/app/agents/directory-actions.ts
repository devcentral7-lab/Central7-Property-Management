"use server";

import { revalidatePath } from "next/cache";
import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { crmPhoneKey } from "@/lib/crm";
import { AGENT_FILTERS, type AgentDirectoryCommand, type AgentDirectoryData, type AgentDirectoryResult, type AgentFilter } from "@/lib/agent-directory";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function requireStaff() {
  const profile = await requireProfile();
  if (profile.role !== "Admin" && profile.role !== "User") throw new Error("Staff only");
  return profile;
}
function errorMessage(error: unknown) {
  const text = error && typeof error === "object" && "message" in error ? String(error.message) : "Could not save agent changes.";
  if (/already belongs|phone_key.*unique/i.test(text)) return "This phone number belongs to an existing contact. Edit that contact instead.";
  if (/agent_blacklisted|crm_manage_agent|crm_agent_directory/i.test(text)) return "Agent management setup is pending. Apply database migrations through 0090_admin_agent_status_controls.sql.";
  return text;
}

export async function loadAgentDirectory(q: string, filter: AgentFilter, page: number, creator = ""): Promise<AgentDirectoryData> {
  await requireStaff();
  if (!AGENT_FILTERS.includes(filter)) throw new Error("Invalid agent filter");
  if (creator && !UUID.test(creator)) throw new Error("Choose a valid user filter");
  const currentPage = Number.isInteger(page) && page > 0 ? Math.min(page, 10000) : 1;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("crm_agent_directory", { p_query: q.trim().slice(0, 100), p_status: filter, p_page: currentPage, p_creator: creator || null });
  if (error) throw new Error(errorMessage(error));
  return data as AgentDirectoryData;
}

export async function manageDirectoryAgent(command: AgentDirectoryCommand, id: string | null, input: Record<string, unknown>): Promise<AgentDirectoryResult> {
  try {
    const profile = await requireStaff();
    if (!["create", "update", "archive", "restore", "set_active"].includes(command)) throw new Error("Invalid agent action");
    if (["archive", "restore", "set_active"].includes(command) && profile.role !== "Admin") throw new Error("Only Admins can activate or deactivate agents");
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
      if (input.blacklisted !== undefined) {
        if (profile.role !== "Admin") throw new Error("Only Admins can change agent blacklist status");
        if (typeof input.blacklisted !== "boolean") throw new Error("Invalid blacklist status.");
        data.blacklisted = input.blacklisted;
      }
    }
    if (command === "set_active") {
      if (typeof input.active !== "boolean") throw new Error("Choose a valid activation status.");
      data.active = input.active;
    }
    const supabase = await createClient();
    const { error } = await supabase.rpc("crm_manage_agent", { p_action: command, p_id: command === "create" ? null : id, p_data: data });
    if (error) throw error;
    revalidatePath("/app/agents"); revalidatePath("/app/crm");
    return { ok: true };
  } catch (error) { return { ok: false, error: errorMessage(error) }; }
}
