/** Real server actions with synthetic services; request IDs must reach their work. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
const root=fileURLToPath(new URL('../../',import.meta.url)),webRequire=createRequire(path.join(root,'web/package.json'));
const out=await fs.mkdtemp(path.join(os.tmpdir(),'central7-task-actions-')),bundle=path.join(out,'actions.cjs');
await build({absWorkingDir:path.join(root,'web'),outfile:bundle,bundle:true,platform:'node',format:'cjs',
  stdin:{contents:"export {updatePropertyStatus} from './src/app/app/actions';export {startDataChangeTask,resolveDataChange} from './src/app/app/activity/actions';export {loadMyRequestTasks} from './src/lib/request-tasks';",resolveDir:path.join(root,'web')},
  plugins:[{name:'synthetic-services',setup(builder){
    builder.onResolve({filter:/^sharp$/},()=>({path:webRequire.resolve('sharp'),external:true}));
    builder.onResolve({filter:/^(next\/(navigation|cache)|@\/lib\/(auth|audit|lookup-cache|form-options|supabase\/(server|admin)|drive\/photos))$/},({path})=>({path,namespace:'mock'}));
    builder.onLoad({filter:/.*/,namespace:'mock'},({path:source})=>({contents:
      source==='next/navigation'?"export function unstable_rethrow(){};export function redirect(){throw Error('Redirect');}":
      source==='next/cache'?'export const revalidatePath=(path)=>globalThis.taskState.paths.push(path);export function updateTag(){}':
      source.endsWith('/lookup-cache')?'export const LOOKUP_CACHE_TAG="test-lookups";export async function loadLookupSnapshot(){return {curated_cities:[],used_cities:[],form_lists:[],complexes:[],creators:[]};}':source.endsWith('/auth')?'export const requireProfile=async()=>globalThis.taskState.profile;':
      source.endsWith('/audit')?'export async function logAudit(){}':
      source.endsWith('/form-options')?"export const loadFormOptions=async()=>({statusChangeOptions:['Data Change','Republish','Drop','Lost','Closed'],statuses:['Active','Drop','Lost','Closed'],platforms:['Facebook','Instagram']});":
      source.endsWith('/photos')?'export const isDriveConfigured=()=>true;export async function getOrCreatePropertyFolder(){}':
      'export const createClient=async()=>globalThis.taskDatabase;export const createAdminClient=()=>globalThis.taskDatabase;'}));
    builder.onResolve({filter:/^(\.\/|@\/)/},args=>({path:(args.path.startsWith('@/')?path.join(root,'web/src',args.path.slice(2)):path.resolve(args.resolveDir,args.path))+'.ts',namespace:'source'}));
    builder.onLoad({filter:/.*/,namespace:'source'},async({path:source})=>({contents:await fs.readFile(source,'utf8'),loader:'ts',resolveDir:path.dirname(source)}));
  }}]});
const api=createRequire(import.meta.url)(bundle);let state,checks=0;
function reset(changes={}){state=globalThis.taskState={profile:{id:'owner',role:'User',display_name:'Owner'},property:{id:'property',ref_no:'C7-100',status:'Active',created_by:'owner',created_by_name:'Owner'},changedAt:'2026-12-23T09:00:00Z',writes:[],paths:[],rpcs:[],queries:[],existing:null,...changes};}
globalThis.taskDatabase={from(table){let operation='read',payload,filters=[];const query={
  select(){return query;},eq(key,value){filters.push([key,value]);return query;},neq(){return query;},is(){return query;},order(){return query;},limit(){return query;},or(){return query;},range(){return query;},
  update(value){operation='update';payload=value;return query;},insert(value){operation='insert';payload=value;return query;},upsert(value){operation='upsert';payload=value;return query;},
  async execute(){
    if(operation!=='read'){
      state.writes.push({table,operation,payload,filters});
      if(table==='social_media_queue'&&state.failQueue)return {data:null,error:{message:'Synthetic queue failure'}};
      return {data:operation==='insert'?{id:'event-1'}:[{id:'event-1'}],error:null};
    }
    state.queries.push({table,filters});
    return {data:table==='properties'?state.property:table==='social_media_queue'?state.existing:table==='property_status_events'?filters.some(([key])=>key==='id')?{id:'event-1',property_id:'property',ref_no:'C7-100',action:'Data Change',comment:'Fix details',actor_name:'Owner',occurred_at:'2026-12-23T08:00:00Z',resolved_at:null,property:state.missingProperty?null:{last_content_change_at:state.changedAt}}:null:[],count:0,error:null};
  },single(){return query.execute();},maybeSingle(){return query.execute();},then(resolve,reject){return query.execute().then(resolve,reject);},};return query;},
  async rpc(name,args){state.rpcs.push({name,args});return {error:null};}};
function form(action,comment='Fix details'){const data=new FormData();data.set('ref_no','C7-100');data.set('action',action);data.set('comment',comment);data.append('platforms','Facebook');return data;}
for(const action of ['Republish','Data Change','Drop','Lost','Closed']){
  reset();const result=await api.updatePropertyStatus(form(action));assert.equal(result.ok,true);
  const queue=state.writes.find(write=>write.table==='social_media_queue');
  const completed=state.writes.find(write=>write.table==='change_request_tasks');
  if(action==='Republish')assert.equal(queue.payload.source_request_id,'event-1');
  if(action==='Data Change'){assert.equal(queue,undefined);assert.equal(completed,undefined,'Unresolved data changes remain pending');}
  if(['Drop','Lost','Closed'].includes(action)){assert.equal(queue,undefined);assert.equal(completed.payload.status,'completed');assert.deepEqual(completed.filters,[['request_event_id','event-1']]);}
  assert.ok(state.paths.includes('/app/my-requests'));checks++;
}
for(const action of ['Drop','Lost','Closed']){
 reset({existing:{requested_platforms:['Facebook']}});
 assert.equal((await api.updatePropertyStatus(form(action))).ok,true);
 const queue=state.writes.find(write=>write.table==='social_media_queue').payload;
 assert.equal(queue.source_request_id,'event-1');assert.equal(queue.approved_action,action);
 assert.equal(queue.approved_by,'System (automatic routing)');assert.ok(Number.isFinite(Date.parse(queue.approved_at)));
 assert.deepEqual(queue.platform_dates,{});assert.equal(queue.completed_at,null);checks++;
}
reset({property:{id:'property',created_by:'someone-else'}});assert.equal((await api.updatePropertyStatus(form('Republish'))).ok,false);assert.equal(state.writes.length,0);checks++;
reset();assert.equal((await api.updatePropertyStatus(form('Data Change',''))).ok,false);assert.equal(state.writes.length,0);checks++;
reset();assert.equal((await api.startDataChangeTask('event-1')).ok,false);assert.equal(state.rpcs.length,0);checks++;
reset({profile:{id:'admin',role:'Admin',display_name:'Admin'}});assert.equal((await api.startDataChangeTask('event-1')).ok,true);assert.deepEqual(state.rpcs,[{name:'start_change_request_task',args:{p_event_id:'event-1'}}]);checks++;
for(const changedAt of [null,'2026-12-23T07:00:00Z','2026-12-23T08:00:00Z','invalid']){
  reset({profile:{id:'admin',role:'Admin',display_name:'Admin'},changedAt});
  for(const platforms of [undefined,[],['Facebook']]){
    const result=await api.resolveDataChange('event-1',platforms);
    assert.equal(result.ok,false);assert.match(result.error,/Edit and save this property after/);
    assert.equal(state.writes.length,0,'Blocked completion must not change tasks, requests or queue');checks++;
  }
}
reset({profile:{id:'admin',role:'Admin',display_name:'Admin'},missingProperty:true});
assert.equal((await api.resolveDataChange('event-1',[])).ok,false);assert.equal(state.writes.length,0);checks++;
reset();assert.equal((await api.resolveDataChange('event-1',[])).ok,false);assert.equal(state.writes.length,0);checks++;
for(const existing of [null,{approved_action:'Republish',source_request_id:'original-request',approved_at:null,completed_at:null,requested_platforms:['Facebook']}]){
  reset({profile:{id:'admin',role:'Admin',display_name:'Admin'},existing});
  assert.equal((await api.resolveDataChange('event-1',['Facebook'])).ok,true);
  assert.equal(state.writes.find(write=>write.table==='social_media_queue').payload.source_request_id,existing?'original-request':'event-1');checks++;
}
reset({profile:{id:'admin',role:'Admin',display_name:'Admin'},failQueue:true});
assert.equal((await api.resolveDataChange('event-1',['Facebook'])).ok,false);
assert.equal(state.writes.filter(write=>write.table==='property_status_events').at(-1).payload.resolved_at,null,'Queue failures reset the task through the resolution trigger');checks++;
reset();await api.loadMyRequestTasks({status:'completed',q:'C7-100',page:2});
assert.ok(state.queries.filter(query=>query.table==='change_request_tasks').every(query=>query.filters.some(([key,value])=>key==='requester_id'&&value==='owner')),'Lists and counters always scope to the signed-in user');checks++;
console.log(`Request task actions passed: ${checks} checks (exact queue sources, pending/completed tasks, permissions, data-change sharing, retries, refresh and private queries).`);
