/** Agent management UI with synthetic contacts and server actions. No live services. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {existsSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {build} from 'esbuild';
const root=fileURLToPath(new URL('../../',import.meta.url)),require=createRequire(path.join(root,'web/package.json'));
const {chromium}=await import(process.argv[2]?pathToFileURL(process.argv[2]).href:'playwright-core');
const out=await fs.mkdtemp(path.join(os.tmpdir(),'central7-agent-directory-'));
await build({absWorkingDir:path.join(root,'web'),outfile:path.join(out,'app.js'),bundle:true,format:'iife',jsx:'automatic',nodePaths:[path.join(root,'web/node_modules')],
 stdin:{resolveDir:path.join(root,'web'),loader:'tsx',contents:`import React from 'react';import {createRoot} from 'react-dom/client';import {AgentDirectory} from '@/app/app/agents/agent-directory';import {StatCard} from '@/app/app/user-management/ui';
 const root=createRoot(document.getElementById('root'));
 const base={phone:'0771234567',phone_2:'0771234568',company_name:'Example Agency',agent_active:true,agent_phone_needs_review:false,updated_at:'2026-12-29T00:00:00Z'};
 window.agents=[{...base,id:'one',customer_name:'Aarav Agent'},{...base,id:'review',customer_name:'Adele Review',agent_phone_needs_review:true},{...base,id:'archived',customer_name:'Archived Agent',agent_active:false},...Array.from({length:27},(_,i)=>({...base,id:'extra-'+i,customer_name:'Extra Agent '+String(i+1).padStart(2,'0')}))];window.commands=[];
 window.render=()=>{const params=new URLSearchParams(location.search),q=params.get('q')??'',filter=params.get('status')??'active',page=Number(params.get('page')??1);
 const stats={total:window.agents.length,active:window.agents.filter(a=>a.agent_active).length,archived:window.agents.filter(a=>!a.agent_active).length,review:window.agents.filter(a=>a.agent_active&&a.agent_phone_needs_review).length};
 const rows=window.agents.filter(a=>(filter==='all'||filter==='archived'?!a.agent_active||filter==='all':a.agent_active)&&(filter!=='review'||a.agent_phone_needs_review)&&[a.customer_name,a.company_name,a.phone,a.phone_2].some(value=>value.toLowerCase().includes(q.toLowerCase()))).sort((a,b)=>a.customer_name.localeCompare(b.customer_name));
 root.render(<main className="mx-auto max-w-7xl p-4 sm:p-8"><AgentDirectory rows={rows.slice((page-1)*25,page*25)} total={rows.length} stats={stats} q={q} filter={filter} page={page}><div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><StatCard label="Total agents" value={stats.total} icon="users" accent/><StatCard label="Active agents" value={stats.active} icon="check"/><StatCard label="Phone numbers to review" value={stats.review} icon="clock"/><StatCard label="Archived agents" value={stats.archived} icon="users"/></div></AgentDirectory></main>);};
 window.navigate=href=>{history.pushState({},'',href);window.render();};window.addEventListener('popstate',window.render);window.render();`},
 plugins:[{name:'synthetic-services',setup(builder){
  builder.onResolve({filter:/^(next\/(navigation|link)|\.\/directory-actions)$/},({path:source})=>({path:source,namespace:'mock'}));
  builder.onLoad({filter:/.*/,namespace:'mock'},({path:source})=>({loader:'jsx',resolveDir:path.join(root,'web'),contents:
   source==='next/navigation'?"export const usePathname=()=>location.pathname;export const useSearchParams=()=>new URLSearchParams(location.search);export const useRouter=()=>({push:window.navigate,replace:window.navigate,refresh:window.render});":
   source==='next/link'?"import React from 'react';export default function Link({href,children,prefetch,...props}){return <a href={href} {...props} onClick={e=>{e.preventDefault();window.navigate(href);}}>{children}</a>;}":
   `export async function manageDirectoryAgent(command,id,data){window.commands.push({command,id,data});if(window.fail===command)return {ok:false,error:'Test save failed. Please retry.'};
    let agent=window.agents.find(a=>a.id===id);if(command==='create'){agent={id:'created-'+window.commands.length,agent_active:true,agent_phone_needs_review:false,updated_at:new Date().toISOString()};window.agents.push(agent);}
    if(command==='create'||command==='update')Object.assign(agent,{customer_name:data.name,company_name:data.company_name,phone:data.phone,phone_2:data.phone_2,agent_phone_needs_review:data.phone_verified?false:agent.agent_phone_needs_review,updated_at:new Date().toISOString()});
    if(command==='archive')agent.agent_active=false;if(command==='restore')agent.agent_active=true;return {ok:true};}`
  }));
  builder.onResolve({filter:/^react(?:-dom)?(?:\/.*)?$/},args=>({path:require.resolve(args.path),namespace:'source'}));
  builder.onResolve({filter:/^@\//},args=>{const file=path.join(root,'web/src',args.path.slice(2));return {path:file+(existsSync(file+'.tsx')?'.tsx':'.ts'),namespace:'source'};});
  builder.onResolve({filter:/.*/},args=>{const file=args.path.startsWith('.')?path.resolve(args.resolveDir,args.path):args.path;return {path:path.isAbsolute(file)?existsSync(file+'.ts')?file+'.ts':existsSync(file+'.tsx')?file+'.tsx':file:createRequire(path.join(args.resolveDir,'test.cjs')).resolve(file),namespace:'source'};});
  builder.onLoad({filter:/.*/,namespace:'source'},async({path:source})=>({contents:await fs.readFile(source,'utf8'),loader:/\.tsx?$/.test(source)?'tsx':'jsx',resolveDir:path.dirname(source)}));
 }}]});
const styles=await require('postcss')([require('@tailwindcss/postcss')()]).process(await fs.readFile(path.join(root,'web/src/app/globals.css'),'utf8'),{from:path.join(root,'web/src/app/globals.css')});
const server=http.createServer(async(req,res)=>{if(req.url.startsWith('/app.js')){res.setHeader('Content-Type','text/javascript');res.end(await fs.readFile(path.join(out,'app.js')));}else if(req.url==='/app.css'){res.setHeader('Content-Type','text/css');res.end(styles.css);}else{res.setHeader('Content-Type','text/html');res.end('<html><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script src="/app.js"></script></body></html>');}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({headless:true,executablePath:process.env.CRM_TEST_BROWSER});
try{
 const page=await browser.newPage({viewport:{width:1440,height:1050}});page.setDefaultTimeout(30000);const errors=[];page.on('pageerror',error=>errors.push(error.message));
 await page.goto(`http://127.0.0.1:${server.address().port}/app/agents`);
 await page.getByRole('heading',{name:'Agents',exact:true}).waitFor();
 assert.equal(await page.getByRole('row').count(),26,'Only 25 agents are shown per page');
 await page.getByRole('button',{name:'View Aarav Agent',exact:true}).click();
 let popup=page.getByRole('dialog',{name:'Agent Details',exact:true});await popup.getByText('Example Agency',{exact:true}).waitFor();assert.equal(await popup.locator('form').count(),0,'Details start read-only');
 await popup.getByRole('button',{name:'Edit Agent',exact:true}).click();popup=page.getByRole('dialog',{name:'Edit Agent',exact:true});
 await popup.getByLabel('Agent Name *',{exact:true}).fill('Edited Agent');await popup.getByRole('button',{name:'Cancel',exact:true}).click();assert.equal(await page.evaluate(()=>window.commands.length),0);
 await page.getByRole('button',{name:'Edit Adele Review',exact:true}).click();
 await popup.getByLabel('Phone Number *',{exact:true}).fill('0774444444');await popup.getByLabel('I have verified these phone numbers',{exact:true}).check();
 await page.evaluate(()=>{window.fail='update';});await popup.getByRole('button',{name:'Save Agent',exact:true}).click();await popup.getByRole('alert').waitFor();assert.equal(await popup.getByLabel('Phone Number *',{exact:true}).inputValue(),'0774444444');
 await page.evaluate(()=>{delete window.fail;});await popup.getByRole('button',{name:'Save Agent',exact:true}).click();await popup.waitFor({state:'hidden'});
 assert.equal(await page.evaluate(()=>window.commands.at(-1).data.phone_verified),true);assert.equal(await page.evaluate(()=>window.agents.find(a=>a.id==='review').agent_phone_needs_review),false);
 await page.getByRole('button',{name:'Archive Aarav Agent',exact:true}).click();popup=page.getByRole('dialog',{name:'Archive Agent',exact:true});await popup.getByRole('button',{name:'Archive Agent',exact:true}).click();await popup.waitFor({state:'hidden'});assert.equal(await page.getByRole('button',{name:'View Aarav Agent',exact:true}).count(),0);
 await page.getByRole('button',{name:/^Archived/}).click();await page.getByRole('button',{name:'Restore Aarav Agent',exact:true}).click();popup=page.getByRole('dialog',{name:'Restore Agent',exact:true});await popup.getByRole('button',{name:'Restore Agent',exact:true}).click();await popup.waitFor({state:'hidden'});
 await page.getByRole('button',{name:'Add Agent',exact:true}).click();popup=page.getByRole('dialog',{name:'Add Agent',exact:true});
 await popup.getByLabel('Agent Name *',{exact:true}).fill('New Contact');await popup.getByLabel('Company',{exact:true}).fill('New Company');await popup.getByLabel('Phone Number *',{exact:true}).fill('0772223344');await popup.getByLabel('Additional Phone Number',{exact:true}).fill('0772223355');
 await popup.getByRole('button',{name:'Add Agent',exact:true}).click();await popup.waitFor({state:'hidden'});assert.equal(await page.evaluate(()=>window.agents.at(-1).customer_name),'New Contact');
 await page.getByRole('link',{name:/^Next/}).click();await page.getByText('Page 2 of 2',{exact:true}).waitFor();
 await page.getByLabel('Search agents',{exact:true}).fill('New Company');await page.waitForFunction(()=>new URLSearchParams(location.search).get('q')==='New Company'&&!new URLSearchParams(location.search).has('page'));await page.getByRole('button',{name:'View New Contact',exact:true}).waitFor();assert.equal(new URL(page.url()).searchParams.has('page'),false,'Search resets pagination');
 await page.getByLabel('Search agents',{exact:true}).fill('');await page.getByRole('button',{name:'View Aarav Agent',exact:true}).waitFor();
 await page.screenshot({path:path.join(out,'agents-desktop.png')});await page.setViewportSize({width:390,height:844});
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.getByRole('button',{name:'View Aarav Agent',exact:true}).click();popup=page.getByRole('dialog',{name:'Agent Details',exact:true});assert.equal(await popup.evaluate(el=>el.getBoundingClientRect().width<=innerWidth),true);
 await page.screenshot({path:path.join(out,'agent-details-mobile.png')});assert.equal(errors.length,0,errors.join('\n'));
 console.log('Agent directory browser passed: read-only details, add/edit, failed-save preservation, phone verification, archive/restore, search, pagination and mobile layout.');console.log(`Synthetic UI screenshots: ${out}`);
}catch(error){console.error(error);process.exitCode=1;}finally{await browser.close();server.closeAllConnections();server.close();}
