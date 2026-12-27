import { notFound } from "next/navigation";
import { requireProfile } from "@/lib/auth";
import { loadFormOptions } from "@/lib/form-options";
import { loadLookupSnapshot } from "@/lib/lookup-cache";
import { CRM_TABS, CRM_STEPS, crmDay, validCrmDay, type CrmStep, type CrmTab } from "@/lib/crm";
import { pageFromParam } from "@/components/pager";
import { getCrmCalendar, getCrmDashboard, getCrmDetail, getCrmMembers, listCrmCases, listCrmClients, listCrmCalls } from "./actions";
import { CrmWorkspace } from "./workspace";
import { CrmDashboard } from "./dashboard";

export default async function CrmPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const profile = await requireProfile();
  if (profile.role !== "Admin") notFound();
  const sp = await searchParams;
  const one = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] ?? "" : value ?? "";
  const rawTab = one(sp.tab);
  const tab: CrmTab = CRM_TABS.includes(rawTab as CrmTab) ? rawTab as CrmTab : "all";
  const q = one(sp.q).slice(0, 150);
  const page = pageFromParam(sp.page);
  const selected = one(sp.inquiry);
  const owner = one(sp.owner);
  const contact = one(sp.call) ? { kind: "call" as const, id: one(sp.call) } : one(sp.client) ? { kind: "client" as const, id: one(sp.client) } : null;
  if (one(sp.view) === "dashboard" || (!sp.view && !sp.tab && !selected && !contact)) {
    const dashboard = await getCrmDashboard();
    if (!dashboard.ok) return <div className="space-y-4"><h1 className="font-display text-3xl font-semibold">CRM Dashboard</h1><p role="alert" className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-5 text-sm text-[var(--danger)]">{dashboard.error}</p></div>;
    return <CrmDashboard name={profile.display_name} data={dashboard.data} />;
  }
  const today = crmDay();
  const date = validCrmDay(one(sp.date)) ? one(sp.date) : today;
  const view = one(sp.view) === "calendar" || (!sp.tab && one(sp.view) !== "list") ? "calendar" : "list";
  const initialStep = CRM_STEPS.includes(one(sp.step) as CrmStep) ? one(sp.step) as CrmStep : undefined;
  const result = await (async () => {
    const [list, clients, calls, detail, options, lookups, calendar, members] = await Promise.all([
      view === "list" && !["all", "calls"].includes(tab) ? listCrmCases(tab, q, page, owner) : Promise.resolve({ rows: [], total: 0 }),
      view === "list" && tab === "all" ? listCrmClients(q, page) : Promise.resolve({ rows: [], total: 0 }),
      view === "list" && tab === "calls" ? listCrmCalls(q, page, owner) : Promise.resolve({ rows: [], total: 0 }),
      selected ? getCrmDetail(selected) : Promise.resolve(null),
      loadFormOptions(),
      loadLookupSnapshot(),
      view === "calendar" ? getCrmCalendar(date) : Promise.resolve({ ok: true as const, data: { events: [], truncated: false } }),
      getCrmMembers(),
    ]);
    return { list, clients, calls, detail, options, complexes: lookups.complexes, creators: lookups.creators, calendar, members };
  })().then((data) => ({ data, error: null }), (error: unknown) => ({ data: null, error: error instanceof Error ? error.message : "Could not load CRM. Please try again." }));
  if (!result.data) {
    return <div className="space-y-4">
      <h1 className="font-display text-2xl font-semibold sm:text-3xl">Client CRM</h1>
      <p role="alert" className="rounded-xl border border-[var(--line)] bg-[var(--card)] p-4 text-sm text-[var(--danger)]">
        {result.error}
      </p>
    </div>;
  }
  const { list, clients, calls, detail, options, complexes, creators, calendar, members } = result.data;
  return <CrmWorkspace key={one(sp.new) === "call" ? "new-call" : "workspace"} workspaceMode initialNewCall={one(sp.new) === "call"} rows={list.rows} total={view === "list" && tab === "all" ? clients.total : view === "list" && tab === "calls" ? calls.total : list.total} detail={detail} tab={tab} q={q} page={page}
    clientRows={clients.rows} callRows={calls.rows} initialContact={contact} owner={owner}
    members={members}
    options={options} complexes={complexes} creators={creators} view={view} calendarDay={date} today={today} initialStep={initialStep}
    calendarData={calendar.ok ? calendar.data : { events: [], truncated: false }} calendarError={calendar.ok ? null : calendar.error} />;
}
