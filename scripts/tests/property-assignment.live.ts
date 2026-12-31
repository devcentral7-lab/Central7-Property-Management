/** Read-only setup verification. Does not assign or modify any real property. */
import assert from 'node:assert/strict';
import pg from 'pg';
import {loadEnvFile} from '../migrate/load-env.js';
loadEnvFile();loadEnvFile('.env.local');
const db=new pg.Client({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false},connectionTimeoutMillis:15000});
await db.connect();try{
  await db.query('begin isolation level repeatable read read only');
  const counts=(await db.query(`select count(*)::int properties,count(assigned_user_id)::int assigned_properties,
    count(*) filter(where assignment_version<0)::int invalid_versions from public.properties`)).rows[0];assert.equal(counts.invalid_versions,0);
  const triggers=(await db.query("select tgname from pg_trigger where tgrelid='public.properties'::regclass and not tgisinternal")).rows.map(row=>row.tgname);
  for(const name of ['guard_property_staff_assignment','audit_property_staff_assignment'])assert.ok(triggers.includes(name));
  const definition=(await db.query("select pg_get_functiondef('public.track_property_content_change()'::regprocedure) definition")).rows[0].definition;
  for(const column of ['assigned_user_id','assigned_at','assigned_by','assignment_version'])assert.ok(definition.includes("'"+column+"'"));
  for(const fn of ['assign_property_user(text,uuid,integer)','property_assignment_users()'])assert.equal((await db.query('select has_function_privilege($1,$2,\'EXECUTE\') allowed',['anon',fn])).rows[0].allowed,false);
  const expected=(await db.query("select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',display_name,'phone',mobile_number) order by display_name),'[]'::jsonb) data from profiles where active and role::text in ('Admin','User')")).rows[0].data;
  const profiles=(await db.query("select distinct on(role) id,role from profiles where active and role::text in ('Admin','User','Social Media Manager') order by role,id")).rows;
  const checked=[];
  for(const profile of profiles){
    await db.query('set local role authenticated');await db.query("select set_config('request.jwt.claim.sub',$1,true)",[profile.id]);
    if(profile.role==='Social Media Manager'){
      await db.query('savepoint denied_role');await assert.rejects(()=>db.query('select property_assignment_users()'),/Not authorized/);await db.query('rollback to savepoint denied_role');
    }else{assert.deepEqual((await db.query('select property_assignment_users() data')).rows[0].data,expected);}
    checked.push(profile.role);await db.query('reset role');
  }
  await db.query('rollback');console.log(JSON.stringify({read_only:true,...counts,eligible_staff:expected.length,roles_checked:checked,assignment_audit_and_content_tracking_verified:true,properties_changed:0}));
}finally{await db.end();}
