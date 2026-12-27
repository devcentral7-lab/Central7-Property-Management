/** Actual history popup: source groups, keyboard tabs, reopen and empty states. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {existsSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {build} from 'esbuild';
const root=fileURLToPath(new URL('../../',import.meta.url)),webRequire=createRequire(path.join(root,'web/package.json'));
const {chromium}=await import(process.argv[2]?pathToFileURL(process.argv[2]).href:'playwright-core');
const out=await fs.mkdtemp(path.join(os.tmpdir(),'central7-history-browser-'));
await build({absWorkingDir:path.join(root,'web'),outfile:path.join(out,'app.js'),bundle:true,format:'iife',jsx:'automatic',nodePaths:[path.join(root,'web/node_modules')],tsconfigRaw:{compilerOptions:{jsx:'react-jsx'}},
  stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client';import {ActivityButton} from '@/app/app/properties/activity-button';
    const params=new URLSearchParams(location.search);const base={actor_name:'Admin',handled_by:null,handled_label:null,awaiting_admin:false,occurred_at:'2026-12-24T04:00:00Z'};
    const events=[{...base,id:'normal',history_kind:'normal',action:'Listing created',comment:'CRM mentioned in a normal note'},{...base,id:'request',history_kind:'normal',action:'Data Change',handled_by:'Admin',handled_label:'Done by',actor_name:'Owner',comment:'Address corrected'},{...base,id:'appointment',history_kind:'crm',action:'Appointment completed',comment:'24 Dec viewing completed'}];
    window.fixture=events;window.historyCalls=0;window.historyFailure=params.has('failure');createRoot(document.getElementById('root')).render(<ActivityButton refNo="C7-100" events={params.has('lazy')?undefined:params.has('empty')?[]:params.has('normal-only')?events.filter(event=>event.history_kind==='normal'):events}/>);`,resolveDir:path.join(root,'web'),loader:'tsx'},
  plugins:[{name:'workspace-source',setup(builder){
    builder.onResolve({filter:/^\.\/history-actions$/},()=>({path:'history-action',namespace:'mock'}));
    builder.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:"export async function getPropertyHistory(){window.historyCalls=(window.historyCalls??0)+1;return window.historyFailure?{ok:false,error:'Synthetic history failure'}:{ok:true,data:window.fixture};}"}));
    builder.onResolve({filter:/^react(?:-dom)?(?:\/.*)?$/},args=>({path:webRequire.resolve(args.path),namespace:'source'}));
    builder.onResolve({filter:/^@\//},args=>{const source=path.join(root,'web/src',args.path.slice(2));return {path:source+(existsSync(source+'.tsx')?'.tsx':'.ts'),namespace:'source'};});
    builder.onResolve({filter:/.*/},args=>({path:path.isAbsolute(args.path)?args.path:createRequire(path.join(args.resolveDir,'test.cjs')).resolve(args.path),namespace:'source'}));
    builder.onLoad({filter:/.*/,namespace:'source'},async({path:source})=>({contents:await fs.readFile(source,'utf8'),loader:/\.tsx?$/.test(source)?'tsx':'jsx',resolveDir:path.dirname(source)}));
  }}]});
const styles=await webRequire('postcss')([webRequire('@tailwindcss/postcss')()]).process(await fs.readFile(path.join(root,'web/src/app/globals.css'),'utf8'),{from:path.join(root,'web/src/app/globals.css')});
const server=http.createServer(async(req,res)=>{if(req.url.startsWith('/app.js')){res.setHeader('Content-Type','text/javascript');res.end(await fs.readFile(path.join(out,'app.js')));}else if(req.url.startsWith('/app.css')){res.setHeader('Content-Type','text/css');res.end(styles.css);}else{res.setHeader('Content-Type','text/html');res.end('<html><head><link rel="stylesheet" href="/app.css"></head><body><main style="padding:20px"><div id="root"></div></main><script src="/app.js"></script></body></html>');}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({headless:true,executablePath:process.env.CRM_TEST_BROWSER});
try{
  const page=await browser.newPage({viewport:{width:1280,height:900}});page.setDefaultTimeout(10000);const errors=[];page.on('pageerror',error=>errors.push(error.message));const base='http://127.0.0.1:'+server.address().port;
  const popup=page.getByRole('dialog',{name:'History',exact:true}),normal=popup.getByRole('tab',{name:'Normal',exact:true}),crm=popup.getByRole('tab',{name:'CRM',exact:true});
  await page.goto(base);await page.getByRole('button',{name:/^History/}).click();await popup.waitFor();
  assert.equal(await normal.getAttribute('aria-selected'),'true');
  await popup.getByText('Listing created',{exact:true}).waitFor();await popup.getByText('CRM mentioned in a normal note',{exact:true}).waitFor();
  assert.deepEqual(await popup.locator('ol > li > div > p.font-semibold').allTextContents(),['Data Change','Listing created'],'Creation is last when timestamps match');
  assert.equal(await popup.getByText('Appointment completed',{exact:true}).count(),0);
  await normal.focus();await page.keyboard.press('ArrowRight');assert.equal(await crm.getAttribute('aria-selected'),'true');
  await popup.getByText('Appointment completed',{exact:true}).waitFor();assert.equal(await popup.getByText('Listing created',{exact:true}).count(),0);
  assert.equal(await crm.evaluate(element=>element===document.activeElement),true);
  assert.equal(await popup.getByRole('tabpanel',{name:'CRM',exact:true}).count(),1);
  await page.keyboard.press('Home');await popup.getByText('Address corrected',{exact:true}).waitFor();
  await page.keyboard.press('End');await popup.getByText('24 Dec viewing completed',{exact:true}).waitFor();
  await page.keyboard.press('Escape');await popup.waitFor({state:'hidden'});
  await page.getByRole('button',{name:/^History/}).click();assert.equal(await normal.getAttribute('aria-selected'),'true','Reopen defaults to Normal');
  await page.goto(base+'?normal-only=1');await page.getByRole('button',{name:/^History/}).click();await crm.click();await popup.getByText('No CRM activity yet.',{exact:true}).waitFor();
  await page.goto(base+'?empty=1');await page.getByRole('button',{name:/^History/}).click();await popup.getByText('No normal activity yet.',{exact:true}).waitFor();await crm.click();await popup.getByText('No CRM activity yet.',{exact:true}).waitFor();
  await page.setViewportSize({width:390,height:844});await page.goto(base);await page.getByRole('button',{name:/^History/}).click();await crm.click();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.screenshot({path:path.join(out,'history-crm-mobile.png'),fullPage:true});
  assert.deepEqual(errors,[]);console.log('Property history browser passed: separate timelines, keyboard tabs, reset, empty states and mobile layout.');
  await page.goto(base+'?lazy=1');await page.getByRole('button',{name:/^History/}).waitFor();assert.equal(await page.evaluate(()=>window.historyCalls),0,'Opening the property does not fetch history');
  await page.getByRole('button',{name:/^History/}).click();await popup.getByText('Listing created',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.historyCalls),1);
  assert.equal(await popup.locator('ol > li').last().getByText('Listing created',{exact:true}).count(),1,'Lazy history uses the same creation-last ordering');
  await page.keyboard.press('Escape');await popup.waitFor({state:'hidden'});await page.getByRole('button',{name:/^History/}).click();assert.equal(await page.evaluate(()=>window.historyCalls),1,'Reopening the same popup reuses its loaded timeline');
  await page.goto(base+'?lazy=1&failure=1');await page.getByRole('button',{name:/^History/}).click();await popup.getByRole('alert').waitFor();
  await page.evaluate(()=>window.historyFailure=false);await popup.getByRole('button',{name:'Retry',exact:true}).click();await popup.getByText('Listing created',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.historyCalls),2);
  assert.deepEqual(errors,[]);console.log('Lazy history passed: no eager requests, reuse on reopen and error retry.');
}finally{await browser.close();server.close();}
