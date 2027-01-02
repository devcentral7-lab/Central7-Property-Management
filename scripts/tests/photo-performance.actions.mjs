/** Real photo route/cache: fresh authorization must always precede cached bytes. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
const root=fileURLToPath(new URL('../../',import.meta.url)),web=path.join(root,'web'),out=await fs.mkdtemp(path.join(os.tmpdir(),'central7-photo-performance-'));
await build({absWorkingDir:web,outfile:path.join(out,'route.cjs'),bundle:true,platform:'node',format:'cjs',stdin:{resolveDir:web,contents:"export {GET} from './src/app/api/photos/[fileId]/route';"},plugins:[{name:'services',setup(b){
 b.onResolve({filter:/^(next\/server|@\/lib\/(auth|drive\/(photos|resize)|supabase\/server))$/},({path:p})=>({path:p,namespace:'mock'}));
 b.onLoad({filter:/.*/,namespace:'mock'},({path:p})=>({contents:p==='next/server'?'export class NextResponse extends Response {}':p.endsWith('/auth')?'export const getOptionalProfile=async()=>globalThis.photoState.profile;':p.endsWith('/resize')?"export const resizeToJpeg=async buffer=>{globalThis.photoState.resizes++;return Buffer.from('thumbnail:'+buffer.toString());};":p.endsWith('/server')?'export const createClient=async()=>({from(){return {select(){return this;},eq(){return this;},maybeSingle:async()=>({data:{status:globalThis.photoState.status}})}}});':`
 export class DrivePhotosError extends Error {};
 export const isDriveConfigured=()=>globalThis.photoState.configured;
 export async function resolvePhotoAccess(id,imagesOnly){const s=globalThis.photoState;s.accessChecks++;return s.hidden||(imagesOnly&&!s.mime.startsWith('image/'))?null:{refNo:'C7-1',metadata:{name:'test',mimeType:s.mime,md5Checksum:s.version}};}
 export async function downloadPhoto(id,imagesOnly,metadata){const s=globalThis.photoState;s.downloads++;if(!metadata)throw Error('Duplicate metadata lookup');return {buffer:Buffer.from(s.version),mimeType:s.mime,name:'test'};}` }));
}}]});
const api=createRequire(import.meta.url)(path.join(out,'route.cjs'));let checks=0;const eq=(a,b)=>{assert.deepEqual(a,b);checks++;};
const state=globalThis.photoState={profile:{role:'User'},status:'Active',hidden:false,configured:true,mime:'image/png',version:'v1',downloads:0,resizes:0,accessChecks:0};
const get=(suffix='?w=400')=>api.GET(new Request('https://example.test/api/photos/test'+suffix),{params:Promise.resolve({fileId:'test'})});
let response=await get();eq(response.status,200);eq(await response.text(),'thumbnail:v1');eq(response.headers.get('Content-Type'),'image/jpeg');
response=await get();eq(await response.text(),'thumbnail:v1');eq(state.downloads,1);eq(state.resizes,1);eq(state.accessChecks,2);
state.profile=null;response=await get();eq(response.status,200);eq(state.downloads,1);
state.status='Closed';response=await get();eq(response.status,403);eq(state.downloads,1);
state.status='Active';state.hidden=true;response=await get();eq(response.status,404);state.hidden=false;
state.profile={role:'Social Media Manager'};response=await get();eq(response.status,403);
state.profile={role:'User'};state.version='v2';response=await get();eq(await response.text(),'thumbnail:v2');eq(state.downloads,2);
response=await get('');eq(await response.text(),'v2');eq(state.downloads,3);
state.mime='application/pdf';response=await get();eq(response.status,200);eq(response.headers.get('Content-Type'),'application/pdf');eq(response.headers.get('Content-Disposition'),'attachment; filename="test"');
state.profile=null;response=await get();eq(response.status,404);
state.configured=false;response=await get();eq(response.status,404);
console.log(`Photo performance passed ${checks} checks: reused thumbnails with fresh access checks, hidden/closed/restricted rejection, revision invalidation, original downloads and private attachments.`);
