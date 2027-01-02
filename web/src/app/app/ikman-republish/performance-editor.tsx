"use client";

import { useState, useTransition } from "react";
import type { IkmanAdPerformance, IkmanPerformanceInput } from "@/lib/ikman-performance";
import { reviewIkmanItem } from "./actions";
import { saveIkmanPerformance } from "./performance-actions";

export function IkmanPerformanceEditor({ initial, itemId }: { initial: IkmanAdPerformance; itemId?: string }) {
  const [pending, startTransition] = useTransition();
  const [saved, setSaved] = useState(initial);
  const [values, setValues] = useState({ views: initial.views?.toString() ?? "", leads: initial.leads?.toString() ?? "", published: initial.publication_total_known ? String(initial.published_count) : "" });
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  function submit(approve?: boolean) {
    setError(null); setMessage("");
    const input: IkmanPerformanceInput = {
      views: values.views === "" ? null : Number(values.views), leads: values.leads === "" ? null : Number(values.leads),
      published: values.published === "" ? null : Number(values.published), revision: saved.revision, completed: saved.completed_count,
    };
    startTransition(async () => {
      if (approve !== undefined && itemId) {
        const result = await reviewIkmanItem(itemId, approve, note, input);
        if (!result.ok) setError(result.error);
      } else {
        const result = await saveIkmanPerformance(initial.ref_no, input);
        if (!result.ok) setError(result.error);
        else { setSaved(result.data); setMessage("Figures saved."); }
      }
    });
  }
  const fieldClass = "mt-1 w-full min-w-0 rounded-lg border border-[var(--line)] bg-[var(--card)] px-2.5 py-2 text-sm";
  return <form aria-label={`Ikman ad figures for ${initial.ref_no}`} onSubmit={event => { event.preventDefault(); submit(); }} className="space-y-3" data-row-ignore>
    <fieldset disabled={pending} className="grid grid-cols-1 gap-2 sm:grid-cols-3">
      <legend className="mb-2 text-sm font-semibold">Ikman ad figures</legend>
      {([["views", "No of views"], ["leads", "No of leads"], ["published", "Times published"]] as const).map(([key, label]) => <label key={key} className="min-w-0 text-xs font-medium">
        {label}<input aria-label={label} type="number" min={key === "published" ? saved.completed_count : 0} max={2147483647} step={1} value={values[key]} placeholder="Not recorded"
          onChange={event => { setValues({ ...values, [key]: event.target.value }); setMessage(""); }} className={fieldClass} />
      </label>)}
    </fieldset>
    <p className="text-xs text-[var(--muted)]">Enter figures from Ikman. Times published is the total so far, including {saved.completed_count} confirmed system republishes. Future completed republishes are added automatically.</p>
    {saved.updated_at ? <p className="text-xs text-[var(--muted)]">Last entered by {saved.updated_by_name || "Admin"} · {new Date(saved.updated_at).toLocaleString("en-GB", { timeZone: "Asia/Colombo" })}</p> : null}
    {itemId ? <input aria-label="Admin review note" placeholder="Optional note" maxLength={2000} disabled={pending} value={note} onChange={event => setNote(event.target.value)} className={fieldClass} /> : null}
    <div className="flex flex-wrap gap-2">
      <button type="submit" disabled={pending} className="rounded-full border border-[var(--line)] px-3 py-2 text-xs font-semibold disabled:opacity-60">{pending ? "Saving…" : "Save figures"}</button>
      {itemId ? <>
        <button type="button" disabled={pending} onClick={event => { if (event.currentTarget.form?.reportValidity()) submit(true); }} className="rounded-full bg-[var(--brand)] px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">Approve</button>
        <button type="button" disabled={pending} onClick={event => { if (event.currentTarget.form?.reportValidity()) submit(false); }} className="rounded-full border border-[var(--line)] px-4 py-2 text-sm font-semibold text-[var(--brand)] disabled:opacity-60">Decline</button>
      </> : null}
    </div>
    {itemId ? <p className="text-xs text-[var(--muted)]">Approve or Decline also saves these figures.</p> : null}
    {message ? <p role="status" className="text-xs text-emerald-700">{message}</p> : null}
    {error ? <p role="alert" className="text-sm text-[var(--danger)]">{error}</p> : null}
  </form>;
}
