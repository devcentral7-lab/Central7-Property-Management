/** PostgreSQL direct routing, backlog migration, task progress, and operator guards. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
const {PGlite}=await import(process.argv[2]?pathToFileURL(process.argv[2]).href:'@electric-sql/pglite');
const db=new PGlite();let checks=0;
const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
const equal=(actual,expected)=>{assert.deepEqual(actual,expected);checks++;};
const admin='11111111-1111-4111-8111-111111111111',owner='22222222-2222-4222-8222-222222222222',social='44444444-4444-4444-8444-444444444444';
const property='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const actor=async(role,user=null)=>{await db.exec('reset role;set role '+role);await rows("select set_config('test.actor_id',$1,false)",[user??'']);};
async function request(action,ref){
 const id=randomUUID();await rows("insert into property_status_events(id,property_id,ref_no,actor_id,actor_name,action,requested_platforms) values($1,$2,$3,$4,'Owner',$5,array['Facebook','Instagram'])",[id,property,ref,owner,action]);return id;
}
async function queue(action,ref,event,approved=false,done=false){
 const id=randomUUID();await rows("insert into social_media_queue(id,property_id,ref_no,approved_action,source_request_id,requested_platforms,approved_at,approved_by,completed_at) values($1,$2,$3,$4,$5,array['Facebook','Instagram'],$6,$7,$8)",[id,property,ref,action,event,approved?'2026-12-01':null,approved?'Admin':null,done?'2026-12-02':null]);return id;
}
const item=async(id)=>(await rows('select * from social_media_queue where id=$1',[id]))[0];
const task=async(id)=>(await rows('select * from change_request_tasks where request_event_id=$1',[id]))[0];
try{
 const fixture=await fs.readFile(new URL('./request-tasks.integration.mjs',import.meta.url),'utf8');
 await db.exec(fixture.match(/await db\.exec\(`([\s\S]*?)`\);/)[1]);
 await rows("insert into profiles(id,display_name,role) values($1,'Admin','Admin'),($2,'Owner','User'),($3,'Social','Social Media Manager')",[admin,owner,social]);
 await rows("insert into properties values($1,$2,'Owner')",[property,owner]);
 for(const file of ['0074_declined_request_notifications','0075_change_request_tasks'])await db.exec(await fs.readFile(new URL('../../supabase/migrations/'+file+'.sql',import.meta.url),'utf8'));
 await db.exec('alter table social_media_queue add column comment text;');
 const hardening=await fs.readFile(new URL('../../supabase/migrations/0042_rls_hardening.sql',import.meta.url),'utf8');
 await db.exec(hardening.slice(hardening.indexOf('create or replace function public.smq_guard_operator_update()'),hardening.indexOf('-- ---------------------------------------------------------------------------',hardening.indexOf('create or replace function public.smq_guard_operator_update()'))));
 await db.exec("alter table social_media_queue enable row level security;create policy read_queue on social_media_queue for select to authenticated using(is_staff());create policy work_queue on social_media_queue for update to authenticated using(is_admin() or (current_display_name()='Social' and approved_at is not null)) with check(is_admin() or (current_display_name()='Social' and approved_at is not null));");
 await actor('service_role');
 const oldDrop=await request('Drop','C7-DROP'),oldClosed=await request('Closed','C7-CLOSED');
 const dropQueue=await queue('Drop','C7-DROP',oldDrop),closedQueue=await queue('Closed','C7-CLOSED',oldClosed);
 await rows("update social_media_queue set platform_dates='{\"Facebook\":{}}' where id=$1",[closedQueue]);
 const others=[];for(const action of ['Publish','Republish','Lost','Hold','Data Change']){const event=await request(action,'C7-'+action);others.push(await queue(action,'C7-'+action,event));}
 const complete=await queue('Closed','C7-DONE',await request('Closed','C7-DONE'),true,true);
 const sql=await fs.readFile(new URL('../../supabase/migrations/0079_direct_drop_closed_social_queue.sql',import.meta.url),'utf8');
 await db.exec("reset role;select set_config('test.actor_id','',false);");
 await db.exec(sql);
 await actor('service_role');
 for(const id of [dropQueue,closedQueue]){const row=await item(id);assert.ok(row.approved_at);checks++;equal(row.approved_by,'System (automatic routing)');equal(row.completed_at,null);}
 equal((await task(oldDrop)).status,'in_progress');equal((await task(oldDrop)).status_note,'Sent directly to social media; waiting for platform updates');
 equal((await task(oldClosed)).platforms_done,['Facebook']);equal((await task(oldClosed)).status_note,'1 of 2 platforms completed');
 for(const id of others)equal((await item(id)).approved_at,null);
 equal((await item(complete)).approved_by,'Admin');
 equal(Number((await rows("select count(*) n from audit_log where action='auto_queue'"))[0].n),2);
 // Upgrade the current attribution rules before extending direct routing to Lost.
 await db.exec("reset role;select set_config('test.actor_id','',false);create function set_updated_at() returns trigger language plpgsql as $$begin new.updated_at=now();return new;end;$$;create trigger social_media_queue_set_updated_at before update on social_media_queue for each row execute function set_updated_at();");
 await db.exec(await fs.readFile(new URL('../../supabase/migrations/0081_social_queue_completion_attribution.sql',import.meta.url),'utf8'));
 await actor('service_role');
 const lostQueue=others[2],lostEvent=(await item(lostQueue)).source_request_id;
 await rows("update social_media_queue set platform_dates='{\"Facebook\":{}}' where id=$1",[lostQueue]);
 const approvedLost=await queue('Lost','C7-APPROVED-LOST',await request('Lost','C7-APPROVED-LOST'),true);
 const doneLost=await queue('Lost','C7-DONE-LOST',await request('Lost','C7-DONE-LOST'),true,true);
 const beforeDone=await item(doneLost);
 const emptyLost=await queue('Lost','C7-EMPTY-LOST',await request('Lost','C7-EMPTY-LOST'));
 await rows("update social_media_queue set requested_platforms='{}' where id=$1",[emptyLost]);
 await db.exec("reset role;select set_config('test.actor_id','',false)");
 const lostSql=await fs.readFile(new URL('../../supabase/migrations/0105_direct_lost_social_queue.sql',import.meta.url),'utf8');
 await db.exec(lostSql);await db.exec(lostSql);await actor('service_role');
 equal((await item(lostQueue)).approved_by,'System (automatic routing)');assert.ok((await item(lostQueue)).approved_at);checks++;
 equal((await item(lostQueue)).source_request_id,lostEvent);equal((await task(lostEvent)).status,'in_progress');equal((await task(lostEvent)).platforms_done,['Facebook']);equal((await task(lostEvent)).status_note,'1 of 2 platforms completed');
 equal((await item(approvedLost)).approved_by,'Admin');equal((await item(doneLost)).completed_at,beforeDone.completed_at);equal((await item(doneLost)).approved_by,'Admin');equal((await item(emptyLost)).approved_at,null);
 for(const id of others.filter(id=>id!==lostQueue))equal((await item(id)).approved_at,null);
 equal(Number((await rows("select count(*) n from audit_log where action='auto_queue' and subject_label='C7-Lost'"))[0].n),1,'Backlog routing is audited exactly once');
 for(const action of ['Drop','Lost','Closed']){
  const ref='C7-NEW-'+action,event=await request(action,ref),id=await queue(action,ref,event);
  equal((await task(event)).status,'in_progress');assert.ok((await item(id)).approved_at);checks++;
  await actor('authenticated',social);
  await rows("update social_media_queue set platform_dates='{\"Facebook\":{},\"Instagram\":{}}' where id=$1",[id]);
  await rows('update social_media_queue set completed_at=now() where id=$1',[id]);
  await actor('service_role');equal((await task(event)).status,'completed');equal((await task(event)).updated_by_name,'Social');equal((await item(id)).completed_by,'Social');
  equal(Number((await rows("select count(*) n from audit_log where action='auto_queue' and subject_label=$1",[ref]))[0].n),1,'Platform updates do not duplicate routing history');
  await rows('update social_media_queue set completed_at=null where id=$1',[id]);equal((await task(event)).status,'in_progress');
 }
 // An old client cannot return these removals to the approval queue.
 for(const id of [dropQueue,lostQueue]){await rows('update social_media_queue set approved_at=null,approved_by=null where id=$1',[id]);assert.ok((await item(id)).approved_at);checks++;}
 const next=await request('Closed','C7-DROP');await rows("update social_media_queue set source_request_id=$1,approved_action='Closed',approved_at=null,approved_by=null,platform_dates='{}' where id=$2",[next,dropQueue]);
 equal((await task(oldDrop)).status,'superseded');equal((await task(next)).status,'in_progress');
 await actor('authenticated',owner);
 // The owner has no UPDATE policy; updating returns no visible rows.
 equal((await rows("update social_media_queue set approved_by='Forged' where id=$1 returning id",[dropQueue])).length,0);
 await actor('authenticated',social);await assert.rejects(()=>rows("update social_media_queue set approved_action='Republish' where id=$1",[dropQueue]),/Only Admin/);checks++;
 await actor('anon');await assert.rejects(()=>rows('select route_drop_closed_social_queue()'),/permission denied/);checks++;
 console.log(`Direct social queue passed: ${checks} checks (backlog, new requests, exact tasks, progress/completion/reopen, no duplicate history, unchanged approvals and operator permissions).`);
}catch(error){console.error(error.message);process.exitCode=1;}finally{await db.close();}
