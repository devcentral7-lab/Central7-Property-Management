/** Actual admin dashboard and sales cards, with synthetic data and browser services. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
const root = fileURLToPath(new URL('../../', import.meta.url));
const web = path.join(root,'web'), webRequire = createRequire(path.join(web,'package.json'));
const { chromium } = await import(pathToFileURL(process.argv[2]).href);
const out = await fs.mkdtemp(path.join(os.tmpdir(),'central7-agent-sales-browser-'));
const mocks = {
  link: "export default function Link({href,children,...props}){return <a href={href} {...props}>{children}</a>;}",
  navigation: "export const useRouter=()=>({push(){},replace(href){window.lastNavigation=href;}});export const useSearchParams=()=>new URLSearchParams(location.search);",
  charts: "export const ColumnChart=()=>null,DonutChart=()=>null,HBarChart=()=>null,StackedBarChart=()=>null,TrendChart=()=>null;",
  period: "export const PeriodSelect=()=>null;",
  ref: "export const RefSearch=()=>null;",
  filters: "export const PerformanceFilters=()=>null;",
  figures: "export const SalesFiguresView=()=>null;",
  property: "export const PropertyLink=({children})=><span>{children}</span>;",
};
await build({ absWorkingDir:web, outfile:path.join(out,'app.js'), bundle:true, platform:'browser', format:'iife', jsx:'automatic',
  stdin:{resolveDir:web,loader:'tsx',contents:`
    import {createRoot} from 'react-dom/client';
    import {AdminDashboard} from './src/app/app/dashboard/admin-dashboard';
    const matrix={buckets:[],agents:[],values:{}};
    const data={period:'month',year:2026,currentYear:2026,firstYear:2020,rangeLabel:'December 2026',fromIso:'2026-12-01',toIso:'2026-12-30',
      overview:{properties_added:5,published_by_social:9,republished:2,closed:1,dropped:2,lost:1,publish_on_social:3,republish_on_social:99,drop_to_update_social:4,lost_to_update_social:6,data_change_on_social:5,closed_on_social:2,publish_pending_approval:7,republish_pending_approval:1,ikman_pending_approval:2,data_change_pending_approval:4,ikman_pending_owner:0,ikman_ready_admin:3},
      byAgent:[{name:'Jeyandran',total:3,direct:3,partner:0},{name:'Sherden',total:2,direct:1,partner:1}],
      kpis:{total:5,active:3,added30d:5,socialOpen:119,republishOpen:0,dropped:2,lost:1,closed:1,republishEvents:2},
      byStatus:[],byType:[],statusByType:[],byOpportunity:[],activeCities:[],activeCitiesOther:0,byDay:[],trend:[],trendUnit:'day',byCreator:[],
      propertyBreakdown:new URLSearchParams(location.search).has('inventory-empty')?[]:[
        {opportunity:'Rent Out',type:'Apartment',value:1582},{opportunity:'Rent Out',type:'House',value:634},
        {opportunity:'Rent Out',type:'Land',value:35},{opportunity:'Rent Out',type:'Commercial Property',value:663},
        {opportunity:'Sell',type:'Apartment',value:2940},{opportunity:'Sell',type:'House',value:2033},
        {opportunity:'Sell',type:'Land',value:2299},{opportunity:'Sell',type:'Commercial Property',value:526}],
      details:{yearLabel:'2026',monthLabel:'December 2026',monthlyByAgent:matrix,dailyByAgent:matrix,statusColumns:[],typeRows:[],statusByType:{},cities:[],doNotPublish:[],socialDaily:[],socialUnit:'day'}};
    const rows=[{id:'a',name:'Jeyandran',total:1250000,sale:1000000,rental:250000,other:0,invoices:3},{id:'b',name:'Sherden',total:750000,sale:500000,rental:200000,other:50000,invoices:2}];
    const params=new URLSearchParams(location.search);
    createRoot(document.getElementById('root')).render(<AdminDashboard data={data} view={params.get('view')==='visuals'?'visuals':'stats'} agentSales={params.has('error')?{rows:null,error:'Could not load agent sales right now.'}:{rows:params.has('empty')?[]:rows,error:null}}/>);
  `},
  plugins:[{name:'browser-services',setup(builder){
    builder.onResolve({filter:/^(next\/(link|navigation)|@\/app\/app\/(properties\/property-modal|dashboard\/(charts|lazy-charts|period-select|ref-search|performance-filters|sales-figures)))$/},({path:source})=>({path:source==='next/link'?'link':source==='next/navigation'?'navigation':(source.endsWith('/charts')||source.endsWith('/lazy-charts'))?'charts':source.endsWith('/period-select')?'period':source.endsWith('/ref-search')?'ref':source.endsWith('/performance-filters')?'filters':source.endsWith('/sales-figures')?'figures':'property',namespace:'mock'}));
    builder.onLoad({filter:/.*/,namespace:'mock'},({path:name})=>({contents:mocks[name],loader:'jsx',resolveDir:web}));
  }}]});
const styles = await webRequire('postcss')([webRequire('@tailwindcss/postcss')()]).process(await fs.readFile(path.join(web,'src/app/globals.css'),'utf8'),{from:path.join(web,'src/app/globals.css')});
const server = http.createServer(async(req,res)=>{
  if(req.url.startsWith('/app.js')){res.setHeader('Content-Type','text/javascript');res.end(await fs.readFile(path.join(out,'app.js')));}
  else if(req.url.startsWith('/app.css')){res.setHeader('Content-Type','text/css');res.end(styles.css);}
  else {res.setHeader('Content-Type','text/html');res.end('<html><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><main style="padding:20px"><div id="root"></div></main><script src="/app.js"></script></body></html>');}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser = await chromium.launch({headless:true,executablePath:process.env.CRM_TEST_BROWSER});
try {
  const page=await browser.newPage({viewport:{width:1440,height:1000}}), base='http://127.0.0.1:'+server.address().port;
  const errors=[];page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(10000);
  await page.goto(base);
  const queueGroup=page.getByRole('heading',{name:'Social Media Queue',exact:true}).locator('..').locator('..');
  const queueCards=[['To be Published on Platforms','new','3'],['To be Republish on Platforms','republish','99'],['Drop properties to update on platforms','drop','4'],['Lost properties to update on platforms','lost','6'],['Remaining Data Change Requests','data-change','5'],['Pending Closed Properties','closed','2'],['Ikman Republish Queue','ikman','3']];
  for(const [label,tab,count] of queueCards){const card=queueGroup.getByRole('link').filter({has:page.getByText(label,{exact:true})});await card.waitFor();assert.equal(await card.getAttribute('href'),'/app/social-queue?tab='+tab);assert.ok((await card.textContent()).includes(count));}
  assert.equal(await queueGroup.getByRole('link').count(),7);await page.getByText('136 waiting',{exact:true}).waitFor();
  const approvalGroup=page.getByRole('heading',{name:'Awaiting Approval',exact:true}).locator('..').locator('..');
  for(const [label,query,count] of [['Publish pending approval','tab=new_ads','7'],['Republish pending approval','tab=republish','1'],['Ikman Republish pending approval','tab=ikman','2'],['Data Change pending approval','tab=data_change&pending=1','4']]){
    const card=approvalGroup.getByRole('link').filter({has:page.getByText(label,{exact:true})});
    assert.equal(await card.getAttribute('href'),'/app/admin-approvals?'+query);await card.getByText(count,{exact:true}).waitFor();
  }
  assert.equal(await approvalGroup.getByRole('link').count(),4);
  await approvalGroup.screenshot({path:path.join(out,'awaiting-approval-desktop.png')});
  await queueGroup.screenshot({path:path.join(out,'platform-queue-desktop.png')});
  const section=page.locator('details').filter({has:page.locator('summary').getByText('Sales by Agent',{exact:true})});
  await section.getByRole('article',{name:'Sales for Jeyandran'}).waitFor();
  const titles=await page.locator('[role="tabpanel"]:visible > div > details > summary').allTextContents();
  const index=titles.findIndex(text=>text.includes('Properties Added By Agent'));
  assert.ok(index>=0&&titles[index+1].includes('Sales by Agent'),'Sales follows properties added immediately');
  assert.match(await section.textContent(),/December 2026/);
  const first=section.getByRole('article').first();
  assert.match(await first.textContent(),/LKR 1,250,000/);assert.match(await first.textContent(),/3 invoices/);
  assert.match(await first.textContent(),/Sale.*LKR 1,000,000/);assert.match(await first.textContent(),/Rental.*LKR 250,000/);
  assert.equal(await section.getByRole('article').count(),2);
  const breakdown=page.locator('details').filter({has:page.locator('summary').getByText('Property Breakdown',{exact:true})});
  const month=breakdown.getByLabel('Property added month',{exact:true}),year=breakdown.getByLabel('Property added year',{exact:true});
  assert.equal(await breakdown.locator('input[type="date"]').count(),0);
  assert.equal(await month.inputValue(),'');assert.equal(await year.inputValue(),'');
  assert.equal(await month.locator('option').count(),13);
  await month.selectOption('2');assert.equal(await year.inputValue(),'2026');
  await year.selectOption('2024');
  assert.deepEqual(await breakdown.getByLabel('Property breakdown status',{exact:true}).locator('option').allTextContents(),['All statuses','Active','Closed','Drop','Hold']);
  await breakdown.getByLabel('Property breakdown status',{exact:true}).selectOption('Hold');
  await breakdown.getByRole('button',{name:'Apply',exact:true}).click();
  assert.equal(new URL(await page.evaluate(()=>window.lastNavigation),base).searchParams.get('breakdown_from'),'2024-02-01');
  assert.equal(new URL(await page.evaluate(()=>window.lastNavigation),base).searchParams.get('breakdown_to'),'2024-02-29');
  assert.equal(new URL(await page.evaluate(()=>window.lastNavigation),base).searchParams.get('breakdown_status'),'Hold');
  await month.selectOption('');await year.selectOption('2026');
  await breakdown.getByRole('button',{name:'Apply',exact:true}).click();
  assert.equal(new URL(await page.evaluate(()=>window.lastNavigation),base).searchParams.get('breakdown_from'),'2026-01-01');
  assert.equal(new URL(await page.evaluate(()=>window.lastNavigation),base).searchParams.get('breakdown_to'),'2026-12-31');
  await month.selectOption('12');await year.selectOption('');assert.equal(await month.inputValue(),'');
  await breakdown.getByRole('button',{name:'Clear',exact:true}).click();
  assert.equal(await month.inputValue(),'');assert.equal(await year.inputValue(),'');
  assert.equal(new URL(await page.evaluate(()=>window.lastNavigation),base).searchParams.has('breakdown_from'),false);
  assert.equal(new URL(await page.evaluate(()=>window.lastNavigation),base).searchParams.has('breakdown_status'),false);
  assert.equal(await breakdown.getByLabel('Property breakdown status',{exact:true}).inputValue(),'');
  assert.equal(await breakdown.getAttribute('open'),'');
  assert.deepEqual(await breakdown.getByRole('columnheader').allTextContents(),['Listing','Apartment','House','Land','Commercial']);
  assert.deepEqual(await breakdown.getByRole('rowheader').allTextContents(),['Rent','Sale']);
  for(const [label,opportunity,values] of [['Rent','Rent Out',[1582,634,35,663]],['Sale','Sell',[2940,2033,2299,526]]]){
    for(const [i,type] of ['Apartment','House','Land','Commercial Property'].entries()){
      const link=breakdown.getByRole('row').filter({has:page.getByRole('rowheader',{name:label,exact:true})}).getByRole('link').nth(i);
      assert.equal(await link.textContent(),values[i].toLocaleString());
      const url=new URL(await link.getAttribute('href'),base);assert.equal(url.pathname,'/app/properties');assert.equal(url.searchParams.get('opportunity_type'),opportunity);assert.equal(url.searchParams.get('property_type'),type);assert.equal(url.searchParams.get('status'),'');assert.equal(url.searchParams.has('status'),true);
    }
  }
  await breakdown.screenshot({path:path.join(out,'property-breakdown-desktop.png')});
  await section.screenshot({path:path.join(out,'sales-by-agent-desktop.png')});
  await section.locator('summary').click();assert.equal(await first.isVisible(),false);await section.locator('summary').click();assert.equal(await first.isVisible(),true);
  await page.setViewportSize({width:390,height:844});
  assert.ok(await breakdown.evaluate(el=>el.scrollWidth<=el.clientWidth));
  const matrix=breakdown.getByRole('region',{name:'Property breakdown by opportunity and type'});assert.ok(await matrix.evaluate(el=>el.scrollWidth>el.clientWidth));
  await matrix.evaluate(el=>el.scrollLeft=el.scrollWidth);await breakdown.getByRole('columnheader',{name:'Commercial',exact:true}).waitFor();
  const matrixBox=await matrix.boundingBox(),rowLabelBox=await breakdown.getByRole('rowheader',{name:'Rent',exact:true}).boundingBox();assert.ok(rowLabelBox.x>=matrixBox.x&&rowLabelBox.x<matrixBox.x+matrixBox.width);
  await breakdown.screenshot({path:path.join(out,'property-breakdown-mobile.png')});
  await breakdown.locator('summary').click();assert.equal(await matrix.isVisible(),false);await breakdown.locator('summary').click();assert.equal(await matrix.isVisible(),true);
  assert.ok(await queueGroup.evaluate(el=>el.scrollWidth<=el.clientWidth));await queueGroup.screenshot({path:path.join(out,'platform-queue-mobile.png')});
  assert.ok(await approvalGroup.evaluate(el=>el.scrollWidth<=el.clientWidth));await approvalGroup.screenshot({path:path.join(out,'awaiting-approval-mobile.png')});
  assert.ok(await section.evaluate(el=>el.scrollWidth<=el.clientWidth));
  await section.screenshot({path:path.join(out,'sales-by-agent-mobile.png')});
  await page.goto(base+'?empty');await section.getByText('No sales recorded in Finance for this period.',{exact:true}).waitFor();assert.equal(await section.getByRole('article').count(),0);
  await page.goto(base+'?error');await section.getByRole('alert').getByText('Could not load agent sales right now.',{exact:true}).waitFor();assert.equal(await section.getByText('No sales recorded in Finance for this period.',{exact:true}).count(),0);
  await page.goto(base+'?inventory-empty');assert.deepEqual(await breakdown.locator('tbody td').allTextContents(),Array(8).fill('0'));
  await page.goto(base+'?view=visuals');assert.equal(await page.getByRole('tabpanel').count(),1);assert.equal(await page.getByText('Property Breakdown',{exact:true}).count(),0);
  assert.deepEqual(errors,[]);
  console.log('Admin dashboard browser passed: month/year property filters, leap-year and full-year bounds, clear and status filters, property Rent/Sale matrix, all 8 counts and matching all-status property links, sticky mobile row labels, zero inventory, four approval and seven platform queue cards, sales figures, folding and error states.');
  console.log('Synthetic screenshots: '+out);
} finally {await browser.close();server.close();}
