/** Real Quick Search action and result filters with synthetic services. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
const root=fileURLToPath(new URL('../../',import.meta.url)),web=path.join(root,'web');
const output=path.join(await fs.mkdtemp(path.join(os.tmpdir(),'central7-quick-search-')),'test.cjs');
const state=globalThis.quickSearchState={signedIn:true,configured:false,aiCalls:0,lookupCalls:0};
await build({absWorkingDir:web,outfile:output,bundle:true,platform:'node',format:'cjs',
  stdin:{resolveDir:web,contents:"export {searchPropertiesByParagraph} from './src/app/app/properties/search-actions';export * from './src/lib/property-search-filters';"},
  plugins:[{name:'services',setup(builder){
    builder.onResolve({filter:/^@\/lib\/(auth|cities-server|complexes-server|form-options|gemini\/extract-property|supabase\/server)$/},({path:p})=>({path:p,namespace:'mock'}));
    builder.onLoad({filter:/.*/,namespace:'mock'},({path:p})=>({contents:
      p.endsWith('/auth')?"export async function requireProfile(){if(!globalThis.quickSearchState.signedIn)throw Error('Unauthorized');return {role:'User'};}":
      p.endsWith('/extract-property')?"export const isGeminiConfigured=()=>globalThis.quickSearchState.configured;export async function extractPropertyFieldsWithGemini(){globalThis.quickSearchState.aiCalls++;return {fields:{property_type:'House',city:'Kandy',price_total:'150000'},notes:[]};}":
      p.endsWith('/cities-server')?"export async function loadCities(){globalThis.quickSearchState.lookupCalls++;return ['Kandy'];}":
      p.endsWith('/complexes-server')?"export async function loadComplexOptions(){globalThis.quickSearchState.lookupCalls++;return [];}":
      p.endsWith('/form-options')?"export async function loadFormOptions(){globalThis.quickSearchState.lookupCalls++;return {};}":
      "export async function createClient(){throw Error('Reference parsing should not query the database');}",loader:'js'}));
  }}]});
const api=createRequire(import.meta.url)(output);let checks=0;
const equal=(actual,expected)=>{assert.deepEqual(actual,expected);checks++;};
for(const [text,refs] of [
  ['11354',['C7-11354']],[' C7-11354 ',['C7-11354']],['c711354',['C7-11354']],
  ['11354\n11355',['C7-11354','C7-11355']],['11354, C7-11355; 11354',['C7-11354','C7-11355']],
  ['C7-11354 | 11355 / c7-11356',['C7-11354','C7-11355','C7-11356']],['12345678',['C7-12345678']],
]){
  equal(await api.searchPropertiesByParagraph(text),{ok:true,filters:{refs:refs.join(','),status:''}});
  const constraints=[];const query=new Proxy({}, {get:(_,method)=>(...args)=>{constraints.push([method,...args]);return query;}});
  const filters=api.searchFiltersFromParams({refs:refs.join(','),status:''});api.applySearchFilters(query,filters);
  equal(constraints,[['in','ref_no',refs]]);
  const params=new URLSearchParams();api.appendSearchFilters(params,filters);equal(params.get('refs'),refs.join(','));equal(params.has('status'),true);equal(params.get('status'),'');
}
equal(state.aiCalls,0);equal(state.lookupCalls,0);
equal(api.extractPropertyRefNos('3 bedroom house in Kandy, 150000 per month, phone 0771234567'),[]);
equal(api.extractPropertyRefNos('Apartment C7-11354 costs 150000 and has 3 bedrooms'),['C7-11354']);
equal(api.looksLikeRefList('Apartment C7-11354 costs 150000 and has 3 bedrooms',['C7-11354']),false);
equal(api.extractPropertyRefNos(Array.from({length:305},(_,i)=>String(10000+i)).join('\n')).length,300);
state.configured=true;const description=await api.searchPropertiesByParagraph('3 bedroom house in Kandy, 150000 per month, phone 0771234567');
equal(description.ok,true);equal(description.filters.refs,undefined);equal(description.filters.property_type,'House');equal(state.aiCalls,1);
state.signedIn=false;equal((await api.searchPropertiesByParagraph('11354')).ok,false);
console.log(`Quick Search passed ${checks} checks: bare/prefixed/mixed refs, exact all-status matches, duplicate removal, export/pagination filters, list limit, paragraph-number safety and authorization.`);
