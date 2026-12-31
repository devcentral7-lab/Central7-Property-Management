/** Actual Finance server page, loader and Excel route, with synthetic database data. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {build} from 'esbuild';
const root=fileURLToPath(new URL('../../',import.meta.url)),web=path.join(root,'web'),require=createRequire(path.join(web,'package.json'));
const {chromium}=await import(pathToFileURL(process.argv[2]).href),React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),{NextRequest}=require('next/server'),ExcelJS=require('exceljs');
const out=await fs.mkdtemp(path.join(os.tmpdir(),'central7-finance-browser-')),bundle=path.join(out,'page.cjs');
await build({absWorkingDir:web,outfile:bundle,bundle:true,platform:'node',format:'cjs',jsx:'automatic',
  stdin:{contents:"export {default as FinancePage} from './src/app/app/finance/page';export {GET} from './src/app/api/finance/export/route';",resolveDir:web},
  plugins:[{name:'browser-services',setup(b){
    b.onResolve({filter:/^(react|react\/jsx-runtime|exceljs|next\/server)$/},({path:p})=>({path:require.resolve(p),external:true}));
    b.onResolve({filter:/^(next\/(link|navigation)|@\/lib\/(auth|audit|supabase\/server)|@\/components\/live-filter-form|@\/app\/app\/properties\/property-modal|\.\/quarterly-chart)$/},({path:p})=>({path:p,namespace:'mock'}));
    b.onLoad({filter:/.*/,namespace:'mock'},({path:p})=>({loader:'tsx',resolveDir:web,contents:
      p==='next/link'?'export default function Link({href,children,...props}){return <a href={href} {...props}>{children}</a>}':
      p==='next/navigation'?"export function redirect(){throw Error('Redirect')} export const useRouter=()=>({push(){}});":
      p.endsWith('/auth')?"export const requireProfile=async()=>({role:'Admin',display_name:'Admin'});export const getOptionalProfile=requireProfile;":
      p.endsWith('/audit')?'export async function logAudit(){}':
      p.endsWith('/server')?'export const createClient=async()=>globalThis.financeBrowserDb;':
      p.endsWith('/live-filter-form')?'export const LiveFilterForm=({children,...props})=><form {...props}>{children}</form>;':
      p.endsWith('/property-modal')?'export const PropertyLink=({children})=><span>{children}</span>;':'export const QuarterlyChart=()=>null;'}));
  }}]});
const api=createRequire(import.meta.url)(bundle),a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222';
const agents=[{id:a,name:'Theeban'},{id:b,name:'Jeyandran'}];
globalThis.financeBrowserDb={rpc:async(name,args)=>{
  const scoped=Boolean(args?.p_agent),amount=scoped?450000:900000;
  const invoice={id:a,invoice_no:'C2026064L',invoice_date:'2026-11-20',sent_date:null,customer_name:'Test customer',details:'Apartment sale',category:'C7 Brokering',revenue_type:'Sale',amount,paid:0,outstanding:amount,last_paid_on:null,property_ref:'C7-100',voided_at:null,agents:scoped?[{name:'Theeban',amount:450000}]:[{name:'Theeban',amount:450000},{name:'Jeyandran',amount:450000}]};
  const dashboard={invoice_count:1,totals:{invoiced:amount,received:0,outstanding:amount},by_type:[{type:'Sale',count:1,amount}],by_agent:agents.filter(row=>!scoped||row.id===a).map(row=>({...row,sales_agent:true,invoices:1,sale:450000,rental:0,other:0,total:450000,target:null})),quarterly:[],by_category_year:[]};
  return {data:name==='finance_dashboard'?dashboard:name==='finance_agents'?agents:name==='finance_years'?[2026]:name==='finance_invoice_report'?{agent_name:scoped?'Theeban':null,invoices:[invoice]}:[invoice],error:null};
}};
const styles=await require('postcss')([require('@tailwindcss/postcss')()]).process(await fs.readFile(path.join(web,'src/app/globals.css'),'utf8'),{from:path.join(web,'src/app/globals.css')});
const server=http.createServer(async(req,res)=>{try{
  const url=new URL(req.url,'http://localhost');
  if(url.pathname==='/style.css'){res.setHeader('Content-Type','text/css');res.end(styles.css);return;}
  if(url.pathname==='/api/finance/export'){
    const response=await api.GET(new NextRequest(url));res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));return;
  }
  const page=await api.FinancePage({searchParams:Promise.resolve(Object.fromEntries(url.searchParams))});
  res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><main style="padding:20px">'+renderToStaticMarkup(page)+'</main></body></html>');
}catch(error){res.writeHead(500);res.end(String(error));}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({headless:true,executablePath:process.env.CRM_TEST_BROWSER});
try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),base='http://127.0.0.1:'+server.address().port;
  const params=new URLSearchParams({agent:a,year:'2026',quarter:'4',month:'11',from:'2026-11-01',to:'2026-12-31',type:'Sale',status:'outstanding',q:'C2026064L',page:'2'});
  await page.goto(base+'/?'+params);const section=page.locator('#invoices'),table=section.locator('table');
  assert.match(await table.textContent(),/LKR 450,000/);assert.doesNotMatch(await table.textContent(),/900,000|Jeyandran/);await section.getByText(/Amounts show only Theeban/).waitFor();
  const exportLink=page.getByRole('link',{name:'Download report (Excel)'}),downloadUrl=new URL(await exportLink.getAttribute('href'),base);
  for(const [key,value] of params)if(key!=='page')assert.equal(downloadUrl.searchParams.get(key),value);assert.equal(downloadUrl.searchParams.has('page'),false);
  const [download]=await Promise.all([page.waitForEvent('download'),exportLink.click()]);const file=path.join(out,download.suggestedFilename());await download.saveAs(file);
  const workbook=new ExcelJS.Workbook();await workbook.xlsx.readFile(file);assert.equal(workbook.getWorksheet('Invoices').getCell('I6').value,450000);assert.equal(workbook.worksheets.length,5);
  await section.screenshot({path:path.join(out,'agent-invoices-desktop.png')});
  await page.setViewportSize({width:390,height:844});const mobile=section.locator('ul');assert.equal(await mobile.isVisible(),true);assert.match(await mobile.textContent(),/LKR 450,000/);assert.doesNotMatch(await mobile.textContent(),/900,000|Jeyandran/);assert.ok(await exportLink.isVisible());await section.screenshot({path:path.join(out,'agent-invoices-mobile.png')});
  await page.goto(base+'/?year=2026');await page.setViewportSize({width:1440,height:1000});assert.match(await table.textContent(),/LKR 900,000/);assert.match(await table.textContent(),/Jeyandran/);assert.equal(await section.getByText(/Amounts show only/).count(),0);
  console.log('Finance browser passed: actual desktop/mobile invoice displays, selected share and full company views, filter-preserving download link and real XLSX download. Synthetic screenshots: '+out);
}finally{await browser.close();server.close();}
