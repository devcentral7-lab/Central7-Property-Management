/** Real migrations: social managers see safe approved work and complete it only. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
const { PGlite } = await import(process.argv[2] ? pathToFileURL(process.argv[2]).href : '@electric-sql/pglite');
const db = new PGlite(); let checks = 0, seq = 0;
const admin = randomUUID(), manager = randomUUID(), user = randomUUID(), allowed = randomUUID(), inactive = randomUUID();
const rows = async (sql, args = []) => (await db.query(sql, args)).rows;
const equal = (a, b) => { assert.deepEqual(a, b); checks++; };
const rejects = async (fn, match) => { await assert.rejects(fn, match); checks++; };
async function actor(id, role = 'authenticated') { await db.exec('reset role; set role ' + role); await rows("select set_config('test.actor_id',$1,false)", [id || '']); }
async function migration(name) { await db.exec(await fs.readFile(new URL('../../supabase/migrations/' + name + '.sql', import.meta.url), 'utf8')); }
async function item(status = 'pending_owner', owner = user, ref = null) {
  await actor(null, 'postgres'); const id = randomUUID(), property = randomUUID(); ref ||= 'C7-' + (++seq);
  await rows("insert into properties(id,ref_no,created_by,created_by_name) values($1,$2,$3,'Staff')", [property, ref, owner]);
  await rows(`insert into ikman_republish_items(id,ref_no,property_id,owner_id,owner_name,status,owner_note,admin_reviewed_at,admin_reviewed_by,admin_reviewed_by_name)
    values($1,$2,$3,$4,'Staff',$5::text::public.ikman_republish_item_status,'Request note',case when $5::text='approved_by_admin' then now() else null end,case when $5::text='approved_by_admin' then $6::uuid else null end,case when $5::text='approved_by_admin' then 'Approver' else null end)`, [id, ref, property, owner, status, admin]);
  return { id, ref, property };
}
const queue = async (done = false, q = '', page = 1) => (await rows('select ikman_social_queue($1,$2,$3) data', [done, q, page]))[0].data;
const complete = async (...ids) => (await rows('select complete_ikman_requests($1) n', [ids]))[0].n;
const request = async (id) => (await rows('select * from ikman_republish_items where id=$1', [id]))[0];
try {
  const fixture = await fs.readFile(new URL('./ikman-workflow.integration.mjs', import.meta.url), 'utf8');
  await db.exec(fixture.match(/await db\.exec\(`([\s\S]*?)`\);/)[1]);
  await db.exec(`alter table profiles add column queue_allowed boolean default false;
    alter table properties add column contact_name text default 'Private owner',add column contact_phone text default 'Private phone';
    alter table social_media_queue add column property_id uuid,add column approved_at timestamptz,add column completed_at timestamptz,add column approved_action text;
    create function is_social_media_manager() returns boolean language sql stable security definer as $$select exists(select 1 from profiles where id=auth.uid() and active and role='Social Media Manager')$$;
    create function can_access_social_media_queue() returns boolean language sql stable security definer as $$select exists(select 1 from profiles where id=auth.uid() and active and (role in ('Admin','Social Media Manager') or queue_allowed))$$;
    grant select,insert,update,delete on all tables in schema public to authenticated;
    alter table profiles enable row level security;create policy profiles_read on profiles for select to authenticated using(is_admin() or id=auth.uid());
    alter table properties enable row level security;create policy properties_read on properties for select to authenticated using(true);
    alter table audit_log enable row level security;create policy audit_read on audit_log for select to authenticated using(is_admin());`);
  await rows("insert into profiles(id,display_name,role,active,queue_allowed) values($1,'Approver','Admin',true,false),($2,'Social Operator','Social Media Manager',true,false),($3,'Staff','User',true,false),($4,'Allowed Operator','User',true,true),($5,'Inactive','Social Media Manager',false,false)", [admin, manager, user, allowed, inactive]);
  for (const name of ['0061_ikman_republish','0062_ikman_owner_name_match','0082_social_manager_three_page_access','0091_ikman_admin_review_statuses','0092_ikman_request_approval_workflow','0093_ikman_social_queue']) await migration(name);
  const pending = await item('pending_owner', manager), review = await item('approved_by_owner'), dropped = await item('declined_by_owner'), declined = await item('declined_by_admin');
  await actor(manager); equal((await queue()).rows.length, 0); equal((await rows('select * from ikman_republish_items')).length, 0); equal((await rows('select * from properties')).length, 0); equal((await rows('select * from audit_log')).length, 0);
  await rejects(() => rows('select review_ikman_request($1,true,null)', [review.id]), /Admin only/); await rejects(() => rows("select decide_ikman_request($1,'Republish',null)", [pending.id]), /Not authorized/);
  await rejects(() => complete(pending.id), /Only admin-approved/);
  await actor(admin); await rows('select review_ikman_request($1,true,$2)', [review.id, 'Approved for Ikman']);
  await actor(manager); let result = await queue(); equal(result.rows.length, 1); equal(result.rows[0].id, review.id); equal(result.rows[0].admin_reviewed_by_name, 'Approver'); equal(result.rows[0].admin_review_note, 'Approved for Ikman');
  for (const field of ['owner_id','owner_name','batch_id','raw_text','contact_name','contact_phone','admin_reviewed_by','property_id']) equal(field in result.rows[0], false);
  equal(Object.keys(result.rows[0]).sort(), ['id','ref_no','owner_note','admin_reviewed_at','admin_reviewed_by_name','admin_review_note','admin_completed_at','admin_completed_by_name','work_at','property_type','opportunity_type','city','listing_status'].sort());
  equal((await rows("update ikman_republish_items set status='republished' where id=$1 returning id", [review.id])).length, 0);
  await rejects(() => complete(review.id, declined.id), /Only admin-approved/); equal((await queue()).rows.length, 1);
  equal(await complete(review.id), 1); equal((await queue()).rows.length, 0); result = await queue(true); equal(result.rows[0].id, review.id); equal(result.rows[0].admin_completed_by_name, 'Social Operator'); equal(result.rows[0].admin_reviewed_by_name, 'Approver');
  await rejects(() => complete(review.id), /Only admin-approved/);
  await actor(user); const my = (await rows("select my_ikman_requests('republished','',1) data"))[0].data; equal(my.rows[0].admin_completed_by_name, 'Social Operator');
  await rejects(() => queue(), /authorized social media queue operators/); await rejects(() => complete(pending.id), /authorized social media queue operators/);
  await actor(null, 'postgres'); const saved = await request(review.id); equal(saved.admin_completed_by, manager); equal(saved.admin_reviewed_by, admin);
  equal((await rows("select actor_id from audit_log where action='ikman_republish_completed' order by occurred_at desc limit 1"))[0].actor_id, manager);
  const regular = await item('approved_by_admin'); await actor(allowed); equal((await queue()).rows.some(r => r.id === regular.id), true); equal(await complete(regular.id), 1);
  await rejects(() => rows('select review_ikman_request($1,true,null)', [declined.id]), /Admin only/);
  const genuine = await item(); await actor(user); await rows("select decide_ikman_request($1,'Republish',null)", [genuine.id]); await actor(admin); await rows('select review_ikman_request($1,true,null)', [genuine.id]); await actor(manager); equal((await queue()).rows.some(r => r.id === genuine.id), true);
  for (let i=0;i<28;i++) await item('approved_by_admin', user, 'C7-PAGE-' + i);
  await actor(manager); const first = await queue(false, 'C7-PAGE'), second = await queue(false, 'C7-PAGE', 2); equal(first.rows.length, 25); equal(second.rows.length, 3); equal(first.total, 28); equal(first.rows.some(a => second.rows.some(b => a.id === b.id)), false); equal((await queue(false, '%')).total, 0);
  const summary = (await rows('select social_dashboard_queue_summary() data'))[0].data; equal(summary.ikmanPending, 29); equal(summary.ikmanDone, 2); equal(summary.pendingPublish, 0); equal(summary.doneTotal, 0);
  await rejects(() => rows("select my_ikman_requests('','',1)"), /Not authorized/);
  await actor(inactive); await rejects(() => queue(), /authorized social media queue operators/); await rejects(() => complete(genuine.id), /authorized social media queue operators/);
  await actor(null, 'anon'); await rejects(() => queue(), /permission denied/); await rejects(() => complete(genuine.id), /permission denied/);
  await actor(null, 'postgres'); equal((await rows("select count(*)::int n from properties where status<>'Active'"))[0].n, 0); equal((await rows('select count(*)::int n from social_media_queue'))[0].n, 0);
  equal((await request(dropped.id)).status, 'declined_by_owner'); equal((await request(declined.id)).status, 'declined_by_admin');
  console.log(`Ikman social queue integration passed: ${checks} checks (approved-only projection, role isolation, actual completer, unchanged approvals, stale requests, pagination and dashboard counts).`);
} catch (error) { console.error(error.message); process.exitCode=1; } finally { await db.close(); }
