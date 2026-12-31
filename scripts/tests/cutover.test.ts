import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { blockLegacyWrite, canonical, fingerprint, readonlyClient, redact, verifyProjects, writePrivateJson, type Row } from '../migrate/cutover-safety.js';
import { LegacyReader, readSnapshot } from '../migrate/cutover-snapshot.js';
import { buildComparison, classifyField, equivalent, eventProjection, legacyTimestamp, mapProperty, queueDecision, queueProjection } from '../migrate/cutover-plan.js';
import { parseCompareArgs } from '../migrate/compare-databases.js';
import { checkTargetIntegrity } from '../migrate/cutover-integrity.js';
import { applyAuthorityPolicy, planRetainedStaff, readAuthorityPolicy, type AuthorityPolicy } from '../migrate/cutover-authority.js';
import { compareFinance } from '../migrate/cutover-finance.js';
import XLSX from 'xlsx';

const raw:Row={'Ref No':'C7-1',Timestamp:'12/31/2026 12:00:00','Property Type':'Apartment','Opportunity Type':'Sell',Status:'Active','Name of Contact':'Example','Contact No 1':'0770000000','Type of Contact (Direct/ Partner)':'Direct','Apartment Complex':'Tower A'};
const mapped=()=>mapProperty(raw,new Map(),[])!;
const input=(s:Row[]= [raw],t:Row[]= [{id:'p1',...mapped(),apartment_complex_id:'a'}])=>({source:{C7_Pulse_DB_Dev:s,'Apartment Complexes':[{Name:'Tower A'}]},target:{'public.properties':t,'public.apartment_complexes':[{id:'a',name:'Tower A'}]}});
const policy:AuthorityPolicy={version:1,decision_source:'Test user decision',properties:'legacy',property_collisions:'legacy',apartment_complexes:'legacy-only',finance:'legacy',staff:'target',database_writes_authorized:false};

test('Explicit legacy authority resolves target collisions without enabling or executing writes',()=>{
  const fixture=input([raw],[{...mapped(),id:'native',created_by:'staff',contact_name:'Test identity',contact_phone_1:'0711111111',property_type:'House'}]);
  const before=structuredClone(fixture),original=buildComparison(fixture),result=applyAuthorityPolicy(original,fixture,policy);
  assert.match(String(result.comparison.properties[0].classification),/legacy replaces/);
  assert.equal(original.properties[0].classification,'blocked: possible reference collision');assert.deepEqual(fixture,before);
  assert.equal(result.authority.can_apply,false);assert.equal(result.comparison.can_apply,false);
  assert.equal(result.comparison.issues.some(row=>row.severity==='blocker'),false);
});
test('Legacy source duplicates remain blocked despite legacy authority',()=>{
  const fixture=input([raw,raw]);const result=applyAuthorityPolicy(buildComparison(fixture),fixture,policy);
  assert.ok(result.comparison.issues.some(row=>row.severity==='blocker'&&row.reason.includes('Duplicate source')));
});
test('Legacy-only complex policy produces an explicit nullable link plan',()=>{
  const fixture=input([{...raw,'Apartment Complex':''}]);fixture.target['public.apartment_complexes'][0].name='Test extra';
  const result=applyAuthorityPolicy(buildComparison(fixture),fixture,policy);
  assert.equal(result.complexLinkPlan.length,1);assert.equal(result.complexLinkPlan[0].desired_complex_name,null);
  assert.match(String(result.comparison.complexes.find(row=>row.name==='Test extra')!.classification),/exclude non-legacy/);
});
test('Keep existing staff; match exact identities and never invent missing logins',()=>{
  const profiles=[{id:'staff',display_name:'Current name',mobile_number:'+94 77 000 0000',active:true,role:'User'},{id:'inactive',display_name:'Inactive',active:false,role:'User'}];
  const before=structuredClone(profiles);
  const mapped=planRetainedStaff([{Name:'Old spelling','Mobile Number':'0770000000'},{Name:'Unmatched'},{Name:'Inactive'}],profiles);
  assert.equal(mapped[0].target_id,'staff');assert.equal(mapped[0].method,'unique normalized phone');assert.equal(mapped[1].target_id,null);assert.equal(mapped[2].allow_new_task_assignment,false);assert.deepEqual(profiles,before);
  assert.equal(planRetainedStaff([{Name:'Old spelling','Mobile Number':'0770000000'}],[...profiles,{id:'duplicate',mobile_number:'94770000000'}])[0].target_id,null);
});
test('A user-confirmed staff alias links ownership without changing accounts or using fuzzy matching',()=>{
  const profiles=[{id:'staff',display_name:'Jeyandran',active:true,role:'User'}],before=structuredClone(profiles);
  const rows=planRetainedStaff([{Name:'Jeyendran'}],profiles,{Jeyendran:'Jeyandran'});
  assert.equal(rows[0].target_id,'staff');assert.equal(rows[0].method,'explicit user-confirmed alias');assert.deepEqual(profiles,before);
  assert.throws(()=>planRetainedStaff([{Name:'Jeyendran'}],[],{Jeyendran:'Jeyandran'}),/exactly one/);
});
test('Legacy collision queues never reuse target-only test tasks or discard dependency evidence',()=>{
  const fixture:Parameters<typeof buildComparison>[0]=input([raw],[{...mapped(),id:'native',created_by:'staff',contact_name:'Test identity',contact_phone_1:'0711111111',property_type:'House'}]);
  fixture.target['public.social_media_queue']=[{property_id:'native',ref_no:'C7-1',approved_action:'Publish'}];
  const result=applyAuthorityPolicy(buildComparison(fixture),fixture,policy);
  assert.match(String(result.comparison.queues[0].classification),/archive target-only test queue/);assert.equal(result.dependentRecords[0].records,1);
});
test('Legacy queue evidence takes precedence over test completions while missing evidence remains a review',()=>{
  const fixture:Parameters<typeof buildComparison>[0]=input();
  fixture.source['Social Media Queue']=[{'Ref No':'C7-1','Approved Action':'Republish','Approved Date':'12/31/2026','Requested Platforms':'Ikman'}];
  fixture.target['public.social_media_queue']=[{ref_no:'C7-1',approved_action:'Republish',completed_at:'2026-12-31T01:00:00Z'}];
  assert.match(String(applyAuthorityPolicy(buildComparison(fixture),fixture,policy).comparison.queues[0].classification),/legacy pending task/);
  fixture.source['Social Media Queue'][0]['Approved Date']='invalid';
  assert.match(String(applyAuthorityPolicy(buildComparison(fixture),fixture,policy).comparison.queues[0].classification),/invalid queue timestamp/);
});
test('Saved authority policy cannot approve a database migration',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'central7-authority-test-'));
  try{const file=path.join(root,'policy.json');writePrivateJson(file,policy);assert.equal(readAuthorityPolicy(file).staff,'target');
    fs.writeFileSync(file,JSON.stringify({...policy,database_writes_authorized:true}));assert.throws(()=>readAuthorityPolicy(file),/cannot enable/);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('Verified finance exports are bound to the exact exported bytes; empty sources and tampering fail',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'central7-finance-test-'));
  try{
    const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['Invoice No','Inv Date','Details','Invoice Amt','Payment Amt','To be Received'],['C2026001L',46023,'Rental commission',100,40,60]]),'2026');
    const file=path.join(root,'INVOICE Tracker.xlsx');XLSX.writeFile(wb,file);
    writePrivateJson(path.join(root,'source.json'),{complete:true,mode:'read-only',workbook:file,source_file:{identity:'exact legacy script spreadsheet ID'},content_fingerprint:fingerprint(fs.readFileSync(file).toString('base64'))});
    assert.equal(compareFinance({},file).verified_live_source,true);assert.equal(compareFinance({},file).invoices.length,1);
    fs.appendFileSync(file,Buffer.from('changed'));assert.throws(()=>compareFinance({},file),/manifest failed verification/);
    fs.rmSync(path.join(root,'source.json'));const empty=XLSX.utils.book_new();XLSX.utils.book_append_sheet(empty,XLSX.utils.aoa_to_sheet([['Invoice No']]),'2026');XLSX.writeFile(empty,path.join(root,'empty.xlsx'));
    assert.throws(()=>compareFinance({},path.join(root,'empty.xlsx')),/No valid invoices/);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('Dates survive redaction; credential material does not',()=>{
  const result=redact({at:new Date('2026-12-31T00:00:00Z'),Password:'private','WebAuthn Credentials':[],nested:{access_token:'private',phone:'0770000000'},key:'service_role_key',value:'private'}) as Row;
  assert.equal(result.at,'2026-12-31T00:00:00.000Z');assert.equal(result.Password,undefined);assert.equal(result['WebAuthn Credentials'],undefined);
  assert.deepEqual(result.nested,{phone:'0770000000'});assert.equal(result.value,'[redacted]');
});
test('Fingerprint stable across object-key order; phone/ref strings stay distinct',()=>{
  assert.equal(fingerprint({b:2,a:1}),fingerprint({a:1,b:2}));assert.notEqual(fingerprint(['a','b']),fingerprint(['b','a']));
  assert.equal(equivalent('077','77','contact_phone_1'),false);assert.equal(equivalent('C7-001','C7-1','ref_no'),false);
  assert.equal(equivalent('1.00',1,'price_total'),true);assert.equal(equivalent(['Pool','Gym'],['Gym','Pool'],'amenities'),true);
});
test('Sri Lanka wall-clock dates are deterministic and invalid dates fail',()=>{
  assert.equal(legacyTimestamp('12/31/2026 12:00:00'),'2026-12-31T06:30:00.000Z');
  assert.equal(legacyTimestamp('2026-12-31 12:00:00'),'2026-12-31T06:30:00.000Z');
  assert.equal(legacyTimestamp('2026-12-31T12:00:00+05:30'),'2026-12-31T06:30:00.000Z');
  assert.equal(legacyTimestamp('2026-02-31'),null);assert.equal(legacyTimestamp('2/29/2025'),null);assert.equal(legacyTimestamp('2/29/2024'),'2024-02-28T18:30:00.000Z');
  assert.equal(legacyTimestamp('2026-12-31 25:00:00'),null);assert.equal(legacyTimestamp('not a date'),null);
});
test('Common-baseline merge distinguishes source edits, target edits and conflicts',()=>{
  assert.equal(classifyField(1,1,'amount'),'equal');
  assert.match(classifyField(2,1,'amount'),/^review/);
  assert.match(classifyField(2,1,'amount',{source:1,target:1}),/^candidate/);
  assert.match(classifyField(1,2,'amount',{source:1,target:1}),/^preserve/);
  assert.match(classifyField(2,3,'amount',{source:1,target:1}),/^conflict/);
  assert.match(classifyField(2,3,'amount',{source:1,target:3}),/baseline already differed/);
});
test('Missing source columns cannot clear modern fields; Estate normalizes to modern type',()=>{
  const issues: Parameters<typeof mapProperty>[2]=[];
  const result=mapProperty({...raw,'Property Type':'Estate'},new Map(),issues)!;
  assert.equal(result.property_type,'Commercial Property');assert.equal(result.property_subtype,'Estate');
  assert.equal('do_not_publish' in result,false);assert.equal('internal_comments' in result,false);
  mapProperty({...raw,'Property Type':'unexpected','Dedicated Parking Slots':'one','Currency':'EUR'},new Map(),issues);
  assert.ok(issues.some(x=>x.reason.includes('Property Type')));assert.ok(issues.some(x=>x.reason.includes('Dedicated Parking')));assert.ok(issues.some(x=>x.reason.includes('currency')));
});
test('Documented legacy display values normalize without guessing arbitrary numbers',()=>{
  const issues: Parameters<typeof mapProperty>[2]=[];
  const result=mapProperty({...raw,Furnished:'Fully Furnishesd','Dedicated Parking Slots':'2 Slots','Age of the House':'15 Years'},new Map(),issues)!;
  assert.equal(result.furnished,'Fully Furnished');assert.equal(result.parking_spaces,2);assert.equal(result.age_years,15);
  assert.equal(issues.length,0);
  const zero=mapProperty({...raw,'Dedicated Parking Slots':'No Dedicated Parking','Age of the House':'Brand new'},new Map(),[])!;
  assert.equal(zero.parking_spaces,0);assert.equal(zero.age_years,0);
  const bad=mapProperty({...raw,'Dedicated Parking Slots':'2 Slots or 3'},new Map(),issues)!;
  assert.equal(bad.parking_spaces,null);assert.ok(issues.some(row=>row.reason.includes('Dedicated Parking')));
});
test('Equal property mapping ignores target-only fields and preserves source/target inputs',()=>{
  const fixture=input();fixture.target['public.properties'][0].assigned_user_id='staff';fixture.target['public.properties'][0].private_notes='preserve';
  const before=structuredClone(fixture),result=buildComparison(fixture);
  assert.equal(result.properties[0].classification,'shared: equal');assert.equal(result.can_apply,false);assert.equal(result.differences.filter(row=>row.area==='properties'||row.area==='property attributes').length,0);assert.deepEqual(fixture,before);
});
test('Three-way comparison preserves target edits and flags concurrent edits',()=>{
  const baseline=input([{...raw,'Price Total':100}],[{...mapped(),price_total:100,apartment_complex_id:'a'}]);
  const next=input([{...raw,'Price Total':200}],[{...mapped(),price_total:300,apartment_complex_id:'a'}]);
  assert.match(buildComparison(next,baseline).differences.find(row=>row.field==='price_total')!.classification,/both systems changed/);
  const sourceOnly=input([{...raw,'Price Total':200}],[{...mapped(),price_total:100,apartment_complex_id:'a'}]);
  assert.match(buildComparison(sourceOnly,baseline).differences.find(row=>row.field==='price_total')!.classification,/legacy-only change/);
});
test('Duplicate identities, padded reference collisions and possible reused refs block automatic selection',()=>{
  assert.ok(buildComparison(input([raw,raw])).issues.some(x=>x.severity==='blocker'));
  assert.ok(buildComparison(input([raw,{...raw,'Ref No':'C7-01'}])).issues.some(x=>x.reason.includes('numeric reference')));
  const collision=input([raw],[{...mapped(),id:'p1',created_by:'staff',contact_name:'Different',contact_phone_1:'0711111111',property_type:'House'}]);
  assert.match(String(buildComparison(collision).properties[0].classification),/possible reference collision/);
});
test('New and target-only records are reported without deleting or replacing',()=>{
  const result=buildComparison(input([raw],[{...mapped(),ref_no:'C7-2',ref_seq:2}]));
  assert.equal(result.properties.length,2);assert.match(String(result.properties.find(x=>x.ref_no==='C7-2')!.classification),/preserve; no deletion/);
});
test('Group names are not invented as directory entries; existing links are preserved for review',()=>{
  const fixture=input([{...raw,'Apartment Complex':'Havelock City'}]);
  const result=buildComparison(fixture);assert.ok(result.issues.some(x=>x.area==='complex links'));
  assert.equal(result.complexes.some(x=>x.name==='Havelock City'),false);assert.ok(result.differences.some(x=>x.area==='complex links'));
});
const pending={ref_no:'C7-1',approved_action:'Republish',approved_at:'2026-12-31T00:00:00Z',approved_by:'Admin',requested_platforms:['Ikman'],platform_dates:{},comment:null,completed_at:null};
test('Queue comparison never fabricates missing approval or completion evidence',()=>{
  assert.match(queueDecision({...pending,approved_at:null}),/missing action, approval/);
  assert.match(queueDecision({...pending,completed_at:'2026-12-31T01:00:00Z'}),/without platform evidence/);
  assert.match(queueDecision(pending),/missing pending task/);
  assert.match(queueDecision({...pending,requested_platforms:['TikTok']}),/unsupported/);
  const bad=queueProjection({'Ref No':'C7-1','Approved Action':'Republish','Approved Date':'12/31/2026','Completed Date':'invalid','Requested Platforms':'Ikman'},true);
  assert.match(queueDecision(bad),/invalid queue timestamp/);
  assert.match(queueDecision({...pending,completed_at:'2026-12-31T01:00:00Z',requested_platforms:[]}),/history only/);
});
test('Read-only integrity checks expose orphan links and overpayments without repairing data',()=>{
  const fixture={'public.properties':[{id:'p1',ref_no:'C7-1',ref_seq:2}], 'public.social_media_queue':[{property_id:'unknown',ref_no:'C7-1'}],
    'finance.invoices':[{id:'invoice',invoice_no:'I1',amount:100}], 'finance.payments':[{id:'paid',invoice_id:'invoice',amount:150}]};
  const before=structuredClone(fixture),result=checkTargetIntegrity(fixture);
  assert.equal(result.checks.filter(row=>row.result==='review required').length,3);assert.deepEqual(fixture,before);
});
test('Queue completion and platform progress cannot regress; different versions require review',()=>{
  const completed={...pending,completed_at:'2026-12-31T01:00:00Z',platform_dates:{Ikman:'2026-12-31T01:00:00Z'}};
  assert.match(queueDecision(pending,completed),/^preserve/);
  assert.match(queueDecision(pending,{...pending,platform_dates:{Ikman:'2026-12-31T01:00:00Z'}}),/^preserve/);
  assert.match(queueDecision(pending,{...pending,approved_action:'Lost'}),/different queue version/);
  assert.match(queueDecision(pending,{...pending,approved_at:'2026-12-30T00:00:00Z'}),/different queue version/);
});
test('PostgreSQL JSON timestamps and enum arrays round-trip to queue equality',()=>{
  const a=queueProjection({'Ref No':'C7-1','Approved Action':'Republish','Approved Date':'12/31/2026 05:30:00','Approved By':'Admin','Requested Platforms':'Ikman, Facebook'},true);
  const b=queueProjection({...pending,requested_platforms:['Facebook','Ikman']},false);
  assert.deepEqual(a.approved_at,b.approved_at);assert.equal(equivalent(a.requested_platforms,b.requested_platforms,'requested_platforms'),true);
  assert.equal(queueDecision(a,b),'equal');
});
test('Blank history comments normalize without suppressing meaningful comment changes',()=>{
  const a=eventProjection({'Ref No':'C7-1','Date & Time':'12/31/2026 12:00:00',Status:'Publish',User:'Staff',Comment:'  '},true);
  const b=eventProjection({ref_no:'C7-1',occurred_at:'2026-12-31T06:30:00+00:00',action:'Publish',actor_name:'Staff',comment:null,requested_platforms:[]},false);
  assert.equal(fingerprint(a),fingerprint(b));
  assert.notEqual(fingerprint({...a,comment:'first'}),fingerprint({...a,comment:'second'}));
});
test('History includes archive, keeps distinct comments and never creates operational tasks',()=>{
  const fixture:Parameters<typeof buildComparison>[0]=input(),event={'Ref No':'C7-1','Date & Time':'12/31/2026 12:00:00',Status:'Data Change',User:'Staff',Comment:'first'};
  fixture.source['Status Update']=[event];fixture.source['Status Update Archive']=[event,{...event,Comment:'second'}];
  const result=buildComparison(fixture);assert.equal(result.history.length,2);assert.equal(result.counts.history_duplicate_across_source,1);
  assert.ok(result.history.every(x=>String(x.classification).includes('archive only')));assert.equal(result.queues.length,0);
  const projected=eventProjection(event,true);fixture.target['public.property_status_events']=[projected];
  assert.ok(buildComparison(fixture).history.some(x=>String(x.classification).startsWith('already present')));
});
test('Source and target identity must differ and database URL must match target project',()=>{
  assert.deepEqual(verifyProjects('https://oldref.supabase.co','https://newref.supabase.co','postgresql://postgres.newref:password@pooler.supabase.com:6543/postgres'),{source:'oldref',target:'newref'});
  assert.throws(()=>verifyProjects('https://newref.supabase.co','https://newref.supabase.co','postgres://postgres@db.newref.supabase.co/postgres'));
  assert.throws(()=>verifyProjects('https://oldref.supabase.co','https://newref.supabase.co','postgres://postgres@db.other.supabase.co/postgres'));
  assert.throws(()=>verifyProjects('http://oldref.supabase.co','https://newref.supabase.co','postgres://postgres@db.newref.supabase.co/postgres'));
  const client=readonlyClient('postgres://localhost/example') as unknown as {connectionParameters:{options:string}};
  assert.match(client.connectionParameters.options,/default_transaction_read_only=on/);
});
test('CLI rejects write switches and ambiguous options before reading environment or databases',()=>{
  for(const flag of ['--apply','--force','--replace-collisions','--unlink-extras'])assert.throws(()=>parseCompareArgs(['--fresh',flag]),/No database connection/);
  assert.throws(()=>parseCompareArgs([]),/Choose exactly one/);assert.throws(()=>parseCompareArgs(['--fresh','--snapshot=x']),/Choose exactly one/);
  assert.throws(()=>parseCompareArgs(['--fresh','--base=old']),/Unknown/);assert.equal(parseCompareArgs(['--snapshot=somewhere']).fresh,false);
  assert.throws(()=>blockLegacyWrite('load',[],true),/No database connection/);
});
test('Snapshots are immutable, hashed, format checked, and reject tampered data',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'central7-cutover-test-'));
  try {
    const rows=[{id:'example',created_at:'2026-12-31T00:00:00Z',platforms:['Ikman']}];
    const file=path.join(root,'rows.json');writePrivateJson(file,rows);assert.throws(()=>writePrivateJson(file,[]));
    const metadata={file:'rows.json',rows:1,sha256:fingerprint(rows),columns:['id','created_at','platforms']};
    writePrivateJson(path.join(root,'manifest.json'),{format:2,complete:true,mode:'read-only',source:{table:metadata},target:{}});
    assert.deepEqual(readSnapshot(root).source.table,rows);fs.writeFileSync(file,'[]');assert.throws(()=>readSnapshot(root),/integrity failed/);
  } finally {fs.rmSync(root,{recursive:true,force:true});}
});
test('GET-only reader verifies pagination, exact counts and deterministic city ordering',async()=>{
  const reader=new LegacyReader('https://oldref.supabase.co','test-key');let calls=0;
  reader.get=async(_route,params,range)=>{
    calls++;if(!range)return {data:[{'Name of the City':'Example','Added by':'Staff'}],count:'1001'};
    assert.match(params!.get('order')!,/Name of the City/);
    return {data:Array.from({length:range.startsWith('0-')?1000:1},(_,i)=>({'Name of the City':`City ${i}`})),count:'1001'};
  };
  assert.equal((await reader.table('City')).length,1001);assert.equal(calls,3);
  reader.get=async()=>({data:[],count:undefined});await assert.rejects(reader.table('City'),/verified zero/);
  reader.get=async()=>({data:[],count:'0'});assert.deepEqual(await reader.table('City'),[]);
});
test('Rollback dry-run importer and old overwrite tools fail before connection, including force bypasses',()=>{
  const commands:[string,string[]][]=[['sync-legacy.ts',['--apply']],['snapshot-databases.ts',['--apply']],['load.ts',[]],['import-legacy-social.ts',[]],['import-invoices.ts',[]],['import-invoices.ts',['--dry','--force']],['import-legacy-complexes.ts',['--apply']],['match-legacy-complexes.ts',['--apply','--unlink-extras']],['update-parking-from-excel.ts',[]],['update-view-from-excel.ts',[]],['apply-schema.ts',[]],['apply-schema.ts',['apply_all.sql']]];
  for(const [file,args] of commands) {
    const result=spawnSync(process.execPath,['--import','tsx',`scripts/migrate/${file}`,...args],{encoding:'utf8',timeout:20000,env:{...process.env,DATABASE_URL:'postgres://invalid:invalid@127.0.0.1:1/invalid',SUPABASE_URL:'https://invalid.supabase.co'}});
    assert.equal(result.status,1,`${file}: should reject writes`);assert.match(result.stderr,/No database connection was opened/,file);
  }
});
