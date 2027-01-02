/** Real loaders with synthetic cache/request dispatchers and no network access. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
const root=fileURLToPath(new URL('../../',import.meta.url)),out=await fs.mkdtemp(path.join(os.tmpdir(),'central7-low-egress-actions-')),bundle=path.join(out,'loaders.cjs');
await build({absWorkingDir:path.join(root,'web'),outfile:bundle,bundle:true,platform:'node',format:'cjs',
  stdin:{contents:"export {getSessionActor,requireProfile} from './src/lib/auth';export {loadCities} from './src/lib/cities-server';export {loadComplexOptions} from './src/lib/complexes-server';export {loadFormOptions} from './src/lib/form-options';export {loadUserDashboard} from './src/lib/user-dashboard';export {getPropertyModalData} from './src/app/app/properties/modal-actions';export {getPropertyHistory} from './src/app/app/properties/history-actions';export {updateTag as invalidateLookup} from 'next/cache';",resolveDir:path.join(root,'web')},
  plugins:[{name:'synthetic-services',setup(builder){
    builder.onResolve({filter:/^(react|next\/(cache|headers|navigation)|@supabase\/ssr|@\/lib\/(supabase\/admin|social-status|property-document-storage|property-activity))$/},args=>({path:args.path,namespace:'mock'}));
    builder.onLoad({filter:/.*/,namespace:'mock'},({path:source})=>({contents:
      source==='react'?`export const cache=fn=>(...args)=>{let entries=globalThis.requestMemo.get(fn);if(!entries){entries=new Map();globalThis.requestMemo.set(fn,entries);}const key=JSON.stringify(args);if(!entries.has(key))entries.set(key,fn(...args));return entries.get(key);};`:
      source==='next/cache'?`const entries=new Map();export const unstable_cache=(fn,key,options)=>async()=>{const id=JSON.stringify(key);if(entries.has(id))return entries.get(id).value;const value=await fn();entries.set(id,{value,options});return value;};export function updateTag(tag){for(const [id,item]of entries)if(item.options.tags.includes(tag))entries.delete(id);}`:
      source==='next/headers'?'export async function headers(){return new Headers();}export async function cookies(){return {getAll:()=>[],set:()=>{}};}':
      source==='next/navigation'?'export function unstable_rethrow(){}':
      source==='@supabase/ssr'?'export function createServerClient(){globalThis.clientCreations++;return globalThis.database;}':
      source.endsWith('/supabase/admin')?'export const createAdminClient=()=>globalThis.adminDatabase;':
      source.endsWith('/social-status')?'export async function loadSocialMediaStatus(){return null;}':
      source.endsWith('/property-activity')?'export async function loadPropertyActivity(){globalThis.historyLoads++;return [];}':
      'export const propertyDocumentsConfigured=()=>true;'}));
    builder.onResolve({filter:/^(\.\/|@\/)/},args=>({path:(args.path.startsWith('@/')?path.join(root,'web/src',args.path.slice(2)):path.resolve(args.resolveDir,args.path))+'.ts',namespace:'source'}));
    builder.onLoad({filter:/.*/,namespace:'source'},async({path:source})=>({contents:await fs.readFile(source,'utf8'),loader:'ts',resolveDir:path.dirname(source)}));
  }}]});
globalThis.requestMemo=new Map();globalThis.clientCreations=0;globalThis.historyLoads=0;
let profile={id:'owner',role:'User',display_name:'Owner',active:true},lookupReads=0,authReads=0,queries=[];
let lookup={curated_cities:['Kandy'],used_cities:['Kandy','Galle','Colombo'],form_lists:[{key:'property_types',value:['House','Land']},{key:'status_change_options',value:['Republish','Data Change']}],complexes:[{id:'complex',name:'A complex',location:'Kandy'}],creators:['Owner']};
globalThis.adminDatabase={async rpc(name){assert.equal(name,'property_lookup_snapshot');lookupReads++;return {data:structuredClone(lookup),error:null};}};
globalThis.database={auth:{async getUser(){authReads++;return {data:{user:{id:profile.id}},error:null};}},from(table){let filters=[];const query={
  select(){return query;},eq(key,value){filters.push([key,value]);return query;},in(){return query;},neq(){return query;},is(){return query;},order(){return query;},limit(){return query;},
  async maybeSingle(){queries.push({table,filters});return {error:null,data:table==='profiles'?profile:table==='properties'?{id:'property',ref_no:'C7-100',property_type:'House',status:'Active',opportunity_type:'Sell',city:'Kandy',created_by:'owner',created_by_name:'Owner',amenities:[],contact_name:'Private contact',internal_comments:'Private notes',type_attributes:{}}:table==='social_media_queue'?{id:'queue'}:table==='property_status_events'?{requested_platforms:['Facebook']}:null};},
};return query;},async rpc(name){if(name==='property_assignment_users')return {data:[],error:null};assert.equal(name,'my_dashboard_summary');return {data:{totals:{total:7,addedThisMonth:2,addedLast30:3},ikmanPending:1,byStatus:[{name:'Active',count:7}],byType:[{name:'House',count:7}],byOpportunity:[{name:'Sell',count:7}],recent:[],activity:[]},error:null};}};
const api=createRequire(import.meta.url)(bundle);let checks=0;
function nextRequest(nextProfile=profile){profile=nextProfile;globalThis.requestMemo=new Map();}
const cities=await api.loadCities();assert.ok(cities.includes('Kandy')&&cities.includes('Galle'));assert.equal(cities.includes('Colombo'),false);checks++;
await api.loadFormOptions();await api.loadComplexOptions();await api.requireProfile();
assert.equal(lookupReads,1,'Lookup metadata is fetched once');assert.equal(authReads,1,'Repeated auth callers reuse the render lookup');assert.equal(clientCreations,1);checks++;
nextRequest({id:'other',role:'User',display_name:'Other',active:true});await api.loadCities();assert.equal(authReads,2,'A new request rechecks identity');assert.equal(lookupReads,1,'Only shared dropdowns cross request boundaries');checks++;
lookup.used_cities.push('Negombo');api.invalidateLookup('property-lookups');nextRequest();assert.ok((await api.loadCities()).includes('Negombo'));assert.equal(lookupReads,2,'Invalidation refreshes dropdowns');checks++;
nextRequest({id:'admin',role:'Admin',display_name:'Admin',active:true});queries=[];
let result=await api.getPropertyModalData('C7-100');assert.equal(result.ok,true);assert.equal(result.data.editReady,false);assert.deepEqual(result.data.initialValues,{});assert.deepEqual(result.data.complexes,[]);assert.equal(historyLoads,0,'View does not load history');assert.ok(!queries.some(q=>q.table==='apartment_complexes'));checks++;
result=await api.getPropertyModalData('C7-100',true);assert.equal(result.ok,true);assert.equal(result.data.editReady,true);assert.equal(result.data.initialValues.contact_name,'Private contact');assert.equal(result.data.complexes.length,1);checks++;
nextRequest({id:'social',role:'Social Media Manager',display_name:'Social',active:true});result=await api.getPropertyModalData('C7-100',true);assert.equal(result.ok,false);assert.equal((await api.getPropertyHistory('C7-100')).ok,false);assert.equal(historyLoads,0);checks++;
nextRequest({id:'owner',role:'User',display_name:'Owner',active:true});assert.equal((await api.getPropertyHistory('C7-100')).ok,true);assert.equal(historyLoads,1);checks++;
queries=[];const dashboard=await api.loadUserDashboard('Untrusted name','someone-else');assert.equal(dashboard.total,7);assert.equal(dashboard.active,7);assert.equal(queries.length,0,'Dashboard never downloads inventories or pending-ID lists');checks++;
console.log(`Low-egress loaders passed: ${checks} checks (shared cache reuse/invalidation, request auth isolation, lazy edit/history, private fields and aggregated dashboard).`);
