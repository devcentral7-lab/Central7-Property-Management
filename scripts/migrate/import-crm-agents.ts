/** Local-only business workbook import. Defaults to file validation, no DB writes. */
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import XLSX from 'xlsx';
import {loadEnvFile} from './load-env.js';
import {importAgentWorkbook,parseAgentWorkbook} from './crm-agent-import.js';

async function main(){
  const args=process.argv.slice(2),apply=args.includes('--apply'),check=args.includes('--check-db');
  const fileIndex=args.indexOf('--file'),actorIndex=args.indexOf('--actor-id');
  const file=path.resolve(fileIndex<0?'Active Agents DB.xlsx':args[fileIndex+1]??'');
  if(!fs.existsSync(file)||!fs.statSync(file).isFile())throw new Error('Agent workbook was not found');
  const workbook=parseAgentWorkbook(XLSX.readFile(file),path.basename(file));
  console.log(JSON.stringify({sourceRows:workbook.populatedRows,uniqueAgents:workbook.agents.length,exactDuplicateRows:workbook.duplicateRows,restoredPhoneZeros:workbook.restoredPhoneZeros,phoneReviewRows:workbook.reviewRows}));
  if(!apply&&!check){console.log('File validation passed. Use --check-db to preview matching or --apply to import.');return;}
  for(const name of ['.env','.env.local','.env.production','.env.production.local'])loadEnvFile(name);
  if(!process.env.DATABASE_URL)throw new Error('DATABASE_URL is missing');
  const db=new pg.Client({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false},connectionTimeoutMillis:15000});
  try{await db.connect();const summary=await importAgentWorkbook(db,workbook,apply,actorIndex<0?undefined:args[actorIndex+1]);console.log(JSON.stringify({applied:apply,...summary}));}
  finally{await db.end();}
}
main().catch(error=>{console.error(error instanceof Error?error.message:'Agent import failed');process.exitCode=1;});
