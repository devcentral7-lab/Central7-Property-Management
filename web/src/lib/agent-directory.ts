export const AGENT_FILTERS = ["active", "blacklisted", "review", "archived", "all"] as const;
export type AgentFilter = typeof AGENT_FILTERS[number];
export type DirectoryAgent = {
  id: string; customer_name: string; company_name: string; phone: string; phone_2: string;
  agent_active: boolean; agent_blacklisted: boolean; agent_phone_needs_review: boolean; updated_at: string;
  created_by: string; created_by_name: string; created_at: string;
};
export type AgentDirectoryStats = { total: number; active: number; blacklisted: number; archived: number; review: number };
export type AgentCreator = { id: string; name: string };
export type AgentDirectoryData = { rows: DirectoryAgent[]; total: number; stats: AgentDirectoryStats; creators: AgentCreator[] };
export type AgentDirectoryCommand = "create" | "update" | "archive" | "restore" | "set_active";
export type AgentDirectoryResult = { ok: true } | { ok: false; error: string };
export function agentDirectoryHref(q: string, filter: AgentFilter, page = 1, creator = "") {
  const params = new URLSearchParams({ status: filter });
  if (q.trim()) params.set("q", q.trim());
  if (page > 1) params.set("page", String(page));
  if (creator) params.set("creator", creator);
  return `/app/agents?${params}`;
}
