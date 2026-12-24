import { createAdminClient } from "@/lib/supabase/admin";
import { loadPrivateDocument } from "@/lib/property-document-storage";
import { PROPERTY_DOCUMENT_BUCKET } from "@/lib/property-documents";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { profile, document } = await loadPrivateDocument(id);
    if (document.status !== "ready") throw new Error("Unavailable");
    const admin = createAdminClient();
    const { data, error } = await admin.storage.from(PROPERTY_DOCUMENT_BUCKET).download(document.storage_path).asStream();
    if (error || !data) throw new Error("Unavailable");
    const logged = await admin.rpc("manage_property_document", { p_action: "download", p_id: id, p_actor_id: profile.id });
    if (logged.error) { await data.cancel(); throw new Error("Unavailable"); }
    return new Response(data, { headers: {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": `attachment; filename="property-document"; filename*=UTF-8''${encodeURIComponent(document.file_name).replace(/[!'()*]/g, (char) => '%' + char.charCodeAt(0).toString(16).toUpperCase())}`,
      "Cache-Control": "private, no-store, max-age=0", "Pragma": "no-cache",
      "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox; default-src 'none'", "X-Robots-Tag": "noindex, nofollow",
    } });
  } catch {
    return new Response("Document not found or not allowed.", { status: 404, headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
  }
}
