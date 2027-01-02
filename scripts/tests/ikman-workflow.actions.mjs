/** Server-action routing and bounded queries, with synthetic services. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
const root=fileURLToPath(new URL('../../',import.meta.url)),out=await fs.mkdtemp(path.join(os.tmpdir(),'central7-ikman-actions-')),bundle=path.join(out,'actions.cjs');
await build({absWorkingDir:path.join(root,'web'),outfile:bundle,bundle:true,platform:'node',format:'cjs',
  stdin:{contents:"export * from './src/app/app/ikman-republish/actions';export * from './src/app/app/social-queue/ikman-actions';export * from './src/app/app/ikman-republish/spreadsheet-actions';export * from './src/app/app/ikman-republish/performance-actions';",resolveDir:path.join(root,'web')},
  plugins:[{name:'synthetic-services',setup(builder){
    builder.onResolve({filter:/^(next\/(navigation|cache)|@\/lib\/(auth|audit|supabase\/server))$/},({path:source})=>({path:source,namespace:'mock'}));
    builder.onLoad({filter:/.*/,namespace:'mock'},({path:source})=>({contents:
      source==='next/navigation'?'export const unstable_rethrow=()=>{};':source==='next/cache'?'export const revalidatePath=p=>globalThis.ikmanState.paths.push(p);':
      source.endsWith('/auth')?"export const requireProfile=async(options={})=>{if(globalThis.ikmanState.profile.role==='Social Media Manager'&&!options.allowSocialManager)throw Error('Unauthorized');return globalThis.ikmanState.profile;};export const canAccessSocialQueue=async()=>['Admin','Social Media Manager'].includes(globalThis.ikmanState.profile.role)||!!globalThis.ikmanState.queueAllowed;":
      source.endsWith('/audit')?'export const logAudit=async()=>{};':'export const createClient=async()=>globalThis.ikmanDatabase;'}));
    builder.onResolve({filter:/^(\.\/|@\/)/},args=>({path:(args.path.startsWith('@/')?path.join(root,'web/src',args.path.slice(2)):path.resolve(args.resolveDir,args.path))+'.ts',namespace:'source'}));
    builder.onLoad({filter:/.*/,namespace:'source'},async({path:source})=>({contents:await fs.readFile(source,'utf8'),loader:'ts',resolveDir:path.dirname(source)}));
  }}]});
const api=createRequire(import.meta.url)(bundle);let state,checks=0;
const equal=(a,b)=>{assert.deepEqual(a,b);checks++;};
function reset(role='User',extra={}){state=globalThis.ikmanState={profile:{id:'owner',display_name:'Owner',role},calls:[],queries:[],writes:[],paths:[],properties:[],items:[],...extra};}
globalThis.ikmanDatabase={
  async rpc(name,args){state.calls.push({name,args});return {data:name==='complete_ikman_requests'?2:name==='ikman_ad_performance_for_refs'?[]:{rows:[],counts:{},total:0,page:1},error:state.error?{message:state.error}:null};},
  from(table){const filters=[];let op='read',payload,select;const query={
    select(value){select=value;return query;},eq(k,v){filters.push(['eq',k,v]);return query;},in(k,v){filters.push(['in',k,v]);return query;},order(k,v){filters.push(['order',k,v]);return query;},or(v){filters.push(['or',v]);return query;},range(a,b){filters.push(['range',a,b]);return query;},limit(n){filters.push(['limit',n]);return query;},
    update(value){op='update';payload=value;return query;},insert(value){op='insert';payload=value;return query;},
    async execute(){state.queries.push({table,select,filters});if(op!=='read')state.writes.push({table,op,payload,filters});return {data:op==='insert'&&table==='ikman_republish_batches'?{id:'batch-1'}:table==='properties'?state.properties:table==='ikman_republish_items'?state.items:[],count:0,error:state.blankError?{message:''}:state.error?{message:state.error}:null};},
    single(){return query.execute();},maybeSingle(){return query.execute();},then(resolve,reject){return query.execute().then(resolve,reject);},
  };return query;},
};
for(const decision of ['Republish','Drop','Lost','Hold','Closed']){
  reset();equal((await api.decideIkmanItem('request-1',decision,' note ')).ok,true);equal(state.calls,[{name:'decide_ikman_request',args:{p_item_id:'request-1',p_decision:decision,p_note:'note'}}]);equal(state.writes,[]);equal(state.paths.includes('/app/my-requests'),true);equal(state.paths.includes('/app/admin-approvals'),true);
}
reset();equal((await api.decideIkmanItem('request-1','approve')).ok,false);equal(state.calls.length,0);
equal((await api.reviewIkmanItem('request-1',true)).ok,false);equal((await api.markIkmanRepublished(['request-1'])).ok,false);equal(state.calls.length,0);
reset('Admin');equal((await api.reviewIkmanItem('request-1',false,' Check price ')).ok,true);equal(state.calls,[{name:'review_ikman_request',args:{p_item_id:'request-1',p_approve:false,p_note:'Check price'}}]);
reset('Admin');equal(await api.markIkmanRepublished(['one','one','two']),{ok:true,data:{count:2}});equal(state.calls,[{name:'complete_ikman_requests',args:{p_item_ids:['one','two']}}]);
reset('Admin');equal((await api.markIkmanRepublished([])).ok,false);equal(state.calls.length,0);
reset('User',{error:'Request changed'});equal(await api.decideIkmanItem('request-1','Republish'),{ok:false,error:'Request changed'});equal(state.paths,[]);
reset();await api.loadMyIkmanRequests({q:'x'.repeat(200),status:'invalid',page:-1});equal(state.calls,[{name:'my_ikman_requests',args:{p_status:'',p_query:'x'.repeat(100),p_page:1}}]);equal(state.queries,[]);
reset('Admin');await api.loadIkmanApprovalPage({q:'C7-100',page:3});equal(state.queries[0].filters.includes('unused'),false);equal(state.queries[0].filters.some(f=>f[0]==='eq'&&f[1]==='status'&&f[2]==='approved_by_owner'),true);equal(state.queries[0].filters.some(f=>f[0]==='range'&&f[1]===50&&f[2]===74),true);
reset('Admin');await api.listIkmanItems('approved_by_admin');equal(state.queries[0].filters.some(f=>f[0]==='in'&&f[1]==='status'&&f[2][0]==='approved_by_admin'),true);equal(state.queries[0].filters.some(f=>f[0]==='limit'&&f[1]===200),true);
reset('Admin');equal(await api.loadIkmanQueueCounts(),{pending:0});equal(state.queries.length,1);
reset('Admin',{blankError:true});await assert.rejects(()=>api.loadIkmanQueueCounts(),/Unable to load Ikman queue counts.*0091 and 0092/);checks++;
for(const status of ['pending_owner','approved_by_owner','approved_by_admin']){
  reset('Admin',{properties:[{id:'property-1',ref_no:'C7-100',status:'Active',created_by:'owner',created_by_name:'Owner'}],items:[{id:'request-1',ref_no:'C7-100',status,created_at:'2026-12-29'}]});
  const preview=await api.previewIkmanPaste('C7-100 C7-100');equal(preview.data.length,1);equal(preview.data[0].defaultInclude,false);equal(preview.data[0].disposition,status==='pending_owner'?'pending_owner':'pending_admin');
}
reset('Admin',{properties:[{id:'property-1',ref_no:'C7-100',status:'Active',created_by:'assigned-user',created_by_name:'Assigned User'}]});
equal((await api.enqueueIkmanBatch({rawText:'C7-100',includeRefs:['C7-100']})).ok,true);const inserted=state.writes.find(w=>w.table==='ikman_republish_items').payload[0];equal(inserted.owner_id,'assigned-user');equal(inserted.owner_name,'Assigned User');equal(inserted.status,'pending_owner');
reset('Admin',{error:'Database unavailable'});equal(await api.previewIkmanPaste('C7-100'),{ok:false,error:'Database unavailable'});
reset('Social Media Manager');await api.loadIkmanSocialQueue({done:true,q:'x'.repeat(120),page:3});equal(state.calls,[{name:'ikman_social_queue',args:{p_done:true,p_query:'x'.repeat(100),p_page:3}}]);equal(state.queries,[]);
reset('Social Media Manager');equal((await api.markIkmanQueueRepublished('ready-request')).ok,true);equal(state.calls,[{name:'complete_ikman_requests',args:{p_item_ids:['ready-request']}}]);equal(state.paths.includes('/app/social-queue'),true);equal(state.paths.includes('/app/my-requests'),true);
reset('Social Media Manager',{error:'Only admin-approved requests can be marked republished'});equal((await api.markIkmanQueueRepublished('pending-request')).ok,false);equal(state.paths,[]);
reset('Social Media Manager');equal((await api.markIkmanQueueRepublished('')).ok,false);equal(state.calls.length,0);
reset('User');equal((await api.markIkmanQueueRepublished('ready-request')).ok,false);equal(state.calls.length,0);await assert.rejects(()=>api.loadIkmanSocialQueue({}),/access/);checks++;
reset('User',{queueAllowed:true});equal((await api.markIkmanQueueRepublished('ready-request')).ok,true);
reset('Admin');await api.loadIkmanSpreadsheetHistory({q:'C7-100',decision:'Drop',staff:'Staff',match:'unmatched',page:2});equal(state.calls,[{name:'ikman_spreadsheet_history_page',args:{p_query:'C7-100',p_decision:'Drop',p_staff:'Staff',p_match:'unmatched',p_page:2}}]);equal(state.queries,[]);
reset('User');await assert.rejects(()=>api.loadIkmanSpreadsheetHistory({q:'',decision:'',staff:'',match:'',page:1}),/Admin only/);checks++;equal(state.calls.length,0);
reset('Social Media Manager');equal((await api.decideIkmanItem('request-1','Drop')).ok,false);equal(state.calls.length,0);
const figures={views:100,leads:0,published:4,revision:2,completed:1};
reset('Admin');equal((await api.reviewIkmanItem('request-1',true,' Save and approve ',figures)).ok,true);
equal(state.calls,[{name:'review_ikman_request_with_performance',args:{p_item_id:'request-1',p_approve:true,p_note:'Save and approve',p_views:100,p_leads:0,p_published:4,p_revision:2,p_completed:1}}]);
reset('Admin');equal((await api.saveIkmanPerformance('C7-100',figures)).ok,true);equal(state.calls[0].name,'save_ikman_ad_performance');equal(state.paths.includes('/app/ikman-republish'),true);
for(const invalid of [{views:-1},{leads:1.5},{published:0},{views:Infinity},{revision:-1}]){
  reset('Admin');equal((await api.saveIkmanPerformance('C7-100',{...figures,...invalid})).ok,false);equal(state.calls.length,0);
}
for(const role of ['User','Social Media Manager']){
  reset(role);equal((await api.saveIkmanPerformance('C7-100',figures)).ok,false);equal(state.calls.length,0);
}
reset('Admin',{error:'Ad figures have changed'});equal((await api.reviewIkmanItem('request-1',true,'',figures)).ok,false);equal(state.paths,[]);
reset('Admin');await api.loadIkmanPerformance(Array.from({length:110},(_,i)=>'C7-'+i));equal(state.calls.map(c=>c.args.p_refs.length),[50,50,10]);
reset('Admin');await api.loadIkmanPerformancePage({q:'x'.repeat(200),page:-1});equal(state.calls,[{name:'ikman_ad_performance_page',args:{p_query:'x'.repeat(100),p_status:'',p_page:1}}]);
console.log(`Ikman server actions passed: ${checks} checks (assignment, routing, roles, RPC errors, revalidation, open-cycle detection and bounded reads).`);
