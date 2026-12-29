/** Render the real queue page with different approvers, completers and unknown history. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {existsSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
const root=fileURLToPath(new URL('../../',import.meta.url)),webRequire=createRequire(path.join(root,'web/package.json'));
const out=await fs.mkdtemp(path.join(os.tmpdir(),'central7-queue-attribution-')),bundle=path.join(out,'page.cjs');
await build({absWorkingDir:path.join(root,'web'),outfile:bundle,bundle:true,platform:'node',format:'cjs',jsx:'automatic',
 stdin:{contents:"export {default} from './src/app/app/social-queue/page';",resolveDir:path.join(root,'web')},
 plugins:[{name:'synthetic-page-services',setup(builder){
  builder.onResolve({filter:/^\.\/ikman-queue$/},()=>({path:'ikman-tab-stub',namespace:'mock'}));
  builder.onResolve({filter:/^(next\/(navigation|link)|@\/lib\/(auth|supabase\/server|ikman-republish)|@\/components\/(status-badge|live-filter-form|pager)|@\/app\/app\/(properties\/property-modal|social-queue\/queue-actions))$/},({path:source})=>({path:source,namespace:'mock'}));
  builder.onLoad({filter:/.*/,namespace:'mock'},({path:source})=>({loader:'jsx',resolveDir:path.join(root,'web'),contents:
   source==='ikman-tab-stub'?'export const IkmanQueue=()=>null;':source==='next/navigation'?'export function redirect(){throw Error("Redirect");}':
   source==='next/link'?"import React from 'react';export default function Link({href,children}){return <a href={href}>{children}</a>;}":
   source.endsWith('/auth')?'export const requireProfile=async()=>globalThis.queueProfile??({role:"Admin"});export const canAccessSocialQueue=async()=>true;':
   source.endsWith('/supabase/server')?'export const createClient=async()=>globalThis.queueDatabase;':
   source.endsWith('/ikman-republish')?'export const statusChangeLabel=value=>value;':
   source.endsWith('/pager')?'export const pageFromParam=()=>1;export const Pager=()=>null;':
   source.endsWith('/status-badge')?'export const StatusBadge=()=>null;':
   source.endsWith('/live-filter-form')?"import React from 'react';export const LiveFilterForm=({children})=><form>{children}</form>;":
   source.endsWith('/property-modal')?"import React from 'react';export const PropertyLink=({refNo,children})=><a href={'/app/properties/'+refNo}>{children}</a>;":
   "import React from 'react';export const QueueItemCard=({meta,children})=><section>{children}<footer>{meta}</footer></section>;"}));
  builder.onResolve({filter:/^react(?:-dom)?(?:\/.*)?$/},args=>({path:webRequire.resolve(args.path),external:true}));
  builder.onResolve({filter:/^(\.\/|@\/)/},args=>{const base=args.path.startsWith('@/')?path.join(root,'web/src',args.path.slice(2)):path.resolve(args.resolveDir,args.path);return {path:base+(existsSync(base+'.tsx')?'.tsx':'.ts'),namespace:'source'};});
  builder.onLoad({filter:/.*/,namespace:'source'},async({path:source})=>({contents:await fs.readFile(source,'utf8'),loader:'tsx',resolveDir:path.dirname(source)}));
 }}]});
const Page=createRequire(import.meta.url)(bundle).default,{renderToStaticMarkup}=webRequire('react-dom/server');let fixture,selected;
globalThis.queueDatabase={from(table){const q={select(value){if(table==='social_media_queue')selected=value;return q;},not(){return q;},is(){return q;},match(){return q;},order(){return q;},async in(){assert.equal(table,'social_queue_listing_summaries');return {data:[{ref_no:fixture.ref_no,city:'Queue City',property_type:'Apartment',opportunity_type:'Sell',status:'Active'}],error:null};},async range(){return {data:[fixture],count:1,error:null};}};return q;}};
const row={id:'queue',ref_no:'C7-100',approved_action:'Republish',approved_by:'Actual Approver',approved_at:'2026-12-27T08:00:00Z',completed_at:null,completed_by:null,requested_platforms:['Facebook'],platform_dates:{},comment:null,property:null};
const render=async(changes)=>{fixture={...row,...changes};return renderToStaticMarkup(await Page({searchParams:Promise.resolve({tab:fixture.completed_at?'published':'pending'})}));};
let html=await render({});assert.match(html,/Actual Approver/);assert.doesNotMatch(html,/Keerthie or Sherden|Published by/);
html=await render({completed_at:'2026-12-27T09:00:00Z',completed_by:'Actual Queue Operator'});
assert.match(html,/Approved by -.*Actual Approver/s);assert.match(html,/Published by.*Actual Queue Operator/s);
html=await render({completed_at:'2026-12-27T09:00:00Z'});assert.match(html,/Published by.*Not recorded/s);
html=await render({approved_by:'System (automatic routing)'});assert.match(html,/Automatically routed/);assert.doesNotMatch(html,/Approved by|Published by/);
assert.match(selected,/completed_by/);
globalThis.queueProfile={role:'Social Media Manager'};
html=await render({});assert.match(html,/Queue City/);assert.doesNotMatch(html,/href="\/app\/properties/);
assert.doesNotMatch(selected,/property:properties/,'Managers receive only the safe card summary, without listing access');
console.log('Social queue page passed: real approver, separate completer, no premature publisher, honest unknown history and automatic routing.');
