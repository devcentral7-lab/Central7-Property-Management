/** Selected inquiry properties: actual migrations and PostgreSQL, synthetic data only. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
const {PGlite}=await import(process.argv[2]?pathToFileURL(process.argv[2]).href:'@electric-sql/pglite');
const db=new PGlite();
const admin='11111111-1111-4111-8111-111111111111',staff='22222222-2222-4222-8222-222222222222';
const p1='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',p2='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',p3='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
let checks=0;
async function rows(sql,args=[]) {return (await db.query(sql,args)).rows;}
async function command(id,data) {return (await rows("select crm_mutate('inquiry',$1,$2::jsonb) id",[id,JSON.stringify(data)]))[0].id;}
function equal(a,b) {assert.deepEqual(a,b);checks++;}
async function rejects(fn,pattern) {await assert.rejects(fn,pattern);checks++;}
try {
  const base=await fs.readFile(new URL('./crm.integration.mjs',import.meta.url),'utf8');
  await db.exec(base.match(/await db\.exec\(`([\s\S]*?)`\);/)[1]);
  await db.query('insert into profiles(id,display_name,role) values($1,$2,$3),($4,$5,$6)',[admin,'Admin','Admin',staff,'Staff','User']);
  await db.exec('alter default privileges in schema public grant all on tables to anon,authenticated; alter default privileges in schema public grant execute on functions to anon,authenticated;');
  for(const file of ['0064_admin_crm','0065_crm_contact_source','0066_crm_inquiry_status','0067_crm_inquiry_lost_status','0068_crm_inquiry_priority','0069_crm_calendar_calls','0070_crm_clients_and_calls','0071_crm_selected_property_options','0072_crm_audit_fixes'])await db.exec(await fs.readFile(new URL('../../supabase/migrations/'+file+'.sql',import.meta.url),'utf8'));
  await db.query("select set_config('test.actor_id',$1,false)",[admin]);
  await db.query("insert into properties(id,ref_no,property_type,city,bedrooms,bathrooms) values($1,'C7-101','Apartment','Colombo 02',3,2),($2,'C7-102','Apartment','Colombo 02',3,1),($3,'C7-103','House','Colombo 02',3,2)",[p1,p2,p3]);
  const call=(await rows("select crm_contact_mutate('record_call',null,$1::jsonb) saved",[JSON.stringify({customer_name:'Client',phone:'0771234567',call_status:'completed',direction:'incoming'})]))[0].saved;
  const inquiry=(await rows("select crm_contact_mutate('convert_call',$1,'{}') saved",[call.id]))[0].saved.case_id;
  const filters={status:'Active',property_type:'Apartment',city:'Colombo 02',bedrooms_min:'3',bathrooms_min:'2'};
  await command(inquiry,{filters,selected_property_ids:[]});
  equal((await rows('select count(*)::int n from crm_options where case_id=$1',[inquiry]))[0].n,0);
  await command(inquiry,{filters,selected_property_ids:[p1]});
  equal((await rows('select property_id,match_percent,offered_at from crm_options where case_id=$1',[inquiry])),[{property_id:p1,match_percent:100,offered_at:null}]);
  await command(inquiry,{filters,selected_property_ids:[p1,p1]});
  equal((await rows('select count(*)::int n from crm_options where case_id=$1',[inquiry]))[0].n,1);
  await command(inquiry,{filters,selected_property_ids:[p2]});
  equal((await rows('select property_id,match_percent from crm_options where case_id=$1 order by property_id',[inquiry])),[{property_id:p1,match_percent:100},{property_id:p2,match_percent:80}]);
  const prior=(await rows('select inquiry_filters,updated_at,(select count(*)::int from crm_events where case_id=$1) events from crm_cases where id=$1',[inquiry]))[0];
  await rejects(()=>command(inquiry,{filters:{...filters,city:'Kandy'},selected_property_ids:[p1,p3]}),/80% matching threshold/);
  equal((await rows('select inquiry_filters,updated_at,(select count(*)::int from crm_events where case_id=$1) events from crm_cases where id=$1',[inquiry]))[0],prior);
  await rejects(()=>command(inquiry,{filters,selected_property_ids:[p3]}),/80% matching threshold/);
  await rejects(()=>command(inquiry,{filters,selected_property_ids:'all'}),/valid property selection/);
  await rejects(()=>command(inquiry,{filters,selected_property_ids:[null]}),/valid property IDs/);
  await rejects(()=>command(inquiry,{filters,selected_property_ids:['invalid']}),/uuid/);
  await rejects(()=>command(inquiry,{filters,selected_property_ids:Array(101).fill(p1)}),/at most 100/);
  await rejects(()=>command(inquiry,{filters,selected_property_ids:[p1],expected_updated_at:'2020-01-01T00:00:00Z'}),/record changed/);
  const option=(await rows('select id from crm_options where case_id=$1 and property_id=$2',[inquiry,p1]))[0].id;
  await db.query("select crm_mutate('option',$1,$2::jsonb)",[inquiry,JSON.stringify({option_id:option,offered:true})]);
  await db.query("select crm_mutate('appointment',$1,$2::jsonb)",[inquiry,JSON.stringify({option_id:option,scheduled_at:'2027-01-01T04:30:00Z',status:'completed'})]);
  await command(inquiry,{filters:{...filters,property_type:'House'},selected_property_ids:[]});
  equal((await rows('select count(*)::int n from crm_options where case_id=$1',[inquiry]))[0].n,2);
  equal((await rows('select count(*)::int n from crm_appointments where case_id=$1',[inquiry]))[0].n,1);
  equal((await rows('select match_percent from crm_options where case_id=$1 and property_id=$2',[inquiry,p1]))[0].match_percent,null);
  await command(inquiry,{filters:{...filters,property_type:'House'},selected_property_ids:[p3]});
  equal((await rows('select count(*)::int n from crm_options where case_id=$1',[inquiry]))[0].n,3);
  equal((await rows('select count(*)::int n from audit_log'))[0].n,1);
  await db.query("select crm_mutate('close',$1,$2::jsonb)",[inquiry,JSON.stringify({stage:'closed_won',reason:'Done'})]);
  await rejects(()=>command(inquiry,{filters,selected_property_ids:[p1]}),/Reopen/);
  // Legacy clients that omit the optional selection retain their old RPC contract.
  const legacy=(await rows("select crm_mutate('create',null,$1::jsonb) id",[JSON.stringify({customer_name:'Legacy',phone:'0772222222'})]))[0].id;
  await command(legacy,{filters});
  equal((await rows('select count(*)::int n from crm_options where case_id=$1',[legacy]))[0].n,2);
  await db.exec('set role authenticated');
  await db.query("select set_config('test.actor_id',$1,false)",[staff]);
  await rejects(()=>command(legacy,{filters,selected_property_ids:[p1]}),/Only Admin/);
  await db.exec('reset role; set role anon');
  await rejects(()=>command(legacy,{filters,selected_property_ids:[p1]}),/permission denied/);
  console.log('CRM selection integration passed: '+checks+' checks (only selected matches, deduplication, existing options/history, fresh scores, invalid/stale selections, rollback and Admin access).');
}catch(error){console.error(error.message);if(error.where)console.error(error.where);process.exitCode=1;}finally{await db.close();}
