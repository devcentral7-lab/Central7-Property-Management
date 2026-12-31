/** Read-only check of the installed merged queue, archive and permissions. */
import assert from 'node:assert/strict';
import pg from 'pg';
import { loadEnvFile } from '../migrate/load-env.js';
loadEnvFile(); loadEnvFile('.env.local');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 15000 });
await db.connect();
try {
  await db.query('begin isolation level repeatable read read only');
  const expected = (await db.query(`select
    (select count(*)::int from social_media_queue where approved_at is not null and completed_at is null) social_pending,
    (select count(*)::int from ikman_republish_items where status='approved_by_admin') ikman_pending,
    (select count(*)::int from social_queue_completed_tasks where reopened_at is null) history,
    (select count(*)::int from social_queue_completed_tasks where reopened_at is null and source_kind='social') social_history,
    (select count(*)::int from social_queue_completed_tasks where reopened_at is null and source_kind='ikman') ikman_history,
    (select count(*)::int from social_media_queue q where approved_at is not null and completed_at is not null and not exists(select 1 from social_queue_completed_tasks h where h.source_kind='social' and h.source_id=q.id and h.completed_at=q.completed_at)) missing_social,
    (select count(*)::int from ikman_republish_items i where status='republished' and admin_completed_at is not null and not exists(select 1 from social_queue_completed_tasks h where h.source_kind='ikman' and h.source_id=i.id and h.completed_at=i.admin_completed_at)) missing_ikman`)).rows[0];
  assert.equal(expected.missing_social,0);assert.equal(expected.missing_ikman,0);
  const acl=(await db.query(`select
    has_table_privilege('authenticated','social_queue_completed_tasks','SELECT,INSERT,UPDATE,DELETE') direct_access,
    has_function_privilege('anon','social_queue_page(text,text,integer,date,date,text)','EXECUTE') anon_rpc,
    (select relrowsecurity from pg_class where oid='social_queue_completed_tasks'::regclass) rls`)).rows[0];
  assert.deepEqual(acl,{direct_access:false,anon_rpc:false,rls:true});
  const profiles=(await db.query("select distinct on(role) id,role from profiles where active and role in ('Admin','Social Media Manager') order by role,id")).rows;
  const checked=[];
  for(const profile of profiles){
    await db.query('set local role authenticated');await db.query("select set_config('request.jwt.claim.sub',$1,true)",[profile.id]);
    const all=(await db.query("select social_queue_page('all') data")).rows[0].data;
    const ikman=(await db.query("select social_queue_page('ikman') data")).rows[0].data;
    const history=(await db.query("select social_queue_page('history') data")).rows[0].data;
    assert.equal(all.total,expected.social_pending+expected.ikman_pending);assert.equal(ikman.total,expected.ikman_pending);
    assert.equal(all.pending_counts.all,all.total);assert.equal(all.pending_counts.ikman,expected.ikman_pending);
    assert.deepEqual(history.pending_counts,all.pending_counts);assert.deepEqual(ikman.pending_counts,all.pending_counts);
    for(const category of ['new','republish','data-change','drop','lost','closed']){
      const count=(await db.query("select count(*)::int total from social_media_queue where approved_at is not null and completed_at is null and case approved_action when 'Publish' then 'new' when 'New Ad Published' then 'new' when 'Republish' then 'republish' when 'Data Change' then 'data-change' when 'Drop' then 'drop' when 'Lost' then 'lost' when 'Closed' then 'closed' else 'other' end=$1",[category])).rows[0].total;
      assert.equal(all.pending_counts[category],count);
    }
    assert.equal(history.total,expected.history);assert.equal(history.report.total,expected.history);assert.equal(history.report.social,expected.social_history);assert.equal(history.report.ikman,expected.ikman_history);
    assert.ok(all.rows.every((row:{completed_at:string|null})=>!row.completed_at));assert.ok(history.rows.every((row:{completed_at:string|null})=>Boolean(row.completed_at)));
    for(const data of [all,ikman,history]){assert.ok(data.rows.length<=25);for(const row of data.rows){assert.ok(!('owner_id' in row));assert.ok(!('contact_phone' in row.property));}}
    checked.push(profile.role);await db.query('reset role');
  }
  assert.ok(checked.includes('Admin'));await db.query('rollback');
  console.log(JSON.stringify({read_only:true,roles_checked:checked,pending_social:expected.social_pending,pending_ikman:expected.ikman_pending,archived_completions:expected.history,archive_backfill_complete:true,permissions_verified:true,test_records_created:0}));
}finally{await db.end();}
