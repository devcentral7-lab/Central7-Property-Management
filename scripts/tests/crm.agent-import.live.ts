/** Explicit read-only verification against the supplied local agent workbook. */
import assert from 'node:assert/strict';
import pg from 'pg';
import XLSX from 'xlsx';
import {parseAgentWorkbook} from '../migrate/crm-agent-import.js';
import {loadEnvFile} from '../migrate/load-env.js';
for(const file of ['.env','.env.local','.env.production','.env.production.local'])loadEnvFile(file);
if(!process.env.DATABASE_URL)throw new Error('DATABASE_URL is missing');
const workbook=parseAgentWorkbook(XLSX.readFile('Active Agents DB.xlsx'),'Active Agents DB.xlsx');
const client=new pg.Client({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false},connectionTimeoutMillis:15000});
try{
 await client.connect();await client.query('begin read only');
 const result=await client.query(`with expected as (
   select * from jsonb_to_recordset($1::jsonb) as incoming(key text,name text,phone text,company text,phone2 text,review boolean,source jsonb)
 ), compared as (
   select actual.id,actual.call_type,actual.agent_import_data,
     actual.customer_name=expected.name and actual.phone=expected.phone and actual.company_name=expected.company
       and actual.phone_2=expected.phone2 and actual.agent_phone_needs_review=expected.review
       and actual.agent_import_data=expected.source as matches,
     actual.agent_phone_needs_review
   from expected left join public.crm_clients actual on actual.agent_import_key=expected.key
 ) select count(id)::int imported_agents,
   sum(jsonb_array_length(agent_import_data->'rows'))::int source_rows_preserved,
   bool_and(matches) exact_workbook_match,bool_and(call_type='agent') agent_type,
   count(*) filter(where agent_phone_needs_review)::int phone_review_count,
   (select tgenabled='O' from pg_trigger where tgrelid='public.crm_clients'::regclass and tgname='crm_clients_check_phone') phone_guard_enabled,
   (select relrowsecurity from pg_class where oid='public.crm_clients'::regclass) row_security,
   not has_table_privilege('authenticated','public.crm_clients','insert') and not has_table_privilege('authenticated','public.crm_clients','update') no_direct_client_writes
   from compared`,[JSON.stringify(workbook.agents.map(a=>({key:a.key,name:a.name,phone:a.phone,company:a.company,phone2:a.phone2,review:a.needsReview,source:a.source})))]);
 const data=result.rows[0];assert.equal(data.imported_agents,workbook.agents.length);assert.equal(data.source_rows_preserved,workbook.populatedRows);
 assert.equal(data.phone_review_count,workbook.reviewRows.length);
 for(const field of ['exact_workbook_match','agent_type','phone_guard_enabled','row_security','no_direct_client_writes'])assert.equal(data[field],true,field);
 await client.query('rollback');console.log('Agent import live verification passed:',JSON.stringify(data));
}catch(error){console.error(error instanceof Error?error.message:'Agent verification failed');process.exitCode=1;}finally{await client.end();}
