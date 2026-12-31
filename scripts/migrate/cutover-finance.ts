import fs from 'node:fs';
import path from 'node:path';
import XLSX from 'xlsx';
import { parseSheet } from './import-invoices.js';
import { equivalent, uniqueIndex, type Difference, type Issue } from './cutover-plan.js';
import { fingerprint, type Row } from './cutover-safety.js';

/** Compare the local workbook without modifying any invoices, payments or agent allocations. */
export function compareFinance(target: Record<string,Row[]>, workbook='INVOICE Tracker.xlsx') {
  const issues:Issue[]=[],differences:Difference[]=[],invoices:Row[]=[];
  if(!fs.existsSync(workbook)) return {workbook,available:false,issues:[{severity:'review' as const,area:'finance',key:workbook,reason:'Workbook unavailable. Legacy Supabase does not contain invoice data.'}],differences,invoices};
  const file=path.resolve(workbook), bytes=fs.readFileSync(file);
  const sourceManifest=path.join(path.dirname(file),'source.json');
  let verifiedLiveSource=false,sourceEvidence:Row|null=null;
  if(fs.existsSync(sourceManifest)){
    const metadata=JSON.parse(fs.readFileSync(sourceManifest,'utf8')) as Row;
    const sourceFile=metadata.source_file as Row|undefined;
    if(metadata.complete===true&&metadata.mode==='read-only'&&sourceFile?.identity==='exact legacy script spreadsheet ID'&&path.resolve(String(metadata.workbook))===file&&metadata.content_fingerprint===fingerprint(bytes.toString('base64'))){
      verifiedLiveSource=true;sourceEvidence={exported_at:metadata.exported_at,modified_at:sourceFile.modifiedTime,version:sourceFile.version,identity:sourceFile.identity};
    }else throw new Error('Finance source manifest failed verification; do not use this workbook.');
  }
  const wb=XLSX.read(bytes,{type:'buffer',raw:true});
  const parsed=wb.SheetNames.filter(name=>/^20\d{2}$/.test(name)).flatMap(name=>parseSheet(name,wb.Sheets[name]).invoices);
  if(!parsed.length)throw new Error('No valid invoices found in the finance source. Empty or incompatible workbooks cannot replace finance data.');
  const src=uniqueIndex(parsed as unknown as Row[],'invoice_no'), dst=uniqueIndex(target['finance.invoices']??[],'invoice_no');
  const duplicate=(key:string)=>issues.push({severity:'blocker',area:'finance',key,reason:'Duplicate invoice number in workbook; do not choose a row automatically'});
  src.duplicates.forEach(duplicate);
  const agents=new Map((target['finance.agents']??[]).map(row=>[String(row.id),String(row.name)]));
  const totals:Record<string,number>={source_invoices:parsed.length,target_invoices:dst.index.size,source_amount:0,target_amount:0,source_paid:0,target_paid:0};
  for(const row of target['finance.invoices']??[]) totals.target_amount+=Number(row.amount)||0;
  for(const row of target['finance.payments']??[]) totals.target_paid+=Number(row.amount)||0;
  for(const inv of parsed) {
    const current=dst.index.get(inv.invoice_no); totals.source_amount+=inv.amount; totals.source_paid+=inv.payment?.amount??0;
    let delta=0;
    const add=(field:string,a:unknown,b:unknown)=>{
      const normalize=(value:unknown)=>field.endsWith('_date')||field==='revenue_month'?String(value??'').slice(0,10):value;
      if(equivalent(normalize(a),normalize(b),field))return;delta++;
      differences.push({area:'finance',key:inv.invoice_no,field,legacy:a,current:b??null,classification:'review: preserve app invoices/payments/splits; no overwrite'});
    };
    if(current) {
      for(const field of ['invoice_date','due_date','sent_date','customer_name','details','category','revenue_type','amount','c7_booking','revenue_month','property_ref'] as const) add(field,inv[field],current[field]);
      const payments=(target['finance.payments']??[]).filter(row=>row.invoice_id===current.id);
      add('received_amount',Math.round((inv.payment?.amount??0)*100)/100,Math.round(payments.reduce((sum,row)=>sum+Number(row.amount),0)*100)/100);
      const split=(rows:{name:string;amount:number}[])=>rows.map(row=>({name:row.name.toLowerCase().trim(),amount:Number(row.amount)})).sort((a,b)=>a.name.localeCompare(b.name));
      const currentSplits=(target['finance.invoice_agents']??[]).filter(row=>row.invoice_id===current.id).map(row=>({name:agents.get(String(row.agent_id))??'(missing agent)',amount:Number(row.amount)}));
      add('agent_allocations',split(inv.agents),split(currentSplits));
    }
    if(Math.abs(inv.amount-(inv.payment?.amount??0)-inv.sheet_outstanding)>1) issues.push({severity:'review',area:'finance',key:inv.invoice_no,reason:'Workbook amount, payments and outstanding do not reconcile'});
    if(inv.agents.reduce((sum,row)=>sum+row.amount,0)>inv.amount+0.01) issues.push({severity:'review',area:'finance',key:inv.invoice_no,reason:'Legacy parser credits exceed invoice amount; shared-agent allocation needs explicit review'});
    invoices.push({invoice_no:inv.invoice_no,sheet:inv.legacy_sheet,row:inv.legacy_row,classification:src.duplicates.has(inv.invoice_no)?'blocked: duplicate invoice':!current?'source-only: review workbook freshness':delta?'shared: review differences':'shared: equal',changed_fields:delta,legacy_amount:inv.amount,current_amount:current?.amount??null,app_created_or_edited:Boolean(current?.created_by||current?.updated_by)});
  }
  for(const [key,current] of dst.index) if(!src.index.has(key))invoices.push({invoice_no:key,classification:'target-only: preserve',current_amount:current.amount});
  const modified=fs.statSync(file).mtime.toISOString();
  if(!verifiedLiveSource)issues.push({severity:'review',area:'finance',key:workbook,reason:`Workbook filesystem date ${modified}; confirm this is the final legacy finance source before any future import. No account, payment or split will be replaced.`});
  for(const key of Object.keys(totals))totals[key]=Math.round(totals[key]*100)/100;
  return {workbook:path.basename(file),available:true,verified_live_source:verifiedLiveSource,source_evidence:sourceEvidence,modified_at:modified,source_fingerprint:fingerprint(bytes.toString('base64')),totals,issues,differences,invoices};
}
