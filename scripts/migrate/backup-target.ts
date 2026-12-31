/** Target-only recovery export. Legacy access is not part of this command. */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { loadEnvFile } from './load-env.js';
import { entryPoint, env, newRunDirectory, safeError, verifyProjects, writePrivateJson } from './cutover-safety.js';
import { createHash } from 'node:crypto';

const bin='C:/Program Files/PostgreSQL/17/bin';
export async function pgTool(name:string,args:string[],connection?:string) {
  const childEnv={...process.env};
  if(connection){const url=new URL(connection);Object.assign(childEnv,{PGHOST:url.hostname,PGPORT:url.port||'5432',PGDATABASE:decodeURIComponent(url.pathname.slice(1)),PGUSER:decodeURIComponent(url.username),PGPASSWORD:decodeURIComponent(url.password),PGSSLMODE:'require',PGCONNECT_TIMEOUT:'20'});}
  return await new Promise<string>((resolve,reject)=>{
    const child=spawn(path.join(bin,`${name}.exe`),args,{env:childEnv,windowsHide:true,stdio:['ignore','pipe','pipe']});
    let output='',errors='';child.stdout.on('data',chunk=>{output+=chunk;});child.stderr.on('data',chunk=>{errors+=chunk;});
    child.on('error',reject);child.on('close',code=>code===0?resolve(output):reject(new Error(`${name} failed (${code}): ${errors.slice(0,3000)}`)));
  });
}
export async function backupTarget(){
  loadEnvFile();loadEnvFile('.env.local');
  const identity=verifyProjects(env('LEGACY_SUPABASE_URL'),env('SUPABASE_URL'),env('DATABASE_URL'));
  const run=newRunDirectory('target-recovery-backups');
  const file=path.join(run,'target-before.dump');
  console.log('Creating target recovery dump. Source database is not connected.');
  await pgTool('pg_dump',['--format=custom','--no-owner','--no-acl',`--file=${file}`],env('DATABASE_URL'));
  const listing=await pgTool('pg_restore',['--list',file]);
  if(!listing.includes('TABLE DATA')||!listing.includes('properties'))throw new Error('Recovery dump lacks expected table data');
  fs.writeFileSync(path.join(run,'contents.txt'),listing,{flag:'wx',mode:0o600});
  const sha256=createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  writePrivateJson(path.join(run,'manifest.json'),{complete:true,kind:'pg_dump custom full logical database',target_project:identity.target,created_at:new Date().toISOString(),file,bytes:fs.statSync(file).size,sha256,scope:'Database schema/data including readable Auth/Storage metadata; external Storage and Drive blobs are not included.',restored:false});
  console.log(JSON.stringify({backup:run,bytes:fs.statSync(file).size,sha256}));return run;
}
if(entryPoint(import.meta.url))backupTarget().catch(error=>{console.error(safeError(error));process.exitCode=1;});
