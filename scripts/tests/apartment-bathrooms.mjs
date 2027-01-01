/** Real save/edit actions, details, extraction, history, PDF data, and Excel output. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
const root=fileURLToPath(new URL('../../',import.meta.url)),webRequire=createRequire(path.join(root,'web/package.json'));
const out=await fs.mkdtemp(path.join(os.tmpdir(),'central7-bathrooms-')),bundle=path.join(out,'test.cjs');
await build({absWorkingDir:path.join(root,'web'),outfile:bundle,bundle:true,platform:'node',format:'cjs',
  stdin:{contents:"export {parseApartmentBathrooms} from './src/lib/apartment-bathrooms';export {createPropertyForAttachmentUpload,updateProperty} from './src/app/app/actions';export {buildPropertyDetails} from './src/lib/property-details';export {normalizeExtractedFields} from './src/lib/gemini/extract-property';export {diffPropertyFields} from './src/lib/property-field-diff';export {loadPropertyPdfData} from './src/lib/pdf/property-pdf-data';export {buildPropertiesWorkbook} from './src/lib/export/properties-xlsx';",resolveDir:path.join(root,'web')},
  plugins:[{name:'synthetic-services',setup(builder){
    builder.onResolve({filter:/^(sharp|exceljs)$/},args=>({path:webRequire.resolve(args.path),external:true}));
    builder.onResolve({filter:/^(next\/(cache|navigation)|@\/lib\/(auth|audit|lookup-cache|form-options|cities-server|complexes-server|supabase\/(server|admin)|drive\/(photos|resize|saved-order)))$/},args=>({path:args.path,namespace:'mock'}));
    builder.onLoad({filter:/.*/,namespace:'mock'},({path:source})=>({contents:
      source==='next/navigation'?"export function unstable_rethrow(){};export function redirect(){throw Error('Redirect');}":
      source==='next/cache'?'export function revalidatePath(){};export function updateTag(){}':
      source.endsWith('/auth')?"export async function requireProfile(){return {id:'admin',role:'Admin',display_name:'Admin'};}":
      source.endsWith('/audit')?'export async function logAudit(value){globalThis.audit=value;}':
      source.endsWith('/lookup-cache')?'export const LOOKUP_CACHE_TAG="test";':
      source.endsWith('/form-options')?"export const loadFormOptions=async()=>({contactTypes:['Direct','Partner'],propertyTypes:['Apartment','House','Land'],opportunityTypes:['Sell'],currencies:['LKR'],statuses:['Active'],amenities:[],amenityOptions:[],platforms:[]});":
      source.endsWith('/cities-server')?"export const loadCities=async()=>['Kandy'];":
      source.endsWith('/complexes-server')?'export const loadComplexOptions=async()=>[];':
      source.endsWith('/photos')?'export const isDriveConfigured=()=>true;export async function getOrCreatePropertyFolder(){};export const listPropertyPhotos=async()=>[];export async function downloadPhoto(){throw Error("No images");}':
      source.endsWith('/resize')?'export const resizeToJpeg=async(value)=>value;':
      source.endsWith('/saved-order')?'export const withSavedOrder=async(client,id,photos)=>photos;':
      'export const createClient=async()=>globalThis.database;export const createAdminClient=()=>globalThis.database;'}));
    builder.onResolve({filter:/^(\.\/|@\/)/},args=>({path:(args.path.startsWith('@/')?path.join(root,'web/src',args.path.slice(2)):path.resolve(args.resolveDir,args.path))+'.ts',namespace:'source'}));
    builder.onLoad({filter:/.*/,namespace:'source'},async({path:source})=>({contents:await fs.readFile(source,'utf8'),loader:'ts',resolveDir:path.dirname(source)}));
  }}]});
const api=createRequire(import.meta.url)(bundle);let writes=[];
let property={id:'property',ref_no:'C7-100',property_type:'Apartment',opportunity_type:'Sell',city:'Kandy',currency:'LKR',status:'Active',price_total:10000000,do_not_publish:true,bathrooms:3,type_attributes:{},amenities:[]};
globalThis.database={rpc:async()=>({data:{ref_no:'C7-100',ref_seq:100},error:null}),from(table){let payload,operation='read';const chain={
  select(){return chain;},eq(){return chain;},insert(value){operation='insert';payload=value;return chain;},update(value){operation='update';payload=value;return chain;},
  execute(){if(operation!=='read'){writes.push({table,payload});if(table==='properties')property={...property,...payload};}return Promise.resolve({data:table==='properties'?property:null,error:null});},
  single(){return chain.execute();},maybeSingle(){return chain.execute();},then(resolve,reject){return chain.execute().then(resolve,reject);},
};return chain;}};
function form(common,attached,total='999',type='Apartment'){
 const data=new FormData();for(const [key,value]of Object.entries({ref_no:'C7-100',property_type:type,contact_type:'Direct',contact_name:'Owner',contact_phone_1:'0771234567',city:'Kandy',opportunity_type:'Sell',currency:'LKR',price_total:'10000000',do_not_publish:'on',bathrooms:total}))data.set(key,value);
 if(common!==null)data.set('common_bathrooms',common);if(attached!==null)data.set('attached_bathrooms',attached);return data;
}
const sharp=webRequire('sharp'),image=await sharp({create:{width:2,height:2,channels:3,background:'#c8102e'}}).png().toBuffer();
let data=form('1','2');data.set('required_image',new File([image],'property.png',{type:'image/png'}));
assert.equal((await api.createPropertyForAttachmentUpload(data)).ok,true);
assert.equal(property.bathrooms,3,'Server derives total rather than trusting a conflicting client total');
assert.deepEqual(property.type_attributes,{common_bathrooms:1,attached_bathrooms:2});
assert.equal((await api.updateProperty(form('0','4'))).ok,true);assert.equal(property.bathrooms,4);assert.equal(property.type_attributes.common_bathrooms,0);
assert.ok(globalThis.audit.details.changes.some(change=>change.label==='Attached bathrooms'));
const detail=api.buildPropertyDetails(property);const fields=detail.sections.find(section=>section.id==='property').fields;
assert.equal(fields.find(field=>field.label==='Common bathrooms').value,'0');assert.equal(fields.find(field=>field.label==='Attached bathrooms').value,'4');
const pdf=await api.loadPropertyPdfData('C7-100','agent');assert.equal(pdf.details.find(field=>field.label==='Common bathrooms').value,'0');assert.equal(pdf.details.find(field=>field.label==='Attached bathrooms').value,'4');
const buffer=await api.buildPropertiesWorkbook([property],{owner:'Admin',exportedBy:'Admin'});
const ExcelJS=webRequire('exceljs'),wb=new ExcelJS.Workbook();await wb.xlsx.load(buffer);const ws=wb.worksheets[0];
const column=(header)=>ws.getRow(5).values.findIndex(value=>value===header);
assert.equal(ws.getRow(6).getCell(column('Common Bathrooms')).value,0);assert.equal(ws.getRow(6).getCell(column('Attached Bathrooms')).value,4);
for(const [common,attached,total,expected]of [['','',3,3],[null,null,3,3],['1','',9,1],['','2',9,2],['0','0',9,0]]){
 assert.equal(api.parseApartmentBathrooms(common,attached,total).total,expected);
 assert.equal((await api.updateProperty(form(common,attached,String(total)))).ok,true);assert.equal(property.bathrooms,expected);
}
assert.equal((await api.updateProperty(form('','','3'))).ok,true);assert.deepEqual(property.type_attributes,{});
assert.equal(api.buildPropertyDetails(property).sections.flatMap(section=>section.fields).some(field=>field.label==='Common bathrooms'),false,'Legacy totals do not invent a breakdown');
for(const value of ['-1','1.5','text','2147483648']){writes=[];assert.equal((await api.updateProperty(form(value,'1'))).ok,false);assert.equal(writes.length,0,'Invalid split cannot write a property');}
assert.equal((await api.updateProperty(form('1','2','5','House'))).ok,true);assert.equal(property.bathrooms,5);assert.deepEqual(property.type_attributes,{});
let extracted=api.normalizeExtractedFields({property_type:'Apartment',common_bathrooms:1,attached_bathrooms:2,bathrooms:99});assert.equal(extracted.bathrooms,'3');
extracted=api.normalizeExtractedFields({property_type:'Apartment',bathrooms:3});assert.equal(extracted.common_bathrooms,undefined);assert.equal(extracted.attached_bathrooms,undefined);
console.log('Apartment bathrooms passed: actual create/edit storage and totals, zero/partial/legacy counts, validation before writes, house compatibility, details, audit, PDF, Excel and AI normalization.');
const agentForm=form('1','2');agentForm.set('contact_type','Partner');agentForm.set('contact_agent_id','11111111-1111-4111-8111-111111111111');
assert.equal((await api.updateProperty(agentForm)).ok,true);assert.equal(property.contact_agent_id,'11111111-1111-4111-8111-111111111111');
assert.equal(api.diffPropertyFields({contact_agent_id:null},property).some(field=>field.field==='contact_agent_id'),false,'Internal contact IDs stay out of readable history');
writes=[];agentForm.set('contact_agent_id','forged');assert.equal((await api.updateProperty(agentForm)).ok,false);assert.equal(writes.length,0);
agentForm.set('contact_type','Direct');assert.equal((await api.updateProperty(agentForm)).ok,true);assert.equal(property.contact_agent_id,null);
console.log('Property agent identity passed: save payload, UUID validation, contact-type clearing and readable history.');

// Listing choices exclude historical values; unrelated edits preserve an existing one.
for(const opportunity of ['Buy','Rent Wanted']){
  property.opportunity_type='Sell';const invalid=form('1','2');invalid.set('opportunity_type',opportunity);writes=[];
  assert.equal((await api.updateProperty(invalid)).ok,false);assert.equal(writes.length,0);
  invalid.set('required_image',new File([image],'property.png',{type:'image/png'}));
  assert.equal((await api.createPropertyForAttachmentUpload(invalid)).ok,false);assert.equal(writes.length,0);
  property.opportunity_type=opportunity;assert.equal((await api.updateProperty(invalid)).ok,true);
  assert.equal(property.opportunity_type,opportunity);
}
property.opportunity_type='Sell';const rental=form('1','2');rental.set('opportunity_type','Rent Out');
assert.equal((await api.updateProperty(rental)).ok,true);assert.equal(property.opportunity_type,'Rent Out');
console.log('Opportunity choices passed: Sell/Rent allowed; new historical values rejected before writes; unchanged historical edits preserved.');

// Assignment is optional and is part of the initial property insert, not a second save.
for(const assigned of [null,'','22222222-2222-4222-8222-222222222222']){
  const create=form('1','2');create.set('required_image',new File([image],'property.png',{type:'image/png'}));
  if(assigned!==null)create.set('assigned_user_id',assigned);
  writes=[];assert.equal((await api.createPropertyForAttachmentUpload(create)).ok,true);
  const inserted=writes.filter(write=>write.table==='properties');assert.equal(inserted.length,1);
  assert.equal(inserted[0].payload.assigned_user_id,assigned||null);
  assert.equal(inserted[0].payload.created_by,'admin');assert.equal(inserted[0].payload.created_by_name,'Admin');
  assert.equal(inserted[0].payload.contact_name,'Owner');assert.equal(inserted[0].payload.contact_phone_1,'0771234567');
  assert.equal(globalThis.audit.details.assigned_user_id,assigned||null);
}
const invalidAssignment=form('1','2');invalidAssignment.set('required_image',new File([image],'property.png',{type:'image/png'}));
invalidAssignment.set('assigned_user_id','forged');writes=[];
assert.equal((await api.createPropertyForAttachmentUpload(invalidAssignment)).ok,false);assert.equal(writes.length,0);
// Ordinary admin edits must not reset the separately managed staff assignment.
assert.equal((await api.updateProperty(invalidAssignment)).ok,true);
assert.equal(Object.hasOwn(writes.find(write=>write.table==='properties').payload,'assigned_user_id'),false);
console.log('Create-time staff assignment passed: optional defaults, one property insert, validation, creator/seller preservation, audit details and unchanged edit assignment.');
