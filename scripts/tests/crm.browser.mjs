/** Browser regression checks using synthetic CRM data and mocked server actions.
 * No credentials or live services. Requires playwright-core and Chromium locally.
 * node scripts/tests/crm.browser.mjs [path/to/playwright-core/index.mjs]
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const webRequire = createRequire(path.join(root, 'web/package.json'));
const { chromium } = await import(process.argv[2] ? pathToFileURL(process.argv[2]).href : 'playwright-core');
const out = await fs.mkdtemp(path.join(os.tmpdir(), 'central7-crm-browser-'));
const mocks = {
  navigation: `const params = new URLSearchParams(location.search); export const useRouter=()=>window.__router; export const usePathname=()=>location.pathname; export const useSearchParams=()=>params;`,
  link: `import React from 'react'; export default function Link({children,...props}) { return React.createElement('a',props,children); }`,
  cities: `export const useCities=()=>['Colombo 02','Colombo 03','Kandy'];`,
  cityAction: `export const ensureCity=async(city)=>({ok:true,city});`,
  property: `import React from 'react'; export function PropertyLink({refNo,children}){return React.createElement('a',{href:'#'+refNo},children);}`,
  search: `export async function searchPropertiesByParagraph(paragraph){window.__paragraphSearches=(window.__paragraphSearches||0)+1;window.__lastParagraph=paragraph;return {ok:true,filters:{property_type:'Apartment',city:'Colombo 02',bedrooms_min:'3',price_max:'150000',q:paragraph.includes('sea view')?'sea view':''}};}`,
  actions: `export async function mutateCrm(command,id,data){window.__commands.push({command,id,data});if(command==='create'||command==='call')window.__calendarEvents.push({id:'call-'+window.__commands.length,case_id:id||'new-client',customer_name:data.customer_name||'Example Client',phone:data.phone||'0771234567',at:data.called_at,kind:'call',label:'Outgoing call',status:data.call_status||'completed',priority:'Normal'});return {ok:true,data:id||'new-client'};} export async function previewCrmMatches(filters){window.__preview=filters;return {ok:true,data:filters.property_type?[{property_id:'p1',ref_no:'C7-101',property_type:'Apartment',city:'Colombo 02',currency:'LKR',price_total:100000,match_percent:95,match_hits:['Property type','City']}]:[]};} export async function getCrmCalendar(){return {ok:true,data:{events:window.__calendarEvents,truncated:false}};} export async function searchCrmClients(term){return {ok:true,data:term.length>=2?[{id:'client-1',customer_name:'Example Client',phone:'0771234567',updated_at:'2026-12-22T05:00:00Z'}]:[]};}`,
};
mocks.actions = `import {crmMonth,crmWeek,crmDay} from '${path.join(root, 'web/src/lib/crm.ts').replaceAll('\\','/')}';` + mocks.actions.replace(
  'export async function getCrmCalendar(){return {ok:true,data:{events:window.__calendarEvents,truncated:false}};}',
  `export async function getCrmCalendar(day,period='week'){window.__calendarReads.push({day,period});const days=period==='month'?crmMonth(day):crmWeek(day);return {ok:true,data:{events:window.__calendarEvents.filter(e=>days.includes(crmDay(e.at))),truncated:false}};}`,
);
mocks.actions = mocks.actions.replace('window.__commands.push({command,id,data});', 'window.__commands.push({command,id,data});if(window.__failCommand===command)return {ok:false,error:"Test save failed. Please retry."};');
mocks.actions = mocks.actions.replace("if(command==='create'||command==='call')", "if(command==='inquiry'&&Array.isArray(data.selected_property_ids))for(const propertyId of data.selected_property_ids){const match=window.__matchingProperties.find(m=>m.property_id===propertyId);if(match&&!window.__optionRows.some(o=>o.property_id===propertyId))window.__optionRows.push({id:'selected-'+propertyId,kind:'internal',property_id:propertyId,label:match.ref_no,match_percent:match.match_percent,match_hits:match.match_hits,notes:'',offered_at:null});}if(command==='create'||command==='call')");
const previewStart=mocks.actions.indexOf('export async function previewCrmMatches(');
const previewEnd=mocks.actions.indexOf('export async function getCrmCalendar(',previewStart);
mocks.actions=mocks.actions.slice(0,previewStart)+"export async function previewCrmMatches(filters){window.__preview=filters;return {ok:true,data:filters.property_type?window.__matchingProperties:[]};} "+mocks.actions.slice(previewEnd);
mocks.actions=mocks.actions.replace("return {ok:true,data:id||'new-client'};", "if(command==='remove_option'){const index=window.__optionRows.findIndex(o=>o.id===data.option_id);if(index>=0)window.__optionRows.splice(index,1);}return {ok:true,data:id||'new-client'};");
mocks.actions += `
export async function searchCrmInquiries(clientId,term='',page=0){return {ok:true,data:{rows:page?[]:window.__inquiries.filter(c=>c.client_id===clientId&&c.title.toLowerCase().includes(term.toLowerCase())),hasMore:false}};}
export async function getCrmHistory(scope,id,page=0){return {ok:true,data:{rows:[{id:'history-'+page,action:'Client details updated',actor_name:'Admin',occurred_at:'2026-12-23T05:00:00Z',note:'',details:{before:{customer_name:'Previous Name'},after:{customer_name:'Updated Name'}}}],hasMore:page===0}};}
export async function getCrmClient(id){const record=window.__clients.find(c=>c.id===id);return record?{ok:true,data:{record,callCount:window.__callRecords.filter(c=>c.client_id===id).length,inquiryCount:window.__inquiries.filter(c=>c.client_id===id).length}}:{ok:false,error:'Client not found'};}
export async function getCrmCall(id){const call=window.__callRecords.find(c=>c.id===id);const event=window.__calendarEvents.find(e=>e.id===id);return call?{ok:true,data:call}:event?{ok:true,data:{...event,client_id:'client-1',case_id:null,direction:'outgoing',called_at:event.at,notes:'Calendar call notes',actor_name:'Admin',property_ref:null,contact_source:'Website'}}:{ok:false,error:'Call not found'};}
export async function mutateCrmContact(command,id,data){
 window.__commands.push({command,id,data});if(window.__failCommand===command)return {ok:false,error:'Test save failed. Please retry.'};
 let clientId=id,callId=null,caseId=null;
 if(command==='record_call'){
  clientId=id||'new-client-'+window.__commands.length;
  if(!id)window.__clients.push({id:clientId,...data,created_at:data.called_at,updated_at:data.called_at,remarks:'',feedback:''});
  const client=window.__clients.find(c=>c.id===clientId);callId='call-'+window.__commands.length;
  caseId=data.case_id||null;
  const call={id:callId,client_id:clientId,case_id:caseId,customer_name:client.customer_name,phone:client.phone,called_at:data.called_at,status:data.call_status,notes:data.call_notes||'',direction:data.direction,actor_name:'Admin',property_ref:data.ref_no||null,contact_source:data.contact_source||null};
  window.__callRecords.push(call);window.__calendarEvents.push({...call,at:call.called_at,kind:'call',label:'Outgoing call',priority:'Normal'});
 }else if(command==='convert_call'){
  const call=window.__callRecords.find(c=>c.id===id);clientId=call.client_id;callId=call.id;caseId=call.case_id;
  if(!caseId){caseId='converted-'+call.id;call.case_id=caseId;window.__inquiries.push({id:caseId,client_id:clientId,title:data.title});}
 }else if(command==='client_details')Object.assign(window.__clients.find(c=>c.id===id),data);
 else if(command==='link_call'){const call=window.__callRecords.find(c=>c.id===id);call.case_id=data.case_id;clientId=call.client_id;callId=call.id;caseId=call.case_id;}
 else if(command==='update_call'){const call=window.__callRecords.find(c=>c.id===id);Object.assign(call,{status:data.call_status,notes:data.call_notes??call.notes,called_at:data.called_at??call.called_at});clientId=call.client_id;callId=call.id;caseId=call.case_id;}
 return {ok:true,data:{id:callId||clientId,client_id:clientId,case_id:caseId}};
}`;
// Control response timing to exercise stale results and retries in real picker UI.
const clientSearchStart = mocks.actions.indexOf('export async function searchCrmClients(');
const clientSearchEnd = mocks.actions.indexOf('export async function searchCrmInquiries(', clientSearchStart);
mocks.actions = mocks.actions.slice(0, clientSearchStart) + `
async function searchResponse(kind,term,data){
 (window.__searchReads??=[]).push({kind,term});
 const behavior=window.__searchBehavior?.[kind+':'+term]??{};
 await new Promise(resolve=>setTimeout(resolve,behavior.delay??0));
 (window.__searchCompleted??=[]).push({kind,term});
 return behavior.error?{ok:false,error:'Test search failed.'}:{ok:true,data};
}
export async function searchCrmClients(term,callType){return searchResponse('client',term,window.__clients.filter(c=>(!callType||(c.call_type??'direct')===callType)&&term.trim()&&(c.customer_name+' '+(c.company_name??'')+' '+c.phone+' '+(c.phone_2??'')).toLowerCase().includes(term.toLowerCase())).slice(0,10));}
` + mocks.actions.slice(clientSearchEnd);
const inquirySearchStart=mocks.actions.indexOf('export async function searchCrmInquiries(');
const inquirySearchEnd=mocks.actions.indexOf('export async function getCrmHistory(',inquirySearchStart);
mocks.actions=mocks.actions.slice(0,inquirySearchStart)+`
export async function searchCrmInquiries(clientId,term='',page=0){const rows=window.__inquiries.filter(c=>c.client_id===clientId&&!c.closed_at&&(c.inquiry_status??'Active')==='Active'&&c.stage!=='call'&&c.title.toLowerCase().includes(term.toLowerCase()));return searchResponse('inquiry',term,{rows:rows.slice(page*25,page*25+25),hasMore:rows.length>(page+1)*25});}
`+mocks.actions.slice(inquirySearchEnd);
mocks.actions += `export async function getCrmLegalNotes(caseId,page=0){return {ok:true,data:{rows:(window.__legalNotes??[]).filter(n=>n.case_id===caseId).slice(page*25,page*25+25),hasMore:false}};}`;
mocks.actions = mocks.actions.replace('export async function mutateCrm(', 'async function legacyMutateCrm(').replace('export async function mutateCrmContact(', 'async function legacyMutateCrmContact(');
mocks.actions += `
function rerender(){if(window.__saleMode)setTimeout(()=>window.__renderCrm(),0);}
export async function mutateCrm(command,id,data){
 if(!window.__saleMode)return legacyMutateCrm(command,id,data);
 window.__commands.push({command,id,data});if(window.__failCommand===command)return {ok:false,error:'Test save failed. Please retry.'};
 const detail=window.__props.detail;
 if(command==='appointment'){const a=detail.appointments.find(a=>a.id===data.id);Object.assign(a,data,{member_name:'Staff Member'});}
 if(command==='offer'){detail.deal={...data,case_id:id,advance_amount:null,advance_paid_at:null,accepted_at:null};detail.record.stage='offer';}
 if(command==='accept_offer'){Object.assign(detail.deal,data,{accepted_at:new Date().toISOString()});detail.record.stage='legal';}
 if(command==='legal_note')window.__legalNotes.push({id:'note-'+window.__commands.length,case_id:id,note:data.note,actor_name:'Admin',created_at:new Date().toISOString()});
 if(command==='mark_won'||command==='inquiry_status'){detail.record.closed_at=new Date().toISOString();detail.record.stage=command==='mark_won'?'closed_won':'closed_lost';detail.record.inquiry_status=command==='mark_won'?'Closed':'Lost';detail.record.closure_reason=data.reason;}
 if(command==='promote'){detail.record.stage='inquiry';detail.record.origin='inquiry';}
 detail.record.updated_at=new Date().toISOString();rerender();return {ok:true,data:id};
}
export async function mutateCrmContact(command,id,data){
 if(!window.__saleMode)return legacyMutateCrmContact(command,id,data);
 if(command!=='book_appointment'){
  const saved=await legacyMutateCrmContact(command,id,data);
  if(command==='record_call'){const call=window.__callRecords.find(c=>c.id===saved.data.id);call.call_type=data.call_type;window.__props.callRows=window.__callRecords;window.__props.total=window.__callRecords.length;}
  rerender();return saved;
 }
 window.__commands.push({command,id,data});if(window.__failCommand===command)return {ok:false,error:'Test save failed. Please retry.'};
 const call=window.__callRecords.find(c=>c.id===id),caseId='appointment-case-'+id;call.case_id=caseId;
 const option={id:'viewing-option',case_id:caseId,kind:'internal',property_id:'p1',label:data.ref_no,notes:'',match_percent:null,offered_at:new Date().toISOString(),match_hits:[]};
 window.__props.detail={record:{...window.__template,customer_name:call.customer_name,phone:call.phone,call_type:call.call_type,id:caseId,client_id:call.client_id,title:'Appointment for '+data.ref_no,stage:'appointments',origin:'direct_appointment'},options:[option],appointments:[{id:'viewing-1',case_id:caseId,option_id:option.id,scheduled_at:data.scheduled_at,status:'scheduled',member_id:data.member_id,member_name:'Staff Member',notes:data.notes,feedback:''}],calls:[call],events:[],deal:null};
 window.__props.tab='appointments';rerender();return {ok:true,data:{id,client_id:call.client_id,case_id:caseId}};
}`;
await build({
  absWorkingDir: path.join(root, 'web'),
  tsconfigRaw: { compilerOptions: { jsx: 'react-jsx' } },
  stdin: {
    contents: `import React from 'react'; import {createRoot} from 'react-dom/client';
      import {CrmWorkspace} from '${path.join(root, 'web/src/app/app/crm/workspace.tsx').replaceAll('\\','/')}';
      import {PropertySearchForm} from '${path.join(root, 'web/src/app/app/properties/property-search-form.tsx').replaceAll('\\','/')}';
      import {searchFiltersFromParams} from '${path.join(root, 'web/src/lib/property-search-filters.ts').replaceAll('\\','/')}';
      window.__commands=[]; window.__router={replace:(url)=>{window.__nav=url;},push:(url)=>{window.__nav=url;},refresh:()=>{}};
      window.__calendarEvents=[{id:'cal-call',case_id:'client-1',customer_name:'Example Client',phone:'0771234567',at:'2026-12-23T04:00:00Z',kind:'call',label:'Outgoing call',status:'scheduled',priority:'Normal'},{id:'cal-viewing',case_id:'client-1',customer_name:'Example Client',phone:'0771234567',at:'2026-12-23T08:30:00Z',kind:'appointment',label:'Viewing · C7-101',status:'scheduled',priority:'Normal'}];
      window.__calendarReads=[];
      for(const [id,name,at] of [['early','Early Month Client','2026-12-08T04:00:00Z'],['adjacent','Adjacent Month Client','2026-11-30T04:00:00Z'],['overflow1','Extra Client One','2026-12-23T09:00:00Z'],['overflow2','Extra Client Two','2026-12-23T10:00:00Z']])window.__calendarEvents.push({id,case_id:'client-1',customer_name:name,phone:'0771234567',at,kind:'call',label:'Outgoing call',status:'scheduled',priority:'Normal'});
      const record={id:'client-1',customer_name:'Example Client',phone:'0771234567',stage:'inquiry',initial_property_id:'p1',inquiry_description:'',inquiry_filters:{property_type:'Apartment',status:'Active'},outside_count:2,outside_notes:'Two partner options',remarks:'',feedback:'',next_follow_up_at:null,closure_reason:'',closed_at:null,created_by_name:'Admin',created_at:'2026-12-22T05:00:00Z',updated_at:'2026-12-22T05:00:00Z'};
      const options={propertyTypes:['Apartment','House','Land','Commercial Property'],statuses:['Active','Closed'],opportunityTypes:['Sell','Rent Out'],contactTypes:['Direct','Partner'],furnished:['Not Furnished','Fully Furnished'],currencies:['LKR','USD'],amenities:[],amenityOptions:[],platforms:[],statusChangeOptions:[]};
      record.id='inquiry-1';record.client_id='client-1';record.title='Apartment inquiry';
      window.__clients=[{id:'client-1',customer_name:record.customer_name,phone:record.phone,contact_source:'Website',remarks:'Client profile remark',feedback:'Client profile feedback',created_at:record.created_at,updated_at:record.updated_at,created_by_name:'Admin'}];
      window.__inquiries=[record,{...record,id:'inquiry-2',title:'House inquiry'}];
      window.__matchingProperties=[{property_id:'p1',ref_no:'C7-101',property_type:'Apartment',city:'Colombo 02',currency:'LKR',price_total:100000,match_percent:95,match_hits:['Property type','City']},{property_id:'p4',ref_no:'C7-104',property_type:'Apartment',city:'Colombo 02',currency:'LKR',price_total:120000,match_percent:95,match_hits:['Property type','City']},{property_id:'p5',ref_no:'C7-105',property_type:'Apartment',city:'Colombo 02',currency:'LKR',price_total:150000,match_percent:80,match_hits:['Property type']}];
      window.__callRecords=[{id:'call-one',client_id:'client-1',case_id:null,customer_name:record.customer_name,phone:record.phone,direction:'incoming',called_at:'2026-12-23T04:30:00Z',notes:'First call only notes',status:'completed',actor_name:'Admin',property_ref:null,contact_source:'Facebook'},{id:'call-two',client_id:'client-1',case_id:null,customer_name:record.customer_name,phone:record.phone,direction:'outgoing',called_at:'2026-12-23T05:30:00Z',notes:'Second call only notes',status:'completed',actor_name:'Admin',property_ref:'C7-101',contact_source:'Website'},{id:'call-planned',client_id:'client-1',case_id:'inquiry-1',customer_name:record.customer_name,phone:record.phone,direction:'outgoing',called_at:'2026-12-24T04:30:00Z',notes:'Planned call only notes',status:'scheduled',actor_name:'Admin',property_ref:'C7-101',contact_source:'Website'}];
      const offered=[1,2,3].map(n=>({id:'inside-'+n,kind:'internal',property_id:'p'+n,label:'C7-'+(100+n),notes:'',match_percent:95,match_hits:['City'],offered_at:record.created_at})).concat([1,2].map(n=>({id:'outside-'+n,kind:'outside',property_id:null,label:'Partner option '+n,notes:'',match_percent:null,match_hits:[],offered_at:record.created_at})));
      window.__optionRows=offered;
      const props={members:[{id:'staff-1',display_name:'Staff Member'}],rows:[record],total:1,detail:location.search.includes('calendar=1')||location.search.includes('list=1')?null:{record,options:offered,appointments:[],calls:[{id:'call1',direction:'incoming',called_at:record.created_at,notes:'Asked about an apartment',actor_name:'Admin',status:'completed'},{id:'planned-call',direction:'outgoing',called_at:'2026-12-24T04:30:00Z',notes:'Call back with options',actor_name:'Admin',status:'scheduled'}],events:[]},tab:'all',q:'',page:1,options,complexes:[],creators:[],view:location.search.includes('calendar=1')?'calendar':'list',calendarDay:'2026-12-23',today:'2026-12-23',calendarData:{events:window.__calendarEvents,truncated:false}};
      props.clientRows=window.__clients;props.callRows=window.__callRecords;
      props.workspaceMode=location.search.includes('workspace=1');props.initialNewCall=location.search.includes('new-call=1');
      if(location.search.includes('no-notes=1'))props.detail.calls=props.detail.calls.map(c=>({...c,notes:'   '}));
      if(location.search.includes('closed=1')){record.closed_at='2026-12-23T05:00:00Z';record.stage='closed_lost';record.inquiry_status='Closed';}
      if(location.search.includes('calls=1')){props.detail=null;props.view='list';props.tab='calls';props.total=3;}
      if(location.search.includes('inquiries=1')){props.detail=null;props.view='list';props.tab='inquiries';props.rows=window.__inquiries;props.total=2;}
      window.__saleMode=location.search.includes('sale=1');window.__legalNotes=[];window.__template=record;
      if(window.__saleMode){props.detail=null;props.tab='calls';props.view='list';props.total=3;}
      window.__props=props;const appRoot=createRoot(document.getElementById('root'));
      window.__renderCrm=()=>appRoot.render(location.search.includes('normal=1')?React.createElement(PropertySearchForm,{options,filters:searchFiltersFromParams({}),complexes:[]}):React.createElement(CrmWorkspace,{...props}));window.__renderCrm();`,
    resolveDir: root, loader: 'tsx',
  },
  outfile: path.join(out, 'app.js'), bundle: true, format: 'iife', jsx: 'automatic', nodePaths: [path.join(root, 'web/node_modules')],
  plugins: [{ name: 'synthetic-services', setup(builder) {
    builder.onResolve({ filter: /^react(?:-dom)?(?:\/.*)?$/ }, (args) => ({ path: webRequire.resolve(args.path), namespace: 'source' }));
    builder.onResolve({ filter: /^(next\/navigation|next\/link|@\/)/ }, (args) => {
      const name = args.path === 'next/navigation' ? 'navigation' : args.path === 'next/link' ? 'link'
        : args.path.endsWith('/cities-context') ? 'cities' : args.path.endsWith('/cities/actions') ? 'cityAction'
        : args.path.endsWith('/properties/property-modal') ? 'property' : args.path.endsWith('/properties/search-actions') ? 'search' : null;
      const source = args.path.startsWith('@/') ? path.join(root, 'web/src', args.path.slice(2)) : null;
      return name ? { path: name, namespace: 'mock' } : source ? { path: source + (existsSync(source + '.tsx') ? '.tsx' : '.ts'), namespace: 'source' } : undefined;
    });
    builder.onResolve({ filter: /^\.\/actions$/ }, (args) => /[\\/]crm[\\/](workspace|calendar|contacts|history|deal-panel)\.tsx$/.test(args.importer) ? { path: 'actions', namespace: 'mock' } : undefined);
    builder.onLoad({ filter: /.*/, namespace: 'mock' }, (args) => ({ contents: mocks[args.path], resolveDir: path.join(root, 'web'), loader: 'jsx' }));
    builder.onResolve({ filter: /.*/ }, (args) => {
      const relative = args.path.startsWith('.') ? path.resolve(args.resolveDir, args.path) : null;
      return { path: path.isAbsolute(args.path) ? path.normalize(args.path) : relative && existsSync(relative + '.tsx') ? relative + '.tsx' : relative && existsSync(relative + '.ts') ? relative + '.ts' : createRequire(path.join(args.resolveDir, '__crm_test__.cjs')).resolve(args.path), namespace: 'source' };
    });
    builder.onLoad({ filter: /.*/, namespace: 'source' }, async (args) => ({ contents: await fs.readFile(args.path, 'utf8'), resolveDir: path.dirname(args.path), loader: /\.tsx?$/.test(args.path) ? 'tsx' : 'jsx' }));
  } }],
});
const postcss = webRequire('postcss');
const tailwind = webRequire('@tailwindcss/postcss');
const styles = await postcss([tailwind()]).process(await fs.readFile(path.join(root, 'web/src/app/globals.css'), 'utf8'), { from: path.join(root, 'web/src/app/globals.css') });
await fs.writeFile(path.join(out, 'app.css'), styles.css);
const server = http.createServer(async (req, res) => {
  if (req.url.startsWith('/app.js')) { res.setHeader('Content-Type', 'text/javascript'); res.end(await fs.readFile(path.join(out, 'app.js'))); }
  else if (req.url.startsWith('/app.css')) { res.setHeader('Content-Type', 'text/css'); res.end(styles.css); }
  else { res.setHeader('Content-Type', 'text/html'); res.end('<html><head><link rel="stylesheet" href="/app.css"></head><body><main style="padding:24px"><div id="root"></div></main><script src="/app.js"></script></body></html>'); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({ headless: true, executablePath: process.env.CRM_TEST_BROWSER });
const errors = [];
const dialogs = [];
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1050 }, hasTouch: true });
  page.setDefaultTimeout(10000);
  page.on('dialog', (dialog) => { dialogs.push(dialog.type()); return dialog.accept(); });
  page.on('pageerror', (error) => { errors.push(error.message); console.error('Browser error:', error.message); });
  const base = `http://127.0.0.1:${server.address().port}/app/crm`;
  if (process.env.CRM_CALL_FORM_SMOKE === '1') {
    const {runCallFormBrowser}=await import('./crm.call-form.browser.mjs');
    await runCallFormBrowser({page,base,out,errors});
  } else if (process.env.CRM_SALE_WORKFLOW_SMOKE === '1') {
    const {runSaleWorkflowBrowser}=await import('./crm.sale-workflow.browser.mjs');
    await runSaleWorkflowBrowser({page,base,out,errors});
  } else if (process.env.CRM_WORKSPACE_SMOKE === '1') {
    await page.goto(`${base}?calls=1&workspace=1&new-call=1`);
    await page.getByRole('heading',{name:'Calls',exact:true,level:1}).waitFor();
    assert.equal(await page.getByRole('navigation',{name:'CRM views',exact:true}).count(),0,'Workspace navigation is provided by the sidebar');
    const initialCall=page.getByRole('dialog',{name:'Record Phone Call',exact:true});await initialCall.waitFor();
    await initialCall.getByRole('button',{name:'Cancel',exact:true}).click();await initialCall.waitFor({state:'hidden'});
    assert.equal(await page.evaluate(()=>new URL(window.__nav,'https://example.test').searchParams.has('new')),false,'Cancel clears the new-call navigation state');
    await page.getByRole('button',{name:'+ Record Phone Call',exact:true}).click();await initialCall.waitFor();
    await initialCall.getByLabel('Customer Name *',{exact:true}).fill('Workspace Test Client');
    await initialCall.getByLabel('Phone Number *',{exact:true}).fill('0771231231');
    await initialCall.getByRole('button',{name:'Save Call',exact:true}).click();await initialCall.waitFor({state:'hidden'});
    assert.equal(await page.evaluate(()=>window.__commands.at(-1).command),'record_call','Workspace uses the existing call workflow');
    assert.equal(errors.length,0,errors.join('\n'));
    console.log('CRM workspace call smoke passed: direct call dialog, sidebar navigation mode, cancel URL cleanup and saved call.');
  } else {
  await page.goto(base);
  await page.getByRole('heading', { name: 'Client CRM', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Call & Client', exact: true }).click();
  assert.equal(await page.locator('article input:visible, article textarea:visible, article select:visible').count(),0,'Client overview displays details instead of inline fields');
  await page.getByText('No remarks recorded.',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Edit Client Details',exact:true}).click();
  const detailsDialog=page.getByRole('dialog',{name:'Edit Client Details & Follow-up',exact:true});
  assert.equal(await detailsDialog.getByLabel('Customer Name *',{exact:true}).inputValue(),'Example Client');
  await detailsDialog.getByLabel('Remarks',{exact:true}).fill('Unsaved remark');
  await detailsDialog.getByRole('button',{name:'Cancel',exact:true}).click();
  assert.equal(await page.evaluate(()=>window.__commands.length),0,'Cancelling must not save');
  await page.getByRole('button',{name:'Edit Client Details',exact:true}).click();
  assert.equal(await detailsDialog.getByLabel('Remarks',{exact:true}).inputValue(),'','Reopening discards cancelled edits');
  await detailsDialog.getByLabel('Contact Source').selectOption('Website');
  await detailsDialog.getByLabel('Next Follow-up (Sri Lanka)',{exact:true}).fill('2026-12-24T11:00');
  await detailsDialog.getByLabel('Remarks',{exact:true}).fill('Call with updated options');
  await detailsDialog.getByLabel('Customer Feedback',{exact:true}).fill('Prefers Colombo 02');
  await page.evaluate(()=>{window.__failCommand='details';});
  await detailsDialog.getByRole('button',{name:'Save Client Details',exact:true}).click();
  await detailsDialog.getByRole('alert').waitFor();
  assert.equal(await detailsDialog.getByLabel('Remarks',{exact:true}).inputValue(),'Call with updated options','Save failure retains edits');
  await page.evaluate(()=>{delete window.__failCommand;});
  await detailsDialog.getByRole('button',{name:'Save Client Details',exact:true}).click();
  await detailsDialog.waitFor({state:'hidden'});
  assert.ok(await page.evaluate(()=>window.__commands.some(c=>c.command==='details'&&c.data.next_follow_up_at==='2026-12-24T05:30:00.000Z'&&c.data.contact_source==='Website'&&c.data.feedback==='Prefers Colombo 02')));
  await page.getByRole('button',{name:'+ Log or Schedule a Follow-up Call',exact:true}).click();
  const followupDialog=page.getByRole('dialog',{name:'Log or Schedule a Follow-up Call',exact:true});
  await followupDialog.getByLabel('Call Time (Sri Lanka)',{exact:true}).fill('2026-12-24T09:30');
  await followupDialog.getByLabel('Call Status').selectOption('scheduled');
  await followupDialog.getByLabel('Discussion / Outcome',{exact:true}).fill('Discuss available apartments');
  await page.setViewportSize({width:390,height:844});
  assert.ok(await followupDialog.evaluate(el=>el.getBoundingClientRect().width<=innerWidth),'Follow-up popup fits mobile');
  await page.screenshot({path:path.join(out,'crm-follow-up-popup-mobile.png'),fullPage:true});
  await followupDialog.getByRole('button',{name:'Save Follow-up Call',exact:true}).click();
  await followupDialog.waitFor({state:'hidden'});
  assert.ok(await page.evaluate(()=>window.__commands.some(c=>c.command==='call'&&c.data.called_at==='2026-12-24T04:00:00.000Z'&&c.data.call_status==='scheduled'&&c.data.notes==='Discuss available apartments')));
  await page.setViewportSize({width:1440,height:1050});
  await page.screenshot({path:path.join(out,'crm-client-details-display.png'),fullPage:true});
  await page.getByRole('button', { name: 'Update Call', exact: true }).click();
  await page.getByRole('dialog',{name:'Edit Call',exact:true}).getByRole('button',{name:'Cancel',exact:true}).click();
  assert.ok(await page.evaluate(()=>!window.__commands.some(c=>c.command==='call_update')));
  await page.getByRole('button', { name: 'Update Call', exact: true }).click();
  await page.getByRole('dialog',{name:'Edit Call',exact:true}).getByLabel('Call Status',{exact:true}).selectOption('completed');
  await page.getByRole('dialog',{name:'Edit Call',exact:true}).getByRole('button',{name:'Save Call',exact:true}).click();
  await page.waitForFunction(() => window.__commands.some(c=>c.command==='call_update' && c.data.call_status==='completed'));
  await page.getByRole('button', { name: 'Update Call', exact: true }).click();
  const callStatusDialog=page.getByRole('dialog',{name:'Edit Call',exact:true});
  await callStatusDialog.getByLabel('Call Status').selectOption('cancelled');
  await callStatusDialog.getByRole('button',{name:'Save Call',exact:true}).click();
  await callStatusDialog.waitFor({state:'hidden'});
  assert.ok(await page.evaluate(()=>window.__commands.some(c=>c.command==='call_update'&&c.data.call_id==='planned-call'&&c.data.call_status==='cancelled')));
  await page.getByRole('button', { name: 'Requirements', exact: true }).click();
  assert.equal(await page.getByRole('heading',{name:'Inquiry Status & Priority',exact:true}).count(),0,'Status and priority are not part of Requirements');
  await page.getByRole('button',{name:'Call & Client',exact:true}).click();
  await page.getByRole('heading',{name:'Inquiry Status & Priority',exact:true}).waitFor();
  assert.equal(await page.locator('article details').count(),0,'CRM details use display cards instead of expandable editors');
  assert.equal(await page.getByLabel('Inquiry Priority', {exact:true}).count(),0,'Priority dropdown is hidden until editing');
  assert.equal(await page.getByLabel('Inquiry Status', {exact:true}).count(),0,'Status dropdown is hidden until editing');
  await page.getByRole('button',{name:'Change Priority',exact:true}).click();
  const inquiryPriority = page.getByLabel('Inquiry Priority', { exact: true });
  await inquiryPriority.waitFor();
  assert.deepEqual(await inquiryPriority.locator('option').allTextContents(), ['Low', 'Normal', 'High', 'Urgent']);
  assert.equal(await inquiryPriority.inputValue(), 'Normal');
  await inquiryPriority.selectOption('High');
  await page.getByRole('dialog',{name:'Change Inquiry Priority',exact:true}).getByRole('button',{name:'Cancel',exact:true}).click();
  assert.ok(await page.evaluate(()=>!window.__commands.some(c=>c.command==='inquiry_priority')),'Cancelling priority changes does not save');
  await page.getByRole('button',{name:'Change Priority',exact:true}).click();
  assert.equal(await inquiryPriority.inputValue(),'Normal','Cancelling resets priority edits');
  await inquiryPriority.selectOption('Urgent');
  await page.getByRole('button', { name: 'Save Priority', exact: true }).click();
  await page.waitForFunction(() => window.__commands.some(c=>c.command==='inquiry_priority' && c.data.priority==='Urgent'));
  await page.getByRole('dialog').waitFor({state:'hidden'});
  await page.getByRole('button',{name:'Change Status',exact:true}).click();
  const inquiryStatus = page.getByLabel('Inquiry Status', { exact: true });
  await inquiryStatus.waitFor();
  assert.deepEqual(await inquiryStatus.locator('option').allTextContents(), ['Active', 'On Hold', 'Closed', 'Lost']);
  assert.equal(await inquiryStatus.inputValue(), 'Active');
  await inquiryStatus.selectOption('On Hold');
  await page.setViewportSize({width:390,height:844});
  assert.ok(await page.getByRole('dialog').evaluate(el=>el.getBoundingClientRect().width<=innerWidth),'Status popup fits mobile width');
  await page.screenshot({path:path.join(out,'crm-status-popup-mobile.png'),fullPage:true});
  await page.setViewportSize({width:1440,height:1050});
  await page.evaluate(()=>{window.__failCommand='inquiry_status';});
  await page.getByRole('button', { name: 'Save Inquiry Status', exact: true }).click();
  await page.getByRole('dialog').getByRole('alert').waitFor();
  assert.equal(await inquiryStatus.inputValue(),'On Hold','A failed status save preserves the selected value');
  await page.evaluate(()=>{delete window.__failCommand;});
  await page.getByRole('button', { name: 'Save Inquiry Status', exact: true }).click();
  await page.waitForFunction(() => window.__commands.some(c=>c.command==='inquiry_status' && c.data.inquiry_status==='On Hold'));
  await page.getByRole('dialog').waitFor({state:'hidden'});
  await page.getByRole('button',{name:'Change Status',exact:true}).click();
  await inquiryStatus.selectOption('Closed');
  assert.equal(await page.getByLabel('Closure Outcome', { exact: true }).count(),0,'Won is only available after legal completion');
  await page.getByLabel('Closure Summary *', { exact: true }).fill('No longer looking');
  await page.getByRole('button', { name: 'Save Inquiry Status', exact: true }).click();
  await page.waitForFunction(() => window.__commands.some(c=>c.command==='inquiry_status' && c.data.inquiry_status==='Closed' && c.data.stage==='closed_lost'));
  await page.getByRole('dialog').waitFor({state:'hidden'});
  await page.getByRole('button',{name:'Change Status',exact:true}).click();
  await inquiryStatus.selectOption('Lost');
  assert.equal(await page.getByLabel('Closure Outcome', { exact: true }).count(), 0);
  await page.getByLabel('Loss Reason *', { exact: true }).fill('Client chose another agent');
  await page.getByRole('button', { name: 'Save Inquiry Status', exact: true }).click();
  await page.waitForFunction(() => window.__commands.some(c=>c.command==='inquiry_status' && c.data.inquiry_status==='Lost' && c.data.stage==='closed_lost'));
  await page.getByRole('dialog').waitFor({state:'hidden'});
  await page.getByRole('button',{name:'Requirements',exact:true}).click();
  await page.evaluate(() => { delete window.__nav; });
  const requirementsText=page.getByPlaceholder('Describe what you need, or paste C7 refs', { exact: false });
  const beforeImport=await page.evaluate(()=>window.__commands.length);
  await page.getByRole('button',{name:'Import from Call Notes',exact:true}).click();
  const importPopup=page.getByRole('dialog',{name:'Import from Call Notes',exact:true});
  assert.equal(await importPopup.getByLabel('Call to import',{exact:true}).locator('option').count(),2,'Only calls linked to this inquiry can be selected');
  assert.equal(await importPopup.getByLabel('Call to import',{exact:true}).inputValue(),'call1','A completed call with notes is selected first');
  await importPopup.getByLabel('Call notes preview',{exact:true}).getByText('Asked about an apartment',{exact:true}).waitFor();
  assert.equal(await importPopup.getByText('Second call only notes',{exact:true}).count(),0,'Notes from other inquiries are not shown');
  await importPopup.getByRole('button',{name:'Import Notes',exact:true}).click();
  assert.equal(await requirementsText.inputValue(),'Asked about an apartment');
  assert.equal(await page.evaluate(()=>window.__commands.length),beforeImport,'Import only edits the draft');
  assert.equal(await page.evaluate(()=>window.__paragraphSearches||0),0,'Import does not trigger an automatic search');
  await page.getByRole('button',{name:'Import from Call Notes',exact:true}).click();
  assert.equal(await importPopup.getByLabel('Import mode',{exact:true}).inputValue(),'append');
  await importPopup.getByLabel('Call to import',{exact:true}).selectOption('planned-call');
  await importPopup.getByRole('button',{name:'Cancel',exact:true}).click();
  assert.equal(await requirementsText.inputValue(),'Asked about an apartment','Cancel preserves the existing draft');
  await page.getByRole('button',{name:'Import from Call Notes',exact:true}).click();
  await importPopup.getByLabel('Call to import',{exact:true}).selectOption('planned-call');
  await importPopup.getByRole('button',{name:'Import Notes',exact:true}).click();
  assert.equal(await requirementsText.inputValue(),'Asked about an apartment\n\nCall back with options','Import appends by default when text already exists');
  await page.getByRole('button',{name:'Import from Call Notes',exact:true}).click();
  await importPopup.getByLabel('Import mode',{exact:true}).selectOption('replace');
  await page.setViewportSize({width:390,height:844});
  assert.ok(await importPopup.evaluate(el=>el.getBoundingClientRect().width<=innerWidth),'Call-note import popup fits mobile width');
  await page.screenshot({path:path.join(out,'crm-import-call-notes-mobile.png'),fullPage:true});
  await page.setViewportSize({width:1440,height:1050});
  await importPopup.getByRole('button',{name:'Import Notes',exact:true}).click();
  assert.equal(await requirementsText.inputValue(),'Asked about an apartment','Replace imports the selected call without duplicating existing text');
  await page.getByRole('button',{name:'Search Properties',exact:true}).click();
  await page.waitForFunction(()=>window.__lastParagraph==='Asked about an apartment');
  assert.equal(await page.getByRole('button', { name: 'Refine Requirements / Enter Manually', exact: true }).count(),0,'The manual requirement summary section is removed');
  assert.equal(await page.locator('select[name="status"]').inputValue(), 'Active');
  assert.equal(await page.locator('input[name="q"]').last().isVisible(),false,'CRM keeps parsed filter controls hidden');
  assert.equal(await page.evaluate(() => window.__nav), undefined, 'Embedded search must not navigate');
  await page.getByPlaceholder('Describe what you need, or paste C7 refs', { exact: false }).fill('Three bedroom apartment in Colombo 02');
  await page.getByRole('button', { name: 'Search Properties', exact: true }).click();
  await page.waitForFunction(() => window.__preview?.bedrooms_min === '3');
  assert.equal(await page.locator('input[name="bedrooms_min"]').inputValue(), '3');
  await page.getByRole('button',{name:'Import from Call Notes',exact:true}).click();
  await importPopup.getByRole('button',{name:'Import Notes',exact:true}).click();
  assert.equal(await page.getByRole('button',{name:'Save Inquiry',exact:true}).isDisabled(),true,'Imported notes must be searched before saving');
  await page.getByRole('button',{name:'Search Properties',exact:true}).click();
  await page.getByRole('button', { name: 'Save Inquiry', exact: true }).click();
  await page.waitForFunction(() => window.__commands.some(c=>c.command==='inquiry' && c.data.filters.bedrooms_min==='3'));
  assert.equal(await page.evaluate(() => window.__commands.find(c=>c.command==='inquiry').data.filters.city), 'Colombo 02', 'Saving still captures parsed requirements from the hidden filter fields');
  assert.equal(await page.evaluate(()=>window.__commands.find(c=>c.command==='inquiry').data.description),'Three bedroom apartment in Colombo 02\n\nAsked about an apartment','Imported notes are included when saving the inquiry');
  assert.deepEqual(await page.evaluate(()=>window.__commands.find(c=>c.command==='inquiry').data.selected_property_ids),[],'Saving requirements does not automatically add every match');
  await page.getByRole('checkbox',{name:'Select property C7-104',exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Save Inquiry',exact:true}).count(),1,'Requirements have one save button');
  assert.equal(await page.getByRole('checkbox',{name:'Select property C7-101',exact:true}).count(),0,'Existing options are labelled rather than added again');
  await page.getByRole('checkbox',{name:'Select all matching properties',exact:true}).check();
  assert.equal(await page.getByRole('checkbox',{name:'Select property C7-104',exact:true}).isChecked(),true);
  assert.equal(await page.getByRole('checkbox',{name:'Select property C7-105',exact:true}).isChecked(),true);
  await page.getByRole('checkbox',{name:'Select all matching properties',exact:true}).uncheck();
  await page.getByRole('checkbox',{name:'Select property C7-104',exact:true}).check();
  const beforeStale=await page.evaluate(()=>window.__commands.length);
  await requirementsText.fill('Apartment with sea view');
  await page.getByRole('button',{name:'Search Properties',exact:true}).click();
  await page.waitForFunction(()=>window.__preview?.q==='sea view');
  assert.equal(await page.evaluate(()=>window.__commands.length),beforeStale,'Stale selections wait for refreshed requirements');
  await page.getByRole('checkbox',{name:'Select property C7-104',exact:true}).waitFor();
  assert.equal(await page.getByRole('checkbox',{name:'Select property C7-104',exact:true}).isChecked(),false,'Changing filters clears the old selection');
  await page.getByRole('checkbox',{name:'Select property C7-104',exact:true}).check();
  await page.evaluate(()=>{window.__failCommand='inquiry';});
  await page.getByRole('button',{name:'Save Inquiry & Add Selected Properties',exact:true}).click();
  await page.getByRole('alert').filter({hasText:'Test save failed.'}).waitFor();
  assert.equal(await page.getByRole('checkbox',{name:'Select property C7-104',exact:true}).isChecked(),true,'A failed save retains selected matches');
  await page.evaluate(()=>{delete window.__failCommand;});
  await page.screenshot({path:path.join(out,'crm-matching-property-selection-desktop.png'),fullPage:true});
  await page.getByRole('button',{name:'Save Inquiry & Add Selected Properties',exact:true}).click();
  assert.equal(await page.getByRole('button',{name:'Requirements',exact:true}).getAttribute('aria-pressed'),'true','Saving selected properties keeps the current tab open');
  await page.getByRole('button',{name:'Property Options',exact:true}).click();
  await page.getByRole('heading',{name:'Inside Property Options (4)',exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.__commands.filter(c=>c.command==='inquiry'&&c.data.selected_property_ids.length).at(-1).data.selected_property_ids),['p4']);
  assert.equal(await page.getByRole('link',{name:'C7-105',exact:true}).count(),0,'Unselected matches are not added to Property Options');
  const selectedOption=page.locator('li').filter({has:page.getByRole('link',{name:'C7-104',exact:true})});
  assert.equal(await selectedOption.getByRole('checkbox',{name:'Shared with Client',exact:true}).isChecked(),false,'Adding a property does not mark it as shared');
  await page.getByRole('button', { name: 'Property Options', exact: true }).click();
  await page.getByRole('button', { name: 'Appointments', exact: true }).click();
  await page.getByRole('button', { name: '+ Record Appointment', exact: true }).click();
  assert.equal(await page.locator('select[name="option_id"] option').count(), 6, 'Three inside and two outside options must be available');
  await page.locator('select[name="option_id"]').selectOption('outside-2');
  await page.locator('input[name="scheduled_at"]').fill('2026-12-25T10:00');
  await page.getByRole('dialog').getByLabel('Member *',{exact:true}).selectOption('staff-1');
  await page.getByRole('dialog').locator('select[name="status"]').selectOption('completed');
  await page.getByRole('button', { name: 'Save Appointment', exact: true }).click();
  await page.waitForFunction(() => window.__commands.some(c=>c.command==='appointment' && c.data.option_id==='outside-2'));
  assert.equal(await page.evaluate(() => window.__commands.find(c=>c.command==='appointment').data.scheduled_at), '2026-12-25T04:30:00.000Z');
  await page.getByRole('button', { name: '+ Record Phone Call', exact: true }).click();
  await page.getByRole('dialog').locator('input[name="customer_name"]').fill('General Caller');
  await page.getByRole('dialog').locator('input[name="phone"]').fill('0777654321');
  const sourceSelect = page.getByRole('dialog').getByLabel('Contact Source');
  assert.deepEqual(await sourceSelect.locator('option').allTextContents(), ['Select Platform', 'Facebook', 'Ikman.lk', 'Lanka Property', 'Website']);
  assert.equal(await sourceSelect.inputValue(), '');
  await sourceSelect.selectOption('Facebook');
  assert.equal(await page.getByRole('dialog').locator('[name="next_follow_up_at"], [name="remarks"]').count(), 0);
  assert.equal(await page.getByRole('dialog').locator('[name="inquiry_status"]').count(), 0);
  assert.equal(await page.getByRole('dialog').locator('[name="priority"]').count(), 0);
  await page.getByRole('button', { name: 'Save Call', exact: true }).click();
  await page.waitForFunction(() => window.__commands.some(c=>c.command==='record_call' && c.data.ref_no===''));
  assert.equal(await page.evaluate(() => window.__commands.find(c=>c.command==='record_call').data.contact_source), 'Facebook');
  await page.getByRole('button', { name: 'Requirements', exact: true }).click();
  await page.screenshot({ path: path.join(out, 'crm-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: path.join(out, 'crm-mobile.png'), fullPage: true });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'CRM must fit mobile width');
  await page.setViewportSize({ width: 1440, height: 1050 });
  await page.goto(`${base}?no-notes=1`);
  assert.equal(await page.getByRole('button',{name:'Import from Call Notes',exact:true}).isDisabled(),true,'Import is disabled when the inquiry has no call notes');
  await page.goto(`${base}?closed=1`);
  await page.getByRole('button',{name:'Requirements',exact:true}).click();
  assert.equal(await page.getByRole('button',{name:'Import from Call Notes',exact:true}).count(),0,'Closed inquiries remain read-only');
  await page.goto(`${base}?calendar=1`);
  await page.getByRole('heading', { name: 'December 2026', exact: true }).waitFor();
  assert.equal(await page.getByLabel('Calendar date', {exact:true}).count(), 1, 'A single main calendar has one date picker');
  assert.equal(await page.locator('aside').count(), 0, 'The mini calendar sidebar is removed');
  await page.getByRole('button', { name: 'Add call on 2026-12-23 at 10:30', exact: true }).click();
  assert.equal(await page.getByRole('dialog').locator('input[name="called_at"]').inputValue(), '2026-12-23T10:30');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.screenshot({ path: path.join(out, 'crm-calendar-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Calendar must fit mobile width');
  await page.screenshot({ path: path.join(out, 'crm-calendar-mobile.png'), fullPage: true });
  await page.getByRole('button', { name: 'week', exact: true }).click();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Week grid must scroll inside its container');
  await page.getByRole('button', { name: 'month', exact: true }).click();
  await page.getByRole('button', { name: /Early Month Client/ }).waitFor();
  await page.getByRole('button', { name: /Adjacent Month Client/ }).waitFor();
  assert.equal(await page.getByRole('button', { name: /^Open day / }).count(), 35, 'Month uses complete Monday-to-Sunday rows');
  assert.ok(await page.evaluate(() => window.__calendarReads.some(r=>r.day==='2026-12-01' && r.period==='month')), 'Month requests the entire displayed month');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Month must scroll inside its container');
  await page.screenshot({path:path.join(out,'crm-calendar-month-mobile.png'),fullPage:true});
  await page.setViewportSize({width:1440,height:1050});
  await page.screenshot({path:path.join(out,'crm-calendar-month-desktop.png'),fullPage:true});
  await page.getByRole('button', {name:/Early Month Client/}).click();
  await page.getByRole('dialog',{name:'Call Details',exact:true}).waitFor();
  await page.getByRole('dialog').getByText('Early Month Client',{exact:true}).waitFor();
  await page.getByRole('dialog').getByRole('button',{name:'Close',exact:true}).click();
  await page.getByRole('button', {name:'Next calendar period',exact:true}).click();
  await page.getByRole('heading', {name:'January 2027',exact:true}).waitFor();
  assert.equal(await page.getByLabel('Calendar date',{exact:true}).inputValue(),'2027-01-01');
  await page.getByRole('button', {name:'Previous calendar period',exact:true}).click();
  await page.getByRole('button', {name:'Show 1 more events on 2026-12-23',exact:true}).click();
  assert.equal(await page.getByRole('button',{name:'day',exact:true}).getAttribute('aria-pressed'),'true');
  await page.getByRole('button', {name:/Extra Client Two/}).waitFor();
  assert.ok(await page.getByLabel('Call calendar',{exact:true}).evaluate(el=>el.scrollTop>0),'Opening a day restores the working-hours scroll');
  await page.getByRole('button', {name:'month',exact:true}).click();
  await page.getByRole('button', {name:'Open day 2026-11-30',exact:true}).click();
  await page.getByRole('button', {name:'Add call on 2026-11-30 at 10:30',exact:true}).click();
  assert.equal(await page.getByRole('dialog').locator('input[name="called_at"]').inputValue(),'2026-11-30T10:30');
  await page.getByRole('button',{name:'Cancel',exact:true}).click();
  await page.setViewportSize({width:390,height:844});
  await page.getByRole('button', { name: 'day', exact: true }).click();
  await page.getByLabel('Calendar date', { exact: true }).fill('2027-01-05');
  await page.getByRole('button', { name: 'Add call on 2027-01-05 at 10:30', exact: true }).click();
  assert.equal(await page.getByRole('dialog').locator('select[name="call_status"],select[name="direction"]').count(),0);
  await page.getByRole('dialog').locator('input[name="customer_name"]').fill('Calendar Caller');
  await page.getByRole('dialog').locator('input[name="phone"]').fill('0777654321');
  await page.getByRole('button', { name: 'Save Call', exact: true }).click();
  await page.waitForFunction(() => window.__commands.some(c=>c.command==='record_call' && c.data.called_at==='2027-01-05T05:00:00.000Z' && c.data.call_status==='scheduled'));
  await page.getByRole('button', { name: /Calendar Caller.*10:30/ }).waitFor();
  await page.getByRole('button', { name: 'Add call on 2027-01-05 at 11:00', exact: true }).click();
  await page.getByLabel('Customer Name *', { exact: true }).fill('Example');
  await page.getByRole('option', { name: 'Example Client 0771234567', exact: true }).click();
  await page.getByRole('button', { name: 'Save Call', exact: true }).click();
  await page.waitForFunction(() => window.__commands.some(c=>c.command==='record_call' && c.id==='client-1' && c.data.call_status==='scheduled'));
  await page.goto(`${base}?list=1`);
  await page.setViewportSize({width:1440,height:1050});
  await page.getByRole('heading', { name: 'Clients & Agents', exact: true }).waitFor();
  await page.getByRole('button', { name: 'View client Example Client',exact:true }).waitFor();
  await page.getByRole('button',{name:'View client Example Client',exact:true}).click();
  const clientPopup=page.getByRole('dialog',{name:'Client Details',exact:true});
  await clientPopup.getByText('Client profile remark',{exact:true}).waitFor();
  assert.equal(await clientPopup.getByText('First call only notes',{exact:true}).count(),0,'Client popup does not display call details');
  assert.equal(await clientPopup.locator('form, input, select, textarea').count(),0,'Client popup starts with client details only');
  await clientPopup.getByRole('button',{name:'View Calls (3)',exact:true}).waitFor();
  await clientPopup.getByRole('button',{name:'View Inquiries (2)',exact:true}).waitFor();
  await page.screenshot({path:path.join(out,'crm-single-client-popup-desktop.png'),fullPage:true});
  await clientPopup.getByRole('button',{name:'View Calls (3)',exact:true}).click();
  assert.equal(await page.evaluate(()=>new URL(window.__nav,location.origin).searchParams.get('owner')),'client-1');
  assert.equal(await page.evaluate(()=>new URL(window.__nav,location.origin).searchParams.get('tab')),'calls');
  await page.getByRole('button',{name:'View client Example Client',exact:true}).click();
  await clientPopup.getByRole('button',{name:'Edit Client Details',exact:true}).click();
  const editClientPopup=page.getByRole('dialog',{name:'Edit Client Details',exact:true});
  await editClientPopup.getByLabel('Customer Name *',{exact:true}).fill('Updated Client');
  await page.evaluate(()=>{window.__failCommand='client_details';});
  await editClientPopup.getByRole('button',{name:'Save Client Details',exact:true}).click();
  await editClientPopup.getByRole('alert').waitFor();
  assert.equal(await editClientPopup.getByLabel('Customer Name *',{exact:true}).inputValue(),'Updated Client');
  await page.evaluate(()=>{delete window.__failCommand;});
  await editClientPopup.getByRole('button',{name:'Save Client Details',exact:true}).click();
  await editClientPopup.waitFor({state:'hidden'});
  await page.getByRole('button',{name:'View client Updated Client',exact:true}).click();
  await clientPopup.getByRole('button',{name:'+ Record Call',exact:true}).click();
  const addClientCall=page.getByRole('dialog',{name:'Record Phone Call',exact:true});
  assert.equal(await addClientCall.getByLabel('Customer Name *',{exact:true}).inputValue(),'Updated Client');
  assert.equal(await addClientCall.getByLabel('Phone Number *',{exact:true}).inputValue(),'0771234567');
  await addClientCall.getByLabel('Call Time (Sri Lanka)',{exact:true}).fill('2026-12-23T15:00');
  await addClientCall.getByRole('button',{name:'Save Call',exact:true}).click();
  await addClientCall.waitFor({state:'hidden'});
  assert.deepEqual(await page.evaluate(()=>[window.__clients.length,window.__callRecords.length,window.__inquiries.length]),[1,4,2],'Adding a client call creates neither another client nor an inquiry');
  assert.equal(await page.evaluate(()=>new URL(window.__nav,location.origin).searchParams.get('tab')),'calls');
  await page.goto(`${base}?calls=1`);
  await page.getByRole('heading',{name:'Calls',exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:/^View call /}).count(),3,'Calls tab contains every individual call, including linked calls');
  await page.screenshot({path:path.join(out,'crm-calls-list-desktop.png'),fullPage:true});
  await page.getByRole('button',{name:'View call call-one',exact:true}).click();
  const callPopup=page.getByRole('dialog',{name:'Call Details',exact:true});
  await callPopup.getByText('First call only notes',{exact:true}).waitFor();
  assert.equal(await callPopup.getByText('Second call only notes',{exact:true}).count(),0,'A call popup contains only the selected call');
  assert.equal(await callPopup.getByText('Client profile remark',{exact:true}).count(),0,'A call popup does not display unrelated client notes');
  await callPopup.getByRole('button',{name:'Convert to Inquiry',exact:true}).click();
  const convertPopup=page.getByRole('dialog',{name:'Convert Call to Inquiry',exact:true});
  await convertPopup.getByLabel('Inquiry Title *',{exact:true}).fill('Apartment rental requirement');
  await page.evaluate(()=>{window.__failCommand='convert_call';});
  await convertPopup.getByRole('button',{name:'Convert to Inquiry',exact:true}).click();
  await convertPopup.getByRole('alert').waitFor();
  assert.equal(await convertPopup.getByLabel('Inquiry Title *',{exact:true}).inputValue(),'Apartment rental requirement');
  await page.evaluate(()=>{delete window.__failCommand;});
  await convertPopup.getByRole('button',{name:'Convert to Inquiry',exact:true}).click();
  await convertPopup.waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>new URL(window.__nav,location.origin).searchParams.get('inquiry')),'converted-call-one');
  assert.deepEqual(await page.evaluate(()=>[window.__clients.length,window.__callRecords.length,window.__inquiries.length]),[1,3,3]);
  await page.getByRole('button',{name:'View call call-one',exact:true}).click();
  await callPopup.getByRole('button',{name:'Open Process',exact:true}).waitFor();
  assert.equal(await callPopup.getByRole('button',{name:'Convert to Inquiry',exact:true}).count(),0,'Converted calls retain a link instead of creating duplicate inquiries');
  await callPopup.getByRole('button',{name:'Close',exact:true}).click();
  await page.getByRole('button',{name:'View call call-two',exact:true}).click();
  await callPopup.getByText('Second call only notes',{exact:true}).waitFor();
  await callPopup.getByRole('button',{name:'Convert to Inquiry',exact:true}).click();
  await convertPopup.getByLabel('Inquiry Title *',{exact:true}).fill('Separate house requirement');
  await convertPopup.getByRole('button',{name:'Convert to Inquiry',exact:true}).click();
  await convertPopup.waitFor({state:'hidden'});
  assert.deepEqual(await page.evaluate(()=>[window.__clients.length,window.__callRecords.length,window.__inquiries.length]),[1,3,4],'One client supports multiple calls and separate inquiries');
  await page.getByRole('button',{name:'View call call-planned',exact:true}).click();
  await callPopup.getByText('Planned call only notes',{exact:true}).waitFor();
  await page.setViewportSize({width:390,height:844});
  assert.ok(await callPopup.evaluate(el=>el.getBoundingClientRect().width<=innerWidth));
  await page.screenshot({path:path.join(out,'crm-single-call-popup-mobile.png'),fullPage:true});
  await callPopup.getByRole('button',{name:'Update Call',exact:true}).click();
  const updateCallPopup=page.getByRole('dialog',{name:'Edit Call',exact:true});
  await updateCallPopup.getByLabel('Call Status',{exact:true}).selectOption('completed');
  await updateCallPopup.getByRole('button',{name:'Save Call',exact:true}).click();
  await updateCallPopup.waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>window.__callRecords.find(c=>c.id==='call-planned').status),'completed');
  await page.goto(`${base}?inquiries=1`);
  await page.getByRole('link',{name:/Apartment inquiry/}).waitFor();
  await page.getByRole('link',{name:/House inquiry/}).waitFor();
  await page.setViewportSize({width:1440,height:1050});
  await page.goto(`${base}?normal=1`);
  assert.equal(await page.getByRole('button',{name:'Import from Call Notes',exact:true}).count(),0,'Call-note import is limited to CRM');
  assert.equal(await page.locator('select[name="status"]').inputValue(), 'Active');
  await page.locator('select[name="status"]').selectOption('');
  await page.waitForFunction(() => window.__nav?.startsWith('/app/properties?'));
  assert.equal(await page.evaluate(() => new URL(window.__nav, location.origin).searchParams.get('status')), '');
  await page.getByRole('button', { name: 'Clear Filters', exact: true }).click();
  await page.waitForFunction(() => new URL(window.__nav,location.origin).searchParams.get('status')==='Active');

  // Audit regressions: preserve drafts/selections, reject stale descriptions and clear all criteria.
  await page.goto(base);
  const auditText=page.getByPlaceholder('Describe what you need, or paste C7 refs',{exact:false});
  await auditText.fill('Three bedroom apartment in Colombo 02');
  await page.getByRole('button',{name:'Search Properties',exact:true}).click();
  await page.getByRole('checkbox',{name:'Select property C7-104',exact:true}).check();
  await page.getByRole('button',{name:'Call & Client',exact:true}).click();
  await page.getByRole('button',{name:'Requirements',exact:true}).click();
  assert.equal(await auditText.inputValue(),'Three bedroom apartment in Colombo 02','Tab switches preserve requirement text');
  assert.equal(await page.getByRole('checkbox',{name:'Select property C7-104',exact:true}).isChecked(),true,'Tab switches preserve property selections');
  const beforePropertyPreview=dialogs.length;
  await page.getByRole('link',{name:'C7-101',exact:true}).click();
  assert.equal(dialogs.length,beforePropertyPreview,'Property previews do not discard or interrupt the draft');
  await auditText.fill('House in Kandy with a different budget');
  assert.equal(await page.getByRole('button',{name:'Save Inquiry & Add Selected Properties',exact:true}).isDisabled(),true,'Changed text cannot be saved with previous filters');
  assert.equal(await page.evaluate(()=>window.__commands.length),0,'No mismatched requirement is saved');
  await page.getByRole('button',{name:'Search Properties',exact:true}).click();
  await page.getByRole('button',{name:'Save Inquiry & Add Selected Properties',exact:true}).click();
  await page.getByRole('button',{name:'Property Options',exact:true}).click();
  await page.getByRole('button',{name:'Remove C7-104',exact:true}).click();
  const removePopup=page.getByRole('dialog',{name:'Remove Property Option',exact:true});
  await removePopup.getByRole('button',{name:'Cancel',exact:true}).click();
  assert.equal(await page.evaluate(()=>window.__commands.filter(c=>c.command==='remove_option').length),0,'Cancel does not remove a property');
  await page.getByRole('button',{name:'Remove C7-104',exact:true}).click();
  await removePopup.getByRole('button',{name:'Remove Property',exact:true}).click();
  await removePopup.waitFor({state:'hidden'});
  assert.equal(await page.getByRole('button',{name:'Remove C7-104',exact:true}).count(),0,'Confirmed removal updates property options');
  assert.equal(await page.getByRole('button',{name:'Remove C7-101',exact:true}).count(),0,'Shared options have no remove action');
  await page.getByRole('button',{name:'Requirements',exact:true}).click();
  await page.getByRole('button',{name:'Clear Filters',exact:true}).click();
  await page.waitForFunction(()=>window.__preview?.bedrooms_min===''&&window.__preview?.property_type==='');
  assert.deepEqual(await page.evaluate(()=>Object.entries(window.__preview).filter(([key,value])=>!['status','advanced'].includes(key)&&value)),[],'Clear resets hidden advanced criteria too');
  assert.equal(await auditText.inputValue(),'');
  assert.equal(await page.getByRole('button',{name:'Save Inquiry',exact:true}).isDisabled(),true,'Empty requirements cannot be saved');

  // The shared popup isolates the background, traps keyboard focus and restores its trigger.
  const callTrigger=page.getByRole('button',{name:'+ Record Phone Call',exact:true});
  await callTrigger.click();
  const auditCall=page.getByRole('dialog',{name:'Record Phone Call',exact:true});
  assert.equal(await auditCall.evaluate(el=>el.contains(document.activeElement)),true,'Opening a popup moves focus into it');
  assert.equal(await page.locator('main').evaluate(el=>Boolean(el.closest('[inert]'))),true,'The background is inert');
  for(let i=0;i<35;i++){await page.keyboard.press('Tab');assert.equal(await auditCall.evaluate(el=>el.contains(document.activeElement)),true,'Tab stays in the popup');}
  await page.keyboard.press('Escape');
  await auditCall.waitFor({state:'hidden'});
  assert.equal(await callTrigger.evaluate(el=>el===document.activeElement),true,'Closing restores trigger focus');
  assert.equal(await page.locator('main').evaluate(el=>Boolean(el.closest('[inert]'))),false);

  // Record a follow-up directly against the client's existing inquiry.
  await page.goto(`${base}?list=1`);
  await page.getByRole('button',{name:'View client Example Client',exact:true}).click();
  await page.getByRole('dialog').getByRole('button',{name:'+ Record Call',exact:true}).click();
  await page.getByRole('dialog').getByRole('checkbox',{name:'Link to Existing Inquiry',exact:true}).check();
  await page.getByRole('dialog').getByLabel('Find Existing Inquiry',{exact:true}).fill('Apartment');
  await page.getByRole('dialog').getByRole('option',{name:'Apartment inquiry',exact:true}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Save Call',exact:true}).click();
  await page.waitForFunction(()=>window.__commands.some(c=>c.command==='record_call'&&c.data.case_id==='inquiry-1'));
  assert.equal(await page.evaluate(()=>window.__callRecords.at(-1).case_id),'inquiry-1');

  // Link an already recorded call, correct its details, and browse paginated snapshots.
  await page.goto(`${base}?calls=1`);
  await page.getByRole('button',{name:'View call call-one',exact:true}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Link to Existing Inquiry',exact:true}).click();
  const linkPopup=page.getByRole('dialog',{name:'Link Call to Inquiry',exact:true});
  await linkPopup.getByLabel('Find Existing Inquiry',{exact:true}).fill('Apartment');
  await linkPopup.getByRole('option',{name:'Apartment inquiry',exact:true}).click();
  await linkPopup.getByRole('button',{name:'Link Call',exact:true}).click();
  await linkPopup.waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>window.__callRecords[0].case_id),'inquiry-1');
  assert.equal(await page.evaluate(()=>window.__inquiries.length),2,'Linking a call creates no duplicate inquiry');
  await page.getByRole('button',{name:'View call call-one',exact:true}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Edit Call',exact:true}).click();
  const editCall=page.getByRole('dialog',{name:'Edit Call',exact:true});
  await editCall.locator('input[name="called_at"]').fill('2026-12-26T09:30');
  await editCall.locator('select[name="call_status"]').selectOption('scheduled');
  await editCall.locator('textarea[name="call_notes"]').fill('Corrected requirement and rescheduled call');
  await editCall.getByRole('button',{name:'Save Call',exact:true}).click();
  await editCall.waitFor({state:'hidden'});
  assert.deepEqual(await page.evaluate(()=>{const c=window.__callRecords[0];return [c.status,c.called_at,c.notes];}),['scheduled','2026-12-26T04:00:00.000Z','Corrected requirement and rescheduled call']);
  await page.getByRole('button',{name:'View call call-one',exact:true}).click();
  await page.getByRole('dialog').getByRole('button',{name:'View History',exact:true}).click();
  const auditHistory=page.getByRole('dialog',{name:'History',exact:true});
  await auditHistory.getByText('Previous Name → Updated Name',{exact:true}).waitFor();
  await auditHistory.getByRole('button',{name:'Older updates',exact:true}).click();
  await auditHistory.getByText('Page 2',{exact:true}).waitFor();
  await auditHistory.getByRole('button',{name:'Newer updates',exact:true}).click();
  await auditHistory.getByText('Page 1',{exact:true}).waitFor();
  await auditHistory.getByRole('button',{name:'Back to Details',exact:true}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Close',exact:true}).click();
  await page.goto(base);
  await page.getByRole('button',{name:'View Timeline',exact:true}).click();
  await page.getByRole('button',{name:'Older updates',exact:true}).click();
  await page.getByText('Page 2',{exact:true}).waitFor();

  // Both find fields reveal matches while typing, without a separate select.
  await page.goto(`${base}?list=1`);
  await page.getByRole('button',{name:'+ Record Phone Call',exact:true}).click();
  const searchPopup=page.getByRole('dialog',{name:'Record Phone Call',exact:true});
  const clientSearch=searchPopup.getByRole('combobox',{name:'Customer Name *',exact:true});
  assert.equal(await page.evaluate(()=>window.__searchReads?.length??0),0,'Blank client search sends no request');
  await page.evaluate(()=>{window.__searchBehavior={'client:E':{delay:400}};});
  await clientSearch.fill('E');
  await searchPopup.getByRole('status').getByText('Searching…',{exact:true}).waitFor();
  await searchPopup.getByRole('option',{name:'Example Client 0771234567',exact:true}).waitFor();
  await clientSearch.fill('Nobody');
  assert.equal(await searchPopup.getByRole('listbox').getByRole('option').count(),0,'Old matches disappear immediately after typing');
  await searchPopup.getByText('No clients found.',{exact:true}).waitFor();
  await clientSearch.fill('077123');
  await searchPopup.getByRole('option',{name:'Example Client 0771234567',exact:true}).waitFor();
  await clientSearch.press('ArrowDown');await clientSearch.press('Enter');
  assert.equal(await clientSearch.inputValue(),'Example Client');
  assert.equal(await searchPopup.getByLabel('Phone Number *',{exact:true}).inputValue(),'0771234567');
  await searchPopup.getByRole('checkbox',{name:'Link to Existing Inquiry',exact:true}).check();
  const inquirySearch=searchPopup.getByRole('combobox',{name:'Find Existing Inquiry',exact:true});
  await page.evaluate(()=>{window.__searchBehavior['inquiry:Apartment']={delay:650};});
  await inquirySearch.fill('Apartment');
  await page.waitForFunction(()=>window.__searchReads.some(r=>r.kind==='inquiry'&&r.term==='Apartment'));
  await inquirySearch.fill('House');
  await searchPopup.getByRole('option',{name:'House inquiry',exact:true}).waitFor();
  await page.waitForFunction(()=>window.__searchCompleted.some(r=>r.kind==='inquiry'&&r.term==='Apartment'));
  assert.equal(await searchPopup.getByRole('option',{name:'Apartment inquiry',exact:true}).count(),0,'Slow previous response cannot replace current matches');
  await inquirySearch.press('ArrowDown');await inquirySearch.press('Enter');
  assert.equal(await searchPopup.locator('input[name="case_id"]').inputValue(),'inquiry-2');
  await inquirySearch.fill('Apartment');
  assert.equal(await searchPopup.locator('input[name="case_id"]').inputValue(),'','Typing clears the previous inquiry selection');
  await inquirySearch.press('Enter');
  assert.equal(await page.evaluate(()=>window.__commands.length),0,'Enter during search does not submit the call');
  await searchPopup.getByRole('option',{name:'Apartment inquiry',exact:true}).click();
  await clientSearch.fill('Nobody');
  assert.equal(await searchPopup.locator('input[name="case_id"]').count(),0,'Changing client removes the previous inquiry link');
  assert.equal(await searchPopup.getByLabel('Phone Number *',{exact:true}).inputValue(),'','Editing a selected name clears its phone');
  assert.equal(await searchPopup.getByRole('button',{name:'Save Call',exact:true}).isDisabled(),true,'An opted-in inquiry link needs an existing caller');
  await searchPopup.getByText('No clients found.',{exact:true}).waitFor();
  await searchPopup.getByRole('checkbox',{name:'Link to Existing Inquiry',exact:true}).uncheck();
  assert.equal(await searchPopup.getByRole('button',{name:'Save Call',exact:true}).isDisabled(),false,'An unmatched name can create a standalone contact');
  await page.evaluate(()=>{window.__searchBehavior['client:Example']={error:true};});
  await clientSearch.fill('Example');
  await searchPopup.getByRole('alert').getByText('Test search failed.',{exact:true}).waitFor();
  await page.evaluate(()=>{window.__searchBehavior['client:Example']={};});
  await searchPopup.getByRole('button',{name:'Retry',exact:true}).click();
  await searchPopup.getByRole('option',{name:'Example Client 0771234567',exact:true}).waitFor();
  await searchPopup.getByRole('button',{name:'Clear client selection',exact:true}).click();
  await page.evaluate(()=>{window.__searchReads=[];});
  await clientSearch.pressSequentially('Exampl',{delay:20});
  await searchPopup.getByRole('option',{name:'Example Client 0771234567',exact:true}).click();
  assert.deepEqual(await page.evaluate(()=>window.__searchReads.filter(r=>r.kind==='client').map(r=>r.term)),['Exampl'],'Fast typing is combined into one bounded search');
  await searchPopup.getByRole('checkbox',{name:'Link to Existing Inquiry',exact:true}).check();
  await inquirySearch.fill('Missing');await searchPopup.getByText('No active inquiries found.',{exact:true}).waitFor();
  await searchPopup.getByRole('button',{name:'Clear inquiry selection',exact:true}).click();
  assert.equal(await searchPopup.locator('input[name="case_id"]').inputValue(),'');
  await searchPopup.getByRole('button',{name:'Cancel',exact:true}).click();

  // Required links must select a real match; pagination stays available on mobile.
  await page.goto(`${base}?calls=1`);
  await page.getByRole('button',{name:'View call call-one',exact:true}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Link to Existing Inquiry',exact:true}).click();
  const requiredLink=page.getByRole('dialog',{name:'Link Call to Inquiry',exact:true});
  const requiredSearch=requiredLink.getByRole('combobox',{name:'Find Existing Inquiry',exact:true});
  await requiredSearch.fill('Not a selected inquiry');
  // Close the suggestion overlay without selecting anything, then test validation.
  await requiredLink.getByRole('heading',{name:'Link Call to Inquiry',exact:true}).click();
  await requiredLink.getByRole('button',{name:'Link Call',exact:true}).click();
  assert.equal(await page.evaluate(()=>window.__commands.length),0,'Unselected search text cannot satisfy a required inquiry link');
  await page.evaluate(()=>{for(let i=1;i<=30;i++)window.__inquiries.push({id:'extra-'+i,client_id:'client-1',title:'Extra inquiry '+i});});
  await page.setViewportSize({width:390,height:844});
  await requiredSearch.fill('Extra');
  await requiredLink.getByRole('button',{name:'More results',exact:true}).click();
  await requiredLink.getByRole('option',{name:'Extra inquiry 26',exact:true}).waitFor();
  assert.equal(await requiredLink.getByRole('option').count(),5);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.screenshot({path:path.join(out,'crm-live-inquiry-search-mobile.png'),fullPage:true});
  await requiredLink.getByRole('option',{name:'Extra inquiry 26',exact:true}).tap();
  assert.equal(await requiredLink.locator('input[name="case_id"]').inputValue(),'extra-26');
  await requiredLink.getByRole('button',{name:'Link Call',exact:true}).click();
  await requiredLink.waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>window.__callRecords[0].case_id),'extra-26');
  console.log('CRM live searches passed: inline name/phone/title results, debounce, loading, stale-response protection, keyboard/touch selection, selection clearing, retry, empty states, required links and mobile pagination.');
  assert.equal(errors.length, 0, errors.join('\n'));
  console.log('CRM browser passed: individual calls/clients, conversion, calendar, shared search, appointments, draft/selection preservation, full clearing, stale-text blocking, call linking/editing, safe option removal, history pagination, focus isolation, mobile width and no runtime errors.');
  console.log(`Synthetic UI screenshots: ${out}`);
  }
} catch(error) {
  console.error(error);
  process.exitCode=1;
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
}
