/** PostgreSQL task lifecycle, immutable request identity, backfill and role isolation. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
const { PGlite } = await import(process.argv[2] ? pathToFileURL(process.argv[2]).href : '@electric-sql/pglite');
const db = new PGlite(); let checks = 0, sequence = 0;
const admin='11111111-1111-4111-8111-111111111111',owner='22222222-2222-4222-8222-222222222222',other='33333333-3333-4333-8333-333333333333',social='44444444-4444-4444-8444-444444444444';
const property='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
const actor=async(role,user)=>{await db.exec('reset role;set role '+role);await rows("select set_config('test.actor_id',$1,false)",[user??'']);};
const equal=(a,b)=>{assert.deepEqual(a,b);checks++;};
const rejects=async(fn,pattern)=>{await assert.rejects(fn,pattern);checks++;};
const timestamp=()=>new Date(Date.UTC(2026,11,23,0,++sequence)).toISOString();
async function event(action='Republish',user=owner,ref='C7-100'){
  await actor('service_role',null);const id=randomUUID();
  await rows("insert into property_status_events(id,property_id,ref_no,actor_id,actor_name,action,comment,requested_platforms,occurred_at) values($1,$2,$3,$4,'Requester',$5,'Please update this listing',array['Facebook','Instagram'],$6)",[id,property,ref,user,action,timestamp()]);return id;
}
async function queue(eventId,action='Republish',ref='C7-100',approved=false){
  await actor('service_role',null);
  return (await rows(`insert into social_media_queue(id,property_id,ref_no,approved_action,source_request_id,approved_at,requested_platforms,platform_dates,updated_at)
    values($1,$2,$3,$4,$5,$6,array['Facebook','Instagram'],'{}',$7)
    on conflict(ref_no) do update set approved_action=excluded.approved_action,source_request_id=excluded.source_request_id,
    approved_at=excluded.approved_at,requested_platforms=excluded.requested_platforms,platform_dates='{}',completed_at=null,updated_at=excluded.updated_at
    returning id,updated_at`,[randomUUID(),property,ref,action,eventId,approved?timestamp():null,timestamp()]))[0];
}
const task=async(id)=>(await rows('select * from change_request_tasks where request_event_id=$1',[id]))[0];
try{
  await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema auth;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.actor_id',true),'')::uuid$$;
    create table profiles(id uuid primary key,display_name text unique,role text,active boolean default true);
    create table properties(id uuid primary key,created_by uuid,created_by_name text);
    create type activity_action as enum('Publish','New Ad Published','Republish','Data Change','Drop','Lost','Hold','Closed','Obsolete','Do Not Publish');
    create table property_status_events(id uuid primary key default gen_random_uuid(),property_id uuid,ref_no text,actor_id uuid,actor_name text,action activity_action,comment text,requested_platforms text[] default '{}',occurred_at timestamptz default now(),resolved_at timestamptz,resolved_by text,resolution_note text,archived_at timestamptz);
    create table social_media_queue(id uuid primary key,property_id uuid,ref_no text unique,approved_action text,approved_at timestamptz,approved_by text,completed_at timestamptz,requested_platforms text[] default '{}',platform_dates jsonb default '{}',created_at timestamptz default '2026-12-23T00:00:00Z',updated_at timestamptz default now());
    create table audit_log(id uuid default gen_random_uuid(),occurred_at timestamptz default now(),category text,action text,actor_id uuid,actor_name text,actor_kind text,subject_type text,subject_id text,subject_label text,summary text,details jsonb);
    create function is_admin() returns boolean language sql stable security definer as $$select exists(select 1 from profiles where id=auth.uid() and role='Admin' and active)$$;
    create function is_staff() returns boolean language sql stable security definer as $$select exists(select 1 from profiles where id=auth.uid() and active)$$;
    create function current_display_name() returns text language sql stable security definer as $$select display_name from profiles where id=auth.uid() and active$$;
    grant usage on schema public,auth to anon,authenticated,service_role;
    grant all on all tables in schema public to service_role;
    grant select,update on social_media_queue to authenticated;
    alter default privileges in schema public grant all on tables to anon,authenticated;
    alter default privileges in schema public grant execute on functions to anon,authenticated;`);
  await rows("insert into profiles(id,display_name,role) values($1,'Admin','Admin'),($2,'Owner','User'),($3,'Other','User'),($4,'Social','Social Media Manager')",[admin,owner,other,social]);
  await rows("insert into properties values($1,$2,'Owner')",[property,owner]);
  await db.exec(await fs.readFile(new URL('../../supabase/migrations/0074_declined_request_notifications.sql',import.meta.url),'utf8'));
  // Historical data: a completed republish, a declined request and a resolved data change.
  const historical=randomUUID(),declined=randomUUID(),resolved=randomUUID();
  await rows("insert into property_status_events(id,property_id,ref_no,actor_id,action,occurred_at) values($1,$2,'C7-OLD',$3,'Republish','2026-12-01'),($4,$2,'C7-DECLINED',$3,'Republish','2026-12-02'),($5,$2,'C7-DATA',$3,'Data Change','2026-12-02')",[historical,property,owner,declined,resolved]);
  await rows("update property_status_events set resolved_at='2026-12-03',resolution_note='Details corrected' where id=$1",[resolved]);
  await rows("insert into audit_log(category,action,subject_label,details,occurred_at) values('queue','publish','C7-OLD','{\"queue_action\":\"Republish\"}','2026-12-02')");
  await rows("insert into declined_requests(recipient_id,queue_id,ref_no,request_action,reason,declined_by_name,occurred_at) values($1,gen_random_uuid(),'C7-DECLINED','Republish','Wrong details','Admin','2026-12-03')",[owner]);
  await db.exec(await fs.readFile(new URL('../../supabase/migrations/0075_change_request_tasks.sql',import.meta.url),'utf8'));
  equal((await task(historical)).status,'completed');equal((await task(declined)).status,'declined');equal((await task(resolved)).status,'completed');
  const first=await event();let q=await queue(first);
  equal((await task(first)).status,'pending');equal((await task(first)).queue_request_id,first);
  await actor('authenticated',admin);
  await rows("update social_media_queue set approved_at=$1,approved_by='Admin' where id=$2",[timestamp(),q.id]);
  await actor('service_role',null);equal((await task(first)).status,'in_progress');
  await rows("update social_media_queue set platform_dates='{\"Facebook\":{}}' where id=$1",[q.id]);
  equal((await task(first)).platforms_done,['Facebook']);equal((await task(first)).status,'in_progress');
  // A repeated request gets its own task; the replaced task never completes with the new one.
  const second=await event();q=await queue(second);
  equal((await task(first)).status,'superseded');equal((await task(second)).status,'pending');
  await rows("update social_media_queue set approved_at=$1,platform_dates='{\"Facebook\":{},\"Instagram\":{}}' where id=$2",[timestamp(),q.id]);
  equal((await task(second)).status,'in_progress','All ticks do not mean Mark Done has happened');
  await rows('update social_media_queue set completed_at=$1 where id=$2',[timestamp(),q.id]);
  equal((await task(second)).status,'completed');equal((await task(first)).status,'superseded');
  await rows('update social_media_queue set completed_at=null where id=$1',[q.id]);
  equal((await task(second)).status,'in_progress');equal((await task(first)).status,'superseded');
  // A data change can be started explicitly, then completed without social work.
  const data=await event('Data Change',other,'C7-LOCAL');
  await actor('authenticated',owner);await rejects(()=>rows('select start_change_request_task($1)',[data]),/Only Admin/);
  await actor('authenticated',admin);await rows('select start_change_request_task($1)',[data]);
  await actor('service_role',null);equal((await task(data)).status,'in_progress');equal((await task(data)).started_by_name,'Admin');
  await rows("update property_status_events set resolved_at=$1,resolved_by='Admin',resolution_note='Fixed locally' where id=$2",[timestamp(),data]);
  equal((await task(data)).status,'completed');
  // When the same data change is sent to social media, it stays in progress until the queue completes.
  const dataSocial=await event('Data Change',other,'C7-SOCIAL');
  await rows("update property_status_events set resolved_at=$1,resolved_by='Admin' where id=$2",[timestamp(),dataSocial]);
  const dataQueue=await queue(dataSocial,'Data Change','C7-SOCIAL',true);
  equal((await task(dataSocial)).status,'in_progress');
  await rows('update social_media_queue set completed_at=$1 where id=$2',[timestamp(),dataQueue.id]);
  equal((await task(dataSocial)).status,'completed');
  // Data changes that share existing republish work are completed together.
  const shared=await event('Data Change',other);
  await rows("update property_status_events set resolved_at=$1,resolved_by='Admin' where id=$2",[timestamp(),shared]);
  equal((await task(shared)).status,'in_progress');equal((await task(shared)).queue_id,q.id);
  await rows('update social_media_queue set completed_at=$1 where id=$2',[timestamp(),q.id]);
  equal((await task(shared)).status,'completed');
  // A source from another property cannot be linked; workers cannot relink sources.
  const wrong=await event('Republish',other,'C7-OTHER');
  await rejects(()=>rows('update social_media_queue set source_request_id=$1 where id=$2',[wrong,q.id]),/does not belong/);
  const third=await event();await actor('authenticated',social);
  await rejects(()=>rows('update social_media_queue set source_request_id=$1 where id=$2',[third,q.id]),/Only Admin/);
  // Declining atomically updates the linked task, dashboard notification and history.
  const declineEvent=await event('Republish',other,'C7-TO-DECLINE');const declineQueue=await queue(declineEvent,'Republish','C7-TO-DECLINE');
  await actor('authenticated',admin);
  await rows('select decline_social_queue_request($1,$2,$3,$4)',[declineQueue.id,'pending',declineQueue.updated_at,'Needs correction']);
  await actor('service_role',null);equal((await task(declineEvent)).status,'declined');equal((await task(declineEvent)).status_note,'Needs correction');
  equal((await rows('select recipient_id from declined_requests where queue_id=$1',[declineQueue.id]))[0].recipient_id,other);
  // Rollback of a data-change resolution restores its pending task as well.
  await rows('update property_status_events set resolved_at=null,resolved_by=null where id=$1',[data]);
  equal((await task(data)).status,'pending');
  // Requesters can read only their own history, and cannot forge progress.
  await actor('authenticated',owner);assert.ok((await rows('select * from change_request_tasks')).every(t=>t.requester_id===owner));checks++;
  await rejects(()=>rows("update change_request_tasks set status='completed'"),/permission denied/);
  await rejects(()=>rows('delete from change_request_tasks'),/permission denied/);
  await actor('authenticated',other);equal((await task(first)),undefined);assert.ok((await rows('select * from change_request_tasks')).every(t=>t.requester_id===other));checks++;
  await actor('anon',null);await rejects(()=>rows('select * from change_request_tasks'),/permission denied/);await rejects(()=>rows('select start_change_request_task($1)',[data]),/permission denied/);
  await actor('service_role',null);await rows('update profiles set active=false where id=$1',[owner]);
  await actor('authenticated',owner);equal((await rows('select * from change_request_tasks')).length,0);
  console.log(`Request tasks integration passed: ${checks} checks (backfill, exact requests, approval, posting, completion, reopening, replacement, data changes, declines and private access).`);
}finally{await db.close();}
