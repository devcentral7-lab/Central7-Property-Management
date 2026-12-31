/** Actual property popup and assignment editor with synthetic server services. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {build} from 'esbuild';
const root=fileURLToPath(new URL('../../',import.meta.url)),web=path.join(root,'web'),require=createRequire(path.join(web,'package.json'));
const {chromium}=await import(pathToFileURL(process.argv[2]).href),out=await fs.mkdtemp(path.join(os.tmpdir(),'central7-assignment-browser-'));
const mocks={
  navigation:'export const useRouter=()=>({refresh(){window.refreshed=(window.refreshed||0)+1},push(){}});',
  dynamic:'export default function dynamic(){return ()=> <div data-testid="full-property-editor">Full property editor</div>}',
  form:'export const PropertyForm=()=>null;',
  modal:`import {buildPropertyDetails} from '@/lib/property-details';
    export async function getPropertyModalData(ref,edit){const admin=location.search.includes('admin'),stranger=location.search.includes('stranger'),canAssign=!stranger;
      const id=window.assigned||'',person=window.users.find(u=>u.id===id)||window.users[0];
      return {ok:true,data:{refNo:ref,headline:'Apartment',canEdit:admin,canAssign,editReady:edit&&(admin||canAssign),assignment:edit&&canAssign?{userId:id||null,version:window.version,users:window.users}:null,
      details:buildPropertyDetails({ref_no:ref,property_type:'Apartment',opportunity_type:'Sell',status:'Active',created_by_name:'Creator',contact_name:'Seller',contact_phone_1:'0779999999',amenities:[]},{staffContact:{name:person.name,phone:person.phone}}),
      comments:null,internalComments:null,canChangeStatus:false,canManagePhotos:false,canManageDocuments:false,restrictedView:false,options:{platforms:[]},complexes:[],lastPlatforms:[],initialAmenities:[],initialValues:{}}};}`,
  assignment:`export async function assignPropertyUser(ref,user,version){window.saves.push({ref,user,version});await new Promise(r=>setTimeout(r,80));if(location.search.includes('error'))return {ok:false,error:'Assignment changed. Refresh the property before saving'};window.assigned=user;window.version++;return {ok:true,data:{userId:user,version:window.version}}}`,
  activity:'export const ActivityButton=()=>null;',pdf:'export const ExportPdfButton=()=>null;',share:'export const SharePdfButton=()=>null;',status:'export const UpdateStatusButton=()=>null;',photos:'export const PropertyPhotosPanel=()=>null;',documents:'export const PropertyDocumentsPanel=()=>null;',
};
await build({absWorkingDir:web,outfile:path.join(out,'app.js'),bundle:true,platform:'browser',format:'iife',jsx:'automatic',
  stdin:{resolveDir:web,loader:'tsx',contents:`import React from 'react';import {createRoot} from 'react-dom/client';import {PropertyModalProvider,usePropertyModal} from './src/app/app/properties/property-modal';
    window.saves=[];window.assigned=null;window.version=0;window.users=[{id:'creator',name:'Creator',phone:'0770000001'},{id:'other',name:'Assigned User',phone:'0770000002'},{id:'no-phone',name:'Missing Phone',phone:null}];
    function Demo(){const modal=usePropertyModal();return <button onClick={()=>modal.openView('C7-100')}>Open property</button>};createRoot(document.getElementById('root')).render(<PropertyModalProvider><Demo/></PropertyModalProvider>);`},
  plugins:[{name:'services',setup(b){
    b.onResolve({filter:/^next\/(navigation|dynamic)$/},({path:p})=>({path:p.split('/')[1],namespace:'mock'}));
    b.onResolve({filter:/^(\.\/|@\/app\/app\/properties\/)/},({path:p})=>{
      const file=p.split('/').at(-1),name=({'modal-actions':'modal','assignment-actions':'assignment','activity-button':'activity','export-pdf-button':'pdf','share-pdf-button':'share','update-status-button':'status','property-photos-panel':'photos','property-documents-panel':'documents','property-form':'form'})[file];
      if(name)return {path:name,namespace:'mock'};
    });
    b.onLoad({filter:/.*/,namespace:'mock'},({path:p})=>({contents:mocks[p],loader:'tsx',resolveDir:web}));
  }}]});
const styles=await require('postcss')([require('@tailwindcss/postcss')()]).process(await fs.readFile(path.join(web,'src/app/globals.css'),'utf8'),{from:path.join(web,'src/app/globals.css')});
const server=http.createServer(async(req,res)=>{if(req.url.startsWith('/app.js')){res.setHeader('Content-Type','text/javascript');res.end(await fs.readFile(path.join(out,'app.js')));}else if(req.url.startsWith('/style.css')){res.setHeader('Content-Type','text/css');res.end(styles.css);}else{res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><main style="padding:20px"><div id="root"></div></main><script src="/app.js"></script></body></html>');}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const browser=await chromium.launch({headless:true,executablePath:process.env.CRM_TEST_BROWSER});
try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),base='http://127.0.0.1:'+server.address().port,errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(10000);
  await page.goto(base);await page.getByRole('button',{name:'Open property'}).click();await page.getByRole('button',{name:'Assign a User',exact:true}).click();
  const editor=page.getByRole('region',{name:'Staff assignment'}),select=editor.getByLabel('Assigned user'),save=editor.getByRole('button',{name:'Save Assignment'});
  await editor.waitFor();assert.equal(await page.getByTestId('full-property-editor').count(),0);assert.equal(await save.isDisabled(),true,'Unchanged assignment cannot be submitted');assert.equal(await select.locator('option[value="no-phone"]').getAttribute('disabled'),'','A missing phone disables that staff option');
  await select.selectOption('other');await editor.getByText('Staff phone: 0770000002',{exact:true}).waitFor();await save.click();await editor.getByRole('status').getByText('Staff contact updated.').waitFor();assert.deepEqual(await page.evaluate(()=>window.saves),[{ref:'C7-100',user:'other',version:0}]);assert.equal(await save.isDisabled(),true);
  await page.getByRole('button',{name:'← Back to details'}).click();await page.getByRole('dialog').getByText('Assigned User',{exact:true}).waitFor();assert.equal(await page.getByRole('link',{name:'0770000002',exact:true}).getAttribute('href'),'tel:0770000002');await page.getByRole('dialog').getByText('Seller',{exact:true}).waitFor();await page.getByRole('dialog').getByText('Creator',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Assign a User',exact:true}).click();await select.selectOption('');await save.click();await editor.getByRole('status').waitFor();assert.equal((await page.evaluate(()=>window.saves)).at(-1).version,1);assert.equal((await page.evaluate(()=>window.saves)).at(-1).user,null);
  await editor.screenshot({path:path.join(out,'assignment-desktop.png')});await page.setViewportSize({width:390,height:844});assert.ok(await editor.evaluate(el=>el.scrollWidth<=el.clientWidth));await editor.screenshot({path:path.join(out,'assignment-mobile.png')});
  await page.goto(base+'?admin');await page.getByRole('button',{name:'Open property'}).click();await page.getByRole('button',{name:'Edit Listing',exact:true}).click();await editor.waitFor();await page.getByTestId('full-property-editor').waitFor();
  await page.goto(base+'?stranger');await page.getByRole('button',{name:'Open property'}).click();await page.getByRole('dialog').waitFor();assert.equal(await page.getByRole('button',{name:'Assign a User',exact:true}).count(),0);assert.equal(await page.getByRole('button',{name:'Edit Listing',exact:true}).count(),0);
  await page.goto(base+'?error');await page.getByRole('button',{name:'Open property'}).click();await page.getByRole('button',{name:'Assign a User',exact:true}).click();await select.selectOption('other');await save.click();await editor.getByRole('alert').getByText('Assignment changed. Refresh the property before saving').waitFor();assert.equal(await select.inputValue(),'other');assert.equal(await save.isEnabled(),true);
  assert.deepEqual(errors,[]);console.log('Property assignment browser passed: admin and user edit popups, contact preview, save/reset, updated staff call link, unchanged seller/creator, restricted full editing, unavailable phones, stale-save errors and mobile layout. Synthetic screenshots: '+out);
}finally{await browser.close();server.close();}
