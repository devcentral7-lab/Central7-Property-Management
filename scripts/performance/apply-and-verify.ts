/** Additive target-only performance migration, with rollback on access changes. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import {loadEnvFile} from '../migrate/load-env.js';
import {env,verifyProjects,safeError,newRunDirectory,writePrivateJson} from '../migrate/cutover-safety.js';
loadEnvFile();loadEnvFile('.env.local');
verifyProjects(env('LEGACY_SUPABASE_URL'),env('SUPABASE_URL'),env('DATABASE_URL'));
const apply=process.argv.includes('--apply');
const db=new pg.Client({connectionString:env('DATABASE_URL'),ssl:{rejectUnauthorized:false},connectionTimeoutMillis:20000});
const quote=(value:string)=>'"'+value.replaceAll('"','""')+'"';
const tables=['properties','profiles','property_status_events','social_media_queue','ikman_republish_items','apartment_complexes','users'];
async function asActor(id:string|null,role='authenticated') {
  await db.query('reset role');await db.query('set local role '+role);
  await db.query("select set_config('request.jwt.claim.sub',$1,true)",[id||'']);
}
async function main(){
 await db.connect();
 try{
  await db.query('begin isolation level repeatable read'+(apply?'':' read only'));
  await db.query("set local statement_timeout='30s'");await db.query("set local lock_timeout='5s'");
  const installed=(await db.query("select to_regprocedure('public.admin_approval_counts()') is not null installed")).rows[0].installed;
  const actors=(await db.query(`select distinct on (case when active then role::text else 'Inactive' end) id,
    case when active then role::text else 'Inactive' end label from public.profiles order by case when active then role::text else 'Inactive' end,id`)).rows as {id:string;label:string}[];
  const admin=actors.find(actor=>actor.label==='Admin');assert.ok(admin);
  async function access(){
    const result:Record<string,Record<string,number|string>>={};
    for(const actor of [...actors,{id:null,label:'Anonymous'}]){
      await asActor(actor.id,actor.id?'authenticated':'anon');result[actor.label]={};
      for(const table of tables){
        await db.query('savepoint access_check');
        try {result[actor.label][table]=Number((await db.query(`select count(*) n from public.${quote(table)}`)).rows[0].n);}
        catch(error){result[actor.label][table]='error:'+(error as {code?:string}).code;await db.query('rollback to savepoint access_check');}
        await db.query('release savepoint access_check');
      }
    }
    await db.query('reset role');return result;
  }
  async function benchmark(){
    await asActor(admin!.id);const output:Record<string,number[]>={};
    for(const [label,sql] of [
      ['property_count',"select count(*) from public.properties"],
      ['active_count',"select count(*) from public.properties where status='Active'"],
      ['active_page',"select id,ref_no,created_at from public.properties where status='Active' order by created_at desc limit 25"],
    ]){output[label]=[];for(let n=0;n<3;n++){const p=(await db.query('explain(analyze,buffers,format json) '+sql)).rows[0]['QUERY PLAN'][0];output[label].push(p['Execution Time']);}}
    await db.query('reset role');return output;
  }
  const policies=(await db.query("select schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check from pg_policies where schemaname='public' order by tablename,policyname")).rows;
  const beforeAccess=await access(),before=await benchmark();
  let directory:string|undefined;
  if(apply&&!installed){
    directory=newRunDirectory('performance-optimization');
    writePrivateJson(path.join(directory,'before.json'),{policies,access:beforeAccess,timings:before});
    const restore=['begin;',...policies.map(p=>`alter policy ${quote(p.policyname)} on ${quote(p.schemaname)}.${quote(p.tablename)}${p.qual?' using ('+p.qual+')':''}${p.with_check?' with check ('+p.with_check+')':''};`),'commit;'];
    fs.writeFileSync(path.join(directory,'restore-policies.sql'),restore.join('\n'),{encoding:'utf8',flag:'wx',mode:0o600});
    const sql=fs.readFileSync('supabase/migrations/0120_page_loading_performance.sql','utf8').replace(/^begin;\s*$/mi,'').replace(/^commit;\s*$/mi,'');
    await db.query(sql);
  }
  const afterAccess=await access();assert.deepEqual(afterAccess,beforeAccess,'Role visibility changed; rolling back');
  const afterPolicies=(await db.query("select schemaname,tablename,policyname,permissive,roles,cmd from pg_policies where schemaname='public' order by tablename,policyname")).rows;
  assert.deepEqual(afterPolicies,policies.map(({qual,with_check,...p})=>p),'Policy commands, roles or restrictive mode changed; rolling back');
  const after=await benchmark();
  if(apply||installed){await asActor(admin.id);for(const rpc of ['admin_approval_counts','ikman_history_status_counts','complex_listing_counts'])assert.ok((await db.query(`select public.${rpc}() data`)).rows[0].data);await db.query('reset role');}
  if(directory)writePrivateJson(path.join(directory,'verification.json'),{before,after,roleVisibilityUnchanged:true,policyStructureUnchanged:true});
  await db.query(apply?'commit':'rollback');
  console.log(JSON.stringify({applied:apply&&!installed,alreadyInstalled:installed,beforeServerMs:before,afterServerMs:after,roleVisibilityUnchanged:true,policyStructureUnchanged:true,backup:directory?path.relative(process.cwd(),directory):null}));
 }catch(error){await db.query('rollback');throw error;}finally{await db.end();}
}
main().catch(error=>{console.error(safeError(error));process.exitCode=1;});
