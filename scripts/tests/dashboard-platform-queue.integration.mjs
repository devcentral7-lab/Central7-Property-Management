/** Real aggregate migration in isolated PostgreSQL; no live business writes. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
const {PGlite}=await import(pathToFileURL(process.argv[2]).href),db=new PGlite();let checks=0;
const admin=randomUUID(),user=randomUUID(),social=randomUUID(),inactive=randomUUID();
const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
const equal=(a,b)=>{assert.deepEqual(a,b);checks++;};
const actor=async(id,role='authenticated')=>{await db.exec('reset role;set role '+role);await rows("select set_config('test.user',$1,false)",[id||'']);};
const overview=async(from='2026-12-01',to='2027-01-01')=>(await rows('select admin_company_overview($1,$2) data',[from,to]))[0].data;
try{
 await db.exec(`create role authenticated;create role anon;create schema auth;
 create table profiles(id uuid primary key,role text,active boolean);
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.user',true),'')::uuid$$;
 create function is_admin() returns boolean language sql stable security definer as $$select exists(select 1 from profiles where id=auth.uid() and active and role='Admin')$$;
 create table properties(created_at timestamptz);
 create table audit_log(category text,action text,occurred_at timestamptz);
 create table property_status_events(action text,occurred_at timestamptz,archived_at timestamptz,resolved_at timestamptz);
 create table social_media_queue(id uuid primary key default gen_random_uuid(),approved_action text,approved_at timestamptz,completed_at timestamptz,requested_platforms text[] not null default '{Facebook}');
 create table ikman_republish_items(status text);
 grant usage on schema public,auth to authenticated,anon;`);
 await rows("insert into profiles values($1,'Admin',true),($2,'User',true),($3,'Social Media Manager',true),($4,'Admin',false)",[admin,user,social,inactive]);
 await db.exec(await fs.readFile(new URL('../../supabase/migrations/0099_dashboard_platform_queue_counts.sql',import.meta.url),'utf8'));
 await db.exec(await fs.readFile(new URL('../../supabase/migrations/0100_dashboard_approval_counts.sql',import.meta.url),'utf8'));
 await actor(admin);const empty=await overview();equal(Object.values(empty).every(value=>value===0),true);equal(Object.keys(empty).length,16);
 await actor(null,'postgres');
 for(const action of ['Publish','New Ad Published','Republish','Data Change','Drop','Lost','Closed','Hold','Do Not Publish']){
  await rows("insert into social_media_queue(approved_action,approved_at) values($1,'2026-12-30')",[action]);
  await rows('insert into social_media_queue(approved_action) values($1)',[action]);
  await rows("insert into social_media_queue(approved_action,approved_at,completed_at) values($1,'2026-12-29','2026-12-30')",[action]);
 }
 await rows("insert into properties values('2026-12-05'),('2025-12-05')");
 await rows("insert into property_status_events(action,occurred_at,archived_at) values('Closed','2026-12-05',null),('Data Change','2026-12-05',null),('Republish','2026-12-05',null),('Drop','2026-12-05',null),('Lost','2026-12-05',null),('Closed','2026-12-06','2026-12-07')");
 await rows("insert into property_status_events values('Data Change','2025-01-01',null,null),('Data Change','2026-12-05','2026-12-06',null),('Data Change','2026-12-05',null,'2026-12-06')");
 await rows("insert into ikman_republish_items values('approved_by_owner'),('approved_by_owner'),('pending_owner'),('approved_by_admin'),('republished'),('declined_by_admin'),('do_not_publish'),('cancelled')");
 await rows("insert into social_media_queue(approved_action,requested_platforms) values('Publish','{}'),('New Ad Published','{}'),('Republish','{}')");
 await rows("insert into audit_log values('queue','publish','2026-12-05'),('queue','publish','2025-12-05'),('queue','platform_done','2026-12-05')");
 await actor(admin);let data=await overview();equal(data.publish_on_social,2);equal(data.republish_on_social,1);equal(data.drop_to_update_social,1);equal(data.lost_to_update_social,1);equal(data.data_change_on_social,1);equal(data.closed_on_social,1);equal(data.publish_pending_approval,2);equal(data.republish_pending_approval,1);equal(data.properties_added,1);equal(data.published_by_social,1);equal(data.closed,1);equal(data.republished,1);equal(data.dropped,1);equal(data.lost,1);
 equal(data.ikman_pending_approval,2);equal(data.data_change_pending_approval,2);
 const old=await overview('2025-01-01','2025-02-01');equal(old.data_change_on_social,1);equal(old.closed_on_social,1);equal(old.publish_on_social,2);equal(old.properties_added,0);
 equal(old.ikman_pending_approval,2);equal(old.data_change_pending_approval,2);
 await actor(null,'postgres');await rows("update social_media_queue set completed_at='2026-12-31' where approved_at is not null and completed_at is null and approved_action in ('Data Change','Closed')");
 await actor(admin);data=await overview();equal(data.data_change_on_social,0);equal(data.closed_on_social,0);equal(data.publish_on_social,2);equal(data.closed,1);
 // Completing a social task alone does not resolve its separate admin request.
 equal(data.data_change_pending_approval,2);
 await actor(null,'postgres');
 await rows("update property_status_events set resolved_at='2026-12-31' where action='Data Change' and archived_at is null and resolved_at is null");
 await rows("update ikman_republish_items set status='approved_by_admin' where status='approved_by_owner'");
 await actor(admin);data=await overview();equal(data.data_change_pending_approval,0);equal(data.ikman_pending_approval,0);equal(data.republish_pending_approval,1);
 for(const blocked of [user,social,inactive]){await actor(blocked);await assert.rejects(()=>overview(),/not authorized/);checks++;}
 await actor(null,'anon');await assert.rejects(()=>overview(),/permission denied/);checks++;
 console.log(`Dashboard queue and approvals aggregate passed ${checks} checks: matching pending categories, resolution/approval transitions, New Ads aliases, historical range independence and admin-only access.`);
}finally{await db.close();}
