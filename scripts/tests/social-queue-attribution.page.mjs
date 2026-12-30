/** Actual card shared by the page: approver/completer and safe manager links. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
const root=fileURLToPath(new URL('../../',import.meta.url)),web=path.join(root,'web'),requireWeb=createRequire(path.join(web,'package.json'));
const out=await fs.mkdtemp(path.join(os.tmpdir(),'central7-queue-attribution-'));
await build({absWorkingDir:web,outfile:path.join(out,'card.cjs'),bundle:true,format:'cjs',platform:'node',jsx:'automatic',stdin:{resolveDir:web,contents:`export {QueueEntry} from './src/app/app/social-queue/queue-entry';`},plugins:[{name:'synthetic',setup(builder){
 builder.onResolve({filter:/^(\.\/queue-actions|\.\/ikman-queue-actions|@\/app\/app\/properties\/property-modal)$/},args=>({path:args.path,namespace:'mock'}));
 builder.onLoad({filter:/.*/,namespace:'mock'},({path:source})=>({loader:'jsx',resolveDir:web,contents:source==='./queue-actions'?`import React from 'react';export const QueueItemCard=({children,meta,readOnly})=><section data-readonly={readOnly}>{children}<footer>{meta}</footer></section>;`:source==='./ikman-queue-actions'?`export const IkmanQueueCompleteButton=()=>null;`:`import React from 'react';export const PropertyLink=({refNo,children})=><a href={'/app/properties/'+refNo}>{children}</a>;`}));
 builder.onResolve({filter:/^react(?:\/.*)?$/},args=>({path:requireWeb.resolve(args.path),external:true}));
 }}]});
const {QueueEntry}=createRequire(import.meta.url)(path.join(out,'card.cjs')),{renderToStaticMarkup}=requireWeb('react-dom/server');
const base={id:'queue',source_id:'queue',source:'social',ref_no:'C7-100',category:'republish',action:'Republish',approved_by:'Actual Approver',approved_at:'2026-12-27T08:00:00Z',completed_at:null,completed_by:null,platforms:['Facebook'],platform_dates:{},comment:null,owner_note:null,property:{city:'Queue City'}};
const render=(changes={},socialManager=false)=>renderToStaticMarkup(QueueEntry({row:{...base,...changes},socialManager,admin:!socialManager}));
let html=render();assert.match(html,/Actual Approver/);assert.doesNotMatch(html,/Keerthie or Sherden|Published by/);
html=render({completed_at:'2026-12-27T09:00:00Z',completed_by:'Actual Queue Operator'});assert.match(html,/Approved by -.*Actual Approver/s);assert.match(html,/Published by.*Actual Queue Operator/s);assert.match(html,/data-readonly="true"/);
html=render({completed_at:'2026-12-27T09:00:00Z'});assert.match(html,/Published by.*Not recorded/s);
html=render({approved_by:'System (automatic routing)'});assert.match(html,/Automatically routed/);assert.doesNotMatch(html,/Approved by|Published by/);
html=render({},true);assert.match(html,/Queue City/);assert.doesNotMatch(html,/href="\/app\/properties/);
html=render({source:'ikman',category:'ikman',completed_at:'2026-12-27T09:00:00Z',completed_by:'Ikman Publisher'},true);assert.match(html,/Republished by.*Ikman Publisher/s);assert.match(html,/Actual Approver/);
console.log('Social queue cards passed: separate actual approver/completer, honest unknown history, automatic routing, read-only archives and restricted manager links.');
