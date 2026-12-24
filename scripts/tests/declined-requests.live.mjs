/** Verify the deployed notification schema; --apply installs only migration 0074. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import pg from 'pg';
for (const name of ['.env', '.env.local', '.env.production', '.env.production.local', 'web/.env.local']) {
  if (fs.existsSync(name)) process.loadEnvFile(name);
}
if (!process.env.DATABASE_URL) throw Error('DATABASE_URL is missing');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 15000 });
try {
  await db.connect();
  if (process.argv.includes('--apply')) {
    const { rows } = await db.query("select to_regclass('public.declined_requests') is not null installed");
    if (!rows[0].installed) {
      await db.query(fs.readFileSync(new URL('../../supabase/migrations/0074_declined_request_notifications.sql', import.meta.url), 'utf8'));
      console.log('Applied migration 0074: declined request dashboard updates.');
    }
  }
  await db.query('begin read only');
  const { rows } = await db.query(`select
    (select relrowsecurity from pg_class where oid='public.declined_requests'::regclass) row_security,
    not has_table_privilege('anon','public.declined_requests','select') anonymous_read_blocked,
    has_table_privilege('authenticated','public.declined_requests','select') staff_read_enabled,
    not has_table_privilege('authenticated','public.declined_requests','insert,update,delete') direct_writes_blocked,
    not has_function_privilege('anon','public.decline_social_queue_request(uuid,text,timestamptz,text)','execute') anonymous_decline_blocked,
    has_function_privilege('authenticated','public.decline_social_queue_request(uuid,text,timestamptz,text)','execute') staff_rpc_enabled,
    exists(select 1 from pg_policies where schemaname='public' and tablename='declined_requests' and policyname='declined_requests_select_own' and qual like '%recipient_id = auth.uid()%') own_recipient_policy`);
  assert.ok(Object.values(rows[0]).every(value => value === true), 'Notification schema checks failed');
  await db.query('rollback');
  console.log('Decline notification live verification passed: private reads, blocked direct writes, authenticated RPC and recipient policy.');
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Notification migration verification failed');
  process.exitCode = 1;
} finally { await db.end(); }
