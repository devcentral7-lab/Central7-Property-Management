/** Actual image validation and all property-create entry points, with no live services. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
const root=fileURLToPath(new URL('../../',import.meta.url)),webRequire=createRequire(path.join(root,'web/package.json'));
const out=await fs.mkdtemp(path.join(os.tmpdir(),'central7-required-image-'));
const bundle=path.join(out,'image.cjs');
await build({absWorkingDir:path.join(root,'web'),outfile:bundle,bundle:true,platform:'node',format:'cjs',
 stdin:{contents:"export {validateRequiredPropertyImage} from './src/lib/required-property-image';export {createProperty,createPropertyForImageUpload,createPropertyForAttachmentUpload} from './src/app/app/actions';",resolveDir:path.join(root,'web')},
 plugins:[{name:'synthetic-services',setup(builder){
  builder.onResolve({filter:/^sharp$/},()=>({path:webRequire.resolve('sharp'),external:true}));
  builder.onResolve({filter:/^(next\/(navigation|cache)|@\/lib\/(auth|audit|lookup-cache|supabase\/(server|admin)|drive\/photos))$/},({path})=>({path,namespace:'mock'}));
  builder.onLoad({filter:/.*/,namespace:'mock'},({path:source})=>({contents:source==='next/navigation'?"export function unstable_rethrow(){};export function redirect(){throw Error('Redirect');}":source==='next/cache'?'export function revalidatePath(){};export function updateTag(){}':source.endsWith('/lookup-cache')?'export const LOOKUP_CACHE_TAG="test-lookups";export async function loadLookupSnapshot(){return {curated_cities:[],used_cities:[],form_lists:[],complexes:[],creators:[]};}':source.endsWith('/auth')?"export async function requireProfile(){return {id:'user',role:'User',active:true};}":source.endsWith('/audit')?'export async function logAudit(){}':source.endsWith('/photos')?'export const isDriveConfigured=()=>true;export async function getOrCreatePropertyFolder(){}':"export function createClient(){globalThis.databaseCalls++;throw Error('Unexpected database access');}export function createAdminClient(){globalThis.databaseCalls++;throw Error('Unexpected database access');}"}));
  builder.onResolve({filter:/^(\.\/|@\/)/},args=>({path:(args.path.startsWith('@/')?path.join(root,'web/src',args.path.slice(2)):path.resolve(args.resolveDir,args.path))+'.ts',namespace:'source'}));
  builder.onLoad({filter:/.*/,namespace:'source'},async({path:source})=>({contents:await fs.readFile(source,'utf8'),loader:'ts',resolveDir:path.dirname(source)}));
 }}]});
const api=createRequire(import.meta.url)(bundle),sharp=webRequire('sharp');
let checks=0;globalThis.databaseCalls=0;
for(const value of [null,'photo.jpg',new File(['%PDF-1.7'],'deed.pdf',{type:'application/pdf'}),new File([],'empty.jpg',{type:'image/jpeg'}),new File(['not an image'],'fake.jpg',{type:'image/jpeg'})]){
 const data=new FormData();if(value!==null)data.set('required_image',value);
 await assert.rejects(()=>api.validateRequiredPropertyImage(data),/image/);checks++;
 for(const action of ['createProperty','createPropertyForImageUpload','createPropertyForAttachmentUpload']){
  const result=await api[action](data);assert.equal(result.ok,false);assert.match(result.error,/image/);checks++;
 }
}
assert.equal(databaseCalls,0,'Missing, empty, document-only and forged images never write a property');checks++;
const large=new FormData();large.set('required_image',new File([new Uint8Array(4*1024*1024+1)],'large.png',{type:'image/png'}));
await assert.rejects(()=>api.validateRequiredPropertyImage(large),/4 MB/);checks++;
for(const format of ['png','jpeg','webp','gif']){
 const image=await sharp({create:{width:2,height:2,channels:3,background:'#c8102e'}}).toFormat(format).toBuffer();
 const data=new FormData();data.set('required_image',new File([image],'property.'+format,{type:'image/'+format}));
 await assert.doesNotReject(()=>api.validateRequiredPropertyImage(data));checks++;
}
console.log(`Required property image passed: ${checks} checks (missing/empty images, documents, forged MIME, size, valid formats and every create action before database access).`);
