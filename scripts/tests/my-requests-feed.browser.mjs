/** Actual page, decision controls and details with a changing synthetic request feed. */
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
const out=await fs.mkdtemp(path.join(os.tmpdir(),'central7-my-requests-feed-'));
const mocks={
 performance:`export const saveIkmanPerformance=async()=>({ok:true,data:{}});`,
 navigation:`export const useSearchParams=()=>new URLSearchParams(location.search);export const usePathname=()=>'/app/my-requests';export const useRouter=()=>({refresh:()=>{window.refreshes++;window.renderPage();},replace:href=>{window.history.replaceState(null,'',href);window.renderPage();}});`,
 link:`export default function Link({href,children,...props}){return <a href={href} {...props} onClick={event=>{event.preventDefault();history.pushState(null,'',href);window.renderPage();}}>{children}</a>;}`,
 property:`export const PropertyLink=({refNo,children})=><a href={'/app/properties/'+refNo}>{children}</a>;`,
 actions:`export async function decideIkmanItem(id,decision,note){window.calls.push({id,decision,note});const row=window.requests.find(row=>row.category==='ikman'&&row.task.id===id);row.task.status=decision==='Republish'?'approved_by_owner':'declined_by_owner';row.task.owner_decision=decision;row.task.owner_note=note;row.task.owner_decided_at='2026-12-30T08:00:00Z';window.renderPage();return {ok:true};}export const forceReaskIkmanItem=()=>{},markIkmanRepublished=()=>{},reviewIkmanItem=()=>{};`,
 loader:`import {myRequestStatuses} from '@/lib/my-requests-shared';export async function loadMyRequests({tab='all',status='',q='',page=1}){const statuses=myRequestStatuses(tab);status=statuses.some(option=>option.value===status)?status:'';window.feedCalls.push({tab,status,q,page});let visible=window.requests.filter(row=>(tab==='history'||(row.category==='change'?['pending','in_progress'].includes(row.task.status):row.task.status==='pending_owner'))&&(['all','history'].includes(tab)||row.category===tab));const counts=Object.fromEntries(visible.map(row=>[row.task.status,visible.filter(other=>other.task.status===row.task.status).length]));if(status)visible=visible.filter(row=>row.task.status===status);if(q)visible=visible.filter(row=>JSON.stringify(row.task).toLowerCase().includes(q.toLowerCase()));return {rows:visible,total:new URLSearchParams(location.search).has('many')?51:visible.length,page,counts,tabs:{},tab,status};}`,
};
await build({absWorkingDir:web,outfile:path.join(out,'app.js'),bundle:true,format:'iife',platform:'browser',jsx:'automatic',
 stdin:{resolveDir:web,loader:'tsx',contents:`import React from 'react';import {createRoot} from 'react-dom/client';import Page from './src/app/app/my-requests/page';
  const tasks=['pending','in_progress','completed','declined','superseded'].map((status,index)=>({category:'change',task:{id:'task-'+index,ref_no:'C7-100',request_action:'Data Change',request_notes:'Request '+index+' details',status,status_note:'Update '+index,platforms:['Facebook'],platforms_done:status==='completed'?['Facebook']:[],started_at:null,started_by_name:null,updated_by_name:'Admin',completed_at:status==='completed'?'2026-12-29T08:00:00Z':null,created_at:'2026-12-29T07:00:00Z',updated_at:'2026-12-29T08:00:00Z'}}));
  const ikman=['pending_owner','approved_by_admin','republished'].map((status,index)=>({category:'ikman',task:{id:'ikman-'+index,ref_no:'C7-'+(200+index),status,owner_decision:index?'Republish':null,owner_note:'Ikman '+index,owner_decided_at:index?'2026-12-29T08:00:00Z':null,admin_reviewed_at:index?'2026-12-29T09:00:00Z':null,admin_reviewed_by_name:index?'Real Approver':null,admin_review_note:null,admin_completed_at:status==='republished'?'2026-12-29T10:00:00Z':null,admin_completed_by_name:status==='republished'?'Real Publisher':null,created_at:'2026-12-29T07:30:00Z',property_type:'Apartment',opportunity_type:'Sell',city:'Colombo 03'}}));
  window.requests=[...ikman,...tasks];window.calls=[];window.feedCalls=[];window.refreshes=0;const app=createRoot(document.getElementById('root'));window.renderPage=()=>Page({searchParams:Promise.resolve(Object.fromEntries(new URLSearchParams(location.search)))}).then(el=>app.render(el));window.renderPage();
 `},plugins:[{name:'synthetic-services',setup(builder){
 builder.onResolve({filter:/performance-actions$/},()=>({path:'performance',namespace:'mock'}));
 builder.onResolve({filter:/^\.\/actions$/},args=>args.resolveDir.replaceAll('\\','/').endsWith('/ikman-republish')?{path:'actions',namespace:'mock'}:undefined);
  builder.onResolve({filter:/^(next\/(link|navigation)|@\/lib\/my-requests|@\/app\/app\/(properties\/property-modal|ikman-republish\/actions))$/},({path:source})=>({path:source==='next/link'?'link':source==='next/navigation'?'navigation':source.endsWith('/my-requests')?'loader':source.endsWith('/property-modal')?'property':'actions',namespace:'mock'}));
  builder.onLoad({filter:/.*/,namespace:'mock'},({path:name})=>({contents:mocks[name],loader:'jsx',resolveDir:web}));
 }}]});
const css=await requireWeb('postcss')([requireWeb('@tailwindcss/postcss')()]).process(await fs.readFile(path.join(web,'src/app/globals.css'),'utf8'),{from:path.join(web,'src/app/globals.css')});
const server=http.createServer(async(req,res)=>{if(req.url.startsWith('/app.js')){res.setHeader('Content-Type','text/javascript');res.end(await fs.readFile(path.join(out,'app.js')));}else if(req.url.startsWith('/app.css')){res.setHeader('Content-Type','text/css');res.end(css.css);}else{res.setHeader('Content-Type','text/html');res.end('<html><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><main style="padding:20px"><div id="root"></div></main><script src="/app.js"></script></body></html>');}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({headless:true,executablePath:process.env.CRM_TEST_BROWSER});
try{
 const page=await browser.newPage({viewport:{width:1280,height:1000}}),base='http://127.0.0.1:'+server.address().port;
 const errors=[];page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(10000);
 await page.goto(base);await page.getByRole('heading',{name:'My Requests',exact:true}).waitFor();
 const tabs=page.getByRole('navigation',{name:'Request categories'});
 assert.deepEqual(await tabs.getByRole('link').allTextContents(),['All','Change Requests','Ikman Republish Requests','History']);
 assert.equal(await page.getByRole('listitem').count(),3);assert.equal(await page.getByLabel('Status',{exact:true}).locator('option[value="completed"]').count(),0);
 await tabs.getByRole('link',{name:'Change Requests',exact:true}).click();await page.waitForFunction(()=>new URLSearchParams(location.search).get('tab')==='change');assert.equal(await page.getByRole('listitem').count(),2);
 await tabs.getByRole('link',{name:'History',exact:true}).click();await page.getByText('8 historical requests',{exact:true}).waitFor();assert.equal(await page.getByRole('listitem').count(),8);assert.equal(await page.getByRole('button',{name:'Submit decision',exact:true}).count(),0);
 await page.getByText(/Republished by Real Publisher/).waitFor();await page.getByRole('button',{name:'View Data Change request for C7-100',exact:true}).nth(2).click();await page.getByRole('dialog',{name:'Request Details'}).getByText('Request 2 details',{exact:true}).waitFor();await page.keyboard.press('Escape');
 await tabs.getByRole('link',{name:'Ikman Republish Requests',exact:true}).click();await page.getByLabel('Ikman decision',{exact:true}).waitFor();assert.equal(await page.getByRole('listitem').count(),1);
 await page.getByLabel('Ikman decision',{exact:true}).selectOption('Republish');await page.getByRole('button',{name:'Submit decision',exact:true}).click();await page.getByText('No outstanding requests.',{exact:true}).waitFor();assert.equal(await page.getByRole('listitem').count(),0);
 await tabs.getByRole('link',{name:'History',exact:true}).click();await page.getByRole('listitem').getByText('Awaiting admin approval',{exact:true}).waitFor();
 await page.evaluate(()=>{for(const row of window.requests)if(row.category==='change'&&['pending','in_progress'].includes(row.task.status)){row.task.status='completed';row.task.completed_at='2026-12-30T08:00:00Z';}});
 for(const name of ['All','Change Requests','Ikman Republish Requests']){await tabs.getByRole('link',{name,exact:true}).click();await page.getByText('No outstanding requests.',{exact:true}).waitFor();assert.equal(await page.getByRole('listitem').count(),0);}
 await tabs.getByRole('link',{name:'History',exact:true}).click();await page.getByText('8 historical requests',{exact:true}).waitFor();
 await page.getByLabel('Search requests',{exact:true}).fill('C7-200');await page.waitForFunction(()=>new URLSearchParams(location.search).get('q')==='C7-200');assert.equal(new URL(page.url()).searchParams.get('tab'),'history');await page.getByText('1 historical request',{exact:true}).waitFor();
 await page.getByRole('link',{name:'Clear filters',exact:true}).click();await page.getByText('8 historical requests',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Refresh',exact:true}).click();assert.equal(await page.evaluate(()=>window.refreshes),1);
 await page.setViewportSize({width:390,height:844});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:path.join(out,'my-requests-history-mobile.png'),fullPage:true});
 await page.setViewportSize({width:1280,height:1000});await page.screenshot({path:path.join(out,'my-requests-history-desktop.png'),fullPage:true});
 await page.goto(base+'?tab=history&many=1&q=C7-100&status=completed');await page.getByRole('link',{name:'Next →',exact:true}).waitFor();assert.match(await page.getByRole('link',{name:'Next →',exact:true}).getAttribute('href'),/tab=history.*status=completed.*q=C7-100.*page=2/);
 assert.deepEqual(errors,[]);console.log('My Requests browser passed: four tabs, active-only categories, decision submission moves to History, all active views empty after completion, retained details, filters, refresh, pagination and mobile layout.');console.log('Screenshots: '+out);
}finally{await browser.close();server.close();}
