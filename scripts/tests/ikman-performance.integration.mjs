/** Real Ikman migrations in a disposable local database; no live data. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
const url = new URL(process.env.BREAKDOWN_TEST_DATABASE_URL || '');
assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname), 'Use a local test database');
const control = new pg.Client({ connectionString: url.toString() }); await control.connect();
const name = 'ikman_performance_' + randomUUID().replaceAll('-', '');
await control.query(`create database ${name}`); url.pathname = '/' + name;
const db = new pg.Client({ connectionString: url.toString() }); await db.connect();
const rows = async (sql, args = []) => (await db.query(sql, args)).rows;
let checks = 0, sequence = 0;
const equal = (a, b) => { assert.deepEqual(a, b); checks++; };
const rejects = async (fn, match) => { await assert.rejects(fn, match); checks++; };
const admin = randomUUID(), user = randomUUID(), manager = randomUUID(), inactive = randomUUID();
const actor = async (id, role = 'authenticated') => { await db.query('reset role;set role ' + role); await rows("select set_config('test.actor_id',$1,false)", [id || '']); };
async function item(status = 'approved_by_owner', ref = 'C7-' + (++sequence)) {
  await actor(null, 'postgres');
  await rows("insert into properties(id,ref_no,created_by,created_by_name,address) values(gen_random_uuid(),$1,$2,'Staff','Test address') on conflict(ref_no) do nothing", [ref, user]);
  const id = randomUUID();
  await rows("insert into ikman_republish_items(id,ref_no,property_id,owner_id,owner_name,status) select $1,$2,id,$3,'Staff',$4 from properties where ref_no=$2", [id, ref, user, status]);
  await actor(admin); return { id, ref };
}
const get = async ref => (await rows('select ikman_ad_performance_for_refs($1) data', [[ref]]))[0].data[0];
const report = async (query = '', status = '', page = 1) => (await rows('select ikman_ad_performance_page($1,$2,$3) data', [query, status, page]))[0].data;
const save = async (ref, views = 100, leads = 4, published = 10, revision = 0, completed = 0) => (await rows('select save_ikman_ad_performance($1,$2,$3,$4,$5,$6) data', [ref, views, leads, published, revision, completed]))[0].data;
const review = async (id, approve, views, leads, published, revision, completed) => rows('select review_ikman_request_with_performance($1,$2,null,$3,$4,$5,$6,$7)', [id, approve, views, leads, published, revision, completed]);
const complete = async id => (await rows('select complete_ikman_requests($1) n', [[id]]))[0].n;
try {
  let fixture = (await fs.readFile(new URL('./ikman-workflow.integration.mjs', import.meta.url), 'utf8')).match(/await db\.exec\(`([\s\S]*?)`\);/)[1];
  fixture = fixture.replace(/create role (anon|authenticated|service_role)( bypassrls)?;/g, (_, role, options = '') => `do $$begin if not exists(select 1 from pg_roles where rolname='${role}') then create role ${role}${options};end if;end$$;`);
  await db.query(fixture);
  await db.query(`alter table properties add column address text;
    alter table social_media_queue add column approved_at timestamptz,add column completed_at timestamptz,add column approved_action text;
    create function is_social_media_manager() returns boolean language sql stable security definer as $$select exists(select 1 from profiles where id=auth.uid() and active and role='Social Media Manager')$$;
    create function can_access_social_media_queue() returns boolean language sql stable security definer as $$select exists(select 1 from profiles where id=auth.uid() and active and role in ('Admin','Social Media Manager'))$$;`);
  await rows("insert into profiles values($1,'Admin','Admin',true),($2,'Staff','User',true),($3,'Manager','Social Media Manager',true),($4,'Inactive','Admin',false)", [admin, user, manager, inactive]);
  for (const file of ['0061_ikman_republish', '0062_ikman_owner_name_match', '0091_ikman_admin_review_statuses', '0092_ikman_request_approval_workflow', '0093_ikman_social_queue', '0094_ikman_spreadsheet_history', '0119_ikman_ad_performance']) {
    await db.query(await fs.readFile(new URL('../../supabase/migrations/' + file + '.sql', import.meta.url), 'utf8'));
  }
  const first = await item(); let data = await get(first.ref);
  equal(data.views, null); equal(data.leads, null); equal(data.publication_total_known, false); equal(data.completed_count, 0);
  equal(data.description, 'Apartment · Sell · Colombo 01 · Test address'); equal(data.agent, 'Staff');
  data = await save(first.ref); equal(data.views, 100); equal(data.leads, 4); equal(data.published_count, 10); equal(data.revision, 1); equal(data.updated_by_name, 'Admin');
  equal((await save(first.ref, 100, 4, 10, 1)).revision, 1); // unchanged retry
  await rejects(() => save(first.ref), /changed/);
  for (const bad of [-1, 2147483648]) await rejects(() => save(first.ref, bad, 4, 10, 1), /whole numbers/);
  await review(first.id, true, 200, 7, 10, 1, 0);
  equal((await get(first.ref)).views, 200);
  await actor(manager); equal(await complete(first.id), 1);
  await actor(admin); data = await get(first.ref); equal(data.published_count, 11); equal(data.completed_count, 1); equal(data.views, 200);
  await actor(manager); await rejects(() => complete(first.id), /Only admin-approved/);
  await actor(admin); equal((await get(first.ref)).published_count, 11);
  await rejects(() => save(first.ref, 300, 8, 11, data.revision, 0), /changed/);
  await rejects(() => save(first.ref, 300, 8, 0, data.revision, 1), /less than/);
  equal((await report(first.ref)).rows.length, 1);
  const second = await item('approved_by_owner', first.ref);
  await review(second.id, false, 250, 8, 11, data.revision, 1);
  data = await get(first.ref); equal(data.published_count, 11); equal(data.views, 250);
  equal((await report(first.ref)).rows.length, 1); // one property, not one row per request
  const beforeFailedReview = data;
  await rejects(() => review(second.id, true, 999, 999, 11, data.revision, 1), /no longer/);
  equal(await get(first.ref), beforeFailedReview); // figures rolled back with rejected review
  const third = await item('approved_by_owner', first.ref);
  await rejects(() => review(third.id, true, -1, 0, 11, data.revision, 1), /whole numbers/);
  equal((await rows('select status from ikman_republish_items where id=$1', [third.id]))[0].status, 'approved_by_owner');
  await review(third.id, true, 250, 8, 11, data.revision, 1);
  await actor(manager); equal(await complete(third.id), 1);
  await actor(admin); equal((await get(first.ref)).published_count, 12);
  equal((await report('', 'republished')).rows.length, 1);
  equal((await report('test address')).total, 1); equal((await report('%')).total, 0);
  await rejects(() => report('', 'invalid'), /valid Ikman status/);
  await rejects(() => rows('select ikman_ad_performance_for_refs($1)', [Array(51).fill(first.ref)]), /at most 50/);
  const unknown = await item('republished'); data = await get(unknown.ref);
  equal(data.published_count, 1); equal(data.publication_total_known, false);
  data = await save(unknown.ref, null, 0, null, 0, 1); equal(data.views, null); equal(data.leads, 0); equal(data.publication_total_known, false);
  data = await save(unknown.ref, 0, null, 3, data.revision, 1); equal(data.views, 0); equal(data.leads, null); equal(data.published_count, 3); equal(data.publication_total_known, true);
  await actor(null, 'postgres');
  const archived = 'C7-ARCHIVE';
  await rows("insert into properties(id,ref_no,created_by_name) values(gen_random_uuid(),$1,'Former Staff')", [archived]);
  await db.query(`insert into ikman_history_imports(id,source_file,file_sha256,source_fingerprint,sheet_names,row_count) values('00000000-0000-0000-0000-000000000001','test.xlsx',repeat('a',64),repeat('b',64),array['Sheet1'],1);
    insert into ikman_spreadsheet_history(import_id,source_order,source_sheet,source_row,source_values,source_hash,ref_no,staff_name,decision,raw_decision,matched_ref_no,reference_state)
    values('00000000-0000-0000-0000-000000000001',1,'Sheet1',2,'[]',repeat('c',64),'C7-ARCHIVE','Former Staff','Republish','Republish','C7-ARCHIVE','matched');`);
  await actor(admin); data = await get(archived); equal(data.published_count, 0); equal(data.publication_total_known, false);
  equal((await report(archived)).total, 1);
  await actor(null, 'postgres');
  const audit = (await rows("select details from audit_log where action='ikman_ad_figures_updated' and subject_label=$1 order by occurred_at limit 1", [first.ref]))[0].details;
  equal(audit.before.views, null); equal(audit.after.views, 100); equal(audit.total_published, 10);
  await actor(admin);
  await rejects(() => rows('update ikman_ad_metrics set views=99'), /permission denied/);
  await rejects(() => rows('select * from ikman_ad_performance'), /permission denied/);
  for (const id of [user, manager, inactive]) {
    await actor(id); await rejects(() => get(first.ref), /Admin only/); await rejects(() => report(), /Admin only/);
    await rejects(() => save(first.ref), /Admin only/); await rejects(() => review(third.id, true, 0, 0, 0, 0, 0), /Admin only/);
    equal((await rows('select * from ikman_ad_metrics')).length, 0);
  }
  await actor(null, 'anon'); await rejects(() => report(), /permission denied/); await rejects(() => save(first.ref), /permission denied/);
  for (let n = 0; n < 53; n++) await item('declined_by_owner', 'C7-PAGE-' + String(n).padStart(3, '0'));
  await actor(admin); const page1 = await report('C7-PAGE'), page2 = await report('C7-PAGE', '', 2);
  equal(page1.total, 53); equal(page1.rows.length, 50); equal(page2.rows.length, 3); equal(page1.rows.some(a => page2.rows.some(b => a.ref_no === b.ref_no)), false);
  console.log(`Ikman performance passed ${checks} checks: manual metrics, exact publication totals, completion retries, stale edits, atomic review, unknown versus zero, spreadsheet fidelity, permissions, audit and pagination.`);
} finally {
  await db.end(); await control.query(`drop database ${name}`); await control.end();
}
