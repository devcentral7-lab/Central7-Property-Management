"use client";

import { useState, useTransition, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { PopupDialog } from "@/components/popup-dialog";
import { LiveFilterForm } from "@/components/live-filter-form";
import { Pager } from "@/components/pager";
import { Avatar, FilterChip, Icon, Pill, fieldClass, labelClass, primaryButtonClass, secondaryButtonClass, iconButtonClass, dangerIconButtonClass } from "@/app/app/user-management/ui";
import { agentDirectoryHref, type AgentDirectoryCommand, type AgentDirectoryStats, type AgentFilter, type DirectoryAgent } from "@/lib/agent-directory";
import { manageDirectoryAgent } from "./directory-actions";

type Dialog = { mode: "create"; agent?: never } | { mode: "view" | "update" | "archive" | "restore"; agent: DirectoryAgent };
const phoneHref = (phone: string) => `tel:${phone.replace(/[^+\d]/g, "")}`;

export function AgentDirectory({ rows, total, stats, q, filter, page, children }: {
  rows: DirectoryAgent[]; total: number; stats: AgentDirectoryStats; q: string; filter: AgentFilter; page: number; children: ReactNode;
}) {
  const router = useRouter();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  function open(next: Dialog) { setError(null); setDialog(next); }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dialog || dialog.mode === "view") return;
    const command: AgentDirectoryCommand = dialog.mode;
    const form = new FormData(event.currentTarget);
    const data = { ...Object.fromEntries(form), phone_verified: form.get("phone_verified") === "on", ...(dialog.agent ? { expected_updated_at: dialog.agent.updated_at } : {}) };
    const id = dialog.agent?.id ?? null;
    setError(null);
    startTransition(async () => {
      try {
        const result = await manageDirectoryAgent(command, id, data);
        if (!result.ok) { setError(result.error); return; }
        setDialog(null);
        if (command === "create") router.replace(agentDirectoryHref("", "active"), { scroll: false });
        router.refresh();
      } catch { setError("Could not save agent changes. Please try again."); }
    });
  }
  function actions(agent: DirectoryAgent) {
    return <div className="flex items-center justify-end gap-1">
      <button type="button" aria-label={`Edit ${agent.customer_name}`} title="Edit agent" disabled={pending} className={iconButtonClass} onClick={() => open({ mode: "update", agent })}><Icon name="edit" className="h-4 w-4" /></button>
      {agent.agent_active ? <button type="button" aria-label={`Archive ${agent.customer_name}`} title="Archive agent" disabled={pending} className={dangerIconButtonClass} onClick={() => open({ mode: "archive", agent })}><Icon name="trash" className="h-4 w-4" /></button>
        : <button type="button" aria-label={`Restore ${agent.customer_name}`} title="Restore agent" disabled={pending} className={iconButtonClass} onClick={() => open({ mode: "restore", agent })}><Icon name="plus" className="h-4 w-4" /></button>}
    </div>;
  }
  function badges(agent: DirectoryAgent) {
    return <div className="flex flex-wrap gap-1.5"><Pill tone={agent.agent_active ? "green" : "neutral"}>{agent.agent_active ? "Active" : "Archived"}</Pill>{agent.agent_phone_needs_review ? <Pill tone="amber">Needs review</Pill> : null}</div>;
  }
  const title = dialog?.mode === "create" ? "Add Agent" : dialog?.mode === "update" ? "Edit Agent" : dialog?.mode === "archive" ? "Archive Agent" : dialog?.mode === "restore" ? "Restore Agent" : "Agent Details";
  return <div className="space-y-6">
    <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between"><h1 className="font-display text-2xl font-semibold sm:text-3xl">Agents</h1><button type="button" className={primaryButtonClass} onClick={() => open({ mode: "create" })}><Icon name="plus" className="h-4 w-4" />Add Agent</button></header>
    {children}
    <section className="overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--card)] shadow-[0_1px_2px_rgba(28,25,23,0.04)]">
      <div className="flex flex-col gap-3 border-b border-[var(--line)] px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5"><h2 className="font-display text-lg font-semibold">Agent Directory</h2>
        <LiveFilterForm action="/app/agents" className="w-full sm:max-w-xs"><input type="hidden" name="status" value={filter} /><label className="sr-only" htmlFor="agent-directory-search">Search agents</label><input id="agent-directory-search" type="search" name="q" defaultValue={q} aria-label="Search agents" placeholder="Search name, company or phone" className="w-full rounded-full border border-[var(--line)] bg-[var(--card)] px-4 py-2 text-sm outline-none focus:border-[var(--brand)]" /></LiveFilterForm>
      </div>
      <div className="tab-scroll flex gap-2 border-b border-[var(--line)] px-4 py-3 sm:px-5">{([
        ["active", "Active", stats.active], ["review", "Needs review", stats.review], ["archived", "Archived", stats.archived], ["all", "All", stats.total],
      ] as const).map(([status, label, count]) => <FilterChip key={status} active={filter === status} count={count} onClick={() => router.push(agentDirectoryHref(q, status), { scroll: false })}>{label}</FilterChip>)}</div>
      <table className="hidden w-full text-left text-sm md:table"><thead className="bg-[var(--bg)]/60"><tr>{["Agent", "Company", "Phone numbers", "Status", "Actions"].map(label => <th key={label} className={`px-5 py-3 font-bold ${label === "Actions" ? "text-right" : ""}`}>{label}</th>)}</tr></thead>
        <tbody className="divide-y divide-[var(--line)]">{rows.map(agent => <tr key={agent.id} className="transition hover:bg-[var(--bg)]/50">
          <td className="px-5 py-4"><button type="button" aria-label={`View ${agent.customer_name}`} className="flex items-center gap-3 text-left font-semibold hover:text-[var(--brand-deep)]" onClick={() => open({ mode: "view", agent })}><Avatar name={agent.customer_name} /><span className="break-words">{agent.customer_name}</span></button></td>
          <td className="max-w-xs break-words px-5 py-4 text-[var(--muted)]">{agent.company_name || "—"}</td>
          <td className="px-5 py-4"><a className="block whitespace-nowrap hover:text-[var(--brand-deep)]" href={phoneHref(agent.phone)}>{agent.phone}</a>{agent.phone_2 ? <a className="mt-1 block whitespace-nowrap text-xs text-[var(--muted)] hover:text-[var(--brand-deep)]" href={phoneHref(agent.phone_2)}>{agent.phone_2}</a> : null}</td>
          <td className="px-5 py-4">{badges(agent)}</td><td className="px-5 py-4">{actions(agent)}</td>
        </tr>)}</tbody>
      </table>
      <ul className="divide-y divide-[var(--line)] md:hidden">{rows.map(agent => <li key={agent.id} className="space-y-3 p-4">
        <div className="flex items-start justify-between gap-2"><button type="button" aria-label={`View ${agent.customer_name}`} className="flex min-w-0 items-center gap-3 text-left" onClick={() => open({ mode: "view", agent })}><Avatar name={agent.customer_name} /><span className="min-w-0"><span className="block break-words font-semibold">{agent.customer_name}</span><span className="mt-1 block break-words text-xs text-[var(--muted)]">{agent.company_name || "No company recorded"}</span></span></button>{actions(agent)}</div>
        <div className="flex flex-wrap items-center justify-between gap-2"><div className="text-sm"><a href={phoneHref(agent.phone)}>{agent.phone}</a>{agent.phone_2 ? <a className="mt-1 block text-xs text-[var(--muted)]" href={phoneHref(agent.phone_2)}>{agent.phone_2}</a> : null}</div>{badges(agent)}</div>
      </li>)}</ul>
      {!rows.length ? <p className="px-5 py-12 text-center text-sm text-[var(--muted)]">No agents found.</p> : null}
      <div className="space-y-2 border-t border-[var(--line)] px-5 py-3"><p className="text-xs text-[var(--muted)]">{total.toLocaleString()} agent{total === 1 ? "" : "s"}</p><Pager page={page} totalPages={Math.max(1, Math.ceil(total / 25))} hrefFor={target => agentDirectoryHref(q, filter, target)} /></div>
    </section>
    <PopupDialog open={dialog !== null} title={title} busy={pending} onClose={() => setDialog(null)} size="lg">
      {dialog?.mode === "view" ? <div className="space-y-5"><dl className="grid gap-5 text-sm sm:grid-cols-2">{[
        ["Agent name", dialog.agent.customer_name], ["Company", dialog.agent.company_name || "Not recorded"], ["Phone number", dialog.agent.phone], ["Additional phone number", dialog.agent.phone_2 || "Not recorded"], ["Directory status", dialog.agent.agent_active ? "Active" : "Archived"], ["Phone review", dialog.agent.agent_phone_needs_review ? "Needs review" : "No review flag"],
      ].map(([label, value]) => <div key={label}><dt className="text-xs text-[var(--muted)]">{label}</dt><dd className="mt-1 whitespace-pre-wrap break-words font-medium">{value}</dd></div>)}</dl><div className="flex justify-end"><button className={primaryButtonClass} onClick={() => open({ mode: "update", agent: dialog.agent })}>Edit Agent</button></div></div>
        : dialog ? <form key={`${dialog.mode}-${dialog.agent?.id ?? "new"}`} onSubmit={submit} className="space-y-4">
          {dialog.mode === "archive" || dialog.mode === "restore" ? <p className="text-sm">{dialog.mode === "archive" ? <>Archive <strong>{dialog.agent.customer_name}</strong> from Agent Call suggestions? Their calls and inquiries will remain available.</> : <>Restore <strong>{dialog.agent.customer_name}</strong> to Agent Call suggestions?</>}</p>
            : <fieldset disabled={pending} className="grid gap-4 sm:grid-cols-2">
              <label className={labelClass}>Agent Name *<input name="name" required maxLength={200} defaultValue={dialog.agent?.customer_name ?? ""} autoComplete="name" className={fieldClass} /></label>
              <label className={labelClass}>Company<input name="company_name" maxLength={500} defaultValue={dialog.agent?.company_name ?? ""} autoComplete="organization" className={fieldClass} /></label>
              <label className={labelClass}>Phone Number *<input name="phone" type="tel" required minLength={7} maxLength={40} defaultValue={dialog.agent?.phone ?? ""} autoComplete="tel" className={fieldClass} /></label>
              <label className={labelClass}>Additional Phone Number<input name="phone_2" type="tel" maxLength={40} defaultValue={dialog.agent?.phone_2 ?? ""} className={fieldClass} /></label>
              {dialog.agent?.agent_phone_needs_review ? <label className="flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 sm:col-span-2"><input type="checkbox" name="phone_verified" className="mt-1 accent-[var(--brand)]" />I have verified these phone numbers</label> : null}
            </fieldset>}
          {error ? <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-[var(--danger)]">{error}</p> : null}
          <div className="flex justify-end gap-2"><button type="button" disabled={pending} className={secondaryButtonClass} onClick={() => setDialog(null)}>Cancel</button><button disabled={pending} className={primaryButtonClass}>{pending ? "Saving…" : dialog.mode === "create" ? "Add Agent" : dialog.mode === "update" ? "Save Agent" : dialog.mode === "archive" ? "Archive Agent" : "Restore Agent"}</button></div>
        </form> : null}
    </PopupDialog>
  </div>;
}
