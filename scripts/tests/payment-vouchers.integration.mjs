/** Real migration against isolated PostgreSQL; no production financial records. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
let db,cleanup;
if(process.argv[2]==='--postgres'){
 const {default:pg}=await import('pg');const connectionString=process.env.VOUCHER_TEST_DATABASE_URL;
 assert.ok(connectionString&&['127.0.0.1','localhost'].includes(new URL(connectionString).hostname),'Use an isolated local PostgreSQL instance');
 const adminDb=new pg.Client({connectionString});await adminDb.connect();const name='voucher_test_'+randomUUID().replaceAll('-','');
 await adminDb.query(`create database ${name}`);const url=new URL(connectionString);url.pathname='/'+name;
 const client=new pg.Client({connectionString:url.toString()});await client.connect();
 db={query:(sql,args)=>client.query(sql,args),exec:sql=>client.query(sql),close:()=>client.end()};
 cleanup=async()=>{await adminDb.query(`drop database ${name}`);await adminDb.end();};
}else{const {PGlite}=await import(pathToFileURL(process.argv[2]).href);db=new PGlite();}let checks=0;
const admin=randomUUID(),user=randomUUID(),social=randomUUID(),disabled=randomUUID();
const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
const equal=(a,b)=>{assert.deepEqual(a,b);checks++;};
const rejects=async(run,pattern)=>{await assert.rejects(run,pattern);checks++;};
const actor=async(id,role='authenticated')=>{await db.exec('reset role;set role '+role);await rows("select set_config('test.user',$1,false)",[id??'']);};
const input={voucher_date:'2026-12-30',payee_name:'Test Payee',contact_number:'0770000000',invoice_bill_no:'TEST-001',payment_method:'Bank transfer',payment_reference:'TEST/001',amount:'12345.67',particulars:'Test particulars',supporting_documents:['Receipt','Invoice / bill'],other_documents:''};
const create=async(data=input,key=randomUUID(),signature=asset)=>(await rows('select finance_create_payment_voucher($1,$2,$3) id',[data,key,signature]))[0].id;
const get=async(id)=>(await rows('select finance_get_payment_voucher($1) data',[id]))[0].data;
const list=async(q='',page=1)=>(await rows('select finance_payment_vouchers($1,$2) data',[q,page]))[0].data;
let asset;
try{
 await db.exec(`do $$declare r text;begin foreach r in array array['authenticated','anon','service_role'] loop
   if not exists(select 1 from pg_roles where rolname=r) then execute format('create role %I',r);end if;end loop;end$$;
 create schema auth;create schema finance;
 create table profiles(id uuid primary key,display_name text,role text,active boolean);
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.user',true),'')::uuid$$;
 create function is_admin() returns boolean language sql stable security definer as $$select exists(select 1 from profiles where id=auth.uid() and active and role='Admin')$$;
 create function current_display_name() returns text language sql stable security definer as $$select display_name from profiles where id=auth.uid() and active$$;
 grant usage on schema public,auth,finance to authenticated,anon,service_role;`);
 await db.exec(await fs.readFile(new URL('../../supabase/migrations/0022_audit_log.sql',import.meta.url),'utf8'));
 await rows("insert into profiles values($1,'Real Admin','Admin',true),($2,'Normal User','User',true),($3,'Social','Social Media Manager',true),($4,'Disabled','Admin',false)",[admin,user,social,disabled]);
 await db.exec(await fs.readFile(new URL('../../supabase/migrations/0097_payment_vouchers.sql',import.meta.url),'utf8'));
 await db.exec(await fs.readFile(new URL('../../supabase/migrations/0116_edit_payment_vouchers.sql',import.meta.url),'utf8'));
 await db.exec(await fs.readFile(new URL('../../supabase/migrations/0118_three_digit_voucher_numbers.sql',import.meta.url),'utf8'));
 const signature='data:image/png;base64,'+(await fs.readFile(new URL('../../web/public/signature.png',import.meta.url))).toString('base64');
 await actor(null,'service_role');asset=(await rows('select finance_register_voucher_signature($1) id',[signature]))[0].id;
 equal((await rows('select finance_register_voucher_signature($1) id',[signature]))[0].id,asset);
 await rejects(()=>rows('select finance_register_voucher_signature($1)',['data:image/png;base64,'+'A'.repeat(100)]),/Invalid company signature/);
 for(const id of [admin,user,social,disabled]){await actor(id);await rejects(()=>rows('select finance_register_voucher_signature($1)',[signature]),/permission denied/);}
 await actor(admin);const key=randomUUID();
 const id=await create({...input,prepared_by:user,prepared_by_name:'Forged Name',prepared_on:'2000-01-01',signature_data:'forged'},key);
 let voucher=await get(id);equal(voucher.prepared_by,admin);equal(voucher.prepared_by_name,'Real Admin');equal(voucher.prepared_on,new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Colombo'}).format(new Date(voucher.prepared_at)));equal(voucher.signature_data,signature);equal(voucher.amount,12345.67);equal(voucher.supporting_documents,['Invoice / bill','Receipt']);equal(voucher.request_payload,undefined);equal(voucher.request_key,undefined);equal(/^PV-\d{4}-001$/.test(voucher.voucher_no),true);
 equal(await create(input,key),id);await rejects(()=>create({...input,amount:'7'},key),/already created/);
 equal((await list()).total,1);equal((await list()).rows[0].signature_data,undefined);
 equal((await list('TEST-001')).total,1);equal((await list('%')).total,0);equal((await list("' OR 1=1 --")).total,0);
 for(const [patch,pattern] of [[{amount:'0'},/greater than zero/],[{amount:'-1'},/positive amount/],[{amount:'1.001'},/decimal/],[{amount:'1000000000000'},/decimal/],[{voucher_date:'2026-02-30'},/date/],[{voucher_date:'1999-01-01'},/date/],[{payee_name:''},/Payee/],[{payment_method:'Crypto'},/payment method/],[{payment_reference:''},/reference/],[{supporting_documents:['Unknown']},/supporting documents/],[{supporting_documents:['Other']},/Describe/],[{other_documents:'Other text'},/Select Other/],[{payee_name:[]},/Invalid voucher field/],[{particulars:'x'.repeat(4001)},/length/]])await rejects(()=>create({...input,...patch}),pattern);
 const cash=await create({...input,payment_method:'Cash',payment_reference:'',supporting_documents:['Other','Other'],other_documents:'Signed approval'});equal((await get(cash)).supporting_documents,['Other']);
 for(const blocked of [user,social,disabled]){await actor(blocked);await rejects(()=>create(),/Only Admin/);await rejects(()=>list(),/Only Admin/);await rejects(()=>get(id),/Only Admin/);}
 await actor(null,'anon');await rejects(()=>create(),/permission denied/);await rejects(()=>list(),/permission denied/);await rejects(()=>get(id),/permission denied/);
 await actor(admin);await rejects(()=>rows('select * from finance.payment_vouchers'),/permission denied/);await rejects(()=>rows("update finance.payment_vouchers set prepared_by_name='Forged'"),/permission denied/);await rejects(()=>rows("delete from finance.payment_vouchers"),/permission denied/);await rejects(()=>rows('select * from finance.voucher_signature_assets'),/permission denied/);
 await actor(null,'postgres');equal((await rows("select count(*)::int n from audit_log where action='payment_voucher_created'"))[0].n,2);
 // A new signature version cannot alter an existing voucher.
 const secondSignature='data:image/png;base64,'+Buffer.concat([Buffer.from(signature.split(',')[1],'base64'),Buffer.from('version2')]).toString('base64');await actor(null,'service_role');const secondAsset=(await rows('select finance_register_voucher_signature($1) id',[secondSignature]))[0].id;
 await actor(admin);equal((await get(id)).signature_data,signature);const newer=await create(input,randomUUID(),secondAsset);equal((await get(newer)).signature_data,secondSignature);
 for(let i=0;i<27;i++)await create({...input,payee_name:'Paged '+i});
 const first=await list(),second=await list('',2),last=await list('',999);equal(first.total,30);equal(first.rows.length,25);equal(second.rows.length,5);equal(last.page,2);equal((await list('',-1)).page,1);equal(first.rows.some(a=>second.rows.some(b=>a.id===b.id)),false);equal(new Set([...first.rows,...second.rows].map(row=>row.voucher_no)).size,30);
 await actor(null,'postgres');await rows("update profiles set display_name='Renamed Admin' where id=$1",[admin]);await actor(admin);equal((await get(id)).prepared_by_name,'Real Admin');equal(await get(randomUUID()),null);
 const update=async(data,version=0,target=id)=>(await rows('select finance_update_payment_voucher($1,$2,$3) id',[target,data,version]))[0].id;
 const original=await get(id),edited={...input,payee_name:'Corrected Payee',amount:'450000.25',voucher_date:'2027-01-01',prepared_by_name:'FORGED',voucher_no:'FORGED',signature_asset_id:secondAsset};
 equal(await update(edited),id);let changed=await get(id);
 equal(changed.payee_name,'Corrected Payee');equal(changed.amount,450000.25);equal(changed.voucher_date,'2027-01-01');equal(changed.revision,1);equal(changed.updated_by_name,'Renamed Admin');
 for(const key of ['voucher_no','prepared_by','prepared_by_name','prepared_at','prepared_on','signature_data','signature_asset_id'])equal(changed[key],original[key]);
 equal(await update(edited),id);equal((await get(id)).revision,1);
 await rejects(()=>update({...edited,amount:'200'},0),/changed by another admin/);
 equal((await get(id)).amount,450000.25);
 for(const [patch,pattern] of [[{amount:'0'},/greater than zero/],[{amount:'1.001'},/decimal/],[{voucher_date:'2027-02-30'},/date/],[{payee_name:''},/Payee/],[{payment_reference:''},/reference/],[{supporting_documents:['Unknown']},/supporting documents/],[{supporting_documents:['Other']},/Describe/]])await rejects(()=>update({...edited,...patch},1),pattern);
 await rejects(()=>update(edited,-1),/Invalid voucher update/);await rejects(()=>update(edited,1,randomUUID()),/not found/);
 for(const blocked of [user,social,disabled]){await actor(blocked);await rejects(()=>update(edited,1),/Only Admin/);}
 await actor(null,'anon');await rejects(()=>update(edited,1),/permission denied/);
 await actor(null,'postgres');
 const edits=await rows("select actor_name,details from audit_log where action='payment_voucher_updated'");equal(edits.length,1);equal(edits[0].actor_name,'Renamed Admin');equal(edits[0].details.before.amount,12345.67);equal(edits[0].details.after.amount,450000.25);
 const sequence=(await rows('select last_value::text,is_called from finance.payment_voucher_number_seq'))[0];
 await rows("update finance.payment_vouchers set archived_at=clock_timestamp(),archive_reason='Requested removal' where id=$1",[id]);
 await actor(admin);equal(await get(id),null);equal((await list()).total,29);equal((await list(original.voucher_no)).total,0);await rejects(()=>update(edited,1),/not found/);
 await actor(null,'postgres');equal((await rows('select last_value::text,is_called from finance.payment_voucher_number_seq'))[0],sequence);equal((await rows('select count(*)::int n from finance.payment_vouchers'))[0].n,30);
 await rows("select setval('finance.payment_voucher_number_seq',998,true)");await actor(admin);
 equal(/-999$/.test((await get(await create())).voucher_no),true);
 equal(/-1000$/.test((await get(await create())).voucher_no),true);
 console.log(`Payment voucher database passed ${checks} checks: three-digit numbering without truncating 1000+, admin permissions, edits, preserved preparation/signature, stale saves, validation, audit history and reversible removal.`);
}finally{await db.close();if(cleanup)await cleanup();}
