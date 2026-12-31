import type { drive_v3 } from "googleapis";
import { getDriveClient } from "./photos";

const FOLDER = "application/vnd.google-apps.folder";
const safeId = (id:string) => { if(!/^[A-Za-z0-9_-]{10,200}$/.test(id))throw new Error("Invalid Drive folder");return id; };
export async function financeFolder(drive:drive_v3.Drive,parent:string,name:string) {
  safeId(parent);
  const q=`'${parent}' in parents and name='${name.replaceAll("'","\\'")}' and mimeType='${FOLDER}' and trashed=false`;
  const existing=await drive.files.list({q,fields:"files(id)",pageSize:2,supportsAllDrives:true,includeItemsFromAllDrives:true});
  if(existing.data.files?.length && existing.data.files.length>1)throw new Error("Duplicate finance folders need review");
  if(existing.data.files?.[0]?.id)return existing.data.files[0].id;
  const made=await drive.files.create({requestBody:{name,mimeType:FOLDER,parents:[parent]},fields:"id",supportsAllDrives:true});
  if(!made.data.id)throw new Error("Could not create finance folder");return made.data.id;
}

/** Setup only. Never place financial documents in property photo folders. */
export async function setupFinanceStorage(drive:drive_v3.Drive,photosRoot:string,apply=false,providedFolder?:string) {
  const root=(await drive.files.get({fileId:safeId(photosRoot),fields:"driveId",supportsAllDrives:true})).data;
  if(!root.driveId)throw new Error("Finance storage requires the existing Google Workspace Shared Drive");
  const matches=await drive.files.list({q:`'${safeId(root.driveId)}' in parents and mimeType='${FOLDER}' and trashed=false and appProperties has { key='central7Finance' and value='v1' }`,fields:"files(id,name,inheritedPermissionsDisabled)",supportsAllDrives:true,includeItemsFromAllDrives:true,pageSize:2});
  if((matches.data.files?.length??0)>1)throw new Error("Multiple managed Finance folders need review");
  let folder=providedFolder?(await drive.files.get({fileId:safeId(providedFolder),fields:"id,name,mimeType,driveId,trashed,inheritedPermissionsDisabled",supportsAllDrives:true})).data:matches.data.files?.[0];
  if(providedFolder&&(!folder?.driveId||folder.trashed||folder.mimeType!==FOLDER))throw new Error("Choose a folder in a Shared Drive accessible to the app");
  if(!apply)return {shared_drive:true,managed_folder_exists:Boolean(folder),restricted:Boolean(folder?.inheritedPermissionsDisabled)};
  if(!folder){folder=(await drive.files.create({requestBody:{name:"Finance",mimeType:FOLDER,parents:[root.driveId],appProperties:{central7Finance:"v1"}},fields:"id,name",supportsAllDrives:true})).data;}
  if(!folder.id)throw new Error("Could not create Finance folder");
  // The owner approved inherited Shared Drive access. Preserve Drive permissions.
  await assertFinanceStorage(folder.id,drive);
  const vouchers=await financeFolder(drive,folder.id,"Payment Vouchers");
  return {shared_drive:true,folder_id:folder.id,vouchers_folder_id:vouchers,restricted:Boolean(folder.inheritedPermissionsDisabled),access:folder.inheritedPermissionsDisabled?"limited":"inherited"};
}

export async function assertFinanceStorage(root:string,drive?:drive_v3.Drive) {
  drive??=await getDriveClient();
  const meta=(await drive.files.get({fileId:safeId(root),fields:"id,trashed,driveId,mimeType,capabilities(canAddChildren)",supportsAllDrives:true})).data;
  if(meta.trashed||!meta.driveId||meta.mimeType!==FOLDER||meta.capabilities?.canAddChildren===false)throw new Error("Finance storage must be an accessible, writable Shared Drive folder");
  const permissions=await drive.permissions.list({fileId:root,fields:"permissions(type,permissionDetails(inherited))",supportsAllDrives:true});
  if(permissions.data.permissions?.some(p=>(p.type==="anyone"||p.type==="domain")&&(!p.permissionDetails?.length||p.permissionDetails.some(d=>d.inherited!==true))))throw new Error("Finance storage must not be publicly shared");
}
export async function voucherUploadFolder(root:string,year:number,group:string,voucherNo?:string) {
  const drive=await getDriveClient();await assertFinanceStorage(root,drive);
  const vouchers=await financeFolder(drive,root,"Payment Vouchers");
  const yearly=await financeFolder(drive,vouchers,String(year));
  return financeFolder(drive,yearly,voucherNo??`Draft-${group}`);
}

async function accessToken() {
  const drive=await getDriveClient();const auth=drive.context._options.auth;
  if(!auth||typeof auth==="string"||!("getAccessToken" in auth))throw new Error("Drive authentication unavailable");
  const result=await auth.getAccessToken();const token=typeof result==="string"?result:result?.token;
  if(!token)throw new Error("Drive authentication unavailable");return token;
}
export function validSession(url:string) {
  const parsed=new URL(url);if(parsed.protocol!=="https:"||parsed.hostname!=="www.googleapis.com"||parsed.pathname!=="/upload/drive/v3/files"||parsed.searchParams.get("uploadType")!=="resumable"||!parsed.searchParams.has("upload_id"))throw new Error("Invalid upload session");return parsed.href;
}
export async function startDocumentUpload(file:{drive_file_id:string;name:string;mime_type:string;byte_size:number},folder:string) {
  const response=await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id,size,mimeType,parents",{
    method:"POST",headers:{Authorization:`Bearer ${await accessToken()}`,"Content-Type":"application/json","X-Upload-Content-Type":file.mime_type,"X-Upload-Content-Length":String(file.byte_size)},
    body:JSON.stringify({id:file.drive_file_id,name:file.name,mimeType:file.mime_type,parents:[safeId(folder)]}),signal:AbortSignal.timeout(30000),redirect:"error",
  });
  const location=response.headers.get("location");await response.body?.cancel();if(!response.ok||!location)throw new Error("Could not start Drive upload. Please retry");return validSession(location);
}
export async function sendDocumentChunk(session:string,total:number,offset?:number,bytes?:Uint8Array) {
  const response=await fetch(validSession(session),{method:"PUT",headers:{Authorization:`Bearer ${await accessToken()}`,"Content-Type":"application/octet-stream","Content-Range":bytes?`bytes ${offset}-${offset!+bytes.length-1}/${total}`:`bytes */${total}`},body:bytes?new Uint8Array(bytes):undefined,redirect:"manual",signal:AbortSignal.timeout(45000)});
  await response.body?.cancel();
  if(response.status===200||response.status===201)return {complete:true,offset:total};
  if(response.status===308){const range=response.headers.get("range");return {complete:false,offset:range?Number(range.match(/bytes=0-(\d+)/)?.[1]??-1)+1:0};}
  if(response.status===404||response.status===410)throw new Error("Upload expired. Remove the document and upload it again");
  throw new Error("Drive upload interrupted. Please retry");
}
export async function verifyDriveDocument(file:{drive_file_id:string;byte_size:number;mime_type:string},folder:string) {
  const drive=await getDriveClient();const meta=(await drive.files.get({fileId:file.drive_file_id,fields:"id,size,mimeType,parents,trashed",supportsAllDrives:true})).data;
  if(meta.trashed||Number(meta.size)!==file.byte_size||meta.mimeType!==file.mime_type||!meta.parents?.includes(folder))throw new Error("Uploaded document could not be verified");
}
