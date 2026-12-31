import "server-only";
import { getOptionalProfile } from "./auth";
import { createAdminClient } from "./supabase/admin";
import { UUID_RE } from "./finance-shared";
import { getDriveClient } from "./drive/photos";
import { assertFinanceStorage,startDocumentUpload,sendDocumentChunk,verifyDriveDocument,voucherUploadFolder } from "./drive/finance";
import { DOCUMENT_CHUNK_BYTES,hasDocumentSignature,parseDocument,type VoucherDocument } from "./voucher-documents-shared";

type StoredDocument=VoucherDocument & {drive_file_id:string;session_url:string|null;uploaded_bytes:number;folder_id:string|null;group_id:string;group_voucher_id:string|null;folder_year:number;uploaded_by:string;voucher_id:string|null};
export class DocumentError extends Error { constructor(message:string,public status=400){super(message);} }
export async function documentAdmin() {
  const profile=await getOptionalProfile();if(!profile)throw new DocumentError("Please sign in",401);
  if(profile.role!=="Admin")throw new DocumentError("Only admins can access voucher documents",403);return profile;
}
export function validDocumentId(id:unknown):asserts id is string {if(typeof id!=="string"||!UUID_RE.test(id))throw new DocumentError("Invalid document identifier");}
export async function documentService<T=StoredDocument>(op:string,actor:string,data:Record<string,unknown>):Promise<T> {
  const {data:result,error}=await createAdminClient().rpc("finance_voucher_document_service",{p_op:op,p_actor:actor,p_data:data});
  if(error)throw new DocumentError(error.message);return result as T;
}
function progress(d:StoredDocument) {return {id:d.id,offset:d.uploaded_bytes,status:d.status};}
export async function beginVoucherDocument(input:unknown,actor:string) {
  const raw=input as Record<string,unknown>;let file:ReturnType<typeof parseDocument>;
  try{file=parseDocument(input);}catch(error){throw new DocumentError((error as Error).message);}
  validDocumentId(raw.id);validDocumentId(raw.request_key);if(raw.voucher_id)validDocumentId(raw.voucher_id);
  const root=await createAdminClient().rpc("finance_drive_root");if(root.error||!root.data)throw new DocumentError("Finance document storage has not been configured",503);
  const drive=await getDriveClient();await assertFinanceStorage(root.data,drive);
  const generated=await drive.files.generateIds({count:1,space:"drive",type:"files"});
  const driveId=generated.data.ids?.[0];if(!driveId)throw new Error("Could not reserve document storage");
  let doc=await documentService("reserve",actor,{...file,id:raw.id,request_key:raw.request_key,voucher_id:raw.voucher_id??null,drive_file_id:driveId});
  if(doc.status==="uploaded")return progress(doc);
  if(!doc.folder_id){
    let voucherNo:string|undefined;
    if(doc.group_voucher_id){const v=await createAdminClient().rpc("finance_get_payment_voucher_folder",{p_id:doc.group_voucher_id});if(v.error)throw new Error("Could not load voucher storage");voucherNo=v.data as string;}
    const folder=await voucherUploadFolder(root.data,doc.folder_year,doc.group_id,voucherNo);
    doc=await documentService("folder",actor,{id:doc.id,folder_id:folder});
  }
  if(!doc.session_url){
    await documentService("lease",actor,{id:doc.id});
    try{const session=await startDocumentUpload(doc,doc.folder_id!);doc=await documentService("session",actor,{id:doc.id,session_url:session});}
    finally{await documentService("progress",actor,{id:doc.id,offset:doc.uploaded_bytes});}
  }
  return progress(doc);
}
async function completed(doc:StoredDocument,actor:string) {
  await verifyDriveDocument(doc,doc.folder_id!);return documentService("complete",actor,{id:doc.id});
}
export async function voucherDocumentStatus(id:string,actor:string) {
  let doc=await documentService("get",actor,{id});
  if(doc.status!=="pending")return progress(doc);
  if(!doc.session_url)return progress(doc);
  await documentService("lease",actor,{id});
  try {
    try {
      const state=await sendDocumentChunk(doc.session_url,doc.byte_size);
      doc=state.complete?await completed(doc,actor):await documentService("progress",actor,{id,offset:state.offset});
    } catch(error) {
      // A completed session can expire after Drive accepted the final chunk.
      try{doc=await completed(doc,actor);}catch{throw error;}
    }
    return progress(doc);
  } finally {if(doc.status==="pending")await documentService("progress",actor,{id,offset:doc.uploaded_bytes});}
}
export async function uploadVoucherChunk(id:string,actor:string,offset:number,bytes:Uint8Array) {
  let doc=await documentService("get",actor,{id});if(doc.status==="uploaded")return progress(doc);
  if(doc.status!=="pending"||!doc.session_url)throw new DocumentError("Start the document upload first");
  if(!Number.isInteger(offset)||offset<0||offset!==doc.uploaded_bytes||!bytes.length||bytes.length>DOCUMENT_CHUNK_BYTES||offset+bytes.length>doc.byte_size||(offset+bytes.length<doc.byte_size&&bytes.length!==DOCUMENT_CHUNK_BYTES))throw new DocumentError("Upload position changed. Please retry");
  if(offset===0&&!hasDocumentSignature(bytes,doc.mime_type))throw new DocumentError("The file contents do not match its PDF, JPG or PNG type");
  await documentService("lease",actor,{id});
  try{
    const result=await sendDocumentChunk(doc.session_url,doc.byte_size,offset,bytes);
    doc=result.complete?await completed(doc,actor):await documentService("progress",actor,{id,offset:result.offset});
    return progress(doc);
  }finally{if(doc.status==="pending")await documentService("progress",actor,{id,offset:doc.uploaded_bytes});}
}
export async function removeVoucherDocument(id:string,actor:string,reason:string) {
  const doc=await documentService("remove",actor,{id,reason});
  // Prepared-voucher originals are retained in Drive for the audit history.
  if(!doc.voucher_id){
    const drive=await getDriveClient();try{await drive.files.update({fileId:doc.drive_file_id,requestBody:{trashed:true},supportsAllDrives:true});}catch(error){if((error as {code?:number}).code!==404)console.warn("Removed an unlinked voucher document; Drive cleanup is deferred to maintenance.");}
  }
  return {ok:true};
}
export async function listVoucherDocuments(voucherId:string) {
  const profile=await documentAdmin();validDocumentId(voucherId);
  return documentService<VoucherDocument[]>("list",profile.id,{voucher_id:voucherId});
}
export async function readVoucherDocument(id:string,actor:string) {
  const doc=await documentService("get",actor,{id});
  if(!doc.uploaded_at||(!doc.voucher_id&&doc.status!=="uploaded"))throw new DocumentError("Document not found",404);
  await verifyDriveDocument(doc,doc.folder_id!);
  const drive=await getDriveClient();const result=await drive.files.get({fileId:doc.drive_file_id,alt:"media",supportsAllDrives:true},{responseType:"stream"});
  return {doc,stream:result.data};
}
export async function readChunk(request:Request) {
  const reader=request.body?.getReader();if(!reader)throw new DocumentError("Empty upload");
  const chunks:Uint8Array[]=[];let size=0;
  try{while(true){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>DOCUMENT_CHUNK_BYTES){await reader.cancel();throw new DocumentError("Upload chunk is too large",413);}chunks.push(value);}}
  finally{reader.releaseLock();}
  const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}return bytes;
}
export function checkDocumentOrigin(request:Request) {
  const origin=request.headers.get("origin");if(!origin||origin!==new URL(request.url).origin)throw new DocumentError("Invalid request origin",403);
}
export function documentResponseError(error:unknown) {
  if(error instanceof DocumentError)return Response.json({error:error.message},{status:error.status,headers:{"Cache-Control":"no-store"}});
  // Never return Drive responses, service credentials or resumable URLs to clients.
  return Response.json({error:"Could not transfer the document. Please retry."},{status:503,headers:{"Cache-Control":"no-store"}});
}
