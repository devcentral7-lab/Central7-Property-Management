export const PROPERTY_DOCUMENT_BUCKET = "property-documents";
export const MAX_PROPERTY_DOCUMENT_BYTES = 25 * 1024 * 1024;
export const MAX_PROPERTY_DOCUMENT_BATCH = 20;
export const PROPERTY_DOCUMENT_CATEGORIES = [
  "Deed", "Survey Plan", "Building Plan", "Certificate of Conformity (COC)",
  "Title Report", "Valuation Report", "Approved Plan", "Other Legal / Confidential",
] as const;
export type PropertyDocumentCategory = typeof PROPERTY_DOCUMENT_CATEGORIES[number];
export type QueuedPropertyDocument = { id: string; file: File; category: PropertyDocumentCategory };
export type PropertyDocument = {
  id: string; property_id: string; category: PropertyDocumentCategory; file_name: string;
  mime_type: string; size_bytes: number; status: "pending" | "ready" | "deleting" | "deleted";
  uploaded_by: string; uploaded_by_name: string; created_at: string;
};
export const PROPERTY_DOCUMENT_FIELDS = "id, property_id, category, file_name, mime_type, size_bytes, status, uploaded_by, uploaded_by_name, created_at";
const TYPES: Record<string, string> = {
  pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp",
  tif: "image/tiff", tiff: "image/tiff", doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};
export const PROPERTY_DOCUMENT_ACCEPT = Object.keys(TYPES).map((ext) => "." + ext).join(",");
export function propertyDocumentMime(name: string): string {
  return TYPES[name.split(".").at(-1)?.toLowerCase() ?? ""] ?? "";
}
export function validatePropertyDocument(name: string, size: number, category: string): string {
  if (!name.trim() || name.length > 200 || /[\u0000-\u001f\u007f/\\]/.test(name)) throw new Error("Use a file name under 200 characters without path separators or control characters.");
  const mime = propertyDocumentMime(name);
  if (!mime) throw new Error("Choose a PDF, Word, Excel, JPG, PNG, WebP or TIFF document.");
  if (!Number.isSafeInteger(size) || size < 1 || size > MAX_PROPERTY_DOCUMENT_BYTES) throw new Error("Each document must be between 1 byte and 25 MB.");
  if (!PROPERTY_DOCUMENT_CATEGORIES.includes(category as PropertyDocumentCategory)) throw new Error("Choose a document category.");
  return mime;
}
/** Check the uploaded bytes, independently of the browser-supplied MIME type. */
export function propertyDocumentHeaderMatches(name: string, bytes: Uint8Array): boolean {
  const ext = name.split(".").at(-1)?.toLowerCase();
  const starts = (...signature: number[]) => signature.every((value, i) => bytes[i] === value);
  if (ext === "pdf") return starts(0x25, 0x50, 0x44, 0x46, 0x2d);
  if (ext === "jpg" || ext === "jpeg") return starts(0xff, 0xd8, 0xff);
  if (ext === "png") return starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
  if (ext === "webp") return starts(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50;
  if (ext === "tif" || ext === "tiff") return starts(0x49, 0x49, 0x2a, 0) || starts(0x4d, 0x4d, 0, 0x2a);
  if (ext === "doc" || ext === "xls") return starts(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1);
  if (ext === "docx" || ext === "xlsx") return starts(0x50, 0x4b, 0x03, 0x04);
  return false;
}
