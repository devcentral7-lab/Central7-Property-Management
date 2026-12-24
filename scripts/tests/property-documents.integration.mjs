/** Real PostgreSQL storage/RLS contracts with synthetic fixtures only. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
const {PGlite}=await import(process.argv[2]?pathToFileURL(process.argv[2]).href:'@electric-sql/pglite');
const db=new PGlite();let checks=0;
const admin='11111111-1111-4111-8111-111111111111',owner='22222222-2222-4222-8222-222222222222',other='33333333-3333-4333-8333-333333333333',social='44444444-4444-4444-8444-444444444444';
const property='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',otherProperty='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',id='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const rows=async(sql,args=[]) => (await db.query(sql,args)).rows;
const actor=async(role,user)=>{await db.exec('reset role; set role '+role);await rows("select set_config('test.actor_id',$1,false)",[user??'']);};
const reserve=async(docId=id,propertyId=property,name='deed.pdf',category='Deed',size=12)=>(await rows('select doc.* from reserve_property_document($1,$2,$3,$4,$5) doc',[docId,propertyId,category,name,size]))[0];
const manage=async(action,docId=id,user=owner)=>(await rows('select doc.* from manage_property_document($1,$2,$3) doc',[action,docId,user]))[0];
function equal(a,b){assert.deepEqual(a,b);checks++;}
async function rejects(fn,pattern){await assert.rejects(fn,pattern);checks++;}
try{
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create schema storage;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.actor_id',true),'')::uuid$$;
 create table profiles(id uuid primary key,role text,active boolean default true,display_name text);
 create table properties(id uuid primary key,created_by uuid references profiles(id));
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text,metadata jsonb,unique(bucket_id,name));
 alter table storage.objects enable row level security;alter table storage.buckets enable row level security;
 grant usage on schema public,auth,storage to anon,authenticated,service_role;
 grant all on all tables in schema storage to anon,authenticated,service_role;
 create policy existing_broad_objects on storage.objects for all to public using(true) with check(true);
 create policy existing_broad_buckets on storage.buckets for all to public using(true) with check(true);
 alter default privileges in schema public grant all on tables to anon,authenticated;
 alter default privileges in schema public grant execute on functions to anon,authenticated;`);
 await rows("insert into profiles(id,role,display_name) values($1,'Admin','Admin'),($2,'User','Owner'),($3,'User','Other'),($4,'Social Media Manager','Social')",[admin,owner,other,social]);
 await rows('insert into properties(id,created_by) values($1,$2),($3,$4)',[property,owner,otherProperty,other]);
 await db.exec(await fs.readFile(new URL('../../supabase/migrations/0073_private_property_documents.sql',import.meta.url),'utf8'));
 equal((await rows("select public,file_size_limit from storage.buckets where id='property-documents'"))[0],{public:false,file_size_limit:26214400});
 await actor('authenticated',owner);
 const document=await reserve();equal(document.status,'pending');equal(document.storage_path,`${property}/${id}.pdf`);
 equal((await reserve()).id,id);
 await rejects(()=>reserve(id,property,'different.pdf'),/cannot be reused/);
 await rejects(()=>reserve('dddddddd-dddd-4ddd-8ddd-dddddddddddd',otherProperty),/Not allowed/);
 await rejects(()=>reserve('dddddddd-dddd-4ddd-8ddd-dddddddddddd',property,'malware.exe'),/supported/);
 await rejects(()=>reserve('dddddddd-dddd-4ddd-8ddd-dddddddddddd',property,'bad.pdf','Invalid'),/check constraint/);
 await rejects(()=>reserve('dddddddd-dddd-4ddd-8ddd-dddddddddddd',property,'large.pdf','Deed',26214401),/check constraint/);
 await rejects(()=>reserve('dddddddd-dddd-4ddd-8ddd-dddddddddddd',property,'../deed.pdf'),/check constraint/);
 await rejects(()=>reserve('dddddddd-dddd-4ddd-8ddd-dddddddddddd',property,'folder\\deed.pdf'),/check constraint/);
 await rejects(()=>rows("update property_documents set status='ready' where id=$1",[id]),/permission denied/);
 await rejects(()=>manage('complete'),/permission denied/);
 await rows("insert into storage.objects(bucket_id,name,metadata) values('property-documents',$1,$2::jsonb)",[document.storage_path,JSON.stringify({size:12,mimetype:'application/pdf'})]);
 equal((await rows("select count(*)::int n from storage.objects where bucket_id='property-documents'"))[0].n,1);
 await rejects(()=>rows("insert into storage.objects(bucket_id,name) values('property-documents','unauthorized.pdf')"),/row-level security/);
 // Broad existing policies must not permit mutations to documents or the private bucket.
 equal((await rows("update storage.objects set name='renamed.pdf' where name=$1 returning id",[document.storage_path])).length,0);
 equal((await rows('delete from storage.objects where name=$1 returning id',[document.storage_path])).length,0);
 equal((await rows("update storage.buckets set public=true where id='property-documents' returning id")).length,0);
 equal((await rows("delete from storage.buckets where id='property-documents' returning id")).length,0);
 for(const user of [other,social]){
   await actor('authenticated',user);equal((await rows('select * from property_documents')).length,0);
   equal((await rows("select * from storage.objects where bucket_id='property-documents'")).length,0);
   await rejects(()=>reserve(),/Not allowed/);
 }
 await actor('anon',null);
 equal((await rows("select * from storage.objects where bucket_id='property-documents'")).length,0);
 await rejects(()=>rows('select * from property_documents'),/permission denied/);
 await rejects(()=>reserve(),/permission denied/);
 await actor('service_role',null);
 await manage('complete');equal((await manage('complete')).status,'ready');
 equal((await rows("select count(*)::int n from property_document_events where action='uploaded'"))[0].n,1);
 await rejects(()=>manage('download',id,other),/not allowed/);
 await manage('download');equal((await rows("select count(*)::int n from property_document_events where action='downloaded'"))[0].n,1);
 await actor('authenticated',admin);equal((await rows('select * from property_documents')).length,1);equal((await rows("select * from storage.objects where bucket_id='property-documents'")).length,1);
 await db.exec('reset role');await rows('update profiles set active=false where id=$1',[owner]);
 await actor('authenticated',owner);equal((await rows('select * from property_documents')).length,0);equal((await rows("select * from storage.objects where bucket_id='property-documents'")).length,0);
 await db.exec('reset role');await rows('update profiles set active=true where id=$1',[owner]);
 await actor('service_role',null);await manage('start_remove');
 await rejects(()=>manage('finish_remove'),/Remove the stored/);
 await actor('authenticated',owner);equal((await rows("select * from storage.objects where bucket_id='property-documents'")).length,0);
 await actor('service_role',null);await rows('delete from storage.objects where name=$1',[document.storage_path]);
 await manage('finish_remove');equal((await manage('finish_remove')).status,'deleted');
 equal((await rows("select count(*)::int n from property_document_events where action='removed'"))[0].n,1);
 await rejects(()=>manage('download'),/not available/);
 await actor('authenticated',owner);
 await rejects(()=>reserve(),/cannot be reused/);
 const next='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';const pending=await reserve(next,property,'plan.png','Building Plan',16);
 await actor('service_role',null);
 await rows("insert into storage.objects(bucket_id,name,metadata) values('property-documents',$1,'{\"size\":20,\"mimetype\":\"image/png\"}')",[pending.storage_path]);
 await rejects(()=>manage('complete',next),/expected size or type/);
 await rows('update storage.objects set metadata=$1 where name=$2',[{size:16,mimetype:'image/png'},pending.storage_path]);
 await manage('complete',next);equal((await rows('select status from property_documents where id=$1',[next]))[0].status,'ready');
 console.log(`Property documents integration passed: ${checks} checks (private storage, ownership, roles, broad-policy guards, validation, retries, audit, removal and metadata verification).`);
}catch(error){console.error(error.message);if(error.where)console.error(error.where);process.exitCode=1;}finally{await db.close();}
