import { Readable } from "node:stream";
import {checkDocumentOrigin,documentAdmin,documentResponseError,readChunk,readVoucherDocument,removeVoucherDocument,uploadVoucherChunk,validDocumentId,voucherDocumentStatus} from "@/lib/voucher-documents";
export const runtime="nodejs";
export const maxDuration=60;
type Context={params:Promise<{id:string}>};
export async function PUT(request:Request,{params}:Context) {
  try{checkDocumentOrigin(request);const actor=await documentAdmin();const {id}=await params;validDocumentId(id);return Response.json(await uploadVoucherChunk(id,actor.id,Number(request.headers.get("x-upload-offset")),await readChunk(request)),{headers:{"Cache-Control":"no-store"}});}
  catch(error){return documentResponseError(error);}
}
export async function DELETE(request:Request,{params}:Context) {
  try{checkDocumentOrigin(request);const actor=await documentAdmin();const {id}=await params;validDocumentId(id);const body=await request.text();if(body.length>2000)return Response.json({error:"Removal reason is too long"},{status:400});const {reason}=JSON.parse(body);if(typeof reason!=="string")return Response.json({error:"Enter a removal reason"},{status:400});return Response.json(await removeVoucherDocument(id,actor.id,reason),{headers:{"Cache-Control":"no-store"}});}
  catch(error){return documentResponseError(error);}
}
export async function GET(request:Request,{params}:Context) {
  try{
    const actor=await documentAdmin();const {id}=await params;validDocumentId(id);const url=new URL(request.url);
    if(url.searchParams.has("status"))return Response.json(await voucherDocumentStatus(id,actor.id),{headers:{"Cache-Control":"no-store"}});
    const {doc,stream}=await readVoucherDocument(id,actor.id);
    return new Response(Readable.toWeb(stream) as ReadableStream,{headers:{"Content-Type":doc.mime_type,"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Content-Security-Policy":"default-src 'none'; frame-ancestors 'self'; sandbox","Content-Disposition":`${url.searchParams.has("download")?"attachment":"inline"}; filename="document${doc.mime_type==="application/pdf"?".pdf":doc.mime_type==="image/png"?".png":".jpg"}"; filename*=UTF-8''${encodeURIComponent(doc.name).replaceAll("'","%27")}`}});
  }catch(error){return documentResponseError(error);}
}
