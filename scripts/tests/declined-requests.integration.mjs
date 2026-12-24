/** Real PostgreSQL decline transaction and notification RLS, using synthetic data. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
const { PGlite } = await import(process.argv[2] ? pathToFileURL(process.argv[2]).href : '@electric-sql/pglite');
const db = new PGlite(); let checks = 0;
const admin = '11111111-1111-4111-8111-111111111111', owner = '22222222-2222-4222-8222-222222222222', requester = '33333333-3333-4333-8333-333333333333', social = '44444444-4444-4444-8444-444444444444';
const property = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', queue = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const updated = '2026-12-23T08:00:00Z';
const rows = async (sql, args = []) => (await db.query(sql, args)).rows;
const actor = async (role, user) => { await db.exec('reset role; set role ' + role); await rows("select set_config('test.actor_id',$1,false)", [user ?? '']); };
const eq = (a, b) => { assert.deepEqual(a, b); checks++; };
const rejects = async (fn, pattern) => { await assert.rejects(fn, pattern); checks++; };
const decline = (stage = 'pending', timestamp = updated, reason = '  Photos need updating  ') => rows('select decline_social_queue_request($1,$2,$3,$4)', [queue, stage, timestamp, reason]);
async function seed({ approved = false, posted = false, completed = false } = {}) {
  await actor('service_role', null);
  await rows('delete from social_media_queue');
  await rows(`insert into social_media_queue(id,property_id,ref_no,approved_action,approved_at,completed_at,platform_dates,requested_platforms,updated_at)
    values($1,$2,'C7-100','Republish',$3,$4,$5,array['Facebook'],$6)`, [queue, property, approved ? updated : null, completed ? updated : null, posted ? { Facebook: { at: updated } } : {}, updated]);
}
try {
  await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema auth;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.actor_id',true),'')::uuid$$;
    create table profiles(id uuid primary key,role text,active boolean default true,display_name text);
    create table properties(id uuid primary key,created_by uuid,created_by_name text);
    create type activity_action as enum('Publish','Republish','Drop','Data Change');
    create table property_status_events(id uuid primary key default gen_random_uuid(),ref_no text,actor_id uuid,actor_name text,action activity_action,occurred_at timestamptz);
    create table social_media_queue(id uuid primary key,property_id uuid,ref_no text,approved_action text,approved_at timestamptz,completed_at timestamptz,platform_dates jsonb,requested_platforms text[],updated_at timestamptz);
    create table audit_log(id uuid default gen_random_uuid(),category text,action text,actor_id uuid,actor_name text,actor_kind text,subject_type text,subject_id text,subject_label text,summary text,details jsonb);
    create function is_admin() returns boolean language sql stable security definer as $$select exists(select 1 from profiles where id=auth.uid() and role='Admin' and active)$$;
    create function is_staff() returns boolean language sql stable security definer as $$select exists(select 1 from profiles where id=auth.uid() and active)$$;
    grant usage on schema public,auth to anon,authenticated,service_role;
    grant all on all tables in schema public to service_role;
    alter default privileges in schema public grant all on tables to anon,authenticated;
    alter default privileges in schema public grant execute on functions to anon,authenticated;`);
  await rows("insert into profiles(id,role,display_name) values($1,'Admin','Admin'),($2,'User','Owner'),($3,'User','Requester'),($4,'Social Media Manager','Social')", [admin, owner, requester, social]);
  await rows("insert into properties values($1,$2,'Owner')", [property, owner]);
  await rows("insert into property_status_events(ref_no,actor_id,actor_name,action,occurred_at) values('C7-100',$1,'Owner','Republish','2026-12-22T08:00:00Z'),('C7-100',$2,'Requester','Republish','2026-12-23T07:00:00Z'),('C7-100',$1,'Owner','Drop','2026-12-23T07:30:00Z'),('C7-100',$1,'Owner','Republish','2026-12-23T09:00:00Z')", [owner, requester]);
  await db.exec(await fs.readFile(new URL('../../supabase/migrations/0074_declined_request_notifications.sql', import.meta.url), 'utf8'));
  await seed();
  for (const user of [owner, requester, social]) { await actor('authenticated', user); await rejects(() => decline(), /Only Admin/); }
  await actor('anon', null); await rejects(() => decline(), /permission denied/);
  await actor('authenticated', admin); await decline();
  await actor('service_role', null);
  eq((await rows('select count(*)::int n from social_media_queue'))[0].n, 0);
  const notification = (await rows('select * from declined_requests'))[0];
  eq(notification.recipient_id, requester); eq(notification.reason, 'Photos need updating'); eq(notification.request_action, 'Republish'); eq(notification.declined_by_name, 'Admin');
  eq((await rows("select count(*)::int n from audit_log where action='decline'"))[0].n, 1);
  await actor('authenticated', admin); await rejects(() => decline(), /already removed/);
  for (const user of [owner, social, admin]) { await actor('authenticated', user); eq((await rows('select * from declined_requests')).length, 0); }
  await actor('authenticated', requester); eq((await rows('select * from declined_requests')).length, 1);
  await rejects(() => rows("insert into declined_requests(recipient_id,queue_id,ref_no,request_action,declined_by_name) values($1,gen_random_uuid(),'C7-999','Publish','Fake Admin')", [requester]), /permission denied/);
  await rejects(() => rows("update declined_requests set reason='forged'"), /permission denied/);
  await rejects(() => rows('delete from declined_requests'), /permission denied/);
  await actor('anon', null); await rejects(() => rows('select * from declined_requests'), /permission denied/);
  await actor('service_role', null); await rows('update profiles set active=false where id=$1', [requester]);
  await actor('authenticated', requester); eq((await rows('select * from declined_requests')).length, 0);
  await actor('service_role', null); await rows('update profiles set active=true where id=$1', [requester]);
  // Every failed transaction leaves the queue and notification count untouched.
  for (const [options, stage, timestamp, reason, pattern] of [
    [{}, 'pending', '2026-12-22T08:00:00Z', '', /changed/],
    [{ approved: true }, 'pending', updated, '', /already approved/],
    [{}, 'approved', updated, '', /awaiting approval/],
    [{ approved: true, posted: true }, 'approved', updated, '', /posted platforms/],
    [{ approved: true, completed: true }, 'approved', updated, '', /Completed/],
    [{}, 'invalid', updated, '', /Invalid queue stage/],
    [{}, 'pending', updated, 'x'.repeat(501), /500 characters/],
  ]) {
    await seed(options); await actor('authenticated', admin);
    await rejects(() => decline(stage, timestamp, reason), pattern);
    await actor('service_role', null); eq((await rows('select count(*)::int n from social_media_queue'))[0].n, 1);
    eq((await rows('select count(*)::int n from declined_requests'))[0].n, 1);
  }
  // Forced persistence failures must roll back both deletion and notification.
  await rows('delete from declined_requests');
  await db.exec('reset role');
  await db.exec("create function fail_decline_audit() returns trigger language plpgsql as $$begin raise exception 'Synthetic audit failure';end;$$;create trigger fail_decline before insert on audit_log for each row execute function fail_decline_audit();");
  await seed(); await actor('authenticated', admin); await rejects(() => decline(), /Synthetic audit failure/);
  await actor('service_role', null); eq((await rows('select count(*)::int n from social_media_queue'))[0].n, 1); eq((await rows('select count(*)::int n from declined_requests'))[0].n, 0);
  await db.exec('reset role;drop trigger fail_decline on audit_log;');
  // New requests get new queue IDs; approve-then-decline uses the same notification path.
  await rows('delete from declined_requests'); await seed({ approved: true });
  await actor('authenticated', admin); await decline('approved', updated, null);
  await actor('service_role', null); eq((await rows('select reason from declined_requests'))[0].reason, null);
  // Legacy queue records with no matching request use their property's creator.
  await rows('delete from declined_requests'); await rows('delete from property_status_events'); await seed();
  await actor('authenticated', admin); await decline();
  await actor('service_role', null); eq((await rows('select recipient_id from declined_requests'))[0].recipient_id, owner);
  // Name-only imported requests resolve to their requester, not the property owner.
  await rows('delete from declined_requests');
  await rows("insert into property_status_events(ref_no,actor_name,action,occurred_at) values('C7-100','Social','Republish','2026-12-23T07:00:00Z')");
  await seed(); await actor('authenticated', admin); await decline();
  await actor('service_role', null); eq((await rows('select recipient_id from declined_requests'))[0].recipient_id, social);
  console.log(`Decline notifications integration passed: ${checks} checks (requester routing, private dashboards, role protection, stale/posted/completed requests, audit and atomic rollback).`);
} finally { await db.close(); }
