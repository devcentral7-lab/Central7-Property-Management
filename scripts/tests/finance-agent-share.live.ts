/** Read-only verification of a real shared invoice; never changes invoices or payments. */
import assert from 'node:assert/strict';
import pg from 'pg';
import {loadEnvFile} from '../migrate/load-env.js';
loadEnvFile();loadEnvFile('.env.local');
const db=new pg.Client({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false},connectionTimeoutMillis:15000});
await db.connect();try{
  await db.query('begin isolation level repeatable read read only');
  const original=(await db.query("select id,amount::float8 from finance.invoices where invoice_no='C2026064L'")).rows[0];
  assert.ok(original,'Example invoice must exist');
  const agent=(await db.query("select id from finance.agents where lower(name)='theeban'")).rows[0];assert.ok(agent);
  const credit=Number((await db.query('select amount from finance.invoice_agents where invoice_id=$1 and agent_id=$2',[original.id,agent.id])).rows[0].amount);
  assert.equal(original.amount,900000);assert.equal(credit,450000);
  const admin=(await db.query("select id from profiles where active and role='Admin' order by id limit 1")).rows[0];assert.ok(admin);
  await db.query('set local role authenticated');await db.query("select set_config('request.jwt.claim.sub',$1,true)",[admin.id]);
  const filtered=(await db.query("select finance_invoice_list('2026-01-01','2026-12-31',$1,null,null,'C2026064L') data",[agent.id])).rows[0].data[0];
  if(process.argv.includes('--baseline')){
    console.log(JSON.stringify({read_only:true,invoice:'C2026064L',original_amount:original.amount,agent_credit:credit,current_list_amount:filtered.amount,current_list_agents:filtered.agents.map((a:{name:string})=>a.name)}));
  }else{
    assert.equal(filtered.amount,450000);assert.deepEqual(filtered.agents.map((a:{name:string})=>a.name),['Theeban']);
    const report=(await db.query("select finance_invoice_report('2026-01-01','2026-12-31',$1,null,null,'C2026064L') data",[agent.id])).rows[0].data;
    assert.equal(report.agent_name,'Theeban');assert.deepEqual(report.invoices,[filtered]);
    const whole=(await db.query("select finance_invoice_list('2026-01-01','2026-12-31',null,null,null,'C2026064L') data")).rows[0].data[0];assert.equal(whole.amount,900000);assert.equal(whole.agents.length,2);
    const allRows=(await db.query("select finance_invoice_report('2026-01-01','2026-12-31',$1) data",[agent.id])).rows[0].data.invoices;
    const dashboard=(await db.query("select finance_dashboard('2026-01-01','2026-12-31',2026,$1) data",[agent.id])).rows[0].data;
    for(const [total,key] of [['invoiced','amount'],['received','paid'],['outstanding','outstanding']]){
      const sum=allRows.reduce((n:number,row:Record<string,number>)=>n+Math.round(Number(row[key])*100),0)/100;
      assert.equal(Number(dashboard.totals[total]),sum);
    }
    const detail=(await db.query('select finance_get_invoice($1) data',[original.id])).rows[0].data;assert.equal(detail.amount,900000);
    console.log(JSON.stringify({read_only:true,invoice:'C2026064L',original_amount:detail.amount,filtered_amount:filtered.amount,filtered_agents:filtered.agents.map((a:{name:string})=>a.name),report_matches_list:true,agent_totals_reconcile:true,test_records_created:0}));
  }
  await db.query('rollback');
}finally{await db.end();}
