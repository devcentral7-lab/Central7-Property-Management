/** Target-only, reversible voucher removal. Keeps its number, files and audit history. */
import pg from 'pg';
import path from 'node:path';
import {loadEnvFile} from '../migrate/load-env.js';
import {env,verifyProjects,safeError,newRunDirectory,writePrivateJson,fingerprint} from '../migrate/cutover-safety.js';

async function main() {
  loadEnvFile();loadEnvFile('.env.local');
  const voucherNo=process.argv.find(arg=>arg.startsWith('--voucher='))?.slice(10).toUpperCase();
  if(!voucherNo||!/^PV-\d{4}-\d{6,}$/.test(voucherNo))throw new Error('Supply the exact --voucher=PV-YYYY-NNNNNN');
  const apply=process.argv.includes('--apply');
  verifyProjects(env('LEGACY_SUPABASE_URL'),env('SUPABASE_URL'),env('DATABASE_URL'));
  const db=new pg.Client({connectionString:env('DATABASE_URL'),ssl:{rejectUnauthorized:false},connectionTimeoutMillis:15000});
  await db.connect();
  try {
    await db.query(apply?'begin isolation level serializable':'begin read only');
    const rows=(await db.query(`select * from finance.payment_vouchers where voucher_no=$1${apply?' for update':''}`,[voucherNo])).rows;
    if(rows.length!==1)throw new Error('Expected exactly one matching voucher');
    const voucher=rows[0];
    if(voucher.archived_at){await db.query('rollback');console.log(JSON.stringify({voucher_no:voucherNo,already_removed:true,changed:0}));return;}
    const others=(await db.query('select * from finance.payment_vouchers where id<>$1 order by id',[voucher.id])).rows;
    const sequence=(await db.query('select last_value,is_called from finance.payment_voucher_number_seq')).rows[0];
    const documents=(await db.query("select to_jsonb(d)-'session_url' data from finance.voucher_documents d where voucher_id=$1 order by id",[voucher.id])).rows.map(row=>row.data);
    const groups=(await db.query('select * from finance.voucher_upload_groups where voucher_id=$1 order by id',[voucher.id])).rows;
    if(!apply){await db.query('rollback');console.log(JSON.stringify({voucher_no:voucherNo,matched:1,documents:documents.length,other_vouchers:others.length,changed:0}));return;}
    const directory=newRunDirectory('voucher-removals');
    writePrivateJson(path.join(directory,'before.json'),{voucher,documents,groups,other_vouchers_fingerprint:fingerprint(others),sequence});
    const reason=`Removed at the workspace user's request: ${voucherNo}.`;
    const result=await db.query('update finance.payment_vouchers set archived_at=clock_timestamp(),archive_reason=$2,revision=revision+1 where id=$1 and archived_at is null returning *',[voucher.id,reason]);
    if(result.rowCount!==1)throw new Error('Unexpected voucher removal count');
    await db.query(`insert into public.audit_log(category,action,actor_name,actor_kind,subject_type,subject_id,subject_label,summary,details)
      values('finance','payment_voucher_removed','System maintenance','system','payment_voucher',$1,$2,$3,$4)`,[
      voucher.id,voucherNo,`Removed payment voucher ${voucherNo} from the active list`,
      {reason,before:{voucher_no:voucher.voucher_no,amount:voucher.amount,revision:voucher.revision},documents_retained:documents.length,backup:path.relative(process.cwd(),directory)},
    ]);
    if(fingerprint((await db.query('select * from finance.payment_vouchers where id<>$1 order by id',[voucher.id])).rows)!==fingerprint(others))throw new Error('Another voucher changed; removal cancelled');
    if(fingerprint((await db.query('select last_value,is_called from finance.payment_voucher_number_seq')).rows[0])!==fingerprint(sequence))throw new Error('Voucher numbering changed; removal cancelled');
    writePrivateJson(path.join(directory,'after.json'),{voucher:result.rows[0],other_vouchers_unchanged:true,numbering_unchanged:true,documents_retained:documents.length});
    await db.query('commit');
    console.log(JSON.stringify({voucher_no:voucherNo,removed:1,other_vouchers_unchanged:true,numbering_unchanged:true,documents_retained:documents.length,backup:path.relative(process.cwd(),directory),legacy_writes:0}));
  }catch(error){await db.query('rollback').catch(()=>{});throw error;}finally{await db.end();}
}
main().catch(error=>{console.error(safeError(error));process.exitCode=1;});
