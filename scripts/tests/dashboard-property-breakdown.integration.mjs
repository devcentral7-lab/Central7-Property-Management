/** Real inventory RPC in isolated PostgreSQL, plus the actual analytics loader. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {build} from 'esbuild';
const {PGlite}=await import(pathToFileURL(process.argv[2]).href),db=new PGlite();
const admin=randomUUID(),user=randomUUID(),social=randomUUID(),inactive=randomUUID();let checks=0;
const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
const equal=(a,b)=>{assert.deepEqual(a,b);checks++;};
const actor=async(id,role='authenticated')=>{await db.exec('reset role;set role '+role);await rows("select set_config('test.user',$1,false)",[id||'']);};
const rpc=async(limit=11)=>(await rows('select dashboard_inventory_breakdowns($1) data',[limit]))[0].data;
try{
  await db.exec(`create role authenticated;create role anon;create schema auth;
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
  for(const profile of [user,social,inactive]){await actor(profile);await assert.rejects(()=>rpc(),/not authorized/);checks++;}
  await actor(null,'anon');await assert.rejects(()=>rpc(),/permission denied/);checks++;
  await actor(null,'postgres');await db.exec('truncate properties');await actor(admin);equal((await rpc()).property_breakdown,[]);

  const root=fileURLToPath(new URL('../../',import.meta.url)),web=path.join(root,'web'),tmp=await fs.mkdtemp(path.join(os.tmpdir(),'central7-property-breakdown-')),output=path.join(tmp,'analytics.cjs');
  await build({absWorkingDir:web,outfile:output,bundle:true,platform:'node',format:'cjs',
    stdin:{contents:"export {loadAdminAnalytics} from './src/lib/analytics';",resolveDir:web},
    plugins:[{name:'services',setup(b){
      b.onResolve({filter:/^@\/lib\/(supabase\/server|form-options|lookup-cache)$/},({path:p})=>({path:p,namespace:'mock'}));
      b.onLoad({filter:/.*/,namespace:'mock'},({path:p})=>({contents:p.endsWith('/server')?'export const createClient=async()=>globalThis.propertyBreakdownDatabase;':p.endsWith('/form-options')?"export const loadFormOptions=async()=>({statuses:['Active','Lost'],propertyTypes:['Apartment','House','Land','Commercial Property']});":"export const loadLookupSnapshot=async()=>({first_created_at:'2026-01-01T00:00:00Z'});",loader:'js'}));
    }}]});
  const api=createRequire(import.meta.url)(output),calls=[];
  globalThis.propertyBreakdownDatabase={rpc:async(name,args)=>{calls.push({name,args});return {data:{kpi:{total:30},counts:[],breakdown:{...data,property_breakdown:data.property_breakdown.map(row=>({...row,value:String(row.value)}))},details:{},overview:{}},error:null};}};
  const result=await api.loadAdminAnalytics({period:'all',year:2026});equal(result.propertyBreakdown,data.property_breakdown);equal(calls.map(c=>c.name),['admin_dashboard_bundle']);equal(result.byOpportunity,data.opportunity);
  globalThis.propertyBreakdownDatabase={rpc:async()=>({data:{kpi:{},counts:[],breakdown:{property_breakdown:[]},details:{},overview:{}},error:null})};
  equal((await api.loadAdminAnalytics({period:'all',year:2026})).propertyBreakdown,[]);
  globalThis.propertyBreakdownDatabase={rpc:async()=>({data:null,error:{message:'Inventory unavailable'}})};await assert.rejects(()=>api.loadAdminAnalytics({period:'all',year:2026}),/Inventory unavailable/);checks++;
  console.log(`Dashboard property breakdown passed ${checks} checks: all 8 cells, all dates/statuses, unchanged opportunity/city summaries, permissions, empty inventory, numeric mapping and reuse of the existing dashboard bundle.`);
}finally{await db.close();}
