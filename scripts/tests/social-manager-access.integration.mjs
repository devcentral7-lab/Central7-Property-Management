/** Real role-scoped RLS: approved queue/profile/dashboard only, including former owners. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
const {PGlite}=await import(process.argv[2]?pathToFileURL(process.argv[2]).href:'@electric-sql/pglite');
const db=new PGlite();let checks=0;
const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
const equal=(a,b)=>{assert.deepEqual(a,b);checks++;};
const manager='11111111-1111-4111-8111-111111111111',admin='22222222-2222-4222-8222-222222222222',user='33333333-3333-4333-8333-333333333333',property='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const actor=async(id)=>{await db.exec('reset role;set role authenticated');await rows("select set_config('test.actor_id',$1,false)",[id]);};
try{
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create schema finance;
  create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.actor_id',true),'')::uuid$$;
  create type staff_role as enum('Admin','User','Social Media Manager');
  create table profiles(id uuid primary key,display_name text,role staff_role,active boolean default true);
  create function is_staff() returns boolean language sql stable security definer as $$select exists(select 1 from profiles where id=auth.uid() and active)$$;
  create function is_admin() returns boolean language sql stable security definer as $$select exists(select 1 from profiles where id=auth.uid() and active and role='Admin')$$;
  create function current_display_name() returns text language sql stable security definer as $$select display_name from profiles where id=auth.uid() and active$$;
  create table properties(id uuid primary key,opportunity_type text,property_type text,city text,status text,contact_name text,created_by uuid);
  create table social_media_queue(id uuid default gen_random_uuid(),property_id uuid,ref_no text,approved_action text,approved_at timestamptz,completed_at timestamptz,approved_by text,platform_dates jsonb default '{}');
  create table app_settings(key text,value jsonb);
  create table audit_log(category text,action text,occurred_at timestamptz,subject_label text,details jsonb);
  create table property_status_events(id uuid default gen_random_uuid(),actor_id uuid,comment text);
  create table change_request_tasks(id uuid,requester_id uuid);
  create table crm_clients(id uuid,customer_name text);
  create table finance.invoices(id uuid,total numeric);
  grant usage on schema public,auth,finance to authenticated,service_role;
  grant select,insert,update,delete on all tables in schema public,finance to authenticated;
  alter table profiles enable row level security;
  create policy profile_read on profiles for select to authenticated using(is_staff() or id=auth.uid());
  alter table social_media_queue enable row level security;
  create policy queue_read on social_media_queue for select to authenticated using(true);
  create policy queue_update on social_media_queue for update to authenticated using(true) with check(true);
  create policy queue_admin_insert on social_media_queue for insert to authenticated with check(is_admin());
  create policy queue_admin_delete on social_media_queue for delete to authenticated using(is_admin());
  do $$declare target text;begin foreach target in array array['properties','app_settings','audit_log','property_status_events','change_request_tasks','crm_clients'] loop
    execute format('alter table %I enable row level security',target);
    execute format('create policy old_staff_access on %I for all to authenticated using(true) with check(true)',target);
  end loop;end;$$;
  alter table finance.invoices enable row level security;create policy old_staff_access on finance.invoices for all to authenticated using(true) with check(true);`);
 await rows("insert into profiles values($1,'Manager','Social Media Manager',true),($2,'Admin','Admin',true),($3,'User','User',true)",[manager,admin,user]);
 await rows("insert into properties values($1,'Sell','Apartment','Colombo','Active','Private owner',$2)",[property,manager]);
 await rows("insert into social_media_queue(property_id,ref_no,approved_action,approved_at,approved_by) values($1,'C7-100','Publish',now(),'Admin'),($1,'C7-PENDING','Publish',null,null)",[property]);
 await rows('insert into change_request_tasks values(gen_random_uuid(),$1)',[manager]);
 await db.exec("insert into crm_clients values(gen_random_uuid(),'Private customer');insert into finance.invoices values(gen_random_uuid(),1000)");
 await db.exec(await fs.readFile(new URL('../../supabase/migrations/0056_social_media_manager_access.sql',import.meta.url),'utf8'));
 await db.exec(await fs.readFile(new URL('../../supabase/migrations/0082_social_manager_three_page_access.sql',import.meta.url),'utf8'));
 await actor(manager);
 equal((await rows('select id from profiles')).map(r=>r.id),[manager]);
 equal((await rows('select ref_no from social_media_queue')).map(r=>r.ref_no),['C7-100']);
 for(const table of ['properties','app_settings','audit_log','property_status_events','change_request_tasks','crm_clients','finance.invoices'])equal((await rows('select * from '+table)).length,0);
 equal((await rows('select * from social_queue_listing_summaries')),[{ref_no:'C7-100',opportunity_type:'Sell',property_type:'Apartment',city:'Colombo',status:'Active'}]);
 equal(Object.hasOwn((await rows('select * from social_queue_listing_summaries'))[0],'contact_name'),false);
 equal((await rows('select social_dashboard_queue_summary() as summary'))[0].summary.pendingPublish,1);
 // Aggregate RPCs using the general staff helper cannot expose business data.
 equal((await rows('select is_staff() as allowed'))[0].allowed,false);
 await assert.rejects(()=>rows("insert into properties(id,contact_name) values(gen_random_uuid(),'Forged')"),/row-level security/);checks++;
 equal((await rows("update properties set contact_name='Changed' where id=$1 returning id",[property])).length,0);
 await assert.rejects(()=>rows("insert into property_status_events(actor_id,comment) values($1,'Request')",[manager]),/row-level security/);checks++;
 await assert.rejects(()=>rows("insert into social_media_queue(ref_no,approved_at) values('C7-FORGED',now())"),/row-level security/);checks++;
 equal((await rows('delete from social_media_queue returning id')).length,0);
 await rows("update social_media_queue set platform_dates='{\"Facebook\":{}}',completed_at=now() where ref_no='C7-100'");
 equal((await rows('select social_dashboard_queue_summary() as summary'))[0].summary.doneTotal,1);
 await rows("update social_media_queue set completed_at=null where ref_no='C7-100'");
 for(const id of [admin,user]){
  await actor(id);equal((await rows('select * from properties')).length,1);equal((await rows('select is_staff() as allowed'))[0].allowed,true);
  equal((await rows('select * from crm_clients')).length,1);
 }
 await db.exec('reset role');await rows('update profiles set active=false where id=$1',[manager]);await actor(manager);
 await assert.rejects(()=>rows('select social_dashboard_queue_summary()'),/Not authorized/);checks++;
 console.log(`Social manager database access passed: ${checks} checks.`);
}catch(error){console.error(error.message);process.exitCode=1;}finally{await db.close();}
