/** Read-only live photo adapter verification. No file content or write methods. */
import assert from 'node:assert/strict';
import { loadEnvFile } from '../migrate/load-env.js';
import { verifyProjects,env,writePrivateJson,safeError } from '../migrate/cutover-safety.js';
import { findPropertyFolderIds,listPropertyPhotos,assertFileInPropertyFolder,resolvePhotoRef } from '../../web/src/lib/drive/photos.js';
const backup=process.argv.find(v=>v.startsWith('--backup='))?.slice(9);if(!backup)throw new Error('--backup required');
loadEnvFile('web/.env.local');loadEnvFile();loadEnvFile('.env.local');
verifyProjects(env('LEGACY_SUPABASE_URL'),env('SUPABASE_URL'),env('DATABASE_URL'));
try {
  const folders=await findPropertyFolderIds('C7-8660');assert.equal(folders.length,2);
  const photos=await listPropertyPhotos('C7-8660');assert.equal(photos.length,6);assert.equal(new Set(photos.map(p=>p.id)).size,6);
  for(const photo of photos) {await assertFileInPropertyFolder(photo.id,'C7-8660',true);assert.equal(await resolvePhotoRef(photo.id),'C7-8660');}
  const sameContent=await listPropertyPhotos('C7-10734');assert.equal(sameContent.length,5);
  const result={passed:true,read_only:true,verified_at:new Date().toISOString(),distinct_photo_ref:'C7-8660',matching_folders:2,visible_unique_images:photos.length,
    identical_copy_ref:'C7-10734',identical_copies_deduplicated:true,file_membership_and_proxy_resolution_verified:true,drive_writes:0};
  writePrivateJson(`${backup}/audit-fixes-photos-${Date.now()}.json`,result);console.log(JSON.stringify(result));
}catch(error){console.error(safeError(error));process.exitCode=1;}
