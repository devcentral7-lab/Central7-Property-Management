/** Target-only audit remediation. Unknown business values and Drive files are never changed. */
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { createHash } from 'node:crypto';
import { type ExecutionPlan } from './cutover-execution-plan.js';
import { LOCAL_REHEARSAL_URL } from './rehearse-target-restore.js';
import { env,entryPoint,fingerprint,verifyProjects,writePrivateJson,safeError,type Row } from './cutover-safety.js';
import { loadEnvFile } from './load-env.js';

export const auditSqlFiles=['0111_cutover_identity_and_eligibility.sql','0112_legacy_work_review.sql'];
export const remediationHash=()=>fingerprint({sql:auditSqlFiles.map(f=>fs.readFileSync(path.join('supabase/migrations',f),'utf8')),executor:fs.readFileSync(new URL(import.meta.url),'utf8')});
export async function applyAuditFixes(db:pg.Client,plan:ExecutionPlan,backup:string) {
  const requests=plan.events.filter(e=>!e.resolved_at&&(
    e.ref_no==='C7-7955'&&e.action==='Republish'||['Lost','Drop','Closed'].includes(String(e.action))||e.action==='Boost Request'&&!e.boost_completed));
  if(requests.length!==9)throw new Error('Unexpected legacy review set');
  const hash=remediationHash();
  await db.query('begin');
  try {
    await db.query("set local lock_timeout='10s'; set local statement_timeout='120s'");
    await db.query("select pg_advisory_xact_lock(hashtextextended('central7-audit-fixes',0))");
    await db.query('lock table public.properties,public.profiles,public.property_status_events,public.change_request_tasks,public.app_settings in share row exclusive mode');
    await db.query(`create table if not exists legacy_migration.audit_fix_runs(id text primary key,hash text not null,before_state jsonb not null,completed_at timestamptz);
      revoke all on legacy_migration.audit_fix_runs from public,anon,authenticated,service_role;
      alter table legacy_migration.audit_fix_runs enable row level security;`);
    const previous=(await db.query("select hash,completed_at from legacy_migration.audit_fix_runs where id='cutover-audit-v1'")).rows[0];
    if(previous) {if(previous.hash!==hash)throw new Error('A different audit fix version already ran');await db.query('rollback');return {already_applied:true,hash};}
    const committed=(await db.query('select committed_at from legacy_migration.runs where id=$1',[plan.run_id])).rows[0];
    if(!committed?.committed_at)throw new Error('Expected committed migration not found');
    const current=(await db.query('select id,ref_no,action::text,boost_completed,resolved_at from property_status_events where id=any($1::uuid[])',[requests.map(e=>e.id)])).rows;
    for(const event of requests){const actual=current.find(e=>e.id===event.id);if(!actual||actual.ref_no!==event.ref_no||actual.action!==event.action||actual.boost_completed||actual.resolved_at)throw new Error('Legacy request changed since audit; do not overwrite a new decision');}
    const preserved=async()=>fingerprint((await db.query(`select
      (select jsonb_agg(to_jsonb(p) order by p.id) from properties p) properties,
      (select jsonb_agg(to_jsonb(p) order by p.id) from finance.invoices p) invoices,
      (select jsonb_agg(to_jsonb(p) order by p.id) from finance.payments p) payments,
      (select jsonb_agg(to_jsonb(p) order by p.invoice_id,p.agent_id) from finance.invoice_agents p) allocations`)).rows[0]);
    const businessHash=await preserved();
    const before=(await db.query(`select
      (select jsonb_agg(to_jsonb(p)) from profiles p) profiles,
      (select jsonb_agg(to_jsonb(e)) from property_status_events e where id=any($1::uuid[])) events,
      (select jsonb_agg(to_jsonb(t)) from change_request_tasks t where request_event_id=any($1::uuid[])) tasks,
      (select jsonb_agg(to_jsonb(s)) from app_settings s where key='opportunity_types') settings`,[requests.map(e=>e.id)])).rows[0];
    await db.query("insert into legacy_migration.audit_fix_runs(id,hash,before_state) values('cutover-audit-v1',$1,$2)",[hash,JSON.stringify({...before,business_hash:businessHash,backup})]);
    for(const file of auditSqlFiles)await db.query(fs.readFileSync(path.join('supabase/migrations',file),'utf8').replace(/^begin;\s*$/gmi,'').replace(/^commit;\s*$/gmi,''));
    for(const event of requests) {
      const reason=event.action==='Republish'?'Confirm platforms so this request can reach admin approval.':event.action==='Boost Request'?'Confirm whether this earlier boost was completed or should be closed.':'Review the earlier removal request against the current listing and remaining platform work.';
      await db.query('insert into legacy_work_reviews(event_id,ref_no,reason) values($1,$2,$3)',[event.id,event.ref_no,reason]);
      if(event.actor_id)await db.query(`insert into change_request_tasks(request_event_id,requester_id,property_id,ref_no,request_action,request_notes,status,status_note,platforms,created_at)
        values($1,$2,$3,$4,$5,$6,'pending','Awaiting confirmation on Work Review',$7,$8)
        on conflict(request_event_id) do update set status='pending',status_note='Awaiting confirmation on Work Review',completed_at=null,updated_at=now()`,
        [event.id,event.actor_id,event.property_id,event.ref_no,event.action,event.comment,event.requested_platforms,event.occurred_at]);
    }
    const testId='41451b64-5dd6-451d-9991-cb5f39228108';
    const test=(await db.query('select display_name,role,active from profiles where id=$1',[testId])).rows[0];
    if(!test||test.display_name!=='Test User'||test.role!=='User')throw new Error('Test account identity changed; do not disable another account');
    await db.query('update profiles set active=false where id=$1',[testId]);
    if(await preserved()!==businessHash)throw new Error('Property or finance records changed during audit remediation');
    await db.query(`insert into audit_log(category,action,actor_name,actor_kind,subject_type,subject_label,summary,details)
      values('system','migration_audit_fixes','Migration remediation','system','migration','Migration audit',
      'Fixed ownership and publication guards; restored 9 legacy reviews; deactivated the test profile; deferred uncertain source values',
      $1)`,[JSON.stringify({hash,reviews:requests.map(e=>({id:e.id,ref:e.ref_no,action:e.action})),test_profile:testId,deferred:['source_prices','finance_exceptions','photo_provenance'],backup})]);
    await db.query("update legacy_migration.audit_fix_runs set completed_at=clock_timestamp() where id='cutover-audit-v1'");
    await db.query('commit');return {committed:true,hash,review_items:requests.length,test_profile_deactivated:true,properties_and_finance_unchanged:true};
  }catch(error){await db.query('rollback');throw error;}
}

export async function auditFixMain(args=process.argv.slice(2)) {
  if(args.some(v=>!/^--(plan|backup|expected)=.+$|^--(local-rehearsal|apply-target)$/.test(v)))throw new Error('Invalid option');
  const get=(name:string)=>{const vs=args.filter(v=>v.startsWith('--'+name+'='));if(vs.length!==1)throw new Error('One --'+name+' is required');return vs[0].slice(name.length+3);};
  const local=args.includes('--local-rehearsal');if(local===args.includes('--apply-target'))throw new Error('Choose exactly one target mode');
  const planDir=path.resolve(get('plan')),backup=path.resolve(get('backup')),expected=get('expected');
  if(expected!==remediationHash())throw new Error('Reviewed remediation hash changed');
  const plan=JSON.parse(fs.readFileSync(path.join(planDir,'plan.json'),'utf8')) as ExecutionPlan;
  loadEnvFile();loadEnvFile('.env.local');const identity=verifyProjects(env('LEGACY_SUPABASE_URL'),env('SUPABASE_URL'),env('DATABASE_URL'));
  if(identity.target!==plan.target_project)throw new Error('Wrong target project');
  const manifest=JSON.parse(fs.readFileSync(path.join(backup,'manifest.json'),'utf8'));
  if(!manifest.complete||manifest.target_project!==identity.target||createHash('sha256').update(fs.readFileSync(manifest.file)).digest('hex')!==manifest.sha256)throw new Error('Recovery backup verification failed');
  if(!local) {
    const proof=JSON.parse(fs.readFileSync(path.join(backup,'audit-fixes-tests.json'),'utf8'));
    if(!proof.passed||proof.hash!==expected)throw new Error('This exact remediation did not pass rehearsal');
  }
  const db=new pg.Client(local?{connectionString:LOCAL_REHEARSAL_URL}:{connectionString:env('DATABASE_URL'),ssl:{rejectUnauthorized:false},connectionTimeoutMillis:20000});
  await db.connect();try{
    const result=await applyAuditFixes(db,plan,backup);
    const artifact=path.join(backup,local?'audit-fixes-rehearsal.json':'audit-fixes-applied.json');
    if(!fs.existsSync(artifact))writePrivateJson(artifact,{...result,at:new Date().toISOString()});
    console.log(JSON.stringify(result));return result;
  }finally{await db.end();}
}
if(entryPoint(import.meta.url))auditFixMain().catch(e=>{console.error(safeError(e));process.exitCode=1;});
