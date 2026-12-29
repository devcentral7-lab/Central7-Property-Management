/** Source fidelity, atomic import, idempotency, matching and private paginated history. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import ts from 'typescript';
import XLSX from 'xlsx';
const source=await fs.readFile(new URL('../migrate/ikman-history-import.ts',import.meta.url),'utf8');
const loaded={exports:{}};
new Function('require','module','exports',ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText)(createRequire(import.meta.url),loaded,loaded.exports);
const {parseIkmanHistory,importIkmanHistory,referenceKey}=loaded.exports;
const {PGlite}=await import(process.argv[2]?pathToFileURL(process.argv[2]).href:'@electric-sql/pglite');
const db=new PGlite();let checks=0;
const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
const equal=(a,b)=>{assert.deepEqual(a,b);checks++;};
const rejects=async(fn,match)=>{await assert.rejects(fn,match);checks++;};
const admin=randomUUID(),user=randomUUID(),social=randomUUID(),property=randomUUID();
const header=['Ref No','User Name','Republish/Drop Lost'];
const data=[['C7-0001','Staff','Republish'],['C7-0001','Staff','Republish'],['C7-0001','Staff','Drop'],['C7-404','Former Staff','Lost'],['`','Staff','Republish'],['C7-1','Staff',null],['C7-1','Staff','New Ad Published'],['C7-0002','Staff','Hold'],['C7-1','Staff','Unknown decision']];
for(let i=0;i<28;i++)data.push(['C7-1','Staff','Closed']);
function parse(values=data,name='History.xlsx'){const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([header,...values]),'Sheet1');return parseIkmanHistory(wb,name,'a'.repeat(64));}
const actor=async(id,role='authenticated')=>{await db.exec('reset role;set role '+role);await rows("select set_config('test.actor_id',$1,false)",[id||'']);};
const page=async(decision='',staff='',match='',number=1,q='')=>(await rows('select ikman_spreadsheet_history_page($1,$2,$3,$4,$5) data',[q,decision,staff,match,number]))[0].data;
try{
  const workbook=parse();equal(workbook.rows.length,37);equal(workbook.summary.invalidReferences,1);equal(workbook.summary.blankDecisions,1);equal(referenceKey('c7-0001'),'C7-1');equal(workbook.rows[1].source_row,3);equal(workbook.rows[4].source_values,['`','Staff','Republish']);equal(workbook.rows[5].decision,null);
  equal(parse(data,'Renamed.xlsx').fingerprint,workbook.fingerprint);assert.notEqual(parse([...data,['C7-1','Staff','Hold']]).fingerprint,workbook.fingerprint);checks++;
  const fixture=await fs.readFile(new URL('./ikman-workflow.integration.mjs',import.meta.url),'utf8');await db.exec(fixture.match(/await db\.exec\(`([\s\S]*?)`\);/)[1]);
  await rows("insert into profiles(id,display_name,role) values($1,'Admin','Admin'),($2,'Staff','User'),($3,'Manager','Social Media Manager')",[admin,user,social]);
  await rows("insert into properties(id,ref_no,created_by,created_by_name) values($1,'C7-1',$2,'Staff'),(gen_random_uuid(),'C7-02',$2,'Staff'),(gen_random_uuid(),'C7-002',$2,'Staff')",[property,user]);
  for(const file of ['0061_ikman_republish','0062_ikman_owner_name_match','0094_ikman_spreadsheet_history'])await db.exec(await fs.readFile(new URL('../../supabase/migrations/'+file+'.sql',import.meta.url),'utf8'));
  const preview=await importIkmanHistory(db,workbook,false);equal(preview.matchedRows,34);equal(preview.unmatchedRows,1);equal(preview.ambiguousRows,1);equal((await rows('select count(*)::int n from ikman_history_imports'))[0].n,0);
  // A failed bulk insert must not leave import metadata or a partial archive.
  await db.exec("create function reject_history_test() returns trigger language plpgsql as $$begin if new.source_row=3 then raise exception 'Synthetic import failure';end if;return new;end$$;create trigger reject_history_test before insert on ikman_spreadsheet_history for each row execute function reject_history_test();");
  await rejects(()=>importIkmanHistory(db,workbook,true),/Synthetic import failure/);equal((await rows('select count(*)::int n from ikman_history_imports'))[0].n,0);equal((await rows('select count(*)::int n from ikman_spreadsheet_history'))[0].n,0);
  await db.exec('drop trigger reject_history_test on ikman_spreadsheet_history');
  const imported=await importIkmanHistory(db,workbook,true);equal(imported.importedRows,37);
  const saved=await rows('select source_row,source_values,property_id,decision,staff_id,reference_state from ikman_spreadsheet_history order by source_order');
  equal(saved[0].property_id,property);equal(saved[1].property_id,property);equal(saved[0].staff_id,user);equal(saved[0].source_values,data[0]);equal(saved[1].source_values,data[1]);equal(saved[4].reference_state,'invalid');equal(saved[5].decision,null);equal(saved[6].decision,'New Ad Published');equal(saved[7].reference_state,'ambiguous');equal(saved[8].source_values,data[8]);
  equal((await importIkmanHistory(db,parse(data,'Renamed.xlsx'),true)).alreadyImported,37);equal((await rows('select count(*)::int n from ikman_history_imports'))[0].n,1);equal((await rows("select count(*)::int n from audit_log where action='ikman_spreadsheet_history_imported'"))[0].n,1);
  await rejects(()=>importIkmanHistory(db,parse([...data,['C7-1','Staff','Hold']]),true),/different data/);
  equal((await rows('select count(*)::int n from ikman_republish_items'))[0].n,0);equal((await rows('select count(*)::int n from social_media_queue'))[0].n,0);equal((await rows("select count(*)::int n from properties where status<>'Active'"))[0].n,0);
  await actor(admin);let first=await page(),second=await page('','','',2);equal(first.total,37);equal(first.rows.length,25);equal(second.rows.length,12);equal(first.rows[0].source_row,2);equal(first.rows[1].source_row,3);equal(first.rows.some(a=>second.rows.some(b=>a.id===b.id)),false);equal(first.rows[0].matched_ref_no,'C7-1');equal('source_values' in first.rows[0],false);equal('raw_text' in first.rows[0],false);
  equal((await page('Republish')).total,3);equal((await page('blank')).total,1);equal((await page('','Former Staff')).total,1);equal((await page('','','unmatched')).total,1);equal((await page('','','invalid')).total,1);equal((await page('','','ambiguous')).total,1);equal((await page('','','',1,'%')).total,0);
  await rejects(()=>rows("update ikman_spreadsheet_history set decision='Closed'"),/permission denied/);await rejects(()=>rows('delete from ikman_spreadsheet_history'),/permission denied/);
  for(const id of [user,social]){await actor(id);equal((await rows('select * from ikman_spreadsheet_history')).length,0);await rejects(()=>page(),/Admin only/);}
  await actor(null,'anon');await rejects(()=>page(),/permission denied/);await rejects(()=>rows('select * from ikman_spreadsheet_history'),/permission denied/);
  await actor(null,'postgres');await rows('delete from properties where id=$1',[property]);equal((await rows('select count(*)::int n from ikman_spreadsheet_history'))[0].n,37);await actor(admin);equal((await page()).rows[0].matched_ref_no,null);
  console.log(`Ikman history import passed: ${checks} checks (source fidelity, repeats, blanks, unmatched/ambiguous references, atomicity, idempotency, permissions and paginated history without tasks).`);
}catch(error){console.error(error.message);process.exitCode=1;}finally{await db.close();}
