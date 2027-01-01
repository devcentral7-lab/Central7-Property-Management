/** Actual assignment RPCs/triggers in isolated PostgreSQL. Never assigns live properties. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
let db,cleanup;
if(process.argv[2]==='--postgres'){
  const {default:pg}=await import('pg');const connectionString=process.env.ASSIGNMENT_TEST_DATABASE_URL;
  assert.ok(connectionString&&['127.0.0.1','localhost'].includes(new URL(connectionString).hostname),'Use an isolated local PostgreSQL instance');
  const adminDb=new pg.Client({connectionString});await adminDb.connect();const name='assignment_test_'+randomUUID().replaceAll('-','');
  await adminDb.query(`create database ${name}`);const url=new URL(connectionString);url.pathname='/'+name;
  const client=new pg.Client({connectionString:url.toString()});await client.connect();
  db={query:(sql,args)=>client.query(sql,args),exec:sql=>client.query(sql),close:()=>client.end()};
  cleanup=async()=>{await adminDb.query(`drop database ${name}`);await adminDb.end();};
}else{const {PGlite}=await import(pathToFileURL(process.argv[2]).href);db=new PGlite();}let checks=0;
const admin=randomUUID(),owner=randomUUID(),recipient=randomUUID(),other=randomUUID(),inactive=randomUUID(),social=randomUUID(),noPhone=randomUUID();
const query=async(sql,args=[])=>(await db.query(sql,args)).rows;
const equal=(a,b)=>{assert.deepEqual(a,b);checks++;};
const rejects=async(run,re)=>{await assert.rejects(run,re);checks++;};
const actor=async(id,role='authenticated')=>{await db.exec('reset role;set role '+role);await query("select set_config('test.user',$1,false)",[id||'']);};
const assign=async(user,version=0,ref='C7-100')=>(await query('select assign_property_user($1,$2,$3) data',[ref,user,version]))[0].data;
try{
  await db.exec(`do $$begin if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated;end if;
    if not exists(select 1 from pg_roles where rolname='anon') then create role anon;end if;end$$;create schema auth;
    create table profiles(id uuid primary key,display_name text,role text,active boolean,mobile_number text);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.user',true),'')::uuid$$;
    create function is_staff() returns boolean language sql stable security definer as $$select exists(select 1 from profiles where id=auth.uid() and active and role in ('Admin','User'))$$;
    create function is_admin() returns boolean language sql stable security definer as $$select exists(select 1 from profiles where id=auth.uid() and active and role='Admin')$$;
    create table properties(id uuid primary key default gen_random_uuid(),ref_no text unique,created_by uuid,created_by_name text,
      contact_name text,contact_phone_1 text,amenities jsonb default '[]',last_content_change_at timestamptz,updated_at timestamptz default now());
    create table audit_log(id uuid default gen_random_uuid(),category text,action text,actor_name text,subject_label text,summary text,details jsonb);
    create function log_audit_event(text,text,text,text,text,text,text,text,jsonb) returns uuid language plpgsql security definer as $$
      declare key uuid:=gen_random_uuid();begin insert into audit_log values(key,$1,$2,$3,$7,$8,$9);return key;end;$$;
    revoke all on function log_audit_event(text,text,text,text,text,text,text,text,jsonb) from public,anon,authenticated;
    alter table properties enable row level security;create policy staff_read on properties for select to authenticated using(is_staff());
    create policy admin_update on properties for update to authenticated using(is_admin()) with check(is_admin());
    create policy staff_insert on properties for insert to authenticated with check(is_staff() and created_by=auth.uid());
    grant usage on schema public,auth to authenticated,anon;grant select,insert,update on properties to authenticated;`);
  await query("insert into profiles values($1,'Admin','Admin',true,'0770000001'),($2,'Owner','User',true,'0770000002'),($3,'Assigned','User',true,'0770000003'),($4,'Other','User',true,'0770000004'),($5,'Inactive','User',false,'0770000005'),($6,'Social','Social Media Manager',true,'0770000006'),($7,'No Phone','User',true,null)",[admin,owner,recipient,other,inactive,social,noPhone]);
  await query("insert into properties(ref_no,created_by,created_by_name,contact_name,contact_phone_1) values('C7-100',$1,'Owner','Seller','0779999999'),('C7-101',null,'Owner','Agent','0778888888'),('C7-102',$2,'Other','Owner 2','0777777777')",[owner,other]);
  const tracker=await fs.readFile(new URL('../../supabase/migrations/0080_data_change_requires_saved_edit.sql',import.meta.url),'utf8');
  await db.exec(tracker.slice(tracker.indexOf('create function public.track_property_content_change()'),tracker.indexOf('create function public.require_data_change_saved_edit()')));
  const migration=await fs.readFile(new URL('../../supabase/migrations/0108_property_staff_assignment.sql',import.meta.url),'utf8');await db.exec(migration);
  await actor(owner);equal(await assign(recipient),{userId:recipient,version:1});
  await actor(null,'postgres');let prop=(await query("select * from properties where ref_no='C7-100'"))[0];equal(prop.created_by,owner);equal(prop.contact_name,'Seller');equal(prop.contact_phone_1,'0779999999');equal(prop.last_content_change_at,null);equal(prop.assigned_by,owner);
  equal((await query('select * from audit_log')).map(row=>[row.action,row.actor_name,row.details.to_user_id]),[['assignment','Owner',recipient]]);
  await actor(other);await rejects(()=>assign(other,1),/only assign properties/);await rejects(()=>assign(recipient,0),/only assign properties/);
  await actor(recipient);equal(await assign(other,1),{userId:other,version:2});await rejects(()=>assign(owner,2),/only assign properties/);
  await actor(admin);await rejects(()=>assign(owner,0),/Assignment changed/);equal(await assign(other,0),{userId:other,version:2});
  for(const target of [inactive,social])await rejects(()=>assign(target,2),/Choose an active staff member/);
  await rejects(()=>assign(noPhone,2),/valid profile mobile number/);
  await actor(null,'postgres');
  await query('update profiles set mobile_number=$1 where id=$2',['not a phone',noPhone]);
  await actor(admin);
  await rejects(()=>assign(noPhone,2),/valid profile mobile number/);
  await actor(owner);equal(await assign(null,2),{userId:null,version:3});equal(await assign(recipient,0,'C7-101'),{userId:recipient,version:1});
  await actor(admin);equal(await assign(recipient,0,'C7-102'),{userId:recipient,version:1});await rejects(()=>assign(recipient,0,'C7-999'),/Property not found/);
  await actor(null,'postgres');equal((await query("select count(*)::int value from audit_log where subject_label='C7-100'"))[0].value,3);
  prop=(await query("select * from properties where ref_no='C7-100'"))[0];equal(prop.last_content_change_at,null);equal(prop.created_by,owner);equal(prop.assigned_user_id,null);
  await actor(admin);await query("update properties set assignment_version=999,assigned_at='2000-01-01',assigned_by=$1 where ref_no='C7-100'",[other]);
  await actor(null,'postgres');prop=(await query("select * from properties where ref_no='C7-100'"))[0];equal(prop.assignment_version,3);equal(prop.assigned_by,owner);equal(prop.last_content_change_at,null);
  await actor(admin);await query("update properties set contact_phone_1='0779999998' where ref_no='C7-100'");
  await actor(null,'postgres');equal(Boolean((await query("select last_content_change_at from properties where ref_no='C7-100'"))[0].last_content_change_at),true);
  // The same database guard validates assignment during the initial insert.
  await actor(owner);
  const insert=async(ref,target=null,creator=owner)=>(await query(`insert into properties(ref_no,created_by,created_by_name,contact_name,contact_phone_1,assigned_user_id)
    values($1,$2,'Owner','Seller','0779999999',$3) returning *`,[ref,creator,target]))[0];
  let added=await insert('C7-200');equal(added.assigned_user_id,null);equal(added.assignment_version,0);equal(added.assigned_at,null);equal(added.assigned_by,null);
  added=await insert('C7-201',recipient);equal(added.assigned_user_id,recipient);equal(added.assignment_version,1);equal(added.assigned_by,owner);equal(Boolean(added.assigned_at),true);
  equal(added.created_by,owner);equal(added.contact_name,'Seller');equal(added.contact_phone_1,'0779999999');
  for(const target of [inactive,social,randomUUID()])await rejects(()=>insert('C7-202',target),/Choose an active staff member/);
  await rejects(()=>insert('C7-202',noPhone),/valid profile mobile number/);
  await rejects(()=>insert('C7-202',recipient,other),/cannot assign|row-level security/);
  equal((await query("select count(*)::int value from properties where ref_no='C7-202'"))[0].value,0);
  await actor(owner);const users=(await query('select property_assignment_users() data'))[0].data;equal(users.length,5);equal(users.some(row=>row.id===inactive||row.id===social),false);
  for(const blocked of [inactive,social]){await actor(blocked);await rejects(()=>assign(recipient,3),/Not authorized/);await rejects(()=>query('select property_assignment_users()'),/Not authorized/);}
  await actor(null,'anon');await rejects(()=>assign(recipient,3),/permission denied/);await rejects(()=>query('select property_assignment_users()'),/permission denied/);
  console.log(`Property assignment passed ${checks} checks: creator/admin/current-user permissions, stale saves, idempotency, active staff and mobile validation, atomic audit history, preserved creator/owner contact and content-edit prerequisites.`);
}finally{await db.close();if(cleanup)await cleanup();}
