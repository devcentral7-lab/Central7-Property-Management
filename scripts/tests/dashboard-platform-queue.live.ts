/** Reconcile dashboard cards with their destination queues, read-only. */
import assert from 'node:assert/strict';
import pg from 'pg';
import { loadEnvFile } from '../migrate/load-env.js';
loadEnvFile(); loadEnvFile('.env.local');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 15000 });
await db.connect();
try {
  await db.query('begin isolation level repeatable read read only');
  const profile = (await db.query("select id from profiles where active and role='Admin' order by id limit 1")).rows[0];
  assert.ok(profile);
  assert.equal((await db.query("select has_function_privilege('anon','admin_company_overview(timestamptz,timestamptz)','EXECUTE') allowed")).rows[0].allowed,false);
  await db.query('set local role authenticated');await db.query("select set_config('request.jwt.claim.sub',$1,true)",[profile.id]);
  // Return only the compact values being checked, not the dashboard detail data.
  const data=(await db.query(`with bundle as materialized (select public.admin_dashboard_bundle('2026-12-01','2027-01-01',false) data)
    select data->'overview' overview,data->'ikmanReady' ikman_ready,data->'socialOpen' social_open from bundle`)).rows[0];
  const fields=[['new','publish_on_social'],['republish','republish_on_social'],['drop','drop_to_update_social'],['lost','lost_to_update_social'],['data-change','data_change_on_social'],['closed','closed_on_social']] as const;
  const counts:Record<string,number>={};
  for(const [tab,key] of fields){const queue=(await db.query('select (social_queue_page($1)->>\'total\')::int total',[tab])).rows[0].total;assert.equal(Number(data.overview[key]),queue);counts[tab]=queue;}
  const ikman=(await db.query("select (social_queue_page('ikman')->>'total')::int total")).rows[0].total;
  const all=(await db.query("select (social_queue_page('all')->>'total')::int total")).rows[0].total;
  assert.equal(Number(data.ikman_ready),ikman);assert.equal(Number(data.social_open)+ikman,all);counts.ikman=ikman;
  const expected=(await db.query(`select
    (select count(*)::int from ikman_republish_items where status='approved_by_owner') ikman_pending_approval,
    (select count(*)::int from property_status_events where action='Data Change' and archived_at is null and resolved_at is null) data_change_pending_approval,
    (select count(*)::int from social_media_queue where approved_action in ('Publish','New Ad Published') and approved_at is null and completed_at is null and requested_platforms<>'{}') publish_pending_approval,
    (select count(*)::int from social_media_queue where approved_action='Republish' and approved_at is null and completed_at is null and requested_platforms<>'{}') republish_pending_approval`)).rows[0];
  for(const [key,value] of Object.entries(expected))assert.equal(Number(data.overview[key]),value,`${key} matches Admin Approvals`);
  await db.query('rollback');console.log(JSON.stringify({read_only:true,counts_match_queue_categories:counts,counts_match_admin_approvals:expected,combined_pending:all,dashboard_bundle_verified:true,test_records_created:0}));
}finally{await db.end();}
