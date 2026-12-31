/** Read-only verification; never creates a financial record or uploads a file. */
import assert from 'node:assert/strict';import pg from 'pg';
import {loadEnvFile} from '../migrate/load-env.js';
loadEnvFile();loadEnvFile('.env.local');
const db=new pg.Client({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false},connectionTimeoutMillis:15000});
await db.connect();try{
 await db.query('begin isolation level repeatable read read only');
 const tables=(await db.query("select relname,relrowsecurity from pg_class where oid in ('finance.drive_settings'::regclass,'finance.voucher_upload_groups'::regclass,'finance.voucher_documents'::regclass)")).rows;
 assert.equal(tables.length,3);assert.ok(tables.every(t=>t.relrowsecurity));
 const rights=(await db.query(`select
  has_function_privilege('authenticated','finance_voucher_document_service(text,uuid,jsonb)','EXECUTE') browser_secrets,
  has_function_privilege('anon','finance_voucher_document_service(text,uuid,jsonb)','EXECUTE') public_secrets,
  has_function_privilege('service_role','finance_voucher_document_service(text,uuid,jsonb)','EXECUTE') server_access,
  has_function_privilege('authenticated','finance_drive_root()','EXECUTE') browser_config,
  has_function_privilege('authenticated','finance_create_payment_voucher_with_documents(jsonb,uuid,uuid)','EXECUTE') voucher_creation,
  has_table_privilege('authenticated','finance.voucher_documents','SELECT,INSERT,UPDATE,DELETE') direct_access`)).rows[0];
 assert.deepEqual(rights,{browser_secrets:false,public_secrets:false,server_access:true,browser_config:false,voucher_creation:true,direct_access:false});
 const counts=(await db.query(`select (select count(*)::int from finance.payment_vouchers) vouchers,(select count(*)::int from finance.voucher_documents) documents,(select exists(select 1 from finance.drive_settings)) storage_configured`)).rows[0];
 const profile=(await db.query("select id from profiles where role='Admin' and active order by id limit 1")).rows[0];assert.ok(profile);
 await db.query('set local role service_role');
 const stored=(await db.query('select finance_drive_root() root')).rows[0].root;assert.equal(Boolean(stored),counts.storage_configured);
 const folder=(await db.query("select finance_voucher_document_service('prepared',$1,$2) result",[profile.id,{request_key:'00000000-0000-4000-8000-000000000000'}])).rows[0].result;assert.equal(folder,null);
 await db.query('rollback');console.log(JSON.stringify({read_only:true,rls_enabled:true,private_session_permissions_verified:true,server_rpc_verified:true,...counts,test_vouchers_created:0}));
}finally{await db.end();}
