/** Read-only production migration audit; no importer or business mutation is called. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pgTool } from './backup-target.js';
import { checkTargetIntegrity } from './cutover-integrity.js';
import { type ExecutionPlan } from './cutover-execution-plan.js';
import { readSnapshot } from './cutover-snapshot.js';
import { env,fingerprint,newRunDirectory,readonlyClient,redact,safeError,verifyProjects,writePrivateJson,type Row } from './cutover-safety.js';
import { loadEnvFile } from './load-env.js';

const planDir=process.argv.find(v=>v.startsWith('--plan='))?.slice(7);
if(!planDir||process.argv.length!==3)throw new Error('Use --plan=<committed-plan-directory>');
const plan=JSON.parse(fs.readFileSync(path.join(planDir,'plan.json'),'utf8')) as ExecutionPlan;
const snapshot=readSnapshot(plan.snapshot_directory),run=newRunDirectory('migration-audits');
loadEnvFile();loadEnvFile('.env.local');
verifyProjects(env('LEGACY_SUPABASE_URL'),env('SUPABASE_URL'),env('DATABASE_URL'));
const db=readonlyClient(env('DATABASE_URL')),evidence:Row={},findings:Row[]=[];
const finding=(severity:string,title:string,data:unknown)=>findings.push({severity,title,evidence:data});
const ident=(s:string)=>{if(!/^[a-z_][a-z0-9_]*$/.test(s))throw new Error('Invalid identifier');return '"'+s+'"';};
const tableSql=(s:string)=>s.split('.').map(ident).join('.');
const copyValue=(s:string)=>s==='\\N'?null:s.replace(/\\([0-7]{1,3}|x[0-9a-fA-F]{1,2}|.)/g,(_m,c:string)=>{
  const special:Record<string,string>={b:'\b',f:'\f',n:'\n',r:'\r',t:'\t',v:'\v','\\':'\\'};
  return c in special?special[c]:/^[0-7]+$/.test(c)?String.fromCharCode(parseInt(c,8)):/^x/.test(c)?String.fromCharCode(parseInt(c.slice(1),16)):c;
});
try {
  await db.connect();await db.query("set timezone='UTC'");await db.query('begin isolation level repeatable read read only');
  evidence.transaction_read_only=(await db.query('show transaction_read_only')).rows[0].transaction_read_only;
  const target:Record<string,Row[]>={};
  for(const table of Object.keys(snapshot.manifest.target).filter(t=>t!=='public.spatial_ref_sys')) {
    target[table]=redact((await db.query(`select to_jsonb(t) record from ${tableSql(table)} t`)).rows.map(v=>v.record)) as Row[];
  }
  const integrity=checkTargetIntegrity(target);evidence.integrity=integrity.checks;
  for(const check of integrity.checks)if(check.failures)finding('review','Data integrity: '+check.check,integrity.details.filter(d=>d.check===check.check));
  evidence.schema_health=(await db.query(`select
    (select count(*)::int from pg_constraint c join pg_namespace n on n.oid=c.connamespace where n.nspname in ('public','finance') and not c.convalidated) unvalidated_constraints,
    (select count(*)::int from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','finance') and t.tgenabled='D') disabled_triggers,
    (select count(*)::int from public.profiles p left join auth.users a on a.id=p.id where a.id is null) missing_staff_auth,
    (select count(*)::int from public.properties where ref_seq<>(substring(ref_no from 4))::int) reference_sequence_mismatches,
    (select max(ref_seq)::int+1 from public.properties) next_sequence`)).rows[0];
  const profiles=target['public.profiles'];
  const hasReviews=(await db.query("select to_regclass('public.legacy_work_reviews') name")).rows[0].name;
  const reviews:Row[]=hasReviews?(await db.query('select event_id,status from public.legacy_work_reviews')).rows:[];
  const pendingReviewEvents=new Set(reviews.filter(r=>r.status==='pending').map(r=>r.event_id));
  evidence.legacy_work_reviews={total:reviews.length,pending:pendingReviewEvents.size};
  evidence.ownership_name_mismatches=(await db.query(`select pr.display_name,count(*)::int total,
    count(*) filter(where p.status='Active')::int active, array_agg(distinct p.created_by_name) legacy_names
    from public.properties p join public.profiles pr on pr.id=p.created_by where p.created_by_name is distinct from pr.display_name
    group by pr.display_name`)).rows;
  // Historical names are provenance, not a defect when account-ID ownership works.
  const creatorNames=new Set(profiles.map(p=>p.display_name));
  evidence.historical_unmapped_owners=Object.entries(target['public.properties'].filter(p=>!p.created_by&&!creatorNames.has(p.created_by_name)).reduce((a:Record<string,number>,p)=>{a[String(p.created_by_name)]=(a[String(p.created_by_name)]??0)+1;return a;},{}));
  const queues=target['public.social_media_queue'],byRef=new Map(target['public.properties'].map(p=>[p.ref_no,p]));
  evidence.queue_status_conflicts=queues.filter(q=>q.approved_at&&['Publish','New Ad Published','Republish'].includes(String(q.approved_action))&&(byRef.get(q.ref_no)?.status!=='Active'||byRef.get(q.ref_no)?.do_not_publish)).map(q=>({ref_no:q.ref_no,action:q.approved_action,status:byRef.get(q.ref_no)?.status,do_not_publish:byRef.get(q.ref_no)?.do_not_publish}));
  if((evidence.queue_status_conflicts as Row[]).length)finding('high','Approved publication queue contains inactive or Do Not Publish listings',evidence.queue_status_conflicts);
  const unresolved=target['public.property_status_events'].filter(e=>!e.resolved_at&&['Lost','Drop','Closed'].includes(String(e.action)));
  evidence.unresolved_removal_events=unresolved.map(e=>({ref_no:e.ref_no,action:e.action,occurred_at:e.occurred_at,task_status:target['public.change_request_tasks'].find(t=>t.request_event_id===e.id)?.status??null,pending_queue:queues.some(q=>q.ref_no===e.ref_no),current_status:byRef.get(e.ref_no)?.status}));
  const untrackedRemoval=unresolved.filter(e=>!pendingReviewEvents.has(e.id));
  if(untrackedRemoval.length)finding('review','Unresolved legacy removal events lack a review or current queue task',untrackedRemoval.map(e=>({ref_no:e.ref_no,action:e.action})));
  const unfinishedBoosts=target['public.property_status_events'].filter(e=>e.action==='Boost Request'&&!e.boost_completed);
  evidence.unfinished_legacy_boosts=unfinishedBoosts.map(e=>({ref_no:e.ref_no,occurred_at:e.occurred_at,assigned_to:e.assigned_to}));
  if(unfinishedBoosts.some(e=>!pendingReviewEvents.has(e.id)))finding('review','Unfinished legacy boost requests lack a completion/review path',evidence.unfinished_legacy_boosts);
  const openWithoutQueue=target['public.change_request_tasks'].filter(t=>['pending','in_progress'].includes(String(t.status))&&!t.queue_id);
  evidence.open_without_queue=openWithoutQueue.map(t=>({ref_no:t.ref_no,action:t.request_action,platforms:t.platforms,status:t.status}));
  if(openWithoutQueue.some(t=>['Publish','Republish','New Ad Published'].includes(String(t.request_action))&&!pendingReviewEvents.has(t.request_event_id)))finding('high','Republish request has no queue entry or review path',evidence.open_without_queue);
  const opportunitySettings=target['public.app_settings'].find(v=>v.key==='opportunity_types')?.value??['Sell','Rent Out'];
  const unsupported=target['public.properties'].filter(p=>!(opportunitySettings as string[]).includes(String(p.opportunity_type)));
  evidence.opportunity_form_coverage={configured:opportunitySettings,missing_values:[...new Set(unsupported.map(p=>p.opportunity_type))],affected:unsupported.length,statuses:[...new Set(unsupported.map(p=>p.status))]};
  if(unsupported.length)finding('medium','Imported opportunity values are absent from application form options and TypeScript constants',evidence.opportunity_form_coverage);
  // Every invoice column, payment date/reference and target is checked, not just totals.
  const financeFields=['invoice_date','due_date','sent_date','customer_name','details','category','revenue_type','amount','c7_booking','revenue_month','property_ref','legacy_sheet','legacy_row'];
  const financeErrors:Row[]=[];
  for(let start=0;start<plan.invoices.length;start+=100) {
    const batch=plan.invoices.slice(start,start+100);
    const rows=(await db.query(`select x.invoice_no from jsonb_populate_recordset(null::finance.invoices,$1::jsonb) x
      join finance.invoices i on i.invoice_no=x.invoice_no where ${financeFields.map(c=>`i.${ident(c)} is distinct from x.${ident(c)}`).join(' or ')}`,[JSON.stringify(batch)])).rows;
    financeErrors.push(...rows);
  }
  const paidById=new Map(target['finance.invoices'].map(i=>[i.invoice_no,i.id]));
  for(const inv of plan.invoices.filter(i=>i.payment)) {
    const payments=target['finance.payments'].filter(p=>p.invoice_id===paidById.get(inv.invoice_no)),expected=inv.payment as Row;
    const current=payments[0];
    if(payments.length!==1||Number(current?.amount)!==Number(expected.amount)||current?.paid_on!==expected.paid_on||current?.reference!==expected.reference)financeErrors.push({invoice_no:inv.invoice_no,payment_mismatch:true});
  }
  for(const expected of plan.targets)if(!target['finance.agent_targets'].some(t=>t.year===expected.year&&Number(t.target)===Number(expected.target)&&target['finance.agents'].some(a=>a.id===t.agent_id&&a.name===expected.agent)))financeErrors.push({target_mismatch:true,year:expected.year,agent:expected.agent});
  evidence.full_finance_field_errors=financeErrors;if(financeErrors.length)finding('high','Additional finance fields differ from the authoritative plan',financeErrors);
  const authOrphan=(await db.query('select count(*)::int n from auth.users a where not exists(select 1 from profiles p where p.id=a.id)')).rows[0].n;
  evidence.auth_users_without_staff_profile=authOrphan;
  const reviewDefinition=(await db.query("select pg_get_functiondef('public.review_ikman_request(uuid,boolean,text)'::regprocedure) definition")).rows[0].definition as string;
  const completionDefinition=(await db.query("select pg_get_functiondef('public.complete_ikman_requests(uuid[])'::regprocedure) definition")).rows[0].definition as string;
  evidence.ikman_current_eligibility_checks={open_requests:target['public.ikman_republish_items'].length,
    review_mentions_properties:/\bproperties\b/.test(reviewDefinition),review_checks_do_not_publish:reviewDefinition.includes('do_not_publish'),
    completion_mentions_properties:/\bproperties\b/.test(completionDefinition),completion_checks_do_not_publish:completionDefinition.includes('do_not_publish')};
  evidence.active_test_named_profiles=profiles.filter(p=>p.active&&/test|synthetic/i.test(String(p.display_name))).map(p=>({display_name:p.display_name,role:p.role}));
  evidence.personal_dashboard=[];
  for(const profile of profiles.filter(p=>p.active&&['Admin','User'].includes(String(p.role)))) {
    await db.query('set local role authenticated');await db.query("select set_config('request.jwt.claim.sub',$1,true)",[profile.id]);
    const data=(await db.query("select my_dashboard_summary()->'totals'->>'total' total")).rows[0];
    (evidence.personal_dashboard as Row[]).push({name:profile.display_name,rpc_total:Number(data.total),owned_by_id:target['public.properties'].filter(p=>p.created_by===profile.id).length});
    const requests=(await db.query("select my_requests_page('all')->'tabs' tabs")).rows[0].tabs;
    (evidence.personal_dashboard as Row[]).at(-1)!.requests=requests;
    await db.query('reset role');
  }
  const brokenOwnership=(evidence.personal_dashboard as Row[]).filter(p=>p.rpc_total!==p.owned_by_id);
  if(brokenOwnership.length)finding('high','Personal dashboard does not reconcile with linked ownership',brokenOwnership);
  // Compare Auth against the full pre-migration dump without outputting credentials.
  const apply=JSON.parse(fs.readFileSync(path.join(planDir,'apply-result.json'),'utf8'));
  if(!apply.committed||apply.plan_sha256!==fingerprint(plan))throw new Error('Committed evidence mismatch');
  const backupDir=String((await db.query('select backup_path from legacy_migration.runs where id=$1',[plan.run_id])).rows[0].backup_path);
  const backup=JSON.parse(fs.readFileSync(path.join(backupDir,'manifest.json'),'utf8'));
  evidence.backup_integrity={bytes:fs.statSync(backup.file).size,hash_matches:createHash('sha256').update(fs.readFileSync(backup.file)).digest('hex')===backup.sha256,restore_evidence_present:fs.existsSync(path.join(backupDir,'restore-rehearsal.json'))};
  const dump=await pgTool('pg_restore',['--data-only','--schema=auth','--file=-',backup.file]);
  const types=(await db.query("select table_name,column_name,data_type from information_schema.columns where table_schema='auth'")).rows;
  const authChecks:Row[]=[];
  const expression=/^COPY auth\.([a-z_]+) \(([^\n]+)\) FROM stdin;\r?\n([\s\S]*?)^\\\.\r?$/gm;
  for(const match of dump.matchAll(expression)) {
    const table=match[1],columns=match[2].split(',').map(c=>c.trim().replaceAll('"',''));
    const rows=match[3].split(/\r?\n/).filter(Boolean).map(line=>Object.fromEntries(line.split('\t').map((value,i)=>{
      let parsed:unknown=copyValue(value);const type=types.find(v=>v.table_name===table&&v.column_name===columns[i])?.data_type;
      if(parsed!==null&&['json','jsonb'].includes(String(type)))parsed=JSON.parse(String(parsed));return [columns[i],parsed];
    })));
    const comparisons=columns.map(c=>`x.${ident(c)} is not distinct from a.${ident(c)}`).join(' and ');
    const currentCount=Number((await db.query(`select count(*) n from auth.${ident(table)}`)).rows[0].n);
    let unmatched=0;
    for(let start=0;start<rows.length;start+=100)unmatched+=Number((await db.query(`select count(*) n from jsonb_populate_recordset(null::auth.${ident(table)},$1::jsonb) x where not exists(select 1 from auth.${ident(table)} a where ${comparisons})`,[JSON.stringify(rows.slice(start,start+100))])).rows[0].n);
    authChecks.push({table,before:rows.length,now:currentCount,unmatched});
    if(table==='users'&&unmatched)finding('review','Auth users changed since the recovery backup; distinguish real sign-in activity from identity changes',{before:rows.length,now:currentCount,unmatched});
  }
  evidence.auth_backup_comparison=authChecks;
  if(!authChecks.some(c=>c.table==='users'))throw new Error('Auth backup verification did not locate users');
  const nextFn=(await db.query("select pg_get_functiondef('public.next_property_ref()'::regprocedure) definition")).rows[0].definition;
  evidence.reference_generation_uses_current_max=/max\(p\.ref_seq\)/i.test(nextFn);
  evidence.table_counts=Object.fromEntries(Object.entries(target).map(([table,rows])=>[table,rows.length]));
  evidence.conversion_notes=plan.conversions.reduce((a:Record<string,number>,r)=>{a[String(r.reason)]=(a[String(r.reason)]??0)+1;return a;},{});
  await db.query('rollback');
  const result={mode:'read-only',completed_at:new Date().toISOString(),run_id:plan.run_id,plan_sha256:fingerprint(plan),findings,evidence};
  writePrivateJson(path.join(run,'audit.json'),result);
  console.log(JSON.stringify({report:run,findings:findings.map(f=>({severity:f.severity,title:f.title})),schema:evidence.schema_health,ownership:evidence.ownership_name_mismatches,auth:evidence.auth_backup_comparison,backup:evidence.backup_integrity},null,2));
}catch(error){writePrivateJson(path.join(run,'FAILED.json'),{complete:false,error:safeError(error)});console.error(safeError(error));process.exitCode=1;}
finally{await db.end();}
