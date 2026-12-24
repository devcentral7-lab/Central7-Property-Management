import { notFound } from "next/navigation";
import { requireProfile } from "@/lib/auth";
import { loadFormOptions } from "@/lib/form-options";
import { createClient } from "@/lib/supabase/server";
import { CRM_TABS, CRM_STEPS, crmDay, validCrmDay, type CrmStep, type CrmTab } from "@/lib/crm";
import { pageFromParam } from "@/components/pager";
import { getCrmCalendar, getCrmDetail, listCrmCases, listCrmClients, listCrmCalls } from "./actions";
import { CrmWorkspace } from "./workspace";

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
  const today = crmDay();
  const date = validCrmDay(one(sp.date)) ? one(sp.date) : today;
  const view = one(sp.view) === "calendar" || (!sp.tab && one(sp.view) !== "list") ? "calendar" : "list";
  const initialStep = CRM_STEPS.includes(one(sp.step) as CrmStep) ? one(sp.step) as CrmStep : undefined;
  const supabase = await createClient();
  const result = await (async () => {
    const [list, clients, calls, detail, options, complexes, creators, calendar] = await Promise.all([
      view === "list" && !["all", "calls"].includes(tab) ? listCrmCases(tab, q, page, owner) : Promise.resolve({ rows: [], total: 0 }),
      view === "list" && tab === "all" ? listCrmClients(q, page) : Promise.resolve({ rows: [], total: 0 }),
      view === "list" && tab === "calls" ? listCrmCalls(q, page, owner) : Promise.resolve({ rows: [], total: 0 }),
      selected ? getCrmDetail(selected) : Promise.resolve(null),
      loadFormOptions(),
      supabase.from("apartment_complexes").select("id, name").order("name"),
      supabase.rpc("property_creator_names"),
      view === "calendar" ? getCrmCalendar(date) : Promise.resolve({ ok: true as const, data: { events: [], truncated: false } }),
    ]);
    if (complexes.error) throw complexes.error;
    return { list, clients, calls, detail, options, complexes: complexes.data ?? [], creators: (creators.data ?? []) as string[], calendar };
  })().then((data) => ({ data, error: null }), (error: unknown) => ({ data: null, error: error instanceof Error ? error.message : "Could not load CRM. Please try again." }));
  if (!result.data) {
    return <div className="space-y-4">
      <h1 className="font-display text-2xl font-semibold sm:text-3xl">Client CRM</h1>
      <p role="alert" className="rounded-xl border border-[var(--line)] bg-[var(--card)] p-4 text-sm text-[var(--danger)]">
        {result.error}
      </p>
    </div>;
  }
  const { list, clients, calls, detail, options, complexes, creators, calendar } = result.data;
  return <CrmWorkspace rows={list.rows} total={view === "list" && tab === "all" ? clients.total : view === "list" && tab === "calls" ? calls.total : list.total} detail={detail} tab={tab} q={q} page={page}
    clientRows={clients.rows} callRows={calls.rows} initialContact={contact} owner={owner}
    options={options} complexes={complexes} creators={creators} view={view} calendarDay={date} today={today} initialStep={initialStep}
    calendarData={calendar.ok ? calendar.data : { events: [], truncated: false }} calendarError={calendar.ok ? null : calendar.error} />;
}
