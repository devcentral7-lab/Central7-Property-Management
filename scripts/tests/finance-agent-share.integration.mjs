/** Actual finance schema and RPCs in isolated PostgreSQL. No business data is changed. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
const {PGlite}=await import(pathToFileURL(process.argv[2]).href);
const db=new PGlite(),admin=randomUUID(),user=randomUUID(),social=randomUUID(),inactive=randomUUID(),a=randomUUID(),b=randomUUID();
let checks=0;
const equal=(actual,expected)=>{assert.deepEqual(actual,expected);checks++;};
const rejects=async(run,re)=>{await assert.rejects(run,re);checks++;};
const rows=async(sql,args=[]) => (await db.query(sql,args)).rows;
const actor=async(id,role='authenticated')=>{await db.exec('reset role; set role '+role);await rows("select set_config('test.user_id',$1,false)",[id??'']);};
const list=async(agent=a,status=null,q=null,type=null,offset=0,limit=26)=>(await rows("select finance_invoice_page('2026-01-01','2026-12-31',$1,$2,$3,$4,$5,$6) data",[agent,type,status,q,limit,offset]))[0].data;
const report=async(agent=a,status=null,q=null,type=null)=>(await rows("select finance_invoice_report('2026-01-01','2026-12-31',$1,$2,$3,$4) data",[agent,type,status,q]))[0].data;
try {
  await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth;
    create table profiles(id uuid primary key, display_name text, role text, active boolean default true);
    create table properties(id uuid primary key,ref_no text);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.user_id',true),'')::uuid$$;
    create function is_admin() returns boolean language sql stable security definer as $$select exists(select 1 from profiles where id=auth.uid() and role='Admin' and active)$$;
    create function set_updated_at() returns trigger language plpgsql as $$begin new.updated_at=now();return new;end;$$;
    grant usage on schema public,auth to authenticated,anon;`);
  await rows("insert into profiles values($1,'Admin','Admin',true),($2,'User','User',true),($3,'Social','Social Media Manager',true),($4,'Inactive','Admin',false)",[admin,user,social,inactive]);
  for(const file of ['0038_finance_schema.sql','0039_finance_write_functions.sql','0106_finance_agent_share_and_reports.sql']) await db.exec(await fs.readFile(new URL('../../supabase/migrations/'+file,import.meta.url),'utf8'));
  await rows("insert into finance.agents(id,name) values($1,'Theeban'),($2,'Jeyandran')",[a,b]);
  async function invoice(no,amount,paid,credits,{date='2026-11-20',type='Sale',voided=false}={}){
    const id=randomUUID();
    await rows("insert into finance.invoices(id,invoice_no,invoice_date,category,revenue_type,amount,details,customer_name,property_ref,voided_at) values($1,$2,$3,'C7 Brokering',$4,$5,'Shared apartment sale','Customer','C7-100',$6)",[id,no,date,type,amount,voided?'2026-12-01':null]);
    for(const [agent,credit] of credits) await rows('insert into finance.invoice_agents values($1,$2,$3)',[id,agent,credit]);
    if(paid)await rows("insert into finance.payments(invoice_id,amount,paid_on) values($1,$2,'2026-12-01')",[id,paid]);
    return id;
  }
  const id=await invoice('C2026064L',900000,0,[[a,450000],[b,450000]]);
  await actor(admin);
  const shared=(await list())[0];
  equal(shared.amount,450000);equal(shared.paid,0);equal(shared.outstanding,450000);equal(shared.agents,[{name:'Theeban',amount:450000}]);
  equal((await list(b))[0].amount,450000);equal((await list(null))[0].amount,900000);equal((await list(null))[0].agents.length,2);
  equal((await rows('select finance_get_invoice($1) data',[id]))[0].data.amount,900000);
  equal((await report()).agent_name,'Theeban');equal((await report()).invoices,[shared]);equal((await report(null)).agent_name,null);
  equal((await list(a,'paid')).length,0);equal((await list(a,'outstanding')).length,1);
  equal((await report(a,null,'C2026064L','Sale')).invoices.length,1);equal((await report(a,null,'missing')).invoices,[]);equal((await report(a,null,null,'Rental')).invoices,[]);
  await actor(null,'postgres');await rows("insert into finance.payments(invoice_id,amount) values($1,180000)",[id]);await actor(admin);
  equal((await list())[0].paid,90000);equal((await list())[0].outstanding,360000);
  const totals=async(agent)=>(await rows("select finance_dashboard('2026-01-01','2026-12-31',2026,$1) data",[agent]))[0].data.totals;
  equal(await totals(a),{invoiced:450000,received:90000,outstanding:360000});equal(await totals(null),{invoiced:900000,received:180000,outstanding:720000});
  await actor(null,'postgres');await rows("insert into finance.payments(invoice_id,amount) values($1,720000)",[id]);await actor(admin);
  equal((await list(a,'paid'))[0].outstanding,0);equal((await list(a,'outstanding')).length,0);equal((await list())[0].paid,450000);
  await actor(null,'postgres');await rows("insert into finance.payments(invoice_id,amount) values($1,100)",[id]);await actor(admin);
  equal((await list())[0].paid,450050);equal((await list())[0].outstanding,0);
  await actor(null,'postgres');
  await invoice('CENT',1,0.01,[[a,0.5],[b,0.5]]);await invoice('ZERO',0,0,[[a,0]]);await invoice('ZERO-CREDIT',10,0,[[a,0],[b,10]]);
  await invoice('VOID',9999,0,[[a,9999]],{voided:true});await invoice('OTHER-YEAR',10,0,[[a,10]],{date:'2025-12-31'});await invoice('OTHER-AGENT',10,0,[[b,10]]);
  await actor(admin);
  equal((await list(a,null,'CENT'))[0].paid,0.01);equal((await list(a,null,'CENT'))[0].outstanding,0.49);
  equal((await list(a,null,'ZERO')).map(row=>row.amount),[0,0]);equal((await list(a,'paid','ZERO')).length,2);
  equal((await list(a,'void'))[0].amount,9999);equal((await list(a,null,'VOID')).length,0);equal((await list(a,null,'OTHER')).length,0);
  equal((await totals(a)).invoiced,450000.5);equal((await totals(a)).received,450050.01);equal((await totals(a)).outstanding,0.49);
  await actor(null,'postgres');
  await rows(`with created as (insert into finance.invoices(invoice_no,invoice_date,category,revenue_type,amount)
    select 'BATCH-'||lpad(n::text,5,'0'),'2026-02-01','Other','Other',1 from generate_series(1,1030) n returning id)
    insert into finance.invoice_agents select id,$1,1 from created`,[a]);
  await actor(admin);
  const bulk=(await report(a,null,'BATCH')).invoices;
  equal(bulk.length,1030);equal((await list(a,null,'BATCH',null,1000,26)).length,26);equal((await list(a,null,'BATCH',null,1000,26))[0],bulk[1000]);equal((await list(a,null,'BATCH',null,1025,26)).length,5);
  equal((await rows("select finance_invoice_list('2026-01-01','2026-12-31',$1,null,null,'BATCH',2000) data",[a]))[0].data.length,1000);
  await actor(null,'postgres');
  await rows(`with created as (insert into finance.invoices(invoice_no,invoice_date,category,revenue_type,amount)
    select 'LIMIT-'||lpad(n::text,5,'0'),'2026-02-01','Other','Other',1 from generate_series(1,10001) n returning id)
    insert into finance.invoice_agents select id,$1,1 from created`,[a]);
  await actor(admin);await rejects(()=>report(a,null,'LIMIT'),/Report exceeds 10,000/);
  for(const profile of [user,social,inactive]){
    await actor(profile);await rejects(()=>list(),/not authorized/);await rejects(()=>report(),/not authorized/);await rejects(()=>totals(a),/not authorized/);
  }
  await actor(null,'anon');await rejects(()=>list(),/permission denied/);await rejects(()=>report(),/permission denied/);
  await actor(admin);await rejects(()=>rows("select finance_invoice_rows('2026-01-01','2026-12-31')"),/permission denied/);
  await actor(null,'postgres');equal(Number((await rows('select amount from finance.invoices where id=$1',[id]))[0].amount),900000);
  console.log(`Finance agent shares passed ${checks} checks: shared/partial/paid/zero/void invoices, cent rounding, totals, all filters, >1,000-row exports and pagination, bounded reports, authorization and unchanged original invoices.`);
}finally{await db.close();}
