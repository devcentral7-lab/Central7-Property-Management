/** Read-only deployment checks; returns aggregate counts and schema flags only. */
import assert from 'node:assert/strict';
import pg from 'pg';
import {loadEnvFile} from '../migrate/load-env.js';
for (const file of ['.env', '.env.local', '.env.production', '.env.production.local']) loadEnvFile(file);
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is missing');
const client = new pg.Client({connectionString: process.env.DATABASE_URL, ssl: {rejectUnauthorized: false}, connectionTimeoutMillis: 15000});
try {
  await client.connect();
  await client.query('begin read only');
  const {rows: [result]} = await client.query(`select
    count(*)::int agents,
    count(*) filter(where agent_active)::int active_agents,
    count(*) filter(where not agent_active)::int archived_agents,
    count(*) filter(where agent_active and agent_phone_needs_review)::int review_agents,
    (select attnotnull from pg_attribute where attrelid='public.crm_clients'::regclass and attname='agent_active') active_required,
    to_regclass('public.crm_clients_agent_directory_idx') is not null directory_index,
    (select relrowsecurity from pg_class where oid='public.crm_clients'::regclass) row_security,
    not has_table_privilege('authenticated','public.crm_clients','insert') and not has_table_privilege('authenticated','public.crm_clients','update') no_direct_writes,
    has_function_privilege('authenticated','public.crm_manage_agent(text,uuid,jsonb)','execute') and
      has_function_privilege('authenticated','public.crm_agent_directory_summary()','execute') authenticated_rpc,
    not has_function_privilege('anon','public.crm_manage_agent(text,uuid,jsonb)','execute') and
      not has_function_privilege('anon','public.crm_agent_directory_summary()','execute') anon_rpc_denied,
    (select bool_and(prosecdef and proconfig @> array['search_path=public, pg_temp']) from pg_proc where oid in
      ('public.crm_manage_agent(text,uuid,jsonb)'::regprocedure,'public.crm_agent_directory_summary()'::regprocedure)) secure_rpc_config
    from public.crm_clients where call_type='agent'`);
  for (const field of ['active_required', 'directory_index', 'row_security', 'no_direct_writes', 'authenticated_rpc', 'anon_rpc_denied', 'secure_rpc_config']) assert.equal(result[field], true, field);
  assert.equal(result.agents, result.active_agents + result.archived_agents);
  await client.query('rollback');
  console.log('Agent directory live verification passed:', JSON.stringify(result));
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Agent directory verification failed');
  process.exitCode = 1;
} finally { await client.end(); }
