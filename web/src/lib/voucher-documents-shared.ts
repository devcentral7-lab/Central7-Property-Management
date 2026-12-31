import { VOUCHER_DOCUMENTS } from "./payment-voucher-shared";
export const DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;
export const DOCUMENT_CHUNK_BYTES = 1024 * 1024;
export const DOCUMENT_MIMES = ["application/pdf", "image/jpeg", "image/png"] as const;
export type VoucherDocument = { id:string; name:string; mime_type:string; byte_size:number; category:string; status:string; uploaded_by_name:string; uploaded_at:string|null; removed_at:string|null; removed_by_name:string|null; removal_reason:string|null };
export function parseDocument(value: unknown) {
  const d = value as Record<string,unknown> | null;
  if (!d || typeof d !== "object" || typeof d.name !== "string" || !d.name.trim() || d.name.length>200 || /[\x00-\x1f/\\]/.test(d.name)) throw new Error("Choose a document with a valid filename (up to 200 characters)");
  if (!DOCUMENT_MIMES.includes(d.mime_type as typeof DOCUMENT_MIMES[number])) throw new Error("Upload a PDF, JPG or PNG document");
  if (!Number.isInteger(d.byte_size) || Number(d.byte_size)<1 || Number(d.byte_size)>DOCUMENT_MAX_BYTES) throw new Error("Each document must be between 1 byte and 10 MB");
  if (!VOUCHER_DOCUMENTS.includes(d.category as typeof VOUCHER_DOCUMENTS[number])) throw new Error("Choose a document category");
  const mime_type=d.mime_type as string;
  if (!(mime_type==="application/pdf"?/\.pdf$/i:mime_type==="image/png"?/\.png$/i:/\.jpe?g$/i).test(d.name)) throw new Error("The filename must match the document type");
  return {name:d.name.trim(),mime_type,byte_size:Number(d.byte_size),category:d.category as string};
}
export function hasDocumentSignature(bytes:Uint8Array,mime:string) {
  const hex=Array.from(bytes.subarray(0,8),b=>b.toString(16).padStart(2,"0")).join("");
  return mime==="application/pdf"?hex.startsWith("255044462d"):mime==="image/png"?hex==="89504e470d0a1a0a":mime==="image/jpeg"&&hex.startsWith("ffd8ff");
}
