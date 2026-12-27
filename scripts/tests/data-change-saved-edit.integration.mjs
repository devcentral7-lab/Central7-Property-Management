/** Real PostgreSQL enforcement: same listing, actual changes, request timing and existing edits. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
const {PGlite}=await import(process.argv[2]?pathToFileURL(process.argv[2]).href:'@electric-sql/pglite');
const db=new PGlite();let checks=0;
const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
const equal=(a,b)=>{assert.deepEqual(a,b);checks++;};
const rejects=async(fn)=>{await assert.rejects(fn,/Edit and save this property after/);checks++;};
const property=randomUUID(),other=randomUUID(),existing=randomUUID(),noOp=randomUUID();
const request=async(id,at='now()')=>{
 const event=randomUUID();await rows(`insert into property_status_events(id,property_id,action,occurred_at) values($1,$2,'Data Change',${at})`,[event,id]);return event;
};
const complete=async(id)=>rows("update property_status_events set resolved_at=clock_timestamp() where id=$1",[id]);
const changedAt=async(id)=>(await rows('select last_content_change_at::text as value from properties where id=$1',[id]))[0].value;
try{
 await db.exec(`create role anon;create role authenticated;
  create table properties(id uuid primary key,ref_no text,created_at timestamptz default now(),updated_at timestamptz default now(),created_by_name text,
    comments text,amenities text[] default '{}',price_total numeric,type_attributes jsonb default '{}');
  create function set_updated_at() returns trigger language plpgsql as $$begin new.updated_at=now();return new;end;$$;
  create trigger properties_set_updated_at before update on properties for each row execute function set_updated_at();
  create table property_status_events(id uuid primary key,property_id uuid,action text,occurred_at timestamptz default now(),resolved_at timestamptz,archived_at timestamptz);
  create table audit_log(subject_id text,subject_type text,category text,action text,details jsonb,occurred_at timestamptz);
  grant usage on schema public to authenticated;grant select,insert,update on properties,property_status_events to authenticated;`);
 for(const id of [property,other,existing,noOp])await rows("insert into properties(id,comments,amenities,price_total) values($1,'Original',array['Pool','Gym'],100)",[id]);
 const existingEvent=await request(existing,"now()-interval '2 hours'"),noOpEvent=await request(noOp,"now()-interval '2 hours'");
 await rows(`insert into audit_log values($1,'property','property','update','{"changes":[{"from":"Old","to":"New"}]}',now()-interval '1 hour'),
  ($2,'property','property','update','{"changes":[]}',now()-interval '1 hour'),
  ($2,'property','property','update','{"changes":[{"from":"100","to":"100"}]}',now()-interval '30 minutes')`,[existing,noOp]);
 const before=(await rows('select updated_at::text from properties where id=$1',[existing]))[0].updated_at;
 await db.exec(await fs.readFile(new URL('../../supabase/migrations/0080_data_change_requires_saved_edit.sql',import.meta.url),'utf8'));
 equal((await rows('select updated_at::text from properties where id=$1',[existing]))[0].updated_at,before);
 await complete(existingEvent);checks++;await rejects(()=>complete(noOpEvent));
 const event=await request(property);equal(await changedAt(property),null);await rejects(()=>complete(event));
 // Timestamp and ownership metadata cannot fake a listing edit, including an explicit forged marker.
 await rows("update properties set updated_at=clock_timestamp(),created_by_name='Renamed',last_content_change_at=clock_timestamp() where id=$1",[property]);
 equal(await changedAt(property),null);await rejects(()=>complete(event));
 await rows("update properties set comments=comments,price_total=100.00,amenities=array['Gym','Pool'] where id=$1",[property]);
 equal(await changedAt(property),null);await rejects(()=>complete(event));
 await rows("update properties set comments='Edited another property' where id=$1",[other]);
 await rejects(()=>complete(event));
 await db.exec('set role authenticated');
 // The authenticated update route is guarded too, not only the Next.js action.
 await rejects(()=>complete(event));
 await rows("update properties set comments='Real new content' where id=$1",[property]);
 assert.ok(await changedAt(property));checks++;await complete(event);checks++;
 const future=await request(property,"clock_timestamp()+interval '1 hour'");
 await rejects(()=>complete(future));
 const later=await request(property,'clock_timestamp()');
 await rows("update properties set price_total=100,comments=comments where id=$1",[property]);
 await rejects(()=>complete(later));
 await rows('update properties set type_attributes=$2::jsonb where id=$1',[property,JSON.stringify({common_bathrooms:2})]);
 await complete(later);checks++;
 // Completion retries/rollback and unrelated workflow actions retain their behavior.
 await rows('update property_status_events set resolved_at=null where id=$1',[later]);await complete(later);checks++;
 const closed=await request(noOp);await rows("update property_status_events set action='Closed',resolved_at=clock_timestamp() where id=$1",[closed]);checks++;
 equal((await rows('select resolved_at from property_status_events where id=$1',[noOpEvent]))[0].resolved_at,null);
 console.log(`Data Change saved-edit database checks passed: ${checks}.`);
}finally{await db.close();}
