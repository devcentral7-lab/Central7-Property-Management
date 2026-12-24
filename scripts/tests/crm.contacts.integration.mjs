/** Real PostgreSQL migration and relationship tests, with isolated synthetic data only. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
const {PGlite}=await import(process.argv[2]?pathToFileURL(process.argv[2]).href:'@electric-sql/pglite');
const db=new PGlite();
const admin='11111111-1111-4111-8111-111111111111',staff='22222222-2222-4222-8222-222222222222';
const property='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
let checks=0;
async function rows(sql,args=[]) {return (await db.query(sql,args)).rows;}
async function old(action,id,data={}) {return (await rows('select crm_mutate($1,$2,$3::jsonb) id',[action,id,JSON.stringify(data)]))[0].id;}
async function contact(action,id,data={}) {return (await rows('select crm_contact_mutate($1,$2,$3::jsonb) saved',[action,id,JSON.stringify(data)]))[0].saved;}
function equal(a,b) {assert.deepEqual(a,b);checks++;}
async function rejects(fn,pattern) {await assert.rejects(fn,pattern);checks++;}
try {
  // Reuse the existing minimal pre-CRM schema fixture, without executing its tests.
  const original=await fs.readFile(new URL('./crm.integration.mjs',import.meta.url),'utf8');
  const fixture=original.match(/await db\.exec\(`([\s\S]*?)`\);/)?.[1];
  if(!fixture)throw Error('CRM base fixture is missing');
  await db.exec(fixture);
  await db.query('insert into profiles(id,display_name,role) values($1,$2,$3),($4,$5,$6)',[admin,'Admin','Admin',staff,'Staff','User']);
  await db.query("insert into properties(id,ref_no,property_type,opportunity_type,city,price_total,bedrooms) values($1,'C7-101','Apartment','Rent Out','Colombo 02',100000,3)",[property]);
  await db.exec('alter default privileges in schema public grant all on tables to anon,authenticated; alter default privileges in schema public grant execute on functions to anon,authenticated;');
  for(const file of ['0064_admin_crm','0065_crm_contact_source','0066_crm_inquiry_status','0067_crm_inquiry_lost_status','0068_crm_inquiry_priority','0069_crm_calendar_calls'])await db.exec(await fs.readFile(new URL('../../supabase/migrations/'+file+'.sql',import.meta.url),'utf8'));
  await db.query("select set_config('test.actor_id',$1,false)",[admin]);
  const legacy=await old('create',null,{customer_name:'Legacy Caller',phone:'0771234567',ref_no:'C7-101',call_notes:'Original call'});
  await old('call',legacy,{direction:'outgoing',notes:'Another general call'});
  const active=await old('create',null,{customer_name:'Existing Inquiry Client',phone:'0779999999',ref_no:'C7-101'});
  await old('promote',active);
  const option=(await rows('select id from crm_options where case_id=$1',[active]))[0].id;
  await old('option',active,{option_id:option,offered:true});
  await old('appointment',active,{option_id:option,scheduled_at:'2026-12-24T04:30:00Z',status:'completed',feedback:'Historical viewing'});
  const legacyCalls=await rows('select id,case_id,notes from crm_calls order by notes');
  const preserved=(await rows('select (select count(*)::int from crm_events) events,(select count(*)::int from crm_appointments) appointments,(select count(*)::int from audit_log) audits'))[0];
  await db.exec(await fs.readFile(new URL('../../supabase/migrations/0070_crm_clients_and_calls.sql',import.meta.url),'utf8'));
  await db.exec(await fs.readFile(new URL('../../supabase/migrations/0071_crm_selected_property_options.sql',import.meta.url),'utf8'));
  await db.exec(await fs.readFile(new URL('../../supabase/migrations/0072_crm_audit_fixes.sql',import.meta.url),'utf8'));
  equal((await rows('select (select count(*)::int from crm_events) events,(select count(*)::int from crm_appointments) appointments,(select count(*)::int from audit_log) audits'))[0],preserved);
  equal((await rows('select count(*)::int n from crm_clients'))[0].n,2);
  equal((await rows('select count(*)::int n from crm_calls where client_id=$1 and case_id is null',[legacy]))[0].n,2);
  const activeCall=legacyCalls.find(c=>c.case_id===active);
  equal((await contact('convert_call',activeCall.id)).case_id,active);
  const firstLegacy=legacyCalls.find(c=>c.notes==='Original call');
  const first=await contact('convert_call',firstLegacy.id,{title:'Legacy apartment inquiry'});
  equal(first.case_id,legacy);
  equal((await rows('select count(*)::int n from crm_options where case_id=$1',[first.case_id]))[0].n,1);
  const secondLegacy=legacyCalls.find(c=>c.notes==='Another general call');
  const second=await contact('convert_call',secondLegacy.id,{title:'Another inquiry'});
  assert.notEqual(first.case_id,second.case_id);checks++;
  equal(first.client_id,second.client_id);
  equal((await rows('select count(*)::int n from crm_cases where client_id=$1 and stage<>\'call\'',[legacy]))[0].n,2);
  const eventCount=(await rows('select count(*)::int n from crm_client_events'))[0].n;
  equal((await contact('convert_call',firstLegacy.id)).case_id,first.case_id);
  equal((await rows('select count(*)::int n from crm_client_events'))[0].n,eventCount);

  const data={customer_name:'New Client',phone:'0778888888',call_status:'completed',direction:'incoming',called_at:'2026-12-23T04:30:00Z',call_notes:'New general call',contact_source:'Facebook'};
  const beforeCases=(await rows('select count(*)::int n from crm_cases'))[0].n;
  const call1=await contact('record_call',null,data);
  equal(call1.case_id,null);
  equal((await rows('select count(*)::int n from crm_cases'))[0].n,beforeCases);
  const call2=await contact('record_call',call1.client_id,{...data,call_notes:'Second call',ref_no:'C7-101'});
  equal((await rows('select count(*)::int n from crm_calls where client_id=$1',[call1.client_id]))[0].n,2);
  const inquiry1=await contact('convert_call',call1.id,{title:'Rental apartment'});
  const inquiry2=await contact('convert_call',call2.id,{title:'Second requirement'});
  assert.notEqual(inquiry1.case_id,inquiry2.case_id);checks++;
  equal((await rows('select count(*)::int n from crm_calls where client_id=$1',[call1.client_id]))[0].n,2);
  equal((await rows('select inquiry_status,priority from crm_cases where id=$1',[inquiry1.case_id]))[0],{inquiry_status:'Active',priority:'Normal'});
  await old('inquiry_priority',inquiry1.case_id,{priority:'Urgent'});
  equal((await rows('select priority from crm_cases where id=$1',[inquiry2.case_id]))[0].priority,'Normal');
  await old('inquiry',inquiry1.case_id,{filters:{status:'Active',property_type:'Apartment'}});
  equal((await rows('select count(*)::int n from crm_options where case_id=$1',[inquiry1.case_id]))[0].n,1);
  const scheduled=await contact('record_call',call1.client_id,{...data,call_status:'scheduled',called_at:'2027-01-05T04:30:00Z'});
  await rejects(()=>contact('convert_call',scheduled.id),/Complete the call/);
  // A separate unconverted call does not block another inquiry's closure.
  await old('close',inquiry2.case_id,{stage:'closed_lost',reason:'No longer looking'});
  equal((await rows('select inquiry_status from crm_cases where id=$1',[inquiry1.case_id]))[0].inquiry_status,'Active');
  await old('reopen',inquiry2.case_id);
  equal((await rows('select stage from crm_cases where id=$1',[inquiry2.case_id]))[0].stage,'inquiry');
  await contact('update_call',scheduled.id,{call_status:'completed'});
  const third=await contact('convert_call',scheduled.id,{title:'Future requirement'});
  equal(third.client_id,call1.client_id);
  await rejects(()=>contact('update_call',scheduled.id,{call_status:'cancelled'}),/Only scheduled/);
  const cancelled=await contact('record_call',call1.client_id,{...data,call_status:'scheduled'});
  await contact('update_call',cancelled.id,{call_status:'cancelled'});
  await rejects(()=>contact('convert_call',cancelled.id),/Complete the call/);

  const revision=(await rows('select updated_at from crm_clients where id=$1',[call1.client_id]))[0].updated_at.toISOString();
  await contact('client_details',call1.client_id,{customer_name:'Renamed Client',phone:data.phone,contact_source:'Website',remarks:'Client-wide notes',expected_updated_at:revision});
  equal((await rows('select distinct customer_name from crm_cases where client_id=$1',[call1.client_id])).map(r=>r.customer_name),['Renamed Client']);
  await rejects(()=>contact('client_details',call1.client_id,{...data,expected_updated_at:revision}),/changed/);
  await old('details',inquiry1.case_id,{customer_name:'Legacy Edit',phone:data.phone,contact_source:'Ikman.lk'});
  equal((await rows('select customer_name from crm_clients where id=$1',[call1.client_id]))[0].customer_name,'Legacy Edit');
  equal((await rows('select distinct customer_name from crm_cases where client_id=$1',[call1.client_id])).map(r=>r.customer_name),['Legacy Edit']);
  await rejects(()=>contact('record_call',null,{...data,phone:'077 888 8888'}),/Existing Client/);
  const clientCount=(await rows('select count(*)::int n from crm_clients'))[0].n;
  await rejects(()=>contact('record_call',null,{...data,phone:'0770000000',ref_no:'C7-9999999'}),/reference not found/);
  await rejects(()=>contact('record_call',null,{...data,phone:'0770000000',call_notes:'x'.repeat(8001)}),/too long/);
  equal((await rows('select count(*)::int n from crm_clients'))[0].n,clientCount);
  await rejects(()=>db.query('update crm_calls set client_id=$1 where id=$2',[active,call1.id]),/foreign key/);
  // Legacy follow-up calls inherit the client and continue to block their own inquiry closure.
  await old('call',inquiry1.case_id,{direction:'outgoing',call_status:'scheduled',notes:'Inquiry follow-up'});
  equal((await rows('select client_id from crm_calls where notes=$1',['Inquiry follow-up']))[0].client_id,call1.client_id);
  await rejects(()=>old('close',inquiry1.case_id,{stage:'closed_won',reason:'Done'}),/scheduled calls/);

  await db.exec('set role authenticated');
  await db.query("select set_config('test.actor_id',$1,false)",[staff]);
  for(const table of ['crm_clients','crm_calls','crm_cases','crm_client_events'])equal((await rows('select * from '+table)).length,0);
  for(const action of ['record_call','client_details','convert_call','update_call'])await rejects(()=>contact(action,call1.id,data),/Only Admin/);
  await db.query("select set_config('test.actor_id',$1,false)",[admin]);
  equal((await rows('select count(*)::int n from crm_clients'))[0].n,clientCount);
  await rejects(()=>db.exec("update crm_clients set customer_name='Bypass'"),/permission denied/);
  await rejects(()=>db.exec("update crm_calls set status='cancelled'"),/permission denied/);
  await db.exec('reset role; set role anon');
  await rejects(()=>contact('record_call',null,data),/permission denied/);
  await rejects(()=>rows('select * from crm_clients'),/permission denied/);
  console.log('CRM contacts integration passed: '+checks+' checks (migration preservation, individual calls, multiple inquiries, conversion retries, lifecycle isolation, rollback, identity sync and Admin access).');
}catch(error){console.error(error.message);if(error.where)console.error(error.where);process.exitCode=1;}finally{await db.close();}
