/** Idempotent Finance setup. Read-only unless --apply is passed. No file contents logged. */
import pg from 'pg';
import { loadEnvFile } from '../migrate/load-env.js';
import { connect } from '../../web/scripts/drive/drive-client.js';
import { setupFinanceStorage } from '../../web/src/lib/drive/finance.js';
loadEnvFile();loadEnvFile('.env.local');
const {drive,rootId}=connect();
try {
const folderAt=process.argv.indexOf('--folder');
const result=await setupFinanceStorage(drive,rootId,process.argv.includes('--apply'),folderAt>=0?process.argv[folderAt+1]:undefined);
if('folder_id' in result){
  const db=new pg.Client({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false},connectionTimeoutMillis:15000});
  await db.connect();try{await db.query('insert into finance.drive_settings(singleton,folder_id) values(true,$1) on conflict(singleton) do update set folder_id=excluded.folder_id',[result.folder_id]);}finally{await db.end();}
}
console.log(JSON.stringify(result));
} catch(error) { console.error((error as Error).message);process.exitCode=1; }
