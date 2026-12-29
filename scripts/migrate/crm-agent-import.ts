import path from 'node:path';
import XLSX from 'xlsx';
import type pg from 'pg';

type SourceRow = { sheet: string; row: number; values: unknown[] };
export type ImportedAgent = {
  key: string; name: string; company: string; phone: string; phone2: string;
  phoneKey: string; needsReview: boolean; source: { file: string; rows: SourceRow[] };
};
export type AgentWorkbook = { agents: ImportedAgent[]; populatedRows: number; duplicateRows: number; restoredPhoneZeros: number; reviewRows: number[] };
const clean = (value: unknown) => String(value ?? '').trim().replace(/\s+/g,' ');
const identity = (value: string) => value.toLocaleLowerCase('en-US');
export function phoneKey(value: string): string {
  const digits=value.replace(/\D/g,'');
  return /^0\d{9}$/.test(digits)?'94'+digits.slice(1):digits.startsWith('00')?digits.slice(2):digits;
}
function phone(value: unknown, location: string): { value: string; restored: boolean; review: boolean } {
  if(value===null||value===undefined||value==='')return {value:'',restored:false,review:false};
  if(typeof value==='number'&&!Number.isSafeInteger(value))throw new Error(`${location}: phone must contain whole digits`);
  let text=clean(value);
  if(!/^[+\d ()-]+$/.test(text))throw new Error(`${location}: unsupported phone characters`);
  const digits=text.replace(/\D/g,'');
  const restored=/^[1-9]\d{8}$/.test(text);
  if(restored)text='0'+text;
  if(digits.length<7||text.length>40)throw new Error(`${location}: phone is outside CRM length limits`);
  return {value:text,restored,review:!/^94[1-9]\d{8}$/.test(phoneKey(text))};
}
export function parseAgentWorkbook(workbook: XLSX.WorkBook, fileName: string): AgentWorkbook {
  const file=path.basename(fileName),agents:ImportedAgent[]=[],identities=new Map<string,ImportedAgent>(),sourceKeys=new Set<string>();
  let populatedRows=0,duplicateRows=0,restoredPhoneZeros=0;const reviewRows:number[]=[];
  const headers=['No','Agent Name','Company','Contact Number 1','Contact Number 2'];
  for(const sheet of workbook.SheetNames){
    const rows=XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[sheet],{header:1,raw:true,defval:''});
    if(!rows.some(row=>row.some(value=>clean(value))))continue;
    if(headers.some((header,column)=>identity(clean(rows[0]?.[column]))!==identity(header)))throw new Error(`${sheet}: expected the five agent spreadsheet headers`);
    for(let i=1;i<rows.length;i++){
      const values=rows[i].slice(0,5),location=`${sheet} row ${i+1}`;
      if(!values.slice(1).some(value=>clean(value)))continue;
      const name=clean(values[1]),company=clean(values[2]);
      if(!name||name.length>200||company.length>500)throw new Error(`${location}: invalid name or company length`);
      const p1=phone(values[3],location),p2=phone(values[4],location);
      if(!p1.value&&!p2.value)throw new Error(`${location}: missing contact number`);
      populatedRows++;restoredPhoneZeros+=Number(p1.restored)+Number(p2.restored);
      if(p1.review||p2.review)reviewRows.push(i+1);
      const sourceKey=JSON.stringify([file,sheet,clean(values[0])||`row:${i+1}`]);
      if(sourceKeys.has(sourceKey))throw new Error(`${location}: duplicate spreadsheet record number`);
      sourceKeys.add(sourceKey);
      const primary=p1.value||p2.value,secondary=p1.value?p2.value:'';
      const fingerprint=JSON.stringify([identity(name),identity(company),phoneKey(primary),phoneKey(secondary)]);
      const sourceRow={sheet,row:i+1,values};
      const previous=identities.get(fingerprint);
      if(previous){previous.source.rows.push(sourceRow);duplicateRows++;continue;}
      const agent:ImportedAgent={key:sourceKey,name,company,phone:primary,phone2:secondary,phoneKey:phoneKey(primary),needsReview:p1.review||p2.review,source:{file,rows:[sourceRow]}};
      identities.set(fingerprint,agent);agents.push(agent);
    }
  }
  if(!agents.length)throw new Error('The workbook contains no agents');
  return {agents,populatedRows,duplicateRows,restoredPhoneZeros,reviewRows};
}

type Existing = {
 id:string;customer_name:string;phone_key:string;call_type:string;company_name:string;phone_2:string;
 agent_import_key:string|null;agent_import_data:ImportedAgent['source']|null;
};
/** Dry-run is read-only. Applying the historical backfill is atomic and idempotent.
 * Shared phones in this supplied directory represent separate historical identities.
 * Only the duplicate-phone trigger is suspended, under a table write lock and in
 * the same transaction as inserts. Every application permission/other trigger is
 * retained; rollback restores the trigger automatically on any failure.
 */
export async function importAgentWorkbook(db: Pick<pg.Client,'query'>, workbook:AgentWorkbook, apply=false, actorId?:string) {
  await db.query(apply?'begin':'begin read only');
  try{
    if(apply){await db.query("set local lock_timeout='10s'");await db.query('lock table public.crm_clients in share row exclusive mode');}
    const keys=workbook.agents.map(agent=>agent.key),phones=[...new Set(workbook.agents.map(agent=>agent.phoneKey))];
    const {rows:existing}=await db.query<Existing>(`select id,customer_name,phone_key,call_type,company_name,phone_2,agent_import_key,agent_import_data
      from public.crm_clients where agent_import_key=any($1::text[]) or phone_key=any($2::text[])`,[keys,phones]);
    const byKey=new Map(existing.filter(row=>row.agent_import_key).map(row=>[row.agent_import_key!,row]));
    const inserts:ImportedAgent[]=[],links:{agent:ImportedAgent;client:Existing}[]=[];let unchanged=0;
    for(const agent of workbook.agents){
      const imported=byKey.get(agent.key);
      if(imported){
        // JSONB key ordering differs from JS; compare the source data structurally.
        if(JSON.stringify(imported.agent_import_data?.rows)!==JSON.stringify(agent.source.rows)){
          const canonical=(value:unknown):string=>JSON.stringify(value,(_key,item)=>item&&typeof item==='object'&&!Array.isArray(item)?Object.fromEntries(Object.entries(item).sort(([a],[b])=>a.localeCompare(b))):item);
          if(canonical(imported.agent_import_data)!==canonical(agent.source))throw new Error('A previously imported source record changed. Review it before re-importing.');
        }
        unchanged++;continue;
      }
      const matches=existing.filter(row=>row.call_type==='agent'&&!row.agent_import_key&&row.phone_key===agent.phoneKey&&identity(clean(row.customer_name))===identity(agent.name)&&(!row.company_name||identity(row.company_name)===identity(agent.company))&&(!row.phone_2||phoneKey(row.phone_2)===phoneKey(agent.phone2)));
      if(matches.length===1&&!links.some(link=>link.client.id===matches[0].id))links.push({agent,client:matches[0]});
      else inserts.push(agent);
    }
    const summary={sourceRows:workbook.populatedRows,uniqueAgents:workbook.agents.length,exactDuplicateRows:workbook.duplicateRows,newAgents:inserts.length,existingAgentsMatched:links.length,alreadyImported:unchanged,sharedPhoneGroups:[...new Set(workbook.agents.map(a=>a.phoneKey))].filter(key=>workbook.agents.filter(a=>a.phoneKey===key).length>1).length,phonesNeedingReview:workbook.reviewRows.length,restoredPhoneZeros:workbook.restoredPhoneZeros};
    if(!apply){await db.query('rollback');return summary;}
    const {rows:actors}=await db.query<{id:string}>(`select id from public.profiles where role::text='Admin' and active and ($1::uuid is null or id=$1::uuid) order by id limit 1`,[actorId??null]);
    if(!actors[0])throw new Error('An active Admin profile is required to own the imported CRM records');
    const actor=actors[0].id;
    const {rows:triggers}=await db.query<{tgenabled:string}>(`select tgenabled from pg_trigger where tgrelid='public.crm_clients'::regclass and tgname='crm_clients_check_phone'`);
    if(triggers.length!==1||triggers[0].tgenabled!=='O')throw new Error('The CRM phone validation trigger must be enabled before importing');
    const changed:{id:string;agent_import_key:string}[]=[];
    for(const {agent,client} of links){
      const result=await db.query<{id:string;agent_import_key:string}>(`update public.crm_clients set company_name=case when company_name='' then $2 else company_name end,
        phone_2=case when phone_2='' then $3 else phone_2 end,agent_phone_needs_review=$4,agent_import_key=$5,agent_import_data=$6::jsonb,updated_at=clock_timestamp()
        where id=$1 returning id,agent_import_key`,[client.id,agent.company,agent.phone2,agent.needsReview,agent.key,JSON.stringify(agent.source)]);
      changed.push(...result.rows);
    }
    if(inserts.length){
      await db.query('alter table public.crm_clients disable trigger crm_clients_check_phone');
      const {rows}=await db.query<{id:string;agent_import_key:string}>(`insert into public.crm_clients(customer_name,phone,call_type,company_name,phone_2,agent_phone_needs_review,agent_import_key,agent_import_data,created_by,created_by_name)
        select name,phone,'agent',company,phone2,review,key,source,$2::uuid,'Agent database import'
        from jsonb_to_recordset($1::jsonb) as incoming(name text,phone text,company text,phone2 text,review boolean,key text,source jsonb)
        returning id,agent_import_key`,[JSON.stringify(inserts.map(a=>({name:a.name,phone:a.phone,company:a.company,phone2:a.phone2,review:a.needsReview,key:a.key,source:a.source}))),actor]);
      changed.push(...rows);
      await db.query('alter table public.crm_clients enable trigger crm_clients_check_phone');
    }
    if(changed.length)await db.query(`insert into public.crm_client_events(client_id,action,actor_name,note,details)
      select id,'Agent directory imported','System import','Imported from the supplied agent spreadsheet',jsonb_build_object('source_key',key,'source_file',$2::text)
      from jsonb_to_recordset($1::jsonb) as imported(id uuid,key text)`,[JSON.stringify(changed.map(row=>({id:row.id,key:row.agent_import_key}))),workbook.agents[0].source.file]);
    await db.query('commit');return summary;
  }catch(error){await db.query('rollback');throw error;}
}
