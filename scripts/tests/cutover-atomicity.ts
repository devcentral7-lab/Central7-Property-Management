/** Actual importer failure/retry tests; localhost only. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { LOCAL_REHEARSAL_URL } from '../migrate/rehearse-target-restore.js';
import { performImport } from '../migrate/execute-cutover.js';
import { type ExecutionPlan } from '../migrate/cutover-execution-plan.js';
import { fingerprint,type Row,writePrivateJson } from '../migrate/cutover-safety.js';
const dir=process.argv.find(arg=>arg.startsWith('--plan='))?.slice(7);if(!dir)throw new Error('--plan= required');
const plan=JSON.parse(fs.readFileSync(path.join(dir,'plan.json'),'utf8')) as ExecutionPlan;
const db=new pg.Client(LOCAL_REHEARSAL_URL);await db.connect();
async function state(){const result:Record<string,string>={};for(const table of ['properties','apartment_complexes','social_media_queue','property_status_events','change_request_tasks','profiles']){
  const rows=(await db.query(`select to_jsonb(t) row from public.${table} t order by id`)).rows.map(row=>row.row);result[table]=fingerprint(rows);}
  for(const table of ['invoices','payments'])result['finance.'+table]=fingerprint((await db.query(`select to_jsonb(t) row from finance.${table} t order by id`)).rows.map(row=>row.row));
  result.ledger=String((await db.query('select count(*) n from legacy_migration.runs')).rows[0].n);return result;}
try{
  await db.query("set timezone='UTC'");const before=await state();
  const broken=structuredClone(plan);broken.run_id=randomUUID();broken.properties[300].ref_seq=-1;
  await assert.rejects(performImport(db,broken,'synthetic-failure-rehearsal',false,false),/check constraint/);
  assert.deepEqual(await state(),before);
  const again=await performImport(db,plan,'idempotency-rehearsal',false,true);
  assert.equal(again.already_applied,true);assert.deepEqual(await state(),before);
  const result={passed:true,checks:4,plan_sha256:fingerprint(plan),validated_at:new Date().toISOString(),scope:'Actual importer injected failure after transactional archives/queue removal; exact before-state restored by rollback. Exact-plan retry verified and made no changes.'};
  writePrivateJson(path.join(dir,'atomicity-rehearsal.json'),result);console.log(JSON.stringify(result));
}finally{await db.end();}
