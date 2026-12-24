"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { PROPERTY_DOCUMENT_BUCKET, PROPERTY_DOCUMENT_FIELDS, validatePropertyDocument, type PropertyDocument, type PropertyDocumentCategory } from "@/lib/property-documents";
import { completePrivateDocument, loadPrivateDocument, propertyDocumentContext, propertyDocumentsConfigured, validDocumentId, type StoredPropertyDocument } from "@/lib/property-document-storage";

type Result<T> = { ok: true; data: T } | { ok: false; error: string };
function message(error: unknown): string { return error instanceof Error ? error.message : "Document operation failed. Please retry."; }

export async function listPropertyDocuments(refNo: string, page = 0): Promise<Result<{ documents: PropertyDocument[]; hasMore: boolean }>> {
  try {
    if (!Number.isInteger(page) || page < 0 || page > 1000) throw new Error("Invalid document page.");
    const { supabase, property } = await propertyDocumentContext(refNo);
    const { data, error } = await supabase.from("property_documents").select(PROPERTY_DOCUMENT_FIELDS).eq("property_id", property.id)
      .in("status", ["pending", "ready", "deleting"]).order("created_at", { ascending: false }).order("id").range(page * 20, page * 20 + 20);
    if (error) throw new Error("Documents could not be loaded. Please retry or contact an administrator.");
    return { ok: true, data: { documents: (data ?? []).slice(0, 20) as PropertyDocument[], hasMore: (data?.length ?? 0) > 20 } };
  } catch (error) { return { ok: false, error: message(error) }; }
}

export async function preparePropertyDocument(refNo: string, input: { id: string; name: string; size: number; category: PropertyDocumentCategory }): Promise<Result<{ ready: boolean; uploaded?: boolean; path?: string; token?: string; mime?: string }>> {
  try {
    const { supabase, property } = await propertyDocumentContext(refNo);
    if (!propertyDocumentsConfigured()) throw new Error("Confidential documents are not configured. Please contact an administrator.");
    if (!input || typeof input !== "object" || !validDocumentId(input.id) || typeof input.name !== "string" || typeof input.category !== "string") throw new Error("Invalid document upload.");
    const mime = validatePropertyDocument(input.name, input.size, input.category);
    const { data, error } = await supabase.rpc("reserve_property_document", { p_id: input.id, p_property_id: property.id, p_category: input.category, p_file_name: input.name, p_size_bytes: input.size });
    if (error || !data) throw new Error(error?.message ?? "Could not prepare the document upload.");
    const document = data as StoredPropertyDocument;
    if (document.status === "ready") return { ok: true, data: { ready: true } };
    const bucket = createAdminClient().storage.from(PROPERTY_DOCUMENT_BUCKET);
    const existing = await bucket.info(document.storage_path);
    if (existing.data) return { ok: true, data: { ready: false, uploaded: true } };
    if (existing.error && !["404", "400"].includes(String(existing.error.statusCode))) throw new Error("Document storage is unavailable. Please retry.");
    // A short-lived upload token permits only this random path, without overwrite.
    const signed = await supabase.storage.from(PROPERTY_DOCUMENT_BUCKET).createSignedUploadUrl(document.storage_path, { upsert: false });
    if (signed.error || !signed.data) throw new Error("Could not start the document upload. Please retry.");
    return { ok: true, data: { ready: false, path: document.storage_path, token: signed.data.token, mime } };
  } catch (error) { return { ok: false, error: message(error) }; }
}

export async function completePropertyDocument(id: string): Promise<Result<null>> {
  try { await completePrivateDocument(id); revalidatePath("/app/properties"); return { ok: true, data: null }; }
  catch (error) { return { ok: false, error: message(error) }; }
}

export async function removePropertyDocument(id: string): Promise<Result<null>> {
  try {
    const { profile } = await loadPrivateDocument(id);
    const admin = createAdminClient();
    const start = await admin.rpc("manage_property_document", { p_action: "start_remove", p_id: id, p_actor_id: profile.id });
    if (start.error || !start.data) throw new Error("Could not remove this document. Please retry.");
    const document = start.data as StoredPropertyDocument;
    if (document.status !== "deleted") {
      const removed = await admin.storage.from(PROPERTY_DOCUMENT_BUCKET).remove([document.storage_path]);
      if (removed.error) throw new Error("File removal is pending. Please retry removal.");
      const finished = await admin.rpc("manage_property_document", { p_action: "finish_remove", p_id: id, p_actor_id: profile.id });
      if (finished.error) throw new Error("File removal is pending. Please retry removal.");
    }
    revalidatePath("/app/properties");
    return { ok: true, data: null };
  } catch (error) { return { ok: false, error: message(error) }; }
}
