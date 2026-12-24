import "server-only";
import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { PROPERTY_DOCUMENT_BUCKET, propertyDocumentHeaderMatches, validatePropertyDocument, type PropertyDocument } from "@/lib/property-documents";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function validDocumentId(value: string): boolean { return UUID.test(value); }
export function propertyDocumentsConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY && !process.env.SUPABASE_SERVICE_ROLE_KEY.startsWith("REPLACE_ME"));
}
export async function propertyDocumentContext(refNo: string) {
  const profile = await requireProfile();
  if (!["Admin", "User"].includes(profile.role) || !/^C7-\d+$/.test(refNo)) throw new Error("Not allowed to access these documents.");
  const supabase = await createClient();
  const { data: property, error } = await supabase.from("properties").select("id, ref_no, created_by").eq("ref_no", refNo).maybeSingle();
  if (error || !property || profile.role !== "Admin" && property.created_by !== profile.id) throw new Error("Not allowed to access these documents.");
  return { profile, property, supabase };
}
export type StoredPropertyDocument = PropertyDocument & { storage_path: string };
export async function loadPrivateDocument(id: string) {
  const profile = await requireProfile();
  if (!validDocumentId(id) || !["Admin", "User"].includes(profile.role)) throw new Error("Document not found or not allowed.");
  const supabase = await createClient();
  const { data: document, error } = await supabase.from("property_documents").select("id, property_id, category, file_name, mime_type, size_bytes, status, uploaded_by, uploaded_by_name, created_at, storage_path").eq("id", id).maybeSingle();
  // The user's client applies current document/property RLS before any service access.
  if (error || !document) throw new Error("Document not found or not allowed.");
  return { profile, document: document as StoredPropertyDocument };
}
export async function completePrivateDocument(id: string): Promise<void> {
  const { profile, document } = await loadPrivateDocument(id);
  if (document.status === "ready") return;
  if (document.status !== "pending" || document.uploaded_by !== profile.id) throw new Error("This upload cannot be completed.");
  const mime = validatePropertyDocument(document.file_name, Number(document.size_bytes), document.category);
  const admin = createAdminClient();
  const bucket = admin.storage.from(PROPERTY_DOCUMENT_BUCKET);
  const { data: info, error: infoError } = await bucket.info(document.storage_path);
  if (infoError || Number(info?.size) !== Number(document.size_bytes) || info?.contentType !== mime) throw new Error("The uploaded document has an unexpected size or type. Remove it and attach the original file again.");
  const { data: stream, error: downloadError } = await bucket.download(document.storage_path).asStream();
  if (downloadError || !stream) throw new Error("Could not verify the uploaded document. Please retry.");
  const reader = stream.getReader(); const header = new Uint8Array(16); let length = 0;
  try {
    while (length < header.length) {
      const { value, done } = await reader.read();
      if (done) break;
      const part = value.subarray(0, header.length - length); header.set(part, length); length += part.length;
    }
  } finally { await reader.cancel().catch(() => {}); }
  if (!propertyDocumentHeaderMatches(document.file_name, header.subarray(0, length))) throw new Error("The document content does not match its file extension. Remove it and attach a valid file.");
  const { error } = await admin.rpc("manage_property_document", { p_action: "complete", p_id: id, p_actor_id: profile.id });
  if (error) throw new Error("Could not complete this document upload. Please retry.");
}
