/** Actual request page, details popup, dashboard and admin completion controls. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
const root=fileURLToPath(new URL('../../',import.meta.url)),webRequire=createRequire(path.join(root,'web/package.json'));
const {chromium}=await import(process.argv[2]?pathToFileURL(process.argv[2]).href:'playwright-core');
const out=await fs.mkdtemp(path.join(os.tmpdir(),'central7-request-tasks-browser-'));
const mocks={
  navigation:`const params=new URLSearchParams(location.search);export const useSearchParams=()=>params;export const usePathname=()=>'/app/my-requests';export const useRouter=()=>({refresh:()=>window.refreshes++,replace:(href)=>window.navigation=href});`,
  link:`import React from 'react';export default function Link({children,href,...props}){return <a href={href} {...props}>{children}</a>;}`,
  property:`import React from 'react';export const PropertyLink=({refNo,children})=><a href={'/app/properties/'+refNo}>{children}</a>;`,
  loader:`export async function loadMyRequestTasks({status='',limit=25}={}){let tasks=window.fixture;if(new URLSearchParams(location.search).has('empty'))tasks=[];const counts=Object.fromEntries(['pending','in_progress','completed','declined','superseded'].map(value=>[value,tasks.filter(task=>task.status===value).length]));if(status)tasks=tasks.filter(task=>task.status===status);return {tasks:tasks.slice(0,limit),total:new URLSearchParams(location.search).has('many')?31:tasks.length,counts,status,page:1};}`,
  activity:`export async function startDataChangeTask(id){window.started.push(id);return window.startError?{ok:false,error:window.startError}:{ok:true};}export async function resolveDataChange(id){window.completed=id;return {ok:true,data:{queued:false,message:'Completed'}};}`,
  badge:`import React from 'react';export const SocialQueueStatusBadge=({status})=><span>{status}</span>;`,
  feed:`import {loadMyRequestTasks} from '@/lib/request-tasks';export async function loadMyRequests(opts){const data=await loadMyRequestTasks(opts);const tasks=opts.tab==='history'?data.tasks:data.tasks.filter(task=>['pending','in_progress'].includes(task.status));return {...data,rows:tasks.map(task=>({category:'change',task})),total:new URLSearchParams(location.search).has('many')?31:tasks.length,tabs:{},tab:opts.tab};}`,
  ikman:`export const IkmanRequestCard=()=>null;`,
};
await build({absWorkingDir:path.join(root,'web'),outfile:path.join(out,'app.js'),bundle:true,format:'iife',jsx:'automatic',nodePaths:[path.join(root,'web/node_modules')],tsconfigRaw:{compilerOptions:{jsx:'react-jsx'}},
  stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client';import Page from '@/app/app/my-requests/page';import {RequestTasksPanel} from '@/app/app/dashboard/request-tasks-panel';import {DataChangeActions} from '@/app/app/activity/data-change-actions';
    window.fixture=['pending','in_progress','completed','declined','superseded'].map((status,i)=>({id:'task-'+i,ref_no:'C7-100',request_action:'Data Change',request_notes:'Request '+i+' details',status,status_note:status==='declined'?'Please correct the documents.':'Update '+i,platforms:['Facebook','Instagram'],platforms_done:status==='completed'?['Facebook','Instagram']:['Facebook'],started_at:i?'2026-12-23T08:00:00Z':null,started_by_name:'Admin',updated_by_name:'Admin',completed_at:status==='completed'?'2026-12-23T09:00:00Z':null,created_at:'2026-12-23T07:00:00Z',updated_at:'2026-12-23T08:00:00Z'}));
    window.refreshes=0;window.started=[];const params=new URLSearchParams(location.search);const app=createRoot(document.getElementById('root'));
    if(params.has('admin'))app.render(<DataChangeActions id="event-1" hasSavedEdit={params.has('edited')} resolvedAt={params.has('resolved')?'2026-12-23T08:00:00Z':null} resolvedBy="Admin" note="Waiting for platform updates" queueStatus={params.has('resolved')?'approved':null} taskStatus={params.has('resolved')?'in_progress':'pending'}/>);
    else (params.has('dashboard')?RequestTasksPanel():Page({searchParams:Promise.resolve(Object.fromEntries(params))})).then(element=>app.render(element));`,resolveDir:path.join(root,'web'),loader:'tsx'},
  plugins:[{name:'synthetic-services',setup(builder){
    builder.onResolve({filter:/^\.\/ikman-request-card$/},()=>({path:'ikman',namespace:'mock'}));
    builder.onResolve({filter:/^@\/lib\/my-requests$/},()=>({path:'feed',namespace:'mock'}));
    builder.onResolve({filter:/^(next\/(navigation|link)|@\/lib\/request-tasks|@\/app\/app\/(properties\/property-modal|activity\/actions|social-queue\/queue-actions))$/},({path:source})=>({path:source==='next/navigation'?'navigation':source==='next/link'?'link':source.endsWith('request-tasks')?'loader':source.endsWith('property-modal')?'property':source.endsWith('activity/actions')?'activity':'badge',namespace:'mock'}));
    builder.onLoad({filter:/.*/,namespace:'mock'},({path:name})=>({contents:mocks[name],loader:'jsx',resolveDir:path.join(root,'web')}));
    builder.onResolve({filter:/^react(?:-dom)?(?:\/.*)?$/},args=>({path:webRequire.resolve(args.path),namespace:'source'}));
    builder.onResolve({filter:/^@\//},args=>{const source=path.join(root,'web/src',args.path.slice(2));return {path:source+(existsSync(source+'.tsx')?'.tsx':'.ts'),namespace:'source'};});
    builder.onResolve({filter:/.*/},args=>{const relative=args.path.startsWith('.')?path.resolve(args.resolveDir,args.path):null;return {path:path.isAbsolute(args.path)?args.path:relative&&existsSync(relative+'.tsx')?relative+'.tsx':relative&&existsSync(relative+'.ts')?relative+'.ts':createRequire(path.join(args.resolveDir,'test.cjs')).resolve(args.path),namespace:'source'};});
    builder.onLoad({filter:/.*/,namespace:'source'},async({path:source})=>({contents:await fs.readFile(source,'utf8'),loader:/\.tsx?$/.test(source)?'tsx':'jsx',resolveDir:path.dirname(source)}));
  }}]});
const styles=await webRequire('postcss')([webRequire('@tailwindcss/postcss')()]).process(await fs.readFile(path.join(root,'web/src/app/globals.css'),'utf8'),{from:path.join(root,'web/src/app/globals.css')});
const server=http.createServer(async(req,res)=>{if(req.url.startsWith('/app.js')){res.setHeader('Content-Type','text/javascript');res.end(await fs.readFile(path.join(out,'app.js')));}else if(req.url.startsWith('/app.css')){res.setHeader('Content-Type','text/css');res.end(styles.css);}else{res.setHeader('Content-Type','text/html');res.end('<html><head><link rel="stylesheet" href="/app.css"></head><body><main style="padding:20px"><div id="root"></div></main><script src="/app.js"></script></body></html>');}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({headless:true,executablePath:process.env.CRM_TEST_BROWSER});
try{
  const page=await browser.newPage({viewport:{width:1280,height:1000}});page.setDefaultTimeout(10000);const errors=[];page.on('pageerror',error=>errors.push(error.message));
  const base='http://127.0.0.1:'+server.address().port;
  await page.goto(base+'?tab=history');await page.getByRole('heading',{name:'My Requests',exact:true}).waitFor();
  const items=page.getByRole('listitem');assert.equal(await items.count(),5,'Repeated property requests stay separate');
  for(const [index,label] of ['Pending','In progress','Completed','Declined','Replaced'].entries())await items.nth(index).getByText(label,{exact:true}).waitFor();
  await page.getByRole('button',{name:'View Data Change request for C7-100',exact:true}).nth(3).click();
  const popup=page.getByRole('dialog',{name:'Request Details',exact:true});await popup.waitFor();
  await popup.getByText('Request 3 details',{exact:true}).waitFor();await popup.getByText('Please correct the documents.',{exact:true}).waitFor();
  await popup.getByText('23 Dec 2026, 13:30 · Admin',{exact:true}).first().waitFor();
  await page.keyboard.press('Escape');await popup.waitFor({state:'hidden'});
  await page.getByRole('button',{name:'Refresh',exact:true}).click();assert.equal(await page.evaluate(()=>window.refreshes),1);
  await page.getByLabel('Status',{exact:true}).selectOption('completed');await page.waitForFunction(()=>window.navigation?.includes('status=completed'));
  await page.goto(base+'?tab=history&many=1&q=C7-100&status=in_progress');
  assert.match(await page.getByRole('link',{name:'Next →',exact:true}).getAttribute('href'),/status=in_progress.*q=C7-100.*page=2/);
  await page.goto(base+'?tab=history&empty=1');await page.getByText('No request history found.',{exact:true}).waitFor();
  await page.goto(base+'?dashboard=1');const dashboard=page.getByRole('region',{name:'My Requests',exact:true});await dashboard.waitFor();assert.equal(await dashboard.getByRole('link',{name:'View all',exact:true}).getAttribute('href'),'/app/my-requests');
  await page.goto(base+'?admin=1');await page.getByText('Pending',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Start task',exact:true}).count(),0);
  assert.equal(await page.getByRole('button',{name:'Mark as done',exact:true}).isDisabled(),true);
  await page.getByText('Edit and save this property after the Data Change request before marking it as done.',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.completed),undefined);
  await page.goto(base+'?admin=1&edited=1');
  assert.equal(await page.getByRole('button',{name:'Mark as done',exact:true}).isEnabled(),true);
  await page.getByRole('button',{name:'Mark as done',exact:true}).click();await page.waitForFunction(()=>window.completed==='event-1');
  assert.deepEqual(await page.evaluate(()=>window.started),[],'Completion requires no Start task action');
  await page.goto(base+'?admin=1&resolved=1');await page.getByText('In progress',{exact:true}).waitFor();assert.equal(await page.getByText('Completed',{exact:true}).count(),0,'Saving data does not complete outstanding social work');
  await page.setViewportSize({width:390,height:844});await page.goto(base+'?tab=history');await page.getByRole('button',{name:'View Data Change request for C7-100',exact:true}).first().click();await popup.waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.screenshot({path:path.join(out,'request-details-mobile.png'),fullPage:true});
  assert.deepEqual(errors,[]);console.log('Request tasks browser passed: statuses, separate requests, details, reasons, Colombo times, filtering, pagination, refresh, dashboard, direct completion and mobile layout.');
  console.log('Synthetic screenshots: '+out);
}finally{await browser.close();server.close();}
