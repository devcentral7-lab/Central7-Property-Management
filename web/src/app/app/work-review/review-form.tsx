"use client";
import { useState, useTransition } from "react";
import { reviewLegacyWork } from "./actions";

export function LegacyReviewForm({ id, action, eligible, removal, platforms }: {
  id: string; action: string; eligible: boolean; removal: boolean; platforms: string[];
}) {
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const boost = action === "Boost Request";
  return <form className="mt-4 space-y-3" action={form => {
    setError(""); start(async () => { const result = await reviewLegacyWork(form); if (!result.ok) setError(result.error ?? "Could not save"); });
  }}>
    <input type="hidden" name="id" value={id} />
    {!boost && <fieldset><legend className="text-sm font-semibold">Confirmed platforms</legend>
      <div className="mt-2 flex flex-wrap gap-4">{["Ikman", "LPW", "Facebook", "Instagram", "Website"].map(p =>
        <label className="flex items-center gap-2 text-sm" key={p}><input name="platform" type="checkbox" value={p} defaultChecked={platforms.includes(p)} />{p}</label>)}</div>
      <p className="mt-2 text-xs text-[var(--muted)]">Choose platforms from confirmed instructions or publication records.</p>
    </fieldset>}
    <label className="block text-sm font-semibold">Review decision
      <select name="action" required className="mt-1 w-full rounded-xl border border-[var(--line)] bg-[var(--card)] p-2.5">
        <option value="">Select a decision</option>
        {!boost && eligible && <option value="route">{removal ? "Send removal work to platform queue" : "Select platforms and send for admin approval"}</option>}
        {boost && eligible && <option value="complete_boost">Confirm boost completed</option>}
        <option value="dismiss">Close outdated request with an explanation</option>
      </select>
    </label>
    {!eligible && <p className="text-sm text-[var(--muted)]">The current property status prevents routing this request. Review the property before proceeding.</p>}
    <label className="block text-sm font-semibold">Evidence and explanation
      <textarea name="note" required minLength={10} maxLength={2000} rows={3} className="mt-1 w-full rounded-xl border border-[var(--line)] p-3 font-normal" placeholder="Record what was checked and why this decision is correct." />
    </label>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    <button disabled={pending} className="rounded-full bg-[var(--brand)] px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50">{pending ? "Saving…" : "Save review"}</button>
  </form>;
}
