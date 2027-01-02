/** Real inventory RPC in isolated PostgreSQL, plus the actual analytics loader. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {build} from 'esbuild';
let db,cleanup;
if(process.argv[2]==='--postgres'){
  const {default:pg}=await import('pg');
  const connectionString=process.env.BREAKDOWN_TEST_DATABASE_URL;
  assert.ok(connectionString && ['127.0.0.1','localhost'].includes(new URL(connectionString).hostname),'Use an isolated local PostgreSQL instance');
  const adminDb=new pg.Client({connectionString});await adminDb.connect();
  const name='breakdown_test_'+randomUUID().replaceAll('-','');
  await adminDb.query(`create database ${name}`);
  const url=new URL(connectionString);url.pathname='/'+name;
  const client=new pg.Client({connectionString:url.toString()});await client.connect();
  db={query:(sql,args)=>client.query(sql,args),exec:sql=>client.query(sql),close:()=>client.end()};
  cleanup=async()=>{await adminDb.query(`drop database ${name}`);await adminDb.end();};
}else{const {PGlite}=await import(pathToFileURL(process.argv[2]).href);db=new PGlite();}
const admin=randomUUID(),user=randomUUID(),social=randomUUID(),inactive=randomUUID();let checks=0;
const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
const equal=(a,b)=>{assert.deepEqual(a,b);checks++;};
const actor=async(id,role='authenticated')=>{await db.exec('reset role;set role '+role);await rows("select set_config('test.user',$1,false)",[id||'']);};
const rpc=async(limit=11)=>(await rows('select dashboard_inventory_breakdowns($1) data',[limit]))[0].data;
try{
  await db.exec(`do $$begin if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated;end if;
    if not exists(select 1 from pg_roles where rolname='anon') then create role anon;end if;end$$;create schema auth;
    create table profiles(id uuid primary key,role text,active boolean);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.user',true),'')::uuid$$;
    create function is_admin() returns boolean language sql stable security definer as $$select exists(select 1 from profiles where id=auth.uid() and active and role='Admin')$$;
    create type opportunity_type as enum ('Sell','Rent Out');create type property_type as enum ('Apartment','House','Land','Commercial Property','Estate');
    create table properties(opportunity_type opportunity_type,property_type property_type,status text,city text,created_at timestamptz);
    grant usage on schema public,auth to authenticated,anon;`);
  await rows("insert into profiles values($1,'Admin',true),($2,'User',true),($3,'Social Media Manager',true),($4,'Admin',false)",[admin,user,social,inactive]);
  await db.exec(await fs.readFile(new URL('../../supabase/migrations/0028_dashboard_inventory_breakdowns.sql',import.meta.url),'utf8'));
  for(const opportunity of ['Rent Out','Sell'])for(const [index,type] of ['Apartment','House','Land','Commercial Property'].entries()){
    const count=(index+1)*(opportunity==='Sell'?2:1);
    for(let n=0;n<count;n++)await rows('insert into properties values($1,$2,$3,$4,$5)',[opportunity,type,['Active','Lost','Drop','Closed','Hold','Obsolete'][n%6],n%2?'Kandy':'Colombo',n%2?'2020-01-01':'2026-12-31']);
  }
  await actor(admin);const before=await rpc();
  await actor(null,'postgres');await db.exec(await fs.readFile(new URL('../../supabase/migrations/0107_dashboard_property_breakdown.sql',import.meta.url),'utf8'));
  await actor(admin);const data=await rpc();equal(data.opportunity,before.opportunity);equal(data.active_cities,before.active_cities);
  equal(data.property_breakdown,[
    {opportunity:'Rent Out',type:'Apartment',value:1},{opportunity:'Rent Out',type:'Commercial Property',value:4},
    {opportunity:'Rent Out',type:'House',value:2},{opportunity:'Rent Out',type:'Land',value:3},
    {opportunity:'Sell',type:'Apartment',value:2},{opportunity:'Sell',type:'Commercial Property',value:8},
    {opportunity:'Sell',type:'House',value:4},{opportunity:'Sell',type:'Land',value:6},
  ]);
  equal(data.property_breakdown.reduce((sum,row)=>sum+row.value,0),30);
  equal((await rpc(1)).active_cities.length,1);equal((await rpc(1)).property_breakdown,data.property_breakdown);
  await actor(null,'postgres');await db.exec(await fs.readFile(new URL('../../supabase/migrations/0114_dashboard_property_breakdown_dates.sql',import.meta.url),'utf8'));
  const filtered=async(from=null,to=null)=>(await rows('select dashboard_property_breakdown($1,$2) data',[from,to]))[0].data;
  await db.exec(await fs.readFile(new URL('../../supabase/migrations/0115_dashboard_property_breakdown_status.sql',import.meta.url),'utf8'));
  const byStatus=async(from=null,to=null,status=null)=>(await rows('select dashboard_property_breakdown($1,$2,$3) data',[from,to,status]))[0].data;
  await actor(admin);equal(await filtered(),data.property_breakdown);
  // Just before From, exactly From, last microsecond of To, and exactly the next day.
  await actor(null,'postgres');
  await db.exec(`insert into properties values
    ('Sell','Apartment','Lost','Colombo','2027-01-01T18:29:59.999999Z'),
    ('Sell','Apartment','Drop','Colombo','2027-01-01T18:30:00Z'),
    ('Sell','Apartment','Closed','Colombo','2027-01-02T18:29:59.999999Z'),
    ('Sell','Apartment','Active','Colombo','2027-01-02T18:30:00Z')`);
  await actor(admin);
  equal(await filtered('2027-01-02','2027-01-02'),[{opportunity:'Sell',type:'Apartment',value:2}]);
  equal(await filtered('2027-01-02',null),[{opportunity:'Sell',type:'Apartment',value:3}]);
  equal((await filtered(null,'2027-01-01')).reduce((sum,row)=>sum+row.value,0),31);
  equal(await filtered('2030-01-01','2030-01-02'),[]);
  equal(await byStatus(),await filtered());
  equal(await byStatus(null,null,''),await filtered());
  for(const status of ['Active','Closed','Drop','Hold']){
    await actor(null,'postgres');
    const expected=await rows(`select opportunity_type::text opportunity,property_type::text type,count(*)::int value
      from properties where status=$1 group by 1,2 order by 1,2`,[status]);
    await actor(admin);
    equal(await byStatus(null,null,status),expected);
  }
  equal(await byStatus('2027-01-02','2027-01-02','Drop'),[{opportunity:'Sell',type:'Apartment',value:1}]);
  equal(await byStatus('2027-01-02','2027-01-02','Closed'),[{opportunity:'Sell',type:'Apartment',value:1}]);
  equal(await byStatus('2027-01-02','2027-01-02','Active'),[]);
  await assert.rejects(()=>byStatus(null,null,'Invalid'),/valid property breakdown status/);checks++;
  await assert.rejects(()=>filtered('2027-01-03','2027-01-02'),/From date/);checks++;
  for(const profile of [user,social,inactive]){await actor(profile);await assert.rejects(()=>filtered(),/not authorized/);await assert.rejects(()=>byStatus(null,null,'Active'),/not authorized/);checks+=2;}
  await actor(null,'anon');await assert.rejects(()=>filtered(),/permission denied/);await assert.rejects(()=>byStatus(),/permission denied/);checks+=2;
  for(const profile of [user,social,inactive]){await actor(profile);await assert.rejects(()=>rpc(),/not authorized/);checks++;}
  await actor(null,'anon');await assert.rejects(()=>rpc(),/permission denied/);checks++;
  await actor(null,'postgres');await db.exec('truncate properties');await actor(admin);equal((await rpc()).property_breakdown,[]);

  const root=fileURLToPath(new URL('../../',import.meta.url)),web=path.join(root,'web'),tmp=await fs.mkdtemp(path.join(os.tmpdir(),'central7-property-breakdown-')),output=path.join(tmp,'analytics.cjs');
  await build({absWorkingDir:web,outfile:output,bundle:true,platform:'node',format:'cjs',
    stdin:{contents:"export {loadAdminAnalytics} from './src/lib/analytics';export * from './src/lib/property-breakdown-range';export {searchFiltersFromParams,applySearchFilters,appendSearchFilters} from './src/lib/property-search-filters';",resolveDir:web},
    plugins:[{name:'services',setup(b){
      b.onResolve({filter:/^@\/lib\/(supabase\/server|form-options|lookup-cache)$/},({path:p})=>({path:p,namespace:'mock'}));
      b.onLoad({filter:/.*/,namespace:'mock'},({path:p})=>({contents:p.endsWith('/server')?'export const createClient=async()=>globalThis.propertyBreakdownDatabase;':p.endsWith('/form-options')?"export const loadFormOptions=async()=>({statuses:['Active','Lost'],propertyTypes:['Apartment','House','Land','Commercial Property']});":"export const loadLookupSnapshot=async()=>({first_created_at:'2026-01-01T00:00:00Z'});",loader:'js'}));
    }}]});
  const api=createRequire(import.meta.url)(output),calls=[];
  equal(api.propertyBreakdownCalendarRange({year:'',month:''}),{from:'',to:''});
  for(const [calendar,range,label] of [
    [{year:'2024',month:'2'},{from:'2024-02-01',to:'2024-02-29'},'February 2024'],
    [{year:'2027',month:'2'},{from:'2027-02-01',to:'2027-02-28'},'February 2027'],
    [{year:'2026',month:'12'},{from:'2026-12-01',to:'2026-12-31'},'December 2026'],
    [{year:'2026',month:''},{from:'2026-01-01',to:'2026-12-31'},'All of 2026'],
  ]){
    equal(api.propertyBreakdownCalendarRange(calendar),range);
    equal(api.propertyBreakdownCalendar(range),calendar);
    equal(api.propertyBreakdownRangeLabel(range),label);
  }
  for(const calendar of [{year:'',month:'2'},{year:'2027',month:'13'},{year:'2027',month:'0'},{year:'27',month:''}]){
    assert.throws(()=>api.propertyBreakdownCalendarRange(calendar),/valid month and year/);checks++;
  }
  globalThis.propertyBreakdownDatabase={rpc:async(name,args)=>{calls.push({name,args});return {data:{kpi:{total:30},counts:[],breakdown:{...data,property_breakdown:data.property_breakdown.map(row=>({...row,value:String(row.value)}))},details:{},overview:{}},error:null};}};
  const result=await api.loadAdminAnalytics({period:'all',year:2026});equal(result.propertyBreakdown,data.property_breakdown);equal(calls.map(c=>c.name),['admin_dashboard_bundle']);equal(result.byOpportunity,data.opportunity);
  calls.length=0;
  const selected=[{opportunity:'Sell',type:'Apartment',value:'2'}];
  globalThis.propertyBreakdownDatabase={rpc:async(name,args)=>{calls.push({name,args});return {data:name==='dashboard_property_breakdown'?selected:{kpi:{total:30},counts:[],breakdown:data,details:{},overview:{}},error:null};}};
  const ranged=await api.loadAdminAnalytics({period:'all',year:2026},{from:'2027-01-02',to:'2027-01-02'});
  equal(ranged.propertyBreakdown,[{opportunity:'Sell',type:'Apartment',value:2}]);equal(ranged.byOpportunity,data.opportunity);
  equal(calls.find(c=>c.name==='dashboard_property_breakdown').args,{p_from:'2027-01-02',p_to:'2027-01-02',p_status:null});
  equal(ranged.propertyBreakdownRange,{from:'2027-01-02',to:'2027-01-02'});
  equal(api.propertyBreakdownRangeLabel(ranged.propertyBreakdownRange),'02/January/2027 to 02/January/2027');
  calls.length=0;
  await api.loadAdminAnalytics({period:'all',year:2026},{...api.propertyBreakdownCalendarRange({year:'2024',month:'2'}),status:'Active'});
  equal(calls.find(c=>c.name==='dashboard_property_breakdown').args,{p_from:'2024-02-01',p_to:'2024-02-29',p_status:'Active'});
  calls.length=0;
  const statusOnly=await api.loadAdminAnalytics({period:'all',year:2026},{status:'Hold'});
  equal(statusOnly.propertyBreakdownStatus,'Hold');
  equal(calls.find(c=>c.name==='dashboard_property_breakdown').args,{p_from:null,p_to:null,p_status:'Hold'});
  equal(statusOnly.propertyBreakdown,[{opportunity:'Sell',type:'Apartment',value:2}]);
  equal(statusOnly.byOpportunity,data.opportunity);
  await assert.rejects(()=>api.loadAdminAnalytics({period:'all',year:2026},{status:'Invalid'}),/valid property breakdown status/);checks++;
  for(const range of [{from:'2027-02-29'},{from:'2027-02-02',to:'2027-01-01'}]){await assert.rejects(()=>api.loadAdminAnalytics({period:'all',year:2026},range));checks++;}
  const search=api.searchFiltersFromParams({status:'',added_from:'2027-01-02',added_to:'2027-01-02'}),constraints=[];
  const query=new Proxy({}, {get:(_,method)=>(...args)=>{constraints.push([method,...args]);return query;}});
  api.applySearchFilters(query,search);
  equal(constraints,[['gte','created_at','2027-01-02T00:00:00+05:30'],['lt','created_at','2027-01-02T18:30:00.000Z']]);
  const params=new URLSearchParams();api.appendSearchFilters(params,search);equal(params.get('added_to'),'2027-01-02');
  globalThis.propertyBreakdownDatabase={rpc:async()=>({data:{kpi:{},counts:[],breakdown:{property_breakdown:[]},details:{},overview:{}},error:null})};
  equal((await api.loadAdminAnalytics({period:'all',year:2026})).propertyBreakdown,[]);
  globalThis.propertyBreakdownDatabase={rpc:async()=>({data:null,error:{message:'Inventory unavailable'}})};await assert.rejects(()=>api.loadAdminAnalytics({period:'all',year:2026}),/Inventory unavailable/);checks++;
  console.log(`Dashboard property breakdown passed ${checks} checks: month/year calendar bounds including leap years, all 8 cells, dates and statuses combined, inclusive Colombo boundaries, open ranges, permissions, empty inventory and filtered analytics.`);
}finally{await db.close();if(cleanup)await cleanup();}
