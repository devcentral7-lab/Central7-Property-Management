"use client";

import { createClient } from "@/lib/supabase/client";
import { completePropertyDocument, preparePropertyDocument } from "@/app/app/properties/document-actions";
import { PROPERTY_DOCUMENT_BUCKET, type QueuedPropertyDocument } from "@/lib/property-documents";

export async function uploadPropertyDocument(refNo: string, document: QueuedPropertyDocument): Promise<void> {
  const prepared = await preparePropertyDocument(refNo, { id: document.id, name: document.file.name, size: document.file.size, category: document.category });
  if (!prepared.ok) throw new Error(prepared.error);
  if (prepared.data.ready) return;
  if (!prepared.data.uploaded) {
    const { path, token, mime } = prepared.data;
    if (!path || !token || !mime) throw new Error("Could not prepare the upload. Please retry.");
    // Send bytes straight to the private bucket, outside Next/Vercel request limits.
    // The storage SDK uses a Blob's own MIME in multipart uploads, rather than
    // fileOptions.contentType. Normalize it for browsers that report an empty/generic type.
    const payload = document.file.slice(0, document.file.size, mime);
    const { error } = await createClient().storage.from(PROPERTY_DOCUMENT_BUCKET).uploadToSignedUrl(path, token, payload, { contentType: mime, cacheControl: "0" });
    if (error) throw new Error("The document could not finish uploading. Please retry.");
  }
  const completed = await completePropertyDocument(document.id);
  if (!completed.ok) throw new Error(completed.error);
}
