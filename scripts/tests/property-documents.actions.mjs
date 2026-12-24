/** Actual document actions and download route with synthetic services; no live credentials. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
const root=fileURLToPath(new URL('../../',import.meta.url));
const out=await fs.mkdtemp(path.join(os.tmpdir(),'central7-document-actions-'));
const bundle=path.join(out,'actions.cjs');
await build({absWorkingDir:path.join(root,'web'),outfile:bundle,bundle:true,platform:'node',format:'cjs',
 stdin:{contents:`export * from './src/app/app/properties/document-actions';export * from './src/lib/property-documents';export {GET} from './src/app/api/property-documents/[id]/route';export {uploadPropertyDocument} from './src/lib/upload-property-document';`,resolveDir:path.join(root,'web')},
 plugins:[{name:'synthetic-services',setup(builder){
  builder.onResolve({filter:/^(server-only|next\/cache|@\/lib\/auth|@\/lib\/supabase\/(server|admin|client))$/},({path})=>({path,namespace:'mock'}));
  builder.onLoad({filter:/.*/,namespace:'mock'},({path:source})=>({contents:source==='server-only'?'':source==='next/cache'?'export function revalidatePath(){}':source==='@/lib/auth'?"export async function requireProfile(){if(!globalThis.profile?.active)throw Error('Unauthorized');return globalThis.profile;}":source.endsWith('/admin')?'export function createAdminClient(){globalThis.adminReads++;return globalThis.adminClient;}':source.endsWith('/client')?'export function createClient(){return globalThis.browserClient;}':'export async function createClient(){return globalThis.userClient;}'}));
  builder.onResolve({filter:/^(\.\/|@\/)/},args=>({path:(args.path.startsWith('@/')?path.join(root,'web/src',args.path.slice(2)):path.resolve(args.resolveDir,args.path))+'.ts',namespace:'source'}));
  builder.onLoad({filter:/.*/,namespace:'source'},async({path:source})=>({contents:await fs.readFile(source,'utf8'),loader:'ts',resolveDir:path.dirname(source)}));
 }}]});
const api=createRequire(import.meta.url)(bundle);
process.env.NEXT_PUBLIC_SUPABASE_URL='https://synthetic.invalid';process.env.SUPABASE_SERVICE_ROLE_KEY='synthetic-test-key';
const owner='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
const property={id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',ref_no:'C7-101',created_by:owner};
const id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const bytes=new TextEncoder().encode('%PDF-1.7\n%%EOF\n');const documents=new Map(),objects=new Map();
globalThis.profile={id:owner,role:'User',display_name:'Owner',active:true};globalThis.adminReads=0;
let completeCalls=0,uploads=0,networkFailure=false,removeFailure=false;
const allowed=()=>profile.active&&['Admin','User'].includes(profile.role)&&(profile.role==='Admin'||profile.id===owner);
globalThis.userClient={from(table){const filters={};const query={select(){return this;},eq(key,value){filters[key]=value;return this;},in(){return this;},order(){return this;},
 async maybeSingle(){return {data:table==='properties'?property:allowed()?documents.get(filters.id)??null:null,error:null};},
 async range(start,end){const rows=allowed()?[...documents.values()].filter(d=>d.status!=='deleted'):[];return {data:rows.slice(start,end+1),error:null};}};return query;},
 async rpc(name,data){assert.equal(name,'reserve_property_document');if(!allowed())return {error:{message:'Not allowed'}};
  const document=documents.get(data.p_id)??{id:data.p_id,property_id:property.id,category:data.p_category,file_name:data.p_file_name,size_bytes:data.p_size_bytes,mime_type:api.propertyDocumentMime(data.p_file_name),storage_path:property.id+'/'+data.p_id+'.pdf',status:'pending',uploaded_by:owner,uploaded_by_name:'Owner',created_at:'2026-12-23T04:00:00Z'};documents.set(document.id,document);return {data:document,error:null};},
 storage:{from(bucket){assert.equal(bucket,'property-documents');return {async createSignedUploadUrl(path,options){assert.equal(options.upsert,false);return {data:{token:'synthetic-token',path},error:null};}};}}};
globalThis.adminClient={storage:{from(bucket){assert.equal(bucket,'property-documents');return {
 async info(path){const blob=objects.get(path);return blob?{data:{size:blob.size,contentType:blob.type},error:null}:{data:null,error:{statusCode:'404'}};},
 download(path){return {async asStream(){return {data:objects.get(path)?.stream()??null,error:objects.has(path)?null:{message:'Not found'}};}};},
 async remove(paths){if(removeFailure)return {error:{message:'Temporary failure'}};for(const path of paths)objects.delete(path);return {data:[],error:null};}
 };}},async rpc(name,data){assert.equal(name,'manage_property_document');const document=documents.get(data.p_id);if(!allowed())return {error:{message:'Not allowed'}};
 if(data.p_action==='complete'){completeCalls++;document.status='ready';}
 if(data.p_action==='start_remove')document.status='deleting';
 if(data.p_action==='finish_remove')document.status='deleted';
 return {data:document,error:null};}};
globalThis.browserClient={storage:{from(bucket){assert.equal(bucket,'property-documents');return {async uploadToSignedUrl(path,token,file,options){assert.equal(token,'synthetic-token');assert.equal(file.type,options.contentType);uploads++;objects.set(path,new Blob([await file.arrayBuffer()],{type:options.contentType}));if(networkFailure)return {error:{message:'Connection lost'}};return {error:null};}};}}};
let checks=0;const equal=(a,b)=>{assert.deepEqual(a,b);checks++;};
const file=new File([bytes],'deed.pdf',{type:'application/octet-stream'});
const queued={id,file,category:'Deed'};
for(const value of [0,26214401]){assert.throws(()=>api.validatePropertyDocument('deed.pdf',value,'Deed'));checks++;}
for(const name of ['secret.exe','../deed.pdf','bad\r\n.pdf']){assert.throws(()=>api.validatePropertyDocument(name,10,'Deed'));checks++;}
equal(api.propertyDocumentHeaderMatches('deed.pdf',bytes),true);equal(api.propertyDocumentHeaderMatches('deed.pdf',new TextEncoder().encode('<script>bad</script>')),false);
for(const role of ['User','Social Media Manager']){
 globalThis.profile={id:other,role,display_name:'Other',active:true};const before=adminReads;
 equal((await api.preparePropertyDocument('C7-101',{id,name:'deed.pdf',size:file.size,category:'Deed'})).ok,false);
 equal((await api.listPropertyDocuments('C7-101')).ok,false);
 equal((await api.GET(new Request('https://synthetic.invalid'),{params:Promise.resolve({id})})).status,404);
 equal(adminReads,before);
}
globalThis.profile={id:owner,role:'User',display_name:'Owner',active:true};
networkFailure=true;
await assert.rejects(()=>api.uploadPropertyDocument('C7-101',queued),/could not finish/);checks++;
equal(documents.get(id).status,'pending');equal(uploads,1);
networkFailure=false;await api.uploadPropertyDocument('C7-101',queued);
equal(uploads,1);equal(documents.get(id).status,'ready');equal(completeCalls,1);
await api.uploadPropertyDocument('C7-101',queued);equal(uploads,1);equal(completeCalls,1);
const listed=await api.listPropertyDocuments('C7-101');equal(listed.ok,true);equal(listed.data.documents.length,1);
const response=await api.GET(new Request('https://synthetic.invalid'),{params:Promise.resolve({id})});
equal(response.status,200);equal(response.headers.get('content-type'),'application/octet-stream');
equal(response.headers.get('x-content-type-options'),'nosniff');assert.match(response.headers.get('cache-control'),/no-store/);checks++;
assert.match(response.headers.get('content-disposition'),/^attachment;/);checks++;equal(new Uint8Array(await response.arrayBuffer()),bytes);
const largeId='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const largeBytes=new Uint8Array(6*1024*1024);largeBytes.set(bytes);
documents.set(largeId,{...documents.get(id),id:largeId,file_name:'large-plan.pdf',size_bytes:largeBytes.length,storage_path:property.id+'/'+largeId+'.pdf'});
objects.set(property.id+'/'+largeId+'.pdf',new Blob([largeBytes],{type:'application/pdf'}));
const largeResponse=await api.GET(new Request('https://synthetic.invalid'),{params:Promise.resolve({id:largeId})});
equal(largeResponse.status,200);equal((await largeResponse.arrayBuffer()).byteLength,largeBytes.length);
const invalid='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const prepared=await api.preparePropertyDocument('C7-101',{id:invalid,name:'fake.pdf',size:16,category:'Title Report'});
objects.set(prepared.data.path,new Blob([new Uint8Array(16)],{type:'application/pdf'}));
equal((await api.completePropertyDocument(invalid)).ok,false);equal(documents.get(invalid).status,'pending');equal(completeCalls,1);
removeFailure=true;equal((await api.removePropertyDocument(id)).ok,false);equal(documents.get(id).status,'deleting');
equal((await api.GET(new Request('https://synthetic.invalid'),{params:Promise.resolve({id})})).status,404);
removeFailure=false;equal((await api.removePropertyDocument(id)).ok,true);equal(documents.get(id).status,'deleted');equal(objects.has(property.id+'/'+id+'.pdf'),false);
globalThis.profile={id:owner,role:'User',active:false};const reads=adminReads;
equal((await api.completePropertyDocument(invalid)).ok,false);equal(adminReads,reads);
console.log(`Property document actions passed: ${checks} checks (authorization before service access, byte validation, private downloads, direct uploads, network retries and deletion retries).`);
