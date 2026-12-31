/** GET/list/export only. Find a live legacy invoice workbook without changing Drive or either DB. */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { blockLegacyWrite, entryPoint, fingerprint, newRunDirectory, safeError, writePrivateJson, type Row } from './cutover-safety.js';
import { loadEnvFile } from './load-env.js';

function financeDrive(){
  let credentialSetting=process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if(!credentialSetting||credentialSetting.startsWith('REPLACE_ME')){
    const file='web/.env.local';
    const line=fs.existsSync(file)?fs.readFileSync(file,'utf8').split(/\r?\n/).find(row=>row.startsWith('GOOGLE_SERVICE_ACCOUNT_JSON=')):undefined;
    credentialSetting=line?.slice('GOOGLE_SERVICE_ACCOUNT_JSON='.length).trim();
    if(credentialSetting&&((credentialSetting.startsWith('"')&&credentialSetting.endsWith('"'))||(credentialSetting.startsWith("'")&&credentialSetting.endsWith("'"))))credentialSetting=credentialSetting.slice(1,-1);
  }
  if(!credentialSetting||credentialSetting.startsWith('REPLACE_ME'))throw new Error('Google Drive service account is not configured');
  const credentials=JSON.parse(credentialSetting.trim().startsWith('{')?credentialSetting:fs.readFileSync(credentialSetting,'utf8'));
  const require=createRequire(path.resolve('web/package.json'));
  const {google}=require('googleapis') as typeof import('../../web/node_modules/googleapis/build/src/index.js');
  const auth=new google.auth.GoogleAuth({credentials,scopes:['https://www.googleapis.com/auth/drive.readonly']});
  return google.drive({version:'v3',auth});
}
export async function verifyLiveFinanceVersion(workbook:string){
  const manifest=JSON.parse(fs.readFileSync(path.join(path.dirname(workbook),'source.json'),'utf8'));
  const {data}=await financeDrive().files.get({fileId:manifest.source_file.id,fields:'version,modifiedTime,trashed',supportsAllDrives:true},{timeout:30000});
  if(data.trashed||data.version!==manifest.source_file.version||data.modifiedTime!==manifest.source_file.modifiedTime)throw new Error('Live legacy finance changed since export. Refresh source and rebuild the plan before committing.');
}

export async function findFinanceMain(args=process.argv.slice(2)) {
  blockLegacyWrite('find-legacy-finance',args);
  if(args.length!==1||!['--read','--help'].includes(args[0]))throw new Error('Use --read to check Drive using read-only permissions, or --help.');
  if(args[0]==='--help'){console.log('Find the INVOICE Tracker used by the legacy script. GET/list/export only; no database connections.');return;}
  // Drive settings live in the web environment; root templates may contain placeholders.
  loadEnvFile('web/.env.local');loadEnvFile();loadEnvFile('.env.local');
  const drive=financeDrive();
  const script=fs.readFileSync('Script/Code.gs.txt','utf8');
  const configuredId=/const\s+INVOICE_SPREADSHEET_ID\s*=\s*['"]([^'"]+)['"]/.exec(script)?.[1];
  const run=newRunDirectory('legacy-finance-source'), candidates:Row[]=[];
  let configuredStatus:string='not configured';
  if(configuredId)try {
    const {data}=await drive.files.get({fileId:configuredId,fields:'id,name,mimeType,modifiedTime,version,trashed',supportsAllDrives:true},{timeout:30000});
    if(!data.trashed)candidates.push({...data,identity:'exact legacy script spreadsheet ID'});
    configuredStatus=data.trashed?'trashed':'accessible';
  }catch(error){configuredStatus=`unavailable (HTTP ${Number((error as {code?:number}).code)||'unknown'})`;}
  if(!candidates.length){
    let pageToken:string|undefined;
    do {
      const {data}=await drive.files.list({q:"trashed = false and (name = 'INVOICE Tracker' or name = 'INVOICE Tracker.xlsx')",fields:'nextPageToken,files(id,name,mimeType,modifiedTime,version)',pageSize:100,pageToken,supportsAllDrives:true,includeItemsFromAllDrives:true},{timeout:30000});
      for(const row of data.files??[])candidates.push({...row,identity:'name match only; confirmation required'});
      pageToken=data.nextPageToken??undefined;
    }while(pageToken);
  }
  let workbook:string|null=null,verified=false;
  // A similarly named file is not automatically the authoritative source.
  if(candidates.length===1&&candidates[0].identity==='exact legacy script spreadsheet ID'){
    const file=candidates[0];
    if(!['application/vnd.google-apps.spreadsheet','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'].includes(String(file.mimeType)))throw new Error('The configured legacy finance source is not a supported spreadsheet.');
    const response=file.mimeType==='application/vnd.google-apps.spreadsheet'
      ?await drive.files.export({fileId:String(file.id),mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'},{responseType:'arraybuffer',timeout:60000})
      :await drive.files.get({fileId:String(file.id),alt:'media',supportsAllDrives:true},{responseType:'arraybuffer',timeout:60000});
    const bytes=Buffer.from(response.data as ArrayBuffer);
    const {data:after}=await drive.files.get({fileId:String(file.id),fields:'version,modifiedTime',supportsAllDrives:true},{timeout:30000});
    if(after.version!==file.version||after.modifiedTime!==file.modifiedTime)throw new Error('Legacy finance workbook changed during export; retry.');
    workbook=path.join(run,'INVOICE Tracker.xlsx');fs.writeFileSync(workbook,bytes,{flag:'wx',mode:0o600});verified=true;
    writePrivateJson(path.join(run,'source.json'),{complete:true,mode:'read-only',source_file:file,exported_at:new Date().toISOString(),workbook,content_fingerprint:fingerprint(bytes.toString('base64'))});
  }
  const result={mode:'read-only',configured_status:configuredStatus,verified_live_source:verified,workbook,candidates,requires_user_input:!verified};
  writePrivateJson(path.join(run,'discovery.json'),result);
  console.log(JSON.stringify({configured_status:configuredStatus,candidate_count:candidates.length,verified_live_source:verified,workbook,report:path.join(run,'discovery.json')},null,2));
  return result;
}
if(entryPoint(import.meta.url))findFinanceMain().catch(error=>{console.error(safeError(error));process.exitCode=1;});
