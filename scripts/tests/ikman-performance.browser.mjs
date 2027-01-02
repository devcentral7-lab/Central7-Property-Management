/** Actual Ikman approval fields and six-column report, using synthetic services. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
const root = fileURLToPath(new URL('../../', import.meta.url)), web = path.join(root, 'web'), require = createRequire(path.join(web, 'package.json'));
const { chromium } = await import(pathToFileURL(process.argv[2]).href);
const out = await fs.mkdtemp(path.join(os.tmpdir(), 'central7-ikman-performance-'));
const mocks = {
  navigation: `export const useRouter=()=>({refresh(){window.refreshes++;}});`,
  link: `export default function Link({href,children,...props}){return <a href={href} {...props}>{children}</a>;}`,
  property: `export const PropertyLink=({refNo,children})=><a href={'/app/properties/'+refNo}>{children}</a>;`,
  filter: `export const LiveFilterForm=({children,...props})=><form {...props}>{children}</form>;`,
  performance: `export const fixture={ref_no:'C7-100',description:'Apartment · Sell · Colombo 03',agent:'Staff',views:250,leads:7,published_count:10,completed_count:2,publication_total_known:true,revision:1,updated_at:'2027-01-02T01:00:00Z',updated_by_name:'Admin'};
    export const loadIkmanPerformance=async()=>[fixture];
    export const loadIkmanPerformancePage=async()=>({rows:new URLSearchParams(location.search).has('empty')?[]:[fixture,{...fixture,ref_no:'C7-101',views:null,leads:0,published_count:0,completed_count:0,publication_total_known:false}],total:52,page:1});
    export async function saveIkmanPerformance(ref,input){window.calls.push({name:'save',ref,input});if(new URLSearchParams(location.search).has('error'))return {ok:false,error:'Ad figures have changed. Refresh and try again'};return {ok:true,data:{...fixture,views:input.views,leads:input.leads,published_count:input.published,revision:input.revision+1}};}`,
  actions: `export const loadIkmanApprovalPage=async()=>({rows:[{id:'request-1',ref_no:'C7-100',owner_name:'Staff',owner_note:'Please republish',created_at:'2027-01-02T01:00:00Z',property:{property_type:'Apartment',opportunity_type:'Sell',city:'Colombo 03'}}],total:1,page:1});
    export async function reviewIkmanItem(id,approve,note,figures){window.calls.push({name:'review',id,approve,note,figures});return new URLSearchParams(location.search).has('error')?{ok:false,error:'Ad figures have changed. Refresh and try again'}:{ok:true};}
    export const decideIkmanItem=async()=>({ok:true}),forceReaskIkmanItem=async()=>({ok:true}),markIkmanRepublished=async()=>({ok:true});`,
};
await build({absWorkingDir:web,outfile:path.join(out,'app.js'),bundle:true,platform:'browser',jsx:'automatic',format:'iife',
  stdin:{resolveDir:web,loader:'tsx',contents:`import React from 'react';import {createRoot} from 'react-dom/client';import {IkmanApprovals} from './src/app/app/admin-approvals/ikman-approvals';import {IkmanPerformanceHistory} from './src/app/app/ikman-republish/performance-history';window.calls=[];window.refreshes=0;Promise.all([IkmanApprovals({q:'',page:1}),IkmanPerformanceHistory({q:'C7',status:'republished',page:1})]).then(([approvals,history])=>createRoot(document.getElementById('root')).render(<main className="space-y-8 p-5"><section aria-label="Approvals">{approvals}</section>{history}</main>));`},
  plugins:[{name:'services',setup(builder){
    builder.onResolve({filter:/(^\.\/|ikman-republish\/)performance-actions$/},()=>({path:'performance',namespace:'mock'}));
    builder.onResolve({filter:/(^\.\/|ikman-republish\/)actions$/},()=>({path:'actions',namespace:'mock'}));
    builder.onResolve({filter:/^(next\/(link|navigation)|@\/app\/app\/properties\/property-modal|@\/components\/live-filter-form)$/},({path:source})=>({path:source==='next/link'?'link':source==='next/navigation'?'navigation':source.endsWith('property-modal')?'property':'filter',namespace:'mock'}));
    builder.onLoad({filter:/.*/,namespace:'mock'},({path:name})=>({contents:mocks[name],loader:'jsx',resolveDir:web}));
  }}]});
const styles = await require('postcss')([require('@tailwindcss/postcss')()]).process(await fs.readFile(path.join(web,'src/app/globals.css'),'utf8'),{from:path.join(web,'src/app/globals.css')});
const server=http.createServer(async(req,res)=>{
  if(req.url.startsWith('/app.js')){res.setHeader('Content-Type','text/javascript');res.end(await fs.readFile(path.join(out,'app.js')));}
  else if(req.url.startsWith('/app.css')){res.setHeader('Content-Type','text/css');res.end(styles.css);}
  else{res.setHeader('Content-Type','text/html');res.end('<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script src="/app.js"></script></body></html>');}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({headless:true,executablePath:process.env.CRM_TEST_BROWSER});
try {
  const page=await browser.newPage({viewport:{width:1440,height:1100}}),base='http://127.0.0.1:'+server.address().port,errors=[];
  page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(10000);
  await page.goto(base);
  const approval=page.getByRole('region',{name:'Approvals'}),form=approval.getByRole('form',{name:'Ikman ad figures for C7-100'}),report=page.getByRole('region',{name:'Ikman property performance history'});
  assert.equal(await form.getByLabel('No of views',{exact:true}).inputValue(),'250');
  assert.equal(await form.getByLabel('No of leads',{exact:true}).inputValue(),'7');
  assert.equal(await form.getByLabel('Times published',{exact:true}).inputValue(),'10');
  await form.getByLabel('No of views',{exact:true}).fill('500');await form.getByLabel('No of leads',{exact:true}).fill('12');await form.getByLabel('Times published',{exact:true}).fill('15');
  await form.getByLabel('Admin review note',{exact:true}).fill('Figures checked');await form.getByRole('button',{name:'Approve',exact:true}).click();await page.waitForFunction(()=>window.calls.length===1);
  assert.deepEqual(await page.evaluate(()=>window.calls),[{name:'review',id:'request-1',approve:true,note:'Figures checked',figures:{views:500,leads:12,published:15,revision:1,completed:2}}]);
  assert.deepEqual(await report.getByRole('columnheader').allTextContents(),['Ref No','Description of the Property','Agent','No of views','No of leads','No of times published']);
  const first=report.locator('tbody tr').first(),unknown=report.locator('tbody tr').nth(1);
  assert.deepEqual((await first.locator('td').allTextContents()).slice(0,5),['C7-100','Apartment · Sell · Colombo 03','Staff','250','7']);
  assert.equal(await unknown.locator('td').nth(3).textContent(),'Not recorded');assert.equal(await unknown.locator('td').nth(4).textContent(),'0');
  const next=new URL(await report.getByRole('link',{name:/Next/}).getAttribute('href'),base);assert.equal(next.searchParams.get('reportPage'),'2');assert.equal(next.searchParams.get('q'),'C7');assert.equal(next.searchParams.get('status'),'republished');
  await first.locator('summary').click();const historyForm=first.getByRole('form');
  await historyForm.getByLabel('No of views',{exact:true}).fill('600');await historyForm.getByRole('button',{name:'Save figures',exact:true}).click();await historyForm.getByRole('status').waitFor();
  await historyForm.getByLabel('No of views',{exact:true}).fill('601');await historyForm.getByRole('button',{name:'Save figures',exact:true}).click();await page.waitForFunction(()=>window.calls.length===3);
  assert.equal((await page.evaluate(()=>window.calls)).at(-1).input.revision,2);
  await first.locator('summary').click();await page.screenshot({path:path.join(out,'desktop.png'),fullPage:true});
  await page.setViewportSize({width:390,height:844});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.screenshot({path:path.join(out,'mobile.png'),fullPage:true});
  await page.goto(base+'?error');await form.getByRole('button',{name:'Decline',exact:true}).click();await form.getByRole('alert').waitFor();assert.equal(await page.evaluate(()=>window.refreshes),0);
  await page.goto(base+'?empty');await report.getByText('No matching property ad history.',{exact:true}).waitFor();
  assert.deepEqual(errors,[]);console.log('Ikman performance browser passed: saved figures, atomic approvals, editable six-column history, unknown versus zero, pagination, stale errors and mobile layout.');console.log('Synthetic screenshots: '+out);
} finally {await browser.close();server.close();}
