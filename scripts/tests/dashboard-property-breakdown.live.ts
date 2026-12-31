/** Reconcile the dashboard property matrix with live inventory, without changing records. */
import assert from 'node:assert/strict';
import pg from 'pg';
import {loadEnvFile} from '../migrate/load-env.js';
loadEnvFile();loadEnvFile('.env.local');
const db=new pg.Client({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false},connectionTimeoutMillis:15000});
await db.connect();try{
  await db.query('begin isolation level repeatable read read only');
  const actual=(await db.query(`select opportunity_type::text opportunity,property_type::text type,count(*)::int value
    from public.properties group by 1,2 order by 1,2`)).rows;
  if(process.argv.includes('--baseline')){
    console.log(JSON.stringify({read_only:true,inventory:actual}));
  }else{
    const admin=(await db.query("select id from public.profiles where active and role='Admin' order by id limit 1")).rows[0];assert.ok(admin);
    assert.equal((await db.query("select has_function_privilege('anon','dashboard_inventory_breakdowns(integer)','EXECUTE') allowed")).rows[0].allowed,false);
    await db.query('set local role authenticated');await db.query("select set_config('request.jwt.claim.sub',$1,true)",[admin.id]);
    const data=(await db.query("select dashboard_inventory_breakdowns(11)->'property_breakdown' data")).rows[0].data;
    assert.deepEqual(data,actual);
    const bundled=(await db.query("select admin_dashboard_bundle('2026-12-01','2027-01-01',false)->'breakdown'->'property_breakdown' data")).rows[0].data;
    assert.deepEqual(bundled,actual);
    console.log(JSON.stringify({read_only:true,inventory:actual,dashboard_bundle_verified:true,test_records_created:0}));
  }
  await db.query('rollback');
}finally{await db.end();}
