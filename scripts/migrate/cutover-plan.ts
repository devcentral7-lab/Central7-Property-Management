/** Pure comparison functions. No database clients, writes, or execution of a migration plan. */
import { cleanProperty } from './clean.js';
import { cleanLegacyComplex, COMPLEX_ALIASES, COMPLEX_PLACEHOLDERS, tidyName } from './complexes.js';
import { CONTACT_TYPES, FURNISHED_LIST, OPPORTUNITY_TYPES, PROPERTY_TYPES, STATUS_LIST } from './constants.js';
import { canonical, fingerprint, type Row } from './cutover-safety.js';

export type Difference = { area: string; key: string; field: string; legacy: unknown; current: unknown; classification: string; baseline_legacy?: unknown; baseline_current?: unknown };
export type Issue = { severity: 'blocker' | 'review' | 'info'; area: string; key: string; reason: string };
export type ComparisonInput = { source: Record<string, Row[]>; target: Record<string, Row[]> };
const text = (v: unknown) => String(v ?? '').trim();
const nameKey = (v: unknown) => tidyName(v).toLowerCase();
const ref = (v: unknown) => text(v).toUpperCase();
const NUMERIC = new Set(['ref_seq','land_size_perch','floor_area_sqft','bedrooms','bathrooms','number_of_floors','parking_spaces','age_years','price_per_perch','price_per_sqft','price_total','budget','built_year','amount','c7_booking','built_up_area']);
const EMPTY = (v: unknown) => v === null || v === undefined || v === '';

/** Never let Date.parse roll 31 February into March, or interpret bare times in the host timezone. */
export function legacyTimestamp(value: unknown): string | null {
  const raw = text(value); if (!raw) return null;
  const sheet = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(raw);
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?(Z|[+-]\d{2}(?::?\d{2})?)?)?$/.exec(raw);
  if (!sheet && !iso) return null;
  const y = Number(sheet?.[3] ?? iso?.[1]), m = Number(sheet?.[1] ?? iso?.[2]), d = Number(sheet?.[2] ?? iso?.[3]);
  const h = Number(sheet?.[4] ?? iso?.[4] ?? 0), min = Number(sheet?.[5] ?? iso?.[5] ?? 0), sec = Number(sheet?.[6] ?? iso?.[6] ?? 0);
  const check = new Date(Date.UTC(y,m-1,d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m-1 || check.getUTCDate() !== d || h > 23 || min > 59 || sec > 59) return null;
  const zone = iso?.[8] ?? '+05:30';
  const normalizedZone = /^[+-]\d{2}$/.test(zone) ? zone+':00' : zone;
  const normalized = `${y}-${String(m).padStart(2,'0')}-${String(d).padStart(2,'0')}T${String(h).padStart(2,'0')}:${String(min).padStart(2,'0')}:${String(sec).padStart(2,'0')}${iso?.[7] ?? ''}${normalizedZone}`;
  const at = Date.parse(normalized); return Number.isFinite(at) ? new Date(at).toISOString() : null;
}

export function equivalent(a: unknown, b: unknown, field = ''): boolean {
  if (EMPTY(a) && EMPTY(b)) return true;
  if (field.endsWith('_at')) return !EMPTY(a) && !EMPTY(b) && legacyTimestamp(a) !== null && legacyTimestamp(a) === legacyTimestamp(b);
  if (NUMERIC.has(field) && !EMPTY(a) && !EMPTY(b)) return Number.isFinite(Number(a)) && Number(a) === Number(b);
  if (field === 'amenities' || field === 'requested_platforms') {
    const set = (v: unknown) => Array.isArray(v) ? [...new Set(v.map(text))].sort() : v;
    return canonical(set(a)) === canonical(set(b));
  }
  return canonical(a) === canonical(b);
}

export function classifyField(source: unknown, target: unknown, field: string, baseline?: { source: unknown; target: unknown }): string {
  if (equivalent(source,target,field)) return 'equal';
  if (!baseline) return 'review: no verified common baseline';
  const sChanged = !equivalent(source,baseline.source,field), tChanged = !equivalent(target,baseline.target,field);
  if (!sChanged && tChanged) return 'preserve: new-system edit';
  if (!equivalent(baseline.source,baseline.target,field)) return 'review: baseline already differed';
  if (sChanged && !tChanged) return 'candidate: legacy-only change';
  if (sChanged && tChanged) return 'conflict: both systems changed';
  return 'review: unresolved existing difference';
}

export function uniqueIndex(rows: Row[], column: string, key = text) {
  const index = new Map<string, Row>(), duplicates = new Set<string>();
  for (const row of rows) { const k = key(row[column]); if (!k) continue; if (index.has(k)) duplicates.add(k); else index.set(k,row); }
  return {index,duplicates};
}

const NUMERIC_COLUMNS = ['land Size (perch)','land Size (perch)_1','Size of Land (Perch)','Floor Area (sqft)','Floor Area (sqft)_1','Built up Area','Bed Rooms','Number of Rooms','Bath Rooms','Number of Bath Rooms','No of Floors','Parking Space (No of vehicles)','Dedicated Parking Slots','Age of the House','Price per Perch','Price per sqft','Price Total','Budget'];
export function mapProperty(raw: Row, originals: Map<string,string>, issues: Issue[]): Row | null {
  const key = ref(raw['Ref No']);
  const add = (reason: string) => issues.push({severity:'review',area:'properties',key,reason});
  // Explicit, documented legacy display values; never strip arbitrary text from numbers.
  const normalized={...raw};
  if(text(raw.Furnished)==='Fully Furnishesd') normalized.Furnished='Fully Furnished';
  for(const column of ['Dedicated Parking Slots','Parking Space (No of vehicles)']) {
    const value=text(raw[column]), match=/^(\d+)\s+(?:slots?|spaces?|vehicles?)$/i.exec(value);
    if(match)normalized[column]=Number(match[1]);
    if(/^no dedicated parking$/i.test(value))normalized[column]=0;
    if(/^any$/i.test(value))normalized[column]=null;
  }
  const age=text(raw['Age of the House']), years=/^(\d+(?:\.\d+)?)\s+years?$/i.exec(age);
  if(years)normalized['Age of the House']=Number(years[1]);
  if(/^(brand new|new)$/i.test(age))normalized['Age of the House']=0;
  const clean = cleanProperty(normalized, originals);
  if (!clean || !Number.isSafeInteger(clean.ref_seq) || Number(clean.ref_seq) <= 0) { add('Invalid property reference'); return null; }
  for (const [column, allowed] of [['Property Type',PROPERTY_TYPES],['Opportunity Type',OPPORTUNITY_TYPES],['Status',[...STATUS_LIST,'Duplicate']],['Type of Contact (Direct/ Partner)',CONTACT_TYPES],['Furnished',FURNISHED_LIST]] as const) {
    const value = text(normalized[column]);
    if (!(allowed as readonly string[]).includes(value) && (value || ['Property Type','Opportunity Type','Status'].includes(column))) add(`Invalid or missing ${column}; legacy cleaner would silently use a default`);
  }
  for (const column of NUMERIC_COLUMNS) {
    const value = text(normalized[column]); if (value && !Number.isFinite(Number(value.replace(/,/g,'')))) add(`Unparseable number in ${column}`);
  }
  for(const field of NUMERIC) if(typeof clean[field]==='number' && Number(clean[field])<0) add(`Negative value in ${field}`);
  for(const field of ['bedrooms','bathrooms','number_of_floors','parking_spaces']) if(!EMPTY(clean[field]) && !Number.isInteger(clean[field]))add(`Fractional count in ${field}`);
  if(Number(clean.parking_spaces)>100) add('Implausible parking count; verify source column alignment');
  if (!EMPTY(raw.Currency) && !['LKR','USD'].includes(text(raw.Currency).toUpperCase())) add('Unsupported currency; legacy cleaner would silently use LKR');
  if (!text(raw['Name of Contact']) || !text(raw['Contact No 1'])) add('Missing contact name or primary phone; placeholders require review');
  const at = legacyTimestamp(originals.get(key) ?? raw.Timestamp);
  if (!at) add('Missing or invalid creation timestamp');
  clean.created_at = at;
  if (clean.property_type === 'Estate') { clean.property_type = 'Commercial Property'; clean.property_subtype = 'Estate'; }
  if (!('Do Not Publish' in raw)) delete clean.do_not_publish;
  if (!('Internal Comments' in raw)) delete clean.internal_comments;
  return clean;
}

function timestampMap(source: Record<string, Row[]>) {
  return new Map((source._backup_timestamp_before_iso_fix_2026 ?? []).filter(row=>text(row.original_timestamp)).map(row=>[ref(row['Ref No']),text(row.original_timestamp)]));
}
const platforms = (value: unknown) => Array.isArray(value) ? value.map(text) : [...new Set(text(value).split(',').map(text).filter(Boolean))];

export function queueProjection(row: Row, legacy: boolean): Row {
  const dates: Row = {};
  const invalidDates:string[]=[];
  if (legacy) for (const platform of ['Ikman','LPW','Facebook','Instagram','Website']) {
    if (!EMPTY(row[`${platform} Date`])) { dates[platform] = legacyTimestamp(row[`${platform} Date`]); if(!dates[platform])invalidDates.push(`${platform} Date`); }
  }
  else for (const [platform,value] of Object.entries((row.platform_dates ?? {}) as Row)) {
    const at = typeof value === 'object' && value ? (value as Row).at : value;
    if (!EMPTY(at)) dates[platform] = legacyTimestamp(at);
  }
  if(legacy)for(const field of ['Approved Date','Completed Date'])if(!EMPTY(row[field])&&!legacyTimestamp(row[field]))invalidDates.push(field);
  return {ref_no:ref(legacy?row['Ref No']:row.ref_no),approved_action:legacy?text(row['Approved Action']):text(row.approved_action),
    approved_at:legacyTimestamp(legacy?row['Approved Date']:row.approved_at),approved_by:legacy?row['Approved By']:row.approved_by,
    completed_at:legacyTimestamp(legacy?row['Completed Date']:row.completed_at),requested_platforms:platforms(legacy?row['Requested Platforms']:row.requested_platforms),platform_dates:dates,
    comment:text(legacy?row.Comment:row.comment)||null,...(invalidDates.length?{invalid_dates:invalidDates}:{})};
}

export function queueDecision(source: Row, target?: Row) {
  const requested = platforms(source.requested_platforms), dates = (source.platform_dates ?? {}) as Row;
  if(source.invalid_dates)return 'review: invalid queue timestamp; never convert a completion into pending work';
  if(source.completed_at && source.approved_at && source.approved_action && !requested.length)return 'history only: completed legacy record without platform requirements';
  if (!source.approved_action || !source.approved_at || !requested.length) return 'review: missing action, approval date or platforms';
  if (requested.some(platform=>!['Facebook','Instagram','Ikman','LPW','Website'].includes(platform))) return 'review: unsupported platforms';
  if (source.completed_at && requested.some(platform=>!dates[platform])) return 'review: completed without platform evidence';
  if (!target) return source.completed_at ? 'candidate: historical completion only' : 'candidate: missing pending task';
  if (Object.entries(source).every(([field,value])=>equivalent(value,target[field],field))) return 'equal';
  if (source.approved_action !== target.approved_action || !equivalent(source.approved_at,target.approved_at,'approved_at')) return 'review: different queue version or action';
  if (!equivalent(source.requested_platforms,target.requested_platforms,'requested_platforms')) return 'review: platform requirements changed';
  const currentDates = (target.platform_dates ?? {}) as Row;
  if (target.completed_at && !source.completed_at) return 'preserve: target already completed';
  if (Object.keys(currentDates).some(platform=>!dates[platform])) return 'preserve: target platform progress';
  if (Object.keys(currentDates).some(platform=>!equivalent(dates[platform],currentDates[platform],'published_at'))) return 'review: conflicting platform dates';
  if (!equivalent(source.comment,target.comment) || !equivalent(source.approved_by,target.approved_by)) return 'review: queue metadata differs';
  if (source.completed_at && target.completed_at && !equivalent(source.completed_at,target.completed_at,'completed_at')) return 'review: conflicting completion dates';
  return 'review: legacy progress needs reconciliation';
}

export function eventProjection(row: Row, legacy: boolean): Row {
  return {ref_no:ref(legacy?row['Ref No']:row.ref_no),occurred_at:legacyTimestamp(legacy?row['Date & Time']:row.occurred_at),
    action:text(legacy?row.Status:row.action),actor_name:text(legacy?row.User:row.actor_name),comment:text(legacy?row.Comment:row.comment)||null,
    requested_platforms:platforms(legacy?row['Requested Platforms']:row.requested_platforms).sort(),
    assigned_to:text(legacy?row['Assigned To']:row.assigned_to)||null,boost_completed:legacy?!['','false','no','0'].includes(text(row['Boost Completed']).toLowerCase()):Boolean(row.boost_completed),
    legacy_lpw:(legacy?row.LPW:row.legacy_lpw)??null};
}

export function buildComparison(input: ComparisonInput, baseline?: ComparisonInput) {
  const {source,target} = input, differences: Difference[] = [], issues: Issue[] = [], properties: Row[] = [], queues: Row[] = [], history: Row[] = [], complexes: Row[] = [], accounts: Row[] = [], cities: Row[] = [];
  const counts: Record<string,number> = {};
  const tally = (key:string) => counts[key]=(counts[key]??0)+1;
  const sp = uniqueIndex(source.C7_Pulse_DB_Dev ?? [],'Ref No',ref), tp = uniqueIndex(target['public.properties'] ?? [],'ref_no',ref);
  const sourceSeq = uniqueIndex((source.C7_Pulse_DB_Dev??[]).map(row=>({seq:Number(ref(row['Ref No']).split('-')[1]),ref:ref(row['Ref No'])})),'seq');
  for (const key of [...sp.duplicates]) issues.push({severity:'blocker',area:'properties',key,reason:'Duplicate source property reference; no row chosen automatically'});
  for (const key of [...sourceSeq.duplicates]) issues.push({severity:'blocker',area:'properties',key,reason:'Duplicate numeric reference sequence (including zero-padded aliases)'});
  for (const key of [...tp.duplicates]) issues.push({severity:'blocker',area:'properties',key,reason:'Duplicate target reference'});
  const originals=timestampMap(source), baseOriginals=timestampMap(baseline?.source??{});
  const bs=uniqueIndex(baseline?.source.C7_Pulse_DB_Dev??[],'Ref No',ref).index, bt=uniqueIndex(baseline?.target['public.properties']??[],'ref_no',ref).index;
  const sourceComplex = uniqueIndex(source['Apartment Complexes']??[],'Name',nameKey), targetComplex = uniqueIndex(target['public.apartment_complexes']??[],'name',nameKey);
  const targetComplexById = new Map((target['public.apartment_complexes']??[]).map(row=>[text(row.id),row]));
  const seqTarget = new Map((target['public.properties']??[]).map(row=>[Number(row.ref_seq),row]));
  const profileNames = new Map<string,Row[]>(); for (const row of target['public.profiles']??[]) { const k=nameKey(row.display_name); profileNames.set(k,[...(profileNames.get(k)??[]),row]); }
  const compare = (area:string,key:string,a:Row,b:Row,baseA?:Row,baseB?:Row) => {
    const before = differences.length;
    for (const [field,value] of Object.entries(a)) {
      if (equivalent(value,b[field],field)) continue;
      const classification=classifyField(value,b[field],field,baseA&&baseB?{source:baseA[field],target:baseB[field]}:undefined);
      differences.push({area,key,field,legacy:value,current:b[field]??null,classification,...(baseA&&baseB?{baseline_legacy:baseA[field]??null,baseline_current:baseB[field]??null}:{})});
    }
    return differences.length-before;
  };
  for (const [key,raw] of sp.index) {
    const clean=mapProperty(raw,originals,issues); if(!clean) {tally('properties_invalid');continue;}
    const existing=tp.index.get(key), baseRaw=bs.get(key), baseClean=baseRaw?(mapProperty(baseRaw,baseOriginals,[])??undefined):undefined;
    let classification='source-only: candidate insert';
    if (sp.duplicates.has(key) || sourceSeq.duplicates.has(String(clean.ref_seq))) classification='blocked: duplicate source identity';
    else if (!existing && seqTarget.has(Number(clean.ref_seq))) classification='blocked: numeric reference collision';
    else if (existing) {
      const sourceAttrs=(clean.type_attributes??{}) as Row, targetAttrs=(existing.type_attributes??{}) as Row;
      const {type_attributes:_attrs,...core}=clean;
      const delta=compare('properties',key,core,existing,baseClean,bt.get(key));
      const attrDelta=compare('property attributes',key,sourceAttrs,targetAttrs,baseClean?.type_attributes as Row|undefined,bt.get(key)?.type_attributes as Row|undefined);
      classification=delta+attrDelta?'shared: review differences':'shared: equal';
      // A native creator alone is not a collision: migrated properties may also be linked to profiles.
      const identityFields=['contact_name','contact_phone_1','created_at','property_type','opportunity_type'];
      const identityDiff=identityFields.filter(field=>!equivalent(clean[field],existing[field],field));
      if(existing.created_by && !baseRaw && identityDiff.length>=3) {
        classification='blocked: possible reference collision';
        issues.push({severity:'blocker',area:'properties',key,reason:`Same reference but multiple identity fields differ: ${identityDiff.join(', ')}. Keep both records pending review; never delete or replace.`});
      }
    }
    tally(classification.startsWith('shared: equal')?'properties_equal':existing?'properties_shared_different':'properties_source_only');
    const contactMatches=profileNames.get(nameKey(clean.created_by_name))??[];
    if (text(clean.created_by_name) && contactMatches.length!==1) issues.push({severity:'review',area:'staff mapping',key,reason:contactMatches.length?'Ambiguous exact staff name':'No exact target staff name; no first-name guessing'});
    const complexLabel=text(raw['Apartment Complex']);
    let desiredComplex: Row|undefined, link='not specified';
    if(complexLabel && !COMPLEX_PLACEHOLDERS.has(nameKey(complexLabel))) {
      const alias=Object.entries(COMPLEX_ALIASES).find(([from])=>nameKey(from)===nameKey(complexLabel))?.[1]??complexLabel;
      desiredComplex=sourceComplex.index.get(nameKey(alias));
      link=desiredComplex?text(desiredComplex.Name):'unresolved legacy complex/tower';
      if(!desiredComplex) issues.push({severity:'review',area:'complex links',key,reason:`Legacy label does not identify one directory entry: ${complexLabel}`});
    }
    const currentComplex=targetComplexById.get(text(existing?.apartment_complex_id));
    if(existing && nameKey(desiredComplex?.Name)!==nameKey(currentComplex?.name)) differences.push({area:'complex links',key,field:'apartment_complex_id (name)',legacy:desiredComplex?.Name??complexLabel??null,current:currentComplex?.name??null,classification:'review: preserve existing link until tower confirmed'});
    properties.push({ref_no:key,classification,legacy_created_at:clean.created_at,current_created_at:existing?.created_at??null,legacy_staff:clean.created_by_name,current_staff:existing?.created_by_name??null,legacy_complex:complexLabel,desired_complex:link,current_complex:currentComplex?.name??null,target_id:existing?.id??null,legacy_fingerprint:fingerprint(raw),current_fingerprint:existing?fingerprint(existing):null});
  }
  for(const [key,row] of tp.index) if(!sp.index.has(key)) {tally('properties_target_only');properties.push({ref_no:key,classification:'target-only: preserve; no deletion',target_id:row.id,current_complex:targetComplexById.get(text(row.apartment_complex_id))?.name??null});}

  for(const key of [...sourceComplex.duplicates,...targetComplex.duplicates]) issues.push({severity:'blocker',area:'complexes',key,reason:'Duplicate directory name; ambiguous mapping'});
  for(const [key,raw] of sourceComplex.index) {
    const {created_at:_created,...clean}=cleanLegacyComplex(raw), mapped={...clean,developer:tidyName(raw.Developer)||null};
    const current=targetComplex.index.get(key), delta=current?compare('complexes',clean.name,mapped,current):0;
    complexes.push({name:clean.name,classification:!current?'source-only: candidate insert':delta?'shared: review differences':'shared: equal',changed_fields:delta,linked_properties:current?(target['public.properties']??[]).filter(p=>p.apartment_complex_id===current.id).length:0});
  }
  for(const [key,current] of targetComplex.index) if(!sourceComplex.index.has(key)) complexes.push({name:current.name,classification:'target-only: preserve; removal requires reviewed relinking',linked_properties:(target['public.properties']??[]).filter(row=>row.apartment_complex_id===current.id).length});

  const blockedRefs=new Set(properties.filter(row=>String(row.classification).startsWith('blocked:')).map(row=>text(row.ref_no)));
  const sourceQueue=uniqueIndex(source['Social Media Queue']??[],'Ref No',ref), targetQueue=uniqueIndex(target['public.social_media_queue']??[],'ref_no',ref);
  for(const key of sourceQueue.duplicates) issues.push({severity:'blocker',area:'social queue',key,reason:'Multiple source queue rows for the same reference; no latest-row assumption'});
  for(const [key,raw] of sourceQueue.index) {
    const a=queueProjection(raw,true), b=targetQueue.index.get(key), projection=b?queueProjection(b,false):undefined;
    let decision=queueDecision(a,projection); if(!sp.index.has(key)&&!tp.index.has(key)) decision='review: missing property';
    if(sourceQueue.duplicates.has(key)) decision='blocked: duplicate queue reference';
    if(blockedRefs.has(key))decision='blocked: resolve property reference collision first';
    queues.push({ref_no:key,classification:decision,legacy_action:a.approved_action,current_action:projection?.approved_action??null,legacy_completed_at:a.completed_at,current_completed_at:projection?.completed_at??null,legacy_fingerprint:fingerprint(raw),current_fingerprint:b?fingerprint(b):null});
    if(b) compare('social queue',key,a,projection!);
  }
  for(const [key,current] of targetQueue.index) if(!sourceQueue.index.has(key)) queues.push({ref_no:key,classification:'target-only: preserve task and progress',current_action:current.approved_action,current_completed_at:current.completed_at});

  const nativeEvents=new Set((target['public.property_status_events']??[]).map(row=>fingerprint(eventProjection(row,false))));
  const eventCore=(row:Row)=>fingerprint([row.ref_no,row.occurred_at,row.action,row.actor_name]);
  const nativeCores=new Set((target['public.property_status_events']??[]).map(row=>eventCore(eventProjection(row,false))));
  const seenEvents=new Set<string>();
  for(const table of ['Status Update','Status Update Archive']) for(const raw of source[table]??[]) {
    const event=eventProjection(raw,true), hash=fingerprint(event); if(seenEvents.has(hash)) {tally('history_duplicate_across_source');continue;} seenEvents.add(hash);
    const found=nativeEvents.has(hash);
    const classification=blockedRefs.has(text(event.ref_no))?'blocked: resolve property reference collision first':!event.ref_no||!event.occurred_at||!event.action?'review: invalid event':!sp.index.has(text(event.ref_no))&&!tp.index.has(text(event.ref_no))?'review: missing property':found?'already present: exact event identity':nativeCores.has(eventCore(event))?'review: existing event metadata differs':'candidate: archive only; do not create tasks';
    history.push({source_table:table,ref_no:event.ref_no,action:event.action,occurred_at:event.occurred_at,classification,fingerprint:hash,source_fingerprint:fingerprint(raw)});
  }
  for(const row of source.User??[]) {
    const k=nameKey(row.Name), matches=profileNames.get(k)??[];
    accounts.push({kind:'staff',legacy_name:row.Name,classification:matches.length===1?'matched: preserve authentication':matches.length?'review: ambiguous staff':'review: missing staff account'});
    if(matches.length===1) compare('staff',text(row.Name),{active:['true','1','yes'].includes(text(row.Active).toLowerCase()),role:row.Role,mobile_number:row['Mobile Number']},matches[0]);
  }
  const users=uniqueIndex(target['public.users']??[],'username',nameKey);
  for(const row of source.Agents??[]) {
    const current=users.index.get(nameKey(row.Username));
    accounts.push({kind:'legacy external partner login',legacy_name:row.Username,classification:current?'matched: preserve authentication':'review: missing external partner account'});
    if(current) compare('external partners',text(row.Username),{company_name:row['Company Name'],contact_person:row['Contact Person'],contact_number:row['Contact Number'],email:row.Email,registered_address:row['Registered Address'],active:['true','1','yes'].includes(text(row.Active).toLowerCase())},current);
  }
  const curated=(target['public.app_settings']??[]).find(row=>row.key==='cities')?.value;
  const cityKey=(value:unknown)=>nameKey(value).replace(/^colombo[ -]*0?(\d{1,2})$/,'colombo $1');
  const targetCities=uniqueIndex([...(target['public.cities']??[]),...(Array.isArray(curated)?curated.map(name=>({name})):[]),...(target['public.properties']??[]).map(row=>({name:row.city}))],'name',cityKey);
  for(const row of source.City??[]) cities.push({name:row['Name of the City'],classification:targetCities.index.has(cityKey(row['Name of the City']))?'matched in target settings or listings':'source-only: review city mapping / app fallback directory'});
  const protectedTables=Object.entries(target).filter(([name])=>!['public.properties','public.apartment_complexes','public.social_media_queue','public.property_status_events','public.profiles','public.users','public.cities'].includes(name)).map(([table,rows])=>({table,rows:rows.length,policy:'new-system data: preserve; no legacy overwrite'}));
  const coverage=[...Object.entries(source).map(([table,rows])=>({side:'legacy',table,rows:rows.length,policy:table==='Messages'?'snapshot only: retired feature; no task creation':table==='Republish Queue'?'snapshot only: legacy queue is not equivalent to new Ikman workflow':table.startsWith('_backup')?'timestamp restoration reference':table==='C7_Pulse_DB_Dev'?'field comparison':table.includes('Status Update')?'history comparison including archive':'directory / queue comparison'})),...Object.entries(target).map(([table,rows])=>({side:'target',table,rows:rows.length,policy:'read-only snapshot; preserve target-only fields and records'}))];
  return {mode:'comparison-only',can_apply:false,baseline:baseline?'explicit earlier snapshot; pre-existing differences remain review-only':'not available; differences are not automatically safe updates',counts,properties,differences,complexes,queues,history,accounts,cities,issues,protectedTables,coverage};
}
