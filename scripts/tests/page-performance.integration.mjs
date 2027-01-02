/** Real performance migration; compare role access before/after on synthetic data. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import pg from 'pg';
import {randomUUID} from 'node:crypto';
const url=new URL(process.env.BREAKDOWN_TEST_DATABASE_URL||'');assert.ok(['localhost','127.0.0.1'].includes(url.hostname));
const control=new pg.Client({connectionString:url.toString()});await control.connect();const name='page_performance_'+randomUUID().replaceAll('-','');await control.query(`create database ${name}`);url.pathname='/'+name;
const db=new pg.Client({connectionString:url.toString()});await db.connect();let checks=0;
const eq=(a,b)=>{assert.deepEqual(a,b);checks++;},admin=randomUUID(),user=randomUUID(),social=randomUUID(),inactive=randomUUID(),complex=randomUUID();
const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
async function actor(id,role='authenticated'){await db.query('reset role;set role '+role);await rows("select set_config('test.actor_id',$1,false)",[id||'']);}
async function access(id){await actor(id);return (await rows(`select jsonb_build_object('properties',(select count(*) from properties),'profiles',(select count(*) from profiles),'social',(select count(*) from social_media_queue)) data`))[0].data;}
try{
 for(const role of ['authenticated','anon','service_role'])await db.query(`do $$begin if not exists(select 1 from pg_roles where rolname='${role}') then create role ${role};end if;end$$;`);
 await db.query(`create schema auth;create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.actor_id',true),'')::uuid$$;
 create table profiles(id uuid primary key,role text,active boolean,display_name text);
 create function is_staff() returns boolean language sql stable security definer as $$select exists(select 1 from profiles where id=auth.uid() and active and role in ('Admin','User'))$$;
 create function is_admin() returns boolean language sql stable security definer as $$select exists(select 1 from profiles where id=auth.uid() and active and role='Admin')$$;
 create function is_social_media_manager() returns boolean language sql stable security definer as $$select exists(select 1 from profiles where id=auth.uid() and active and role='Social Media Manager')$$;
 create function can_access_social_media_queue() returns boolean language sql stable security definer as $$select is_staff() or is_social_media_manager()$$;
 create function current_display_name() returns text language sql stable security definer as $$select display_name from profiles where id=auth.uid() and active$$;
 create table properties(id uuid primary key default gen_random_uuid(),ref_no text,created_by uuid,status text,created_at timestamptz default now(),apartment_complex_id uuid);
 create table social_media_queue(id uuid primary key default gen_random_uuid(),ref_no text,approved_action text,approved_at timestamptz,completed_at timestamptz,requested_platforms text[]);
 create table property_status_events(action text,archived_at timestamptz,resolved_at timestamptz);
 create table ikman_republish_items(status text);
 alter table profiles enable row level security;create policy profiles_read on profiles for select to authenticated using(is_staff() or id=auth.uid());
 alter table properties enable row level security;create policy properties_read on properties for select to authenticated using(is_staff());
 create policy properties_guard on properties as restrictive for all to authenticated using(not is_social_media_manager()) with check(not is_social_media_manager());
 create policy properties_insert on properties for insert to authenticated with check(is_staff() and created_by=auth.uid());
 create policy properties_update on properties for update to authenticated using(is_admin()) with check(is_admin());
 alter table social_media_queue enable row level security;create policy social_read on social_media_queue for select to authenticated using(can_access_social_media_queue());
 create policy social_guard on social_media_queue as restrictive for select to authenticated using(not is_social_media_manager() or approved_at is not null);
 grant usage on schema public,auth to authenticated;grant select,insert,update on properties to authenticated;grant select on profiles,social_media_queue to authenticated;`);
 await rows("insert into profiles values($1,'Admin',true,'Admin'),($2,'User',true,'User'),($3,'Social Media Manager',true,'Social'),($4,'User',false,'Inactive')",[admin,user,social,inactive]);
 await rows("insert into properties(ref_no,created_by,status,apartment_complex_id) select 'C7-'||n,$1,case when n%2=0 then 'Active' else 'Closed' end,$2 from generate_series(1,6000)n",[user,complex]);
 await db.query(`insert into social_media_queue(approved_action,approved_at,completed_at,requested_platforms) values
 ('Publish',null,null,array['Facebook']),('New Ad Published',null,null,array['Ikman']),('Republish',null,null,array['Facebook']),('Do Not Publish',null,null,array['Facebook']),
 ('Drop',null,null,array['Facebook']),('Lost',null,null,array['Facebook']),('Closed',null,null,array['Facebook']),('Publish',now(),null,array['Facebook']),('Publish',null,null,'{}');
 insert into property_status_events values('Data Change',null,null),('Data Change',now(),null),('Data Change',null,now());
 insert into ikman_republish_items values('approved_by_owner'),('pending_owner'),('republished'),('republished');`);
 const expected=[];for(const id of [admin,user,social,inactive])expected.push(await access(id));
 await actor(null,'postgres');const structure=(await rows("select tablename,policyname,permissive,roles,cmd from pg_policies where schemaname='public' order by tablename,policyname"));
 await db.query(await fs.readFile(new URL('../../supabase/migrations/0120_page_loading_performance.sql',import.meta.url),'utf8'));
 eq(await rows("select tablename,policyname,permissive,roles,cmd from pg_policies where schemaname='public' order by tablename,policyname"),structure);
 for(const [i,id] of [admin,user,social,inactive].entries())eq(await access(id),expected[i]);
 await actor(admin);eq((await rows('select admin_approval_counts() data'))[0].data,{new_ads:2,republish:1,data_change:1,ikman:1,all:6});
 eq((await rows('select ikman_history_status_counts() data'))[0].data,{approved_by_owner:1,pending_owner:1,republished:2});
 eq((await rows('select complex_listing_counts() data'))[0].data,[{apartment_complex_id:complex,listing_count:6000}]);
 for(const id of [user,social,inactive]){await actor(id);await assert.rejects(()=>rows('select admin_approval_counts()'),/Admin only/);checks++;await assert.rejects(()=>rows('select ikman_history_status_counts()'),/Admin only/);checks++;}
 await actor(user);eq((await rows('select complex_listing_counts() data'))[0].data[0].listing_count,6000);
 for(const id of [social,inactive]){await actor(id);await assert.rejects(()=>rows('select complex_listing_counts()'),/Staff only/);checks++;}
 await actor(user);await rows("insert into properties(ref_no,created_by,status) values('C7-OWN',$1,'Active')",[user]);checks++;
 await assert.rejects(()=>rows("insert into properties(ref_no,created_by,status) values('C7-WRONG',$1,'Active')",[admin]),/row-level security/);checks++;
 eq((await rows("update properties set status='Hold' where ref_no='C7-OWN' returning id")).length,0);
 await actor(admin);eq((await rows("update properties set status='Hold' where ref_no='C7-OWN' returning id")).length,1);
 const plan=(await rows('explain(analyze,format json) select count(*) from properties'))[0]['QUERY PLAN'][0];
 eq(JSON.stringify(plan).includes('InitPlan'),true);
 await actor(null,'anon');await assert.rejects(()=>rows('select admin_approval_counts()'),/permission denied/);checks++;
 console.log(`Page performance SQL passed ${checks} checks: unchanged role visibility and policy structure, insert/update permissions, grouped badges/history/complex counts and once-per-statement identity plans.`);
}finally{await db.end();await control.query(`drop database ${name}`);await control.end();}
