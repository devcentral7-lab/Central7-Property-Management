/** Deploy only migration 0075 with --apply, then verify task privacy and lifecycle wiring. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import pg from 'pg';
for(const name of ['.env','.env.local','.env.production','.env.production.local','web/.env.local'])if(fs.existsSync(name))process.loadEnvFile(name);
if(!process.env.DATABASE_URL)throw Error('DATABASE_URL is missing');
const db=new pg.Client({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false},connectionTimeoutMillis:15000});
try{
  await db.connect();
  if(process.argv.includes('--apply')){
    const {rows}=await db.query("select to_regclass('public.change_request_tasks') is not null installed");
    if(!rows[0].installed){await db.query(fs.readFileSync(new URL('../../supabase/migrations/0075_change_request_tasks.sql',import.meta.url),'utf8'));console.log('Applied migration 0075: change request task tracking and existing request history.');}
  }
  await db.query('begin read only');
  const {rows}=await db.query(`select
    (select relrowsecurity from pg_class where oid='public.change_request_tasks'::regclass) row_security,
    not has_table_privilege('anon','public.change_request_tasks','select') anonymous_read_blocked,
    not has_table_privilege('authenticated','public.change_request_tasks','insert,update,delete') direct_status_writes_blocked,
    not has_function_privilege('anon','public.start_change_request_task(uuid)','execute') anonymous_start_blocked,
    has_function_privilege('authenticated','public.start_change_request_task(uuid)','execute') authenticated_start_enabled,
    (select count(*)=4 from pg_trigger where not tgisinternal and tgname in ('track_property_change_request','a_link_queue_change_request','sync_queue_change_tasks','decline_linked_change_tasks')) lifecycle_triggers,
    exists(select 1 from pg_policies where schemaname='public' and tablename='change_request_tasks' and qual like '%requester_id = auth.uid()%') requester_policy,
    not exists(select 1 from public.change_request_tasks t where t.status in ('pending','in_progress') and t.queue_id is not null and not exists(select 1 from public.social_media_queue q where q.id=t.queue_id)) active_queue_links_valid`);
  assert.ok(Object.values(rows[0]).every(value=>value===true),'Task schema verification failed');
  await db.query('rollback');
  console.log('Request task live verification passed: private access, protected progress, authenticated start, lifecycle triggers and active queue links.');
}catch(error){console.error(error instanceof Error?(error.message||'Could not reach the database'):'Request task verification failed');process.exitCode=1;}finally{await db.end();}
