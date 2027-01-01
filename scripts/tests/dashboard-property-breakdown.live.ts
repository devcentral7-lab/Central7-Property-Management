/** Reconcile the dashboard property matrix with live inventory, without changing records. */
import assert from 'node:assert/strict';
import pg from 'pg';
import {loadEnvFile} from '../migrate/load-env.js';
import {env,verifyProjects} from '../migrate/cutover-safety.js';
loadEnvFile();loadEnvFile('.env.local');
verifyProjects(env('LEGACY_SUPABASE_URL'),env('SUPABASE_URL'),env('DATABASE_URL'));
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
    assert.equal((await db.query("select has_function_privilege('anon','dashboard_property_breakdown(date,date)','EXECUTE') allowed")).rows[0].allowed,false);
    assert.equal((await db.query("select has_function_privilege('anon','dashboard_property_breakdown(date,date,text)','EXECUTE') allowed")).rows[0].allowed,false);
    let statusRangesVerified=0;
    for(const [from,to] of [[null,null],['2026-01-01','2026-12-31'],['2026-12-31','2026-12-31'],['2027-01-01',null],[null,'2020-12-31']]){
      const expected=(await db.query(`select opportunity_type::text opportunity,property_type::text type,count(*)::int value
        from public.properties where ($1::date is null or created_at >= ($1::date::timestamp at time zone 'Asia/Colombo'))
        and ($2::date is null or created_at < (($2::date+1)::timestamp at time zone 'Asia/Colombo')) group by 1,2 order by 1,2`,[from,to])).rows;
      const filtered=(await db.query('select dashboard_property_breakdown($1,$2) data',[from,to])).rows[0].data;
      assert.deepEqual(filtered,expected);
      for(const status of ['Active','Closed','Drop','Hold']){
        const expectedStatus=(await db.query(`select opportunity_type::text opportunity,property_type::text type,count(*)::int value
          from public.properties where status::text=$3 and ($1::date is null or created_at >= ($1::date::timestamp at time zone 'Asia/Colombo'))
          and ($2::date is null or created_at < (($2::date+1)::timestamp at time zone 'Asia/Colombo')) group by 1,2 order by 1,2`,[from,to,status])).rows;
        const statusData=(await db.query('select dashboard_property_breakdown($1,$2,$3) data',[from,to,status])).rows[0].data;
        assert.deepEqual(statusData,expectedStatus);statusRangesVerified++;
      }
    }
    console.log(JSON.stringify({read_only:true,dashboard_bundle_verified:true,date_ranges_verified:5,status_date_combinations_verified:statusRangesVerified,test_records_created:0}));
  }
  await db.query('rollback');
}finally{await db.end();}
