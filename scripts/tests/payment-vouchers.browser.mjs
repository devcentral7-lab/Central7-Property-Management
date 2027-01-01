/** Real form, saved detail and history UI with synthetic server boundaries. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {build} from 'esbuild';
const root=fileURLToPath(new URL('../../',import.meta.url)),web=path.join(root,'web'),requireWeb=createRequire(path.join(web,'package.json'));
const {chromium}=await import(pathToFileURL(process.argv[2]).href);
const out=await fs.mkdtemp(path.join(os.tmpdir(),'central7-voucher-browser-'));
const mocks={
 navigation:`export const useSearchParams=()=>new URLSearchParams(location.search);export const usePathname=()=>location.pathname;export const useRouter=()=>({push:href=>{history.pushState(null,'',href);window.renderPage();},back:()=>history.back(),refresh:()=>{},replace:href=>{history.replaceState(null,'',href);window.renderPage();}});export function redirect(href){throw Error('REDIRECT:'+href);}export function notFound(){throw Error('NOT_FOUND');}`,
 link:`export default function Link({href,children,...props}){return <a href={href} {...props} onClick={event=>{event.preventDefault();history.pushState(null,'',href);window.renderPage();}}>{children}</a>;}`,
 auth:`export const requireProfile=async()=>({role:window.testRole||'Admin',display_name:'Actual Admin'});`,
 loader:`export const loadPaymentVoucher=async()=>window.savedVoucher;export const loadPaymentVouchers=async(q='',page=1)=>({rows:window.savedVoucher&&(!q||JSON.stringify(window.savedVoucher).toLowerCase().includes(q.toLowerCase()))?[window.savedVoucher]:[],total:window.savedVoucher?1:0,page});`,
 documents:`export const listVoucherDocuments=async()=>window.testDocuments||[];`,
 actions:`export async function savePaymentVoucher(data,key){window.submissions.push({data,key});await new Promise(resolve=>setTimeout(resolve,150));if(window.failSave)return {ok:false,error:'Could not save. Retry this submission.'};window.savedVoucher={...data,id:'10000000-0000-4000-8000-000000000001',voucher_no:'PV-2026-000001',amount:Number(data.amount),prepared_by_name:'Actual Admin',prepared_on:data.voucher_date,prepared_at:new Date().toISOString(),signature_data:'/signature.png',revision:0};return {ok:true,id:window.savedVoucher.id};}export async function updatePaymentVoucher(id,data,revision){window.edits??=[];window.edits.push({id,data,revision});if(window.failSave)return {ok:false,error:'Could not save. Retry this submission.'};window.savedVoucher={...window.savedVoucher,...data,amount:Number(data.amount),revision:revision+1,updated_by_name:'Actual Admin',updated_at:new Date().toISOString()};return {ok:true,id};}`,
};
await build({absWorkingDir:web,outfile:path.join(out,'app.js'),bundle:true,format:'iife',platform:'browser',jsx:'automatic',
 stdin:{resolveDir:web,loader:'tsx',contents:`import React from 'react';import {createRoot} from 'react-dom/client';import New from './src/app/app/finance/payment-vouchers/new/page';import Detail from './src/app/app/finance/payment-vouchers/[id]/page';import Edit from './src/app/app/finance/payment-vouchers/[id]/edit/page';import History from './src/app/app/finance/payment-vouchers/page';
 window.submissions=[];window.failSave=false;const root=createRoot(document.getElementById('root'));window.renderPage=async()=>{try{const pathname=location.pathname;const element=pathname.endsWith('/new')?await New():pathname.endsWith('/edit')?await Edit({params:Promise.resolve({id:pathname.split('/').at(-2)})}):pathname.endsWith('/payment-vouchers')?await History({searchParams:Promise.resolve(Object.fromEntries(new URLSearchParams(location.search)))}):await Detail({params:Promise.resolve({id:pathname.split('/').pop()})});root.render(element);}catch(error){root.render(<p role="alert">{error.message}</p>);}};window.renderPage();`},
 plugins:[{name:'synthetic',setup(builder){
 builder.onResolve({filter:/^(next\/(link|navigation)|@\/lib\/(auth|payment-vouchers|voucher-documents)|\.\/actions)$/},args=>({path:args.path==='next/link'?'link':args.path==='next/navigation'?'navigation':args.path.endsWith('/auth')?'auth':args.path.endsWith('/payment-vouchers')?'loader':args.path.endsWith('/voucher-documents')?'documents':'actions',namespace:'mock'}));
 builder.onLoad({filter:/.*/,namespace:'mock'},({path:name})=>({contents:mocks[name],loader:'jsx',resolveDir:web}));
 }}]});
const css=await requireWeb('postcss')([requireWeb('@tailwindcss/postcss')()]).process(await fs.readFile(path.join(web,'src/app/globals.css'),'utf8'),{from:path.join(web,'src/app/globals.css')});
const server=http.createServer(async(req,res)=>{if(req.url.startsWith('/app.js')){res.setHeader('Content-Type','text/javascript');res.end(await fs.readFile(path.join(out,'app.js')));}else if(req.url.startsWith('/app.css')){res.setHeader('Content-Type','text/css');res.end(css.css);}else if(['/signature.png','/invoice-logo.png'].includes(req.url)){res.setHeader('Content-Type','image/png');res.end(await fs.readFile(path.join(web,'public',req.url.slice(1))));}else{res.setHeader('Content-Type','text/html');res.end('<html><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><main style="padding:20px"><div id="root"></div></main><script src="/app.js"></script></body></html>');}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({headless:true,executablePath:process.env.CRM_TEST_BROWSER});
try{
 const page=await browser.newPage({viewport:{width:1280,height:1100}}),base='http://127.0.0.1:'+server.address().port,errors=[];page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(15000);
 const uploaded=new Map();let rejected=3,chunkCalls=0;
 await page.route('**/api/finance/voucher-documents**',async route=>{
  const req=route.request(),url=new URL(req.url()),docId=url.pathname.split('/').pop();
  if(req.method()==='POST'){const data=req.postDataJSON();uploaded.set(data.id,{...data,status:'pending',offset:0});await route.fulfill({json:{id:data.id,offset:0,status:'pending'}});}
  else if(req.method()==='PUT'){
   const doc=uploaded.get(docId);chunkCalls++;
   if(doc.category==='Agreement'&&rejected-->0){await route.fulfill({status:503,json:{error:'Connection interrupted. Please retry.'}});return;}
   await new Promise(resolve=>setTimeout(resolve,150));doc.offset+=req.postDataBuffer().length;if(doc.offset===doc.byte_size)doc.status='uploaded';await route.fulfill({json:{id:docId,offset:doc.offset,status:doc.status}});
  }else if(req.method()==='DELETE'){uploaded.delete(docId);await route.fulfill({json:{ok:true}});}
  else{const doc=uploaded.get(docId);await route.fulfill({json:{id:docId,offset:doc.offset,status:doc.status}});}
 });
 await page.goto(base+'/app/finance/payment-vouchers/new');await page.getByRole('heading',{name:'Payment Voucher',exact:true}).waitFor();
 assert.equal(await page.getByLabel('Name',{exact:true}).inputValue(),'Actual Admin');assert.equal(await page.getByLabel('Name',{exact:true}).getAttribute('readonly'),'');assert.equal(await page.getByAltText('Shared company signature').getAttribute('src'),'/signature.png');
 await page.getByRole('button',{name:'Prepare Payment Voucher',exact:true}).click();assert.equal(await page.evaluate(()=>window.submissions.length),0);
 await page.getByLabel('Pay to (name) *',{exact:true}).fill('Test Recipient');await page.getByLabel('Amount (LKR) *',{exact:true}).fill('12345.67');
 await page.locator('[name="payment_method"]').selectOption('Bank transfer');assert.equal(await page.locator('[name="payment_reference"]').getAttribute('required'),'');
 await page.getByRole('button',{name:'Prepare Payment Voucher',exact:true}).click();assert.equal(await page.evaluate(()=>window.submissions.length),0);
 await page.locator('[name="payment_reference"]').fill('REF-2026');await page.getByLabel('Invoice / bill no',{exact:true}).fill('INV-001');await page.getByLabel('Other',{exact:true}).check();await page.getByLabel('Other documents *',{exact:true}).fill('Signed approval');await page.getByLabel('Receipt',{exact:true}).check();await page.getByLabel('Payment description',{exact:true}).fill('Payment for maintenance.');
 const invoice=Buffer.alloc(1048593);invoice.write('%PDF-1.4\n');
 await page.getByLabel('Upload supporting documents',{exact:true}).setInputFiles({name:'supplier-invoice.pdf',mimeType:'application/pdf',buffer:invoice});
 await page.getByRole('progressbar').waitFor();assert.equal(await page.getByRole('button',{name:'Uploading documents…',exact:true}).isDisabled(),true);
 await page.getByText('Invoice / bill · 1.00 MB · Uploaded',{exact:true}).waitFor();assert.equal(await page.getByLabel('Invoice / bill',{exact:true}).isChecked(),true);assert.equal(await page.getByLabel('Invoice / bill',{exact:true}).isDisabled(),true);
 await page.getByLabel('Document category',{exact:true}).selectOption('Agreement');
 await page.getByLabel('Upload supporting documents',{exact:true}).setInputFiles({name:'agreement.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\nSynthetic agreement')});
 await page.getByText('Connection interrupted. Please retry.',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Prepare Payment Voucher',exact:true}).isDisabled(),true);
 await page.getByRole('button',{name:'Retry',exact:true}).click();await page.getByText('Agreement · 0.00 MB · Uploaded',{exact:true}).waitFor();assert.equal(await page.getByLabel('Agreement',{exact:true}).isChecked(),true);
 await page.getByText('agreement.pdf',{exact:true}).locator('..').locator('..').getByRole('button',{name:'Remove',exact:true}).click();await page.getByText('agreement.pdf',{exact:true}).waitFor({state:'hidden'});assert.equal(await page.getByLabel('Agreement',{exact:true}).isChecked(),false);assert.equal(uploaded.size,1);assert.ok(chunkCalls>=6);
 await page.getByLabel('Upload supporting documents',{exact:true}).setInputFiles({name:'unsafe.html',mimeType:'text/html',buffer:Buffer.from('<h1>invalid</h1>')});await page.getByText('Upload a PDF, JPG or PNG document',{exact:true}).waitFor();assert.equal(uploaded.size,1);
 await page.setViewportSize({width:390,height:844});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:path.join(out,'voucher-form-mobile.png'),fullPage:true});
 await page.setViewportSize({width:1280,height:1100});await page.screenshot({path:path.join(out,'voucher-form-desktop.png'),fullPage:true});
 await page.evaluate(docs=>window.testDocuments=docs,[...uploaded.values()].map(doc=>({...doc,status:'uploaded',uploaded_by_name:'Actual Admin',uploaded_at:'2026-12-31T06:00:00Z',removed_at:null})));
 await page.evaluate(()=>window.failSave=true);await page.getByRole('button',{name:'Prepare Payment Voucher',exact:true}).click();await page.getByRole('alert').getByText('Could not save. Retry this submission.').waitFor();assert.equal(await page.evaluate(()=>window.submissions.length),1);
 await page.evaluate(()=>window.failSave=false);await page.getByRole('button',{name:'Prepare Payment Voucher',exact:true}).click();await page.getByRole('heading',{name:'PV-2026-000001',exact:true}).waitFor();
 const submissions=await page.evaluate(()=>window.submissions);assert.equal(submissions.length,2);assert.equal(submissions[0].key,submissions[1].key);assert.equal(submissions[1].data.prepared_by_name,undefined);assert.deepEqual(submissions[1].data.supporting_documents,['Other','Receipt','Invoice / bill']);
 await page.getByText('LKR 12,345.67',{exact:true}).waitFor();assert.match(await page.getByRole('link',{name:'Download PDF',exact:true}).getAttribute('href'),/\/api\/finance\/payment-vouchers\/.+\/download$/);await page.getByText('Actual Admin',{exact:true}).waitFor();
 const attached=page.getByRole('heading',{name:'Supporting documents',exact:true}).locator('..');await attached.getByText('supplier-invoice.pdf',{exact:true}).waitFor();assert.match(await attached.getByRole('link',{name:'View',exact:true}).getAttribute('href'),/\/api\/finance\/voucher-documents\//);assert.match(await attached.getByRole('link',{name:'Download',exact:true}).getAttribute('href'),/\?download=1$/);
 await attached.getByText('Document history',{exact:true}).click();await attached.getByText('Uploaded by Actual Admin',{exact:false}).waitFor();
 const paper=page.getByRole('article',{name:'Payment voucher preview'}).locator('svg').first();assert.equal(await paper.getAttribute('viewBox'),'0 0 838 1185');assert.equal(await paper.locator('path[data-voucher-watermark]').getAttribute('opacity'),'0.1');assert.equal(await paper.locator('image[aria-label="Shared company signature"]').count(),1);await paper.screenshot({path:path.join(out,'voucher-paper-desktop.png')});
 await page.setViewportSize({width:390,height:844});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:path.join(out,'voucher-detail-mobile.png'),fullPage:true});
 const originalPrepared=await page.evaluate(()=>({name:window.savedVoucher.prepared_by_name,on:window.savedVoucher.prepared_on,signature:window.savedVoucher.signature_data}));
 await page.getByRole('link',{name:'Edit Voucher',exact:true}).click();await page.getByRole('heading',{name:'Edit PV-2026-000001',exact:true}).waitFor();
 assert.equal(await page.getByLabel('Pay to (name) *',{exact:true}).inputValue(),submissions[1].data.payee_name);
 assert.equal(await page.locator('input[name="amount"]').inputValue(),'12345.67');
 assert.equal(await page.getByLabel('Receipt',{exact:true}).isChecked(),true);
 await page.setViewportSize({width:390,height:844});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:path.join(out,'voucher-edit-mobile.png'),fullPage:true});
 await page.locator('input[name="payee_name"]').fill('Corrected Payee');await page.locator('input[name="amount"]').fill('25000.50');
 await page.evaluate(()=>window.failSave=true);await page.getByRole('button',{name:'Save Changes',exact:true}).click();await page.getByRole('alert').getByText('Could not save. Retry this submission.').waitFor();
 assert.equal(await page.locator('input[name="payee_name"]').inputValue(),'Corrected Payee');
 await page.evaluate(()=>window.failSave=false);await page.getByRole('button',{name:'Save Changes',exact:true}).click();await page.getByRole('heading',{name:'PV-2026-000001',exact:true}).waitFor();
 await page.getByText('LKR 25,000.50',{exact:true}).waitFor();
 assert.deepEqual(await page.evaluate(()=>({name:window.savedVoucher.prepared_by_name,on:window.savedVoucher.prepared_on,signature:window.savedVoucher.signature_data})),originalPrepared);
 assert.equal(await page.evaluate(()=>window.submissions.length),2);assert.equal(await page.evaluate(()=>window.edits.at(-1).revision),0);
 await page.getByRole('link',{name:'Back to Voucher history'}).click();await page.getByRole('heading',{name:'Payment Vouchers',exact:true}).waitFor();await page.getByRole('link',{name:'PV-2026-000001',exact:true}).waitFor();
 assert.match(await page.getByRole('link',{name:'Edit PV-2026-000001',exact:true}).getAttribute('href'),/\/edit$/);
 await page.getByLabel('Search vouchers',{exact:true}).fill('no-match');await page.getByText('No matching vouchers.',{exact:true}).waitFor();
 await page.evaluate(()=>{window.testRole='User';history.pushState(null,'','/app/finance/payment-vouchers/new');window.renderPage();});await page.getByRole('alert').getByText('REDIRECT:/app',{exact:true}).waitFor();assert.deepEqual(errors,[]);
 console.log('Payment voucher browser passed: create/edit forms, prefilled values, failed-save retry, preserved preparation/signature, updated preview, supporting documents, edit links, admin guard and mobile layout. Screenshots: '+out);
}catch(error){const pages=browser.contexts().flatMap(c=>c.pages());if(pages[0]){await pages[0].screenshot({path:path.join(out,'failure.png'),fullPage:true});console.log('Failure screenshot: '+out);}throw error;}finally{await browser.close();server.closeAllConnections();server.close();}
