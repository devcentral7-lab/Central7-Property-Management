/** Calendar read regression checks. Uses the real action with a synthetic database. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const out = await fs.mkdtemp(path.join(os.tmpdir(), 'central7-crm-calendar-'));
const bundle = path.join(out, 'calendar.cjs');
await build({
  absWorkingDir: path.join(root, 'web'),
  tsconfigRaw: {},
  stdin: { contents: `export {getCrmCalendar, getCrmHistory, searchCrmInquiries, searchCrmClients, mutateCrmContact} from './src/app/app/crm/actions'; export {loadAgentDirectory, manageDirectoryAgent} from './src/app/app/agents/directory-actions'; export {searchPropertyAgents} from './src/app/app/properties/agent-actions'; export {crmMonth, crmPhoneKey} from './src/lib/crm';`, resolveDir: path.join(root, 'web') },
  outfile: bundle, bundle: true, platform: 'node', format: 'cjs',
  plugins: [{ name: 'synthetic-database', setup(builder) {
    builder.onResolve({ filter: /^(next\/cache|next\/navigation|@\/lib\/auth|@\/lib\/supabase\/server)$/ }, ({path}) => ({path,namespace:'mock'}));
    builder.onLoad({filter:/.*/,namespace:'mock'}, ({path}) => ({contents:
      path === 'next/cache' ? 'export function revalidatePath(){}'
        : path === 'next/navigation' ? 'export function unstable_rethrow(){}'
        : path === '@/lib/auth' ? "export async function requireProfile(){return {role:globalThis.__crmRole};}"
        : 'export async function createClient(){return globalThis.__crmDatabase;}'
    }));
    builder.onResolve({filter:/^(\.\/|@\/)/}, (args) => ({
      path: (args.path.startsWith('@/') ? path.join(root,'web/src',args.path.slice(2)) : path.resolve(args.resolveDir,args.path)) + '.ts', namespace:'source',
    }));
    builder.onLoad({filter:/.*/,namespace:'source'}, async ({path:source}) => ({contents:await fs.readFile(source,'utf8'),loader:'ts',resolveDir:path.dirname(source)}));
  } }],
});
const {getCrmCalendar, crmMonth, getCrmHistory, searchCrmInquiries, searchCrmClients, mutateCrmContact, crmPhoneKey, loadAgentDirectory, manageDirectoryAgent, searchPropertyAgents} = createRequire(import.meta.url)(bundle);
globalThis.__crmRole = 'Admin';
const parent = {customer_name:'Test Client',phone:'0771234567',priority:'Normal',client_id:'client-1'};
const call = (id, called_at) => ({id,case_id:null,client_id:'client-1',called_at,status:'scheduled',direction:'outgoing',crm_clients:parent});
const fixtures = {
  crm_calls: [
    call('outside-before','2026-11-29T23:59:59+05:30'),
    call('adjacent-first','2026-11-30T00:00:00+05:30'),
    call('early-month','2026-12-08T09:00:00+05:30'),
    call('selected-week','2026-12-23T09:00:00+05:30'),
    call('adjacent-last','2027-01-03T23:59:59+05:30'),
    call('outside-after','2027-01-04T00:00:00+05:30'),
  ],
  crm_appointments: [{id:'viewing',case_id:'client-1',scheduled_at:'2026-12-14T10:00:00+05:30',status:'scheduled',crm_cases:[parent],crm_options:[{label:'C7-101'}]}],
  crm_cases: [{id:'client-1',...parent,stage:'inquiry',next_follow_up_at:'2026-12-09T08:00:00+05:30',closed_at:null}],
};
let queries = [];
globalThis.__crmDatabase = {from(table) {
  const query = {table,filters:[]};
  const builder = {
    select() {return this;}, order() {return this;},
    gte(column,value) {query.filters.push([column,'gte',value]);return this;},
    lt(column,value) {query.filters.push([column,'lt',value]);return this;},
    is(column,value) {query.filters.push([column,'is',value]);return this;},
    neq(column,value) {query.filters.push([column,'neq',value]);return this;},
    limit(limit) {
      query.limit=limit; queries.push(query);
      const rows=fixtures[table].filter(row=>query.filters.every(([column,op,value])=>op==='is'?row[column]===value:op==='neq'?row[column]!==value:op==='gte'?Date.parse(row[column])>=Date.parse(value):Date.parse(row[column])<Date.parse(value)));
      return Promise.resolve({data:rows.slice(0,limit),count:rows.length,error:null});
    },
  };
  return builder;
}};

for (const [day,first,last,length] of [
  ['2026-12-23','2026-11-30','2027-01-03',35],
  ['2026-08-31','2026-07-27','2026-09-06',42],
  ['2021-02-14','2021-02-01','2021-02-28',28],
  ['2024-02-29','2024-01-29','2024-03-03',35],
]) {
  const days = crmMonth(day);
  assert.equal(days[0],first); assert.equal(days.at(-1),last); assert.equal(days.length,length);
  assert.equal(new Date(`${first}T12:00:00Z`).getUTCDay(),1);
  assert.equal(new Date(`${last}T12:00:00Z`).getUTCDay(),0);
}
const month = await getCrmCalendar('2026-12-23','month');
assert.ok(month.ok);
assert.deepEqual(month.data.events.map(e=>e.id),['adjacent-first','early-month','follow-client-1','viewing','selected-week','adjacent-last']);
assert.equal(queries.length,3);
for (const query of queries) {
  assert.equal(query.limit,500);
  assert.equal(query.filters.find(f=>f[1]==='gte')[2],'2026-11-30T00:00:00+05:30');
  assert.equal(query.filters.find(f=>f[1]==='lt')[2],'2027-01-04T00:00:00+05:30');
}
queries=[];
const week = await getCrmCalendar('2026-12-23');
assert.ok(week.ok); assert.deepEqual(week.data.events.map(e=>e.id),['selected-week']);
assert.equal(queries[0].filters.find(f=>f[1]==='gte')[2],'2026-12-21T00:00:00+05:30');
assert.equal(queries[0].filters.find(f=>f[1]==='lt')[2],'2026-12-28T00:00:00+05:30');
queries=[];
assert.equal((await getCrmCalendar('2026-02-30','month')).ok,false);
assert.equal((await getCrmCalendar('2026-12-23','year')).ok,false);
globalThis.__crmRole='Staff';
assert.equal((await getCrmCalendar('2026-12-23','month')).ok,false);
assert.equal(queries.length,0,'Invalid or unauthorized calendar reads must not reach the database');
console.log('CRM calendar passed: complete months, leap years, Sri Lanka boundaries, events outside the selected week, and Admin access.');

// Audit action checks: history scope/pagination, canonical lookup, owner filters and validation.
globalThis.__crmRole='Admin';
queries=[];
const id='11111111-1111-4111-8111-111111111111';
globalThis.__crmDatabase={from(table){
  const query={table,filters:[],orders:[]};queries.push(query);
  return {
    select(fields){query.fields=fields;return this;},
    eq(column,value){query.filters.push([column,'eq',value]);return this;},
    is(column,value){query.filters.push([column,'is',value]);return this;},
    neq(column,value){query.filters.push([column,'neq',value]);return this;},
    ilike(column,value){query.filters.push([column,'ilike',value]);return this;},
    or(filter){query.or=filter;return this;},
    order(column,options){query.orders.push([column,options]);return this;},
    range(start,end){query.range=[start,end];return Promise.resolve({data:Array.from({length:end-start+1},(_,i)=>({id:String(start+i),title:'Inquiry'})),error:null});},
    limit(value){query.limit=value;return Promise.resolve({data:[],error:null});},
  };
},rpc(name,data){queries.push({rpc:name,data});return Promise.resolve({data:{id,client_id:id,case_id:null},error:null});}};
for(const scope of ['client','call','inquiry']){
  const history=await getCrmHistory(scope,id,2);assert.equal(history.ok,true);assert.equal(history.data.rows.length,50);assert.equal(history.data.hasMore,true);
  const query=queries.at(-1);assert.equal(query.table,scope==='inquiry'?'crm_events':'crm_client_events');
  assert.deepEqual(query.filters,[[scope==='inquiry'?'case_id':scope==='client'?'client_id':'call_id','eq',id]]);
  assert.deepEqual(query.range,[100,150]);assert.ok(query.fields.includes('details'));
}
await searchCrmInquiries(id,'Rental',1);
assert.deepEqual(queries.at(-1).filters,[['client_id','eq',id],['closed_at','is',null],['stage','neq','call'],['inquiry_status','eq','Active'],['title','ilike','%Rental%']]);
assert.deepEqual(queries.at(-1).range,[25,50]);
await searchCrmClients('077 123 4567');assert.ok(queries.at(-1).or.includes('phone_key.ilike.%94771234567%'));
assert.equal(queries.at(-1).limit,10,'Client suggestions stay bounded');
await searchCrmClients('E');assert.ok(queries.at(-1).or.includes('customer_name.ilike.%E%'),'Search begins with the first character');
await searchCrmClients('Example','agent');assert.deepEqual(queries.at(-1).filters,[['call_type','eq','agent'],['agent_active','eq',true]],'Only active agents are suggested before the result limit');
assert.ok(queries.at(-1).fields.includes('contact_source'),'Suggestions include the source for autofill');
assert.ok(queries.at(-1).fields.includes('company_name')&&queries.at(-1).fields.includes('phone_2'),'Agent directory fields are returned');
assert.equal(queries.at(-1).fields.includes('agent_import_data'),false,'Raw spreadsheet metadata is excluded from name suggestions');
assert.ok(queries.at(-1).or.includes('company_name.ilike.%Example%'),'Agent company names can also be searched');
await searchCrmClients('Example','direct');assert.deepEqual(queries.at(-1).filters,[['call_type','eq','direct']]);
const beforeInvalidType=queries.length;assert.equal((await searchCrmClients('Example','invalid')).ok,false);assert.equal(queries.length,beforeInvalidType);
const beforeBlankSearch=queries.length;await searchCrmClients('   ');assert.equal(queries.length,beforeBlankSearch,'Blank searches do not access client records');
for(const value of ['0771234567','+94 77 123 4567','0094771234567'])assert.equal(crmPhoneKey(value),'94771234567');
const edit={called_at:'2026-12-26T04:00:00Z',direction:'outgoing',call_status:'scheduled',call_notes:'Corrected notes',ref_no:'c7-101',expected_updated_at:'2026-12-23T04:00:00Z'};
assert.equal((await mutateCrmContact('update_call',id,edit)).ok,true);
assert.equal(queries.at(-1).data.p_data.ref_no,'C7-101');assert.equal(queries.at(-1).data.p_data.call_notes,'Corrected notes');
const queryCount=queries.length;
assert.equal((await mutateCrmContact('link_call',id,{case_id:'invalid'})).ok,false);
assert.equal((await mutateCrmContact('update_call',id,{...edit,call_status:'invalid'})).ok,false);
assert.equal((await getCrmHistory('client','invalid')).ok,false);
assert.equal((await getCrmHistory('client',id,-1)).ok,false);
assert.equal((await searchCrmInquiries('invalid')).ok,false);
globalThis.__crmRole='Staff';
assert.equal((await getCrmHistory('client',id)).ok,false);
assert.equal((await searchCrmInquiries(id)).ok,false);
assert.equal((await searchCrmClients('0771234567')).ok,false);
assert.equal((await mutateCrmContact('link_call',id,{case_id:id})).ok,false);
assert.equal(queries.length,queryCount,'Unauthorized and invalid requests never access the database');
console.log('CRM audit actions passed: paginated history, owner-scoped inquiries, canonical phone search, call corrections and Admin validation.');

// The property directory must keep reads bounded and reject unauthorized writes
// before reaching Supabase, even when actions are called outside the UI.
globalThis.__crmRole='Admin';queries=[];
await loadAgentDirectory('077 123 4567','review',2);
assert.equal(queries.length,1,'Directory pages use a single bounded projection RPC');
assert.deepEqual(queries[0],{rpc:'crm_agent_directory',data:{p_query:'077 123 4567',p_status:'review',p_page:2,p_creator:null}});
queries=[];await loadAgentDirectory('Example','blacklisted',1,id);
assert.deepEqual(queries[0].data,{p_query:'Example',p_status:'blacklisted',p_page:1,p_creator:id});
const agentInput={name:' Example Agent ',company_name:' Company ',phone:'0771234567',phone_2:'',phone_verified:false,blacklisted:true,created_by:'forged',agent_import_data:{forged:true}};
assert.equal((await manageDirectoryAgent('create',null,agentInput)).ok,true);
assert.equal(queries.at(-1).rpc,'crm_manage_agent');
assert.deepEqual(queries.at(-1).data,{p_action:'create',p_id:null,p_data:{name:'Example Agent',company_name:'Company',phone:'0771234567',phone_2:'',phone_verified:false,blacklisted:true}});
globalThis.__crmRole='User';
const {blacklisted: _blacklisted,...userAgentInput}=agentInput;
assert.equal((await manageDirectoryAgent('create',null,userAgentInput)).ok,true);
await loadAgentDirectory('Example','all',1,id);
const beforeInvalidAgent=queries.length;
assert.equal((await manageDirectoryAgent('update',id,agentInput)).ok,false,'Revision is mandatory');
assert.equal((await manageDirectoryAgent('create',null,{...agentInput,phone:'invalid'})).ok,false);
assert.equal((await manageDirectoryAgent('delete',id,agentInput)).ok,false);
assert.equal((await manageDirectoryAgent('archive',id,{expected_updated_at:'2026-12-29T00:00:00Z'})).ok,false);
assert.equal((await manageDirectoryAgent('create',null,{...agentInput,blacklisted:'yes'})).ok,false);
assert.equal((await manageDirectoryAgent('create',null,agentInput)).ok,false,'User calls cannot supply blacklist changes');
assert.equal((await manageDirectoryAgent('set_active',id,{active:false,expected_updated_at:'2026-12-29T00:00:00Z'})).ok,false);
await assert.rejects(()=>loadAgentDirectory('Example','all',1,'forged'),/valid user filter/);
globalThis.__crmRole='Staff';
assert.equal((await manageDirectoryAgent('create',null,agentInput)).ok,false);
await assert.rejects(()=>loadAgentDirectory('Example','all',1),/Staff only/);
assert.equal(queries.length,beforeInvalidAgent,'Invalid and unauthorized directory requests must not reach Supabase');
globalThis.__crmRole='Admin';
assert.equal((await manageDirectoryAgent('set_active',id,{active:false,expected_updated_at:'2026-12-29T00:00:00Z',blacklisted:false})).ok,true);
assert.deepEqual(queries.at(-1).data,{p_action:'set_active',p_id:id,p_data:{active:false,expected_updated_at:'2026-12-29T00:00:00Z'}});
console.log('Agent directory actions passed: bounded reads, archive filters, minimal projections, input validation, trusted fields and Admin access.');

queries=[];
const agentSuggestions=[{id,name:'Example Agent',company_name:'Agency',phone:'0771234567',phone_2:'',needs_review:false}];
globalThis.__crmDatabase={rpc(name,data){queries.push({name,data});return Promise.resolve({data:agentSuggestions,error:null});}};
for(const role of ['Admin','User']){
 globalThis.__crmRole=role;
 assert.deepEqual(await searchPropertyAgents('  Example  '),{ok:true,data:agentSuggestions});
 assert.deepEqual(queries.at(-1),{name:'search_property_agents',data:{p_query:'Example'}});
}
await searchPropertyAgents('x'.repeat(150));assert.equal(queries.at(-1).data.p_query.length,100);
const beforeInvalidLookup=queries.length;
assert.deepEqual(await searchPropertyAgents('   '),{ok:true,data:[]});
assert.equal((await searchPropertyAgents(null)).ok,false);
for(const role of ['Social Media Manager','Partner']){globalThis.__crmRole=role;assert.equal((await searchPropertyAgents('Example')).ok,false);}
assert.equal(queries.length,beforeInvalidLookup,'Disallowed roles, invalid input and blank searches do not reach Supabase');
console.log('Property agent lookup actions passed: Admin/User access, restricted roles, blank searches, input bounds and RPC projection.');
