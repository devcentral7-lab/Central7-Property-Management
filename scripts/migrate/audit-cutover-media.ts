/** GET/list-only Drive audit. Does not move, create, download or delete files. */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { type ExecutionPlan } from './cutover-execution-plan.js';
import { readSnapshot } from './cutover-snapshot.js';
import { newRunDirectory,safeError,writePrivateJson,type Row } from './cutover-safety.js';

const directory=process.argv.find(v=>v.startsWith('--plan='))?.slice(7);
if(!directory||process.argv.length!==3)throw new Error('Use --plan=<committed-plan-directory>');
const plan=JSON.parse(fs.readFileSync(path.join(directory,'plan.json'),'utf8')) as ExecutionPlan;
const before=readSnapshot(plan.snapshot_directory),run=newRunDirectory('migration-media-audits');
const settings=(file:string)=>{
  const result:Record<string,string>={};
  for(const line of fs.existsSync(file)?fs.readFileSync(file,'utf8').split(/\r?\n/):[]) {
    const match=/^([A-Z_0-9]+)=(.*)$/.exec(line.trim());if(!match)continue;
    let value=match[2].trim();if((value.startsWith('"')&&value.endsWith('"'))||(value.startsWith("'")&&value.endsWith("'")))value=value.slice(1,-1);result[match[1]]=value;
  }
  return result;
};
const root={...settings('.env'),...settings('.env.local')},web={...settings('web/.env'),...settings('web/.env.local')};
const credential=web.GOOGLE_SERVICE_ACCOUNT_JSON||root.GOOGLE_SERVICE_ACCOUNT_JSON;
const rootId=web.PHOTOS_ROOT_FOLDER_ID||root.PHOTOS_ROOT_FOLDER_ID;
if(!credential||!rootId)throw new Error('Drive audit credentials/root not configured');
const require=createRequire(path.resolve('web/package.json'));
const {google}=require('googleapis') as typeof import('../../web/node_modules/googleapis/build/src/index.js');
const credentials=JSON.parse(credential.trim().startsWith('{')?credential:fs.readFileSync(credential,'utf8'));
const drive=google.drive({version:'v3',auth:new google.auth.GoogleAuth({credentials,scopes:['https://www.googleapis.com/auth/drive.readonly']})});
const esc=(v:string)=>v.replace(/\\/g,'\\\\').replace(/'/g,"\\'");
const list=async(parent:string,foldersOnly=false)=>{
  const files:Row[]=[];let pageToken:string|undefined;
  do {
    const res=await drive.files.list({q:`'${esc(parent)}' in parents and trashed=false${foldersOnly?" and mimeType='application/vnd.google-apps.folder'":''}`,
      pageSize:1000,pageToken,supportsAllDrives:true,includeItemsFromAllDrives:true,fields:'nextPageToken,incompleteSearch,files(id,name,mimeType,createdTime,modifiedTime,size,md5Checksum,parents,capabilities(canDownload))'},{timeout:30000});
    if(res.data.incompleteSearch)throw new Error('Drive returned incomplete search');files.push(...res.data.files as Row[]);pageToken=res.data.nextPageToken??undefined;
  }while(pageToken);return files;
};
try {
  const rootMeta=(await drive.files.get({fileId:rootId,supportsAllDrives:true,fields:'id,mimeType,trashed,capabilities(canListChildren,canAddChildren)'},{timeout:30000})).data;
  const legacyId=/const PHOTOS_ROOT_FOLDER_ID\s*=\s*'([^']+)'/.exec(fs.readFileSync('Script/Code.gs.txt','utf8'))?.[1];
  const folders=await list(rootId,true),byName=new Map<string,Row[]>();
  for(const folder of folders){const name=String(folder.name).toUpperCase();byName.set(name,[...(byName.get(name)??[]),folder]);}
  const coverage=plan.properties.map(p=>({ref_no:p.ref_no,folders:byName.get(String(p.ref_no))?.length??0}));
  const retired=new Set(plan.retired_property_ids),oldMedia=before.target['public.property_media'].filter(m=>retired.has(String(m.property_id)));
  const collisions:Row[]=[];
  for(const ref of plan.collision_refs) {
    const propertyBefore=before.target['public.properties'].find(p=>p.ref_no===ref);
    const associated=oldMedia.filter(m=>m.property_id===propertyBefore?.id),known=new Set(associated.map(m=>m.drive_file_id));
    const childFiles:Row[]=[];
    for(const folder of byName.get(ref)??[])childFiles.push(...await list(String(folder.id)));
    const images=childFiles.filter(f=>String(f.mimeType).startsWith('image/'));
    collisions.push({ref_no:ref,folders:byName.get(ref)?.length??0,images:images.length,nested_folders:childFiles.filter(f=>f.mimeType==='application/vnd.google-apps.folder').length,
      archived_media_rows:associated.length,still_listed_archived_media:childFiles.filter(f=>known.has(f.id)).length,
      unsupported_image_formats:images.filter(f=>!['image/jpeg','image/jpg','image/png','image/webp','image/gif'].includes(String(f.mimeType))).length,
      // Metadata can locate a provenance risk, but cannot prove the photographed property.
      images_created_after_test_listing:images.filter(f=>Date.parse(String(f.createdTime))>=Date.parse(String(propertyBefore?.created_at))).length});
  }
  const financeRoot=String(before.target['finance.drive_settings'][0]?.folder_id??'');
  const finance=financeRoot?(await drive.files.get({fileId:financeRoot,supportsAllDrives:true,fields:'mimeType,trashed,capabilities(canListChildren,canAddChildren)'},{timeout:30000})).data:null;
  const duplicates=[...byName].filter(([name,rows])=>rows.length>1&&/^C7-\d+$/.test(name)).map(([ref,rows])=>({ref_no:ref,folders:rows.length}));
  const duplicateDetails:Row[]=[];
  for(const duplicate of duplicates) {
    const selected=(await drive.files.list({q:`'${esc(rootId)}' in parents and name='${esc(duplicate.ref_no)}' and mimeType='application/vnd.google-apps.folder' and trashed=false`,pageSize:1,supportsAllDrives:true,includeItemsFromAllDrives:true,fields:'files(id)'},{timeout:30000})).data.files?.[0]?.id;
    const group:Row[]=[];
    for(const folder of byName.get(duplicate.ref_no)??[]) {
      const children=await list(String(folder.id));group.push({selected_by_app:folder.id===selected,images:children.filter(c=>String(c.mimeType).startsWith('image/'))});
    }
    const selectedImages=(group.find(g=>g.selected_by_app)?.images??[]) as Row[];
    const alternativeImages=group.filter(g=>!g.selected_by_app).flatMap(g=>g.images as Row[]);
    const selectedChecksums=new Set(selectedImages.map(f=>f.md5Checksum).filter(Boolean));
    duplicateDetails.push({ref_no:duplicate.ref_no,folders:group.length,selected_images:selectedImages.length,alternative_images:alternativeImages.length,
      alternative_images_with_distinct_checksum:alternativeImages.filter(f=>f.md5Checksum&&!selectedChecksums.has(f.md5Checksum)).length});
  }
  const result={read_only:true,completed_at:new Date().toISOString(),scope:'Complete root folder inventory; file metadata in all 32 conflicting-reference folders and all duplicate-reference folders. No image-content or all-property file scan.',
    root_matches_legacy:rootId===legacyId,web_project_matches_migrated_database:(web.NEXT_PUBLIC_SUPABASE_URL||web.SUPABASE_URL)===root.SUPABASE_URL,
    photo_root_available:rootMeta.mimeType==='application/vnd.google-apps.folder'&&!rootMeta.trashed,finance_root:finance,
    folder_inventory:{total:folders.length,properties_with_folder:coverage.filter(p=>p.folders>0).length,properties_without_folder:coverage.filter(p=>p.folders===0).length,duplicates},
    coverage,duplicate_folder_details:duplicateDetails,collision_media:collisions,provenance_warning:'Archived media associations can be legitimate legacy photos or test uploads. Metadata alone cannot decide; reference-based galleries still list files in shared folders.'};
  writePrivateJson(path.join(run,'media-audit.json'),result);
  console.log(JSON.stringify({report:run,root_matches_legacy:result.root_matches_legacy,web_project_matches_migrated_database:result.web_project_matches_migrated_database,photo_root_available:result.photo_root_available,
    folder_inventory:result.folder_inventory,duplicate_folder_details:duplicateDetails,collision_media:{refs:collisions.length,archived_media_rows:oldMedia.length,still_listed_archived_media:collisions.reduce((n,r)=>n+Number(r.still_listed_archived_media),0),images_created_after_test_listing:collisions.reduce((n,r)=>n+Number(r.images_created_after_test_listing),0)},finance_root:finance},null,2));
}catch(error){writePrivateJson(path.join(run,'FAILED.json'),{complete:false,error:safeError(error)});console.error(safeError(error));process.exitCode=1;}
