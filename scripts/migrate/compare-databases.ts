import fs from 'node:fs';
import path from 'node:path';
import XLSX from 'xlsx';
import { buildComparison } from './cutover-plan.js';
import { compareFinance } from './cutover-finance.js';
import { checkTargetIntegrity } from './cutover-integrity.js';
import { captureSnapshot, readSnapshot } from './cutover-snapshot.js';
import { blockLegacyWrite, entryPoint, fingerprint, newRunDirectory, safeError, writePrivateJson, type Row } from './cutover-safety.js';
import { loadEnvFile } from './load-env.js';
import { applyAuthorityPolicy, readAuthorityPolicy } from './cutover-authority.js';

export function parseCompareArgs(args:string[]) {
  blockLegacyWrite('compare-databases',args);
  const values:Record<string,string>={};let fresh=false,help=false;
  for(const arg of args) {
    if(arg==='--fresh'){fresh=true;continue;}if(arg==='--help'){help=true;continue;}
    const match=/^--(snapshot|baseline|workbook|policy)=(.+)$/.exec(arg);
    if(!match||values[match[1]])throw new Error(`Unknown or repeated comparison option: ${arg}. Use --help.`);
    values[match[1]]=match[2];
  }
  if(!help && (fresh===Boolean(values.snapshot)))throw new Error('Choose exactly one: --fresh (read both databases) or --snapshot=<directory> (offline).');
  return {fresh,help,snapshot:values.snapshot??'',baseline:values.baseline,workbook:values.workbook,policy:values.policy};
}
function tallies(rows:Row[],column='classification') {
  const result:Record<string,number>={};for(const row of rows){const key=String(row[column]??'(none)');result[key]=(result[key]??0)+1;}return result;
}
function sheetRows(rows:unknown[]):Row[] {
  return (rows as Row[]).map(row=>Object.fromEntries(Object.entries(row).map(([key,value])=>[key,value&&typeof value==='object'?JSON.stringify(value):value??''])));
}
export async function compareMain(args=process.argv.slice(2)) {
  const options=parseCompareArgs(args);
  if(options.help){console.log('Read-only migration comparison. No --apply exists.\n  npm run migrate:compare -- --fresh\n  npm run migrate:compare -- --snapshot=<immutable directory> [--baseline=<earlier immutable directory>] [--workbook=<xlsx>] [--policy=<authority JSON>]\nThe saved config/migration-authority.json is used when present. It cannot authorize database writes.');return;}
  if(options.fresh){loadEnvFile();loadEnvFile('.env.local');}
  const snapshot=readSnapshot(options.fresh?await captureSnapshot():options.snapshot);
  const baseline=options.baseline?readSnapshot(options.baseline):undefined;
  if(baseline && (baseline.manifest.source_project!==snapshot.manifest.source_project || baseline.manifest.target_project!==snapshot.manifest.target_project || baseline.manifest.completed_at>=snapshot.manifest.started_at))throw new Error('Baseline must be an earlier complete snapshot of the same two projects.');
  const rawComparison=buildComparison(snapshot,baseline),finance=compareFinance(snapshot.target,options.workbook),integrity=checkTargetIntegrity(snapshot.target);
  const policyFile=options.policy??(fs.existsSync('config/migration-authority.json')?'config/migration-authority.json':null);
  const authorityResult=policyFile?applyAuthorityPolicy(rawComparison,snapshot,readAuthorityPolicy(policyFile)):null;
  const comparison=authorityResult?.comparison??rawComparison;
  if(authorityResult){
    for(const difference of finance.differences)difference.classification=finance.verified_live_source?'resolved by user: use verified live legacy finance':'pending: verified authoritative finance source required';
    for(const invoice of finance.invoices){
      if(invoice.classification==='shared: review differences')invoice.classification=finance.verified_live_source?'resolved: use verified legacy invoice, payments and allocations':'pending: verified authoritative finance source required';
      if(invoice.classification==='target-only: preserve')invoice.classification=finance.verified_live_source?'planned: exclude target-only test invoice after archive':'pending: do not exclude invoice using an unverified source';
    }
  }
  const sourceProperties=new Map((snapshot.source.C7_Pulse_DB_Dev??[]).map(row=>[String(row['Ref No']).toUpperCase(),row]));
  const targetProperties=new Map((snapshot.target['public.properties']??[]).map(row=>[String(row.ref_no),row]));
  const collisions=rawComparison.properties.filter(row=>String(row.classification).startsWith('blocked:')).map(row=>{
    const a=sourceProperties.get(String(row.ref_no))??{},b=targetProperties.get(String(row.ref_no))??{};
    return {ref_no:row.ref_no,legacy_created_at:row.legacy_created_at,current_created_at:row.current_created_at,
      legacy_contact:a['Name of Contact'],current_contact:b.contact_name,legacy_staff:a.User,current_staff:b.created_by_name,
      legacy_type:a['Property Type'],current_type:b.property_type,legacy_opportunity:a['Opportunity Type'],current_opportunity:b.opportunity_type,
      legacy_city:a.City,current_city:b.city,legacy_price:a['Price Total'],current_price:b.price_total,
      legacy_fingerprint:row.legacy_fingerprint,current_fingerprint:row.current_fingerprint,
      decision:authorityResult?.collisionRefs.includes(String(row.ref_no))?'Use legacy listing; exclude conflicting test identity':'',reviewed_by:authorityResult?'User-confirmed source authority':'',
      note:authorityResult?'Archive/quarantine target test listing and linked records. Do not merge test dependencies into the legacy identity. No database writes authorized.':'Preserve both identities. Choose reference mapping before migration; do not overwrite or delete.'};
  });
  const report={generated_at:new Date().toISOString(),snapshot_directory:snapshot.root,snapshot_started_at:snapshot.manifest.started_at,snapshot_completed_at:snapshot.manifest.completed_at,
    snapshot_manifest_fingerprint:fingerprint(snapshot.manifest),baseline_directory:baseline?.root??null,...comparison,finance,integrity,collisions,
    authority:authorityResult?.authority??null,staff_mapping:authorityResult?.staffMapping??[],complex_link_plan:authorityResult?.complexLinkPlan??[],test_dependency_plan:authorityResult?.dependentRecords??[],
    limitations:['Comparison only. No migration has been run and no write-capable plan is produced.',
      'Two matching source reads are not a transaction. Freeze legacy writes and take new snapshots before cutover.',
      'Local snapshots cover public/finance business tables, not Auth credentials, Storage files or Google Drive document contents. They are not a full recovery backup.',
      authorityResult?'User chose legacy for business records and complexes; keep current staff accounts. Conflicting test identities and their dependencies need archival/quarantine during a future migration, not merging. No broad CRM/Drive deletion is authorized.':'Reference collisions, unknown baseline differences and complex/tower links require review. Target-only rows, staff assignments, files, CRM, Ikman history and finance edits are preserved.',
      authorityResult&&!finance.verified_live_source?'Finance source is not verified live; finance authority is recorded but replacement cannot be planned from an unverified workbook.':'Finance comparison uses the recorded source evidence; final cutover requires a fresh export and recheck.',
      'Historical events must go to a separate provenance archive in a reviewed importer, not operational property_status_events where triggers create tasks.',
      'No production restore rehearsal, execution transaction, user freeze, deployment or account provisioning was performed.'],
    source_discovery_error:snapshot.manifest.discovery_error};
  const summary={properties:tallies(comparison.properties),complexes:tallies(comparison.complexes),queues:tallies(comparison.queues),history:tallies(comparison.history),accounts:tallies(comparison.accounts),cities:tallies(comparison.cities),finance:tallies(finance.invoices),issues:tallies([...comparison.issues,...finance.issues],'severity'),integrity:tallies(integrity.checks,'result')};
  const run=newRunDirectory('migration-comparisons'),reportHash=fingerprint(report);
  writePrivateJson(path.join(run,'report.json'),report);writePrivateJson(path.join(run,'summary.json'),summary);
  const wb=XLSX.utils.book_new();
  const overview:Row[]=[{area:'Safety',classification:'Database writes performed',count:0},{area:'Safety',classification:'Apply enabled',count:'No'},{area:'Safety',classification:'Full recovery backup',count:'Not created; required before future cutover'},...Object.entries(summary).flatMap(([area,items])=>Object.entries(items).map(([classification,count])=>({area,classification,count})))];
  const sheets:Record<string,unknown[]>={'Summary':overview,'Reference Collisions':collisions,'Properties':comparison.properties,'Property Differences':comparison.differences.filter(row=>row.area.startsWith('propert')||row.area==='complex links'),'Complexes':comparison.complexes,'Complex Differences':comparison.differences.filter(row=>row.area==='complexes'),'Social Queue':comparison.queues,'Queue Differences':comparison.differences.filter(row=>row.area==='social queue'),'History':comparison.history,'Accounts':comparison.accounts,'Account Differences':comparison.differences.filter(row=>['staff','external partners'].includes(row.area)),'Cities':comparison.cities,'Finance':finance.invoices,'Finance Differences':finance.differences,'Issues':[...comparison.issues,...finance.issues],'Integrity Checks':integrity.checks,'Integrity Details':integrity.details,'Preserved Tables':comparison.protectedTables,'Coverage':comparison.coverage,'Limitations':report.limitations.map(note=>({note}))};
  if(authorityResult){
    sheets['Authority Decisions']=Object.entries(authorityResult.authority).map(([setting,value])=>({setting,value}));
    sheets['Staff Mapping']=authorityResult.staffMapping;
    sheets['Complex Link Plan']=authorityResult.complexLinkPlan;
    sheets['Test Dependencies']=authorityResult.dependentRecords;
    overview.push({area:'Authority',classification:'Business source',count:'Legacy; current staff accounts retained'}, {area:'Finance',classification:'Verified live legacy finance source',count:finance.verified_live_source?'Yes':'No - replacement remains blocked'});
  }
  for(const [name,rows] of Object.entries(sheets)) {
    const ws=XLSX.utils.json_to_sheet(sheetRows(rows));if(rows.length){ws['!autofilter']={ref:ws['!ref']!};ws['!cols']=Object.keys(rows[0] as Row).map(key=>({wch:['legacy','current','reason','classification'].includes(key)?65:Math.max(18,key.length+2)}));}
    XLSX.utils.book_append_sheet(wb,ws,name);
  }
  const stamp=report.generated_at.replace(/[:.]/g,'-');
  const preferred=path.resolve(`Migration_Readiness_Comparison_${report.generated_at.slice(0,10)}.xlsx`);
  const excel=fs.existsSync(preferred)?path.resolve(`Migration_Readiness_Comparison_${stamp}.xlsx`):preferred;
  fs.writeFileSync(excel,XLSX.write(wb,{type:'buffer',bookType:'xlsx',compression:true}),{flag:'wx',mode:0o600});
  const markdown=['# Migration readiness comparison','',`Generated: ${report.generated_at}. Database writes: **0**. Migration: **not run**.`,
    '',`Source snapshot: ${snapshot.manifest.started_at} to ${snapshot.manifest.completed_at}.`,
    '',`Baseline: ${comparison.baseline}.`,
    '',...Object.entries(summary).flatMap(([area,items])=>[`## ${area}`,'',...Object.entries(items).map(([label,count])=>`- ${label}: **${count}**`),'']),
    '## Limits and required next steps','',...report.limitations.map(note=>`- ${note}`),'',`Detailed workbook: ${path.basename(excel)}`,`Report SHA-256: ${reportHash}`,''].join('\n');
  fs.writeFileSync(path.join(run,'REPORT.md'),markdown,{flag:'wx',mode:0o600});
  writePrivateJson(path.join(run,'manifest.json'),{complete:true,mode:'comparison-only',can_apply:false,report_sha256:reportHash,snapshot_manifest_sha256:fingerprint(snapshot.manifest),workbook:excel,generated_at:report.generated_at});
  console.log(JSON.stringify({summary,report:path.join(run,'REPORT.md'),json:path.join(run,'report.json'),workbook:excel,report_sha256:reportHash},null,2));
  return {report,summary,run,excel};
}
if(entryPoint(import.meta.url))compareMain().catch(error=>{console.error(safeError(error));process.exitCode=1;});
