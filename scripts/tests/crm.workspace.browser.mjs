/** Real workspace sidebar/dashboard: switching, active views, collapsed/mobile navigation and branding. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {existsSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {build} from 'esbuild';
const root=fileURLToPath(new URL('../../',import.meta.url)),webRequire=createRequire(path.join(root,'web/package.json'));
const {chromium}=await import(process.argv[2]?pathToFileURL(process.argv[2]).href:'playwright-core');
const out=await fs.mkdtemp(path.join(os.tmpdir(),'central7-crm-workspace-'));
await build({absWorkingDir:path.join(root,'web'),outfile:path.join(out,'app.js'),bundle:true,format:'iife',jsx:'automatic',nodePaths:[path.join(root,'web/node_modules')],
 stdin:{resolveDir:path.join(root,'web'),loader:'tsx',contents:`import React from 'react';import {createRoot} from 'react-dom/client';import {AppSidebar} from '@/app/app/app-sidebar';import {CrmDashboard} from '@/app/app/crm/dashboard';import {CRM_NAV_ITEMS} from '@/lib/workspace-navigation';
  const root=createRoot(document.getElementById('root'));
  const data={clients:234,inquiries:132,active:86,onHold:12,closed:24,lost:10,won:18,callsToday:16,upcomingCount:8,
    recentInquiries:Array.from({length:4},(_,i)=>({id:'case-'+i,title:['Apartment for rent in Colombo 02','Family home in Rajagiriya','Apartment overlooking the sea','Office space in Colombo 03'][i],customer_name:['Harsha Perera','Nimali Fernando','Ravi Silva','Ashan De Silva'][i],inquiry_status:['Active','Active','On Hold','Closed'][i],priority:'Normal',updated_at:'2026-12-27T07:30:00Z'})),
    appointments:Array.from({length:3},(_,i)=>({id:'appointment-'+i,case_id:'case-'+i,customer_name:['Harsha Perera','Nimali Fernando','Ravi Silva'][i],label:'C7-'+(10710+i),scheduled_at:'2026-12-28T04:30:00Z',status:'scheduled'})),
    visits:[{id:'visit-1',case_id:'case-1',customer_name:'Nimali Fernando',label:'C7-10702',scheduled_at:'2026-12-26T08:00:00Z',completed_at:'2026-12-26T09:00:00Z'}]};
  function render(){const params=new URLSearchParams(location.search),crm=location.pathname==='/app/crm',admin=params.get('role')!=='User';
    root.render(<div className="flex min-h-screen flex-col bg-[var(--bg)] lg:flex-row"><AppSidebar items={[{href:'/app',label:'My Dashboard',icon:'home',match:'exact'},{href:'/app/properties',label:'Properties',icon:'folder'},{href:'/app/account',label:'Profile',icon:'account'}]} crmItems={admin?CRM_NAV_ITEMS:undefined} displayName="Sherden" role={admin?'Admin':'User'} signOutAction={async()=>{}}/><main className="min-w-0 flex-1 p-4 sm:p-6 lg:p-8">{crm&&!params.has('view')?<CrmDashboard name="Sherden" data={params.has('empty')?{...data,clients:0,inquiries:0,active:0,onHold:0,closed:0,lost:0,won:0,callsToday:0,upcomingCount:0,recentInquiries:[],appointments:[],visits:[]}:data}/>:<h1>{crm?'CRM view':'Property Management'}</h1>}</main></div>);}
  window.navigate=href=>{history.pushState({},'',href);render();};window.addEventListener('popstate',render);render();`},
 plugins:[{name:'synthetic-navigation',setup(builder){
  builder.onResolve({filter:/^(next\/(navigation|link|image)|\.\/navigation-pending)$/},({path:source})=>({path:source,namespace:'mock'}));
  builder.onLoad({filter:/.*/,namespace:'mock'},({path:source})=>({loader:'jsx',resolveDir:path.join(root,'web'),contents:
   source==='next/navigation'?"export const usePathname=()=>location.pathname;export const useSearchParams=()=>new URLSearchParams(location.search);export const useRouter=()=>({push:href=>window.navigate(href)});":
   source==='next/link'?"import React from 'react';export default function Link({href,children,prefetch,...props}){return <a href={href} {...props} onClick={event=>{if(!event.ctrlKey&&!event.metaKey){event.preventDefault();window.navigate(href);}}}>{children}</a>;}":
   source==='next/image'?"import React from 'react';export default function Image({priority,...props}){return <img {...props}/>;}":
   'export const usePendingNavigation=()=>null;'}));
  builder.onResolve({filter:/^react(?:-dom)?(?:\/.*)?$/},args=>({path:webRequire.resolve(args.path),namespace:'source'}));
  builder.onResolve({filter:/^@\//},args=>{const base=path.join(root,'web/src',args.path.slice(2));return {path:base+(existsSync(base+'.tsx')?'.tsx':'.ts'),namespace:'source'};});
  builder.onResolve({filter:/.*/},args=>{const base=args.path.startsWith('.')?path.resolve(args.resolveDir,args.path):args.path;return {path:path.isAbsolute(base)?existsSync(base+'.ts')?base+'.ts':existsSync(base+'.tsx')?base+'.tsx':base:createRequire(path.join(args.resolveDir,'test.cjs')).resolve(base),namespace:'source'};});
  builder.onLoad({filter:/.*/,namespace:'source'},async({path:source})=>({contents:await fs.readFile(source,'utf8'),loader:/\.tsx?$/.test(source)?'tsx':'jsx',resolveDir:path.dirname(source)}));
 }}]});
const styles=await webRequire('postcss')([webRequire('@tailwindcss/postcss')()]).process(await fs.readFile(path.join(root,'web/src/app/globals.css'),'utf8'),{from:path.join(root,'web/src/app/globals.css')});
const server=http.createServer(async(req,res)=>{
 if(req.url.startsWith('/app.js')){res.setHeader('Content-Type','text/javascript');res.end(await fs.readFile(path.join(out,'app.js')));}
 else if(req.url==='/logo.jpg'){res.setHeader('Content-Type','image/jpeg');res.end(await fs.readFile(path.join(root,'web/public/logo.jpg')));}
 else if(req.url==='/app.css'){res.setHeader('Content-Type','text/css');res.end(styles.css);}
 else{res.setHeader('Content-Type','text/html');res.end('<html><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script src="/app.js"></script></body></html>');}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({headless:true,executablePath:process.env.CRM_TEST_BROWSER});
try{
 const page=await browser.newPage({viewport:{width:1512,height:1100}});page.setDefaultTimeout(10000);const errors=[];page.on('pageerror',error=>errors.push(error.message));
 const base='http://127.0.0.1:'+server.address().port;
 await page.goto(base+'/app');await page.getByRole('heading',{name:'Property Management',exact:true}).waitFor();
 const workspace=page.getByRole('group',{name:'Switch workspace',exact:true});
 await workspace.getByRole('link',{name:'Property Management',exact:true}).waitFor();
 assert.equal(await workspace.getByRole('link',{name:'Property Management',exact:true}).getAttribute('aria-current'),'true');
 await workspace.getByRole('link',{name:'Client CRM',exact:true}).focus();await page.keyboard.press('Enter');await page.getByRole('heading',{name:'Welcome back, Sherden',exact:true}).waitFor();
 assert.equal(await workspace.getByRole('link',{name:'Client CRM',exact:true}).getAttribute('aria-current'),'true');
 assert.equal(await workspace.getByRole('combobox').count(),0,'Workspace choices use branded navigation cards');
 const sidebar=page.locator('aside:visible');assert.equal(await sidebar.getByRole('link',{name:'Properties',exact:true}).count(),0);
 assert.equal(await sidebar.getByRole('link',{name:'Inquiries',exact:true}).count(),1);assert.equal(await sidebar.locator('[aria-current="page"]').count(),1);
 assert.equal(await sidebar.locator('[aria-current="page"]').innerText(),'Dashboard');
 await page.getByRole('heading',{name:'Upcoming Appointments',exact:true}).waitFor();await page.getByRole('heading',{name:'Recent Property Visits',exact:true}).waitFor();
 await page.screenshot({path:path.join(out,'crm-dashboard-desktop.png'),fullPage:true});
 await workspace.screenshot({path:path.join(out,'workspace-switcher.png')});
 for(const label of ['Clients','Calls','Inquiries','Appointments','Calendar','Closed Inquiries','Record Call']){
  await sidebar.getByRole('link',{name:label,exact:true}).click();assert.equal(await sidebar.locator('[aria-current="page"]').count(),1);assert.equal(await sidebar.locator('[aria-current="page"]').innerText(),label);
 }
 await sidebar.getByRole('link',{name:'Dashboard',exact:true}).click();
 await page.getByRole('button',{name:'Collapse sidebar',exact:true}).click();
 await sidebar.getByRole('link',{name:'Switch to Property Management',exact:true}).click();await page.getByRole('heading',{name:'Property Management',exact:true}).waitFor();
 await sidebar.getByRole('link',{name:'Switch to Client CRM',exact:true}).click();await page.getByRole('heading',{name:'Welcome back, Sherden',exact:true}).waitFor();
 await page.setViewportSize({width:390,height:844});await page.reload();
 await page.getByRole('button',{name:'Open menu',exact:true}).click();const menu=page.getByRole('dialog',{name:'Navigation',exact:true});await menu.waitFor();
 await menu.getByRole('link',{name:'Clients',exact:true}).click();await menu.waitFor({state:'hidden'});
 await page.getByRole('button',{name:'Open menu',exact:true}).click();await menu.getByRole('group',{name:'Switch workspace',exact:true}).getByRole('link',{name:'Property Management',exact:true}).click();await menu.waitFor({state:'hidden'});
 await page.locator('header').getByRole('link',{name:'Switch to Client CRM',exact:true}).click();await page.getByRole('heading',{name:'Welcome back, Sherden',exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.screenshot({path:path.join(out,'crm-dashboard-mobile.png'),fullPage:true});
 await page.goto(base+'/app/crm?empty=1');await page.getByText('No inquiries yet.',{exact:true}).waitFor();assert.equal(await page.getByText('NaN%').count(),0);
 await page.goto(base+'/app?role=User');await page.getByRole('heading',{name:'Property Management',exact:true}).waitFor();assert.equal(await workspace.count(),0);assert.equal(await page.getByRole('link',{name:'Switch to Client CRM',exact:true}).count(),0);
 assert.deepEqual(errors,[]);console.log('CRM workspace browser passed: workspace switching, correct sidebar/active states, collapse, mobile menu, empty dashboard and admin-only switch.');console.log('Synthetic screenshots: '+out);
}finally{await browser.close();server.closeAllConnections();server.close();}
