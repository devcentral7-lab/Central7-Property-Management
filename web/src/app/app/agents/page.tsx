import { redirect } from "next/navigation";
import { requireProfile } from "@/lib/auth";
import { AGENT_FILTERS, agentDirectoryHref, type AgentFilter } from "@/lib/agent-directory";
import { pageFromParam } from "@/components/pager";
import { StatCard } from "@/app/app/user-management/ui";
import { loadAgentDirectory } from "./directory-actions";
import { AgentDirectory } from "./agent-directory";

export default async function AgentsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const profile = await requireProfile();
  if (profile.role !== "Admin" && profile.role !== "User") redirect("/app");
  const params = await searchParams;
  const one = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] ?? "" : value ?? "";
  const q = one(params.q).slice(0, 100);
  const filter: AgentFilter = AGENT_FILTERS.includes(one(params.status) as AgentFilter) ? one(params.status) as AgentFilter : "active";
  const page = pageFromParam(params.page);
  const creator = one(params.creator);
  const result = await loadAgentDirectory(q, filter, page, creator).then(data => ({ data, error: null }), (error: unknown) => ({ data: null, error: error instanceof Error ? error.message : "Could not load agents." }));
  if (!result.data) return <div className="space-y-6"><h1 className="font-display text-2xl font-semibold sm:text-3xl">Agents</h1><p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm text-[var(--danger)]">{result.error}</p></div>;
  const { rows, total, stats, creators } = result.data;
  const totalPages = Math.max(1, Math.ceil(total / 25));
  if (page > totalPages) redirect(agentDirectoryHref(q, filter, totalPages, creator));
  return <AgentDirectory rows={rows} total={total} stats={stats} creators={creators} creator={creator} isAdmin={profile.role === "Admin"} q={q} filter={filter} page={page}>
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <StatCard label="Total agents" value={stats.total} icon="users" accent />
      <StatCard label="Active agents" value={stats.active} icon="check" hint="Available for property contacts" />
      <StatCard label="Blacklisted agents" value={stats.blacklisted} icon="users" />
      <StatCard label="Inactive agents" value={stats.archived} icon="users" />
    </div>
  </AgentDirectory>;
}
