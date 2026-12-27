"use client";

import { fieldClass, labelClass } from "@/app/app/user-management/ui";
import { CRM_CONTACT_SOURCES, crmDateInput, type CrmCall } from "@/lib/crm";

export function CallFields({ call }: { call: CrmCall }) {
  return <>
    <label className={labelClass}>Call Type<input readOnly value={call.call_type === "agent" ? "Agent call" : "Direct call"} className={fieldClass} /><input type="hidden" name="call_type" value={call.call_type ?? "direct"} /></label>
    <label className={labelClass}>Call Time (Sri Lanka)<input name="called_at" type="datetime-local" required defaultValue={crmDateInput(call.called_at)} className={fieldClass} /></label>
    <label className={labelClass}>Direction<select name="direction" defaultValue={call.direction} className={fieldClass}><option value="incoming">Incoming</option><option value="outgoing">Outgoing</option></select></label>
    <label className={labelClass}>Call Status<select name="call_status" aria-label="Call Status" defaultValue={call.status} className={fieldClass}><option value="scheduled">Scheduled call</option><option value="completed">Completed call</option><option value="cancelled">Cancelled call</option></select></label>
    <label className={labelClass}>Property Ref No (Optional)<input name="ref_no" maxLength={30} defaultValue={call.property_ref ?? ""} placeholder="C7-7983" className={fieldClass} /></label>
    <label className={labelClass}>Contact Source<select name="contact_source" defaultValue={call.contact_source ?? ""} className={fieldClass}><option value="">Select Platform</option>{CRM_CONTACT_SOURCES.map((source) => <option key={source}>{source}</option>)}</select></label>
    <label className={`${labelClass} sm:col-span-2`}>Call Notes<textarea name="call_notes" maxLength={8000} rows={4} defaultValue={call.notes} className={fieldClass} /></label>
  </>;
}
