/** Synthetic workbook + real CRM migrations. No live DB or customer data. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import ts from 'typescript';
import XLSX from 'xlsx';
const filename=fileURLToPath(new URL('../migrate/crm-agent-import.ts',import.meta.url));
const source=await fs.readFile(filename,'utf8');
const output=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
const loaded={exports:{}};
// Compile only this trusted local TypeScript module. Workbook values are never code.
new Function('require','module','exports',output)(createRequire(import.meta.url),loaded,loaded.exports);
const {parseAgentWorkbook,importAgentWorkbook}=loaded.exports;
const {PGlite}=await import(process.argv[2]?pathToFileURL(process.argv[2]).href:'@electric-sql/pglite');
const db=new PGlite(),admin=randomUUID(),user=randomUUID();let checks=0;
const equal=(a,b)=>{assert.deepEqual(a,b);checks++;};
const rejects=async(fn,pattern)=>{await assert.rejects(fn,pattern);checks++;};
const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
const header=['No','Agent Name','Company','Contact Number 1','Contact Number 2'];
function workbook(data){const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([header,...data]),'Agents');return book;}
const data=[
 [1,'Existing Agent','Agency Alpha',771234567,''],[2,'Existing Agent','Agency Alpha',771234567,''],
 [3,'Shared Name A','Shared Office',775555555,''],[4,'Shared Name B','Other Office',775555555,''],
 [5,'Review Agent','Check Agency',77123456,''],[6,'Direct Overlap','Agency Beta',771111111,''],
 [7,'Backup Agent','',776666666,774444444],['','','','',''],
];
try{
 const parsed=parseAgentWorkbook(workbook(data),'Agents.xlsx');
 equal(parsed.populatedRows,7);equal(parsed.agents.length,6);equal(parsed.duplicateRows,1);equal(parsed.reviewRows,[6]);
 equal(parsed.agents[0].phone,'0771234567');equal(parsed.agents[0].source.rows.length,2);equal(parsed.agents[0].source.rows[0].values[3],771234567);
 equal(parsed.agents[5].phone2,'0774444444');equal(parsed.agents[4].needsReview,false);equal(parsed.agents[3].needsReview,true);
 assert.throws(()=>parseAgentWorkbook(workbook([[1,'Missing phone','','','']]),'Bad.xlsx'),/missing contact/);checks++;
 assert.throws(()=>parseAgentWorkbook(workbook([[1,'Bad phone','','call me','']]),'Bad.xlsx'),/unsupported phone/);checks++;
 assert.throws(()=>parseAgentWorkbook(workbook([[1,'Agent','','0771234567',''],[1,'Another','','0771111111','']]),'Bad.xlsx'),/duplicate spreadsheet record/);checks++;
 const fixture=await fs.readFile(new URL('./crm.integration.mjs',import.meta.url),'utf8');
 await db.exec(fixture.match(/await db\.exec\(`([\s\S]*?)`\);/)[1]);await db.exec('create role service_role;');
 await rows("insert into profiles(id,display_name,role) values($1,'Admin','Admin'),($2,'Staff','User')",[admin,user]);
 for(const file of ['0064_admin_crm','0065_crm_contact_source','0066_crm_inquiry_status','0067_crm_inquiry_lost_status','0068_crm_inquiry_priority','0069_crm_calendar_calls','0070_crm_clients_and_calls','0071_crm_selected_property_options','0072_crm_audit_fixes','0084_crm_call_to_sale_workflow','0085_crm_agent_import','0086_agent_directory_management'])await db.exec(await fs.readFile(new URL('../../supabase/migrations/'+file+'.sql',import.meta.url),'utf8'));
 await rows("select set_config('test.actor_id',$1,false)",[admin]);
 await rows("insert into crm_clients(customer_name,phone,call_type,created_by,created_by_name) values('Existing Agent','0771234567','agent',$1,'Admin'),('Existing Client','0771111111','direct',$1,'Admin')",[admin]);
 const preview=await importAgentWorkbook(db,parsed,false);equal(preview.newAgents,5);equal(preview.existingAgentsMatched,1);
 equal((await rows('select count(*)::int n from crm_clients'))[0].n,2);
 const applied=await importAgentWorkbook(db,parsed,true);equal(applied.newAgents,5);equal(applied.sharedPhoneGroups,1);equal(applied.phonesNeedingReview,1);
 equal((await rows('select count(*)::int n from crm_clients'))[0].n,7);equal((await rows('select count(*)::int n from crm_calls'))[0].n,0);
 equal((await rows("select count(*)::int n from crm_client_events where action='Agent directory imported'"))[0].n,6);
 const agent=(await rows("select * from crm_clients where customer_name='Existing Agent'"))[0];
 equal(agent.company_name,'Agency Alpha');equal(agent.agent_import_data.rows.length,2);equal(agent.agent_import_data.rows[1].values[0],2);
 equal((await rows("select count(*)::int n from crm_clients where phone_key=crm_phone_key('0775555555')"))[0].n,2);
 equal((await rows("select call_type from crm_clients where customer_name='Existing Client'"))[0].call_type,'direct');
 equal((await rows("select phone,agent_phone_needs_review from crm_clients where customer_name='Review Agent'"))[0],{phone:'77123456',agent_phone_needs_review:true});
 const repeated=await importAgentWorkbook(db,parsed,true);equal(repeated.newAgents,0);equal(repeated.existingAgentsMatched,0);equal(repeated.alreadyImported,6);
 equal((await rows("select count(*)::int n from crm_client_events where action='Agent directory imported'"))[0].n,6);
 const changed=structuredClone(parsed);changed.agents[0].source.rows[0].values[1]='Edited source';
 await rejects(()=>importAgentWorkbook(db,changed,true),/previously imported source record changed/);
 const broken=parseAgentWorkbook(workbook([[20,'Broken Agent','',777777777,'']]),'Failure.xlsx');broken.agents[0].name='';
 await rejects(()=>importAgentWorkbook(db,broken,true),/check constraint/);
 equal((await rows("select tgenabled from pg_trigger where tgrelid='crm_clients'::regclass and tgname='crm_clients_check_phone'"))[0].tgenabled,'O','Failed inserts restore the phone guard');
 equal((await rows('select count(*)::int n from crm_clients'))[0].n,7);
 await rejects(()=>rows("insert into crm_clients(customer_name,phone,created_by,created_by_name) values('Duplicate','0771234567',$1,'Admin')",[admin]),/already belongs/);
 await db.exec('set role authenticated;');
 const saved=(await rows("select crm_contact_mutate('record_call',$1,$2::jsonb) saved",[agent.id,JSON.stringify({call_type:'agent',called_at:'2026-12-29T00:00:00Z',call_status:'completed',direction:'incoming',call_notes:'Directory inquiry'})]))[0].saved;
 equal(saved.client_id,agent.id);equal((await rows('select call_type,notes from crm_calls where id=$1',[saved.id]))[0],{call_type:'agent',notes:'Directory inquiry'});
 for(const contact of await rows("select id from crm_clients where customer_name in ('Shared Name A','Shared Name B')")){
  const result=(await rows("select crm_contact_mutate('record_call',$1,$2::jsonb) saved",[contact.id,JSON.stringify({call_type:'agent',call_status:'completed',direction:'incoming'})]))[0].saved;
  equal(result.client_id,contact.id);
 }
 const manage=async(action,id=null,data={})=>(await rows('select crm_manage_agent($1,$2,$3::jsonb) id',[action,id,JSON.stringify(data)]))[0].id;
 const summary=async()=>(await rows('select crm_agent_directory_summary() data'))[0].data;
 const current=async(id)=>(await rows('select * from crm_clients where id=$1',[id]))[0];
 equal(await summary(),{total:6,active:6,archived:0,review:1});
 const newAgent=await manage('create',null,{name:'New Directory Agent',phone:'0770101010',company_name:'New Agency',phone_2:'0770101011'});
 equal((await current(newAgent)).call_type,'agent');equal((await current(newAgent)).created_by,admin);
 await rejects(()=>manage('create',null,{name:'Duplicate',phone:'0770101010'}),/already belongs/);
 await rejects(()=>manage('create',null,{name:'Bad Agent',phone:'abc'}),/valid phone/);
 await rejects(()=>manage('archive',newAgent),/Refresh/);
 const direct=(await rows("select id from crm_clients where call_type='direct'"))[0].id;
 await rejects(()=>manage('archive',direct,{expected_updated_at:new Date().toISOString()}),/Agent not found/);
 const needsReview=(await rows("select * from crm_clients where customer_name='Review Agent'"))[0];
 const sourceBefore=needsReview.agent_import_data;
 await manage('update',needsReview.id,{name:'Reviewed Agent',phone:'0773334444',phone_2:'0773334445',company_name:'Checked Agency',phone_verified:true,expected_updated_at:needsReview.updated_at});
 const reviewed=await current(needsReview.id);equal(reviewed.agent_phone_needs_review,false);equal(reviewed.company_name,'Checked Agency');equal(reviewed.phone_2,'0773334445');equal(reviewed.agent_import_data,sourceBefore);
 await rejects(()=>manage('update',needsReview.id,{name:'Stale Name',phone:'0773334444',expected_updated_at:needsReview.updated_at}),/changed/);
 const linked=(await rows("select crm_contact_mutate('convert_call',$1,'{\"title\":\"Existing work\"}') data",[saved.id]))[0].data.case_id;
 const beforeAgent=await current(agent.id);
 await manage('update',agent.id,{name:'Updated Existing Agent',phone:beforeAgent.phone,company_name:'Updated Agency',phone_2:'',expected_updated_at:beforeAgent.updated_at});
 equal((await rows('select customer_name from crm_cases where id=$1',[linked]))[0].customer_name,'Updated Existing Agent');
 const updatedAgent=await current(agent.id);
 await manage('archive',agent.id,{expected_updated_at:updatedAgent.updated_at});
 equal(await summary(),{total:7,active:6,archived:1,review:0});
 equal((await rows("select count(*)::int n from crm_clients where id=$1 and call_type='agent' and agent_active",[agent.id]))[0].n,0,'Archived agents are excluded from the suggestion query');
 equal((await rows('select count(*)::int n from crm_cases where id=$1',[linked]))[0].n,1);equal((await rows('select count(*)::int n from crm_calls where id=$1',[saved.id]))[0].n,1);
 const archived=await current(agent.id);await manage('restore',agent.id,{expected_updated_at:archived.updated_at});equal((await current(agent.id)).agent_active,true);
 equal((await rows("select count(*)::int n from crm_client_events where client_id=$1 and action='Agent archived from directory'",[agent.id]))[0].n,1);
 await rows("select set_config('test.actor_id',$1,false)",[user]);equal((await rows('select * from crm_clients')).length,0);
 await rejects(()=>manage('create',null,{name:'Forbidden',phone:'0772222233'}),/Admin only/);await rejects(summary,/Admin only/);
 await rejects(()=>rows("insert into crm_clients(customer_name,phone,created_by,created_by_name) values('No access','0778888888',$1,'Staff')",[user]),/permission denied/);
 await db.exec('reset role;set role anon');await rejects(summary,/permission denied/);
 console.log(`CRM agent import and management passed: ${checks} checks, including import, validation, add/edit, source preservation, phone verification, archive/restore, history and permissions.`);
}catch(error){console.error(error.message);console.error(error.stack);process.exitCode=1;}finally{await db.close();}
