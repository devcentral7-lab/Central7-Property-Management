/** Safely trash expired, unlinked staging files. Dry-run unless --apply; batch 25. */
import pg from 'pg';
import {loadEnvFile} from '../migrate/load-env.js';
import {connect} from '../../web/scripts/drive/drive-client.js';
loadEnvFile();loadEnvFile('.env.local');
const db=new pg.Client({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false},connectionTimeoutMillis:15000});
await db.connect();
try{
 await db.query('begin');
 const candidates=(await db.query(`select d.id,d.drive_file_id,d.group_id from finance.voucher_documents d join finance.voucher_upload_groups g on g.id=d.group_id
  where d.voucher_id is null and (not g.sealed or d.status='removed') and g.expires_at<now() and (d.lease_until is null or d.lease_until<now())
  and (d.status<>'removed' or d.removal_reason<>'Expired upload cleaned up') order by d.created_at limit 25 for update of g,d skip locked`)).rows;
 if(!process.argv.includes('--apply')){await db.query('rollback');console.log(JSON.stringify({dry_run:true,expired_unlinked_documents:candidates.length}));}
 else{
  const {drive}=connect();let cleaned=0;
  for(const item of candidates){
   try{await drive.files.update({fileId:item.drive_file_id,requestBody:{trashed:true},supportsAllDrives:true});}
   catch(error){if((error as {code?:number}).code!==404)throw new Error('Drive cleanup failed; no database changes committed. Retry safely.');}
   await db.query("update finance.voucher_documents set status='removed',session_url=null,lease_until=null,removed_at=coalesce(removed_at,now()),removed_by_name=coalesce(removed_by_name,'System'),removal_reason='Expired upload cleaned up' where id=$1 and voucher_id is null",[item.id]);
   await db.query("insert into public.audit_log(category,action,actor_kind,subject_type,subject_id,summary,details) values('finance','voucher_upload_expired','system','voucher_upload_group',$1,'Cleaned up expired unlinked upload',jsonb_build_object('document_id',$2::text))",[item.group_id,item.id]);cleaned++;
  }
  await db.query('commit');console.log(JSON.stringify({cleaned,prepared_documents_removed:0}));
 }
}catch(error){await db.query('rollback');console.error((error as Error).message);process.exitCode=1;}
finally{await db.end();}
