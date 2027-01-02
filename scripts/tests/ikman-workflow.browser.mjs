/** Render the actual pages and controls with synthetic server data. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
const root = fileURLToPath(new URL('../../', import.meta.url)), webRequire = createRequire(path.join(root, 'web/package.json'));
const { chromium } = await import(process.argv[2] ? pathToFileURL(process.argv[2]).href : 'playwright-core');
const out = await fs.mkdtemp(path.join(os.tmpdir(), 'central7-ikman-browser-'));
const mocks = {
  performance: `export const loadIkmanPerformance=async()=>[];export const loadIkmanPerformancePage=async()=>({rows:[],total:0,page:1});export const saveIkmanPerformance=async()=>({ok:true,data:{}});`,
  navigation: `export const useSearchParams=()=>new URLSearchParams(location.search);export const usePathname=()=>location.pathname;export const useRouter=()=>({refresh:()=>window.refreshes++,replace:href=>window.testNavigation=href});export function redirect(href){throw Error('Redirect '+href);}`,
  link: `import React from 'react';export default function Link({href,children,...props}){return <a href={href} {...props}>{children}</a>;}`,
  auth: `export const requireProfile=async()=>({id:'owner',role:'Admin',display_name:'Owner'});`,
  database: `export const createClient=async()=>{if(!['admin','adminall'].includes(new URLSearchParams(location.search).get('mode')))throw Error('Unexpected approval query');return {rpc:async()=>({data:{all:1,ikman:1},error:null}),from(table){let head=false;const query={select(s,o){head=!!o?.head;return query;},eq(){return query;},is(){return query;},not(){return query;},neq(){return query;},or(){return query;},order(){return query;},range(){return query;},limit(){return query;},in(){return query;},then(resolve,reject){return Promise.resolve({data:head?null:table==='ikman_republish_items'?[{id:'request-1',ref_no:'C7-100',owner_name:'Owner',owner_decided_by_name:'Deciding Staff',owner_note:'Republish this property',owner_decided_at:'2026-12-29T09:00:00Z',created_at:'2026-12-29T08:00:00Z',property:{property_type:'Apartment',opportunity_type:'Sell',city:'Colombo 01'}}]:[],count:table==='ikman_republish_items'?1:0,error:null}).then(resolve,reject);}};return query;}};};`,
  feed: `import {loadMyIkmanRequests} from '@/app/app/ikman-republish/actions';export async function loadMyRequests(opts){const data=await loadMyIkmanRequests(opts);const rows=opts.tab==='history'?data.rows:data.rows.filter(row=>row.status==='pending_owner');return {...data,rows:rows.map(task=>({category:'ikman',task})),total:new URLSearchParams(location.search).has('many')?29:rows.length,tabs:{},tab:opts.tab,status:opts.status||''};}`,
  general: `export const loadMyRequestTasks=async()=>{throw Error('General requests must not load in the Ikman tab');};`,
  property: `import React from 'react';export const PropertyLink=({refNo,children})=><a href={'/app/properties/'+refNo}>{children}</a>;export const PropertyRow=({as:Tag='tr',children,className})=><Tag className={className}>{children}</Tag>;`,
  actions: `const params=new URLSearchParams(location.search);const row={id:'request-1',ref_no:'C7-100',status:'pending_owner',owner_name:'Owner',owner_decision:null,owner_note:'Staff note',created_at:'2026-12-29T08:00:00Z',property_type:'Apartment',opportunity_type:'Sell',city:'Colombo 01',property:{property_type:'Apartment',opportunity_type:'Sell',city:'Colombo 01'}};
    export async function loadMyIkmanRequests(){const state=params.get('state');const item={...row};if(state==='review'){item.status='approved_by_owner';item.owner_decision='Republish';}if(state==='ready'){item.status='approved_by_admin';item.owner_decision='Republish';}if(state==='decline'){item.status='declined_by_admin';item.owner_decision='Republish';item.admin_review_note='Please verify price';item.admin_reviewed_by_name='Approver';item.admin_reviewed_at='2026-12-29T09:00:00Z';}if(state==='done'){item.status='republished';item.owner_decision='Republish';item.admin_completed_by_name='Publisher';item.admin_completed_at='2026-12-29T10:00:00Z';}return {rows:params.has('empty')?[]:[item],counts:{pending_owner:1,approved_by_owner:1},total:params.has('many')?29:params.has('empty')?0:1,page:1,status:params.get('status')||''};}
    export async function loadIkmanApprovalPage(){return {rows:params.has('empty')?[]:[{...row,owner_decided_at:'2026-12-29T09:00:00Z'}],total:params.has('many')?29:params.has('empty')?0:1,page:1};}
    const result=async(name,args)=>{window.calls.push({name,args});await new Promise(r=>setTimeout(r,60));return params.has('error')?{ok:false,error:'Synthetic request changed. Refresh and try again.'}:{ok:true,data:{count:1}};};
    export const decideIkmanItem=(...args)=>result('decide',args);export const reviewIkmanItem=(...args)=>result('review',args);export const markIkmanRepublished=(...args)=>result('complete',args);export const forceReaskIkmanItem=(...args)=>result('reask',args);
    export const listIkmanItems=async(status)=>{window.queriedStatuses.push(status);return [{...row,status:'approved_by_admin',admin_reviewed_by_name:'Approver',admin_reviewed_at:'2026-12-29T09:00:00Z'}];};export const loadIkmanQueueCounts=async()=>({pending:0,ready:1,suppressed:0});export const loadIkmanHistory=async()=>{window.historyCalls.push('details');return {items:[],batches:[],events:[],total:0,eventsTotal:0,statusCounts:{}};};export const loadIkmanHistoryCounts=async()=>{window.historyCalls.push('counts');return {};};`,
  empty: `export const SocialApprovalTableCells=()=>null;export const SocialQueueActions=()=>null;export const DataChangeActions=()=>null;export const LinkRow=()=>null;export const IkmanImportForm=()=>null;`,
  spreadsheet: `export async function loadIkmanSpreadsheetHistory(opts){window.archiveQueries.push(opts);return {rows:[
    {id:'old-1',ref_no:'C7-100',staff_name:'Historical Staff',decision:'Republish',raw_decision:'Republish',source_sheet:'Sheet1',source_row:2,reference_state:'matched',matched_ref_no:'C7-100',issues:[],source_file:'Ikman Republish.xlsx'},
    {id:'old-2',ref_no:'C7-100',staff_name:'Historical Staff',decision:'Republish',raw_decision:'Republish',source_sheet:'Sheet1',source_row:3,reference_state:'matched',matched_ref_no:'C7-100',issues:[],source_file:'Ikman Republish.xlsx'},
    {id:'old-3',ref_no:'C7-404',staff_name:'Former Staff',decision:'Lost',raw_decision:'Lost',source_sheet:'Sheet1',source_row:4,reference_state:'unmatched',matched_ref_no:null,issues:['Property not found in current database'],source_file:'Ikman Republish.xlsx'},
    {id:'old-4',ref_no:'InvalidRef',staff_name:'Former Staff',decision:null,raw_decision:'',source_sheet:'Sheet1',source_row:5,reference_state:'invalid',matched_ref_no:null,issues:['Invalid property reference'],source_file:'Ikman Republish.xlsx'}
  ],total:9219,page:opts.page||1,staff:['Historical Staff','Former Staff'],imports:[{source_file:'Ikman Republish.xlsx',row_count:9219,imported_at:'2026-12-29T08:00:00Z'}]};}`,
};
await build({ absWorkingDir:path.join(root,'web'), outfile:path.join(out,'app.js'), bundle:true,format:'iife',jsx:'automatic',nodePaths:[path.join(root,'web/node_modules')],tsconfigRaw:{compilerOptions:{jsx:'react-jsx'}},
  stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client';import MyPage from '@/app/app/my-requests/page';import AdminPage from '@/app/app/admin-approvals/page';import ReadyPage from '@/app/app/ikman-republish/page';
    window.refreshes=0;window.calls=[];window.queriedStatuses=[];window.archiveQueries=[];window.historyCalls=[];const params=new URLSearchParams(location.search);const mode=params.get('mode')||(location.pathname.includes('/ikman-republish')?'system':null);
    async function resolve(el){if(!el||typeof el!=='object')return el;if(Array.isArray(el))return Promise.all(el.map(resolve));if(typeof el.type==='function'&&el.type.constructor.name==='AsyncFunction')return resolve(await el.type(el.props));if(typeof el.type==='function'&&el.type.name==='HistoryPanel')return resolve(el.type(el.props));if(el.props?.children)return React.cloneElement(el,{},await resolve(el.props.children));return el;}
    const Page=mode==='admin'||mode==='adminall'?AdminPage:['ready','suppressed','spreadsheet','system'].includes(mode)?ReadyPage:MyPage;const sp={...Object.fromEntries(params),tab:['spreadsheet','system'].includes(mode)||params.has('history')||params.has('state')?'history':mode==='adminall'?(params.get('tab')||'all'):mode==='ready'?'ready':mode==='suppressed'?'suppressed':'ikman',...(mode==='spreadsheet'?{source:'spreadsheet'}:{})};
    Page({searchParams:Promise.resolve(sp)}).then(resolve).then(el=>createRoot(document.getElementById('root')).render(el)).catch(error=>{document.body.innerText=error.stack;});`,resolveDir:path.join(root,'web'),loader:'tsx'},
  plugins:[{name:'synthetic-services',setup(builder){
    builder.onResolve({filter:/^\.\/actions$/},args=>args.resolveDir.replaceAll('\\','/').endsWith('/ikman-republish')?{path:'actions',namespace:'mock'}:undefined);
    builder.onResolve({filter:/(^\.\/|ikman-republish\/)performance-actions$/},()=>({path:'performance',namespace:'mock'}));
    builder.onResolve({filter:/^\.\/spreadsheet-actions$/},()=>({path:'spreadsheet',namespace:'mock'}));
    builder.onResolve({filter:/^@\/lib\/my-requests$/},()=>({path:'feed',namespace:'mock'}));
    builder.onResolve({filter:/^(next\/(navigation|link)|@\/lib\/(auth|supabase\/server|request-tasks)|@\/app\/app\/(properties\/property-modal|ikman-republish\/(actions|import-form)|social-queue\/queue-actions|activity\/data-change-actions)|@\/components\/clickable-row)$/},({path:source})=>({path:source==='next/navigation'?'navigation':source==='next/link'?'link':source.endsWith('/auth')?'auth':source.endsWith('/server')?'database':source.endsWith('/request-tasks')?'general':source.endsWith('/property-modal')?'property':source.endsWith('/actions')?'actions':'empty',namespace:'mock'}));
    builder.onLoad({filter:/.*/,namespace:'mock'},({path:name})=>({contents:mocks[name],loader:'jsx',resolveDir:path.join(root,'web')}));
    builder.onResolve({filter:/^react(?:-dom)?(?:\/.*)?$/},args=>({path:webRequire.resolve(args.path),namespace:'source'}));
    builder.onResolve({filter:/^@\//},args=>{const source=path.join(root,'web/src',args.path.slice(2));return {path:source+(existsSync(source+'.tsx')?'.tsx':'.ts'),namespace:'source'};});
    builder.onResolve({filter:/.*/},args=>{const relative=args.path.startsWith('.')?path.resolve(args.resolveDir,args.path):null;return {path:path.isAbsolute(args.path)?args.path:relative&&existsSync(relative+'.tsx')?relative+'.tsx':relative&&existsSync(relative+'.ts')?relative+'.ts':createRequire(path.join(args.resolveDir,'test.cjs')).resolve(args.path),namespace:'source'};});
    builder.onLoad({filter:/.*/,namespace:'source'},async({path:source})=>({contents:await fs.readFile(source,'utf8'),loader:/\.tsx?$/.test(source)?'tsx':'jsx',resolveDir:path.dirname(source)}));
  }}]});
const styles=await webRequire('postcss')([webRequire('@tailwindcss/postcss')()]).process(await fs.readFile(path.join(root,'web/src/app/globals.css'),'utf8'),{from:path.join(root,'web/src/app/globals.css')});
const server=http.createServer(async(req,res)=>{if(req.url.startsWith('/app.js')){res.setHeader('Content-Type','text/javascript');res.end(await fs.readFile(path.join(out,'app.js')));}else if(req.url.startsWith('/app.css')){res.setHeader('Content-Type','text/css');res.end(styles.css);}else{res.setHeader('Content-Type','text/html');res.end('<html><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><main style="padding:20px"><div id="root"></div></main><script src="/app.js"></script></body></html>');}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({headless:true,executablePath:process.env.CRM_TEST_BROWSER});
try {
  const page=await browser.newPage({viewport:{width:1280,height:1000}}),base='http://127.0.0.1:'+server.address().port;page.setDefaultTimeout(10000);const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto(base);await page.getByRole('heading',{name:'My Requests',exact:true}).waitFor();
  assert.equal(await page.getByRole('navigation',{name:'Request categories'}).getByRole('link',{name:'Ikman Republish Requests',exact:true}).getAttribute('aria-current'),'page');
  assert.deepEqual(await page.getByLabel('Ikman decision',{exact:true}).locator('option').allTextContents(),['Select decision','Republish','Drop','Lost','Hold','Closed']);
  assert.equal(await page.getByRole('button',{name:'Submit decision',exact:true}).isDisabled(),true);
  for (const value of ['Republish','Drop','Lost','Hold','Closed']) {
    await page.goto(base);await page.getByLabel('Ikman decision',{exact:true}).selectOption(value);await page.getByLabel('Decision note',{exact:true}).fill('Note for '+value);await page.getByRole('button',{name:'Submit decision',exact:true}).click();await page.waitForFunction(()=>window.calls.length===1);
    assert.deepEqual(await page.evaluate(()=>window.calls),[{name:'decide',args:['request-1',value,'Note for '+value]}]);
  }
  await page.goto(base+'?state=review');await page.getByRole('listitem').getByText('Awaiting admin approval',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Submit decision',exact:true}).count(),0);
  await page.goto(base+'?state=decline');await page.getByText('Please verify price',{exact:true}).waitFor();await page.getByText(/Reviewed by Approver/).waitFor();
  await page.goto(base+'?state=done');await page.getByText(/Republished by Publisher/).waitFor();
  await page.goto(base+'?error=1');await page.getByLabel('Ikman decision',{exact:true}).selectOption('Republish');await page.getByRole('button',{name:'Submit decision',exact:true}).click();await page.getByText('Synthetic request changed. Refresh and try again.').waitFor();assert.equal(await page.evaluate(()=>window.refreshes),0);
  await page.goto(base+'?history=1&many=1&q=C7-100&status=approved_by_owner');assert.match(await page.getByRole('link',{name:'Next →',exact:true}).getAttribute('href'),/tab=history.*status=approved_by_owner.*q=C7-100.*page=2/);
  await page.getByLabel('Status',{exact:true}).selectOption('republished');await page.waitForFunction(()=>window.testNavigation?.includes('tab=history')&&window.testNavigation?.includes('status=republished'));
  await page.goto(base+'?empty=1');await page.getByText('No outstanding requests.',{exact:true}).waitFor();
  for (const approve of [true,false]) {
    await page.goto(base+'?mode=admin');await page.getByRole('heading',{name:'Admin Approvals',exact:true}).waitFor();await page.getByRole('navigation',{name:'Approval categories'}).getByRole('link',{name:/^Ikman Republish/}).waitFor();
    await page.getByLabel('Admin review note',{exact:true}).fill('Review note');await page.getByRole('button',{name:approve?'Approve':'Decline',exact:true}).click();await page.waitForFunction(()=>window.calls.length===1);assert.deepEqual(await page.evaluate(()=>window.calls),[{name:'review',args:['request-1',approve,'Review note']}]);
  }
  await page.goto(base+'?mode=adminall');await page.getByRole('table').getByText('Deciding Staff',{exact:true}).waitFor();await page.getByRole('table').getByText('Ikman.lk',{exact:true}).waitFor();await page.getByRole('button',{name:'Approve',exact:true}).click();await page.waitForFunction(()=>window.calls.length===1);assert.equal(await page.evaluate(()=>window.calls[0].name),'review');
  const approvalNav=page.getByRole('navigation',{name:'Approval categories'});
  assert.deepEqual(await approvalNav.getByRole('link').evaluateAll(links=>links.map(link=>link.childNodes[0].textContent)),['All','New Ads','Republish','Lost','Drop','Data Change','Closed','Ikman Republish']);
  for(const tab of ['lost','drop','closed']){
    await page.goto(base+'?mode=adminall&tab='+tab+'&q=C7-100&pending=1');
    const label={lost:'Lost',drop:'Drop',closed:'Closed'}[tab];
    await page.getByRole('table').getByRole('link',{name:'Open '+label+' queue',exact:true}).waitFor();
    assert.equal(await page.getByRole('table').getByRole('link',{name:'Open '+label+' queue',exact:true}).getAttribute('href'),'/app/social-queue?tab='+tab);
    assert.equal(await approvalNav.getByRole('link',{name:label,exact:true}).getAttribute('aria-current'),'page');
    assert.equal(await page.getByRole('button',{name:'Approve',exact:true}).count(),0);
    const target=new URL(await approvalNav.getByRole('link',{name:'New Ads',exact:true}).getAttribute('href'),base);assert.equal(target.searchParams.get('q'),'C7-100');assert.equal(target.searchParams.get('pending'),'1');
  }
  await page.goto(base+'?mode=ready');await page.getByText(/Redirect \/app\/social-queue\?tab=ikman/).waitFor();assert.deepEqual(await page.evaluate(()=>window.queriedStatuses),[]);
  await page.goto(base+'?mode=suppressed');await page.getByText(/Redirect \/app\/ikman-republish\?tab=history/).waitFor();assert.deepEqual(await page.evaluate(()=>window.queriedStatuses),[]);
  await page.goto(base+'?mode=spreadsheet');const archive=page.getByRole('region',{name:'Spreadsheet History',exact:true});await archive.waitFor();await archive.getByText('Original spreadsheet rows, including repeats. Original event dates were not provided.',{exact:true}).waitFor();assert.equal(await archive.getByRole('listitem').count(),4);assert.equal(await archive.getByRole('link',{name:'C7-100',exact:true}).count(),2);assert.equal(await archive.getByRole('link',{name:'C7-404',exact:true}).count(),0);await archive.getByText('No decision recorded',{exact:true}).last().waitFor();await archive.getByText(/Row 2/).waitFor();await archive.getByText(/Row 3/).waitFor();assert.equal(await archive.getByRole('button').count(),0);assert.deepEqual(await page.evaluate(()=>window.queriedStatuses),[]);assert.match(await archive.getByRole('link',{name:'Next →',exact:true}).getAttribute('href'),/tab=history.*source=spreadsheet.*page=2/);
  await page.setViewportSize({width:390,height:844});await page.goto(base);await page.getByLabel('Ikman decision',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.screenshot({path:path.join(out,'ikman-requests-mobile.png'),fullPage:true});
  await page.goto(base+'?mode=admin');await page.getByRole('button',{name:'Approve',exact:true}).waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.screenshot({path:path.join(out,'ikman-approval-mobile.png'),fullPage:true});
  await page.setViewportSize({width:1280,height:1000});await page.screenshot({path:path.join(out,'ikman-approval-desktop.png'),fullPage:true});
  await page.goto(base+'?mode=spreadsheet');await archive.waitFor();await archive.getByLabel('Staff',{exact:true}).selectOption('Former Staff');await page.waitForFunction(()=>window.testNavigation?.includes('source=spreadsheet')&&window.testNavigation?.includes('staff=Former+Staff'));
  assert.deepEqual(await page.getByRole('navigation',{name:'Ikman Republish sections'}).getByRole('link').allTextContents(),['Import','Owner pending','History']);
  await page.screenshot({path:path.join(out,'ikman-spreadsheet-desktop.png'),fullPage:true});
  await page.setViewportSize({width:390,height:844});await page.goto(base+'?mode=spreadsheet');await archive.waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.screenshot({path:path.join(out,'ikman-spreadsheet-mobile.png'),fullPage:true});
  await page.goto(base+'?mode=system');await page.getByRole('link',{name:'Open request history and action log',exact:true}).waitFor();assert.deepEqual(await page.evaluate(()=>window.historyCalls),['counts']);await page.getByRole('link',{name:'Open request history and action log',exact:true}).click();await page.getByText('No Ikman actions recorded yet.',{exact:true}).waitFor();assert.deepEqual(await page.evaluate(()=>window.historyCalls),['details']);
  assert.deepEqual(errors,[]);console.log('Ikman browser passed: user decisions, pending review, decline feedback, completion, filters, pagination, review buttons, ready-only queue, errors and mobile layout.');console.log('Synthetic screenshots: '+out);
} finally { await browser.close();server.close(); }
