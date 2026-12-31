/** Opt-in Drive smoke test: one temporary image, no voucher/database writes. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {loadEnvFile} from '../migrate/load-env.js';
import {getDriveClient} from '../../web/src/lib/drive/photos.js';
import {assertFinanceStorage,financeFolder,startDocumentUpload,sendDocumentChunk,verifyDriveDocument} from '../../web/src/lib/drive/finance.js';
if(!process.argv.includes('--run'))throw new Error('Pass --run to create and trash the temporary upload test file');
loadEnvFile('web/.env.local');loadEnvFile();loadEnvFile('.env.local');
const db=new pg.Client({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false},connectionTimeoutMillis:15000});
await db.connect();let root:string;
try{const row=(await db.query('select folder_id from finance.drive_settings where singleton')).rows[0];if(!row)throw new Error('Finance storage has not been configured');root=row.folder_id;}finally{await db.end();}
const drive=await getDriveClient();let folder:string|undefined,fileId:string|undefined;
try{
 await assertFinanceStorage(root,drive);
 const parent=await financeFolder(drive,root,'Payment Vouchers');
 folder=await financeFolder(drive,parent,'Upload verification - '+randomUUID());
 fileId=(await drive.files.generateIds({count:1,space:'drive',type:'files'})).data.ids?.[0];assert.ok(fileId);
 const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aG0cAAAAASUVORK5CYII=','base64');
 const file={drive_file_id:fileId,name:'upload-verification.png',mime_type:'image/png',byte_size:bytes.length};
 const session=await startDocumentUpload(file,folder);
 const initial=await sendDocumentChunk(session,bytes.length);assert.equal(initial.offset,0);
 const uploaded=await sendDocumentChunk(session,bytes.length,0,bytes);assert.equal(uploaded.complete,true);
 await verifyDriveDocument(file,folder);
 const downloaded=await drive.files.get({fileId,alt:'media',supportsAllDrives:true},{responseType:'arraybuffer'});
 assert.ok(Buffer.from(downloaded.data as ArrayBuffer).equals(bytes));
 console.log(JSON.stringify({drive_upload_verified:true,download_bytes_verified:true,resumable_protocol_verified:true,test_vouchers_created:0}));
}catch(error){console.error((error as Error).message);process.exitCode=1;}
finally{
 let cleaned=true;
 for(const id of [fileId,folder]){if(!id)continue;try{await drive.files.update({fileId:id,requestBody:{trashed:true},supportsAllDrives:true});}catch(error){if((error as {code?:number}).code!==404)cleaned=false;}}
 console.log(JSON.stringify({temporary_drive_items_trashed:cleaned}));if(!cleaned)process.exitCode=1;
}
