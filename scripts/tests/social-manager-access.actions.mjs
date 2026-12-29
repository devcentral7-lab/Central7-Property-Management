/** Real auth guard, middleware, layout navigation and dashboard dispatch with synthetic sessions. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
const root=fileURLToPath(new URL('../../',import.meta.url)),webRequire=createRequire(path.join(root,'web/package.json'));
const out=await fs.mkdtemp(path.join(os.tmpdir(),'central7-social-manager-access-')),bundle=path.join(out,'access.cjs');
await build({absWorkingDir:path.join(root,'web'),outfile:bundle,bundle:true,platform:'node',format:'cjs',jsx:'automatic',
 stdin:{contents:`export {requireProfile} from './src/lib/auth';export {socialManagerPathAllowed} from './src/lib/constants';export {updateSession} from './src/lib/supabase/middleware';export {default as Layout} from './src/app/app/layout';export {default as Home} from './src/app/app/page';`,resolveDir:path.join(root,'web')},
 plugins:[{name:'synthetic-access-services',setup(builder){
  const mock=/^(react$|next\/(server|headers|navigation)|@supabase\/ssr|@\/lib\/(supabase\/server|cities-server|analytics|finance|social-dashboard|user-dashboard)|@\/app\/app\/actions|@\/app\/app\/properties\/property-modal|@\/components\/cities-context|@\/app\/app\/dashboard\/(admin-dashboard|social-manager-dashboard|user-dashboard))$/;
  builder.onResolve({filter:mock},({path:source})=>({path:source,namespace:'mock'}));
  builder.onResolve({filter:/^\.\/(app-sidebar|navigation-pending)$/},({path:source})=>({path:source,namespace:'mock'}));
  builder.onLoad({filter:/.*/,namespace:'mock'},({path:source})=>({loader:'jsx',resolveDir:path.join(root,'web'),contents:
   source==='react'?'export const cache=fn=>fn;':
   source==='next/server'?`export const NextResponse={next:()=>({kind:'next',cookies:{set(){}}}),redirect:url=>({kind:'redirect',url:url.toString()})};`:
   source==='next/headers'?'export async function cookies(){return {get:()=>null};}':
   source==='next/navigation'?'export function redirect(path){throw Error("Redirect:"+path);}':
   source==='@supabase/ssr'?'export const createServerClient=()=>globalThis.accessDatabase;':
   source.endsWith('/supabase/server')?'export const createClient=async()=>globalThis.accessDatabase;':
   source.endsWith('/cities-server')?'export async function loadCities(){globalThis.cityLoads++;return [];}':
   source.endsWith('/analytics')?'export async function loadAdminAnalytics(){throw Error("Admin data must not load");}':
   source.endsWith('/finance')?'export const performanceYears=()=>[];export const resolvePerformancePeriod=()=>({});export async function loadCompanyPerformance(){throw Error("Company finance must not load");}export async function loadAgentSales(){throw Error("Agent finance must not load");}export async function loadMyPerformance(){throw Error("Sales must not load");}':
   source.endsWith('/user-dashboard')&&source.startsWith('@/lib')?'export async function loadUserDashboard(){throw Error("User data must not load");}':
   source.endsWith('/social-dashboard')?'export async function loadSocialManagerDashboard(){globalThis.socialLoads++;return {rangeLabel:"Today"};}':
   source==='@/app/app/actions'?'export async function signOut(){}':
   source.endsWith('/app-sidebar')?"export function AppSidebar({items}){globalThis.navItems=items;return <nav>{items.map(i=><a key={i.href} href={i.href}>{i.label}</a>)}</nav>;}":
   source.endsWith('/navigation-pending')?"export const NavigationPendingProvider=({children})=>children;export const PendingMain=({children})=><main>{children}</main>;":
   source.endsWith('/property-modal')?'export const PropertyModalProvider=({children})=>children;':
   source.endsWith('/cities-context')?'export const CitiesProvider=({children})=>children;':
   source.endsWith('/social-manager-dashboard')?'export function SocialManagerDashboard({name}){return <h1>Social Media Dashboard for {name}</h1>;}':
   source.endsWith('/admin-dashboard')?'export const AdminDashboard=()=>null;':'export const UserDashboard=()=>null;'}));
  builder.onResolve({filter:/^react\//},args=>({path:webRequire.resolve(args.path),external:true}));
  builder.onResolve({filter:/^(\.\/|@\/)/},args=>{const base=args.path.startsWith('@/')?path.join(root,'web/src',args.path.slice(2)):path.resolve(args.resolveDir,args.path);return {path:base,namespace:'source'};});
  builder.onLoad({filter:/.*/,namespace:'source'},async({path:source})=>{let actual=source;try{await fs.access(actual+'.ts');actual+='.ts';}catch{actual+='.tsx';}return {contents:await fs.readFile(actual,'utf8'),loader:'tsx',resolveDir:path.dirname(actual)};});
 }}]});
const api=createRequire(import.meta.url)(bundle),{renderToStaticMarkup}=webRequire('react-dom/server');let profile,checks=0;
globalThis.cityLoads=0;globalThis.socialLoads=0;
globalThis.accessDatabase={auth:{async getUser(){return {data:{user:{id:'social'}}};}},rpc:async()=>({data:false,error:null}),from(table){const q={select(){return q;},eq(){return q;},async maybeSingle(){return {data:table==='profiles'?profile:null,error:null};}};return q;}};
profile={id:'social',display_name:'Social Manager',role:'Social Media Manager',active:true};
await assert.rejects(()=>api.requireProfile(),/only access/);checks++;
assert.equal((await api.requireProfile({allowSocialManager:true})).role,'Social Media Manager');checks++;
function request(path){const url=new URL('https://example.test'+path);url.clone=()=>new URL(url);return {method:'GET',headers:new Headers(),cookies:{getAll:()=>[],set(){}},nextUrl:url};}
for(const path of ['/app','/app/','/app/social-queue','/app/social-queue/','/app/account']){
 assert.equal(api.socialManagerPathAllowed(path),true);assert.equal((await api.updateSession(request(path))).kind,'next');checks++;
}
for(const path of ['/app/my-requests','/app/properties','/app/properties/C7-100','/app/properties/new','/app/properties/C7-100/edit','/app/crm','/app/finance','/app/complexes','/app/user-management','/app/admin-approvals','/app/account-other','/app/social-queue/private','/app/ikman-decisions']){
 assert.equal(api.socialManagerPathAllowed(path),false);const result=await api.updateSession(request(path));assert.equal(result.kind,'redirect');assert.equal(new URL(result.url).pathname,'/app');checks++;
}
const layout=await api.Layout({children:'Dashboard content',modal:'FORBIDDEN MODAL'});
const html=renderToStaticMarkup(layout);assert.equal(globalThis.navItems.length,3);
assert.deepEqual(globalThis.navItems.map(i=>i.href),['/app','/app/social-queue','/app/account']);
assert.doesNotMatch(html,/My Requests|FORBIDDEN MODAL/);assert.equal(globalThis.cityLoads,0);checks++;
assert.match(renderToStaticMarkup(await api.Home({searchParams:Promise.resolve({})})),/Social Media Dashboard for Social Manager/);assert.equal(globalThis.socialLoads,1);checks++;
for(const role of ['Admin','User']){profile={...profile,role};assert.equal((await api.requireProfile()).role,role);renderToStaticMarkup(await api.Layout({children:'Content',modal:null}));assert.equal(globalThis.navItems.filter(item=>item.href==='/app/agents').length,1);checks++;}
profile={...profile,active:false};await assert.rejects(()=>api.requireProfile({allowSocialManager:true}),/Unauthorized/);checks++;
console.log(`Social manager application access passed: ${checks} checks (three pages, deep links, action guard, sidebar, dashboard and other roles).`);
