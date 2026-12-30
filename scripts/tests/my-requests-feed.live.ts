/** Read-only verification of deployed feed ownership, counts and active statuses. */
import assert from 'node:assert/strict';
import pg from 'pg';
import { loadEnvFile } from '../migrate/load-env.js';
loadEnvFile(); loadEnvFile('.env.local');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 15000 });
await db.connect();
try {
  await db.query('begin isolation level repeatable read read only');
  const profiles = (await db.query("select distinct on(role) id,display_name,role from public.profiles where active and role in ('Admin','User') order by role,id")).rows;
  assert.ok(profiles.length, 'An active staff profile is required');
  const summaries = [];
  for (const profile of profiles) {
    const expected = (await db.query(`select
      (select count(*)::int from public.change_request_tasks where requester_id=$1) as change_history,
      (select count(*)::int from public.change_request_tasks where requester_id=$1 and status in ('pending','in_progress')) as change_active,
      (select count(*)::int from public.ikman_republish_items where owner_id=$1 or (owner_id is null and owner_name=$2)) as ikman_history,
      (select count(*)::int from public.ikman_republish_items where (owner_id=$1 or (owner_id is null and owner_name=$2)) and status::text='pending_owner') as ikman_active`, [profile.id, profile.display_name])).rows[0];
    await db.query('set local role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,true)", [profile.id]);
    const results: Record<string, number> = {};
    for (const tab of ['all','change','ikman','history']) {
      const data = (await db.query('select public.my_requests_page($1) as data', [tab])).rows[0].data;
      const total = tab === 'history' ? expected.change_history + expected.ikman_history : tab === 'change' ? expected.change_active : tab === 'ikman' ? expected.ikman_active : expected.change_active + expected.ikman_active;
      assert.equal(Number(data.total), total);
      assert.ok(data.rows.length <= 25);
      for (const row of data.rows) if (tab !== 'history') assert.ok(row.category === 'change' ? ['pending','in_progress'].includes(row.task.status) : row.task.status === 'pending_owner');
      results[tab] = Number(data.total);
    }
    summaries.push({ role: profile.role, counts: results, ownership_counts_match: true, active_statuses_valid: true });
    await db.query('reset role');
  }
  await db.query('rollback');
  console.log(JSON.stringify({ read_only: true, summaries }, null, 2));
} finally { await db.end(); }
