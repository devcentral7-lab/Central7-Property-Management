/** Run the actual export route and Excel builder with synthetic auth/database services. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
const root=fileURLToPath(new URL('../../',import.meta.url)),web=path.join(root,'web'),require=createRequire(path.join(web,'package.json'));
const ExcelJS=require('exceljs'),{NextRequest}=require('next/server');
const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'central7-finance-report-')),output=path.join(tmp,'report.cjs');
await build({absWorkingDir:web,outfile:output,bundle:true,platform:'node',format:'cjs',
  stdin:{contents:"export {GET} from './src/app/api/finance/export/route';export {buildFinanceWorkbook} from './src/lib/export/finance-xlsx';export {loadFinance,financeFiltersFromParams} from './src/lib/finance';",resolveDir:web},
  plugins:[{name:'services',setup(b){
    b.onResolve({filter:/^(exceljs|next\/server)$/},({path:p})=>({path:require.resolve(p),external:true}));
    b.onResolve({filter:/^@\/lib\/(auth|audit|supabase\/server)$/},({path:p})=>({path:p,namespace:'mock'}));
    b.onLoad({filter:/.*/,namespace:'mock'},({path:p})=>({contents:p.endsWith('/auth')?'export const getOptionalProfile=async()=>globalThis.financeTest.profile;':p.endsWith('/audit')?'export const logAudit=async(data)=>globalThis.financeTest.audit.push(data);':'export const createClient=async()=>globalThis.financeTest.db;',loader:'js'}));
  }}]});
const api=createRequire(import.meta.url)(output),agent='11111111-1111-4111-8111-111111111111';
let state,checks=0;const equal=(a,b)=>{assert.deepEqual(a,b);checks++;};
const base={id:'invoice',invoice_no:'C2026064L',invoice_date:'2026-11-20',sent_date:null,customer_name:'=SUM(A1:A2)',details:'Apartment sale',property_ref:'C7-100',category:'C7 Brokering',revenue_type:'Sale',amount:450000,paid:90000,outstanding:360000,last_paid_on:'2026-12-01',voided_at:null,agents:[{name:'Theeban',amount:450000}]};
function reset(profile={role:'Admin',display_name:'Admin'}){
  state=globalThis.financeTest={profile,audit:[],calls:[],invoices:[base],agent_name:'Theeban'};
  state.db={rpc:async(name,args)=>{state.calls.push({name,args});if(state.error)return {data:null,error:{message:state.error}};return {data:name==='finance_invoice_report'?{invoices:state.invoices,agent_name:state.agent_name}:name==='finance_invoice_page'?state.invoices:[],error:null};}};
}
const request=(query='')=>new NextRequest('http://localhost/api/finance/export?'+query);
const read=async(buffer)=>{const workbook=new ExcelJS.Workbook();await workbook.xlsx.load(Buffer.from(buffer));return workbook;};
for(const profile of [null,{role:'User'},{role:'Social Media Manager'}]){
  reset(profile);const response=await api.GET(request());equal(response.status,profile?403:401);equal(state.calls.length,0);equal(state.audit.length,0);equal(response.headers.get('cache-control'),'private, no-store');
}
reset();const params=new URLSearchParams({agent,year:'2026',quarter:'4',month:'11',from:'2026-11-01',to:'2026-12-31',type:'Sale',status:'outstanding',q:'C2026064L',page:'8'});
let response=await api.GET(request(params));equal(response.status,200);equal(response.headers.get('cache-control'),'private, no-store');equal(response.headers.get('content-type'),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');assert.match(response.headers.get('content-disposition'),/central7-finance-theeban-.*\.xlsx/);checks++;
equal(state.calls,[{name:'finance_invoice_report',args:{p_from:'2026-11-01',p_to:'2026-12-31',p_agent:agent,p_type:'Sale',p_status:'outstanding',p_q:'C2026064L'}}]);
let workbook=await read(await response.arrayBuffer());equal(workbook.worksheets.map(s=>s.name),['Summary','Invoices','By Agent','Quarterly','By Category']);
let sheet=workbook.getWorksheet('Invoices');equal(sheet.getCell('I6').value,450000);equal(sheet.getCell('J6').value,90000);equal(sheet.getCell('K6').value,360000);equal(sheet.getCell('H6').value,'Theeban: 450000.00');equal(sheet.getCell('C6').value,'=SUM(A1:A2)');equal(sheet.getCell('C6').type,ExcelJS.ValueType.String);equal(sheet.getCell('A6').value.toISOString(),'2026-11-20T00:00:00.000Z');equal(sheet.getCell('I6').numFmt.includes('0.00'),true);equal(sheet.views[0].ySplit,5);
equal(workbook.getWorksheet('Summary').getCell('B14').value,450000);equal(workbook.getWorksheet('By Agent').getCell('F6').value,450000);equal(workbook.getWorksheet('Quarterly').getCell('C6').value,450000);equal(state.audit[0].details.count,1);equal(state.audit[0].details.filters.q,'C2026064L');
reset();state.agent_name=null;state.invoices=[{...base,amount:900000,paid:180000,outstanding:720000,agents:[...base.agents,{name:'Jeyandran',amount:450000}]}];
response=await api.GET(request('year=2026'));workbook=await read(await response.arrayBuffer());equal(workbook.getWorksheet('Invoices').getCell('I6').value,900000);equal(workbook.getWorksheet('By Agent').rowCount,7);equal(workbook.getWorksheet('Summary').getCell('B14').value,900000);
reset();state.invoices=Array.from({length:1030},(_,i)=>({...base,invoice_no:'ROW-'+i,amount:0.1,paid:0.03,outstanding:0.07,agents:[{name:'Theeban',amount:0.1}]}));
response=await api.GET(request('year=2026&page=50'));workbook=await read(await response.arrayBuffer());equal(workbook.getWorksheet('Invoices').rowCount,1035);equal(workbook.getWorksheet('Summary').getCell('B14').value,103);equal(workbook.getWorksheet('Summary').getCell('B15').value,30.9);equal(workbook.getWorksheet('Summary').getCell('B16').value,72.1);equal(workbook.getWorksheet('By Agent').getCell('F6').value,103);equal(state.calls.length,1);
reset();state.invoices=[{...base,voided_at:'2026-12-01T00:00:00Z'}];response=await api.GET(request('status=void'));workbook=await read(await response.arrayBuffer());equal(workbook.getWorksheet('Invoices').getCell('L6').value,'Void');equal(workbook.getWorksheet('Summary').getCell('B14').value,0);equal(workbook.getWorksheet('By Agent').rowCount,5);
reset();state.invoices=[];response=await api.GET(request());workbook=await read(await response.arrayBuffer());equal(workbook.getWorksheet('Summary').getCell('B12').value,0);equal(workbook.getWorksheet('Invoices').rowCount,5);
reset();state.error='Report exceeds 10,000 invoices. Narrow the date range or filters';equal((await api.GET(request())).status,400);equal(state.audit.length,0);
reset();state.error='Database unavailable';response=await api.GET(request());equal(response.status,500);equal((await response.json()).error,'Database unavailable');equal(state.audit.length,0);
reset();await api.loadFinance(api.financeFiltersFromParams({agent,year:'2026'}),42);const call=state.calls.find(c=>c.name==='finance_invoice_page');equal(call.args.p_offset,1025);equal(call.args.p_limit,26);
reset();await api.GET(request('agent=invalid&type=invalid&status=invalid&q='+encodeURIComponent('x'.repeat(150))));equal(state.calls[0].args.p_agent,null);equal(state.calls[0].args.p_type,null);equal(state.calls[0].args.p_status,null);equal(state.calls[0].args.p_q.length,100);
console.log(`Finance Excel report passed ${checks} checks: shared shares, applied filters, all pages, 5 report sheets, numeric cents/dates, safe cell text, empty/void reports, audit, pagination and admin-only downloads.`);
