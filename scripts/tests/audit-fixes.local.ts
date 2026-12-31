/** Actual installed functions, isolated local database, rollback-only workflow fixtures. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { applyAuditFixes,remediationHash } from '../migrate/apply-audit-fixes.js';
import { LOCAL_REHEARSAL_URL } from '../migrate/rehearse-target-restore.js';
import { type ExecutionPlan } from '../migrate/cutover-execution-plan.js';
import { writePrivateJson,type Row } from '../migrate/cutover-safety.js';
const dir=process.argv.find(v=>v.startsWith('--plan='))?.slice(7),backup=process.argv.find(v=>v.startsWith('--backup='))?.slice(9);
if(!dir||!backup)throw new Error('Use --plan and --backup');
const plan=JSON.parse(fs.readFileSync(path.join(dir,'plan.json'),'utf8')) as ExecutionPlan;
const db=new pg.Client(LOCAL_REHEARSAL_URL);await db.connect();let checks=0;
const same=(a:unknown,b:unknown)=>{assert.deepEqual(a,b);checks++;};
const reject=async(fn:()=>Promise<unknown>,pattern:RegExp)=>{await db.query('savepoint rejected');await assert.rejects(fn,pattern);checks++;await db.query('rollback to savepoint rejected');};
const actor=async(id:string)=>{await db.query('reset role');await db.query('set local role authenticated');await db.query("select set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','authenticated',true)",[id]);};
try {
  const result=await applyAuditFixes(db,plan,backup);same(Boolean(result.committed||result.already_applied),true);
  same((await applyAuditFixes(db,plan,backup)).already_applied,true);
  // The logical business restore intentionally omitted ACLs. Reinstate the real
  // app grants needed for these RLS checks, inside the localhost-only fixture.
  await db.query('grant usage on schema public,auth to authenticated; grant select on properties,profiles,property_status_events,ikman_republish_items,social_media_queue,change_request_tasks to authenticated; grant update on ikman_republish_items to authenticated');
  const profiles=(await db.query('select id,display_name,role,active from profiles')).rows;
  const admin=profiles.find(p=>p.active&&p.role==='Admin'),user=profiles.find(p=>p.active&&p.role==='User'&&p.display_name!=='Jeyandran'),social=profiles.find(p=>p.active&&p.role==='Social Media Manager');assert.ok(admin&&user&&social);
  same(Number((await db.query("select count(*) n from legacy_work_reviews where status='pending'")).rows[0].n),9);
  same((await db.query("select active from profiles where display_name='Test User'")).rows[0].active,false);
  same((await db.query("select has_function_privilege('anon','review_legacy_work(uuid,text,text[],text)','EXECUTE') allowed")).rows[0].allowed,false);
  await db.query('begin');
  const owner=profiles.find(p=>p.display_name==='Jeyandran');assert.ok(owner);await actor(owner.id);
  same(Number((await db.query("select my_dashboard_summary()->'totals'->>'total' n")).rows[0].n),2133);
  same(Number((await db.query('select count(*) n from property_list_cards where created_by=$1',[owner.id])).rows[0].n),2133);
  await db.query('reset role');
  const review=(await db.query("select id from legacy_work_reviews where ref_no='C7-7955'")).rows[0];
  await actor(user.id);same(Number((await db.query('select count(*) n from legacy_work_reviews')).rows[0].n),0);
  await reject(()=>db.query("select review_legacy_work($1,'route',array['Facebook'],'Verified instructions from client')",[review.id]),/Admin only/);
  await actor(admin.id);
  await reject(()=>db.query("select review_legacy_work($1,'route','{}','Verified instructions from client')",[review.id]),/platforms/);
  await reject(()=>db.query("select review_legacy_work($1,'route',array['Other'],'Verified instructions from client')",[review.id]),/Invalid platform/);
  await reject(()=>db.query("select review_legacy_work($1,'route',array['Facebook'],'short')",[review.id]),/review note/);
  await db.query("select review_legacy_work($1,'route',array['Facebook'],'Synthetic verified platform instructions')",[review.id]);
  const queue=(await db.query("select approved_at,source_request_id,requested_platforms::text[] platforms from social_media_queue where ref_no='C7-7955'")).rows[0];
  same(queue.approved_at,null);same(queue.platforms,['Facebook']);
  same((await db.query("select status from legacy_work_reviews where id=$1",[review.id])).rows[0].status,'routed');
  same((await db.query('select count(*)::int n from change_request_tasks where request_event_id=$1',[queue.source_request_id])).rows[0].n,1);
  await reject(()=>db.query("select review_legacy_work($1,'route',array['Facebook'],'Duplicate request must be rejected')",[review.id]),/already/);
  const removal=(await db.query("select id from legacy_work_reviews where ref_no='C7-8945'")).rows[0];
  await db.query("select review_legacy_work($1,'route',array['Ikman'],'Synthetic confirmed remaining removal work')",[removal.id]);
  same(Boolean((await db.query("select approved_at from social_media_queue where ref_no='C7-8945'")).rows[0].approved_at),true);
  const outdated=(await db.query("select id from legacy_work_reviews where ref_no='C7-10091'")).rows[0];
  await reject(()=>db.query("select review_legacy_work($1,'route',array['Ikman'],'Must not remove active property blindly')",[outdated.id]),/active/);
  await db.query("select review_legacy_work($1,'dismiss','{}','Synthetic verified outdated request; no removal needed')",[outdated.id]);
  same((await db.query("select status from change_request_tasks where ref_no='C7-10091' order by created_at desc limit 1")).rows[0].status,'superseded');
  const boost=(await db.query("select id from legacy_work_reviews where ref_no='C7-9764'")).rows[0];
  await db.query("select review_legacy_work($1,'complete_boost','{}','Synthetic confirmed external boost completion')",[boost.id]);
  same((await db.query("select boost_completed from property_status_events where id=(select event_id from legacy_work_reviews where id=$1)",[boost.id])).rows[0].boost_completed,true);
  const droppedBoost=(await db.query("select id from legacy_work_reviews where ref_no='C7-10850'")).rows[0];
  await reject(()=>db.query("select review_legacy_work($1,'complete_boost','{}','Must not boost a dropped property')",[droppedBoost.id]),/not eligible/);

  // A complete Ikman cycle rejects stale eligibility, even with direct admin table access.
  await db.query('reset role');
  const property=(await db.query("select id,ref_no from properties where status='Active' and not do_not_publish order by id limit 1")).rows[0];
  const item=randomUUID();
  await db.query('insert into ikman_republish_items(id,property_id,ref_no,owner_id,owner_name) values($1,$2,$3,$4,$5)',[item,property.id,property.ref_no,user.id,user.display_name]);
  await actor(user.id);await db.query("select decide_ikman_request($1,'Republish','Synthetic owner decision')",[item]);
  await actor(admin.id);await db.query('reset role');await db.query("update properties set status='Closed' where id=$1",[property.id]);
  await actor(admin.id);await reject(()=>db.query('select review_ikman_request($1,true,null)',[item]),/Only active/);
  await db.query('reset role');await db.query("update properties set status='Active',do_not_publish=true where id=$1",[property.id]);
  await actor(admin.id);await reject(()=>db.query("update ikman_republish_items set status='approved_by_admin' where id=$1",[item]),/Only active/);
  await db.query('reset role');await db.query('update properties set do_not_publish=false where id=$1',[property.id]);
  await actor(admin.id);await db.query('select review_ikman_request($1,true,null)',[item]);
  await db.query('reset role');await db.query("update properties set status='Lost' where id=$1",[property.id]);
  await actor(social.id);await reject(()=>db.query('select complete_ikman_requests($1)',[[item]]),/Only active/);
  await db.query('reset role');await db.query("update properties set status='Active' where id=$1",[property.id]);
  await actor(social.id);same((await db.query('select complete_ikman_requests($1) n',[[item]])).rows[0].n,1);
  // Forged owner name must never override an assigned ID.
  await db.query('reset role');const mismatch=randomUUID();
  await db.query('insert into ikman_republish_items(id,property_id,ref_no,owner_id,owner_name) values($1,$2,$3,$4,$5)',[mismatch,property.id,property.ref_no,user.id,owner.display_name]);
  await actor(owner.id);await reject(()=>db.query("select decide_ikman_request($1,'Drop',null)",[mismatch]),/assigned user/);
  await db.query('rollback');
  const proof={passed:true,hash:remediationHash(),checks,verified_at:new Date().toISOString(),scope:'Isolated restored local database; transactional review routes, owner identity, stale publication guards, permissions, completion and idempotency; all workflow fixtures rolled back.'};
  const file=path.join(backup,'audit-fixes-tests.json');
  if(fs.existsSync(file))fs.renameSync(file,path.join(backup,`audit-fixes-tests-${Date.now()}.json`));
  writePrivateJson(file,proof);console.log(JSON.stringify(proof));
}catch(error){await db.query('rollback');throw error;}finally{await db.end();}
