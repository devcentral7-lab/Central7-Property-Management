/** Selected-complex metadata only; no credentials or live database. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
const root=fileURLToPath(new URL('../../',import.meta.url));
const out=await fs.mkdtemp(path.join(os.tmpdir(),'central7-complex-amenities-'));
const bundle=path.join(out,'action.cjs');
await build({absWorkingDir:path.join(root,'web'),outfile:bundle,bundle:true,platform:'node',format:'cjs',
  stdin:{contents:"export {getApartmentComplexAmenities} from './src/app/app/properties/complex-actions';",resolveDir:path.join(root,'web')},
  plugins:[{name:'isolated-services',setup(builder){
    builder.onResolve({filter:/^(next\/navigation|@\/lib\/(auth|supabase\/server))$/},args=>({path:args.path,namespace:'mock'}));
    builder.onLoad({filter:/.*/,namespace:'mock'},({path:source})=>({contents:source==='next/navigation'?'export function unstable_rethrow(){}':source.endsWith('/auth')?"export async function requireProfile(){if(!globalThis.actor)throw Error('Unauthorized');return globalThis.actor;}":'export async function createClient(){return globalThis.database;}'}));
    builder.onResolve({filter:/^(\.\/|@\/)/},args=>({path:(args.path.startsWith('@/')?path.join(root,'web/src',args.path.slice(2)):path.resolve(args.resolveDir,args.path))+'.ts',namespace:'source'}));
    builder.onLoad({filter:/.*/,namespace:'source'},async({path:source})=>({contents:await fs.readFile(source,'utf8'),loader:'ts',resolveDir:path.dirname(source)}));
  }}]});
const {getApartmentComplexAmenities}=createRequire(import.meta.url)(bundle);
const id='11111111-1111-4111-8111-111111111111';
let queries=[],record={amenities:[' Gym ','Gym','Swimming Pool',''],contact_person_1:'Private contact'},failure=null;
globalThis.actor={role:'User',active:true};
globalThis.database={from(table){const query={table};queries.push(query);const chain={select(fields){query.fields=fields;return chain;},eq(key,value){query.filter=[key,value];return chain;},async maybeSingle(){return {data:record,error:failure};}};return chain;}};
assert.deepEqual(await getApartmentComplexAmenities(id),{ok:true,data:['Gym','Swimming Pool']});
assert.deepEqual(queries[0],{table:'apartment_complexes',fields:'amenities',filter:['id',id]});
record={amenities:null};assert.deepEqual(await getApartmentComplexAmenities(id),{ok:true,data:[]});
record=null;assert.equal((await getApartmentComplexAmenities(id)).ok,false);
failure={message:'Synthetic database failure'};assert.equal((await getApartmentComplexAmenities(id)).ok,false);
const count=queries.length;
assert.equal((await getApartmentComplexAmenities('invalid')).ok,false);
globalThis.actor={role:'Social Media Manager',active:true};assert.equal((await getApartmentComplexAmenities(id)).ok,false);
globalThis.actor=null;assert.equal((await getApartmentComplexAmenities(id)).ok,false);
assert.equal(queries.length,count,'Invalid and unauthorized lookups never query the database');
console.log('Complex amenities action passed: staff authorization, UUID validation, exact minimal selection, trimmed/deduplicated amenities, null/not-found/database failures and no private fields.');
