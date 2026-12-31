/** Apply the user's business decisions to an offline report. Never execute a migration. */
import fs from 'node:fs';
import { queueDecision, queueProjection, type buildComparison, type ComparisonInput } from './cutover-plan.js';
import { fingerprint, type Row } from './cutover-safety.js';

export type AuthorityPolicy = {
  version:1; decision_source:string; properties:'legacy'; property_collisions:'legacy';
  apartment_complexes:'legacy-only'; finance:'legacy'; staff:'target'; staff_aliases?:Record<string,string>; database_writes_authorized:false;
};
export function readAuthorityPolicy(file:string):AuthorityPolicy {
  const value=JSON.parse(fs.readFileSync(file,'utf8')) as AuthorityPolicy;
  if(value.version!==1||!value.decision_source||value.properties!=='legacy'||value.property_collisions!=='legacy'||value.apartment_complexes!=='legacy-only'||value.finance!=='legacy'||value.staff!=='target'||value.database_writes_authorized!==false)throw new Error('Unsupported migration authority policy. A policy cannot enable database writes.');
  if(value.staff_aliases&&(typeof value.staff_aliases!=='object'||Array.isArray(value.staff_aliases)||Object.values(value.staff_aliases).some(name=>typeof name!=='string'||!name.trim())))throw new Error('Invalid explicit staff aliases');
  return value;
}
type Comparison=ReturnType<typeof buildComparison>;
const nameKey=(value:unknown)=>String(value??'').trim().replace(/\s+/g,' ').toLowerCase();
const phoneKey=(value:unknown)=>{
  let digits=String(value??'').replace(/\D/g,'');
  if(digits.startsWith('00'))digits=digits.slice(2);
  if(/^0\d{9}$/.test(digits))digits='94'+digits.slice(1);
  return digits.length>=9?digits:'';
};

export function planRetainedStaff(source:Row[],profiles:Row[],aliases:Record<string,string>={}) {
  return source.map(row=>{
    const alias=Object.entries(aliases).find(([from])=>nameKey(from)===nameKey(row.Name))?.[1];
    if(alias){const matches=profiles.filter(profile=>nameKey(profile.display_name)===nameKey(alias));
      if(matches.length!==1)throw new Error('A user-confirmed staff alias does not identify exactly one existing account');
      return {legacy_name:row.Name,target_id:matches[0].id,target_name:matches[0].display_name,method:'explicit user-confirmed alias',decision:'link existing staff; keep account unchanged',allow_new_task_assignment:Boolean(matches[0].active!==false&&['Admin','User'].includes(String(matches[0].role)))};}
    const byName=profiles.filter(profile=>nameKey(profile.display_name)===nameKey(row.Name));
    const phone=phoneKey(row['Mobile Number']);
    const byPhone=phone?profiles.filter(profile=>phoneKey(profile.mobile_number)===phone):[];
    const matches=byName.length?byName:byPhone;
    const match=matches.length===1?matches[0]:undefined;
    return {legacy_name:row.Name,target_id:match?.id??null,target_name:match?.display_name??null,
      method:byName.length?'exact name':byPhone.length?'unique normalized phone':'no verified identity match',
      decision:match?'link existing staff; keep account unchanged':matches.length?'review ambiguous identity; keep accounts unchanged':'retain legacy attribution as text; do not create account',
      allow_new_task_assignment:Boolean(match&&match.active!==false&&['Admin','User'].includes(String(match.role)))};
  });
}

export function applyAuthorityPolicy(original:Comparison,input:ComparisonInput,policy:AuthorityPolicy) {
  const comparison=structuredClone(original);
  const collisionRefs=new Set(comparison.properties.filter(row=>row.classification==='blocked: possible reference collision').map(row=>String(row.ref_no)));
  const staffMapping=planRetainedStaff(input.source.User??[],input.target['public.profiles']??[],policy.staff_aliases);
  const sourceQueues=new Map((input.source['Social Media Queue']??[]).map(row=>[String(row['Ref No']).trim().toUpperCase(),row]));
  const sourcePropertyRefs=new Set((input.source.C7_Pulse_DB_Dev??[]).map(row=>String(row['Ref No']).trim().toUpperCase()));
  for(const row of comparison.properties) {
    if(collisionRefs.has(String(row.ref_no)))row.classification='resolved: legacy replaces conflicting test listing';
    else if(row.classification==='shared: review differences')row.classification='resolved: use legacy property details';
    else if(row.classification==='target-only: preserve; no deletion')row.classification='planned: exclude target-only test listing after dependency archive';
    const staff=staffMapping.find(staff=>nameKey(staff.legacy_name)===nameKey(row.legacy_staff));
    row.staff_account_policy='retain current staff; no profile/Auth changes';
    row.desired_created_by=staff?.target_id??null;
    row.legacy_attribution_retained=true;
    if(collisionRefs.has(String(row.ref_no)))row.target_dependents='archive/quarantine test-linked records; do not attach them to the legacy listing';
  }
  for(const row of comparison.complexes) {
    if(String(row.classification).startsWith('target-only:'))row.classification='planned: exclude non-legacy complex; resolve links from legacy';
    else if(row.classification==='shared: review differences')row.classification='resolved: use legacy complex details';
  }
  for(const diff of comparison.differences) {
    if(['properties','property attributes','complexes'].includes(diff.area))diff.classification='resolved by user: legacy authoritative';
    if(diff.area==='complex links')diff.classification='resolved by user: use legacy directory entry or null; retain raw legacy label';
    if(diff.area==='staff')diff.classification='resolved by user: retain current staff values';
    if(diff.area==='social queue')diff.classification='legacy evidence authoritative; validate typed workflow before import';
  }
  for(const row of comparison.queues){
    const source=sourceQueues.get(String(row.ref_no));
    if(!source){row.classification='planned: archive target-only test queue; no legacy task';continue;}
    if(String(row.classification).startsWith('blocked: duplicate queue'))continue;
    if(!sourcePropertyRefs.has(String(row.ref_no))){row.classification='history only: legacy queue reference absent from authoritative properties';continue;}
    const projection=queueProjection(source,true),validation=queueDecision(projection);
    if(projection.invalid_dates){row.classification=validation;continue;}
    if(projection.completed_at)row.classification='resolved: legacy completed record goes to history only';
    else if(validation==='candidate: missing pending task')row.classification='resolved: use legacy pending task and progress evidence';
    else {row.classification=validation;continue;}
    if(collisionRefs.has(String(row.ref_no)))row.test_dependency_policy='quarantine target-linked test data before associating legacy work';
  }
  for(const row of comparison.history)if(collisionRefs.has(String(row.ref_no))) {
    row.classification='resolved: legacy history only; do not merge conflicting test history';
  }else if(row.classification==='review: existing event metadata differs')row.classification='resolved: retain legacy event metadata in history archive';
  comparison.issues=comparison.issues.map(issue=>{
    if(issue.area==='properties'&&collisionRefs.has(issue.key)&&issue.reason.startsWith('Same reference but'))return {...issue,severity:'info' as const,reason:'Resolved by user: legacy listing wins. Archive/quarantine target test listing and dependencies before any future replacement.'};
    if(issue.area==='staff mapping')return {...issue,severity:'info' as const,reason:'Retain current staff accounts. Link verified existing identity or retain historical legacy name without creating a login.'};
    if(issue.area==='complex links')return {...issue,severity:'info' as const,reason:'Only authoritative legacy directory entries may be linked. Preserve raw legacy label; no invented complex/tower.'};
    return issue;
  });
  for(const account of comparison.accounts)if(account.kind==='staff')account.classification='resolved: retain current staff accounts; no legacy account import';
  for(const table of comparison.protectedTables)if(String(table.table).startsWith('finance.'))table.policy='legacy finance authoritative; final live source required before planning any business-data replacement; keep storage configuration';
  comparison.baseline='User explicitly chose legacy as business source of truth; no common baseline required to choose shared-field authority. Validation and write guards still apply.';
  const extraComplexes=new Set((original.complexes.filter(row=>String(row.classification).startsWith('target-only:'))).map(row=>nameKey(row.name)));
  const complexLinkPlan=comparison.properties.filter(row=>extraComplexes.has(nameKey(row.current_complex))).map(row=>({
    ref_no:row.ref_no,current_complex:row.current_complex,legacy_label:row.legacy_complex,
    desired_complex_name:['not specified','unresolved legacy complex/tower'].includes(String(row.desired_complex))?null:row.desired_complex,
    decision:'Use authoritative legacy directory entry or null; preserve raw legacy label. No extra complex retained.',
  }));
  const dependentRecords:Row[]=[];
  for(const property of input.target['public.properties']??[])if(collisionRefs.has(String(property.ref_no)))for(const [table,rows] of Object.entries(input.target)){
    if(table==='public.properties'||table==='public.profiles'||table==='public.users')continue;
    const related=rows.filter(row=>property.id!=null&&row.property_id===property.id||row.ref_no===property.ref_no||row.property_ref===property.ref_no);
    if(related.length)dependentRecords.push({ref_no:property.ref_no,table,records:related.length,policy:'Archive/review direct target test dependencies; do not attach them to the authoritative legacy identity. Indirect dependencies require executor-level checks.'});
  }
  return {comparison,staffMapping,complexLinkPlan,dependentRecords,collisionRefs:[...collisionRefs],authority:{...policy,policy_sha256:fingerprint(policy),can_apply:false}};
}
