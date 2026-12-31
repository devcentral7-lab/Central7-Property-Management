"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { validStaffPhone, type PropertyAssignment } from "@/lib/property-assignment";
import { assignPropertyUser } from "./assignment-actions";

export function PropertyAssignmentEditor({ refNo, assignment, onSaved }: { refNo: string; assignment: PropertyAssignment; onSaved?: () => void }) {
  const router = useRouter();
  const [selected, setSelected] = useState(assignment.userId ?? "");
  const [saved, setSaved] = useState(assignment.userId ?? "");
  const [version, setVersion] = useState(assignment.version);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [pending, startTransition] = useTransition();
  const selectedUser = assignment.users.find(user => user.id === selected);
  return (
    <section className="mb-5 rounded-2xl border border-[var(--line)] bg-[var(--card)] p-4 sm:p-5" aria-label="Staff assignment">
      <h2 className="font-display text-lg font-semibold">Assign a User</h2>
      <p className="mt-1 text-sm text-[var(--muted)]">This user becomes the staff contact on the property and its client PDF.</p>
      <form className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end" onSubmit={event => {
        event.preventDefault();
        if (pending || selected === saved) return;
        setError(""); setMessage("");
        startTransition(async () => {
          const result = await assignPropertyUser(refNo, selected || null, version);
          if (!result.ok) { setError(result.error); return; }
          setVersion(result.data.version); setSaved(result.data.userId ?? "");
          setMessage("Staff contact updated."); router.refresh(); onSaved?.();
        });
      }}>
        <label className="min-w-0 flex-1 text-sm font-medium">Assigned user
          <select value={selected} onChange={event => { setSelected(event.target.value); setMessage(""); }} disabled={pending}
            className="mt-1.5 block w-full rounded-xl border border-[var(--line)] bg-white px-3 py-2.5 font-normal">
            <option value="">Original listing contact</option>
            {saved && !assignment.users.some(user => user.id === saved) ? <option value={saved}>Previously assigned user (unavailable)</option> : null}
            {assignment.users.map(user => <option key={user.id} value={user.id} disabled={!validStaffPhone(user.phone)}>{user.name}{!validStaffPhone(user.phone) ? " — add a profile mobile number first" : ""}</option>)}
          </select>
        </label>
        <button disabled={pending || selected === saved} className="rounded-full bg-[var(--brand)] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[var(--brand-deep)] disabled:opacity-50">{pending ? "Saving…" : "Save Assignment"}</button>
      </form>
      {selectedUser?.phone ? <p className="mt-2 text-sm text-[var(--muted)]">Staff phone: {selectedUser.phone}</p> : null}
      {error ? <p role="alert" className="mt-3 text-sm text-[var(--danger)]">{error}</p> : null}
      {message ? <p role="status" className="mt-3 text-sm text-emerald-700">{message}</p> : null}
    </section>
  );
}
