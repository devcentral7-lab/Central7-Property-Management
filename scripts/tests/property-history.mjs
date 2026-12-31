/** Real property history grouping and independent tab limits with synthetic data. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
const root=fileURLToPath(new URL('../../',import.meta.url)),out=await fs.mkdtemp(path.join(os.tmpdir(),'central7-history-')),bundle=path.join(out,'history.cjs');
await build({absWorkingDir:path.join(root,'web'),outfile:bundle,bundle:true,platform:'node',format:'cjs',
  stdin:{contents:"export {loadPropertyActivity} from './src/lib/property-activity';",resolveDir:path.join(root,'web')},
  plugins:[{name:'synthetic-data',setup(builder){
    builder.onResolve({filter:/^@\/lib\/supabase\/(server|admin)$/},args=>({path:args.path,namespace:'mock'}));
    builder.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:'export const createClient=async()=>globalThis.historyDatabase;export const createAdminClient=()=>globalThis.historyDatabase;'}));
    builder.onResolve({filter:/^(\.\/|@\/)/},args=>({path:(args.path.startsWith('@/')?path.join(root,'web/src',args.path.slice(2)):path.resolve(args.resolveDir,args.path))+'.ts',namespace:'source'}));
    builder.onLoad({filter:/.*/,namespace:'source'},async({path:source})=>({contents:await fs.readFile(source,'utf8'),loader:'ts',resolveDir:path.dirname(source)}));
  }}]});
const {loadPropertyActivity}=createRequire(import.meta.url)(bundle);let checks=0;
const normal=[{id:'created',ref_no:'C7-100',subject_label:'C7-100',category:'property',action:'create',actor_name:'Owner',summary:'Created property',details:{},occurred_at:'2026-10-01T08:00:00Z'},
  {id:'normal-crm-word',subject_label:'C7-100',category:'property',action:'task_started',actor_name:'Admin',summary:'CRM was mentioned in a normal task note',details:{},occurred_at:'2026-12-01T08:00:00Z'}];
const crm=Array.from({length:45},(_,i)=>({id:'crm-'+i,subject_label:'C7-100',category:'property',action:'crm_appointment',actor_name:'Admin',summary:'Appointment completed',details:{status:'completed'},occurred_at:new Date(Date.UTC(2026,11,23,0,i)).toISOString()}));
let events=[{id:'status',ref_no:'C7-100',action:'Data Change',actor_name:'Owner',comment:'Please correct the address',requested_platforms:[],resolved_by:'Admin',archived_at:null,occurred_at:'2026-11-01T08:00:00Z'}];
let audits=[...normal,...crm,{...normal[0],id:'other',subject_label:'C7-OTHER'}];
globalThis.historyDatabase={from(table){let records=[...(table==='audit_log'?audits:events)];const query={
  select(){return query;},in(key,values){records=records.filter(row=>values.includes(row[key]));return query;},eq(key,value){records=records.filter(row=>row[key]===value);return query;},is(key,value){return query.eq(key,value);},
  not(key,operator,value){if(operator==='ilike'){assert.equal(value,'crm\\_%','The underscore in the CRM action prefix is literal');records=records.filter(row=>!String(row[key]).toLowerCase().startsWith('crm_'));}else{assert.equal(value,'status:%');records=records.filter(row=>!String(row[key]).startsWith('status:'));}return query;},
  neq(key,value){records=records.filter(row=>row[key]!==value);return query;},ilike(key,value){assert.equal(value,'crm\\_%');records=records.filter(row=>String(row[key]).toLowerCase().startsWith('crm_'));return query;},
  order(key,{ascending}){records.sort((a,b)=>(ascending?1:-1)*(new Date(a[key])-new Date(b[key])));return query;},
  async limit(size){return {data:records.slice(0,size),error:null};},
};return query;}};
let result=await loadPropertyActivity('C7-100');
assert.equal(result.filter(e=>e.history_kind==='crm').length,40);checks++;
assert.equal(result.filter(e=>e.history_kind==='normal').length,3,'CRM events cannot displace the normal history');checks++;
assert.ok(result.some(e=>e.id==='audit-created'));checks++;
assert.equal(result.find(e=>e.id==='audit-normal-crm-word').history_kind,'normal','Grouping uses the source action, not displayed words');checks++;
assert.equal(result.find(e=>e.id==='status-status').handled_by,'Admin');checks++;
assert.equal(result.find(e=>e.id==='status-status').comment,'Please correct the address');checks++;
assert.equal(result.some(e=>e.id==='audit-other'),false);checks++;
assert.equal(result.filter(e=>e.history_kind==='crm')[0].id,'audit-crm-44');checks++;
audits=normal;result=await loadPropertyActivity('C7-100');assert.equal(result.some(e=>e.history_kind==='crm'),false);checks++;
// Creation may be logged seconds after queueing; it still anchors the bottom.
events=[{id:'queued',ref_no:'C7-100',action:'Publish',actor_name:'Owner',comment:'',requested_platforms:[],archived_at:null,occurred_at:'2026-12-24T11:03:00Z'}];
audits=[{...normal[0],occurred_at:'2026-12-24T11:03:05Z'}];
result=await loadPropertyActivity('C7-100');assert.deepEqual(result.map(e=>e.action),['Queued for Publishing','Listing created']);checks++;
audits[0].occurred_at=events[0].occurred_at;result=await loadPropertyActivity('C7-100');assert.equal(result.at(-1).action,'Listing created');checks++;
audits=[normal[0],...Array.from({length:55},(_,i)=>({...normal[1],id:'update-'+i,action:'update',occurred_at:new Date(Date.UTC(2026,11,24,0,i)).toISOString()})),...crm];
result=await loadPropertyActivity('C7-100');assert.equal(result.filter(e=>e.history_kind==='normal').length,40);checks++;
assert.equal(result.filter(e=>e.history_kind==='crm').length,40);checks++;
assert.equal(result.at(-1).id,'audit-created','Creation survives busy histories without exceeding tab limits');checks++;
assert.equal(result.filter(e=>e.id==='audit-created').length,1);checks++;
assert.equal(result.filter(e=>e.action==='Listing updated')[0].id,'audit-update-54');checks++;
events=[];audits=[{...normal[0],id:'assignment',action:'assignment',actor_name:'Owner',summary:'Original listing contact → Assigned User'}];
result=await loadPropertyActivity('C7-100');assert.equal(result[0].action,'Staff contact changed');checks++;assert.equal(result[0].actor_name,'Owner');checks++;assert.equal(result[0].comment,'Original listing contact → Assigned User');checks++;assert.equal(result[0].history_kind,'normal');checks++;
events=[];audits=[];assert.deepEqual(await loadPropertyActivity('C7-100'),[]);checks++;
console.log(`Property history passed: ${checks} checks (source grouping, CRM/normal limits, property scoping, chronological order and preserved details).`);
