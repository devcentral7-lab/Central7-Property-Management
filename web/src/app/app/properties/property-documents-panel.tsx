"use client";

import { useEffect, useState } from "react";
import { PopupDialog } from "@/components/popup-dialog";
import { PropertyDocumentAttachments } from "@/components/property-document-attachments";
import { uploadPropertyDocument } from "@/lib/upload-property-document";
import type { PropertyDocument, QueuedPropertyDocument } from "@/lib/property-documents";
import { listPropertyDocuments, removePropertyDocument } from "./document-actions";

const button = "rounded-full border border-[var(--line)] px-4 py-2 text-sm font-semibold disabled:opacity-50";
export function PropertyDocumentsPanel({ refNo, configured }: { refNo: string; configured: boolean }) {
  const [page, setPage] = useState(0); const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<{ key: string; documents: PropertyDocument[]; hasMore: boolean; error?: string } | null>(null);
  const key = refNo + ":" + page + ":" + refresh;
  const loading = result?.key !== key;
  const [adding, setAdding] = useState(false); const [removing, setRemoving] = useState<PropertyDocument | null>(null);
  const [files, setFiles] = useState<QueuedPropertyDocument[]>([]);
  const [preparing, setPreparing] = useState(false); const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null); const [progress, setProgress] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    listPropertyDocuments(refNo, page).then((response) => { if (active) setResult(response.ok ? { key, ...response.data } : { key, documents: [], hasMore: false, error: response.error }); })
      .catch(() => { if (active) setResult({ key, documents: [], hasMore: false, error: "Could not load documents. Please retry." }); });
    return () => { active = false; };
  }, [refNo, page, key]);
  async function upload() {
    setBusy(true); setError(null); let completed = 0;
    try {
      for (const file of files) {
        setProgress(`Uploading document ${completed + 1} of ${files.length}…`);
        await uploadPropertyDocument(refNo, file); completed++;
      }
      setFiles([]); setAdding(false); setPage(0);
    } catch (problem) { setFiles(files.slice(completed)); setError(problem instanceof Error ? problem.message : "Upload failed. Please retry."); }
    finally { setBusy(false); setProgress(null); setRefresh((value) => value + 1); }
  }
  async function remove() {
    if (!removing) return;
    setBusy(true); setError(null);
    try {
      const response = await removePropertyDocument(removing.id);
      if (!response.ok) throw new Error(response.error);
      setRemoving(null);
    } catch (problem) { setError(problem instanceof Error ? problem.message : "Removal failed. Please retry."); }
    finally { setBusy(false); setRefresh((value) => value + 1); }
  }
  return <section className="mt-5 rounded-2xl border border-[var(--line)] bg-[var(--card)] p-4 sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-display text-base font-semibold">Confidential Documents</h2><p className="mt-1 text-xs text-[var(--muted)]">Admin and property creator access only.</p></div><button className={button} disabled={!configured} onClick={() => { setError(null); setAdding(true); }}>Add Documents</button></div>
    {loading ? <p role="status" className="mt-4 text-sm">Loading documents…</p> : result?.error ? <p role="alert" className="mt-4 text-sm text-[var(--danger)]">{result.error} <button className="underline" onClick={() => setRefresh((value) => value + 1)}>Retry</button></p> : <>
      {!result?.documents.length ? <p className="mt-4 text-sm text-[var(--muted)]">No confidential documents saved.</p> : null}
      <ul className="mt-3 divide-y divide-[var(--line)]">{result?.documents.map((document) => <li key={document.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
        <div className="min-w-0"><p className="break-words text-sm font-semibold">{document.file_name}</p><p className="mt-1 text-xs text-[var(--muted)]">{document.category} · {(Number(document.size_bytes) / 1024 / 1024).toFixed(2)} MB</p><p className="mt-1 text-xs text-[var(--muted)]">{document.uploaded_by_name} · {new Date(document.created_at).toLocaleDateString("en-GB", { timeZone: "Asia/Colombo" })}</p></div>
        <div className="flex flex-wrap gap-2">{document.status === "ready" ? <a className={button} href={`/api/property-documents/${document.id}`} download>Download</a> : <span className="self-center text-xs text-[var(--muted)]">{document.status === "pending" ? "Upload incomplete" : "Removal pending"}</span>}<button className={button} onClick={() => { setError(null); setRemoving(document); }}>{document.status === "deleting" ? "Retry Removal" : "Remove"}</button></div>
      </li>)}</ul>
      {page > 0 || result?.hasMore ? <div className="mt-3 flex justify-between gap-2"><button className={button} disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button><button className={button} disabled={!result?.hasMore} onClick={() => setPage(page + 1)}>Next</button></div> : null}
    </>}
    <PopupDialog open={adding} title="Add Confidential Documents" busy={busy} onClose={() => setAdding(false)} size="xl">
      <PropertyDocumentAttachments files={files} configured={configured} disabled={busy} onChange={setFiles} onPreparing={setPreparing} />
      {progress ? <p role="status" className="mt-3 text-sm">{progress}</p> : null}{error ? <p role="alert" className="mt-3 text-sm text-[var(--danger)]">{error}</p> : null}
      <div className="mt-5 flex justify-end gap-2"><button className={button} disabled={busy} onClick={() => setAdding(false)}>Cancel</button><button className={`${button} bg-[var(--brand)] text-white`} disabled={busy || preparing || !files.length} onClick={() => void upload()}>{busy ? "Uploading…" : "Upload Documents"}</button></div>
    </PopupDialog>
    <PopupDialog open={Boolean(removing)} title="Remove Confidential Document" busy={busy} onClose={() => setRemoving(null)}>
      <p className="break-words text-sm">Permanently remove {removing?.file_name}?</p>{error ? <p role="alert" className="mt-3 text-sm text-[var(--danger)]">{error}</p> : null}
      <div className="mt-5 flex justify-end gap-2"><button className={button} disabled={busy} onClick={() => setRemoving(null)}>Cancel</button><button className={`${button} bg-[var(--brand)] text-white`} disabled={busy} onClick={() => void remove()}>Remove Document</button></div>
    </PopupDialog>
  </section>;
}
