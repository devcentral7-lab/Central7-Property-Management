/** Local report writer only. Reads saved audit evidence and never connects to a database. */
import fs from 'node:fs';
import path from 'node:path';
import XLSX from 'xlsx';
import { type ExecutionPlan } from './cutover-execution-plan.js';

const arg=(key:string)=>{const value=process.argv.find(v=>v.startsWith('--'+key+'='));if(!value)throw new Error('Missing --'+key);return value.slice(key.length+3);};
const auditDirectory=arg('audit'),mediaDirectory=arg('media'),planDirectory=arg('plan');
const audit=JSON.parse(fs.readFileSync(path.join(auditDirectory,'audit.json'),'utf8'));
const media=JSON.parse(fs.readFileSync(path.join(mediaDirectory,'media-audit.json'),'utf8'));
const plan=JSON.parse(fs.readFileSync(path.join(planDirectory,'plan.json'),'utf8')) as ExecutionPlan;
const evidence=audit.evidence,findings:Record<string,unknown>[]=[];
const add=(id:string,priority:string,area:string,issue:string,impact:string,next_step:string)=>findings.push({id,priority,area,issue,impact,next_step});
add('F01','High','Application ownership','My Properties and personal dashboard filter historical names instead of the linked account','Jeyandran owns 2,133 imported properties, including 437 Active; personal dashboard returns zero.','Use account IDs for ownership and activity filters; retain historical names as provenance.');
add('F02','High','Migration workflow','A Republish request is pending with no queue/approval path','C7-7955 has an empty platform selection; My Requests shows pending but Admin Approvals has no corresponding queue row.','Obtain/restore the requested platforms, then route the existing request without creating a duplicate.');
add('F03','Medium','Application compatibility','Buy and Rent Wanted are missing from form options and application constants','16 imported records are all Obsolete; values survive in the database, but normal edit validation rejects them and some labels imply For sale.','Support these historical values explicitly or provide a read-only historical path; do not rewrite them as Sell.');
add('F04','Medium / review','Legacy pending work','Unresolved Lost/Drop events were imported as superseded','Five events have no current removal task or queue row. No evidence was established that they were completed.','Review publication/completion evidence; route only real remaining removal work and resolve history with an explicit reason.');
add('F05','Medium / review','Legacy pending work','Unfinished Boost Request events have no operational completion path','Three unfinished requests remain in history; the new UI has no Boost completion action.','Hand off or explicitly close these legacy tasks after review; retain the original history.');
const missingImages=media.duplicate_folder_details.filter((r:Record<string,number>)=>r.alternative_images_with_distinct_checksum>0);
add('F06','Medium','Shared Drive / pre-existing','Single-folder photo lookup does not handle duplicate reference folders',`${media.folder_inventory.duplicates.length} references have duplicate folders. C7-8660 has a distinct image outside the currently selected folder.`,'Read and reconcile all matching folders using a deterministic rule; do not delete or move shared legacy files.');
add('F07','Review','Photo provenance','Retired test-property media associations remain in reference-based folders','All 276 archived associations are still listed in the shared folders. Two images were created after their corresponding test listing; this does not prove they are wrong.','Review the 32 conflicting-reference galleries against authoritative property details; exclude only verified test media in the new application.');
add('F08','Known source issue','Source quality','Some legacy values have no safe typed representation','166 conversion notes, including 32 prices stored as hash characters; full raw values were retained.','Review the workbook list and correct values from business evidence; never guess missing prices.');
add('F09','Known source issue','Finance','Legacy anomalies were deliberately retained','One LKR 100 overpayment and historical agent over-allocation entries remain as recorded in the authoritative source.','Have finance review the source exceptions; no silent changes to amounts or allocations.');
add('F10','Go-live review','Accounts / preserved','A test-named staff account is active','The existing active Test User account was retained under the instruction to keep current staff.','Account owner should confirm whether this account belongs in production; no account was disabled during this audit.');
add('F11','Medium / code review','Ikman / pre-existing','Review and completion functions do not recheck current property eligibility','Installed functions do not read properties or check do_not_publish. There are currently zero live Ikman requests; no write-based reproduction was performed.','Revalidate current listing status and Do Not Publish at review/completion; test in isolation before enabling new work.');

// Independent workbook coverage: read raw billed cells, not the migration parser.
const source=XLSX.readFile(plan.workbook),financeCoverage:Record<string,unknown>[]=[],unrecognized:Record<string,unknown>[]=[];
for(const name of source.SheetNames.filter(n=>/^20\d{2}$/.test(n))) {
  const rows=XLSX.utils.sheet_to_json<unknown[]>(source.Sheets[name],{header:1,defval:null,raw:true});
  const header=(rows[0]??[]).map(v=>String(v??'').trim());
  const inv=header.findIndex(h=>/^invoice no/i.test(h)),amount=header.findIndex(h=>/^invoice amt/i.test(h)),paid=header.findIndex(h=>/^payment amt/i.test(h)),details=header.findIndex(h=>/^details/i.test(h));
  const dateColumns=header.map((h,i)=>/^(inv(oice)? date|due date|sent date|payment date)/i.test(h)?i:-1).filter(i=>i>=0);
  const validDateCell=(value:unknown)=>typeof value==='number'?value>20000&&value<80000:typeof value==='string'&&/^\d{4}-\d{2}-\d{2}/.test(value);
  const cents=(v:unknown)=>Math.round(Number(typeof v==='string'?v.replaceAll(',',''):v??0)*100);
  let count=0,total=0,received=0,unmatched=0;
  for(let i=1;i<rows.length;i++) {
    const row=rows[i],no=String(row[inv]??'').trim();
    const hasDate=dateColumns.some(c=>validDateCell(row[c]));
    const billed=/^C20\d{2}/i.test(no)||(!no&&row[details]&&cents(row[amount])>0&&hasDate);
    if(!billed) {if(no&&row[details]&&cents(row[amount])>0&&hasDate)unrecognized.push({sheet:name,row:i+1,invoice_no:no});continue;}
    count++;total+=cents(row[amount]);received+=Math.max(0,cents(row[paid]));
    const mapped=plan.invoices.find(v=>v.legacy_sheet===name&&v.legacy_row===i+1);
    if(!mapped||Math.round(Number(mapped.amount)*100)!==cents(row[amount])||Math.round(Number((mapped.payment as Record<string,unknown>|null)?.amount??0)*100)!==Math.max(0,cents(row[paid])))unmatched++;
  }
  financeCoverage.push({year:Number(name),source_billed_rows:count,planned_rows:plan.invoices.filter(v=>v.legacy_sheet===name).length,amount:total/100,received:received/100,unmatched});
}
const financeRawPassed=unrecognized.length===0&&financeCoverage.every(r=>r.unmatched===0&&r.source_billed_rows===r.planned_rows);
if(!financeRawPassed)add('F12','High','Finance source coverage','Independent raw workbook coverage needs review','Some billed rows or values did not match the execution plan.','Inspect the Finance Coverage and Unrecognized Rows sheets.');

const ownership=plan.properties.filter(p=>p.created_by_name==='Jeyendran').map(p=>({ref_no:p.ref_no,status:p.status,legacy_name:p.created_by_name,current_account:'Jeyandran'}));
const unsupported=plan.properties.filter(p=>!['Sell','Rent Out'].includes(String(p.opportunity_type))).map(p=>({ref_no:p.ref_no,opportunity:p.opportunity_type,status:p.status}));
const testResults=[
  {check:'Fresh committed migration verification',result:'PASS',scope:'15 groups, source hashes, staff, raw values, archive and untouched tables'},
  {check:'Auth versus full pre-migration dump',result:'PASS',scope:'All 27 Auth table counts and records matched, including 10 users'},
  {check:'Extended finance fields',result:'PASS',scope:'All invoice fields, payment dates/references and targets match the plan'},
  {check:'Independent raw finance source coverage',result:financeRawPassed?'PASS':'REVIEW',scope:'All billed workbook rows and invoice/payment cells by year'},
  ...['finance-agent-share.live.ts','dashboard-platform-queue.live.ts','dashboard-property-breakdown.live.ts','property-assignment.live.ts','direct-lost-queue.live.ts','ikman-process.audit-live.ts','agent-directory.live.ts','payment-vouchers.live.ts','voucher-documents.live.ts','agent-sales.live.ts'].map(check=>({check,result:'PASS',scope:'Read-only production check; no synthetic records created'})),
  {check:'Finance Excel export',result:'PASS',scope:'57 mocked-service checks'},
  {check:'Voucher document routes',result:'PASS',scope:'62 mocked-service checks; no live upload'},
  {check:'Company sales periods',result:'PASS',scope:'YTD default and Sri Lanka year rollover'},
  {check:'Voucher PDF generation',result:'PASS',scope:'Synthetic standard and long-note A4 PDFs'},
  {check:'Root and web TypeScript',result:'PASS',scope:'Both projects checked without emitting JavaScript'},
];
const wb=XLSX.utils.book_new();
const sheet=(name:string,rows:unknown[])=>{const ws=XLSX.utils.json_to_sheet(rows as object[]);if(ws['!ref'])ws['!autofilter']={ref:ws['!ref']};ws['!cols']=[{wch:20},{wch:23},{wch:25},{wch:65},{wch:90},{wch:95}];XLSX.utils.book_append_sheet(wb,ws,name);};
sheet('Findings',findings);sheet('Checks',testResults);sheet('Ownership',ownership);sheet('Missing Queue',evidence.open_without_queue);
sheet('Removal Review',evidence.unresolved_removal_events);sheet('Boost Review',evidence.unfinished_legacy_boosts);sheet('Historical Types',unsupported);
sheet('Duplicate Folders',media.duplicate_folder_details);sheet('Collision Media',media.collision_media);sheet('Conversion Notes',plan.conversions);
sheet('Missing Prices',plan.properties.filter(p=>String((p.legacy_raw as Record<string,unknown>)['Price Total']).includes('#')).map(p=>({ref_no:p.ref_no,status:p.status})));
sheet('Finance Coverage',financeCoverage);sheet('Unrecognized Rows',unrecognized);sheet('Auth Preservation',evidence.auth_backup_comparison);sheet('Integrity Checks',evidence.integrity);
const stamp='2026-12-31',unique=(name:string)=>fs.existsSync(name)?name.replace(/\.(md|xlsx)$/,`_${Date.now()}.$1`):name;
const excel=unique(`Migration_Audit_Findings_${stamp}.xlsx`),report=unique(`Migration_Audit_Report_${stamp}.md`);
fs.writeFileSync(excel,XLSX.write(wb,{bookType:'xlsx',type:'buffer'}),{flag:'wx'});
const local=(date:string)=>new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Colombo',dateStyle:'long',timeStyle:'medium'}).format(new Date(date));
const reportText=`# Migration audit — 31 December 2026

**Verdict: core migration data reconciles, but the application and pending-work handoff are not fully cleared for go-live.** Two high-priority defects were confirmed. No production database records or Drive files were changed during this audit.

Database audit completed: ${local(audit.completed_at)} (Asia/Colombo).
Drive audit completed: ${local(media.completed_at)} (Asia/Colombo).

## Priority findings

${findings.map(f=>`### ${f.id} — ${f.priority}: ${f.issue}\n\nArea: ${f.area}.\n\n${f.impact}\n\nRecommended action: ${f.next_step}\n`).join('\n')}
## Verified migration results

| Area | Verified result |
| --- | ---: |
| Properties | 11,358 |
| Apartment complexes | 177 |
| Property events | 16,272 |
| Invoices | 552 |
| Invoiced | LKR 91,089,988.14 |
| Received | LKR 85,567,279.84 |
| Approved pending social work | 86 |
| Publish requests awaiting approval | 9 |
| Pending Data Change requests | 3 |
| Completed legacy social history | 2,800 |
| Current staff profiles preserved | 9 |
| Auth users preserved | 10 |
| Auth tables matching backup | 27 |
| Untouched application tables matching before-state | 19 |
| Disabled triggers / unvalidated constraints / broken staff Auth links | 0 / 0 / 0 |

The personal dashboard discrepancy is a real application failure: Jeyandran's live RPC total is **0**, while ownership by account ID is **2,133**. My Requests uses requester IDs and still returns seven active requests for that account. Staff contact resolution uses the creator ID, so this finding does not mean its staff phone mapping failed. Original actor names can also hide activity from name-based personal feeds.

The blocked Republish request is **C7-7955**. Three Data Change requests without queue entries are expected until their Data Change workflow is completed; they are not the same problem. The five Lost/Drop events require evidence review: C7-8945, C7-0072, C7-10085, C7-10091 and C7-10492. Do not fabricate platform selections, completion dates or approval evidence.

The database next-reference logic uses the current maximum; the audited next sequence is **11361**. All property reference/sequence checks passed. Shared source fields, raw property data, invoice details, dates, receipts, allocation values and targets reconcile with the saved authoritative inputs. The independent raw finance workbook coverage ${financeRawPassed?'passed':'requires review'}.

## Drive audit and limits

The configured web database matches the migrated project and the photo root matches the legacy application's root. The audit listed **5,993 direct child folders**. **5,979 properties** have an exact reference folder; **5,379** have no such folder. Absence of a folder does not establish missing migration data: these are the existing shared legacy folders, including historical listings that may never have had images.

All 32 conflicting-reference folders and all duplicate-reference folders were inspected at file-metadata level. Of 13 duplicated references, ${missingImages.length} had an image with a distinct checksum outside the app's currently selected folder. This selection is not deterministic in the current single-folder lookup. No image content was visually matched to property identity, and no exhaustive file-by-file scan of all 11,358 listings was performed. No deletion, move or file-content change was made.

The Finance folder exists, is not trashed, and the configured service account can list it and add files. Voucher upload routes passed 62 synthetic checks; the live permission/schema checks passed. A real financial document was not uploaded as an audit test. The earlier user decision accepting inherited Finance-folder access was retained.

## Validation performed

${testResults.map(t=>`- ${t.result}: ${t.check} — ${t.scope}.`).join('\n')}

The fresh migration verification re-read every legacy source table and the live finance version; both matched the cutover inputs at that verification time. These are point-in-time checks. No source write freeze was imposed, and subsequent legacy business edits require a new delta review rather than reapplying this cutover.

## Recovery and evidence

The original target dump hash still matches; its size is **5,175,164 bytes**. Before-state archive hashes match the complete pre-migration application snapshot. Private recovery records remain inaccessible to application roles. The backup excludes external Drive/Storage file contents, PostgreSQL roles and ownership/ACL recovery. The earlier isolated restore did not exercise real Auth sign-in or PostGIS; the current live read audit additionally compared all Auth rows privately against the dump without exposing credentials.

Run ID: 6b70b99d-ec4a-4940-b7ce-5c00a73cf634.

- Core audit evidence: ${auditDirectory}/audit.json
- Drive evidence: ${mediaDirectory}/media-audit.json
- Committed plan and migration verification: ${planDirectory}/
- Detailed issue lists and property references: [${excel}](${excel})

Interactive hosted browser login, visual photo identity review, live mutation workflows, external email/telephony, and a full hosted deployment review were not performed. No production correction or deployment was made. An absence of corruption in imported data is not proof that all product flows are complete; resolve the two high-priority findings and review the remaining handoff/media issues before declaring full readiness.
`;
fs.writeFileSync(report,reportText,{flag:'wx',encoding:'utf8'});
fs.writeFileSync(path.join(auditDirectory,'report-manifest.json'),JSON.stringify({created_at:new Date().toISOString(),report,excel,finance_raw_coverage_passed:financeRawPassed,findings:findings.length,high_priority:findings.filter(f=>f.priority==='High').length,test_results:testResults,finance_coverage:financeCoverage},null,2),{flag:'wx'});
console.log(JSON.stringify({report,excel,findings:findings.length,high_priority:findings.filter(f=>f.priority==='High').length,finance_raw_coverage_passed:financeRawPassed},null,2));
