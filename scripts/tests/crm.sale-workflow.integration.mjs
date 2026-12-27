/** Real PostgreSQL workflow/authorization tests. Synthetic data only; no live services. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
const {PGlite}=await import(process.argv[2]?pathToFileURL(process.argv[2]).href:'@electric-sql/pglite');
const db=new PGlite();let checks=0,phoneSequence=0;
const admin=randomUUID(),staff=randomUUID(),social=randomUUID(),inactive=randomUUID(),property=randomUUID();
const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
const equal=(actual,expected)=>{assert.deepEqual(actual,expected);checks++;};
const rejects=async(fn,pattern)=>{await assert.rejects(fn,pattern);checks++;};
const contact=async(action,id=null,data={})=>(await rows('select crm_contact_mutate($1,$2,$3::jsonb) data',[action,id,JSON.stringify(data)]))[0].data;
const command=async(action,id,data={})=>(await rows('select crm_mutate($1,$2,$3::jsonb) id',[action,id,JSON.stringify(data)]))[0].id;
const record=async(id)=>(await rows('select * from crm_cases where id=$1',[id]))[0];
const past='2026-01-01T04:00:00Z';
const call=async(type='direct')=>contact('record_call',null,{call_type:type,customer_name:type==='agent'?'Example Agent':'Example Client',phone:'077123'+String(++phoneSequence).padStart(4,'0'),ref_no:'C7-101',contact_source:'Website',called_at:past,direction:'incoming',call_status:'completed',call_notes:'Three bedrooms, Colombo. Original notes.'});
const book=async(id,extra={})=>contact('book_appointment',id,{ref_no:'C7-101',scheduled_at:past,member_id:staff,notes:'Viewing notes',...extra});
const appointment=async(caseId)=>(await rows('select * from crm_appointments where case_id=$1',[caseId]))[0];
const complete=async(caseId)=>{const a=await appointment(caseId);await command('appointment',caseId,{id:a.id,option_id:a.option_id,scheduled_at:past,status:'completed',member_id:staff,notes:'Viewed the property',feedback:'Interested'});return a.id;};
const offer=async(caseId,appointmentId,extra={})=>command('offer',caseId,{appointment_id:appointmentId,currency:'LKR',buyer_offer:10000000,seller_expected:12000000,settled_amount:11000000,...extra});
const accept=async(caseId,extra={})=>command('accept_offer',caseId,{settled_amount:11000000,advance_amount:1000000,advance_paid_at:past,...extra});
try{
 const fixture=await fs.readFile(new URL('./crm.integration.mjs',import.meta.url),'utf8');
 await db.exec(fixture.match(/await db\.exec\(`([\s\S]*?)`\);/)[1]);
 await db.exec('create role service_role;grant select on public.audit_log to authenticated;');
 await rows("insert into profiles(id,display_name,role,active) values($1,'Admin','Admin',true),($2,'Staff Member','User',true),($3,'Social Manager','Social Media Manager',true),($4,'Inactive','User',false)",[admin,staff,social,inactive]);
 await rows("insert into properties(id,ref_no,property_type,opportunity_type,city,price_total,bedrooms,bathrooms) values($1,'C7-101','Apartment','Sell','Colombo 02',11000000,3,2)",[property]);
 for(const file of ['0064_admin_crm','0065_crm_contact_source','0066_crm_inquiry_status','0067_crm_inquiry_lost_status','0068_crm_inquiry_priority','0069_crm_calendar_calls','0070_crm_clients_and_calls','0071_crm_selected_property_options','0072_crm_audit_fixes','0083_crm_workspace_dashboard']) await db.exec(await fs.readFile(new URL('../../supabase/migrations/'+file+'.sql',import.meta.url),'utf8'));
 await rows("select set_config('test.actor_id',$1,false)",[admin]);
 const legacy=await contact('record_call',null,{customer_name:'Legacy Contact',phone:'0770000000',call_notes:'Keep historical call'});
 const legacyCase=(await contact('convert_call',legacy.id,{title:'Legacy inquiry'})).case_id;
 await db.exec(await fs.readFile(new URL('../../supabase/migrations/0084_crm_call_to_sale_workflow.sql',import.meta.url),'utf8'));
 equal((await rows('select notes,call_type from crm_calls where id=$1',[legacy.id]))[0],{notes:'Keep historical call',call_type:'direct'});
 equal((await record(legacyCase)).stage,'inquiry');
 // Exercise RPCs as the real authenticated role, including SECURITY DEFINER / RLS.
 await db.exec('set role authenticated;');
 for(const type of ['direct','agent']){
  const saved=await call(type);
  const original=(await rows('select * from crm_calls where id=$1',[saved.id]))[0];
  equal(original.call_type,type);equal(original.case_id,null);equal(original.property_ref,'C7-101');equal(original.contact_source,'Website');equal(original.direction,'incoming');equal(original.notes,'Three bedrooms, Colombo. Original notes.');equal(original.called_at.toISOString(),past.replace('Z','.000Z'));
  equal((await rows('select call_type from crm_clients where id=$1',[saved.client_id]))[0].call_type,type);
  equal((await rows("select details->'after'->>'call_type' kind from crm_client_events where call_id=$1 and action='Call recorded'",[saved.id]))[0].kind,type);
  await rejects(()=>book(saved.id,{member_id:social}),/active staff/);
  await rejects(()=>book(saved.id,{member_id:inactive}),/active staff/);
  await rejects(()=>book(saved.id,{member_id:''}),/active staff/);
  await rejects(()=>book(saved.id,{ref_no:'C7-999'}),/valid property/);
  await rejects(()=>book(saved.id,{expected_updated_at:'2020-01-01T00:00:00Z'}),/changed/);
  equal((await rows('select case_id from crm_calls where id=$1',[saved.id]))[0].case_id,null,'Failed direct booking is atomic');
  const booked=await book(saved.id);const caseId=booked.case_id;
  equal((await record(caseId)).origin,'direct_appointment');equal((await record(caseId)).stage,'appointments');equal((await record(caseId)).call_type,type);
  const a=await appointment(caseId);equal(a.member_id,staff);equal(a.member_name,'Staff Member');equal(a.notes,'Viewing notes');equal(a.scheduled_at.toISOString(),past.replace('Z','.000Z'));
  equal((await rows('select case_id,notes from crm_calls where id=$1',[saved.id]))[0],{case_id:caseId,notes:original.notes});
  await rejects(()=>book(saved.id),/already has a process/);
  await rejects(()=>command('close',caseId,{stage:'closed_won',reason:'Shortcut'}),/Legal section/);
  await rejects(()=>command('inquiry_status',caseId,{inquiry_status:'Closed',stage:'closed_won',reason:'Shortcut'}),/Legal section/);
  await rejects(()=>command('mark_won',caseId,{reason:'Shortcut'}),/accepted offer and advance/);
  await rejects(()=>offer(caseId,a.id),/completed appointment/);
  await rejects(()=>command('appointment',caseId,{id:a.id,option_id:a.option_id,scheduled_at:past,status:'completed'}),/active staff/);
  await complete(caseId);
  equal((await rows("select count(*)::int n from audit_log where action='crm_appointment' and details->>'appointment_id'=$1",[a.id]))[0].n,2);
  await rejects(()=>offer(caseId,a.id,{buyer_offer:0}),/positive/);
  await rejects(()=>offer(caseId,a.id,{buyer_offer:'NaN'}),/positive/);
  await rejects(()=>offer(caseId,a.id,{currency:'BAD'}),/LKR or USD/);
  await rejects(()=>offer(legacyCase,a.id),/completed appointment/);
  await offer(caseId,a.id);equal((await record(caseId)).stage,'offer');
  await offer(caseId,a.id,{buyer_offer:10500000});
  equal(Number((await rows('select buyer_offer from crm_deals where case_id=$1',[caseId]))[0].buyer_offer),10500000);
  await rejects(()=>command('promote',caseId),/active offer/);
  await rejects(()=>accept(caseId,{advance_amount:12000000}),/advance cannot exceed/);
  await rejects(()=>accept(caseId,{advance_paid_at:'2099-01-01T00:00:00Z'}),/date and time/);
  await accept(caseId);equal((await record(caseId)).stage,'legal');
  await rejects(()=>offer(caseId,a.id),/already accepted/);
  await rejects(()=>accept(caseId),/Save an offer/);
  await rejects(()=>command('appointment',caseId,{id:a.id,option_id:a.option_id,scheduled_at:past,status:'cancelled',member_id:staff}),/must remain completed/);
  await command('legal_note',caseId,{note:'Deed sent for legal review'});
  await command('legal_note',caseId,{note:'Title review completed'});
  const notes=await rows('select note,actor_name from crm_legal_notes where case_id=$1 order by created_at,id',[caseId]);
  equal(notes.length,2);equal(notes.every(n=>n.actor_name==='Admin'),true);equal(new Set(notes.map(n=>n.note)).size,2);
  await rejects(()=>rows("update crm_legal_notes set note='overwrite' where case_id=$1",[caseId]),/permission denied/);
  await rejects(()=>rows('delete from crm_legal_notes where case_id=$1',[caseId]),/permission denied/);
  await rejects(()=>rows('delete from crm_deals where case_id=$1',[caseId]),/permission denied/);
  await rejects(()=>command('legal_note',caseId,{note:' '}),/legal note/);
  await rejects(()=>command('legal_note',caseId,{note:'Stale note',expected_updated_at:'2020-01-01T00:00:00Z'}),/changed/);
  await command('call',caseId,{direction:'outgoing',call_status:'scheduled',called_at:'2099-01-01T00:00:00Z',notes:'Final follow-up'});
  await rejects(()=>command('mark_won',caseId,{reason:'Still has work'}),/outstanding/);
  const outstanding=(await rows("select id from crm_calls where case_id=$1 and status='scheduled'",[caseId]))[0].id;
  await command('call_update',caseId,{call_id:outstanding,call_status:'cancelled'});
  await rejects(()=>command('mark_won',caseId,{reason:''}),/completion notes/);
  await command('mark_won',caseId,{reason:'Transfer and sale completed'});
  equal((await record(caseId)).stage,'closed_won');equal((await record(caseId)).inquiry_status,'Closed');
  await rejects(()=>command('legal_note',caseId,{note:'Late edit'}),/Reopen/);
  await command('reopen',caseId);equal((await record(caseId)).stage,'legal');
  await command('inquiry_status',caseId,{inquiry_status:'Lost',reason:'Agreement cancelled'});equal((await record(caseId)).stage,'closed_lost');equal((await record(caseId)).inquiry_status,'Lost');
  await command('inquiry_status',caseId,{inquiry_status:'Active'});equal((await record(caseId)).stage,'legal');
  equal((await rows('select count(*)::int n from crm_legal_notes where case_id=$1',[caseId]))[0].n,2);
  // Same contact supports several calls and inquiries, with the correct contact type inherited.
  const followUp=await contact('record_call',saved.client_id,{call_status:'completed',direction:'outgoing',call_notes:'Another requirement'});
  const inquiry=(await contact('convert_call',followUp.id,{title:'Second requirement'})).case_id;
  equal((await record(inquiry)).call_type,type);equal((await record(inquiry)).client_id,saved.client_id);
  await rejects(()=>contact('record_call',saved.client_id,{call_type:type==='agent'?'direct':'agent'}),/must match/);
 }
 // A direct viewing can switch to the existing inquiry/matching process without losing its history.
 const unsuitable=await call();const direct=(await book(unsuitable.id)).case_id;
 await command('promote',direct);equal((await record(direct)).origin,'inquiry');equal((await record(direct)).stage,'inquiry');equal((await rows('select count(*)::int n from crm_appointments where case_id=$1',[direct]))[0].n,1);
 const a=await appointment(direct);await complete(direct);await offer(direct,a.id);
 await command('inquiry_status',direct,{inquiry_status:'Lost',reason:'Price not agreed'});equal((await record(direct)).inquiry_status,'Lost');
 await command('reopen',direct);equal((await record(direct)).stage,'offer');
 const scheduled=await contact('record_call',null,{customer_name:'Planned Client',phone:'0771234568',call_status:'scheduled',called_at:'2099-01-01T00:00:00Z'});
 await rejects(()=>book(scheduled.id),/Complete the call/);
 // No public access to wrappers, confidential deals or legal notes for other roles.
 for(const actor of [staff,social,inactive]){
  await rows("select set_config('test.actor_id',$1,false)",[actor]);
  equal((await rows('select * from crm_deals')).length,0);equal((await rows('select * from crm_legal_notes')).length,0);
  await rejects(()=>call(),/Only Admin/);await rejects(()=>command('offer',direct,{appointment_id:a.id}),/Only Admin/);
 }
 for(const fn of ['crm_contact_mutate_v0083','crm_mutate_v0083']) await rejects(()=>rows(`select ${fn}('reopen',null,'{}')`),/permission denied/);
 await db.exec('reset role;set role anon;');await rejects(()=>rows('select * from crm_legal_notes'),/permission denied/);
 console.log(`CRM call-to-sale database passed: ${checks} checks.`);
}catch(error){console.error(error.message);console.error(error.stack);process.exitCode=1;}finally{await db.close();}
