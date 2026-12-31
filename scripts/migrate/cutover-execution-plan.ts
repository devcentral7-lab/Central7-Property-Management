/** Build a target-only, source-authoritative execution plan from verified immutable inputs. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash,randomUUID } from 'node:crypto';
import XLSX from 'xlsx';
import { readSnapshot } from './cutover-snapshot.js';
import { cleanLegacyComplex,COMPLEX_ALIASES,tidyName } from './complexes.js';
import { eventProjection,legacyTimestamp,mapProperty,uniqueIndex } from './cutover-plan.js';
import { planRetainedStaff,readAuthorityPolicy } from './cutover-authority.js';
import { compareFinance } from './cutover-finance.js';
import { parseSheet } from './import-invoices.js';
import { fingerprint,writePrivateJson,newRunDirectory,entryPoint,safeError,type Row } from './cutover-safety.js';

export function migrationUuid(key:string){const hex=createHash('sha256').update('central7-legacy-cutover:'+key).digest('hex');return `${hex.slice(0,8)}-${hex.slice(8,12)}-5${hex.slice(13,16)}-a${hex.slice(17,20)}-${hex.slice(20,32)}`;}
const s=(v:unknown)=>String(v??'').trim(),key=(v:unknown)=>tidyName(v).toLowerCase();
const platforms=(v:unknown)=>Array.isArray(v)?v.map(String):s(v).split(',').map(s).filter(Boolean);
const money=(v:unknown)=>Math.round(Number(v)*100)/100;

export function buildExecutionPlan(snapshotDir:string,workbook:string){
  const snapshot=readSnapshot(snapshotDir),policy=readAuthorityPolicy('config/migration-authority.json');
  const financeComparison=compareFinance(snapshot.target,workbook);
  if(!financeComparison.available||!financeComparison.verified_live_source)throw new Error('A verified live legacy finance export is required');
  const raw=snapshot.source.C7_Pulse_DB_Dev??[];
  const src=uniqueIndex(raw,'Ref No',v=>s(v).toUpperCase());
  if(src.duplicates.size||!src.index.size)throw new Error('Empty or duplicate authoritative property identities');
  const originalTimes=new Map((snapshot.source._backup_timestamp_before_iso_fix_2026??[]).map(row=>[s(row['Ref No']).toUpperCase(),s(row.original_timestamp)]));
  const targetProps=new Map((snapshot.target['public.properties']??[]).map(row=>[s(row.ref_no),row]));
  const staff=planRetainedStaff(snapshot.source.User??[],snapshot.target['public.profiles']??[],policy.staff_aliases);
  const profileId=(name:unknown)=>staff.find(row=>key(row.legacy_name)===key(name))?.target_id??(snapshot.target['public.profiles']??[]).find(row=>key(row.display_name)===key(name))?.id??null;
  const staffIds=new Set((snapshot.target['public.profiles']??[]).filter(row=>row.active&&['Admin','User'].includes(s(row.role))).map(row=>row.id));
  const cx=uniqueIndex(snapshot.source['Apartment Complexes']??[],'Name',key);
  if(!cx.index.size||cx.duplicates.size)throw new Error('Empty or duplicate legacy complex directory');
  const targetCx=uniqueIndex(snapshot.target['public.apartment_complexes']??[],'name',key);
  const complexes:Row[]=[...cx.index.values()].map(row=>{
    const {created_at:_created,...mapped}=cleanLegacyComplex(row);
    return {...mapped,id:targetCx.index.get(key(mapped.name))?.id??migrationUuid('complex:'+key(mapped.name)),developer:tidyName(row.Developer)||null};
  });
  const complexByName=new Map(complexes.map(row=>[key(row.name),row]));
  const properties:Row[]=[],conversions:Row[]=[],collisionRefs:string[]=[],retiredIds:string[]=[];
  const sequences=new Set<number>();
  for(const [ref,original] of src.index){
    const normalized={...original};
    // Only parse explicit units. Uninterpretable values remain verbatim in legacy_raw and notes.
    for(const column of ['Price per Perch','Price per sqft']){
      const value=s(normalized[column]);
      if(/^(?:Rs\.?\s*)?[\d,]+(?:\.\d+)?\s*\/?-?$/i.test(value))normalized[column]=value.replace(/^Rs\.?\s*/i,'').replace(/\/?-$/,'');
    }
    const area=/^([\d,.]+)\s*(?:sq(?:uare)?\s*(?:ft|feet|feets)?|sqft)$/i.exec(s(normalized['Built up Area']));
    if(area)normalized['Built up Area']=area[1];
    const notes:Parameters<typeof mapProperty>[2]=[];
    const clean=mapProperty(normalized,originalTimes,notes);if(!clean)throw new Error(`Invalid authoritative identity ${ref}`);
    clean.opportunity_type=s(original['Opportunity Type']);
    if(!['Sell','Rent Out','Buy','Rent Wanted'].includes(s(clean.opportunity_type)))throw new Error(`Unsupported legacy opportunity type ${ref}`);
    if(!clean.created_at)throw new Error(`Missing source timestamp ${ref}`);
    if(sequences.has(Number(clean.ref_seq)))throw new Error(`Duplicate numeric reference ${ref}`);sequences.add(Number(clean.ref_seq));
    const current=targetProps.get(ref);
    const identityFields=['contact_name','contact_phone_1','created_at','property_type','opportunity_type'];
    const differ=identityFields.filter(field=>field==='created_at'?legacyTimestamp(current?.[field])!==legacyTimestamp(clean[field]):s(current?.[field])!==s(clean[field]));
    const collision=Boolean(current?.created_by&&differ.length>=3);
    if(collision){collisionRefs.push(ref);retiredIds.push(s(current!.id));}
    const label=s(original['Apartment Complex']);
    const alias=Object.entries(COMPLEX_ALIASES).find(([from])=>key(from)===key(label))?.[1]??label;
    const attrs={...(!collision?(current?.type_attributes??{}) as Row:{})};
    for(const legacyKey of ['suitable_for','built_up_area','apartment_complex_name','agent_ref_no'])delete attrs[legacyKey];
    Object.assign(attrs,(clean.type_attributes??{}) as Row);
    // Quantities with no reliable typed representation are not fabricated; keep original source.
    const meaningful=notes.filter(note=>!note.reason.includes('Opportunity Type'));
    for(const note of meaningful)conversions.push({ref_no:ref,reason:note.reason,policy:'Preserve full source in legacy_raw and private migration source archive; unsupported typed values remain null.'});
    const unknownText=[];
    if(s(original['Price Total']).includes('#'))unknownText.push(`Legacy Price Total: ${s(original['Price Total'])} (source did not contain a numeric value)`);
    if(s(original.Furnished)&&!['Not Furnished','Partly Furnished','Fully Furnished','Fully Furnishesd'].includes(s(original.Furnished)))unknownText.push(`Legacy furnished/details: ${s(original.Furnished)}`);
    const property={...clean,id:!current||collision?migrationUuid('property:'+ref):current.id,created_by:profileId(original.User),
      apartment_complex_id:complexByName.get(key(alias))?.id??null,type_attributes:attrs,
      comments:[clean.comments,...unknownText].filter(Boolean).join('\n')||null,
      legacy_raw:original,contact_agent_id:null,assigned_user_id:null,assignment_version:0,assigned_at:null,assigned_by:null};
    properties.push(property);
  }
  for(const row of targetProps.values())if(!src.index.has(s(row.ref_no)))retiredIds.push(s(row.id));
  const propByRef=new Map(properties.map(row=>[s(row.ref_no),row]));
  const sourceQueue=uniqueIndex(snapshot.source['Social Media Queue']??[],'Ref No',v=>s(v).toUpperCase());
  if(sourceQueue.duplicates.size)throw new Error('Duplicate source social queue references');
  const events:Row[]=[],eventRaw:Row[]=[];const seenEvents=new Set<string>();
  const requestActions=new Set(['Publish','New Ad Published','Republish','Data Change','Drop','Lost','Hold','Closed','Obsolete','Do Not Publish']);
  for(const table of ['Status Update','Status Update Archive'])for(const original of snapshot.source[table]??[]){
    const mapped=eventProjection(original,true),hash=fingerprint(mapped);if(seenEvents.has(hash))continue;seenEvents.add(hash);
    if(!mapped.occurred_at||!mapped.action)throw new Error('A source event has no valid timestamp/action');
    const queue=sourceQueue.index.get(s(mapped.ref_no)),approved=legacyTimestamp(queue?.['Approved Date']);
    const handled=Boolean(requestActions.has(s(mapped.action))&&approved&&s(mapped.occurred_at)<=approved);
    const event={...mapped,id:migrationUuid('event:'+hash),property_id:propByRef.get(s(mapped.ref_no))?.id??null,actor_id:profileId(mapped.actor_name),
      resolved_at:handled?approved:null,resolved_by:handled?s(queue?.['Approved By'])||'Legacy system':null,
      resolution_note:handled?'Legacy request handled before recorded social queue approval':null};
    events.push(event);eventRaw.push({source_table:table,source_hash:fingerprint(original),data:original});
  }
  events.sort((a,b)=>s(a.occurred_at).localeCompare(s(b.occurred_at))||s(a.id).localeCompare(s(b.id)));
  const eventsByRef=new Map<string,Row[]>();for(const event of events)eventsByRef.set(s(event.ref_no),[...(eventsByRef.get(s(event.ref_no))??[]),event]);
  const queues:Row[]=[],completions:Row[]=[];
  for(const [ref,original] of sourceQueue.index){
    const prop=propByRef.get(ref);if(!prop)throw new Error(`Queue reference not present in source properties: ${ref}`);
    const approved=legacyTimestamp(original['Approved Date']),completed=legacyTimestamp(original['Completed Date']);
    if(!approved||s(original['Completed Date'])&&!completed)throw new Error(`Invalid queue timestamps ${ref}`);
    const requested=platforms(original['Requested Platforms']);
    if(requested.some(platform=>!['Ikman','LPW','Facebook','Instagram','Website'].includes(platform)))throw new Error(`Unsupported platform ${ref}`);
    const dates:Row={};for(const platform of ['Ikman','LPW','Facebook','Instagram','Website'])if(s(original[`${platform} Date`])){
      const at=legacyTimestamp(original[`${platform} Date`]);if(!at)throw new Error(`Invalid ${platform} date ${ref}`);
      const actors=(eventsByRef.get(ref)??[]).filter(event=>event.action===`Published on ${platform}`&&Math.abs(Date.parse(s(event.occurred_at))-Date.parse(at))<1000);
      dates[platform]={at,by:actors.length===1?actors[0].actor_name:null};
    }
    const action=s(original['Approved Action']);if(!action)throw new Error(`Missing queue action ${ref}`);
    const sourceEvent=(eventsByRef.get(ref)??[]).filter(event=>event.action===action&&s(event.occurred_at)<=approved).at(-1);
    const row={id:migrationUuid('queue:'+fingerprint(original)),ref_no:ref,property_id:prop.id,approved_action:action,approved_by:s(original['Approved By'])||null,
      approved_at:approved,requested_platforms:requested,platform_dates:dates,comment:s(original.Comment)||null,source_request_id:sourceEvent?.id??null,
      created_at:approved,updated_at:approved,completed_at:null,completed_by:null};
    if(completed){
      completions.push({source_kind:'social',source_id:row.id,ref_no:ref,action,approved_by:row.approved_by,approved_at:approved,completed_at:completed,
        platforms:requested,platform_dates:dates,comment:row.comment,completed_by:null,property_summary:{property_type:prop.property_type,opportunity_type:prop.opportunity_type,city:prop.city,status:prop.status}});
    }else{if(!requested.length)throw new Error(`Pending queue lacks platform requirements ${ref}`);queues.push(row);}
  }
  // Follow the old system's rule: requests newer than its latest queue approval are unhandled.
  const pendingRequests=new Map<string,Row>();
  for(const event of events)if(['Publish','Republish','New Ad Published','Data Change'].includes(s(event.action))&&!event.resolved_at&&propByRef.has(s(event.ref_no)))pendingRequests.set(s(event.ref_no),event);
  for(const [ref,event] of pendingRequests){
    if(event.action==='Data Change')continue;
    const requested=platforms(event.requested_platforms);
    if(!requested.length){conversions.push({ref_no:ref,reason:'Unapproved legacy request has no recorded requested platforms',policy:'Keep pending request in My Requests; do not fabricate a platform selection.'});continue;}
    const index=queues.findIndex(row=>row.ref_no===ref);if(index>=0)queues.splice(index,1);
    queues.push({id:migrationUuid('pending:'+s(event.id)),ref_no:ref,property_id:propByRef.get(ref)!.id,approved_action:event.action,approved_by:null,approved_at:null,
      requested_platforms:requested,platform_dates:{},comment:event.comment,source_request_id:event.id,created_at:event.occurred_at,updated_at:event.occurred_at,completed_at:null,completed_by:null});
  }
  const tasks:Row[]=[];
  for(const event of events)if(requestActions.has(s(event.action))&&event.actor_id&&staffIds.has(event.actor_id)){
    const queue=queues.find(row=>row.ref_no===event.ref_no&&row.source_request_id===event.id);
    const unhandled=pendingRequests.get(s(event.ref_no))?.id===event.id&&!event.resolved_at;
    const historicalCompleted=event.resolved_at&&!queue;
    const status=queue?(queue.approved_at?'in_progress':'pending'):unhandled?'pending':historicalCompleted?'completed':'superseded';
    tasks.push({id:migrationUuid('task:'+s(event.id)),request_event_id:event.id,requester_id:event.actor_id,property_id:event.property_id,ref_no:event.ref_no,request_action:event.action,
      request_notes:event.comment,status,status_note:queue?'Imported current legacy workflow':unhandled?'Unhandled request from legacy':'Historical legacy request',
      queue_id:queue?.id??null,queue_request_id:queue?.source_request_id??null,platforms:queue?.requested_platforms??event.requested_platforms,
      platforms_done:queue?Object.keys(queue.platform_dates as Row):[],created_at:event.occurred_at,updated_at:queue?.updated_at??event.resolved_at??event.occurred_at,
      completed_at:status==='completed'?event.resolved_at:null,started_at:queue?.approved_at??null,started_by_name:queue?.approved_by??null,updated_by_name:event.resolved_by});
  }
  const wb=XLSX.readFile(workbook,{raw:true}),invoices:Row[]=[],targets:Row[]=[];
  for(const name of wb.SheetNames.filter(name=>/^20\d{2}$/.test(name))){const parsed=parseSheet(name,wb.Sheets[name]);invoices.push(...parsed.invoices as unknown as Row[]);targets.push(...parsed.targets as Row[]);}
  if(uniqueIndex(invoices,'invoice_no').duplicates.size||!invoices.length)throw new Error('Invalid finance identity set');
  const legacyTargets:Record<string,Record<string,number>>={2026:{Theeban:16000000,Chaminda:16000000,Jeyandran:16000000},2025:{Theeban:16000000,Chaminda:16000000,Jeyandran:16000000},2024:{Theeban:12000000,Chaminda:12000000,Jeyandran:12000000},2023:{Theeban:12000000,Chaminda:12000000,Jeyandran:12000000},2022:{Theeban:9600000,Chaminda:9600000,Jeyandran:1200000}};
  for(const [year,agents] of Object.entries(legacyTargets))for(const [agent,target] of Object.entries(agents))if(!targets.some(row=>row.year===Number(year)&&row.agent===agent))targets.push({year:Number(year),agent,target});
  const financeRaw=[];
  for(const name of wb.SheetNames)financeRaw.push({source_table:`INVOICE Tracker/${name}`,data:XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name],{header:1,defval:null,raw:true})});
  const partnerIndex=uniqueIndex(snapshot.source.Agents??[],'Username',key);
  if(partnerIndex.duplicates.size)throw new Error('Ambiguous legacy partner usernames');
  const partnerTargets=uniqueIndex(snapshot.target['public.users']??[],'username',key);
  const partners:Row[]=[...partnerIndex.index.values()].map(row=>{
    const username=s(row.Username),status=s(row.Status);
    if(!['Pending','Approved','Rejected'].includes(status))throw new Error('Unsupported legacy partner approval status');
    return {id:partnerTargets.index.get(key(username))?.id??migrationUuid('partner:'+key(username)),username,company_name:s(row['Company Name'])||null,
      contact_person:s(row['Contact Person'])||null,contact_number:s(row['Contact Number'])||null,email:s(row.Email)||null,address:s(row['Registered Address'])||null,
      status,active:['true','yes','1'].includes(s(row.Active).toLowerCase()),approved_by:profileId(row['Approved By']),approved_at:legacyTimestamp(row['Approved At'])};
  });
  const cities=[...new Set([...(Array.isArray((snapshot.target['public.app_settings']??[]).find(row=>row.key==='cities')?.value)?(snapshot.target['public.app_settings']??[]).find(row=>row.key==='cities')!.value as string[]:[]),...(snapshot.source.City??[]).map(row=>tidyName(row['Name of the City']))].filter(Boolean))].sort();
  const plan={format:1,run_id:randomUUID(),created_at:new Date().toISOString(),source_project:snapshot.manifest.source_project,target_project:snapshot.manifest.target_project,
    snapshot_directory:snapshot.root,snapshot_manifest_sha256:fingerprint(snapshot.manifest),workbook:path.resolve(workbook),finance_fingerprint:financeComparison.source_fingerprint,
    authority_sha256:fingerprint(policy),properties,complexes,events,queues,completions,tasks,invoices,targets,collision_refs:collisionRefs,retired_property_ids:retiredIds,
    conversions,partners,cities,source_hashes:Object.fromEntries(Object.entries(snapshot.manifest.source).map(([table,meta])=>[table,meta.sha256])),source_events:eventRaw,finance_raw:financeRaw,
    summary:{properties:properties.length,complexes:complexes.length,events:events.length,approved_pending:queues.filter(row=>row.approved_at).length,pending_approval:queues.filter(row=>!row.approved_at).length,
      data_change_pending:events.filter(row=>row.action==='Data Change'&&!row.resolved_at).length,completed_queue_history:completions.length,staff_tasks:tasks.length,invoices:invoices.length,
      invoice_amount:money(invoices.reduce((sum,row)=>sum+Number(row.amount),0)),received:money(invoices.reduce((sum,row)=>sum+Number((row.payment as Row|null)?.amount??0),0)),collisions:collisionRefs.length,conversion_notes:conversions.length,partner_records:partners.length}};
  return plan;
}
export type ExecutionPlan=ReturnType<typeof buildExecutionPlan>;
export function saveExecutionPlan(snapshot:string,workbook:string){const plan=buildExecutionPlan(snapshot,workbook),run=newRunDirectory('cutover-execution'),hash=fingerprint(plan);writePrivateJson(path.join(run,'plan.json'),plan);writePrivateJson(path.join(run,'manifest.json'),{plan_sha256:hash,created_at:plan.created_at,summary:plan.summary});console.log(JSON.stringify({run,plan_sha256:hash,summary:plan.summary},null,2));return run;}
if(entryPoint(import.meta.url)){const snapshot=process.argv.find(arg=>arg.startsWith('--snapshot='))?.slice(11),workbook=process.argv.find(arg=>arg.startsWith('--workbook='))?.slice(11);try{if(!snapshot||!workbook)throw new Error('Both --snapshot= and --workbook= are required');saveExecutionPlan(snapshot,workbook);}catch(error){console.error(safeError(error));process.exitCode=1;}}
