/** Read-only verification of automatic Lost routing and its linked work. */
import assert from 'node:assert/strict';
import pg from 'pg';
import {loadEnvFile} from '../migrate/load-env.js';
loadEnvFile();loadEnvFile('.env.local');
const db=new pg.Client({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false},connectionTimeoutMillis:15000});
await db.connect();try{
 await db.query('begin isolation level repeatable read read only');
 const counts=(await db.query(`select
  (select count(*)::int from social_media_queue where approved_action='Lost' and approved_at is null and completed_at is null and cardinality(requested_platforms)>0) awaiting_approval,
  (select count(*)::int from social_media_queue where approved_action='Lost' and approved_at is not null and completed_at is null) pending_social_work,
  (select count(*)::int from social_media_queue q join change_request_tasks t on t.request_event_id=q.source_request_id where q.approved_action='Lost' and q.approved_at is not null and q.completed_at is null and t.status not in ('in_progress','declined')) inconsistent_tasks,
  (select count(*)::int from audit_log where category='queue' and action='auto_queue' and details->>'queue_action'='Lost') recorded_automatic_routes`)).rows[0];
 assert.equal(counts.awaiting_approval,0);assert.equal(counts.inconsistent_tasks,0);
 const definition=(await db.query("select pg_get_functiondef('route_drop_closed_social_queue()'::regprocedure) definition")).rows[0].definition;assert.match(definition,/'Drop','Lost','Closed'/);
 const profiles=(await db.query("select distinct on(role) id,role from profiles where active and role in ('Admin','Social Media Manager') order by role,id")).rows;
 const checked=[];
 for(const profile of profiles){
  await db.query('set local role authenticated');await db.query("select set_config('request.jwt.claim.sub',$1,true)",[profile.id]);
  const result=(await db.query("select social_queue_page('lost') data")).rows[0].data;
  assert.equal(result.total,counts.pending_social_work);assert.equal(result.pending_counts.lost,counts.pending_social_work);
  assert.ok(result.rows.every((row:{action:string;approved_at:string|null;completed_at:string|null})=>row.action==='Lost'&&row.approved_at&&!row.completed_at));
  checked.push(profile.role);await db.query('reset role');
 }
 assert.ok(checked.includes('Admin'));await db.query('rollback');
 console.log(JSON.stringify({read_only:true,...counts,roles_checked:checked,test_records_created:0}));
}finally{await db.end();}
