/** Verify installed voucher schema/permissions using a read-only transaction. */
import assert from 'node:assert/strict';
import pg from 'pg';
import { loadEnvFile } from '../migrate/load-env.js';
import {env,verifyProjects} from '../migrate/cutover-safety.js';
loadEnvFile(); loadEnvFile('.env.local');
verifyProjects(env('LEGACY_SUPABASE_URL'),env('SUPABASE_URL'),env('DATABASE_URL'));
const db = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 15000 });
await db.connect();
try {
  await db.query('begin isolation level repeatable read read only');
  const tables = (await db.query("select relname,relrowsecurity from pg_class where oid in ('finance.payment_vouchers'::regclass,'finance.voucher_signature_assets'::regclass) order by relname")).rows;
  assert.equal(tables.length, 2); assert.ok(tables.every(row => row.relrowsecurity));
  const rights = (await db.query(`select
    has_function_privilege('authenticated','public.finance_create_payment_voucher(jsonb,uuid,uuid)','EXECUTE') as create_allowed,
    has_function_privilege('anon','public.finance_create_payment_voucher(jsonb,uuid,uuid)','EXECUTE') as anon_create,
    has_function_privilege('authenticated','public.finance_register_voucher_signature(text)','EXECUTE') as client_signature_write,
    has_function_privilege('service_role','public.finance_register_voucher_signature(text)','EXECUTE') as server_signature_write,
    has_table_privilege('authenticated','finance.payment_vouchers','INSERT,UPDATE,DELETE') as direct_write,
    has_table_privilege('authenticated','finance.voucher_signature_assets','SELECT') as direct_signature_read`)).rows[0];
  assert.deepEqual(rights, { create_allowed: true, anon_create: false, client_signature_write: false, server_signature_write: true, direct_write: false, direct_signature_read: false });
  assert.equal((await db.query("select has_function_privilege('anon','public.finance_update_payment_voucher(uuid,jsonb,integer)','EXECUTE') allowed")).rows[0].allowed,false);
  const count = Number((await db.query('select count(*) n from finance.payment_vouchers where archived_at is null')).rows[0].n);
  const removed=Number((await db.query('select count(*) n from finance.payment_vouchers where archived_at is not null')).rows[0].n);
  const profile = (await db.query("select id from profiles where active and role='Admin' order by id limit 1")).rows[0];
  assert.ok(profile);
  await db.query('set local role authenticated');
  await db.query("select set_config('request.jwt.claim.sub',$1,true)", [profile.id]);
  const data = (await db.query("select public.finance_payment_vouchers('',1) data")).rows[0].data;
  assert.equal(Number(data.total), count); assert.ok(data.rows.length <= 25);
  assert.ok(data.rows.every((row: Record<string, unknown>) => !('signature_data' in row) && !('request_payload' in row)));
  await db.query('rollback');
  console.log(JSON.stringify({ read_only: true, rls_enabled: true, permissions_verified: true, admin_history_verified: true, active_vouchers: count, removed_vouchers:removed, test_vouchers_created: 0 }));
} finally { await db.end(); }
