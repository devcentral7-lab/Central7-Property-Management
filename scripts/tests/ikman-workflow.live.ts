/** Read-only schema and REST verification. Prints flags/counts, never records or credentials. */
import assert from 'node:assert/strict';
import pg from 'pg';
import { createClient } from '@supabase/supabase-js';
import { loadEnvFile } from '../migrate/load-env.js';
for (const file of ['.env', '.env.local', '.env.production', '.env.production.local', 'web/.env.local']) loadEnvFile(file);
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is missing');
const preflight = process.argv.includes('--preflight');
const client = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 15000 });
try {
  await client.connect();
  await client.query('begin read only');
  const { rows: [flags] } = await client.query(`select
    exists(select 1 from pg_enum where enumtypid='public.ikman_republish_item_status'::regtype and enumlabel='approved_by_admin') approved_status,
    exists(select 1 from pg_enum where enumtypid='public.ikman_republish_item_status'::regtype and enumlabel='declined_by_admin') declined_status,
    (select count(*)=8 from information_schema.columns where table_schema='public' and table_name='ikman_republish_items' and column_name in
      ('owner_decision','owner_decided_by','owner_decided_by_name','admin_reviewed_at','admin_reviewed_by','admin_reviewed_by_name','admin_review_note','status')) workflow_columns,
    to_regprocedure('public.decide_ikman_request(uuid,text,text)') is not null user_decision_rpc,
    to_regprocedure('public.review_ikman_request(uuid,boolean,text)') is not null admin_review_rpc,
    to_regprocedure('public.complete_ikman_requests(uuid[])') is not null completion_rpc,
    to_regprocedure('public.my_ikman_requests(text,text,integer)') is not null request_list_rpc,
    exists(select 1 from pg_trigger where tgrelid='public.ikman_republish_items'::regclass and tgname='guard_ikman_completion' and tgenabled='O') completion_guard,
    not exists(select 1 from pg_policies where schemaname='public' and tablename='ikman_republish_items' and policyname='ikman_republish_items_owner_decide') direct_owner_updates_disabled,
    to_regprocedure('public.ikman_social_queue(boolean,text,integer)') is not null social_queue_rpc,
    position('can_access_social_media_queue' in pg_get_functiondef('public.complete_ikman_requests(uuid[])'::regprocedure))>0 social_completion_guard`);
  const { rows: counts } = await client.query('select status::text, count(*)::int total from public.ikman_republish_items group by status order by status');
  await client.query('rollback');
  console.log('Ikman schema:', JSON.stringify(flags));
  console.log('Ikman aggregate counts:', JSON.stringify(counts));
  if (!preflight) for (const [name, value] of Object.entries(flags)) assert.equal(value, true, name);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (url && key) {
    const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    for (const status of preflight ? ['approved_by_admin'] : ['pending_owner', 'approved_by_admin', 'declined_by_owner', 'declined_by_admin']) {
      const response = await supabase.from('ikman_republish_items').select('id', { count: 'exact', head: true }).eq('status', status);
      console.log('Ikman REST count:', JSON.stringify({ queueStatus: status, status: response.status, count: response.count, errorCode: response.error?.code || null, errorMessage: response.error?.message || null }));
      if (!preflight) assert.equal(response.error, null, 'REST count query: ' + status);
    }
    if (!preflight) {
      const result = await supabase.from('ikman_republish_items').select('id, owner_decision, admin_reviewed_at, property:properties!property_id(city)').limit(1);
      assert.equal(result.error, null, 'Request columns and listing join');
      console.log('Ikman REST request projection passed.');
    }
  } else if (!preflight) throw new Error('Supabase REST configuration is missing');
  if (!preflight) {
    await client.query('begin read only');
    const { rows: [profile] } = await client.query("select id from public.profiles where active and role::text='Admin' limit 1");
    assert.ok(profile, 'An active admin must exist for read-only request verification');
    await client.query('set local role authenticated');
    await client.query("select set_config('request.jwt.claim.sub',$1,true)", [profile.id]);
    const { rows: [result] } = await client.query("select public.my_ikman_requests('', '', 1) data");
    assert.ok(Array.isArray(result.data.rows));
    assert.ok(result.data.rows.length <= 25);
    assert.equal(typeof result.data.total, 'number');
    await client.query('rollback');
    console.log('Ikman authenticated request-list RPC passed (read-only).');
    await client.query('begin read only');
    const { rows: [manager] } = await client.query("select id from public.profiles where active and role::text='Social Media Manager' limit 1");
    assert.ok(manager, 'An active social manager must exist for read-only queue verification');
    await client.query('set local role authenticated');
    await client.query("select set_config('request.jwt.claim.sub',$1,true)", [manager.id]);
    for (const done of [false, true]) {
      const { rows: [queue] } = await client.query("select public.ikman_social_queue($1,'',1) data", [done]);
      assert.ok(Array.isArray(queue.data.rows));
      assert.ok(queue.data.rows.length <= 25);
      for (const row of queue.data.rows) for (const field of ['property_id', 'owner_id', 'contact_name', 'contact_phone_1', 'raw_text', 'batch_id']) assert.equal(field in row, false, 'Safe queue projection: ' + field);
    }
    const { rows: [raw] } = await client.query('select count(*)::int n from public.ikman_republish_items');
    assert.equal(raw.n, 0, 'Social managers cannot read the raw Ikman table');
    const { rows: [summary] } = await client.query('select public.social_dashboard_queue_summary() data');
    assert.equal(typeof summary.data.ikmanPending, 'number');
    assert.equal(typeof summary.data.ikmanDone, 'number');
    await client.query('rollback');
    console.log('Ikman social manager queue, safe projection and dashboard RPCs passed (read-only).');
  }
  console.log(preflight ? 'Read-only preflight completed.' : 'Ikman live verification passed.');
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Ikman verification failed');
  process.exitCode = 1;
} finally { await client.end(); }
