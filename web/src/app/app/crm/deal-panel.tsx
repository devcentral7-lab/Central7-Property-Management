"use client";

import { useEffect, useState, type FormEvent } from "react";
import { PopupDialog } from "@/components/popup-dialog";
import { fieldClass, labelClass } from "@/app/app/user-management/ui";
import { crmDate, crmDateInput, crmDateIso, type CrmCommand, type CrmDetail, type CrmLegalNote } from "@/lib/crm";
import { getCrmLegalNotes } from "./actions";

const primary = "rounded-full bg-[var(--brand)] px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--brand-deep)] disabled:opacity-50";
const secondary = "rounded-full border border-[var(--line)] bg-white px-4 py-2 text-sm font-semibold hover:bg-[var(--bg)] disabled:opacity-50";
type Run = (command: CrmCommand, data: Record<string, unknown>, after?: () => void, targetId?: string) => void;

export function DealPanel({ detail, mode, pending, run, saveError, onStage }: { detail: CrmDetail; mode: "offer" | "legal"; pending: boolean; run: Run; saveError: string | null; onStage: (stage: "legal" | "closure") => void }) {
  const { record, deal, appointments, options } = detail;
  const [dialog, setDialog] = useState<"offer" | "accept" | "note" | "won" | "lost" | null>(null);
  const completed = appointments.filter((appointment) => appointment.status === "completed");
  const property = options.find((option) => option.id === appointments.find((appointment) => appointment.id === deal?.appointment_id)?.option_id);
  const money = (amount: number | null | undefined) => amount == null ? "Not recorded" : `${deal?.currency ?? "LKR"} ${Number(amount).toLocaleString("en-LK", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const closed = Boolean(record.closed_at);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();const data = Object.fromEntries(new FormData(event.currentTarget));
    const after = () => setDialog(null);
    if (dialog === "offer") run("offer", data, after);
    if (dialog === "accept") run("accept_offer", { ...data, advance_paid_at: crmDateIso(String(data.advance_paid_at)) }, () => { after(); onStage("legal"); });
    if (dialog === "note") run("legal_note", data, after);
    if (dialog === "won") run("mark_won", data, () => { after(); onStage("closure"); });
    if (dialog === "lost") run("inquiry_status", { ...data, inquiry_status: "Lost", stage: "closed_lost" }, () => { after(); onStage("closure"); });
  }
  const canOffer = !closed && record.stage !== "legal" && completed.length > 0;
  return <section className="space-y-5 rounded-2xl border border-[var(--line)] bg-white p-5 sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-3"><h3 className="font-display text-lg font-semibold">{mode === "offer" ? "Property Offer" : "Legal Process"}</h3>
      <div className="flex flex-wrap gap-2">
        {mode === "offer" && canOffer ? <button disabled={pending} className={primary} onClick={() => setDialog("offer")}>{deal ? "Edit Offer" : "Create Offer"}</button> : null}
        {mode === "offer" && !closed && record.stage === "offer" && deal ? <button disabled={pending} className={primary} onClick={() => setDialog("accept")}>Record Advance & Start Legal</button> : null}
        {mode === "legal" && !closed && record.stage === "legal" ? <><button disabled={pending} className={secondary} onClick={() => setDialog("note")}>+ Add Legal Note</button><button disabled={pending} className={primary} onClick={() => setDialog("won")}>Mark Sale Won</button></> : null}
        {!closed && deal ? <button disabled={pending} className={secondary} onClick={() => setDialog("lost")}>Mark Lost</button> : null}
      </div>
    </div>
    {deal ? <dl className="grid gap-5 text-sm sm:grid-cols-2 lg:grid-cols-3">{[
      ["Property", property?.label ?? "Property option"], ["Buyer's offer", money(deal.buyer_offer)], ["Seller's expected amount", money(deal.seller_expected)],
      ["Settled amount", money(deal.settled_amount)], ["Advance paid", money(deal.advance_amount)], ["Advance payment date", crmDate(deal.advance_paid_at)],
    ].map(([label, value]) => <div key={label}><dt className="text-xs text-[var(--muted)]">{label}</dt><dd className="mt-1 font-medium">{value}</dd></div>)}</dl>
      : <p className="text-sm text-[var(--muted)]">{completed.length ? "Create an offer for a property viewed by this client or agent." : "Complete a property appointment before creating an offer."}</p>}
    {mode === "legal" ? record.stage === "legal" || deal?.accepted_at ? <LegalNotes caseId={record.id} revision={record.updated_at} /> : <p className="text-sm text-[var(--muted)]">Record the agreed settlement and advance payment from the Offer tab to start legal work.</p> : null}
    <PopupDialog open={dialog !== null} title={dialog === "offer" ? "Property Offer" : dialog === "accept" ? "Record Advance Payment" : dialog === "note" ? "Add Legal Note" : dialog === "won" ? "Complete Sale — Won" : "Mark Process Lost"} onClose={() => setDialog(null)} busy={pending} size="lg">
      <form className="space-y-4" onSubmit={submit}><fieldset disabled={pending} className="grid gap-4 sm:grid-cols-2">
        {dialog === "offer" ? <>
          <label className={labelClass}>Completed Appointment *<select name="appointment_id" aria-label="Completed Appointment *" required defaultValue={deal?.appointment_id ?? ""} className={fieldClass}><option value="">Choose a completed viewing</option>{completed.filter((appointment) => !deal || appointment.id === deal.appointment_id).map((appointment) => <option key={appointment.id} value={appointment.id}>{options.find((option) => option.id === appointment.option_id)?.label} · {crmDate(appointment.scheduled_at)}</option>)}</select></label>
          <label className={labelClass}>Currency<select name="currency" defaultValue={deal?.currency ?? "LKR"} className={fieldClass}><option>LKR</option><option>USD</option></select></label>
          <label className={labelClass}>Buyer&apos;s Offer *<input type="number" name="buyer_offer" min="0.01" max="99999999999999" step="0.01" required defaultValue={deal?.buyer_offer} className={fieldClass} /></label>
          <label className={labelClass}>Seller&apos;s Expected Amount *<input type="number" name="seller_expected" min="0.01" max="99999999999999" step="0.01" required defaultValue={deal?.seller_expected} className={fieldClass} /></label>
          <label className={labelClass}>Settled Amount<input type="number" name="settled_amount" min="0.01" max="99999999999999" step="0.01" defaultValue={deal?.settled_amount ?? ""} className={fieldClass} /></label>
        </> : dialog === "accept" ? <>
          <label className={labelClass}>Settled Amount ({deal?.currency}) *<input type="number" name="settled_amount" min="0.01" max="99999999999999" step="0.01" required defaultValue={deal?.settled_amount ?? ""} className={fieldClass} /></label>
          <label className={labelClass}>Advance Amount ({deal?.currency}) *<input type="number" name="advance_amount" min="0.01" max="99999999999999" step="0.01" required className={fieldClass} /></label>
          <label className={`${labelClass} sm:col-span-2`}>Advance Paid At (Sri Lanka) *<input type="datetime-local" name="advance_paid_at" required defaultValue={crmDateInput(new Date().toISOString())} className={fieldClass} /></label>
        </> : <label className={`${labelClass} sm:col-span-2`}>{dialog === "note" ? "Legal Note *" : dialog === "won" ? "Sale Completion Notes *" : "Reason for Loss *"}<textarea name={dialog === "note" ? "note" : "reason"} required maxLength={8000} rows={5} className={fieldClass} /></label>}
      </fieldset>{saveError ? <p role="alert" className="text-sm text-[var(--danger)]">{saveError}</p> : null}
        <div className="flex justify-end gap-2"><button type="button" disabled={pending} className={secondary} onClick={() => setDialog(null)}>Cancel</button><button disabled={pending} className={primary}>{pending ? "Saving…" : dialog === "offer" ? "Save Offer" : dialog === "accept" ? "Save Advance & Start Legal" : dialog === "note" ? "Add Note" : dialog === "won" ? "Confirm Sale Won" : "Confirm Lost"}</button></div>
      </form>
    </PopupDialog>
  </section>;
}

function LegalNotes({ caseId, revision }: { caseId: string; revision: string }) {
  const [page, setPage] = useState(0);const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ key: string; rows: CrmLegalNote[]; hasMore: boolean; error?: string } | null>(null);
  const key = `${caseId}:${revision}:${page}:${retry}`;
  useEffect(() => {
    let active = true;
    getCrmLegalNotes(caseId, page).then((response) => { if (active) setResult(response.ok ? { key, ...response.data } : { key, rows: [], hasMore: false, error: response.error }); }).catch(() => { if (active) setResult({ key, rows: [], hasMore: false, error: "Could not load legal notes." }); });
    return () => { active = false; };
  }, [caseId, page, key]);
  const loading = result?.key !== key;
  return <div className="space-y-4 border-t border-[var(--line)] pt-5"><h4 className="font-semibold">Legal Note History</h4>
    {loading ? <p role="status" className="text-sm">Loading legal notes…</p> : result?.error ? <div role="alert"><p className="text-sm text-[var(--danger)]">{result.error}</p><button className={secondary} onClick={() => setRetry((value) => value + 1)}>Retry</button></div> : result?.rows.length ? <ol className="space-y-4">{result.rows.map((note) => <li key={note.id} className="rounded-xl border border-[var(--line)] p-4"><p className="text-xs text-[var(--muted)]">{crmDate(note.created_at)} · {note.actor_name}</p><p className="mt-2 whitespace-pre-wrap break-words text-sm">{note.note}</p></li>)}</ol> : <p className="text-sm text-[var(--muted)]">No legal notes yet.</p>}
    <div className="flex justify-between gap-2"><button className={secondary} disabled={loading || page === 0} onClick={() => setPage((value) => value - 1)}>Newer notes</button><button className={secondary} disabled={loading || !result?.hasMore} onClick={() => setPage((value) => value + 1)}>Older notes</button></div>
  </div>;
}
