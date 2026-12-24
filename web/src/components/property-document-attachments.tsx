"use client";

import { useRef, useState } from "react";
import { MAX_PROPERTY_DOCUMENT_BATCH, PROPERTY_DOCUMENT_ACCEPT, PROPERTY_DOCUMENT_CATEGORIES, propertyDocumentHeaderMatches, validatePropertyDocument, type PropertyDocumentCategory, type QueuedPropertyDocument } from "@/lib/property-documents";

export function PropertyDocumentAttachments({ files, configured, disabled, onChange, onPreparing }: {
  files: QueuedPropertyDocument[]; configured: boolean; disabled: boolean;
  onChange: (files: QueuedPropertyDocument[]) => void; onPreparing?: (value: boolean) => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const [category, setCategory] = useState<PropertyDocumentCategory>("Deed");
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function attach(picked: File[]) {
    setPreparing(true); onPreparing?.(true); setError(null);
    const accepted: QueuedPropertyDocument[] = []; const errors: string[] = [];
    try {
      for (const file of picked) {
        if (files.length + accepted.length >= MAX_PROPERTY_DOCUMENT_BATCH) { errors.push("Attach up to 20 documents at a time."); break; }
        try {
          validatePropertyDocument(file.name, file.size, category);
          if (!propertyDocumentHeaderMatches(file.name, new Uint8Array(await file.slice(0, 16).arrayBuffer()))) throw new Error("The file content does not match its extension.");
          accepted.push({ id: crypto.randomUUID(), file, category });
        } catch (problem) { errors.push(file.name + ": " + (problem instanceof Error ? problem.message : "Could not read this file.")); }
      }
      onChange([...files, ...accepted]);
      if (errors.length) setError(errors.join(" "));
    } finally { setPreparing(false); onPreparing?.(false); }
  }
  const inputClass = "rounded-xl border border-[var(--line)] bg-[var(--card)] px-3 py-2 text-sm font-normal";
  return <section className="min-w-0 space-y-4 rounded-2xl border border-[var(--line)] bg-[var(--card)] p-4 sm:p-6">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="font-display text-base font-semibold">Confidential Documents</h2><p className="mt-1 text-sm text-[var(--muted)]">Private to Admins and the staff member who added this property.</p></div>
      <button type="button" disabled={!configured || disabled || preparing} className="rounded-full border border-[var(--brand)] px-4 py-2 text-sm font-semibold text-[var(--brand)] disabled:opacity-50" onClick={() => picker.current?.click()}>{preparing ? "Checking files…" : "Attach Documents"}</button>
    </div>
    {!configured ? <p className="text-sm text-[var(--muted)]">Document storage is not configured. Please contact an administrator.</p> : null}
    <label className="block text-sm font-semibold">Document Category<select aria-label="Document Category" disabled={disabled || preparing || !configured} value={category} onChange={(event) => setCategory(event.target.value as PropertyDocumentCategory)} className={`${inputClass} mt-1 block w-full sm:max-w-sm`}>{PROPERTY_DOCUMENT_CATEGORIES.map((value) => <option key={value}>{value}</option>)}</select></label>
    <input ref={picker} aria-label="Choose confidential documents" type="file" multiple accept={PROPERTY_DOCUMENT_ACCEPT} disabled={!configured || disabled || preparing} className="hidden" onChange={(event) => { const picked = Array.from(event.currentTarget.files ?? []); event.currentTarget.value = ""; if (picked.length) void attach(picked); }} />
    {error ? <p role="alert" className="text-sm text-[var(--danger)]">{error}</p> : null}
    {files.length ? <ul className="divide-y divide-[var(--line)]">{files.map((document) => <li key={document.id} className="flex flex-wrap items-center gap-3 py-3">
      <div className="min-w-0 flex-1"><p className="break-words text-sm font-semibold">{document.file.name}</p><p className="text-xs text-[var(--muted)]">{(document.file.size / 1024 / 1024).toFixed(2)} MB</p></div>
      <select aria-label={`Category for ${document.file.name}`} value={document.category} disabled={disabled || preparing} onChange={(event) => onChange(files.map((item) => item.id === document.id ? { ...item, id: crypto.randomUUID(), category: event.target.value as PropertyDocumentCategory } : item))} className={`${inputClass} max-w-full`}>{PROPERTY_DOCUMENT_CATEGORIES.map((value) => <option key={value}>{value}</option>)}</select>
      <button type="button" aria-label={`Remove document ${document.file.name}`} className="text-sm font-semibold text-[var(--brand)] disabled:opacity-50" disabled={disabled || preparing} onClick={() => onChange(files.filter((item) => item.id !== document.id))}>Remove</button>
    </li>)}</ul> : <p className="text-sm text-[var(--muted)]">No confidential documents attached.</p>}
    <p className="text-xs text-[var(--muted)]">PDF, Word, Excel and scanned images · 25 MB per file. Documents upload when you save and stay out of listing photos, PDFs and shared property links.</p>
  </section>;
}
