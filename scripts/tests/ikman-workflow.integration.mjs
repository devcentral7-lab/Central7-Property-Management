/** Real migrations, isolated PostgreSQL, synthetic requests only. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
const { PGlite } = await import(process.argv[2] ? pathToFileURL(process.argv[2]).href : '@electric-sql/pglite');
const db = new PGlite(); let checks = 0, seq = 0;
const admin = randomUUID(), publisher = randomUUID(), owner = randomUUID(), other = randomUUID(), social = randomUUID();
const rows = async (sql, args = []) => (await db.query(sql, args)).rows;
const equal = (a, b) => { assert.deepEqual(a, b); checks++; };
const rejects = async (fn, match) => { await assert.rejects(fn, match); checks++; };
async function actor(id, role = 'authenticated') { await db.exec('reset role; set role ' + role); await rows("select set_config('test.actor_id',$1,false)", [id || '']); }
async function migration(name) { await db.exec(await fs.readFile(new URL('../../supabase/migrations/' + name + '.sql', import.meta.url), 'utf8')); }
async function item(user = owner, status = 'pending_owner', ref = null) {
  await actor(admin); const id = randomUUID(), property = randomUUID(); ref ||= 'C7-' + (++seq);
  await actor(null, 'postgres'); await rows("insert into properties(id,ref_no,created_by,created_by_name) values($1,$2,$3,'Owner') on conflict(ref_no) do nothing", [property, ref, user]);
  const actualProperty = (await rows('select id from properties where ref_no=$1', [ref]))[0].id;
  await actor(admin); await rows('insert into ikman_republish_items(id,ref_no,property_id,owner_id,owner_name,status) values($1,$2,$3,$4,$5,$6)', [id, ref, actualProperty, user, user === owner ? 'Owner' : 'Other', status]);
  return id;
}
const decide = (id, value, note = '') => rows('select decide_ikman_request($1,$2,$3)', [id, value, note]);
const review = (id, approve, note = '') => rows('select review_ikman_request($1,$2,$3)', [id, approve, note]);
const complete = async (ids) => (await rows('select complete_ikman_requests($1) n', [ids]))[0].n;
const request = async (id) => (await rows('select * from ikman_republish_items where id=$1', [id]))[0];
const mine = async (status = '', q = '', page = 1) => (await rows('select my_ikman_requests($1,$2,$3) data', [status, q, page]))[0].data;
try {
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls; create schema auth;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.actor_id',true),'')::uuid$$;
    create table profiles(id uuid primary key,display_name text,role text,active boolean default true);
    create table properties(id uuid primary key,ref_no text unique,created_by uuid,created_by_name text,status text default 'Active',property_type text default 'Apartment',opportunity_type text default 'Sell',city text default 'Colombo 01');
    create table social_media_queue(id uuid primary key,ref_no text);
    create table audit_log(id uuid default gen_random_uuid(),occurred_at timestamptz default now(),category text,action text,actor_id uuid,actor_name text,actor_kind text,subject_type text,subject_id text,subject_label text,summary text,details jsonb);
    create function is_admin() returns boolean language sql stable security definer as $$select exists(select 1 from profiles where id=auth.uid() and role='Admin' and active)$$;
    create function is_staff() returns boolean language sql stable security definer as $$select exists(select 1 from profiles where id=auth.uid() and role in ('Admin','User') and active)$$;
    create function current_display_name() returns text language sql stable security definer as $$select display_name from profiles where id=auth.uid() and active$$;
    create function set_updated_at() returns trigger language plpgsql as $$begin new.updated_at=now();return new;end$$;
    create function admin_dashboard_bundle(timestamptz,timestamptz,boolean) returns jsonb language plpgsql as $$begin return jsonb_build_object('ikmanReady',(select count(*) from ikman_republish_items where status='approved_by_owner'));end$$;
    grant usage on schema public,auth to anon,authenticated,service_role;
    alter default privileges in schema public grant all on tables to anon,authenticated;
    alter default privileges in schema public grant execute on functions to anon,authenticated;`);
  await rows("insert into profiles(id,display_name,role) values($1,'Admin','Admin'),($2,'Publisher','Admin'),($3,'Owner','User'),($4,'Other','User'),($5,'Social','Social Media Manager')", [admin, publisher, owner, other, social]);
  await migration('0061_ikman_republish'); await migration('0062_ikman_owner_name_match');
  const legacy = await item(owner, 'approved_by_owner'), historical = await item(owner, 'republished'), oldDecline = await item(owner, 'declined_by_owner');
  await actor(null, 'postgres'); await migration('0091_ikman_admin_review_statuses'); await migration('0092_ikman_request_approval_workflow');
  await actor(owner); equal((await request(legacy)).status, 'approved_by_owner'); equal((await request(legacy)).owner_decision, 'Republish'); equal((await request(historical)).status, 'republished'); equal((await request(oldDecline)).owner_decision, null);
  for (const option of ['Republish', 'Drop', 'Lost', 'Hold', 'Closed']) {
    const id = await item(); await actor(owner); await decide(id, option, 'Staff note');
    const saved = await request(id); equal(saved.owner_decision, option); equal(saved.owner_decided_by, owner); equal(saved.owner_decided_by_name, 'Owner'); equal(saved.owner_note, 'Staff note');
    equal(saved.status, option === 'Republish' ? 'approved_by_owner' : 'declined_by_owner');
    await rejects(() => decide(id, 'Republish'), /no longer/);
    equal((await mine(saved.status)).rows.some(r => r.id === id), true);
  }
  const pending = await item(), foreign = await item(other); await actor(other);
  equal(await request(pending), undefined); await rejects(() => decide(pending, 'Drop'), /assigned user/);
  await actor(owner); await rejects(() => review(pending, true), /Admin only/); await rejects(() => complete([pending]), /Admin only/);
  await rejects(() => decide(pending, 'New Ad Published'), /valid Ikman decision/); await rejects(() => decide(pending, null), /valid Ikman decision/);
  await rejects(() => decide(pending, 'Drop', 'x'.repeat(2001)), /2000/);
  equal((await rows("update ikman_republish_items set status='republished',owner_id=$1 where id=$2 returning id", [other, pending])).length, 0);
  equal((await request(pending)).status, 'pending_owner');
  await actor(admin); await rejects(() => complete([pending]), /Only admin-approved/);
  await rejects(() => rows("update ikman_republish_items set status='republished' where id=$1", [legacy]), /Admin approval/);
  await actor(owner); await decide(pending, 'Republish', 'Please republish');
  await actor(admin); await rejects(() => complete([pending]), /Only admin-approved/); await review(pending, true, 'Approved for this cycle');
  let saved = await request(pending); equal(saved.status, 'approved_by_admin'); equal(saved.admin_reviewed_by, admin); equal(saved.admin_reviewed_by_name, 'Admin');
  await rejects(() => review(pending, false), /no longer/);
  await rejects(() => rows('insert into ikman_republish_items(ref_no,owner_id) values($1,$2)', [saved.ref_no, owner]), /duplicate key/);
  await rejects(() => complete([pending, foreign]), /Only admin-approved/); equal((await request(pending)).status, 'approved_by_admin');
  equal((await rows("select admin_dashboard_bundle(now(),now(),false) b"))[0].b.ikmanReady, 1);
  await actor(publisher); equal(await complete([pending, pending]), 1); saved = await request(pending);
  equal(saved.status, 'republished'); equal(saved.admin_reviewed_by, admin); equal(saved.admin_completed_by, publisher); equal(saved.admin_completed_by_name, 'Publisher');
  await rejects(() => complete([pending]), /Only admin-approved/);
  const declined = await item(); await actor(owner); await decide(declined, 'Republish'); await actor(admin); await review(declined, false, 'Please verify price');
  await actor(owner); saved = (await mine('declined_by_admin')).rows.find(r => r.id === declined); equal(saved.admin_review_note, 'Please verify price'); equal(saved.admin_reviewed_by_name, 'Admin');
  await rejects(() => decide(declined, 'Republish'), /no longer/);
  for (let i = 0; i < 28; i++) await item(owner, 'pending_owner', 'C7-90' + i);
  await actor(owner); const first = await mine('pending_owner', 'C7-90'), second = await mine('pending_owner', 'C7-90', 2);
  equal(first.rows.length, 25); equal(second.rows.length, 3); equal(first.total, 28); equal(first.rows.some(a => second.rows.some(b => b.id === a.id)), false);
  equal((await mine('', '%')).total, 0); equal((await mine()).rows.some(r => r.id === foreign), false);
  equal('raw_text' in first.rows[0], false); equal('contact_name' in first.rows[0], false);
  await actor(null, 'postgres'); equal((await rows("select count(*)::int n from properties where status<>'Active'"))[0].n, 0); equal((await rows('select count(*)::int n from social_media_queue'))[0].n, 0);
  equal((await rows("select actor_id from audit_log where action='ikman_republish_admin_approved' and subject_label=$1", [(await request(pending)).ref_no]))[0].actor_id, admin);
  const socialItem = await item(social); await actor(social); await rejects(() => decide(socialItem, 'Republish'), /Not authorized/); await rejects(() => mine(), /Not authorized/); equal(await request(socialItem), undefined);
  await actor(null, 'anon'); await rejects(() => decide(pending, 'Drop'), /permission denied/); await rejects(() => review(pending, true), /permission denied/); await rejects(() => mine(), /permission denied/);
  await actor(null, 'postgres'); await rows('update profiles set active=false where id=$1', [owner]); await actor(owner); await rejects(() => decide(pending, 'Drop'), /Not authorized/); await rejects(() => mine(), /Not authorized/); equal(await request(pending), undefined);
  console.log(`Ikman workflow integration passed: ${checks} checks (five decisions, admin review, completion, legacy history, ownership, role isolation, audit attribution, pagination and no listing/social changes).`);
} finally { await db.close(); }
