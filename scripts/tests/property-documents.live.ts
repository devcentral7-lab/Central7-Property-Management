/** Explicit deployment verification. --storage-probe writes/removes one unlinked synthetic file. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {createClient} from '@supabase/supabase-js';
import {loadEnvFile} from '../migrate/load-env.js';
for(const name of ['.env','.env.local','.env.production','.env.production.local','web/.env.local'])loadEnvFile(name);
if(!process.env.DATABASE_URL)throw Error('DATABASE_URL is missing');
const db=new pg.Client({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false},connectionTimeoutMillis:15000});
try{
 await db.connect();await db.query('begin read only');
 const {rows}=await db.query(`select
  exists(select 1 from storage.buckets where id='property-documents' and not public and file_size_limit=26214400) private_bucket,
  (select count(*)=6 from pg_policies where schemaname='storage' and policyname in ('confidential_documents_read_guard','confidential_documents_insert_guard','confidential_documents_update_guard','confidential_documents_delete_guard','confidential_documents_bucket_update_guard','confidential_documents_bucket_delete_guard') and permissive='RESTRICTIVE') restrictive_guards,
  not has_function_privilege('authenticated','public.manage_property_document(text,uuid,uuid)','execute') server_only_finalization,
  not has_table_privilege('anon','public.property_documents','select') anonymous_metadata_blocked,
  not has_table_privilege('authenticated','public.property_documents','update') direct_metadata_writes_blocked,
  (select bool_and(relrowsecurity) from pg_class where oid=any(array['public.property_documents'::regclass,'public.property_document_events'::regclass])) metadata_row_security`);
 assert.ok(Object.values(rows[0]).every(value=>value===true),JSON.stringify(rows[0]));
 await db.query('rollback');console.log('Document schema verification passed:',JSON.stringify(rows[0]));
 if(process.argv.includes('--storage-probe')){
  const url=process.env.NEXT_PUBLIC_SUPABASE_URL||process.env.SUPABASE_URL;
  const service=process.env.SUPABASE_SERVICE_ROLE_KEY;const anon=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY||process.env.SUPABASE_ANON_KEY;
  if(!url||!service||!anon)throw Error('Storage verification configuration is missing');
  const admin=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});
  const guest=createClient(url,anon,{auth:{persistSession:false,autoRefreshToken:false}});
  const bucket=admin.storage.from('property-documents');const objectPath=randomUUID()+'/synthetic-storage-probe.pdf';
  const bytes=Buffer.from('%PDF-1.7\n% Synthetic storage verification only\n%%EOF\n');
  try{
   const signed=await bucket.createSignedUploadUrl(objectPath,{upsert:false});assert.ifError(signed.error);assert.ok(signed.data);
   const upload=await guest.storage.from('property-documents').uploadToSignedUrl(objectPath,signed.data.token,new Blob([bytes],{type:'application/pdf'}),{contentType:'application/pdf',cacheControl:'0'});assert.ifError(upload.error);
   const overwrite=await guest.storage.from('property-documents').uploadToSignedUrl(objectPath,signed.data.token,new Blob([bytes],{type:'application/pdf'}),{contentType:'application/pdf'});assert.ok(overwrite.error,'Upload tokens must not overwrite a stored document');
   const info=await bucket.info(objectPath);assert.ifError(info.error);assert.equal(info.data?.size,bytes.length);assert.equal(info.data?.contentType,'application/pdf');
   const download=await bucket.download(objectPath);assert.ifError(download.error);assert.equal(await download.data?.text(),bytes.toString());
   const denied=await guest.storage.from('property-documents').download(objectPath);assert.ok(denied.error&&!denied.data,'Anonymous private download must fail');
   const publicPath=guest.storage.from('property-documents').getPublicUrl(objectPath).data.publicUrl;
   const publicResponse=await fetch(publicPath);assert.ok(!publicResponse.ok,'A public object URL must not return private bytes');
   console.log('Storage probe passed: upload, verified size/type, server download, anonymous denial and public URL denial.');
  }finally{
   const removed=await bucket.remove([objectPath]);assert.ifError(removed.error);console.log('Synthetic storage probe removed. No property records were created or changed.');
  }
 }
}catch(error){console.error(error instanceof Error?error.message:'Document verification failed');process.exitCode=1;}finally{await db.end();}
