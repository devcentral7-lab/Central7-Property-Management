import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { build } from 'esbuild';

const { PGlite } = await import(pathToFileURL(process.argv[2]).href);
const db = new PGlite();
const admin = randomUUID(), user = randomUUID(), social = randomUUID();
const a = randomUUID(), b = randomUUID(), inactive = randomUUID(), empty = randomUUID();
const rows = async (sql, params = []) => (await db.query(sql, params)).rows;
const actor = async (id, role = 'authenticated') => { await db.exec('reset role; set role ' + role); await rows("select set_config('test.user_id',$1,false)", [id ?? '']); };
const rpc = async (from, to) => (await rows('select finance_sales_by_agent($1,$2) value', [from, to]))[0].value;
let checks = 0;
const equal = (actual, expected) => { assert.deepEqual(actual, expected); checks++; };
const rejects = async (run, pattern) => { await assert.rejects(run, pattern); checks++; };
try {
  await db.exec(`create role anon; create role authenticated; create schema finance; create schema auth;
    create table profiles(id uuid primary key, role text, active boolean default true);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.user_id',true),'')::uuid$$;
    create function is_admin() returns boolean language sql stable security definer as $$select exists(select 1 from profiles where id=auth.uid() and role='Admin' and active)$$;
    create table finance.agents(id uuid primary key, name text, active boolean);
    create table finance.invoices(id uuid primary key, invoice_date date, revenue_type text, amount numeric, voided_at timestamptz);
    create table finance.invoice_agents(invoice_id uuid, agent_id uuid, amount numeric, primary key(invoice_id,agent_id));
    grant usage on schema public,auth to authenticated,anon;`);
  await rows("insert into profiles values($1,'Admin',true),($2,'User',true),($3,'Social Media Manager',true)", [admin, user, social]);
  await rows("insert into finance.agents values($1,'Agent A',true),($2,'Agent B',true),($3,'Former Staff',false),($4,'No Invoices',true)", [a,b,inactive,empty]);
  async function invoice(date, type, amount, credits, voided = false) {
    const id = randomUUID();
    await rows('insert into finance.invoices values($1,$2,$3,$4,$5)', [id,date,type,amount,voided?'2026-12-20':null]);
    for (const [agent, credit] of credits) await rows('insert into finance.invoice_agents values($1,$2,$3)', [id,agent,credit]);
  }
  await invoice('2026-12-01','Sale',1000,[[a,600],[b,400]]);
  await invoice('2026-12-31','Rental',500,[[a,200],[b,300]]);
  await invoice('2026-12-20','Management Fee',100,[[a,25]]);
  await invoice('2026-12-03','Sale',9999,[[a,9000]],true);
  await invoice('2026-11-30','Sale',1000,[[a,999]]);
  await invoice('2027-01-01','Sale',1000,[[b,1000]]);
  await invoice('2019-06-01','Sale',100,[[inactive,75]]);
  for (const file of ['0048_finance_company_performance.sql','0095_dashboard_sales_by_agent.sql']) await db.exec(await fs.readFile(new URL('../../supabase/migrations/'+file, import.meta.url),'utf8'));
  await actor(admin);
  const data = await rpc('2026-12-01','2026-12-31');
  equal(data, [
    {id:a,name:'Agent A',invoices:3,sale:600,rental:200,other:25,total:825},
    {id:b,name:'Agent B',invoices:2,sale:400,rental:300,other:0,total:700},
  ]);
  const company = (await rows("select finance_company_performance('2026-12-01','2026-12-31',2026) value"))[0].value;
  equal(data.reduce((sum,row)=>sum+row.total,0),company.sales_value);
  equal((await rpc(null,'2026-12-31')).find(row=>row.id===inactive)?.total,75);
  equal((await rpc(null,'2026-12-31')).some(row=>row.id===empty),false);
  equal(await rpc('2020-01-01','2020-12-31'),[]);
  equal((await rpc('2026-12-01','2026-12-01'))[0].total,600);
  await rejects(()=>rpc('2026-12-31','2026-12-01'),/Invalid sales range/);
  await rejects(()=>rpc(null,null),/Invalid sales range/);
  for (const id of [user,social]) { await actor(id); await rejects(()=>rpc(null,'2026-12-31'),/not authorized/); }
  await actor(null,'anon'); await rejects(()=>rpc(null,'2026-12-31'),/permission denied/);
  await actor(null,'postgres'); await rows('update profiles set active=false where id=$1',[admin]);
  await actor(admin); await rejects(()=>rpc(null,'2026-12-31'),/not authorized/);

  const root = fileURLToPath(new URL('../../',import.meta.url));
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(),'central7-agent-sales-tests-'));
  const output = path.join(tmp,'finance.cjs');
  await build({absWorkingDir:path.join(root,'web'),outfile:output,bundle:true,platform:'node',format:'cjs',
    stdin:{contents:"export {loadAgentSales,agentSalesDates} from './src/lib/finance';",resolveDir:path.join(root,'web')},
    plugins:[{name:'db-mock',setup(builder){
      builder.onResolve({filter:/^@\/lib\/supabase\/server$/},()=>({path:'db',namespace:'mock'}));
      builder.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:'export async function createClient(){return globalThis.salesDatabase;}',loader:'js'}));
    }}]});
  const api = createRequire(import.meta.url)(output);
  const now = new Date('2026-12-31T20:00:00Z'); // Already January 1 in Sri Lanka.
  equal(api.agentSalesDates({period:'month',year:2027},now),{from:'2027-01-01',to:'2027-01-01'});
  equal(api.agentSalesDates({period:'year',year:2026},now),{from:'2026-01-01',to:'2026-12-31'});
  equal(api.agentSalesDates({period:'all',year:2027},now),{from:null,to:'2027-01-01'});
  let calls = [];
  globalThis.salesDatabase={rpc:async(name,args)=>{calls.push({name,args});return {data:[{...data[0],total:'825',invoices:'3',sale:'600',rental:'200',other:'25'}],error:null};}};
  equal(await api.loadAgentSales({period:'all',year:2026}),[data[0]]);
  equal(calls.length,1);equal(calls[0].name,'finance_sales_by_agent');equal(calls[0].args.p_from,null);
  globalThis.salesDatabase={rpc:async()=>({data:null,error:{message:'Finance unavailable'}})};
  await rejects(()=>api.loadAgentSales({period:'all',year:2026}),/Finance unavailable/);
  console.log(`Sales by Agent passed ${checks} checks: credited shares, date boundaries, void exclusions, historical staff, permissions, minimal payload and error handling.`);
} finally {await db.close();}
