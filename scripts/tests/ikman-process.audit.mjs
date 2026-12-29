/** Isolated adversarial audit. Confirms gaps without touching the connected DB. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import ts from 'typescript';
const { PGlite } = await import(process.argv[2] ? pathToFileURL(process.argv[2]).href : '@electric-sql/pglite');
const db=new PGlite(),admin=randomUUID(),owner=randomUUID(),other=randomUUID(),social=randomUUID();const findings=[];
const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
const actor=async(id,role='authenticated')=>{await db.exec('reset role;set role '+role);await rows("select set_config('test.actor_id',$1,false)",[id||'']);};
async function request({name='Owner',id=owner,propertyStatus='Active',doNotPublish=false}={}){
  await actor(null,'postgres');const property=randomUUID(),item=randomUUID(),ref='C7-'+Math.floor(Math.random()*1e10);
  await rows('insert into properties(id,ref_no,status,created_by,created_by_name,do_not_publish) values($1,$2,$3,$4,$5,$6)',[property,ref,propertyStatus,id,name,doNotPublish]);
  await rows('insert into ikman_republish_items(id,property_id,ref_no,owner_id,owner_name) values($1,$2,$3,$4,$5)',[item,property,ref,id,name]);return {item,property,ref};
}
try{
  const fixture=await fs.readFile(new URL('./ikman-workflow.integration.mjs',import.meta.url),'utf8');await db.exec(fixture.match(/await db\.exec\(`([\s\S]*?)`\);/)[1]);
  await db.exec(`alter table properties add column do_not_publish boolean default false;
    alter table social_media_queue add column approved_action text,add column approved_at timestamptz,add column completed_at timestamptz;
    create function is_social_media_manager() returns boolean language sql stable security definer as $$select exists(select 1 from profiles where id=auth.uid() and active and role='Social Media Manager')$$;
    create function can_access_social_media_queue() returns boolean language sql stable security definer as $$select exists(select 1 from profiles where id=auth.uid() and active and role in ('Admin','Social Media Manager'))$$;`);
  await rows("insert into profiles(id,display_name,role) values($1,'Admin','Admin'),($2,'Owner','User'),($3,'Other','User'),($4,'Manager','Social Media Manager')",[admin,owner,other,social]);
  for(const name of ['0061_ikman_republish','0062_ikman_owner_name_match','0091_ikman_admin_review_statuses','0092_ikman_request_approval_workflow','0093_ikman_social_queue'])await db.exec(await fs.readFile(new URL('../../supabase/migrations/'+name+'.sql',import.meta.url),'utf8'));
  const closed=await request();await actor(owner);await rows("select decide_ikman_request($1,'Republish',null)",[closed.item]);
  await actor(null,'postgres');await rows("update properties set status='Closed' where id=$1",[closed.property]);await actor(admin);await rows('select review_ikman_request($1,true,null)',[closed.item]);await actor(social);await rows('select complete_ikman_requests($1)',[[closed.item]]);
  await actor(null,'postgres');const stale=(await rows('select p.status property_status,i.status::text request_status from properties p join ikman_republish_items i on i.property_id=p.id where i.id=$1',[closed.item]))[0];assert.deepEqual(stale,{property_status:'Closed',request_status:'republished'});findings.push({gap:'Closed property can pass admin review and be completed',reproduced:stale});
  const forbidden=await request({doNotPublish:true});await actor(owner);await rows("select decide_ikman_request($1,'Republish',null)",[forbidden.item]);await actor(admin);await rows('select review_ikman_request($1,true,null)',[forbidden.item]);await actor(social);await rows('select complete_ikman_requests($1)',[[forbidden.item]]);findings.push({gap:'Do Not Publish flag is not checked by review/completion',reproduced:true});
  const conflict=await request({name:'Other'});await actor(other);await rows("select decide_ikman_request($1,'Drop',null)",[conflict.item]);await actor(null,'postgres');const assigned=(await rows('select owner_id,owner_decided_by from ikman_republish_items where id=$1',[conflict.item]))[0];assert.notEqual(assigned.owner_id,assigned.owner_decided_by);findings.push({gap:'Name fallback lets a different user decide an ID-assigned request',reproduced:true});
  const old=await request();await actor(owner);await rows("select decide_ikman_request($1,'Lost',null)",[old.item]);await actor(admin);
  const batch=(await rows("insert into ikman_republish_batches(enqueued_count,parsed_ref_count) values(1,1) returning id"))[0].id;
  await rows("update ikman_republish_items set status='cancelled' where id=$1",[old.item]);
  await db.exec("reset role;create function fail_audit_insert() returns trigger language plpgsql as $$begin raise exception 'Synthetic insert failure';end$$;create trigger fail_audit_insert before insert on ikman_republish_items for each row execute function fail_audit_insert();set role authenticated;");
  await assert.rejects(()=>rows('insert into ikman_republish_items(batch_id,ref_no,owner_id,owner_name) values($1,$2,$3,$4)',[batch,old.ref,owner,'Owner']),/Synthetic insert failure/);
  const partial=(await rows('select status::text from ikman_republish_items where id=$1',[old.item]))[0].status;assert.equal(partial,'cancelled');assert.equal((await rows('select count(*)::int n from ikman_republish_items where batch_id=$1',[batch]))[0].n,0);findings.push({gap:'Distribution/re-ask statements commit partially after an insertion failure',reproduced:{priorStatus:partial,newItems:0,batchReportsEnqueued:1}});
  await actor(null,'postgres');await db.exec('drop trigger fail_audit_insert on ikman_republish_items');
  const bypass=await request();await actor(owner);await rows("select decide_ikman_request($1,'Republish',null)",[bypass.item]);await actor(admin);await rows("update ikman_republish_items set status='approved_by_admin' where id=$1",[bypass.item]);await actor(social);await rows('select complete_ikman_requests($1)',[[bypass.item]]);
  await actor(null,'postgres');const evidence=(await rows("select count(*)::int n from audit_log where action='ikman_republish_admin_approved' and subject_label=$1",[bypass.ref]))[0].n;assert.equal(evidence,0);findings.push({gap:'Direct admin table updates bypass approval audit records',reproduced:true});
  await rows("insert into audit_log(category,action,subject_label,summary,details) values('queue','ikman_republish_batch','C7-111','Imported 2 refs, sent 2 to owners','{\"refs\":[\"C7-111\",\"C7-222\"]}')");
  const filtered=(await rows("select count(*)::int n from audit_log where action='ikman_republish_batch' and (actor_name ilike '%C7-222%' or subject_label ilike '%C7-222%' or summary ilike '%C7-222%' or action ilike '%C7-222%')"))[0].n;assert.equal(filtered,0);findings.push({gap:'Property search omits distribution events for non-first batch refs',reproduced:true});
  const helper=await fs.readFile(new URL('../../web/src/lib/ikman-republish.ts',import.meta.url),'utf8'),loaded={exports:{}};new Function('require','module','exports',ts.transpileModule(helper,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(createRequire(import.meta.url),loaded,loaded.exports);
  const examples=['C7-123','C7 123','C7\u2013123'].map(text=>({text,extracted:loaded.exports.extractIkmanRefNos(text)}));assert.deepEqual(examples.map(e=>e.extracted.length),[1,0,0]);findings.push({gap:'Reference parser is strict pattern matching, with no AI or separator normalization',reproduced:examples});
  console.log('Isolated Ikman audit findings:',JSON.stringify(findings));
}catch(error){console.error(error.message);process.exitCode=1;}finally{await db.close();}
