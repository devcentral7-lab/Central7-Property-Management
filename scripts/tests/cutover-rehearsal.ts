/** Validate the actual imported local rehearsal. Never connects to a hosted database. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { LOCAL_REHEARSAL_URL } from '../migrate/rehearse-target-restore.js';
import { verifyImport } from '../migrate/execute-cutover.js';
import { type ExecutionPlan } from '../migrate/cutover-execution-plan.js';
import { readSnapshot } from '../migrate/cutover-snapshot.js';
import { fingerprint,redact,type Row,writePrivateJson } from '../migrate/cutover-safety.js';

const dir=process.argv.find(arg=>arg.startsWith('--plan='))?.slice(7);if(!dir)throw new Error('--plan= required');
const plan=JSON.parse(fs.readFileSync(path.join(dir,'plan.json'),'utf8')) as ExecutionPlan;
const snapshot=readSnapshot(plan.snapshot_directory),db=new pg.Client(LOCAL_REHEARSAL_URL);await db.connect();let checks=0;
const same=(a:unknown,b:unknown)=>{assert.deepEqual(a,b);checks++;};
try{
  await db.query("set timezone='UTC'");await verifyImport(db,plan);checks+=10;
  const profiles=redact((await db.query('select to_jsonb(p) p from profiles p order by display_name')).rows.map(row=>row.p)) as Row[];
  const sorted=(rows:Row[])=>[...rows].sort((a,b)=>String(a.id).localeCompare(String(b.id)));
  same(fingerprint(sorted(profiles)),fingerprint(sorted(snapshot.target['public.profiles'])));
  same(Number((await db.query("select count(*) n from social_queue_completed_tasks where source_kind='social'")).rows[0].n),2800);
  same(Number((await db.query('select count(*) n from property_media where property_id=any($1::uuid[])',[plan.retired_property_ids])).rows[0].n),0);
  same(Number((await db.query('select count(*) n from legacy_migration.before_state where run_id=$1',[plan.run_id])).rows[0].n),Object.keys(snapshot.manifest.target).length-1);
  same(Number((await db.query("select count(*) n from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where not t.tgisinternal and t.tgenabled='D' and n.nspname in ('public','finance')")).rows[0].n),0);
  const admin=profiles.find(row=>row.role==='Admin'&&row.active);assert.ok(admin);checks++;
  await db.query('begin');await db.query("select set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','authenticated',true)",[admin.id]);
  const queue=(await db.query("select social_queue_page('all','',1,null,null,'') data")).rows[0].data;
  same(Number(queue.total),86);
  const dashboard=(await db.query("select admin_dashboard_bundle('2026-01-01','2027-01-01',false) data")).rows[0].data;
  assert.ok(dashboard&&typeof dashboard==='object');checks++;
  await db.query('rollback');
  // Inject an invalid reference into a transaction and demonstrate a complete rollback.
  const before=Number((await db.query('select count(*) n from properties')).rows[0].n);
  await db.query('begin');await assert.rejects(db.query("insert into properties(ref_no,ref_seq,contact_name,contact_phone_1,opportunity_type,property_type) values('INVALID',999999,'Synthetic','0000000000','Sell','House')"),/check constraint/);checks++;
  await db.query('rollback');same(Number((await db.query('select count(*) n from properties')).rows[0].n),before);
  // Restored checks/FKs continue rejecting invalid references after import.
  await db.query('begin');await assert.rejects(db.query("insert into finance.payments(invoice_id,amount) values('00000000-0000-0000-0000-000000000001',1)"),/foreign key/);checks++;await db.query('rollback');
  const result={passed:true,checks,plan_sha256:fingerprint(plan),validated_at:new Date().toISOString(),scope:'Actual restored local business database, field verification, staff preservation, queue RPC, admin dashboard RPC, restored constraints and rollback. PostGIS behavior and real Auth sign-in are outside this local rehearsal.'};
  writePrivateJson(path.join(dir,'workflow-rehearsal.json'),result);console.log(JSON.stringify(result));
}finally{await db.end();}
