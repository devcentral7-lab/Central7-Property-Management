/** Real upload routes, Drive protocol and validators with synthetic auth/Drive/DB. */
import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import {createRequire} from 'node:module';import {fileURLToPath} from 'node:url';import {Readable} from 'node:stream';import {build} from 'esbuild';
const root=fileURLToPath(new URL('../../',import.meta.url)),web=path.join(root,'web'),out=await fs.mkdtemp(path.join(os.tmpdir(),'central7-document-routes-'));
const id='10000000-0000-4000-8000-000000000001',key='20000000-0000-4000-8000-000000000002';let checks=0;
const state=globalThis.documentTest={profile:{id:'admin',role:'Admin'},docs:{},offset:0,total:0,remoteDone:false,loseResponse:false,wrongParent:false,rootEnabled:true,rootPrivate:false,rootTrashed:false,rootWritable:true,publicFinance:false,body:Buffer.alloc(0),calls:[]};
const eq=(a,b)=>{assert.deepEqual(a,b);checks++;};
globalThis.documentDrive={context:{_options:{auth:{getAccessToken:async()=>({token:'SERVER_ONLY_TOKEN'})}}},permissions:{list:async()=>({data:{permissions:state.publicFinance?[{type:'anyone',permissionDetails:[]}]:[]}})},files:{
 generateIds:async()=>({data:{ids:['private_file_12345']}}),list:async()=>({data:{files:[{id:'private_folder_12345'}]}}),
 get:async(options,config)=>config?.responseType==='stream'?{data:Readable.from(state.body)}:{data:options.fileId==='finance_root_12345'?{id:options.fileId,driveId:'shared_drive',mimeType:'application/vnd.google-apps.folder',trashed:state.rootTrashed,capabilities:{canAddChildren:state.rootWritable},inheritedPermissionsDisabled:state.rootPrivate}:{id:options.fileId,size:state.remoteDone?state.total:0,mimeType:'application/pdf',parents:[state.wrongParent?'unrelated_folder':'private_folder_12345'],trashed:false}},
 update:async()=>({data:{}}),
}};
globalThis.documentRpc=async(name,args)=>{
 state.calls.push(name);
 if(name==='finance_drive_root')return {data:state.rootEnabled?'finance_root_12345':null};
 const {p_op:op,p_actor:actor,p_data:data}=args;let d=state.docs[data.id];
 if(op==='reserve'){
  d??=state.docs[data.id]={...data,uploaded_by:actor,uploaded_by_name:'Actual Admin',status:'pending',uploaded_bytes:0,session_url:null,folder_year:2026,group_id:key,group_voucher_id:null,voucher_id:null};
 }else if(!d)return {error:{message:'Document not found'}};
 if(d.uploaded_by!==actor&&!d.voucher_id)return {error:{message:'Document not found'}};
 if(op==='folder')d.folder_id=data.folder_id;
 if(op==='session')d.session_url=data.session_url;
 if(op==='progress')d.uploaded_bytes=Math.max(d.uploaded_bytes,data.offset);
 if(op==='complete'){d.status='uploaded';d.uploaded_bytes=d.byte_size;d.uploaded_at=new Date().toISOString();d.session_url=null;}
 if(op==='remove'){d.status='removed';d.removal_reason=data.reason;}
 return {data:{...d}};
};
const realFetch=globalThis.fetch;globalThis.fetch=async(url,options={})=>{
 assert.match(String(url),/^https:\/\/www\.googleapis\.com\/upload\/drive\/v3\/files/);
 eq(options.headers.Authorization,'Bearer SERVER_ONLY_TOKEN');
 if(options.method==='POST'){state.total=Number(options.headers['X-Upload-Content-Length']);return new Response(null,{status:200,headers:{location:'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=PRIVATE_SESSION'}});}
 if(options.headers['Content-Range'].startsWith('bytes */'))return state.remoteDone?new Response(null,{status:404}):new Response(null,{status:308,headers:state.offset?{range:`bytes=0-${state.offset-1}`}:{}});
 const bytes=Buffer.from(options.body);state.body=Buffer.concat([state.body,bytes]);state.offset+=bytes.length;state.remoteDone=state.offset===state.total;
 if(state.loseResponse){state.loseResponse=false;throw Error('Network interrupted after Drive accepted bytes');}
 return new Response(null,{status:state.remoteDone?200:308,headers:state.remoteDone?{}:{range:`bytes=0-${state.offset-1}`}});
};
await build({absWorkingDir:web,outfile:path.join(out,'routes.cjs'),bundle:true,platform:'node',format:'cjs',stdin:{resolveDir:web,contents:`export {POST} from './src/app/api/finance/voucher-documents/route';export {GET,PUT,DELETE} from './src/app/api/finance/voucher-documents/[id]/route';export {parseDocument,hasDocumentSignature} from './src/lib/voucher-documents-shared';export {validSession} from './src/lib/drive/finance';`},plugins:[{name:'services',setup(b){
 b.onResolve({filter:/^(server-only|@\/lib\/auth|\.\/auth|\.\/supabase\/admin|\.\/drive\/photos|\.\/photos)$/},a=>({path:a.path,namespace:'fake'}));
 b.onLoad({filter:/.*/,namespace:'fake'},({path:source})=>({contents:source==='server-only'?'':source.endsWith('/auth')?`export const getOptionalProfile=async()=>globalThis.documentTest.profile;`:source.endsWith('/admin')?`export const createAdminClient=()=>({rpc:globalThis.documentRpc});`:`export const getDriveClient=async()=>globalThis.documentDrive;`}));
}}]});
const api=createRequire(import.meta.url)(path.join(out,'routes.cjs'));
const ctx={params:Promise.resolve({id})},url='https://portal.test/api/finance/voucher-documents';
const request=(method,body,headers={},suffix='')=>new Request(url+suffix,{method,body,headers:{origin:'https://portal.test',...headers}});
const input={id,request_key:key,name:'bill.pdf',mime_type:'application/pdf',byte_size:1048593,category:'Invoice / bill'};
try{
 for(const profile of [null,{id:'user',role:'User'},{id:'social',role:'Social Media Manager'}]){state.profile=profile;eq((await api.POST(request('POST',JSON.stringify(input)))).status,profile?403:401);eq((await api.GET(request('GET'),ctx)).status,profile?403:401);eq((await api.PUT(request('PUT','x'),ctx)).status,profile?403:401);eq((await api.DELETE(request('DELETE','{}'),ctx)).status,profile?403:401);}
 state.profile={id:'admin',role:'Admin'};
 state.rootEnabled=false;eq((await api.POST(request('POST',JSON.stringify(input)))).status,503);eq(Object.keys(state.docs).length,0);state.rootEnabled=true;
 state.rootTrashed=true;eq((await api.POST(request('POST',JSON.stringify(input)))).status,503);eq(Object.keys(state.docs).length,0);state.rootTrashed=false;
 state.rootWritable=false;eq((await api.POST(request('POST',JSON.stringify(input)))).status,503);eq(Object.keys(state.docs).length,0);state.rootWritable=true;
 state.publicFinance=true;eq((await api.POST(request('POST',JSON.stringify(input)))).status,503);eq(Object.keys(state.docs).length,0);state.publicFinance=false;
 eq((await api.POST(request('POST',JSON.stringify(input),{origin:'https://other.test'}))).status,403);
 eq((await api.POST(request('POST',JSON.stringify({...input,mime_type:'text/html'})))).status,400);
 for(const invalid of [{name:'../bill.pdf'},{byte_size:10485761},{byte_size:0},{mime_type:'text/html'},{name:'bill.png'}]){assert.throws(()=>api.parseDocument({...input,...invalid}));checks++;}
 assert.throws(()=>api.validSession('https://evil.test/upload?upload_id=SECRET'));checks++;
 let response=await api.POST(request('POST',JSON.stringify(input)));eq(response.status,200);eq(state.rootPrivate,false);const publicData=await response.json();eq(publicData.id,id);eq(publicData.offset,0);eq(publicData.session_url,undefined);eq(JSON.stringify(publicData).includes('PRIVATE'),false);
 const bad=Buffer.alloc(1048576);eq((await api.PUT(request('PUT',bad,{'x-upload-offset':'0'}),ctx)).status,400);eq(state.offset,0);
 const first=Buffer.alloc(1048576);first.write('%PDF-1.4\n');state.loseResponse=true;
 eq((await api.PUT(request('PUT',first,{'x-upload-offset':'0'}),ctx)).status,503);eq(state.offset,1048576);eq(state.docs[id].uploaded_bytes,0);
 response=await api.GET(request('GET',undefined,{},'?status=1'),ctx);eq((await response.json()).offset,1048576);
 eq((await api.PUT(request('PUT',Buffer.alloc(17),{'x-upload-offset':'0'}),ctx)).status,400);
 state.loseResponse=true;eq((await api.PUT(request('PUT',Buffer.alloc(17),{'x-upload-offset':'1048576'}),ctx)).status,503);
 response=await api.GET(request('GET',undefined,{},'?status=1'),ctx);eq((await response.json()).status,'uploaded');eq(state.docs[id].uploaded_bytes,input.byte_size);
 response=await api.GET(request('GET'),ctx);eq(response.status,200);eq(response.headers.get('cache-control'),'private, no-store');eq(response.headers.get('x-content-type-options'),'nosniff');eq(response.headers.get('content-type'),'application/pdf');eq(response.headers.get('content-disposition').startsWith('inline;'),true);eq((await response.arrayBuffer()).byteLength,input.byte_size);
 response=await api.GET(request('GET',undefined,{},'?download=1'),ctx);eq(response.headers.get('content-disposition').startsWith('attachment;'),true);
 state.wrongParent=true;eq((await api.GET(request('GET'),ctx)).status,503);state.wrongParent=false;
 state.profile={id:'other-admin',role:'Admin'};eq((await api.GET(request('GET'),ctx)).status,400);
 state.docs[id].voucher_id=key;eq((await api.GET(request('GET'),ctx)).status,200);
 state.profile={id:'admin',role:'Admin'};response=await api.DELETE(request('DELETE',JSON.stringify({reason:'Corrected scan'})),ctx);eq(response.status,200);eq(state.docs[id].removal_reason,'Corrected scan');eq((await api.GET(request('GET'),ctx)).status,200);
 console.log(`Voucher document routes passed ${checks} checks: admin-only access, same-origin writes, content/type/size validation, private resumable sessions, lost-response recovery, retained originals and protected downloads.`);
}finally{globalThis.fetch=realFetch;}
