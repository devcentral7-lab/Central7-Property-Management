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
    count(*) filter(where agent_blacklisted)::int blacklisted_agents,
    (select attnotnull from pg_attribute where attrelid='public.crm_clients'::regclass and attname='agent_blacklisted') blacklist_required,
    exists(select 1 from pg_trigger where tgrelid='public.properties'::regclass and tgname='properties_agent_blacklist' and tgenabled='O') property_blacklist_guard,
    position('Only Admins can change agent blacklist status' in pg_get_functiondef('public.crm_manage_agent(text,uuid,jsonb)'::regprocedure))>0 admin_blacklist_guard,
    position('Only Admins can activate or deactivate agents' in pg_get_functiondef('public.crm_manage_agent(text,uuid,jsonb)'::regprocedure))>0 admin_activation_guard,
    not has_function_privilege('authenticated','public.crm_manage_agent_v0089(text,uuid,jsonb)','execute') and not has_function_privilege('anon','public.crm_manage_agent_v0089(text,uuid,jsonb)','execute') private_status_implementation,
    has_function_privilege('authenticated','public.crm_agent_directory(text,text,integer,uuid)','execute') and not has_function_privilege('anon','public.crm_agent_directory(text,text,integer,uuid)','execute') directory_permissions,
    (select attnotnull from pg_attribute where attrelid='public.crm_clients'::regclass and attname='agent_active') active_required,
    to_regclass('public.crm_clients_agent_directory_idx') is not null directory_index,
    (select relrowsecurity from pg_class where oid='public.crm_clients'::regclass) row_security,
    not has_table_privilege('authenticated','public.crm_clients','insert') and not has_table_privilege('authenticated','public.crm_clients','update') no_direct_writes,
    has_function_privilege('authenticated','public.crm_manage_agent(text,uuid,jsonb)','execute') and
      has_function_privilege('authenticated','public.crm_agent_directory_summary()','execute') authenticated_rpc,
    not has_function_privilege('anon','public.crm_manage_agent(text,uuid,jsonb)','execute') and
      not has_function_privilege('anon','public.crm_agent_directory_summary()','execute') anon_rpc_denied,
    has_function_privilege('authenticated','public.search_property_agents(text)','execute') and
      not has_function_privilege('anon','public.search_property_agents(text)','execute') property_lookup_permissions,
    pg_get_function_result('public.search_property_agents(text)'::regprocedure) property_lookup_projection,
    (select bool_and(prosecdef and proconfig @> array['search_path=public, pg_temp']) from pg_proc where oid in
      ('public.crm_manage_agent(text,uuid,jsonb)'::regprocedure,'public.crm_agent_directory_summary()'::regprocedure)) secure_rpc_config
    from public.crm_clients where call_type='agent'`);
  for (const field of ['active_required', 'directory_index', 'row_security', 'no_direct_writes', 'authenticated_rpc', 'anon_rpc_denied', 'secure_rpc_config', 'property_lookup_permissions', 'blacklist_required', 'property_blacklist_guard', 'directory_permissions', 'admin_blacklist_guard', 'admin_activation_guard', 'private_status_implementation']) assert.equal(result[field], true, field);
  assert.equal(result.property_lookup_projection, 'TABLE(id uuid, name text, company_name text, phone text, phone_2 text, needs_review boolean)');
  assert.equal(result.agents, result.active_agents + result.archived_agents);
  await client.query('rollback');
  console.log('Agent directory live verification passed:', JSON.stringify(result));
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Agent directory verification failed');
  process.exitCode = 1;
} finally { await client.end(); }
