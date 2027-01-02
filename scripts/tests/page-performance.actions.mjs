/** Real middleware/auth and thumbnail cache; synthetic HTTP/database services. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
const root=fileURLToPath(new URL('../../',import.meta.url)),web=path.join(root,'web'),out=await fs.mkdtemp(path.join(os.tmpdir(),'central7-performance-'));
await build({absWorkingDir:web,outfile:path.join(out,'test.cjs'),bundle:true,platform:'node',format:'cjs',
 stdin:{resolveDir:web,contents:"export {updateSession} from './src/lib/supabase/middleware';export {getSessionActor,requireProfile,requireAgent} from './src/lib/auth';export * from './src/lib/supabase/request-actor';export {cachedThumbnail} from './src/lib/drive/thumbnail-cache';"},
 plugins:[{name:'services',setup(b){
  b.onResolve({filter:/^(react|next\/(headers|server)|@supabase\/ssr)$/},({path:p})=>({path:p,namespace:'mock'}));
  b.onLoad({filter:/.*/,namespace:'mock'},({path:p})=>({loader:'js',contents:p==='react'?`export const cache=fn=>(...args)=>{if(!globalThis.memo.has(fn))globalThis.memo.set(fn,new Map());const m=globalThis.memo.get(fn),key=JSON.stringify(args);if(!m.has(key))m.set(key,fn(...args));return m.get(key);};`:
    p==='next/headers'?`export const headers=async()=>globalThis.contextHeaders;export const cookies=async()=>globalThis.contextCookies;`:
    p==='@supabase/ssr'?`export const createServerClient=(url,key,options)=>{globalThis.cookieAdapter=options.cookies;return globalThis.database;};`:
    `export class NextResponse{constructor(){this.headers=new Headers();this.savedCookies=[];this.cookies={set:(...args)=>this.savedCookies.push(args)};}static next(options){const r=new NextResponse();r.forwarded=options.request.headers;return r;}static redirect(url){const r=new NextResponse();r.redirect=url.toString();return r;}}` }));
 }}]});
process.env.SUPABASE_SERVICE_ROLE_KEY='synthetic-server-key-for-tests-only';
const api=createRequire(import.meta.url)(path.join(out,'test.cjs'));let checks=0,authReads=0,profileReads=0,agentReads=0;
const equal=(a,b)=>{assert.deepEqual(a,b);checks++;};
const profile={id:'staff-1',display_name:'Staff',mobile_number:'test',role:'Admin',active:true,photo_drive_id:null};
let user={id:profile.id},currentProfile=profile,currentAgent=null,refreshCookie=false;
globalThis.database={auth:{async getUser(){authReads++;if(refreshCookie)globalThis.cookieAdapter.setAll([{name:'sb-test-auth-token',value:'refreshed',options:{httpOnly:true,path:'/'}}]);return {data:{user}};}},from(table){return {select(){return this;},eq(){return this;},async maybeSingle(){if(table==='profiles'){profileReads++;return {data:currentProfile,error:null};}agentReads++;return {data:currentAgent,error:null};}};}};
function cookieStore(value='session-a'){const store=new Map([['sb-test-auth-token',value]]);return {getAll:()=>Array.from(store,([name,value])=>({name,value})),set:(name,value)=>store.set(name,value),toString:()=>Array.from(store,([k,v])=>k+'='+v).join('; ')};}
function request(route='/app/properties',method='GET'){const url=new URL('https://example.test'+route);url.clone=()=>new URL(url);return {nextUrl:url,method,headers:new Headers({[api.REQUEST_ACTOR_HEADER]:'client-forgery'}),cookies:cookieStore()};}
function context(response,req){globalThis.memo=new Map();globalThis.contextHeaders=response.forwarded||new Headers();globalThis.contextCookies=req.cookies;}
globalThis.memo=new Map();globalThis.contextHeaders=new Headers();globalThis.contextCookies=cookieStore();
let req=request(),response=await api.updateSession(req);context(response,req);
equal(response.headers.has(api.REQUEST_ACTOR_HEADER),false);equal(response.redirect,undefined);
equal(await api.getSessionActor(),{kind:'staff',profile});equal((await api.requireProfile()).id,profile.id);
equal(authReads,1);equal(profileReads,1);equal(agentReads,0);
const proof=response.forwarded.get(api.REQUEST_ACTOR_HEADER);assert.ok(proof&&proof!=='client-forgery');checks++;
equal(await api.readRequestActor(proof,cookieStore('other').getAll()),null);
equal(await api.readRequestActor(proof,req.cookies.getAll(),Date.now()+16000),null);
equal(await api.readRequestActor(proof.slice(0,-3)+'xxx',req.cookies.getAll()),null);
const future=await api.signRequestActor({kind:'staff',profile},req.cookies.getAll(),Date.now()+30000);equal(await api.readRequestActor(future,req.cookies.getAll()),null);
globalThis.contextHeaders=new Headers({[api.REQUEST_ACTOR_HEADER]:'forged'});globalThis.memo=new Map();equal((await api.getSessionActor()).kind,'staff');equal(authReads,2);equal(profileReads,2);
// Missing middleware must perform ordinary fresh authentication.
globalThis.contextHeaders=new Headers();globalThis.memo=new Map();await api.requireProfile();equal(authReads,3);
refreshCookie=true;req=request();response=await api.updateSession(req);context(response,req);equal((await api.getSessionActor()).kind,'staff');equal(response.savedCookies.length,1);equal(req.cookies.getAll()[0].value,'refreshed');refreshCookie=false;
// Invalidated sessions and deactivated accounts cannot reuse a client proof.
user=null;req=request();req.headers.set(api.REQUEST_ACTOR_HEADER,proof);response=await api.updateSession(req);equal(new URL(response.redirect).pathname,'/login');
const action=request('/app/properties','POST');action.headers.set('next-action','test');response=await api.updateSession(action);context(response,action);equal((await api.getSessionActor()).kind,'none');await assert.rejects(()=>api.requireProfile(),/Unauthorized/);checks++;
user={id:profile.id};currentProfile={...profile,active:false};req=request();response=await api.updateSession(req);equal(new URL(response.redirect).pathname,'/auth/continue');
currentProfile={...profile,role:'Social Media Manager'};req=request('/app/finance');response=await api.updateSession(req);equal(new URL(response.redirect).pathname,'/app');
req=request('/app/social-queue');response=await api.updateSession(req);context(response,req);equal((await api.requireProfile({allowSocialManager:true})).role,'Social Media Manager');await assert.rejects(()=>api.requireProfile(),/This role/);checks++;
currentProfile=null;currentAgent={id:'agent-1',username:'Partner',company_name:null,contact_person:null,status:'Approved',active:true};req=request('/agent');response=await api.updateSession(req);context(response,req);equal((await api.requireAgent()).id,'agent-1');
currentAgent={...currentAgent,status:'Pending'};req=request('/agent');response=await api.updateSession(req);equal(new URL(response.redirect).pathname,'/auth/continue');
delete process.env.SUPABASE_SERVICE_ROLE_KEY;equal(await api.signRequestActor({kind:'none'},[]),null);equal(await api.readRequestActor(proof,req.cookies.getAll()),null);
let loads=0;const load=async()=>{loads++;await new Promise(r=>setTimeout(r,5));return {body:Buffer.from('small-image'),contentType:'image/jpeg'};};
await Promise.all([api.cachedThumbnail('file:v1:400',load),api.cachedThumbnail('file:v1:400',load)]);equal(loads,1);
await api.cachedThumbnail('file:v1:400',load);equal(loads,1);await api.cachedThumbnail('file:v2:400',load);equal(loads,2);
await api.cachedThumbnail(null,load);await api.cachedThumbnail(null,load);equal(loads,4);
await assert.rejects(()=>api.cachedThumbnail('failed',async()=>{throw Error('test error');}),/test error/);checks++;
await api.cachedThumbnail('failed',load);equal(loads,5);
// Bounded cache must evict old entries instead of retaining every private image.
await api.cachedThumbnail('large-a',async()=>({body:Buffer.alloc(20*1024*1024),contentType:'image/jpeg'}));
await api.cachedThumbnail('large-b',async()=>({body:Buffer.alloc(20*1024*1024),contentType:'image/jpeg'}));
await api.cachedThumbnail('file:v2:400',load);equal(loads,6);
console.log(`Page performance actions passed ${checks} checks: one auth/profile lookup, forged/expired/session-mismatched context, revocation, inactive and restricted roles, cookie refresh, fallback authentication, thumbnail versions, coalescing and bounded memory.`);
