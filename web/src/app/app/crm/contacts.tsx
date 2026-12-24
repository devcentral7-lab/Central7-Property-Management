"use client";

import { useEffect, useState, type FormEvent } from "react";
import { PopupDialog } from "@/components/popup-dialog";
import { Pill, fieldClass, labelClass } from "@/app/app/user-management/ui";
import { CRM_CONTACT_SOURCES, crmDate, crmDateIso, type CrmCallRecord, type CrmClient, type CrmClientDetail, type CrmContactCommand, type CrmContactSaved, type CrmContactSelection } from "@/lib/crm";
import { getCrmCall, getCrmClient, searchCrmInquiries } from "./actions";
import { CallFields } from "./call-fields";
import { CrmHistory } from "./history";

const primary = "rounded-full bg-[var(--brand)] px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--brand-deep)] disabled:opacity-50";
const secondary = "rounded-full border border-[var(--line)] bg-white px-4 py-2 text-sm font-semibold hover:bg-[var(--bg)] disabled:opacity-50";
export type ContactRun = (command: CrmContactCommand, id: string | null, data: Record<string, unknown>, after?: (saved: CrmContactSaved) => void) => void;

export function CrmContactRows({ clients, calls, kind, onSelect }: { clients: CrmClient[]; calls: CrmCallRecord[]; kind: "client" | "call"; onSelect: (selection: CrmContactSelection) => void }) {
  return <>
    <div className="hidden grid-cols-[2fr_1.2fr_1fr_1fr] gap-4 bg-[var(--bg)]/60 px-5 py-3 text-[10px] font-bold uppercase tracking-wider text-[var(--muted)] md:grid">
      {kind === "client" ? <><span>Client</span><span>Contact Source</span><span>Added</span><span>Last Updated</span></> : <><span>Client / Call</span><span>Call Time</span><span>Status</span><span>Inquiry</span></>}
    </div>
    <ul className="divide-y divide-[var(--line)]">{kind === "client" ? clients.map((client) => <li key={client.id}>
      <button onClick={() => onSelect({ kind: "client", id: client.id })} aria-label={"View client " + client.customer_name} className="grid w-full items-center gap-3 px-5 py-4 text-left transition hover:bg-[var(--brand)]/[0.025] md:grid-cols-[2fr_1.2fr_1fr_1fr]">
        <div><p className="text-sm font-semibold">{client.customer_name}</p><p className="mt-1 text-xs text-[var(--muted)]">{client.phone}</p></div>
        <p className="text-xs text-[var(--muted)]">{client.contact_source ?? "Not recorded"}</p><p className="text-xs text-[var(--muted)]">{crmDate(client.created_at)}</p><p className="text-xs text-[var(--muted)]">{crmDate(client.updated_at)}</p>
      </button>
    </li>) : calls.map((call) => <li key={call.id}>
      <button onClick={() => onSelect({ kind: "call", id: call.id })} aria-label={"View call " + call.id} className="grid w-full items-center gap-3 px-5 py-4 text-left transition hover:bg-[var(--brand)]/[0.025] md:grid-cols-[2fr_1.2fr_1fr_1fr]">
        <div><p className="text-sm font-semibold">{call.customer_name}</p><p className="mt-1 text-xs capitalize text-[var(--muted)]">{call.direction} call · {call.phone}{call.property_ref ? " · " + call.property_ref : ""}</p><p className="mt-1 max-w-md truncate text-xs text-[var(--muted)]">{call.notes || "No call notes"}</p></div>
        <p className="text-xs text-[var(--muted)]">{crmDate(call.called_at)}</p><div><Pill tone={call.status === "scheduled" ? "amber" : call.status === "completed" ? "green" : "neutral"}>{call.status}</Pill></div><p className="text-xs text-[var(--muted)]">{call.case_id ? "Linked to inquiry" : call.status === "completed" ? "Ready to convert" : "Not converted"}</p>
      </button>
    </li>)}</ul>
  </>;
}

export function CrmContactDialog({ selection, pending, saveError, run, onClose, onInquiry, onRelated, onAddCall }: {
  selection: CrmContactSelection; pending: boolean; saveError: string | null; run: ContactRun; onClose: () => void;
  onInquiry: (id: string) => void; onRelated: (kind: "calls" | "inquiries", clientId: string) => void; onAddCall: (client: CrmClient) => void;
}) {
  const [mode, setMode] = useState<"view" | "edit_client" | "convert" | "update_call" | "link" | "history">("view");
  const [retry, setRetry] = useState(0);
  const [submitted, setSubmitted] = useState(false);
  const key = selection.kind + ":" + selection.id + ":" + retry;
  const [result, setResult] = useState<{ key: string; client: CrmClientDetail | null; call: CrmCallRecord | null; error: string | null }>({ key: "", client: null, call: null, error: null });
  const loading = result.key !== key;
  useEffect(() => {
    let active = true;
    const request = selection.kind === "client" ? getCrmClient(selection.id).then((response) => ({ key, client: response.ok ? response.data : null, call: null, error: response.ok ? null : response.error }))
      : getCrmCall(selection.id).then((response) => ({ key, client: null, call: response.ok ? response.data : null, error: response.ok ? null : response.error }));
    request.then((response) => { if (active) setResult(response); }).catch(() => { if (active) setResult({ key, client: null, call: null, error: "Could not load these details. Please retry." }); });
    return () => { active = false; };
  }, [selection.kind, selection.id, key]);
  const client = loading ? null : result.client;
  const call = loading ? null : result.call;
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    setSubmitted(true);
    if (mode === "edit_client" && client) run("client_details", client.record.id, { ...data, expected_updated_at: client.record.updated_at }, onClose);
    if (mode === "convert" && call) run("convert_call", call.id, data, (saved) => { onClose(); if (saved.case_id) onInquiry(saved.case_id); });
    if (mode === "update_call" && call) run("update_call", call.id, { ...data, called_at: crmDateIso(String(data.called_at)), expected_updated_at: call.updated_at }, onClose);
    if (mode === "link" && call) run("link_call", call.id, { ...data, expected_updated_at: call.updated_at }, onClose);
  }
  function edit(next: typeof mode) { setSubmitted(false); setMode(next); }
  return <PopupDialog open title={mode === "history" ? "History" : mode === "link" ? "Link Call to Inquiry" : mode === "edit_client" ? "Edit Client Details" : mode === "convert" ? "Convert Call to Inquiry" : mode === "update_call" ? "Edit Call" : selection.kind === "client" ? "Client Details" : "Call Details"} onClose={onClose} busy={pending} size="lg">
    {loading ? <p role="status" className="py-8 text-sm text-[var(--muted)]">Loading details…</p> : result.error ? <div role="alert" className="space-y-3 text-sm text-[var(--danger)]"><p>{result.error}</p><button className={secondary} onClick={() => setRetry((value) => value + 1)}>Retry</button></div> : mode === "history" ? <div className="space-y-4"><CrmHistory scope={selection.kind} id={selection.id} /><button className={secondary} onClick={() => edit("view")}>Back to Details</button></div> : mode !== "view" ? <form className="space-y-4" onSubmit={submit}>
      <fieldset disabled={pending} className="grid gap-4 sm:grid-cols-2">
        {mode === "edit_client" && client ? <>
          <label className={labelClass}>Customer Name *<input name="customer_name" required maxLength={200} defaultValue={client.record.customer_name} className={fieldClass} /></label>
          <label className={labelClass}>Phone Number *<input name="phone" type="tel" required maxLength={40} defaultValue={client.record.phone} className={fieldClass} /></label>
          <label className={labelClass}>Contact Source<select name="contact_source" defaultValue={client.record.contact_source ?? ""} className={fieldClass}><option value="">Select Platform</option>{CRM_CONTACT_SOURCES.map((source) => <option key={source}>{source}</option>)}</select></label>
          <label className={labelClass}>Remarks<textarea name="remarks" rows={3} maxLength={8000} defaultValue={client.record.remarks} className={fieldClass} /></label>
          <label className={labelClass}>Customer Feedback<textarea name="feedback" rows={3} maxLength={8000} defaultValue={client.record.feedback} className={fieldClass} /></label>
        </> : mode === "convert" && call ? <div className="sm:col-span-2"><label className={labelClass}>Inquiry Title *<input name="title" required maxLength={200} defaultValue={call.property_ref ? "Inquiry for " + call.property_ref : "Property inquiry"} className={fieldClass} /></label></div>
          : mode === "link" && call ? <div className="sm:col-span-2"><ExistingInquiryPicker clientId={call.client_id} required /></div> : call ? <CallFields call={call} /> : null}
      </fieldset>
      {submitted && saveError ? <p role="alert" className="text-sm text-[var(--danger)]">{saveError}</p> : null}
      <div className="flex flex-wrap justify-end gap-2"><button type="button" disabled={pending} className={secondary} onClick={() => edit("view")}>Cancel</button><button disabled={pending} className={primary}>{pending ? "Saving…" : mode === "link" ? "Link Call" : mode === "edit_client" ? "Save Client Details" : mode === "convert" ? "Convert to Inquiry" : "Save Call"}</button></div>
    </form> : client ? <div className="space-y-5">
      <dl className="grid gap-5 text-sm sm:grid-cols-2">
        <Detail label="Customer name" value={client.record.customer_name} /><Detail label="Phone number" value={client.record.phone} /><Detail label="Contact source" value={client.record.contact_source ?? "Not recorded"} /><Detail label="Added" value={crmDate(client.record.created_at)} />
        <Detail label="Remarks" value={client.record.remarks || "No remarks recorded."} /><Detail label="Customer feedback" value={client.record.feedback || "No feedback recorded."} />
      </dl>
      <div className="flex flex-wrap gap-3 border-y border-[var(--line)] py-4"><button className={secondary} onClick={() => onRelated("calls", client.record.id)}>View Calls ({client.callCount})</button><button className={secondary} onClick={() => onRelated("inquiries", client.record.id)}>View Inquiries ({client.inquiryCount})</button></div>
      <div className="flex flex-wrap justify-end gap-2"><button className={secondary} onClick={() => edit("history")}>View History</button><button disabled={pending} className={secondary} onClick={() => edit("edit_client")}>Edit Client Details</button><button disabled={pending} className={primary} onClick={() => onAddCall(client.record)}>+ Record Call</button></div>
    </div> : call ? <div className="space-y-5">
      <dl className="grid gap-5 text-sm sm:grid-cols-2"><Detail label="Customer name" value={call.customer_name} /><Detail label="Phone number" value={call.phone} /><Detail label="Call time (Sri Lanka)" value={crmDate(call.called_at)} /><Detail label="Direction" value={call.direction} /><Detail label="Property reference" value={call.property_ref ?? "General inquiry"} /><Detail label="Contact source" value={call.contact_source ?? "Not recorded"} /><Detail label="Call status" value={call.status} /><Detail label="Recorded by" value={call.actor_name} /></dl>
      <dl className="border-t border-[var(--line)] pt-4 text-sm"><Detail label="Call notes" value={call.notes || "No notes recorded."} /></dl>
      {call.status !== "completed" && !call.case_id ? <p className="text-xs text-[var(--muted)]">Complete the call before converting it to an inquiry.</p> : null}
      <div className="flex flex-wrap justify-end gap-2"><button className={secondary} onClick={() => edit("history")}>View History</button><button disabled={pending} className={secondary} onClick={() => edit("update_call")}>{call.status === "scheduled" ? "Update Call" : "Edit Call"}</button>{!call.case_id ? <button className={secondary} disabled={pending} onClick={() => edit("link")}>Link to Existing Inquiry</button> : null}{call.case_id ? <button className={primary} onClick={() => onInquiry(call.case_id!)}>Open Inquiry</button> : call.status === "completed" ? <button className={primary} disabled={pending} onClick={() => edit("convert")}>Convert to Inquiry</button> : null}</div>
    </div> : null}
  </PopupDialog>;
}

export function ExistingInquiryPicker({ clientId, required = false }: { clientId: string; required?: boolean }) {
  const [term, setTerm] = useState("");
  const [page, setPage] = useState(0);
  const [retry, setRetry] = useState(0);
  const [selected, setSelected] = useState<{ id: string; title: string } | null>(null);
  const [result, setResult] = useState<{ key: string; rows: { id: string; title: string }[]; hasMore: boolean; error?: string } | null>(null);
  const key = clientId + ":" + term + ":" + page + ":" + retry;
  const loading = result?.key !== key;
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      searchCrmInquiries(clientId, term, page).then((response) => {
        if (active) setResult(response.ok ? { key, ...response.data } : { key, rows: [], hasMore: false, error: response.error });
      }).catch(() => { if (active) setResult({ key, rows: [], hasMore: false, error: "Could not load inquiries. Try again." }); });
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [clientId, term, page, key]);
  const rows = loading ? [] : result?.rows ?? [];
  return <div className="space-y-2">
    <label className={labelClass}>Find Existing Inquiry<input type="search" value={term} onChange={(event) => { setTerm(event.target.value); setPage(0); }} className={fieldClass} placeholder="Search inquiry title" /></label>
    <label className={labelClass}>Link to Inquiry{required ? " *" : " (Optional)"}<select name="case_id" required={required} value={selected?.id ?? ""} onChange={(event) => setSelected(rows.find((row) => row.id === event.target.value) ?? null)} className={fieldClass}>
      <option value="">{loading ? "Loading inquiries…" : "No inquiry selected"}</option>
      {selected && !rows.some((row) => row.id === selected.id) ? <option value={selected.id}>{selected.title}</option> : null}
      {rows.map((row) => <option key={row.id} value={row.id}>{row.title}</option>)}
    </select></label>
    {!loading && result?.error ? <p role="alert" className="text-xs text-[var(--danger)]">{result.error} <button type="button" className="underline" onClick={() => setRetry((v) => v + 1)}>Retry</button></p> : null}
    <div className="flex justify-between text-xs"><button type="button" disabled={loading || page === 0} onClick={() => setPage(page - 1)}>Previous inquiries</button><button type="button" disabled={loading || !result?.hasMore} onClick={() => setPage(page + 1)}>More inquiries</button></div>
  </div>;
}

function Detail({ label, value }: { label: string; value: string }) {
  return <div className="min-w-0"><dt className="text-xs text-[var(--muted)]">{label}</dt><dd className="mt-1 whitespace-pre-wrap break-words font-medium">{value}</dd></div>;
}
