/** Separate approver/completer identity, legacy evidence, reopening and task attribution. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
const {PGlite}=await import(process.argv[2]?pathToFileURL(process.argv[2]).href:'@electric-sql/pglite');
const db=new PGlite();let checks=0;
const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
const equal=(a,b)=>{assert.deepEqual(a,b);checks++;};
const admin='11111111-1111-4111-8111-111111111111',owner='22222222-2222-4222-8222-222222222222',social='44444444-4444-4444-8444-444444444444',property='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const actor=async(id)=>{await db.exec('reset role;set role authenticated');await rows("select set_config('test.actor_id',$1,false)",[id]);};
const item=async(id)=>(await rows('select * from social_media_queue where id=$1',[id]))[0];
async function queue(ref,{done=false,action='Republish'}={}){
 await db.exec("reset role;select set_config('test.actor_id','',false)");
 const event=randomUUID(),id=randomUUID();
 await rows("insert into property_status_events(id,property_id,ref_no,actor_id,actor_name,action,occurred_at) values($1,$2,$3,$4,'Owner',$5,'2026-12-01')",[event,property,ref,owner,action]);
 await rows("insert into social_media_queue(id,property_id,ref_no,approved_action,source_request_id,approved_at,approved_by,completed_at,requested_platforms,platform_dates,updated_at) values($1,$2,$3,$4,$5,'2026-12-02','Approver',$6,array['Facebook'],'{\"Facebook\":{\"by\":\"Platform Ticker\"}}','2026-12-03')",[id,property,ref,action,event,done?'2026-12-03':null]);
 return {id,event};
}
try{
 const fixture=await fs.readFile(new URL('./request-tasks.integration.mjs',import.meta.url),'utf8');
 await db.exec(fixture.match(/await db\.exec\(`([\s\S]*?)`\);/)[1]);
 await rows("insert into profiles(id,display_name,role) values($1,'Approver','Admin'),($2,'Owner','User'),($3,'Queue Operator','Social Media Manager')",[admin,owner,social]);
 await rows("insert into properties values($1,$2,'Owner')",[property,owner]);
 for(const file of ['0074_declined_request_notifications','0075_change_request_tasks','0079_direct_drop_closed_social_queue'])await db.exec(await fs.readFile(new URL('../../supabase/migrations/'+file+'.sql',import.meta.url),'utf8'));
 await db.exec(`alter table social_media_queue add column comment text;
   create function set_updated_at() returns trigger language plpgsql as $$begin new.updated_at=now();return new;end;$$;
   create trigger social_media_queue_set_updated_at before update on social_media_queue for each row execute function set_updated_at();`);
 const hardening=await fs.readFile(new URL('../../supabase/migrations/0042_rls_hardening.sql',import.meta.url),'utf8');
 await db.exec(hardening.slice(hardening.indexOf('create or replace function public.smq_guard_operator_update()'),hardening.indexOf('-- ---------------------------------------------------------------------------',hardening.indexOf('create or replace function public.smq_guard_operator_update()'))));
 const known=await queue('C7-KNOWN',{done:true}),unknown=await queue('C7-UNKNOWN',{done:true}),ambiguous=await queue('C7-AMBIGUOUS',{done:true}),reused=await queue('C7-REUSED',{done:true});
 for(const [record,name,time] of [[known,'Recorded Publisher','2026-12-03T00:00:01Z'],[ambiguous,'First','2026-12-03T00:00:01Z'],[ambiguous,'Second','2026-12-03T00:00:02Z'],[reused,'Old Publisher','2026-12-02']]){
  const q=await item(record.id);await rows("insert into audit_log(category,action,subject_id,subject_label,actor_name,occurred_at) values('queue','publish',$1,$2,$3,$4)",[q.id,q.ref_no,name,time]);
 }
 const updated=(await item(known.id)).updated_at;
 await db.exec(await fs.readFile(new URL('../../supabase/migrations/0081_social_queue_completion_attribution.sql',import.meta.url),'utf8'));
 equal((await item(known.id)).completed_by,'Recorded Publisher');equal((await item(known.id)).approved_by,'Approver');equal((await item(known.id)).updated_at,updated);
 for(const record of [unknown,ambiguous,reused])equal((await item(record.id)).completed_by,null);
 equal((await rows('select updated_by_name from change_request_tasks where request_event_id=$1',[known.event]))[0].updated_by_name,'Recorded Publisher');
 equal((await rows('select updated_by_name from change_request_tasks where request_event_id=$1',[unknown.event]))[0].updated_by_name,null);
 const current=await queue('C7-CURRENT');
 await actor(social);
 await rows("update social_media_queue set completed_at=now(),completed_by='Forged Approver' where id=$1",[current.id]);
 equal((await item(current.id)).completed_by,'Queue Operator');equal((await item(current.id)).approved_by,'Approver');
 await actor(admin);
 equal((await rows('select updated_by_name,status from change_request_tasks where request_event_id=$1',[current.event]))[0],{updated_by_name:'Queue Operator',status:'completed'});
 await actor(social);
 await rows("update social_media_queue set completed_by='Forged' where id=$1",[current.id]);equal((await item(current.id)).completed_by,'Queue Operator');
 await rows('update social_media_queue set completed_at=null where id=$1',[current.id]);equal((await item(current.id)).completed_by,null);equal((await item(current.id)).approved_by,'Approver');
 await actor(admin);await rows('update social_media_queue set completed_at=now() where id=$1',[current.id]);equal((await item(current.id)).completed_by,'Approver');
 await actor(social);await assert.rejects(()=>rows("update social_media_queue set approved_by='Imposter' where id=$1",[current.id]),/Only Admin/);checks++;
 // A new request reusing the same queue row must not retain the previous publisher.
 await actor(admin);await rows("update social_media_queue set completed_at=null,platform_dates='{}',approved_at=null,approved_by=null where id=$1",[current.id]);
 equal((await item(current.id)).completed_by,null);equal((await item(current.id)).approved_by,null);
 const removal=await queue('C7-REMOVAL',{action:'Closed'});
 await actor(social);await rows('update social_media_queue set completed_at=now() where id=$1',[removal.id]);equal((await item(removal.id)).completed_by,'Queue Operator');
 console.log(`Social queue attribution database passed: ${checks} checks.`);
}catch(error){console.error(error.message);process.exitCode=1;}finally{await db.close();}
