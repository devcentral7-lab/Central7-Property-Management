/** Rename one existing voucher without changing its identity, payment or file links. */
import pg from 'pg';
import path from 'node:path';
import {loadEnvFile} from '../migrate/load-env.js';
import {env,verifyProjects,safeError,newRunDirectory,writePrivateJson,fingerprint} from '../migrate/cutover-safety.js';

async function main() {
  loadEnvFile();loadEnvFile('.env.local');
  const argument=(name:string)=>process.argv.find(value=>value.startsWith(`--${name}=`))?.slice(name.length+3).toUpperCase();
  const from=argument('from'),to=argument('to'),apply=process.argv.includes('--apply');
  if(!from||!to||![from,to].every(value=>/^PV-\d{4}-\d{6,}$/.test(value))||from===to)throw new Error('Supply distinct --from=PV-YYYY-NNNNNN and --to=PV-YYYY-NNNNNN');
  verifyProjects(env('LEGACY_SUPABASE_URL'),env('SUPABASE_URL'),env('DATABASE_URL'));
  const db=new pg.Client({connectionString:env('DATABASE_URL'),ssl:{rejectUnauthorized:false},connectionTimeoutMillis:15000});
  await db.connect();
  try {
    await db.query(apply?'begin isolation level serializable':'begin read only');
    const matches=(await db.query(`select * from finance.payment_vouchers where voucher_no=$1 and archived_at is null${apply?' for update':''}`,[from])).rows;
    if(matches.length!==1)throw new Error('Expected exactly one active voucher with the original number');
    const voucher=matches[0];
    if((await db.query('select 1 from finance.payment_vouchers where voucher_no=$1',[to])).rowCount)throw new Error('The requested voucher number is already used');
    const others=(await db.query('select * from finance.payment_vouchers where id<>$1 order by id',[voucher.id])).rows;
    const sequence=(await db.query('select last_value,is_called from finance.payment_voucher_number_seq')).rows[0];
    const documents=(await db.query("select to_jsonb(d)-'session_url' data from finance.voucher_documents d where voucher_id=$1 order by id",[voucher.id])).rows.map(row=>row.data);
    const groups=(await db.query('select * from finance.voucher_upload_groups where voucher_id=$1 order by id',[voucher.id])).rows;
    if(!apply){await db.query('rollback');console.log(JSON.stringify({from,to,matched:1,documents:documents.length,upload_groups:groups.length,changed:0}));return;}
    const directory=newRunDirectory('voucher-renumbering');
    writePrivateJson(path.join(directory,'before.json'),{voucher,documents,groups,sequence,other_vouchers_fingerprint:fingerprint(others)});
    const result=await db.query(`update finance.payment_vouchers set voucher_no=$2,revision=revision+1,
      updated_at=clock_timestamp(),updated_by=null,updated_by_name='System maintenance'
      where id=$1 and voucher_no=$3 and archived_at is null returning *`,[voucher.id,to,from]);
    if(result.rowCount!==1)throw new Error('Unexpected voucher update count');
    const after=result.rows[0];
    const unchanged=(row:Record<string,unknown>)=>Object.fromEntries(Object.entries(row).filter(([key])=>!['voucher_no','revision','updated_at','updated_by','updated_by_name'].includes(key)));
    if(fingerprint(unchanged(after))!==fingerprint(unchanged(voucher)))throw new Error('Voucher payment or preparation details changed');
    if(fingerprint((await db.query('select * from finance.payment_vouchers where id<>$1 order by id',[voucher.id])).rows)!==fingerprint(others))throw new Error('Another voucher changed');
    const retainedDocuments=(await db.query("select to_jsonb(d)-'session_url' data from finance.voucher_documents d where voucher_id=$1 order by id",[voucher.id])).rows.map(row=>row.data);
    const retainedGroups=(await db.query('select * from finance.voucher_upload_groups where voucher_id=$1 order by id',[voucher.id])).rows;
    if(fingerprint(retainedDocuments)!==fingerprint(documents)||fingerprint(retainedGroups)!==fingerprint(groups))throw new Error('Voucher document links changed');
    if(fingerprint((await db.query('select last_value,is_called from finance.payment_voucher_number_seq')).rows[0])!==fingerprint(sequence))throw new Error('Numbering sequence changed');
    await db.query(`insert into public.audit_log(category,action,actor_name,actor_kind,subject_type,subject_id,subject_label,summary,details)
      values('finance','payment_voucher_renumbered','System maintenance','system','payment_voucher',$1,$2,$3,$4)`,[
      voucher.id,to,`Renamed payment voucher ${from} to ${to}`,
      {from,to,reason:'Renumbered at the workspace user’s request',backup:path.relative(process.cwd(),directory),revision:after.revision},
    ]);
    writePrivateJson(path.join(directory,'after.json'),{voucher:after,other_vouchers_unchanged:true,sequence_unchanged:true,documents_retained:documents.length});
    await db.query('commit');
    console.log(JSON.stringify({from,to,renamed:1,payment_and_preparation_unchanged:true,other_vouchers_unchanged:true,sequence_unchanged:true,documents_retained:documents.length,backup:path.relative(process.cwd(),directory),legacy_writes:0}));
  }catch(error){await db.query('rollback').catch(()=>{});throw error;}finally{await db.end();}
}
main().catch(error=>{console.error(safeError(error));process.exitCode=1;});
