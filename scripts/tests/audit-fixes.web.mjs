/** Real helpers/Drive adapter/actions with synthetic services; no network or database. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
const root=fileURLToPath(new URL('../../',import.meta.url)),web=path.join(root,'web'),tmp=await fs.mkdtemp(path.join(os.tmpdir(),'central7-audit-fixes-'));
let checks=0;const eq=(a,b)=>{assert.deepEqual(a,b);checks++;};
const state=globalThis.auditFixesTest={hidden:['hidden-photo'],role:'Admin',calls:[],paths:[],rpcError:null,visibilityError:null};
const meta={
  'folder-a':{id:'folder-a',name:'C7-8660',parents:['root']},'folder-z':{id:'folder-z',name:'C7-8660',parents:['root']},
  'a-photo':{id:'a-photo',name:'a.jpg',mimeType:'image/jpeg',parents:['folder-a']},'z-photo':{id:'z-photo',name:'z.jpg',mimeType:'image/jpeg',parents:['folder-z']},
  'hidden-photo':{id:'hidden-photo',name:'hidden.jpg',mimeType:'image/jpeg',parents:['folder-a']},
  'pdf':{id:'pdf',name:'bill.pdf',mimeType:'application/pdf',parents:['folder-z']},
  'copy':{id:'copy',name:'copy.jpg',mimeType:'image/jpeg',parents:['folder-z'],md5Checksum:'same-content',size:'123'},
  'outside':{id:'outside',name:'x.jpg',mimeType:'image/jpeg',parents:['another-root']},
};
const drive=globalThis.auditFixesDrive={files:{
  list:async(q)=>{
    state.calls.push(q);
    if(q.q.includes("'root' in parents"))return {data:q.pageToken?{files:[meta['folder-a']]}:{files:[meta['folder-z']],nextPageToken:'next'}};
    if(q.q.includes("'folder-a' in parents"))return {data:{files:[meta['a-photo'],meta['hidden-photo']]}};
    if(q.q.includes("'folder-z' in parents"))return {data:{files:[meta['z-photo'],meta['a-photo'],meta.pdf,...(meta['a-photo'].md5Checksum?[meta.copy]:[])]}};
    throw Error('Unexpected Drive query');
  },get:async({fileId})=>({data:meta[fileId]??{}}),
  create:async()=>{throw Error('Read audit must not create Drive files');},
  update:async()=>{throw Error('Read audit must not mutate Drive files');},
}};
process.env.GOOGLE_SERVICE_ACCOUNT_JSON='{}';process.env.PHOTOS_ROOT_FOLDER_ID='root';
await build({absWorkingDir:web,outfile:path.join(tmp,'test.cjs'),bundle:true,platform:'node',format:'cjs',
  stdin:{resolveDir:web,contents:`export * from './src/lib/drive/photos';export {creatorFilter} from './src/lib/property-ownership';export {opportunityLabel,opportunityChoiceLabel,allowedListingOpportunity} from './src/lib/opportunity';export {loadFormOptions} from './src/lib/form-options';export {OPPORTUNITY_TYPES} from './src/lib/constants';export {reviewLegacyWork} from './src/app/app/work-review/actions';`},
  plugins:[{name:'services',setup(b){
    b.onResolve({filter:/^(googleapis|@\/lib\/supabase\/admin|@\/lib\/supabase\/server|@\/lib\/auth|@\/lib\/lookup-cache|next\/cache)$/},a=>({path:a.path,namespace:'fake'}));
    b.onLoad({filter:/.*/,namespace:'fake'},({path:p})=>({contents:p==='googleapis'?`export const google={auth:{GoogleAuth:class{}},drive:()=>globalThis.auditFixesDrive};`:
      p==='@/lib/supabase/admin'?`export const createAdminClient=()=>({rpc:async()=>({data:globalThis.auditFixesTest.hidden,error:globalThis.auditFixesTest.visibilityError})});`:
      p==='@/lib/auth'?`export const requireProfile=async()=>({id:'admin',role:globalThis.auditFixesTest.role});`:
      p==='@/lib/lookup-cache'?`export const loadLookupSnapshot=async()=>({form_lists:[{key:'opportunity_types',value:['Sell','Rent Out','Buy','Rent Wanted']}]});`:
      p==='next/cache'?`export const revalidatePath=p=>globalThis.auditFixesTest.paths.push(p);`:
      `export const createClient=async()=>({rpc:async(name,args)=>{globalThis.auditFixesTest.calls.push({name,args});return {error:globalThis.auditFixesTest.rpcError};}});`}));
  }}]});
const api=createRequire(import.meta.url)(path.join(tmp,'test.cjs'));
eq(await api.findPropertyFolderIds('c7-8660'),['folder-a','folder-z']);
eq(await api.findPropertyFolderId('C7-8660'),'folder-a');
eq((await api.listPropertyPhotos('C7-8660')).map(p=>p.id),['a-photo','z-photo']);
eq((await api.listPropertyAttachments('C7-8660')).map(p=>p.id),['a-photo','z-photo','pdf']);
meta['a-photo'].md5Checksum='same-content';meta['a-photo'].size='123';
eq((await api.listPropertyPhotos('C7-8660')).map(p=>p.id),['a-photo','z-photo']);
eq((await api.assertFileInPropertyFolder('z-photo','C7-8660',true)).id,'z-photo');
await assert.rejects(()=>api.assertFileInPropertyFolder('outside','C7-8660',true),/not in this property/);checks++;
await assert.rejects(()=>api.assertFileInPropertyFolder('hidden-photo','C7-8660'),/not found/);checks++;
eq(await api.resolvePhotoRef('hidden-photo'),null);eq(await api.resolvePhotoRef('z-photo'),'C7-8660');
state.visibilityError={message:'Unavailable'};await assert.rejects(()=>api.listPropertyPhotos('C7-8660'),/verify photo visibility/);checks++;state.visibilityError=null;
eq(api.OPPORTUNITY_TYPES,['Sell','Rent Out','Buy','Rent Wanted']);
eq((await api.loadFormOptions()).opportunityTypes,['Sell','Rent Out']);
eq(['Sell','Rent Out'].map(api.opportunityChoiceLabel),['Sell','Rent']);
eq(api.allowedListingOpportunity('Buy'),false);eq(api.allowedListingOpportunity('Rent Wanted','Sell'),false);
eq(api.allowedListingOpportunity('Buy','Buy'),true);
eq(api.opportunityLabel('Buy'),'Wanted to buy');eq(api.opportunityLabel('Rent Wanted'),'Wanted to rent');
eq(api.creatorFilter('11111111-1111-4111-8111-111111111111','Legacy Name'),'created_by.eq.11111111-1111-4111-8111-111111111111,and(created_by.is.null,created_by_name.eq."Legacy Name")');
eq(api.creatorFilter(null,'Old "Name", X'),'and(created_by.is.null,created_by_name.eq."Old \\"Name\\", X")'.replaceAll('\\\\','\\'));
const form=new FormData();form.set('id','11111111-1111-4111-8111-111111111111');form.set('action','route');form.set('note','Confirmed client instructions');form.append('platform','Facebook');
for(const role of ['User','Social Media Manager']){state.role=role;eq((await api.reviewLegacyWork(form)).ok,false);}
state.role='Admin';state.rpcError={message:'Select the platforms confirmed for this request'};
eq((await api.reviewLegacyWork(form)).error,state.rpcError.message);state.rpcError=null;
eq((await api.reviewLegacyWork(form)).ok,true);eq(state.paths.length,5);
eq(state.calls.filter(c=>c.name==='review_legacy_work').at(-1).args.p_platforms,['Facebook']);
console.log(`Audit remediation web tests passed ${checks} checks: ownership filters, historical labels, all-folder reads, pagination, exclusions, membership and admin review actions.`);
