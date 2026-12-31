/** Real modal loaders, assignment action and PDF data with synthetic services. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
const root=fileURLToPath(new URL('../../',import.meta.url)),web=path.join(root,'web'),tmp=await fs.mkdtemp(path.join(os.tmpdir(),'central7-assignment-actions-')),output=path.join(tmp,'actions.cjs');
await build({absWorkingDir:web,outfile:output,bundle:true,platform:'node',format:'cjs',
  stdin:{contents:"export {assignPropertyUser} from './src/app/app/properties/assignment-actions';export {getPropertyModalData} from './src/app/app/properties/modal-actions';export {loadPropertyStaffContact} from './src/lib/property-assignment-server';export {canAssignProperty} from './src/lib/property-assignment';export {loadPropertyPdfData} from './src/lib/pdf/property-pdf-data';",resolveDir:web},
  plugins:[{name:'services',setup(b){
    b.onResolve({filter:/^(next\/(cache|navigation)|@\/lib\/(auth|form-options|complexes-server|social-status|property-document-storage|supabase\/server|drive\/(photos|resize|saved-order)))$/},({path:p})=>({path:p,namespace:'mock'}));
    b.onLoad({filter:/.*/,namespace:'mock'},({path:p})=>({contents:
      p==='next/cache'?'export const revalidatePath=(path)=>globalThis.assignmentState.paths.push(path);':
      p==='next/navigation'?'export function unstable_rethrow(){};':
      p.endsWith('/auth')?'export async function requireProfile(){const p=globalThis.assignmentState.profile;if(!p||!p.active||p.role==="Social Media Manager")throw Error("Unauthorized");return p;}':
      p.endsWith('/form-options')?"export const loadFormOptions=async()=>({statuses:['Active'],opportunityTypes:['Sell'],propertyTypes:['Apartment'],amenities:[],amenityOptions:[],currencies:['LKR'],platforms:[],statusChangeOptions:[]});":
      p.endsWith('/complexes-server')?'export const loadComplexOptions=async()=>[];':
      p.endsWith('/social-status')?'export const loadSocialMediaStatus=async()=>null;':
      p.endsWith('/property-document-storage')?'export const propertyDocumentsConfigured=()=>false;':
      p.endsWith('/photos')?'export const isDriveConfigured=()=>false;export async function listPropertyPhotos(){return []};export async function downloadPhoto(){return Buffer.alloc(0)};':
      p.endsWith('/resize')?'export async function resizeToJpeg(value){return value};':
      p.endsWith('/saved-order')?'export async function withSavedOrder(db,id,photos){return photos};':
      'export const createClient=async()=>globalThis.assignmentState.db;',loader:'js'}));
  }}]});
const api=createRequire(import.meta.url)(output),a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222';
let state,checks=0;const equal=(a,b)=>{assert.deepEqual(a,b);checks++;};
function reset(){
  state=globalThis.assignmentState={profile:{id:a,role:'User',display_name:'Creator',active:true},calls:[],paths:[],queries:[],
    property:{id:'property',ref_no:'C7-100',property_type:'Apartment',opportunity_type:'Sell',city:'Colombo',created_by:a,created_by_name:'Creator',assigned_user_id:b,assignment_version:2,amenities:[],contact_name:'Seller',contact_phone_1:'0779999999'},
    profiles:[{id:a,display_name:'Creator',mobile_number:'0770000001',active:true,role:'User'},{id:b,display_name:'Assigned',mobile_number:'0770000002',active:true,role:'User'}]};
  state.db={rpc:async(name,args)=>{state.calls.push({name,args});return {data:name==='property_assignment_users'?state.profiles.map(row=>({id:row.id,name:row.display_name,phone:row.mobile_number})):{userId:args.p_user,version:3},error:state.error?{message:state.error}:null};},from(table){const filters=[];const chain={
    select(){return chain;},eq(key,value){filters.push([key,value]);return chain;},in(key,value){filters.push([key,value]);return chain;},neq(){return chain;},is(){return chain;},order(){return chain;},limit(){return chain;},
    async maybeSingle(){state.queries.push({table,filters});return {data:table==='properties'?state.property:table==='profiles'?state.profiles.find(row=>filters.every(([key,value])=>Array.isArray(value)?value.includes(row[key]):row[key]===value))??null:null,error:null};},
  };return chain;}};
}
reset();let contact=await api.loadPropertyStaffContact(state.property);equal(contact,{name:'Assigned',phone:'0770000002'});equal(state.queries[0].filters.find(([key])=>key==='id')[1],b);
state.profiles[1].mobile_number='0770000003';equal((await api.loadPropertyStaffContact(state.property)).phone,'0770000003');
let modal=await api.getPropertyModalData('C7-100',true);equal(modal.ok,true);equal(modal.data.canEdit,false);equal(modal.data.canAssign,true);equal(modal.data.editReady,true);equal(modal.data.initialValues,{});equal(modal.data.assignment.userId,b);
const fields=modal.data.details.sections.flatMap(s=>s.fields);equal(fields.find(f=>f.label==='Staff contact').value,'Assigned');equal(fields.find(f=>f.label==='Staff phone').href,'tel:0770000003');equal(fields.find(f=>f.label==='Name').value,'Seller');equal(fields.find(f=>f.label==='Created by').value,'Creator');
let pdf=await api.loadPropertyPdfData('C7-100','client');equal(pdf.contact,{name:'Assigned',phone:'0770000003'});
state.queries=[];pdf=await api.loadPropertyPdfData('C7-100','agent');equal(pdf.contact,null);equal(state.queries.some(q=>q.table==='profiles'),false);
state.property.assigned_user_id=null;equal(await api.loadPropertyStaffContact(state.property),{name:'Creator',phone:'0770000001'});
state.property.created_by=null;equal(await api.loadPropertyStaffContact(state.property),{name:'Creator',phone:'0770000001'});
state.property.assigned_user_id=b;state.profiles[1].active=false;equal(await api.loadPropertyStaffContact(state.property),null);pdf=await api.loadPropertyPdfData('C7-100','client');equal(pdf.contact.phone,pdf.company.phone);
reset();state.profile={id:b,role:'User',display_name:'Assigned',active:true};modal=await api.getPropertyModalData('C7-100',true);equal(modal.data.canAssign,true);equal(modal.data.canEdit,false);
state.profile={id:'stranger',role:'User',display_name:'Other',active:true};state.calls=[];modal=await api.getPropertyModalData('C7-100',true);equal(modal.data.canAssign,false);equal(modal.data.assignment,null);equal(state.calls.some(c=>c.name==='property_assignment_users'),false);
state.profile={id:'admin',role:'Admin',display_name:'Admin',active:true};modal=await api.getPropertyModalData('C7-100',true);equal(modal.data.canAssign,true);equal(modal.data.canEdit,true);
reset();equal((await api.assignPropertyUser('C7-100',b,2)).ok,true);equal(state.calls,[{name:'assign_property_user',args:{p_ref:'C7-100',p_user:b,p_expected_version:2}}]);equal(state.paths.includes('/app/properties/C7-100'),true);
for(const args of [['bad-ref',b,2],['C7-100','forged',2],['C7-100',b,-1],['C7-100',b,1.5]]){reset();equal((await api.assignPropertyUser(...args)).ok,false);equal(state.calls.length,0);}
reset();state.error='Assignment changed. Refresh the property before saving';equal((await api.assignPropertyUser('C7-100',b,2)).error,state.error);equal(state.paths,[]);
for(const profile of [null,{id:a,active:false,role:'User'},{id:a,active:true,role:'Social Media Manager'}]){reset();state.profile=profile;equal((await api.assignPropertyUser('C7-100',b,2)).ok,false);equal(state.calls.length,0);}
console.log(`Property assignment actions passed ${checks} checks: scoped editor access, assignee-first contacts, current profile phone, creator fallback, separate seller details, client/agent PDF privacy, action validation, errors and refreshes.`);
