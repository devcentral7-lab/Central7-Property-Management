/** Small production checks; --apply atomically installs migration 0076 after parity checks. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import pg from 'pg';
for(const name of ['.env','.env.local','.env.production','.env.production.local','web/.env.local'])if(fs.existsSync(name))process.loadEnvFile(name);
if(!process.env.DATABASE_URL)throw Error('DATABASE_URL is missing');
const db=new pg.Client({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false},connectionTimeoutMillis:15000});
try{
  await db.connect();await db.query('begin');await db.query("set local statement_timeout='30s'");
  const {rows:[state]}=await db.query("select to_regprocedure('public.property_lookup_snapshot()') is not null installed");
  if(!state.installed){
    if(!process.argv.includes('--apply'))throw Error('Migration 0076 is not installed');
    const sql=fs.readFileSync(new URL('../../supabase/migrations/0076_low_egress_page_loading.sql',import.meta.url),'utf8').replace(/^begin;\s*$/mi,'').replace(/^commit;\s*$/mi,'');
    await db.query(sql);
  }
  const {rows:[admin]}=await db.query("select id from profiles where role='Admin' and active limit 1");
  assert.ok(admin);await db.query("select set_config('request.jwt.claim.sub',$1,true)",[admin.id]);
  const {rows:[sizes]}=await db.query(`select count(*)::int properties,
    octet_length(coalesce(jsonb_agg(jsonb_build_object('city',city)) filter(where city is not null and city<>''),'[]'::jsonb)::text)::int old_city_payload,
    octet_length((property_lookup_snapshot()->'used_cities')::text)::int distinct_city_payload,
    octet_length(property_lookup_snapshot()::text)::int full_lookup_payload
    from public.properties`);
  assert.ok(sizes.distinct_city_payload < sizes.old_city_payload,'Distinct lookup must reduce transfer');
  const started=performance.now();
  const {rows:[parity]}=await db.query(`with range as(select date_trunc('month',now()) f,now() t),
    bundle as(select admin_dashboard_bundle(f,t,false) b,f,t from range)
    select b->'overview'=admin_company_overview(f,t) overview,
      b->'breakdown'=dashboard_inventory_breakdowns(11) breakdown,
      b->'details'=admin_dashboard_details(f,t) details,
      (b->'kpi'->>'total')::bigint=(select count(*) from properties) total,
      (b->>'ikmanPending')::bigint=(select count(*) from ikman_republish_items where status='pending_owner') ikman,
      (select sum((value->>'count')::bigint) from jsonb_array_elements(admin_city_counts()))=(select count(*) from properties) city_counts
    from bundle`);
  assert.ok(Object.values(parity).every(value=>value===true),'Aggregate parity failed');
  const {rows:[permissions]}=await db.query(`select
    not has_function_privilege('authenticated','public.property_lookup_snapshot()','execute') snapshot_server_only,
    not has_function_privilege('anon','public.my_dashboard_summary()','execute') private_dashboard,
    not has_function_privilege('anon','public.admin_dashboard_bundle(timestamptz,timestamptz,boolean)','execute') private_admin,
    has_function_privilege('authenticated','public.my_request_task_counts()','execute') own_task_counts`);
  assert.ok(Object.values(permissions).every(value=>value===true),'Function permissions failed');
  const {rows:[user]}=await db.query("select id,display_name from profiles where role='User' and active limit 1");
  if(user){
    await db.query("select set_config('request.jwt.claim.sub',$1,true)",[user.id]);
    const {rows:[own]}=await db.query(`select (my_dashboard_summary()->'totals'->>'total')::bigint=(select count(*) from properties where created_by_name=$1) own_total`,[user.display_name]);
    assert.equal(own.own_total,true);
  }
  await db.query('commit');
  console.log(state.installed?'Verified migration 0076.':'Applied and verified migration 0076.');
  console.log('Live payload sizes (JSON bytes):',JSON.stringify(sizes));
  console.log('Existing/new aggregate parity and role boundaries passed. Check duration ms:',Math.round(performance.now()-started));
  const region=new URL(process.env.DATABASE_URL).hostname.match(/(?:ap|us|eu|sa|ca|me|af)-(?:[a-z]+-)?[a-z]+-\d/);
  if(region)console.log('Configured database pooler region:',region[0]);
}catch(error){await db.query('rollback').catch(()=>{});console.error(error instanceof Error?(error.message||'Database connection failed'):'Database verification failed');process.exitCode=1;}finally{await db.end();}
