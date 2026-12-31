/** Restore business schema/data into localhost only. Never restores into a hosted project. */
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { pgTool } from './backup-target.js';
import { entryPoint, safeError, writePrivateJson, type Row } from './cutover-safety.js';

export const LOCAL_REHEARSAL_URL='postgresql://postgres@127.0.0.1:55479/central7_rehearsal';
export async function restoreRehearsal(backup:string) {
  const root=path.resolve(backup),dump=path.join(root,'target-before.dump');
  const control=new pg.Client('postgresql://postgres@127.0.0.1:55479/postgres');await control.connect();
  try{await control.query('drop database if exists central7_rehearsal with (force)');await control.query('create database central7_rehearsal');}finally{await control.end();}
  const schema=await pgTool('pg_restore',['--schema-only','--no-owner','--no-acl','--schema=public','--schema=finance','--file=-',dump]);
  // PostGIS is not installed locally. Preserve its hex-encoded values verbatim as text for the
  // business-data rehearsal. Production retains the actual PostGIS column and index unchanged.
  const compatible=schema.replace(/^\\(?:un)?restrict.*$/gm,'').replace(/public\.geography\(Point,4326\)/g,'text').replace(/^CREATE INDEX properties_location_idx[^;]+;/m,'');
  fs.writeFileSync(path.join(root,'rehearsal-business-schema.sql'),compatible,{mode:0o600});
  const local=new pg.Client(LOCAL_REHEARSAL_URL);await local.connect();
  try{
    await local.query(`do $$begin create role anon;exception when duplicate_object then null;end$$;
      do $$begin create role authenticated;exception when duplicate_object then null;end$$;
      do $$begin create role service_role bypassrls;exception when duplicate_object then null;end$$;
      create schema finance;create schema auth;create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      create function auth.role() returns text language sql stable as $$select nullif(current_setting('request.jwt.claim.role',true),'')$$;
      create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;`);
    await local.query(compatible);
    const snapshotRoot=process.argv.find(arg=>arg.startsWith('--snapshot='))?.slice(11);
    if(!snapshotRoot)throw new Error('Use --snapshot=<verified snapshot> to restore existing profile identities without copying Auth credentials locally.');
    const profiles=JSON.parse(fs.readFileSync(path.join(snapshotRoot,'target/public.profiles.json'),'utf8')) as Row[];
    const users=JSON.parse(fs.readFileSync(path.join(snapshotRoot,'target/public.users.json'),'utf8')) as Row[];
    const ids=[...new Set([...profiles.map(row=>row.id),...users.map(row=>row.auth_user_id)].filter(Boolean))];
    await local.query('insert into auth.users(id) select x::uuid from jsonb_array_elements_text($1::jsonb) x',[JSON.stringify(ids)]);
    await local.query('alter table public.properties disable trigger user');
    for(const row of (await local.query(`select n.nspname schema,c.relname table_name,t.tgname name from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where not t.tgisinternal and n.nspname in ('public','finance')`)).rows)
      await local.query(`alter table "${row.schema}"."${row.table_name}" disable trigger "${row.name}"`);
  }finally{await local.end();}
  const listing=await pgTool('pg_restore',['--list',dump]);
  const keep=listing.split(/\r?\n/).filter(line=>!line||line.startsWith(';')||/ (?:TABLE DATA|SEQUENCE SET) (?:public|finance) /.test(line)&&!line.includes('public spatial_ref_sys ')).join('\n');
  const listFile=path.join(root,'business-data.toc');fs.writeFileSync(listFile,keep);
  // Pass local parameters separately: pgTool's hosted-connection helper deliberately requires SSL.
  await pgTool('pg_restore',['--data-only','--disable-triggers','--no-owner','--no-acl','--exit-on-error','--single-transaction','--host=127.0.0.1','--port=55479','--username=postgres','--dbname=central7_rehearsal',`--use-list=${listFile}`,dump]);
  const verify=new pg.Client(LOCAL_REHEARSAL_URL);await verify.connect();
  try{
    for(const row of (await verify.query(`select n.nspname schema,c.relname table_name,t.tgname name from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where not t.tgisinternal and n.nspname in ('public','finance')`)).rows)
      await verify.query(`alter table "${row.schema}"."${row.table_name}" enable trigger "${row.name}"`);
    const properties=Number((await verify.query('select count(*) n from properties')).rows[0].n),invoices=Number((await verify.query('select count(*) n from finance.invoices')).rows[0].n);
    const result={complete:true,restored_at:new Date().toISOString(),local_only:true,properties,invoices,scope:'All public/finance application tables restored from the full pg_dump. Local auth contains identity UUIDs only. Geography encoded values are restored as text; production geospatial behavior is not modified or tested here.'};
    const preferred=path.join(root,'restore-rehearsal.json');
    writePrivateJson(fs.existsSync(preferred)?path.join(root,`restore-rehearsal-${Date.now()}.json`):preferred,result);console.log(JSON.stringify(result));return result;
  }finally{await verify.end();}
}
if(entryPoint(import.meta.url)){
  const backup=process.argv.find(arg=>arg.startsWith('--backup='))?.slice(9);
  if(!backup)throw new Error('--backup=<recovery backup directory> is required');
  restoreRehearsal(backup).catch(error=>{console.error(safeError(error));process.exitCode=1;});
}
