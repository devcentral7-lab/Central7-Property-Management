/** Explicit read-only verification of the configured CRM database; no customer data is read. */
import assert from 'node:assert/strict';
import pg from 'pg';
import {loadEnvFile} from '../migrate/load-env.js';

for (const name of ['.env','.env.local','.env.production','.env.production.local']) loadEnvFile(name);
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is missing');
const client = new pg.Client({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false},connectionTimeoutMillis:15000});
try {
  await client.connect();
  await client.query('begin read only');
  const result = await client.query(`select
    exists(select 1 from information_schema.columns where table_schema='public' and table_name='crm_clients' and column_name='phone_key') canonical_phones,
    exists(select 1 from information_schema.columns where table_schema='public' and table_name='crm_calls' and column_name='updated_at') call_revisions,
    exists(select 1 from information_schema.columns where table_schema='public' and table_name='crm_client_events' and column_name='details') history_snapshots,
    (select count(*)=3 from information_schema.columns where table_schema='public' and table_name in ('crm_clients','crm_calls','crm_cases') and column_name='call_type') call_types,
    exists(select 1 from information_schema.columns where table_schema='public' and table_name='crm_appointments' and column_name='member_id') appointment_members,
    (select bool_and(relrowsecurity) from pg_class where oid=any(array['public.crm_deals'::regclass,'public.crm_legal_notes'::regclass])) deal_row_security,
    not has_table_privilege('authenticated','public.crm_legal_notes','update') and not has_table_privilege('authenticated','public.crm_legal_notes','delete') append_only_legal_notes,
    not has_function_privilege('authenticated','public.crm_mutate_v0083(text,uuid,jsonb)','execute') and not has_function_privilege('authenticated','public.crm_contact_mutate_v0083(text,uuid,jsonb)','execute') private_sale_wrappers,
    position('Complete the sale from the Legal section' in pg_get_functiondef('public.crm_mutate(text,uuid,jsonb)'::regprocedure))>0 sale_completion_gate,
    not has_function_privilege('authenticated','public.crm_mutate_v0071(text,uuid,jsonb)','execute') private_legacy_rpc,
    not has_function_privilege('authenticated','public.crm_contact_mutate_v0087(text,uuid,jsonb)','execute') private_active_link_wrapper,
    position('Choose an active inquiry' in pg_get_functiondef('public.crm_contact_mutate(text,uuid,jsonb)'::regprocedure))>0 active_call_link_guard,
    not has_function_privilege('anon','public.crm_contact_mutate(text,uuid,jsonb)','execute') anonymous_blocked,
    has_function_privilege('authenticated','public.crm_contact_mutate(text,uuid,jsonb)','execute') authenticated_rpc,
    (select bool_and(relrowsecurity) from pg_class where oid=any(array['public.crm_clients'::regclass,'public.crm_calls'::regclass,'public.crm_cases'::regclass,'public.crm_client_events'::regclass])) row_security,
    position('p.price_total <=' in pg_get_functiondef('public.crm_find_matches(jsonb)'::regprocedure))>0 hard_maximum_price,
    crm_phone_key('077 123 4567')=crm_phone_key('+94771234567') and crm_phone_key('0094771234567')=crm_phone_key('0771234567') phone_equivalence`);
  assert.ok(Object.values(result.rows[0]).every((value) => value === true), JSON.stringify(result.rows[0]));
  await client.query('rollback');
  console.log('CRM live schema verification passed:',JSON.stringify(result.rows[0]));
} catch (error) {
  console.error(error instanceof Error ? error.message : 'CRM schema verification failed');
  process.exitCode=1;
} finally {
  await client.end();
}
