/** Transactional importer. Only DATABASE_URL (the new project) can be written.
 * Legacy reads are delegated to a GET-only adapter. No legacy SQL connection exists.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { type ExecutionPlan,migrationUuid } from './cutover-execution-plan.js';
import { LegacyReader,readSnapshot } from './cutover-snapshot.js';
import { canonical,entryPoint,env,fingerprint,redact,safeError,verifyProjects,writePrivateJson,type Row } from './cutover-safety.js';
import { LOCAL_REHEARSAL_URL } from './rehearse-target-restore.js';
import { loadEnvFile } from './load-env.js';
import { compareFinance } from './cutover-finance.js';
import { verifyLiveFinanceVersion } from './find-legacy-finance.js';
import { readAuthorityPolicy } from './cutover-authority.js';

const identifier=(v:string)=>{if(!/^[a-z_][a-z0-9_]*$/.test(v))throw new Error('Unsafe SQL identifier');return `"${v}"`;};
const tableSql=(table:string)=>table.split('.').map(identifier).join('.');
export async function insertRows(db:pg.Client,table:string,rows:Row[],upsertKey?:string){
  if(!rows.length)return;
  const columns=[...new Set(rows.flatMap(row=>Object.keys(row)))];
  for(let start=0;start<rows.length;start+=250){
    const names=columns.map(identifier).join(',');
    const update=upsertKey?` on conflict (${identifier(upsertKey)}) do update set ${columns.filter(col=>col!==upsertKey&&col!=='id').map(col=>`${identifier(col)}=excluded.${identifier(col)}`).join(',')}`:'';
    await db.query(`insert into ${tableSql(table)} (${names}) select ${names} from jsonb_populate_recordset(null::${tableSql(table)},$1::jsonb) ${update}`,[JSON.stringify(rows.slice(start,start+250))]);
  }
}
async function assertNoRows(db:pg.Client,sql:string,args:unknown[],message:string){const result=await db.query(sql,args);if(result.rows.length)throw new Error(message);}
async function rowsHash(db:pg.Client,table:string){const rows=redact((await db.query(`select to_jsonb(t) record from ${tableSql(table)} t`)).rows.map(row=>row.record)) as Row[];rows.sort((a,b)=>canonical(a).localeCompare(canonical(b)));return fingerprint(rows);}
async function validateSource(plan:ExecutionPlan){
  const reader=new LegacyReader(env('LEGACY_SUPABASE_URL'),env('LEGACY_SUPABASE_SERVICE_ROLE_KEY'));
  for(const [table,hash] of Object.entries(plan.source_hashes))if(fingerprint(await reader.table(table))!==hash)throw new Error(`Legacy ${table} changed since the approved plan. Target transaction will not commit.`);
  if(compareFinance({},plan.workbook).source_fingerprint!==plan.finance_fingerprint)throw new Error('Finance workbook changed');
  await verifyLiveFinanceVersion(plan.workbook);
}

export async function performImport(db:pg.Client,plan:ExecutionPlan,backup:string,live=false,verifyBefore=true){
  const snapshot=readSnapshot(plan.snapshot_directory),planHash=fingerprint(plan);
  if(fingerprint(snapshot.manifest)!==plan.snapshot_manifest_sha256)throw new Error('Plan snapshot manifest changed');
  await db.query("set timezone='UTC'");
  await db.query('begin');
  try{
    await db.query("set local lock_timeout='15s'; set local statement_timeout='240s'");
    await db.query("select pg_advisory_xact_lock(hashtextextended('central7-legacy-cutover',0))");
    const tables=Object.keys(snapshot.manifest.target).filter(table=>table!=='public.spatial_ref_sys').sort();
    // Readers/writers cannot see partial replacements. All other target changes wait or fail.
    await db.query(`lock table ${tables.map(tableSql).join(',')} in access exclusive mode`);
    const hasLedger=(await db.query("select to_regclass('legacy_migration.runs') name")).rows[0].name;
    if(hasLedger){const done=(await db.query('select committed_at from legacy_migration.runs where plan_sha256=$1',[planHash])).rows[0];
      if(done?.committed_at){await verifyImport(db,plan);await db.query('rollback');return {already_applied:true,run_id:plan.run_id,plan_sha256:planHash};}}
    if(verifyBefore)for(const table of tables)if(await rowsHash(db,table)!==snapshot.manifest.target[table].sha256)throw new Error(`Target ${table} changed since snapshot; aborting before any replacement`);
    const triggerState=(await db.query(`select n.nspname schema,c.relname table_name,t.tgname name,t.tgenabled enabled
      from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace
      where not t.tgisinternal and n.nspname in ('public','finance') order by 1,2,3`)).rows;
    const mutable=['public.properties','public.property_status_events','public.social_media_queue','public.ikman_republish_items','finance.invoices','finance.agents'];
    await db.query(fs.readFileSync('supabase/migrations/0110_legacy_cutover_archive.sql','utf8'));
    const previous=(await db.query('select committed_at from legacy_migration.runs where plan_sha256=$1',[planHash])).rows[0];
    if(previous?.committed_at){await db.query('rollback');return {already_applied:true};}
    await db.query('insert into legacy_migration.runs(id,plan_sha256,source_project,target_project,summary,source_hashes,backup_path) values($1,$2,$3,$4,$5,$6,$7)',[plan.run_id,planHash,plan.source_project,plan.target_project,JSON.stringify(plan.summary),JSON.stringify(plan.source_hashes),backup]);
    for(const table of tables)await db.query(`insert into legacy_migration.before_state(run_id,table_name,row_count,rows)
      select $1,$2,count(*)::int,coalesce(jsonb_agg(to_jsonb(t)),'[]'::jsonb) from ${tableSql(table)} t`,[plan.run_id,table]);
    for(const [table,rows] of Object.entries(snapshot.source))await db.query('insert into legacy_migration.source_data(run_id,source_name,rows) values($1,$2,$3)',[plan.run_id,table,JSON.stringify(rows)]);
    await db.query('insert into legacy_migration.source_data(run_id,source_name,rows) values($1,$2,$3)',[plan.run_id,'Finance workbook raw cells',JSON.stringify(plan.finance_raw)]);
    await db.query('insert into legacy_migration.source_data(run_id,source_name,rows) values($1,$2,$3)',[plan.run_id,'Conversion notes',JSON.stringify(plan.conversions)]);
    // Only application triggers are suspended. FK/check constraints remain enforced throughout.
    for(const table of mutable)await db.query(`alter table ${tableSql(table)} disable trigger user`);
    console.log('Recovery before-state archived transactionally. Replacing source-authoritative records.');
    await db.query('delete from public.change_request_tasks');
    await db.query('delete from public.social_media_queue');
    await db.query('delete from public.property_status_events');
    await db.query("delete from public.social_queue_completed_tasks where source_kind='social' or ref_no=any($1::text[])",[plan.collision_refs]);
    const retired=plan.retired_property_ids;
    if(retired.length){
      await assertNoRows(db,`select id from public.crm_calls where property_id=any($1::uuid[]) union all select id from public.crm_cases where initial_property_id=any($1::uuid[]) union all select id from public.crm_options where property_id=any($1::uuid[])`,[retired],'Unexpected CRM dependencies on conflicting test properties; do not remove unrelated CRM data');
      await db.query('update finance.invoices set property_id=null where property_id=any($1::uuid[])',[retired]);
      await db.query('update public.ikman_spreadsheet_history set property_id=null where property_id=any($1::uuid[])',[retired]);
      await db.query('delete from public.ikman_republish_items where property_id=any($1::uuid[]) or ref_no=any($2::text[])',[retired,plan.collision_refs]);
      await db.query('delete from public.property_document_events where property_id=any($1::uuid[])',[retired]);
      await db.query('delete from public.property_documents where property_id=any($1::uuid[])',[retired]);
      await db.query('delete from public.property_media where property_id=any($1::uuid[])',[retired]);
      await db.query('delete from public.republish_queue where property_id=any($1::uuid[])',[retired]);
      await db.query("delete from public.audit_log where category in ('property','queue') and (subject_id=any($1::text[]) or subject_label=any($2::text[]))",[retired,plan.collision_refs]);
      await db.query('delete from public.properties where id=any($1::uuid[])',[retired]);
    }
    await insertRows(db,'public.apartment_complexes',plan.complexes,'id');
    await insertRows(db,'public.properties',plan.properties,'ref_no');
    await insertRows(db,'public.users',plan.partners,'id');
    await db.query("insert into public.app_settings(key,value,updated_at) values('cities',$1,clock_timestamp()) on conflict(key) do update set value=excluded.value,updated_at=excluded.updated_at",[JSON.stringify(plan.cities)]);
    await db.query('delete from public.apartment_complexes where not(id=any($1::uuid[]))',[plan.complexes.map(row=>row.id)]);
    await db.query(`update public.ikman_spreadsheet_history h set property_id=p.id,matched_ref_no=p.ref_no,reference_state='matched'
      from public.properties p where h.ref_no=p.ref_no and h.reference_state in ('matched','unmatched')`);
    await insertRows(db,'public.property_status_events',plan.events);
    await insertRows(db,'public.social_media_queue',plan.queues);
    await insertRows(db,'public.social_queue_completed_tasks',plan.completions.map(row=>({...row,id:migrationUuid('completion:'+String(row.source_id)+':'+String(row.completed_at))})));
    await insertRows(db,'public.change_request_tasks',plan.tasks);
    console.log('Properties, directory, full source history and pending workflows staged. Updating finance.');
    const agentNames=[...new Set([...plan.invoices.flatMap(row=>(row.agents as Row[]).map(agent=>String(agent.name))),...plan.targets.map(row=>String(row.agent))])];
    const agents=(await db.query('select id,name from finance.agents')).rows;
    const agentId=new Map(agents.map(row=>[String(row.name),row.id]));
    for(const name of agentNames)if(!agentId.has(name)){
      const id=migrationUuid('finance-agent:'+name),profile=(snapshot.target['public.profiles']??[]).find(row=>String(row.display_name).trim().toLowerCase()===name.toLowerCase());
      await db.query('insert into finance.agents(id,name,profile_id,sales_agent) values($1,$2,$3,$4)',[id,name,profile?.id??null,!['Keerthie','Sherden'].includes(name)]);agentId.set(name,id);
    }
    const existingInvoices=(await db.query('select id,invoice_no from finance.invoices')).rows;
    const invoiceId=new Map(existingInvoices.map(row=>[String(row.invoice_no),row.id]));
    const propertyId=new Map(plan.properties.map(row=>[String(row.ref_no),row.id]));
    const invoices:Row[]=plan.invoices.map(row=>{
      const {payment:_payment,agents:_agents,sheet_outstanding:_outstanding,...fields}=row;
      return {...fields,id:invoiceId.get(String(row.invoice_no))??migrationUuid('invoice:'+String(row.invoice_no)),property_id:propertyId.get(String(row.property_ref))??null,
        created_by:null,created_by_name:'Legacy system',updated_by:null,updated_by_name:null,notes:null,voided_at:null};
    });
    await db.query('delete from finance.payments');await db.query('delete from finance.invoice_agents');
    await insertRows(db,'finance.invoices',invoices,'invoice_no');
    await db.query('delete from finance.invoices where not(invoice_no=any($1::text[]))',[invoices.map(row=>row.invoice_no)]);
    const importedInvoiceId=new Map(invoices.map(row=>[String(row.invoice_no),row.id]));
    const payments=plan.invoices.filter(row=>row.payment).map(row=>({...(row.payment as Row),id:migrationUuid('payment:'+String(row.invoice_no)+':'+fingerprint(row.payment)),invoice_id:importedInvoiceId.get(String(row.invoice_no)),created_by_name:'Legacy system',notes:'Imported cumulative payment from the authoritative legacy invoice tracker'}));
    await insertRows(db,'finance.payments',payments);
    const allocations:Row[]=[];
    for(const row of plan.invoices){const byAgent=new Map<string,number>();for(const agent of row.agents as Row[])byAgent.set(String(agent.name),(byAgent.get(String(agent.name))??0)+Number(agent.amount));
      for(const [name,amount] of byAgent)allocations.push({invoice_id:importedInvoiceId.get(String(row.invoice_no)),agent_id:agentId.get(name),amount});}
    await insertRows(db,'finance.invoice_agents',allocations);
    await db.query('delete from finance.agent_targets');
    const targets=new Map<string,Row>();for(const row of plan.targets)targets.set(`${row.year}:${row.agent}`,{agent_id:agentId.get(String(row.agent)),year:row.year,target:row.target});
    await insertRows(db,'finance.agent_targets',[...targets.values()]);
    // Restore the precise original enabled/disabled state, not just ENABLE ALL.
    for(const trigger of triggerState.filter(row=>mutable.includes(`${row.schema}.${row.table_name}`))){
      const mode=trigger.enabled==='D'?'disable':trigger.enabled==='R'?'enable replica':trigger.enabled==='A'?'enable always':'enable';
      await db.query(`alter table ${tableSql(`${trigger.schema}.${trigger.table_name}`)} ${mode} trigger ${identifier(trigger.name)}`);
    }
    await verifyImport(db,plan);
    if(await rowsHash(db,'public.profiles')!==snapshot.manifest.target['public.profiles'].sha256)throw new Error('Staff accounts changed unexpectedly');
    if(live){console.log('Verifying source still matches the read-only export before committing target transaction.');await validateSource(plan);}
    await db.query(`insert into public.audit_log(category,action,actor_name,actor_kind,subject_type,subject_id,subject_label,summary,details)
      values('system','legacy_cutover','Migration','system','migration',$1,'Legacy migration','Imported authoritative legacy business data; current staff retained; legacy database unchanged',$2)`,[plan.run_id,JSON.stringify(plan.summary)]);
    await db.query('update legacy_migration.runs set committed_at=clock_timestamp() where id=$1',[plan.run_id]);
    await db.query('commit');
    return {committed:true,run_id:plan.run_id,plan_sha256:planHash,summary:plan.summary,staff_unchanged:true,legacy_writes:0};
  }catch(error){await db.query('rollback');throw error;}
}

export async function verifyImport(db:pg.Client,plan:ExecutionPlan){
  const counts=(await db.query(`select (select count(*) from properties)::int properties,(select count(*) from apartment_complexes)::int complexes,
    (select count(*) from property_status_events)::int events,(select count(*) from social_media_queue where approved_at is not null)::int approved_pending,
    (select count(*) from social_media_queue where approved_at is null)::int pending_approval,(select count(*) from finance.invoices)::int invoices,
    (select sum(amount) from finance.invoices)::numeric invoice_amount,(select sum(amount) from finance.payments)::numeric received`)).rows[0];
  for(const field of ['properties','complexes','events','approved_pending','pending_approval','invoices','invoice_amount','received'] as const)if(Number(counts[field])!==Number(plan.summary[field]))throw new Error(`Postcondition failed: ${field}`);
  for(let start=0;start<plan.properties.length;start+=500){
    const batch=plan.properties.slice(start,start+500),columns=Object.keys(batch[0]).filter(field=>!['legacy_raw'].includes(field));
    const checks=columns.map(col=>`p.${identifier(col)} is distinct from x.${identifier(col)}`).join(' or ');
    await assertNoRows(db,`select x.ref_no from jsonb_populate_recordset(null::public.properties,$1::jsonb) x left join public.properties p on p.ref_no=x.ref_no where p.id is null or ${checks}`,[JSON.stringify(batch)],'Imported property field verification failed');
  }
  for(const [table,rows] of [['public.apartment_complexes',plan.complexes],['public.property_status_events',plan.events],['public.social_media_queue',plan.queues],['public.users',plan.partners]] as const){
    for(let start=0;start<rows.length;start+=500){const batch=rows.slice(start,start+500);if(!batch.length)continue;
      const checks=Object.keys(batch[0]).filter(col=>col!=='id').map(col=>`t.${identifier(col)} is distinct from x.${identifier(col)}`).join(' or ');
      await assertNoRows(db,`select x.id from jsonb_populate_recordset(null::${tableSql(table)},$1::jsonb) x left join ${tableSql(table)} t on t.id=x.id where t.id is null or ${checks}`,[JSON.stringify(batch)],`${table} field postcondition failed`);
    }
  }
  if(fingerprint((await db.query("select value from public.app_settings where key='cities'")).rows[0]?.value)!==fingerprint(plan.cities))throw new Error('Legacy city lookup verification failed');
  for(let start=0;start<plan.invoices.length;start+=100){
    const rows=plan.invoices.slice(start,start+100);
    await assertNoRows(db,`with expected as(select v from jsonb_array_elements($1::jsonb) v)
      select v->>'invoice_no' from expected e left join finance.invoices i on i.invoice_no=e.v->>'invoice_no'
      where i.id is null or i.amount is distinct from (v->>'amount')::numeric
        or i.invoice_date is distinct from (v->>'invoice_date')::date
        or i.details is distinct from v->>'details'
        or i.customer_name is distinct from v->>'customer_name'
        or i.category is distinct from v->>'category' or i.revenue_type is distinct from v->>'revenue_type'
        or coalesce((select sum(amount) from finance.payments p where p.invoice_id=i.id),0)<>coalesce((v->'payment'->>'amount')::numeric,0)
        or coalesce((select jsonb_agg(to_jsonb(a) order by a.name) from
          (select a.name,sum(s.amount) amount from finance.invoice_agents s join finance.agents a on a.id=s.agent_id where s.invoice_id=i.id group by a.name) a),'[]'::jsonb)
          <>coalesce((select jsonb_agg(to_jsonb(a) order by a.name) from
          (select a->>'name' name,sum((a->>'amount')::numeric) amount from jsonb_array_elements(v->'agents') a group by a->>'name') a),'[]'::jsonb)`,
      [JSON.stringify(rows)],'Finance invoice/payment/allocation field verification failed');
  }
  const completed=(await db.query("select count(*)::int n from social_queue_completed_tasks where source_kind='social'")).rows[0].n;
  if(completed!==plan.completions.length)throw new Error('Legacy social completion history count mismatch');
  await assertNoRows(db,`select e.id from property_status_events e left join properties p on p.id=e.property_id where e.property_id is not null and (p.id is null or p.ref_no<>e.ref_no)`,[],'Event/property identity mismatch');
  await assertNoRows(db,`select q.id from social_media_queue q left join properties p on p.id=q.property_id where p.ref_no is distinct from q.ref_no or q.completed_at is not null`,[],'Pending queue identity/completion mismatch');
  await assertNoRows(db,`select t.id from change_request_tasks t join property_status_events e on e.id=t.request_event_id where e.ref_no<>t.ref_no`,[],'Task/request identity mismatch');
  await assertNoRows(db,`select id from ikman_spreadsheet_history h where h.property_id is not null and not exists(select 1 from properties p where p.id=h.property_id and p.ref_no=h.matched_ref_no)`,[],'Ikman spreadsheet history identity mismatch');
  const actualProfiles=(await db.query('select to_jsonb(t) record from profiles t')).rows.map(row=>row.record);
  if(actualProfiles.length!==(readSnapshot(plan.snapshot_directory).target['public.profiles']??[]).length)throw new Error('Staff count changed');
  return counts;
}

export async function executionMain(args=process.argv.slice(2)){
  const allowed=/^--(?:plan|expected-plan|backup)=.+$|^--(?:local-rehearsal|apply-target)$/;
  if(args.some(arg=>!allowed.test(arg)))throw new Error('Unknown cutover option');
  const local=args.includes('--local-rehearsal'),apply=args.includes('--apply-target');
  if(local===apply)throw new Error('Choose --local-rehearsal or --apply-target');
  const get=(name:string)=>{const values=args.filter(arg=>arg.startsWith(`--${name}=`));if(values.length!==1)throw new Error(`Exactly one --${name}= is required`);return values[0].slice(name.length+3);};
  const dir=path.resolve(get('plan')),expected=get('expected-plan'),backup=path.resolve(get('backup'));
  const plan=JSON.parse(fs.readFileSync(path.join(dir,'plan.json'),'utf8')) as ExecutionPlan;
  if(fingerprint(plan)!==expected)throw new Error('Execution plan fingerprint does not match reviewed plan');
  if(fingerprint(readAuthorityPolicy('config/migration-authority.json'))!==plan.authority_sha256)throw new Error('Business authority policy changed since plan creation');
  loadEnvFile();loadEnvFile('.env.local');
  const identity=verifyProjects(env('LEGACY_SUPABASE_URL'),env('SUPABASE_URL'),env('DATABASE_URL'));
  if(identity.source!==plan.source_project||identity.target!==plan.target_project)throw new Error('Execution project identity mismatch');
  const backupManifest=JSON.parse(fs.readFileSync(path.join(backup,'manifest.json'),'utf8'));
  if(!backupManifest.complete||backupManifest.target_project!==plan.target_project||createHash('sha256').update(fs.readFileSync(backupManifest.file)).digest('hex')!==backupManifest.sha256)throw new Error('Target recovery backup verification failed');
  if(!fs.existsSync(path.join(backup,'restore-rehearsal.json')))throw new Error('Target recovery restore rehearsal has not completed');
  if(apply){
    const rehearsal=JSON.parse(fs.readFileSync(path.join(dir,'rehearsal-result.json'),'utf8'));
    const workflow=JSON.parse(fs.readFileSync(path.join(dir,'workflow-rehearsal.json'),'utf8'));
    const atomicity=JSON.parse(fs.readFileSync(path.join(dir,'atomicity-rehearsal.json'),'utf8'));
    const currentExecutorHash=createHash('sha256').update(fs.readFileSync(new URL(import.meta.url))).digest('hex');
    if(!rehearsal.committed||rehearsal.plan_sha256!==expected||rehearsal.executor_sha256!==currentExecutorHash||!workflow.passed||workflow.plan_sha256!==expected||!atomicity.passed||atomicity.plan_sha256!==expected)throw new Error('This exact migration plan and executor have not passed their rehearsal');
    await validateSource(plan);
  }
  const db=new pg.Client(local?{connectionString:LOCAL_REHEARSAL_URL}:{connectionString:env('DATABASE_URL'),ssl:{rejectUnauthorized:false},connectionTimeoutMillis:20000});
  await db.connect();
  try{
    // PG requires enum additions to commit before the data transaction can use them.
    await db.query(fs.readFileSync('supabase/migrations/0109_legacy_opportunity_values.sql','utf8'));
    const result=await performImport(db,plan,backup,apply);
    if(!('already_applied' in result))writePrivateJson(path.join(dir,local?'rehearsal-result.json':'apply-result.json'),{...result,executor_sha256:createHash('sha256').update(fs.readFileSync(new URL(import.meta.url))).digest('hex'),completed_at:new Date().toISOString(),target:local?'localhost rehearsal':identity.target});
    console.log(JSON.stringify(result,null,2));return result;
  }finally{await db.end();}
}
if(entryPoint(import.meta.url))executionMain().catch(error=>{console.error(safeError(error));process.exitCode=1;});
