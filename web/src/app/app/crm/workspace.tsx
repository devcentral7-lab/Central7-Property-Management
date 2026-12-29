"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, useTransition, type FormEvent, type ReactNode } from "react";
import { Pager } from "@/components/pager";
import { LiveFilterForm, filterFormParams } from "@/components/live-filter-form";
import { PopupDialog } from "@/components/popup-dialog";
import { PropertySearchForm } from "@/app/app/properties/property-search-form";
import { PropertyLink } from "@/app/app/properties/property-modal";
import { fieldClass, labelClass, Pill } from "@/app/app/user-management/ui";
import { searchFiltersFromParams } from "@/lib/property-search-filters";
import type { FormOptions } from "@/lib/form-options";
import {
  APPOINTMENT_STATUSES, CRM_CONTACT_SOURCES, CRM_INQUIRY_STATUSES, CRM_PRIORITIES, CRM_STAGES, CRM_TABS, crmDate, crmDateInput, crmDateIso, crmDay, hasCrmRequirements,
  type CrmAppointment, type CrmCalendarData, type CrmCalendarEvent, type CrmCase, type CrmCommand, type CrmDetail, type CrmMatch, type CrmOption, type CrmStep, type CrmTab,
  type CrmClient, type CrmCallRecord, type CrmContactSelection,
} from "@/lib/crm";
import { mutateCrm, mutateCrmContact, previewCrmMatches, searchCrmClients } from "./actions";
import { CrmCalendar } from "./calendar";
import { CrmContactDialog, CrmContactRows, ExistingInquiryPicker, type ContactRun } from "./contacts";
import { CallFields } from "./call-fields";
import { CrmHistory } from "./history";
import { RecordSearch } from "./record-search";
import { MemberField } from "./member-field";
import { DealPanel } from "./deal-panel";
import type { CrmCallType, CrmContactSuggestion, CrmMember } from "@/lib/crm";

const primary = "rounded-full bg-[var(--brand)] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[var(--brand-deep)] disabled:opacity-50";
const secondary = "rounded-full border border-[var(--line)] bg-[var(--card)] px-4 py-2 text-sm font-semibold transition hover:bg-[var(--bg-accent)] disabled:opacity-50";
const card = "rounded-2xl border border-[var(--line)] bg-[var(--card)] p-4 sm:p-5";
const tabLabels: Record<CrmTab, string> = { all: "Clients & Agents", calls: "Calls", inquiries: "Inquiries", appointments: "Appointments", offers: "Offers", legal: "Legal", closed: "Won / Lost" };
type SearchOptions = { options: FormOptions; complexes: { id: string; name: string }[]; creators: string[]; members?: CrmMember[] };
type Run = (command: CrmCommand, data: Record<string, unknown>, after?: () => void, targetId?: string) => void;

function values(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  return Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
}
function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className={labelClass}>{label}{children}</label>;
}
function Stage({ record }: { record: CrmCase }) {
  return <Pill tone={record.closed_at ? record.stage === "closed_won" ? "green" : "neutral" : "brand"}>{CRM_STAGES[record.stage]}</Pill>;
}
function InquiryStatusBadge({ record }: { record: CrmCase }) {
  return record.stage === "call" ? null : <Pill tone={record.stage === "closed_won" ? "green" : record.inquiry_status === "Lost" ? "red" : record.inquiry_status === "On Hold" ? "amber" : record.inquiry_status === "Closed" ? "neutral" : "green"}>{record.stage === "closed_won" ? "Won" : record.inquiry_status ?? "Active"}</Pill>;
}
function InquiryPriorityBadge({ record }: { record: CrmCase }) {
  return record.stage === "call" ? null : <Pill tone={record.priority === "Urgent" ? "red" : record.priority === "High" ? "amber" : "neutral"}>{record.priority ?? "Normal"} Priority</Pill>;
}
function CrmPropertyLink({ refNo }: { refNo: string }) {
  return <span data-crm-property-preview><PropertyLink refNo={refNo}>{refNo}</PropertyLink></span>;
}
function ContactSourceField({ value }: { value?: string | null }) {
  return <Field label="Contact Source"><select name="contact_source" aria-label="Contact Source" defaultValue={value ?? ""} className={fieldClass}>
    <option value="">Select Platform</option>
    {CRM_CONTACT_SOURCES.map((source) => <option key={source} value={source}>{source}</option>)}
  </select></Field>;
}

export function CrmWorkspace({ rows, total, detail, tab, q, page, view = "calendar", calendarDay, today, calendarData = { events: [], truncated: false }, calendarError, initialStep, clientRows = [], callRows = [], initialContact = null, owner = "", workspaceMode = false, initialNewCall = false, ...searchOptions }: {
  rows: CrmCase[]; total: number; detail: CrmDetail | null; tab: CrmTab; q: string; page: number;
  view?: "calendar" | "list"; calendarDay?: string; today?: string; calendarData?: CrmCalendarData; calendarError?: string | null; initialStep?: CrmStep;
  clientRows?: CrmClient[]; callRows?: CrmCallRecord[]; initialContact?: CrmContactSelection | null; owner?: string;
  workspaceMode?: boolean; initialNewCall?: boolean;
} & SearchOptions) {
  const router = useRouter();
  const [now] = useState(() => new Date().toISOString());
  const todayValue = today ?? crmDay(now);
  const [calendarDate, setCalendarDate] = useState(calendarDay ?? todayValue);
  const [newCall, setNewCall] = useState(initialNewCall);
  const [callTime, setCallTime] = useState(crmDateInput(now));
  const [callType, setCallType] = useState<CrmCallType>("direct");
  const [selectedClient, setSelectedClient] = useState<CrmContactSuggestion | null>(null);
  const [linkExistingInquiry, setLinkExistingInquiry] = useState(false);
  const [callPhone, setCallPhone] = useState("");
  const [refreshToken, setRefreshToken] = useState(0);
  const [contact, setContact] = useState<CrmContactSelection | null>(initialContact);
  const [pending, startTransition] = useTransition();
  const [notice, setNotice] = useState<{ error: boolean; text: string; clientId?: string } | null>(null);
  function href(next: { tab?: CrmTab; client?: string; page?: number; view?: "calendar" | "list"; step?: CrmStep; owner?: string | null }) {
    const params = new URLSearchParams({ view: next.view ?? view, tab: next.tab ?? tab });
    if (q && (next.view ?? view) === "list") params.set("q", q);
    if (next.client) params.set("inquiry", next.client);
    if (next.owner !== null && (next.owner ?? owner) && (next.tab ?? tab) !== "all") params.set("owner", next.owner ?? owner);
    if (next.step) params.set("step", next.step);
    params.set("date", calendarDate);
    if ((next.page ?? 1) > 1) params.set("page", String(next.page));
    return '/app/crm?' + params;
  }
  function openCall(time?: string, client?: CrmClient) {
    const localTime = time ?? crmDateInput(new Date().toISOString());
    setCallTime(localTime);
    setSelectedClient(client ?? null); setCallPhone(client?.phone ?? ""); setContact(null); setNotice(null); setNewCall(true);
    setCallType(client?.call_type ?? "direct");
    setLinkExistingInquiry(false);
  }
  function selectCaller(client: CrmContactSuggestion | null) {
    setSelectedClient(client);
    if (client) setCallPhone(client.phone);
    else if (selectedClient) setCallPhone("");
  }
  function changeCallType(type: CrmCallType) {
    setCallType(type); setSelectedClient(null); setCallPhone(""); setNotice(null); setLinkExistingInquiry(false);
  }
  function closeCall() {
    setNewCall(false);
    if (initialNewCall) router.replace(href({ tab: "calls", view: "list" }), { scroll: false });
  }
  const runContact: ContactRun = (command, id, data, after) => {
    setNotice(null);
    startTransition(async () => {
      try {
        const result = await mutateCrmContact(command, id, data);
        if (!result.ok) { setNotice({ error: true, text: result.error }); return; }
        setNotice({ error: false, text: command === "convert_call" ? "Inquiry created from this call." : data.call_status === "scheduled" ? "Call scheduled." : "Saved successfully.", clientId: result.data.case_id ?? undefined });
        after?.(result.data); setRefreshToken((value) => value + 1);
        if (command === "record_call" && (view !== "calendar" || detail)) router.replace(href({ tab: "calls", view: "list", owner: null }), { scroll: false });
        router.refresh();
      } catch (error) { setNotice({ error: true, text: error instanceof Error ? error.message : "Could not save. Please try again." }); }
    });
  };
  function selectContact(selection: CrmContactSelection) { setNotice(null); setContact(selection); }
  function openInquiry(id: string, step: CrmStep = "inquiry") { setContact(null); router.push(href({ client: id, tab: step === "appointments" ? "appointments" : "inquiries", view: "list", step }), { scroll: false }); }
  const run: Run = (command, data, after, targetId) => {
    setNotice(null);
    startTransition(async () => {
      try {
        const target = command === "create" ? null : targetId ?? detail?.record.id ?? null;
        const result = await mutateCrm(command, target, {
          ...data, ...(target && target === detail?.record.id ? { expected_updated_at: detail.record.updated_at } : {}),
        });
        if (!result.ok) { setNotice({ error: true, text: result.error }); return; }
        setNotice({ error: false, text: data.call_status === "scheduled" ? "Call scheduled." : "Saved successfully.", clientId: result.data });
        after?.(); setRefreshToken((value) => value + 1);
        const nextTab = command === "inquiry_status" ? data.inquiry_status === "Closed" || data.inquiry_status === "Lost" ? "closed" : "inquiries"
          : command === "offer" ? "offers" : command === "accept_offer" || command === "legal_note" ? "legal" : command === "mark_won" ? "closed"
          : command === "create" ? "calls" : command === "promote" || command === "inquiry" ? "inquiries"
          : command === "appointment" ? "appointments" : command === "close" ? "closed" : command === "reopen" ? "all" : tab;
        if (!(view === "calendar" && !detail && (command === "create" || command === "call"))) {
          router.replace(href({ tab: nextTab, client: result.data, page: 1 }), { scroll: false });
        }
        router.refresh();
      } catch (error) {
        setNotice({ error: true, text: error instanceof Error ? error.message : "Could not save. Please try again." });
      }
    });
  };
  function openEvent(event: CrmCalendarEvent) {
    if (event.kind === "call") selectContact({ kind: "call", id: event.id });
    else if (event.case_id) router.push(href({ client: event.case_id, tab: "inquiries", view: "list", step: event.kind === "appointment" ? "appointments" : "overview" }), { scroll: false });
    else selectContact({ kind: "client", id: event.client_id });
  }
  return <div className="space-y-5">
    <header className="flex flex-wrap items-center justify-between gap-4">
      <h1 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">{workspaceMode ? detail ? "Inquiry Details" : view === "calendar" ? "Calendar" : tab === "all" ? "Clients" : tabLabels[tab] : "Client CRM"}</h1>
      <button className={primary} onClick={() => openCall()}>+ Record Phone Call</button>
    </header>
    {!workspaceMode ? <nav aria-label="CRM views" className="tab-scroll border-b border-[var(--line)]">
      <Link href={href({ view: "calendar" })} aria-current={view === "calendar" && !detail ? "page" : undefined} className={'border-b-2 px-4 py-3 text-sm font-semibold ' + (view === "calendar" && !detail ? 'border-[var(--brand)] text-[var(--brand-deep)]' : 'border-transparent text-[var(--muted)] hover:text-[var(--ink)]')}>Calendar</Link>
      {CRM_TABS.map((item) => <Link key={item} href={href({ tab: item, view: "list" })} aria-current={view === "list" && tab === item && !detail ? "page" : undefined}
        className={'border-b-2 px-4 py-3 text-sm font-semibold ' + (view === "list" && tab === item && !detail ? 'border-[var(--brand)] text-[var(--brand-deep)]' : 'border-transparent text-[var(--muted)] hover:text-[var(--ink)]')}>{tabLabels[item]}</Link>)}
    </nav> : null}
    {notice ? <div role={notice.error ? "alert" : "status"} className={'flex flex-wrap items-center justify-between gap-2 rounded-xl px-4 py-3 text-sm ' + (notice.error ? 'bg-red-50 text-[var(--danger)]' : 'bg-emerald-50 text-emerald-800')}><span>{notice.text}</span>{!notice.error && notice.clientId ? <Link className="font-semibold underline" href={href({ client: notice.clientId })}>Open inquiry →</Link> : null}</div> : null}
    {detail ? <>
      <Link href={href({ view })} className="inline-flex items-center gap-2 text-sm font-semibold text-[var(--muted)] hover:text-[var(--ink)]">← Back to {view === "calendar" ? "Calendar" : tabLabels[tab]}</Link>
      <ClientDetail key={detail.record.id} detail={detail} pending={pending} run={run} saveError={notice?.error ? notice.text : null} initialStep={initialStep} {...searchOptions} />
    </> : view === "calendar" ? <>
      <CrmCalendar initialDay={calendarDay ?? todayValue} today={todayValue} initialData={calendarData} initialError={calendarError} refreshToken={refreshToken} onAddCall={openCall} onOpen={openEvent} onDayChange={setCalendarDate} />
    </> : <section className="overflow-hidden rounded-2xl border border-[var(--line)] bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] p-4 sm:p-5">
        <div><h2 className="font-display text-lg font-semibold">{tabLabels[tab]}</h2><p className="mt-1 text-xs text-[var(--muted)]">{total.toLocaleString()} {tab === "all" ? "client" : tab === "calls" ? "call" : "inquiry"} record(s) · {tab === "all" || tab === "calls" ? "Select a record to view its details." : "Select an inquiry to continue."}</p>{owner ? <Link href={href({ owner: null, view: "list" })} className="mt-2 inline-block text-xs font-semibold text-[var(--brand-deep)]">Showing this client&apos;s {tab} · Show all</Link> : null}</div>
        <LiveFilterForm action="/app/crm" className="w-full sm:max-w-xs"><input type="hidden" name="tab" value={tab} /><input type="hidden" name="view" value="list" />{owner ? <input type="hidden" name="owner" value={owner} /> : null}<label className="sr-only" htmlFor="crm-client-search">Find a Client</label><input id="crm-client-search" aria-label="Find a Client" name="q" defaultValue={q} placeholder="Search name or phone…" className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)]/50 px-3 py-2 text-sm outline-none focus:border-[var(--brand)]" /></LiveFilterForm>
      </div>
      {tab === "all" || tab === "calls" ? <CrmContactRows clients={clientRows} calls={callRows} kind={tab === "all" ? "client" : "call"} onSelect={selectContact} /> : <>
      <div className="hidden grid-cols-[2fr_1.2fr_1fr_1fr] gap-4 bg-[var(--bg)]/60 px-5 py-3 text-[10px] font-bold uppercase tracking-wider text-[var(--muted)] md:grid"><span>Inquiry / Client</span><span>Progress</span><span>Priority</span><span>Next Follow-up</span></div>
      <ul className="divide-y divide-[var(--line)]">{rows.map((record) => <li key={record.id}><Link href={href({ client: record.id, page, view: "list" })} className="grid items-center gap-3 px-5 py-4 transition hover:bg-[var(--brand)]/[0.025] md:grid-cols-[2fr_1.2fr_1fr_1fr]">
        <div className="flex items-center gap-3"><span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--brand)]/7 text-sm font-bold text-[var(--brand-deep)]">{record.customer_name.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase()}</span><div><p className="text-sm font-semibold">{record.title ?? "Property inquiry"}</p><p className="mt-1 text-xs text-[var(--muted)]">{record.customer_name} · {record.phone}</p><p className="mt-1 text-[10px] text-[var(--muted)]">{crmDate(record.created_at)} · {record.id.slice(0, 8)}</p></div></div>
        <div className="flex flex-wrap items-center gap-1.5"><Stage record={record} />{record.stage !== "closed_won" ? <InquiryStatusBadge record={record} /> : null}</div>
        <div><InquiryPriorityBadge record={record} /></div><p className="text-xs text-[var(--muted)]">{record.next_follow_up_at ? crmDate(record.next_follow_up_at) : 'No follow-up set'}</p>
      </Link></li>)}</ul></>}
      {!total ? <div className="px-5 py-16 text-center"><p className="font-semibold">No records in this view yet</p><p className="mt-2 text-sm text-[var(--muted)]">Record a call or choose another filter. Convert a completed call to start an inquiry.</p></div> : null}
      <div className="px-5 py-3"><Pager page={page} totalPages={Math.max(1, Math.ceil(total / 25))} hrefFor={(p) => href({ page: p, view: "list" })} /></div>
    </section>}
    {contact ? <CrmContactDialog key={contact.kind + contact.id} selection={contact} members={searchOptions.members ?? []} pending={pending} saveError={notice?.error ? notice.text : null} run={runContact} onClose={() => setContact(null)} onInquiry={openInquiry} onRelated={(kind, clientId) => { setContact(null); router.push(href({ tab: kind, owner: clientId, view: "list" }), { scroll: false }); }} onAddCall={(client) => openCall(undefined, client)} /> : null}
    <PopupDialog open={newCall} title="Record Phone Call" busy={pending} onClose={closeCall} size="lg">
      <form className="space-y-4 p-5" onSubmit={(event) => {
        const data = values(event);
        if (linkExistingInquiry && (!selectedClient || !data.case_id)) {
          setNotice({ error: true, text: "Select an existing client or agent and an active inquiry." });
          return;
        }
        const calledAt = crmDateIso(data.called_at);
        const scheduled = Date.parse(calledAt) > Date.now() + 60_000;
        const payload = { ...data, called_at: calledAt, call_status: scheduled ? "scheduled" : "completed", direction: scheduled ? "outgoing" : "incoming" };
        runContact("record_call", selectedClient?.id ?? null, payload, closeCall);
      }}>
        <div role="group" aria-label="Call type" className="flex rounded-xl bg-[var(--bg)] p-1">{(['direct', 'agent'] as const).map((type) => <button key={type} type="button" disabled={pending} aria-pressed={callType === type} onClick={() => { if (type !== callType) changeCallType(type); }} className={'flex-1 rounded-lg px-3 py-2 text-sm font-semibold ' + (callType === type ? 'bg-white shadow-sm text-[var(--brand-deep)]' : 'text-[var(--muted)]')}>{type === "direct" ? "Client Call" : "Agent Call"}</button>)}</div>
        <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" disabled={pending} checked={linkExistingInquiry} onChange={event => setLinkExistingInquiry(event.target.checked)} className="h-4 w-4 accent-[var(--brand)]" />Link to Existing Inquiry</label>
        <fieldset disabled={pending} className="grid gap-4 sm:grid-cols-2">
          <input type="hidden" name="call_type" value={callType} />
          <CallerName key={callType} callType={callType} selected={selectedClient} onSelect={selectCaller} />
          <Field label={callType === "agent" ? "Agent Phone Number *" : "Phone Number *"}><input name="phone" type="tel" required maxLength={40} autoComplete="tel" value={callPhone} readOnly={Boolean(selectedClient)} onChange={(event) => setCallPhone(event.target.value)} className={fieldClass} /></Field>
          {selectedClient?.agent_phone_needs_review ? <p className="text-xs text-amber-800 sm:col-span-2">This imported contact number needs verification. Correct it in the agent&apos;s details before recording the call.</p> : null}
          <Field label="Property Ref No (Optional)"><input name="ref_no" placeholder="C7-7983" maxLength={30} className={fieldClass} /></Field>
          <ContactSourceField key={`${callType}-${selectedClient?.id ?? "new"}`} value={selectedClient?.contact_source} />
          <Field label="Call Time (Sri Lanka)"><input name="called_at" type="datetime-local" value={callTime} onChange={(event) => setCallTime(event.target.value)} required className={fieldClass} /></Field>
          {linkExistingInquiry ? <div className="sm:col-span-2">
            {selectedClient
              ? <ExistingInquiryPicker key={selectedClient.id} clientId={selectedClient.id} required />
              : <p className="text-sm text-[var(--muted)]">Select an existing client or agent from the name suggestions above.</p>}
          </div> : null}
          <div className="sm:col-span-2"><Field label="Call Notes"><textarea name="call_notes" rows={3} maxLength={8000} className={fieldClass} /></Field></div>
        </fieldset>
        {notice?.error ? <p role="alert" className="text-sm text-[var(--danger)]">{notice.text}</p> : null}
        <div className="flex justify-end gap-2"><button type="button" disabled={pending} className={secondary} onClick={closeCall}>Cancel</button><button disabled={pending || linkExistingInquiry && !selectedClient} className={primary}>{pending ? "Saving…" : "Save Call"}</button></div>
      </form>
    </PopupDialog>
  </div>;
}

function CallerName({ callType, selected, onSelect }: {
  callType: CrmCallType; selected: CrmContactSuggestion | null;
  onSelect: (client: CrmContactSuggestion | null) => void;
}) {
  const load = useCallback(async (term: string) => {
    const result = await searchCrmClients(term, callType);
    return result.ok ? { ok: true as const, data: { rows: result.data, hasMore: false } } : result;
  }, [callType]);
  return <RecordSearch label={callType === "agent" ? "Agent Name" : "Customer Name"} placeholder={callType === "agent" ? "Type an agent name…" : "Type a client name…"} selected={selected} onSelect={onSelect}
    required allowCustomValue inputName="customer_name" getInputLabel={(client) => client.customer_name}
    load={load} getLabel={(client) => `${client.customer_name}${client.company_name ? ` · ${client.company_name}` : ""} ${client.phone}`} emptyLabel={callType === "agent" ? "No agents found." : "No clients found."} selectionLabel={callType === "agent" ? "agent" : "client"} />;
}

function ClientDetail({ detail, pending, run, saveError, initialStep, ...searchOptions }: { detail: CrmDetail; pending: boolean; run: Run; saveError: string | null; initialStep?: CrmStep } & SearchOptions) {
  const { record, options, appointments, calls } = detail;
  const closed = Boolean(record.closed_at);
  const [section, setSection] = useState<CrmStep>(() => initialStep ?? (closed ? "closure" : record.stage === "offer" ? "offer" : record.stage === "legal" ? "legal" : record.stage === "call" ? "overview" : record.stage === "appointments" ? "appointments" : record.stage === "options" ? "options" : "inquiry"));
  const offered = options.filter((option) => option.offered_at).length;
  const scheduled = appointments.filter((appointment) => appointment.status === "scheduled").length;
  const scheduledCalls = calls.filter((call) => call.status === "scheduled").length;
  const completed = appointments.filter((appointment) => appointment.status === "completed").length;
  const tabs: { id: CrmStep; label: string }[] = [
    { id: "overview", label: record.call_type === "agent" ? "Call & Agent" : "Call & Client" },
    { id: "inquiry", label: "Requirements" },
    { id: "options", label: "Property Options" },
    { id: "appointments", label: "Appointments" },
    { id: "offer", label: "Offer" },
    { id: "legal", label: "Legal" },
    { id: "closure", label: "Close Inquiry" },
  ];
  return <article className="min-w-0 space-y-5">
    <header className="rounded-2xl border border-[var(--line)] bg-white p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div><div className="flex flex-wrap items-center gap-2.5"><h2 className="font-display text-xl font-semibold sm:text-2xl">{record.title ?? "Property inquiry"}</h2><InquiryStatusBadge record={record} /><InquiryPriorityBadge record={record} /></div>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm"><span className="font-medium">{record.customer_name}</span><a href={'tel:' + record.phone.replace(/[^+\d]/g, '')} className="font-medium text-[var(--brand-deep)] hover:underline">{record.phone}</a><span className="text-[var(--muted)]">{record.contact_source ?? "Source not recorded"}</span><span className="text-xs text-[var(--muted)]">Opened {crmDate(record.created_at)}</span></div>
        </div>
        <div className="flex gap-2"><button className={secondary} aria-pressed={section === "history"} onClick={() => setSection("history")}>View Timeline</button>{closed ? <button disabled={pending} className={primary} onClick={() => run("reopen", {}, () => setSection("inquiry"))}>Reopen Inquiry</button> : null}</div>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-[var(--line)] pt-4 text-xs text-[var(--muted)]"><span><strong className="text-[var(--ink)]">{offered}</strong> options shared</span><span><strong className="text-[var(--ink)]">{scheduled}</strong> upcoming viewings</span><span><strong className="text-[var(--ink)]">{completed}</strong> completed viewings</span>{scheduledCalls ? <span><strong className="text-[var(--brand-deep)]">{scheduledCalls}</strong> scheduled call(s)</span> : null}<span className="sm:ml-auto">{CRM_STAGES[record.stage]} · {record.created_by_name}</span></div>
    </header>
    <nav aria-label="Inquiry tabs" className="tab-scroll border-b border-[var(--line)]">
      {tabs.map((tab) => <button key={tab.id} type="button" aria-pressed={section === tab.id} onClick={() => setSection(tab.id)} className={'shrink-0 border-b-2 px-4 py-3 text-sm font-semibold transition ' + (section === tab.id ? 'border-[var(--brand)] text-[var(--brand-deep)]' : 'border-transparent text-[var(--muted)] hover:text-[var(--ink)]')}>{tab.label}</button>)}
    </nav>
    {section === "overview" ? <ClientOverview detail={detail} pending={pending} run={run} saveError={saveError} /> : null}
    <div hidden={section !== "inquiry"}><InquiryEditor record={record} calls={calls} propertyOptions={options} run={run} pending={pending} {...searchOptions} /></div>
    {section === "options" || section === "appointments" ? <OptionsEditor detail={detail} members={searchOptions.members ?? []} pending={pending} run={run} saveError={saveError} mode={section} onOffer={() => setSection("offer")} onInquiry={() => setSection("inquiry")} /> : null}
    {section === "offer" || section === "legal" ? <DealPanel key={`${record.id}-${record.updated_at}`} detail={detail} mode={section} pending={pending} run={run} saveError={saveError} onStage={setSection} /> : null}
    {section === "closure" ? <section className={card}>
      <h3 className="font-display text-lg font-semibold">{closed ? "Inquiry Outcome" : "Finish this Inquiry"}</h3>
      {closed ? <div className="mt-4 space-y-3"><div className="flex gap-2"><InquiryStatusBadge record={record} /><Stage record={record} /></div><p className="whitespace-pre-wrap text-sm">{record.closure_reason}</p><p className="text-xs text-[var(--muted)]">Closed {crmDate(record.closed_at)}. Calls, options, viewings and feedback remain in the timeline.</p></div> : <form className="mt-4 space-y-4" onSubmit={(event) => { const data = values(event); run("inquiry_status", { inquiry_status: data.outcome, stage: "closed_lost", reason: data.reason }); }}>
        <p className="text-sm text-[var(--muted)]">For a completed sale, mark Won from the Legal tab after recording the advance.</p>
        <fieldset disabled={pending} className="space-y-4"><Field label="Final Outcome *"><select aria-label="Final Outcome" name="outcome" required defaultValue="" className={fieldClass}><option value="">Choose outcome</option><option value="Closed">Closed · no longer looking</option><option value="Lost">Lost · did not proceed with us</option></select></Field><Field label="Outcome Notes *"><textarea name="reason" rows={4} required maxLength={8000} placeholder="Outcome and final feedback" className={fieldClass} /></Field></fieldset>
        {scheduled || scheduledCalls ? <div className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">There are {scheduled} scheduled viewing(s) and {scheduledCalls} scheduled call(s). Complete or cancel them before closing. <button type="button" className="font-semibold underline" onClick={() => setSection(scheduledCalls ? "overview" : "appointments")}>Review outstanding work</button></div> : <p className="text-xs text-[var(--muted)]">The inquiry will be closed. You can reopen it later without losing its history.</p>}
        <button disabled={pending || Boolean(scheduled || scheduledCalls)} className={primary}>Close Inquiry</button>
      </form>}
    </section> : null}
    {section === "history" ? <section className={card}><h3 className="mb-5 font-display text-lg font-semibold">Inquiry Timeline</h3><CrmHistory scope="inquiry" id={record.id} /></section> : null}
  </article>;
}

function ClientOverview({ detail, pending, run, saveError }: { detail: CrmDetail; pending: boolean; run: Run; saveError: string | null }) {
  const { record, options, calls } = detail;
  const closed = Boolean(record.closed_at);
  const original = options.find((option) => option.property_id === record.initial_property_id);
  const [dialog, setDialog] = useState<"details" | "call" | "call_status" | null>(null);
  const [selectedCall, setSelectedCall] = useState<CrmDetail["calls"][number] | null>(null);
  const [submitted, setSubmitted] = useState(false);
  function openDialog(value: NonNullable<typeof dialog>) {
    setSubmitted(false); setDialog(value);
  }
  function closeDialog() { setDialog(null); }
  const title = dialog === "details" ? `Edit ${record.call_type === "agent" ? "Agent" : "Client"} Details & Follow-up` : dialog === "call" ? "Log or Schedule a Follow-up Call" : "Edit Call";
  return <div className="space-y-4">
    <section className={card}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-display text-lg font-semibold">{record.call_type === "agent" ? "Agent" : "Client"} Details & Follow-up</h3>
        {!closed ? <button disabled={pending} className={secondary} onClick={() => openDialog("details")}>Edit {record.call_type === "agent" ? "Agent" : "Client"} Details</button> : null}
      </div>
      <dl className="mt-5 grid gap-x-6 gap-y-5 text-sm sm:grid-cols-2 lg:grid-cols-3">
        <div><dt className="text-xs text-[var(--muted)]">{record.call_type === "agent" ? "Agent name" : "Customer name"}</dt><dd className="mt-1 break-words font-medium">{record.customer_name}</dd></div>
        <div><dt className="text-xs text-[var(--muted)]">Call type</dt><dd className="mt-1 font-medium">{record.call_type === "agent" ? "Agent call" : "Direct call"}</dd></div>
        <div><dt className="text-xs text-[var(--muted)]">Phone number</dt><dd className="mt-1 font-medium"><a className="text-[var(--brand-deep)]" href={"tel:" + record.phone.replace(/[^+\d]/g, "")}>{record.phone}</a></dd></div>
        <div><dt className="text-xs text-[var(--muted)]">Original property</dt><dd className="mt-1 font-medium">{original ? <CrmPropertyLink refNo={original.label} /> : "General inquiry"}</dd></div>
        <div><dt className="text-xs text-[var(--muted)]">Contact source</dt><dd className="mt-1 font-medium">{record.contact_source ?? "Not recorded"}</dd></div>
        <div><dt className="text-xs text-[var(--muted)]">Next follow-up (Sri Lanka)</dt><dd className="mt-1 font-medium">{record.next_follow_up_at ? crmDate(record.next_follow_up_at) : "No follow-up set"}</dd></div>
      </dl>
      <dl className="mt-5 grid gap-5 border-t border-[var(--line)] pt-4 text-sm sm:grid-cols-2">
        <div><dt className="text-xs text-[var(--muted)]">Remarks</dt><dd className="mt-1 whitespace-pre-wrap break-words">{record.remarks || "No remarks recorded."}</dd></div>
        <div><dt className="text-xs text-[var(--muted)]">{record.call_type === "agent" ? "Agent feedback" : "Customer feedback"}</dt><dd className="mt-1 whitespace-pre-wrap break-words">{record.feedback || "No feedback recorded."}</dd></div>
      </dl>
    </section>
    <InquiryStatusAndPriority record={record} run={run} pending={pending} saveError={saveError} />
    <section className={card}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-display text-lg font-semibold">Call History ({calls.length})</h3>
        {!closed ? <button disabled={pending} className={primary} onClick={() => openDialog("call")}>+ Log or Schedule a Follow-up Call</button> : null}
      </div>
      {!calls.length ? <p className="mt-4 text-sm text-[var(--muted)]">No calls recorded yet.</p> : null}
      <ul className="mt-3 divide-y divide-[var(--line)]">{calls.map((call) => <li key={call.id} className="py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><div className="flex flex-wrap items-center gap-2"><p className="text-sm font-semibold capitalize">{call.direction} call</p><Pill tone={call.status === "scheduled" ? "amber" : call.status === "cancelled" ? "neutral" : "green"}>{call.status ?? "completed"}</Pill></div><p className="mt-1 text-xs text-[var(--muted)]">{crmDate(call.called_at)} · {call.actor_name}</p></div>
          {!closed ? <button className={secondary} disabled={pending} onClick={() => { setSelectedCall(call); openDialog("call_status"); }}>{call.status === "scheduled" ? "Update Call" : "Edit Call"}</button> : null}
        </div>
        {call.notes ? <p className="mt-3 whitespace-pre-wrap break-words text-sm">{call.notes}</p> : null}
      </li>)}</ul>
    </section>
    <PopupDialog open={dialog !== null} title={title} subtitle="All dates and times use Sri Lanka time." busy={pending} onClose={closeDialog} size="lg">
      <form className="space-y-4" onSubmit={(event) => {
        const data = values(event);
        setSubmitted(true);
        if (dialog === "details") run("details", { ...data, next_follow_up_at: crmDateIso(data.next_follow_up_at) }, closeDialog);
        else if (dialog === "call") run("call", { ...data, called_at: crmDateIso(data.called_at) }, closeDialog);
        else if (selectedCall) run("call_update", { ...data, call_id: selectedCall.id, called_at: crmDateIso(data.called_at), expected_call_updated_at: selectedCall.updated_at }, closeDialog);
      }}>
        {dialog === "details" ? <fieldset disabled={pending || closed} className="grid gap-4 sm:grid-cols-2">
          <Field label={record.call_type === "agent" ? "Agent Name *" : "Customer Name *"}><input name="customer_name" required maxLength={200} defaultValue={record.customer_name} className={fieldClass} /></Field>
          <Field label="Phone Number *"><input name="phone" required type="tel" maxLength={40} defaultValue={record.phone} className={fieldClass} /></Field>
          <ContactSourceField value={record.contact_source} />
          <Field label="Next Follow-up (Sri Lanka)"><input name="next_follow_up_at" type="datetime-local" defaultValue={crmDateInput(record.next_follow_up_at)} className={fieldClass} /></Field>
          <Field label="Remarks"><textarea name="remarks" rows={3} maxLength={8000} defaultValue={record.remarks} className={fieldClass} /></Field>
          <Field label={record.call_type === "agent" ? "Agent Feedback" : "Customer Feedback"}><textarea name="feedback" rows={3} maxLength={8000} defaultValue={record.feedback} className={fieldClass} /></Field>
        </fieldset> : dialog === "call" ? <fieldset disabled={pending || closed} className="grid gap-4 sm:grid-cols-2">
          <Field label="Direction"><select name="direction" className={fieldClass}><option value="outgoing">Outgoing</option><option value="incoming">Incoming</option></select></Field>
          <Field label="Call Time (Sri Lanka)"><input name="called_at" type="datetime-local" required defaultValue={crmDateInput(new Date().toISOString())} className={fieldClass} /></Field>
          <Field label="Call Status"><select name="call_status" className={fieldClass}><option value="completed">Completed call</option><option value="scheduled">Scheduled call</option></select></Field>
          <div className="sm:col-span-2"><Field label="Discussion / Outcome"><textarea name="notes" rows={3} required maxLength={8000} className={fieldClass} /></Field></div>
        </fieldset> : selectedCall ? <fieldset disabled={pending || closed} className="grid gap-4 sm:grid-cols-2">
          <CallFields call={selectedCall} />
        </fieldset> : null}
        {submitted && saveError ? <p role="alert" className="text-sm text-[var(--danger)]">{saveError}</p> : null}
        <div className="flex justify-end gap-2">
          <button type="button" disabled={pending} className={secondary} onClick={closeDialog}>Cancel</button>
          <button disabled={pending || closed} className={primary}>{pending ? "Saving…" : dialog === "details" ? "Save Client Details" : dialog === "call" ? "Save Follow-up Call" : "Save Call"}</button>
        </div>
      </form>
    </PopupDialog>
  </div>;
}
function InquiryEditor({ record, calls, propertyOptions, run, pending, ...searchOptions }: { record: CrmCase; calls: CrmDetail["calls"]; propertyOptions: CrmOption[]; run: Run; pending: boolean } & SearchOptions) {
  const [filters, setFilters] = useState(() => searchFiltersFromParams(record.inquiry_filters));
  const [description, setDescription] = useState(record.inquiry_description);
  const [parsedDescription, setParsedDescription] = useState(record.inquiry_description);
  const snapshot = JSON.stringify({ filters: { ...filters, advanced: "" }, description });
  const [savedSnapshot, setSavedSnapshot] = useState(snapshot);
  const filtersKey = JSON.stringify({ ...filters, advanced: "" });
  const [preview, setPreview] = useState<{ key: string; matches: CrmMatch[]; error: string | null }>({ key: "", matches: [], error: null });
  const [selection, setSelection] = useState<{ key: string; ids: string[] }>({ key: "", ids: [] });
  const [selectionError, setSelectionError] = useState<string | null>(null);
  const loading = preview.key !== filtersKey;
  const matches = loading ? [] : preview.matches;
  const error = loading ? null : preview.error;
  const existing = new Set(propertyOptions.filter((option) => option.kind === "internal").map((option) => option.property_id));
  const available = matches.filter((match) => !existing.has(match.property_id));
  const selectedIds = selection.key === filtersKey ? selection.ids.filter((id) => available.some((match) => match.property_id === id)) : [];
  const dirty = snapshot !== savedSnapshot || selectedIds.length > 0;
  const needsSearch = description !== parsedDescription;
  useEffect(() => {
    if (!dirty) return;
    const unload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    const navigate = (event: MouseEvent) => {
      const anchor = (event.target as Element).closest("a[href]");
      if (!anchor || anchor.closest("[data-crm-property-preview]") || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || anchor.getAttribute("target") === "_blank") return;
      if (!window.confirm("Discard unsaved inquiry requirements and property selections?")) { event.preventDefault(); event.stopImmediatePropagation(); }
    };
    window.addEventListener("beforeunload", unload);
    document.addEventListener("click", navigate, true);
    return () => { window.removeEventListener("beforeunload", unload); document.removeEventListener("click", navigate, true); };
  }, [dirty]);
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      previewCrmMatches(filters).then((result) => {
        if (active) setPreview({ key: filtersKey, matches: result.ok ? result.data : [], error: result.ok ? null : result.error });
      }).catch(() => { if (active) setPreview({ key: filtersKey, matches: [], error: "Could not load matches. Try again." }); });
    }, 600);
    return () => { active = false; clearTimeout(timer); };
  }, [filters, filtersKey]);
  const closed = Boolean(record.closed_at);
  function saveInquiry() {
    if (needsSearch) { setSelectionError("Search the updated requirements before saving."); return; }
    const form = document.getElementById("crm-search-" + record.id);
    const current = form instanceof HTMLFormElement ? searchFiltersFromParams(Object.fromEntries(filterFormParams(form))) : filters;
    if (selectedIds.length && JSON.stringify({ ...current, advanced: "" }) !== filtersKey) {
      setFilters(current);
      setSelectionError("Requirements changed. Review the refreshed matches and select the properties again.");
      return;
    }
    setFilters(current); setSelectionError(null);
    run("inquiry", { filters: current, description, selected_property_ids: selectedIds }, () => {
      setSavedSnapshot(JSON.stringify({ filters: { ...current, advanced: "" }, description }));
      setSelection({ key: "", ids: [] });
    });
  }
  return <div className="space-y-4">
    <fieldset disabled={closed || pending} className="min-w-0 space-y-4">
      <PropertySearchForm {...searchOptions} filters={filters} onFiltersChange={setFilters} description={description} onDescriptionChange={setDescription} onSearchApplied={(text) => { setParsedDescription(text); setSelectionError(null); }} formId={"crm-search-" + record.id} compact
        quickSearchActions={!closed ? <CallNotesImport calls={calls} description={description} pending={pending} onImport={setDescription} /> : undefined} />
    </fieldset>
    <section className={card} aria-busy={loading}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-display text-lg font-semibold">{loading ? "Finding Matching Properties…" : "Matching Properties (" + matches.length + ")"}</h3>
        {!closed ? <button disabled={pending || needsSearch || !hasCrmRequirements(filters)} className={primary} onClick={saveInquiry}>{pending ? "Saving…" : selectedIds.length ? "Save Inquiry & Add Selected Properties" : "Save Inquiry"}</button> : null}
      </div>
      {error ? <p role="alert" className="mt-3 text-sm text-[var(--danger)]">{error}</p> : null}
      {selectionError ? <p role="alert" className="mt-3 text-sm text-[var(--danger)]">{selectionError}</p> : null}
      {needsSearch ? <p role="status" className="mt-3 text-sm text-[var(--muted)]">Search the updated requirements before saving.</p> : null}
      {!loading && !error && !matches.length ? <p className="mt-4 text-sm text-[var(--muted)]">{hasCrmRequirements(filters) ? "No properties meet the 80% threshold. Keep the inquiry open for follow-up, or record outside options." : "Enter a requirement to find matching properties."}</p> : null}
      {!closed && available.length ? <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] pb-3 text-xs">
        <label className="flex items-center gap-2 font-medium"><input type="checkbox" aria-label="Select all matching properties" checked={selectedIds.length === available.length} disabled={pending || loading} className="h-4 w-4 accent-[var(--brand)]" onChange={(event) => { setSelection({ key: filtersKey, ids: event.target.checked ? available.map((match) => match.property_id) : [] }); setSelectionError(null); }} />Select all available matches</label>
        <span className="text-[var(--muted)]">{selectedIds.length} selected</span>
      </div> : null}
      <ul className="mt-3 divide-y divide-[var(--line)]">{matches.map((match) => {
        const added = existing.has(match.property_id);
        return <li key={match.property_id} className="flex items-start gap-3 py-3">
          {!closed && !added ? <input type="checkbox" aria-label={"Select property " + match.ref_no} checked={selectedIds.includes(match.property_id)} disabled={pending || loading} className="mt-1 h-4 w-4 shrink-0 accent-[var(--brand)]" onChange={(event) => {
            setSelection({ key: filtersKey, ids: event.target.checked ? [...selectedIds, match.property_id] : selectedIds.filter((id) => id !== match.property_id) }); setSelectionError(null);
          }} /> : null}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center justify-between gap-2"><div className="flex flex-wrap items-center gap-2"><CrmPropertyLink refNo={match.ref_no} />{added ? <Pill tone="neutral">In Property Options</Pill> : null}</div><Pill tone="green">{match.match_percent}% match</Pill></div>
            <p className="mt-1 text-sm">{match.property_type} · {match.city || "—"} · {match.price_total == null ? "Price on request" : match.currency + " " + Number(match.price_total).toLocaleString()}</p>
            <p className="mt-1 text-xs text-[var(--muted)]">Matched: {match.match_hits.join(", ")}</p>
          </div>
        </li>;
      })}</ul>
    </section>
  </div>;
}
function CallNotesImport({ calls, description, pending, onImport }: { calls: CrmDetail["calls"]; description: string; pending: boolean; onImport: (text: string) => void }) {
  const notesCalls = calls.filter((call) => call.notes.trim()).toSorted((a, b) => Date.parse(b.called_at) - Date.parse(a.called_at));
  const [open, setOpen] = useState(false);
  const [selectedId, setSelectedId] = useState("");
  const [mode, setMode] = useState<"append" | "replace">("append");
  const selected = notesCalls.find((call) => call.id === selectedId);
  const text = selected ? mode === "append" && description.trim() ? description + "\n\n" + selected.notes : selected.notes : "";
  const tooLong = text.length > 8000;
  return <>
    <button type="button" disabled={pending || !notesCalls.length} className={secondary} title={notesCalls.length ? "Copy notes from a call linked to this inquiry" : "No call notes are available for this inquiry"} onClick={() => {
      setSelectedId((notesCalls.find((call) => call.status === "completed") ?? notesCalls[0]).id);
      setMode(description.trim() ? "append" : "replace"); setOpen(true);
    }}>Import from Call Notes</button>
    <PopupDialog open={open} onClose={() => setOpen(false)} title="Import from Call Notes" busy={pending} size="lg">
      <form className="space-y-4" onSubmit={(event) => {
        event.preventDefault();
        if (!selected || tooLong || pending) return;
        onImport(text); setOpen(false);
      }}>
        <fieldset disabled={pending} className="space-y-4">
          <Field label="Call"><select aria-label="Call to import" value={selectedId} onChange={(event) => setSelectedId(event.target.value)} className={fieldClass}>{notesCalls.map((call) => <option key={call.id} value={call.id}>{crmDate(call.called_at)} · {call.direction} · {call.status} · {call.actor_name}</option>)}</select></Field>
          <div><p className="mb-2 text-xs font-semibold text-[var(--muted)]">Call notes</p><div aria-label="Call notes preview" className="max-h-52 overflow-y-auto whitespace-pre-wrap break-words rounded-xl border border-[var(--line)] bg-[var(--bg)]/50 p-3 text-sm">{selected?.notes}</div></div>
          {description.trim() ? <Field label="Import mode"><select aria-label="Import mode" value={mode} onChange={(event) => setMode(event.target.value as typeof mode)} className={fieldClass}><option value="append">Append to existing text</option><option value="replace">Replace existing text</option></select></Field> : null}
        </fieldset>
        {tooLong ? <p role="alert" className="text-sm text-[var(--danger)]">The combined text exceeds 8,000 characters. Choose Replace existing text or shorten the current description.</p> : null}
        <div className="flex justify-end gap-2"><button type="button" disabled={pending} className={secondary} onClick={() => setOpen(false)}>Cancel</button><button disabled={pending || !selected || tooLong} className={primary}>Import Notes</button></div>
      </form>
    </PopupDialog>
  </>;
}

function InquiryStatusAndPriority({ record, run, pending, saveError }: { record: CrmCase; run: Run; pending: boolean; saveError: string | null }) {
  const [editing, setEditing] = useState<"status" | "priority" | null>(null);
  const [submitted, setSubmitted] = useState(false);
  function closeDialog() { setEditing(null); }
  const save: Run = (command, data, after, targetId) => {
    setSubmitted(true);
    run(command, data, () => { after?.(); closeDialog(); }, targetId);
  };
  return <>
    <section className={card}>
      <h3 className="font-display text-lg font-semibold">Inquiry Status & Priority</h3>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--line)] p-4">
          <div><p className="mb-2 text-xs text-[var(--muted)]">Inquiry status</p><InquiryStatusBadge record={record} /></div>
          <button disabled={pending} className={secondary} onClick={() => { setSubmitted(false); setEditing("status"); }}>Change Status</button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--line)] p-4">
          <div><p className="mb-2 text-xs text-[var(--muted)]">Priority</p><Pill tone={record.priority === "Urgent" ? "red" : record.priority === "High" ? "amber" : "neutral"}>{record.priority ?? "Normal"}</Pill></div>
          {!record.closed_at ? <button disabled={pending} className={secondary} onClick={() => { setSubmitted(false); setEditing("priority"); }}>Change Priority</button> : <p className="text-xs text-[var(--muted)]">Reopen to change priority.</p>}
        </div>
      </div>
    </section>
    <PopupDialog open={editing !== null} title={editing === "priority" ? "Change Inquiry Priority" : "Change Inquiry Status"} busy={pending} onClose={closeDialog} size="lg">
      {editing === "status" ? <InquiryStatusEditor record={record} run={save} pending={pending} onCancel={closeDialog} saveError={submitted ? saveError : null} /> : editing === "priority" ? <InquiryPriorityEditor record={record} run={save} pending={pending} onCancel={closeDialog} saveError={submitted ? saveError : null} /> : null}
    </PopupDialog>
  </>;
}

function InquiryStatusEditor({ record, run, pending, onCancel, saveError }: { record: CrmCase; run: Run; pending: boolean; onCancel: () => void; saveError: string | null }) {
  const [status, setStatus] = useState(record.inquiry_status ?? "Active");
  return <form className="space-y-4" onSubmit={(event) => run("inquiry_status", values(event))}>
    <fieldset disabled={pending} className="space-y-4">
      <Field label="Inquiry Status"><select name="inquiry_status" aria-label="Inquiry Status" value={status} onChange={(event) => setStatus(event.target.value as typeof status)} className={fieldClass}>
        {CRM_INQUIRY_STATUSES.map((value) => <option key={value} value={value}>{value}</option>)}
      </select></Field>
      {status === "Closed" || status === "Lost" ? <>
        <input type="hidden" name="stage" value="closed_lost" />
        <Field label={status === "Lost" ? "Loss Reason *" : "Closure Summary *"}><textarea name="reason" rows={3} required maxLength={8000} defaultValue={record.closed_at ? record.closure_reason : ""} className={fieldClass} /></Field>
        <p className="text-xs text-[var(--muted)]">Complete or cancel scheduled calls and resolve outstanding viewings before closing.</p>
      </> : null}
      {record.closed_at && status !== "Closed" && status !== "Lost" ? <p className="text-xs text-[var(--muted)]">Saving this status will reopen the inquiry and retain its history.</p> : null}
      {saveError ? <p role="alert" className="text-sm text-[var(--danger)]">{saveError}</p> : null}
      <div className="flex justify-end gap-2"><button type="button" className={secondary} disabled={pending} onClick={onCancel}>Cancel</button><button className={primary} disabled={pending || status === (record.inquiry_status ?? "Active")}>{pending ? "Saving…" : "Save Inquiry Status"}</button></div>
    </fieldset>
  </form>;
}

function InquiryPriorityEditor({ record, run, pending, onCancel, saveError }: { record: CrmCase; run: Run; pending: boolean; onCancel: () => void; saveError: string | null }) {
  const [priority, setPriority] = useState(record.priority ?? "Normal");
  return <form className="space-y-4" onSubmit={(event) => run("inquiry_priority", values(event))}>
    <fieldset disabled={pending || Boolean(record.closed_at)} className="space-y-4">
      <Field label="Priority"><select name="priority" aria-label="Inquiry Priority" value={priority} onChange={(event) => setPriority(event.target.value as typeof priority)} className={fieldClass}>
        {CRM_PRIORITIES.map((value) => <option key={value} value={value}>{value}</option>)}
      </select></Field>
      {saveError ? <p role="alert" className="text-sm text-[var(--danger)]">{saveError}</p> : null}
      <div className="flex justify-end gap-2"><button type="button" className={secondary} disabled={pending} onClick={onCancel}>Cancel</button>{!record.closed_at ? <button className={primary} disabled={pending || priority === (record.priority ?? "Normal")}>{pending ? "Saving…" : "Save Priority"}</button> : null}</div>
    </fieldset>
    {record.closed_at ? <p className="text-xs text-[var(--muted)]">Reopen the inquiry to change its priority.</p> : null}
  </form>;
}

function OptionsEditor({ detail, pending, run, saveError, mode, members, onOffer, onInquiry }: { detail: CrmDetail; pending: boolean; run: Run; saveError: string | null; mode: "options" | "appointments"; members: CrmMember[]; onOffer: () => void; onInquiry: () => void }) {
  const { record, options, appointments } = detail;
  const closed = Boolean(record.closed_at);
  const offered = options.filter((o) => o.offered_at);
  const [editing, setEditing] = useState<CrmAppointment | null>(null);
  const [showAppointment, setShowAppointment] = useState(false);
  const [removing, setRemoving] = useState<CrmOption | null>(null);
  const inside = options.filter((o) => o.kind === "internal");
  const outside = options.filter((o) => o.kind === "outside");
  const optionsLocked = closed || record.stage === "offer" || record.stage === "legal";
  return <div className="space-y-4">
    {mode === "options" ? <>
    <section className={card}><h3 className="font-display text-lg font-semibold">Inside Property Options ({inside.length})</h3>
      {!inside.length ? <p className="mt-4 text-sm text-[var(--muted)]">Save inquiry requirements to capture matching properties.</p> : null}
      <ul className="mt-3 divide-y divide-[var(--line)]">{inside.map((option) => <li key={option.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
        <div><CrmPropertyLink refNo={option.label} />{option.match_percent !== null ? <span className="ml-2 text-xs text-[var(--brand-deep)]">{option.match_percent}% match</span> : <span className="ml-2 text-xs text-[var(--muted)]">Original / previously offered option</span>}
          <p className="mt-1 text-xs text-[var(--muted)]">{appointments.filter((a) => a.option_id === option.id && a.status === "completed").length} completed appointment(s)</p></div>
        <div className="flex flex-wrap items-center gap-3"><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={Boolean(option.offered_at)} disabled={pending || optionsLocked} className="h-4 w-4 accent-[var(--brand)]" onChange={(e) => run("option", { option_id: option.id, offered: e.target.checked })} />{record.call_type === "agent" ? "Shared with Agent" : "Shared with Client"}</label>{!optionsLocked && !option.offered_at && !appointments.some((appointment) => appointment.option_id === option.id) ? <button className={secondary} disabled={pending} onClick={() => setRemoving(option)}>Remove {option.label}</button> : null}</div>
      </li>)}</ul>
    </section>
    <PopupDialog open={Boolean(removing)} title="Remove Property Option" busy={pending} onClose={() => setRemoving(null)}>
      <p className="text-sm">Remove {removing?.label} from this inquiry&apos;s options?</p>
      {saveError ? <p role="alert" className="mt-3 text-sm text-[var(--danger)]">{saveError}</p> : null}
      <div className="mt-5 flex justify-end gap-2"><button className={secondary} disabled={pending} onClick={() => setRemoving(null)}>Cancel</button><button className={primary} disabled={pending || !removing} onClick={() => run("remove_option", { option_id: removing!.id }, () => setRemoving(null))}>Remove Property</button></div>
    </PopupDialog>
    <form key={`outside-${record.updated_at}`} className={`${card} space-y-4`} onSubmit={(event) => { const data = values(event); run("outside", { count: Number(data.count), notes: data.notes }); }}>
      <h3 className="font-display text-lg font-semibold">Outside / Partner Options</h3>
      <fieldset disabled={pending || optionsLocked} className="grid gap-4 sm:grid-cols-2">
        <Field label="Outside Property Count"><input type="number" name="count" min={0} max={100} step={1} required defaultValue={record.outside_count} className={fieldClass} /></Field>
        <Field label="Outside Property Notes"><textarea name="notes" rows={3} maxLength={8000} defaultValue={record.outside_notes} placeholder="Partner names, options discussed, and other details" className={fieldClass} /></Field>
      </fieldset>
      {!optionsLocked ? <button disabled={pending} className={secondary}>Save Outside Options</button> : null}
    </form>
    {outside.length ? <section className={card}><h3 className="font-display text-lg font-semibold">Identify Outside Options</h3>
      <div className="mt-3 divide-y divide-[var(--line)]">{outside.map((option) => <OutsideOption key={`${option.id}-${record.updated_at}`} option={option} pending={pending} closed={optionsLocked} run={run} />)}</div>
    </section> : null}
    </> : null}
    {mode === "appointments" ? <section className={card}>
      <div className="flex flex-wrap items-center justify-between gap-3"><h3 className="font-display text-lg font-semibold">Appointments ({appointments.length})</h3>
        <div className="flex flex-wrap gap-2">{!closed && record.origin === "direct_appointment" && record.stage === "appointments" ? <button disabled={pending} className={secondary} onClick={() => run("promote", {}, onInquiry)}>Move to Inquiries</button> : null}{!closed ? <button disabled={pending || !offered.length} className={primary} onClick={() => { setEditing(null); setShowAppointment(true); }}>+ Record Appointment</button> : null}</div>
      </div>
      {!offered.length && !closed ? <p className="mt-3 text-sm text-[var(--muted)]">Mark an inside option as offered or add outside options before recording an appointment.</p> : null}
      {!appointments.length ? <p className="mt-4 text-sm text-[var(--muted)]">No appointments recorded yet.</p> : null}
      <ul className="mt-3 divide-y divide-[var(--line)]">{appointments.map((appointment) => {
        const option = options.find((o) => o.id === appointment.option_id);
        return <li key={appointment.id} className="py-4">
          <div className="flex flex-wrap items-center justify-between gap-2"><div className="flex flex-wrap items-center gap-2">
            {option?.kind === "internal" ? <CrmPropertyLink refNo={option.label} /> : <span className="text-sm font-semibold">{option?.label ?? "Outside property"}</span>}
            <Pill tone={appointment.status === "completed" ? "green" : appointment.status === "scheduled" ? "amber" : "neutral"}>{appointment.status.replace("_", " ")}</Pill></div>
            <div className="flex gap-2">{appointment.status === "completed" && !closed && record.stage !== "legal" ? <button disabled={pending} className={primary} onClick={onOffer}>{detail.deal ? "View Offer" : "Create Offer"}</button> : null}{!closed ? <button disabled={pending} className={secondary} onClick={() => { setEditing(appointment); setShowAppointment(true); }}>Update</button> : null}</div>
          </div><p className="mt-2 text-sm">{crmDate(appointment.scheduled_at)} · {option?.kind === "internal" ? "Inside property" : "Outside property"} · {appointment.member_name ?? "Member not recorded"}</p>
          {appointment.notes ? <p className="mt-2 whitespace-pre-wrap text-sm text-[var(--muted)]">{appointment.notes}</p> : null}
          {appointment.feedback ? <p className="mt-2 whitespace-pre-wrap text-sm"><strong>Feedback:</strong> {appointment.feedback}</p> : null}
        </li>;
      })}</ul>
    </section> : null}
    <PopupDialog open={showAppointment} onClose={() => setShowAppointment(false)} busy={pending} title={editing ? "Update Appointment" : "Record Appointment"} subtitle="All appointment times are in Sri Lanka time." size="lg">
      <form key={editing?.id ?? `new-${showAppointment}`} className="space-y-4 p-5" onSubmit={(event) => {
        const data = values(event); run("appointment", { ...data, id: editing?.id ?? "", scheduled_at: crmDateIso(data.scheduled_at) }, () => setShowAppointment(false));
      }}>
        <fieldset disabled={pending} className="grid gap-4 sm:grid-cols-2">
          <Field label="Property Option *"><select name="option_id" defaultValue={editing?.option_id} required className={fieldClass}>
            <option value="">Choose an offered option</option>{offered.filter((o) => !editing || o.id === editing.option_id).map((o) => <option key={o.id} value={o.id}>{o.kind === "outside" ? "Outside · " : "Inside · "}{o.label}</option>)}
          </select></Field>
          <Field label="Appointment Time *"><input name="scheduled_at" type="datetime-local" required defaultValue={crmDateInput(editing?.scheduled_at ?? null)} className={fieldClass} /></Field>
          <MemberField members={members} value={editing?.member_id} name={editing?.member_name} />
          <Field label="Status"><select name="status" aria-label="Status" defaultValue={editing?.status ?? "scheduled"} className={fieldClass}>{APPOINTMENT_STATUSES.map((s) => <option key={s} value={s}>{s.replace("_", " ")}</option>)}</select></Field>
          <Field label="Notes"><textarea name="notes" rows={3} defaultValue={editing?.notes} maxLength={8000} className={fieldClass} /></Field>
          <div className="sm:col-span-2"><Field label="Appointment Feedback"><textarea name="feedback" rows={3} defaultValue={editing?.feedback} maxLength={8000} className={fieldClass} /></Field></div>
        </fieldset>
        {saveError ? <p role="alert" className="text-sm text-[var(--danger)]">{saveError}</p> : null}
        <div className="flex justify-end gap-2"><button type="button" disabled={pending} className={secondary} onClick={() => setShowAppointment(false)}>Cancel</button><button disabled={pending} className={primary}>Save Appointment</button></div>
      </form>
    </PopupDialog>
  </div>;
}

function OutsideOption({ option, pending, closed, run }: { option: CrmOption; pending: boolean; closed: boolean; run: Run }) {
  return <form className="space-y-3 py-4" onSubmit={(event) => { run("option", { ...values(event), option_id: option.id, offered: true }); }}>
    <fieldset disabled={pending || closed} className="grid gap-3 sm:grid-cols-2">
      <Field label="Outside Property / Partner Reference"><input name="label" defaultValue={option.label} required maxLength={200} className={fieldClass} /></Field>
      <Field label="Option Notes"><input name="notes" defaultValue={option.notes} maxLength={8000} className={fieldClass} /></Field>
    </fieldset>{!closed ? <button disabled={pending} className={secondary}>Save Option Details</button> : null}
  </form>;
}
