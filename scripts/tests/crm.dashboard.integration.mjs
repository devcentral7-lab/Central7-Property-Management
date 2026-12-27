/** Real migrations: bounded dashboard summaries, Colombo dates, correct statuses and authorization. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
const {PGlite}=await import(process.argv[2]?pathToFileURL(process.argv[2]).href:'@electric-sql/pglite');
const db=new PGlite();let checks=0;
const admin='11111111-1111-4111-8111-111111111111',user='22222222-2222-4222-8222-222222222222',social='33333333-3333-4333-8333-333333333333';
const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
const equal=(a,b)=>{assert.deepEqual(a,b);checks++;};
const summary=async()=>(await rows('select crm_dashboard_summary() as data'))[0].data;
try{
 const fixture=await fs.readFile(new URL('./crm.integration.mjs',import.meta.url),'utf8');
 await db.exec(fixture.match(/await db\.exec\(`([\s\S]*?)`\);/)[1]);
 await rows("insert into profiles(id,display_name,role) values($1,'Admin','Admin'),($2,'User','User'),($3,'Social','Social Media Manager')",[admin,user,social]);
 for(const file of ['0064_admin_crm','0065_crm_contact_source','0066_crm_inquiry_status','0067_crm_inquiry_lost_status','0068_crm_inquiry_priority','0069_crm_calendar_calls','0070_crm_clients_and_calls','0071_crm_selected_property_options','0072_crm_audit_fixes','0083_crm_workspace_dashboard'])await db.exec(await fs.readFile(new URL('../../supabase/migrations/'+file+'.sql',import.meta.url),'utf8'));
 await rows("select set_config('test.actor_id',$1,false)",[admin]);
 let data=await summary();equal(data.clients,0);equal(data.inquiries,0);equal(data.callsToday,0);equal(data.appointments,[]);equal(data.visits,[]);
 const client=randomUUID();await rows("insert into crm_clients(id,customer_name,phone,created_by,created_by_name) values($1,'Example Client','0771234567',$2,'Admin')",[client,admin]);
 const ids=[];
 for(const [stage,status] of [['inquiry','Active'],['inquiry','On Hold'],['closed_won','Closed'],['closed_lost','Lost'],['call','Active'],...Array.from({length:6},()=>['inquiry','Active'])]){
  const id=randomUUID();ids.push(id);
  await rows("insert into crm_cases(id,client_id,customer_name,phone,stage,inquiry_status,closed_at,created_by,created_by_name,title) values($1,$2,'Example Client','0771234567',$3,$4,$5,$6,'Admin','Test inquiry')",[id,client,stage,status,stage.startsWith('closed_')?'2026-12-23T00:00:00Z':null,admin]);
 }
 const today="(date_trunc('day',now() at time zone 'Asia/Colombo') at time zone 'Asia/Colombo')";
 for(const [status,time] of [['completed',today+"+interval '1 hour'"],['scheduled',today+"+interval '2 hours'"],['cancelled',today+"+interval '3 hours'"],['completed',today+"-interval '1 second'"],['scheduled',today+"+interval '1 day'"]]){
  await rows(`insert into crm_calls(client_id,case_id,called_at,status,completed_at,actor_name) values($1,$2,${time},$3,${status==='completed'?time:'null'},'Admin')`,[client,ids[0],status]);
 }
 const option=randomUUID();await rows("insert into crm_options(id,case_id,kind,label) values($1,$2,'outside','Partner property')",[option,ids[0]]);
 for(let i=0;i<7;i++)await rows("insert into crm_appointments(case_id,option_id,scheduled_at,status,actor_name) values($1,$2,now()+($3||' hours')::interval,'scheduled','Admin')",[ids[0],option,i+1]);
 await rows("insert into crm_appointments(case_id,option_id,scheduled_at,status,actor_name) values($1,$2,now()-interval '1 hour','scheduled','Admin'),($1,$2,now()+interval '1 hour','cancelled','Admin')",[ids[0],option]);
 for(let i=0;i<6;i++)await rows("insert into crm_appointments(case_id,option_id,scheduled_at,status,completed_at,actor_name) values($1,$2,now()-($3||' hours')::interval,'completed',now()-($3||' hours')::interval,'Admin')",[ids[0],option,i+1]);
 data=await summary();equal(data.clients,1);equal(data.inquiries,10);equal(data.active,7);equal(data.onHold,1);equal(data.closed,1);equal(data.lost,1);equal(data.won,1);
 equal(data.callsToday,2);equal(data.upcomingCount,7);equal(data.appointments.length,5);equal(data.visits.length,5);equal(data.recentInquiries.length,5);
 equal(data.appointments.every(item=>item.label==='Partner property'&&item.customer_name==='Example Client'),true);
 equal(JSON.stringify(data).includes('0771234567'),false,'Dashboard does not download full client records or phone numbers');
 await db.exec('set role authenticated');
 for(const id of [user,social]){await rows("select set_config('test.actor_id',$1,false)",[id]);await assert.rejects(summary,/Only Admin/);checks++;}
 await rows("select set_config('test.actor_id',$1,false)",[admin]);equal((await summary()).clients,1);
 await db.exec('reset role;set role anon');await assert.rejects(summary,/permission denied/);checks++;
 console.log(`CRM dashboard database passed: ${checks} checks.`);
}catch(error){console.error(error.message);process.exitCode=1;}finally{await db.close();}
