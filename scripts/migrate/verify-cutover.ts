/** Independent post-commit checks. Both database connections are read-only. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { type ExecutionPlan } from './cutover-execution-plan.js';
import { verifyImport } from './execute-cutover.js';
import { LegacyReader,readSnapshot } from './cutover-snapshot.js';
import { canonical,entryPoint,env,fingerprint,readonlyClient,redact,safeError,verifyProjects,writePrivateJson,type Row } from './cutover-safety.js';
import { verifyLiveFinanceVersion } from './find-legacy-finance.js';
import { loadEnvFile } from './load-env.js';

export async function verificationMain(args=process.argv.slice(2)) {
  if(args.length!==1||!args[0].startsWith('--plan='))throw new Error('Use --plan=<committed-plan-directory>');
  const dir=path.resolve(args[0].slice(7));
  const plan=JSON.parse(fs.readFileSync(path.join(dir,'plan.json'),'utf8')) as ExecutionPlan;
  const applied=JSON.parse(fs.readFileSync(path.join(dir,'apply-result.json'),'utf8'));
  assert.equal(applied.committed,true);assert.equal(applied.plan_sha256,fingerprint(plan));
  loadEnvFile();loadEnvFile('.env.local');
  const identity=verifyProjects(env('LEGACY_SUPABASE_URL'),env('SUPABASE_URL'),env('DATABASE_URL'));
  assert.equal(identity.target,plan.target_project);assert.equal(identity.source,plan.source_project);
  const snapshot=readSnapshot(plan.snapshot_directory),db=readonlyClient(env('DATABASE_URL'));
  const checks:string[]=[],ok=(name:string)=>checks.push(name);
  const sortedHash=(rows:Row[])=>fingerprint((redact(rows) as Row[]).sort((a,b)=>canonical(a).localeCompare(canonical(b))));
  let counts:Row={},committedAt:unknown;
  await db.connect();
  try {
    await db.query("set timezone='UTC'");await db.query('begin isolation level repeatable read read only');
    assert.equal((await db.query('show transaction_read_only')).rows[0].transaction_read_only,'on');ok('Target connection and transaction read-only');
    const ledger=(await db.query('select plan_sha256,committed_at from legacy_migration.runs where id=$1',[plan.run_id])).rows[0];
    assert.equal(ledger?.plan_sha256,fingerprint(plan));assert.ok(ledger.committed_at);committedAt=ledger.committed_at;ok('Committed run ledger matches exact plan');
    counts=await verifyImport(db,plan);ok('All imported property/complex/event/queue fields and finance invoices, payments and allocations match plan');
    for(let start=0;start<plan.properties.length;start+=500) {
      const result=await db.query(`select x->>'ref_no' from jsonb_array_elements($1::jsonb) x
        join public.properties p on p.ref_no=x->>'ref_no' where p.legacy_raw is distinct from x->'legacy_raw'`,[JSON.stringify(plan.properties.slice(start,start+500))]);
      assert.equal(result.rowCount,0);
    }
    ok('Full raw legacy property values preserved');
    const profiles=(await db.query('select to_jsonb(t) record from public.profiles t')).rows.map(row=>row.record);
    assert.equal(sortedHash(profiles),sortedHash(snapshot.target['public.profiles']));ok('Every current staff profile field unchanged');
    assert.equal(Number((await db.query('select count(*) n from change_request_tasks')).rows[0].n),plan.summary.staff_tasks);ok('Staff request history and pending tasks reconciled');
    assert.equal(Number((await db.query("select count(*) n from property_status_events where action='Data Change' and resolved_at is null")).rows[0].n),plan.summary.data_change_pending);ok('Pending data-change count reconciled');
    const archive=(await db.query('select table_name,row_count,rows from legacy_migration.before_state where run_id=$1',[plan.run_id])).rows;
    assert.equal(archive.length,Object.keys(snapshot.manifest.target).filter(name=>name!=='public.spatial_ref_sys').length);
    for(const row of archive) {assert.equal(row.row_count,snapshot.manifest.target[row.table_name].rows);assert.equal(sortedHash(row.rows),snapshot.manifest.target[row.table_name].sha256);}
    ok('Every before-state archive matches the immutable pre-migration snapshot');
    const triggers=(await db.query(`select n.nspname schema,c.relname table_name,t.tgname name,t.tgenabled enabled
      from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace
      where not t.tgisinternal and n.nspname in ('public','finance') order by 1,2,3`)).rows;
    assert.equal(triggers.filter(row=>row.enabled==='D').length,0);ok('Application triggers enabled after migration');
    for(const role of ['anon','authenticated','service_role']) {
      assert.equal((await db.query("select has_schema_privilege($1,'legacy_migration','USAGE') allowed",[role])).rows[0].allowed,false);
    }
    ok('Recovery archive inaccessible to application roles');
    // Verify untouched subsystems, including CRM data, agent directory and vouchers.
    const changed=new Set(['public.properties','public.apartment_complexes','public.property_status_events','public.social_media_queue',
      'public.social_queue_completed_tasks','public.change_request_tasks','public.users','public.app_settings','public.ikman_spreadsheet_history',
      'public.ikman_republish_items','public.property_document_events','public.property_documents','public.property_media','public.republish_queue',
      'public.audit_log','finance.invoices','finance.payments','finance.invoice_agents','finance.agents','finance.agent_targets']);
    const untouched:string[]=[];
    for(const [table,meta] of Object.entries(snapshot.manifest.target)) {
      if(changed.has(table)||table==='public.spatial_ref_sys')continue;
      if(!/^[a-z_]+\.[a-z_]+$/.test(table))throw new Error('Unsafe snapshot table');
      const rows=(await db.query(`select to_jsonb(t) record from ${table} t`)).rows.map(row=>row.record);
      assert.equal(sortedHash(rows),meta.sha256,`Unexpected change in ${table}`);untouched.push(table);
    }
    ok(`${untouched.length} untouched application tables match pre-migration hashes`);
    const admin=profiles.find(row=>row.role==='Admin'&&row.active);assert.ok(admin);
    await db.query("select set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','authenticated',true)",[admin.id]);
    const queue=(await db.query("select social_queue_page('all','',1,null,null,'') data")).rows[0].data;
    assert.equal(Number(queue.total),plan.summary.approved_pending);ok('Production social queue RPC returns expected pending work');
    assert.ok((await db.query("select admin_dashboard_bundle('2026-01-01','2027-01-01',false) data")).rows[0].data);ok('Production dashboard RPC executes successfully');
    await db.query('rollback');
  } finally {await db.end();}
  const source=new LegacyReader(env('LEGACY_SUPABASE_URL'),env('LEGACY_SUPABASE_SERVICE_ROLE_KEY'));
  for(const [table,hash] of Object.entries(plan.source_hashes))assert.equal(fingerprint(await source.table(table)),hash,`Source changed after migration: ${table}`);
  ok('All legacy source table hashes still match the pre-migration export');
  await verifyLiveFinanceVersion(plan.workbook);ok('Live legacy finance spreadsheet version unchanged');
  const result={passed:true,run_id:plan.run_id,plan_sha256:fingerprint(plan),committed_at:committedAt,verified_at:new Date().toISOString(),counts,checks,legacy_writes:0};
  writePrivateJson(path.join(dir,`post-commit-verification-${Date.now()}.json`),result);
  console.log(JSON.stringify(result,null,2));return result;
}
if(entryPoint(import.meta.url))verificationMain().catch(error=>{console.error(safeError(error));process.exitCode=1;});
