/** Real property form/document panel in Chromium; synthetic actions only. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {existsSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {build} from 'esbuild';
const root=fileURLToPath(new URL('../../',import.meta.url)),webRequire=createRequire(path.join(root,'web/package.json'));
const {chromium}=await import(process.argv[2]?pathToFileURL(process.argv[2]).href:'playwright-core');
const out=await fs.mkdtemp(path.join(os.tmpdir(),'central7-documents-browser-'));
const mocks={
 navigation:`export {unstable_isUnrecognizedActionError} from 'next/dist/client/components/unrecognized-action-error';export const useRouter=()=>window.router;export const usePathname=()=>location.pathname;export const useSearchParams=()=>new URLSearchParams(location.search);`,
 cities:`export const useCities=()=>['Colombo 02','Kandy'];`,
 cityAction:`export const ensureCity=async(city)=>({ok:true,city});`,
 complex:`export async function getApartmentComplexAmenities(id){(window.complexReads??=[]).push(id);const behavior=window.complexBehavior?.[id]??{};await new Promise(resolve=>setTimeout(resolve,behavior.delay??0));return behavior.error?{ok:false,error:'Synthetic complex failure'}:{ok:true,data:window.complexAmenities[id]??[]};}`,
 agents:`export async function searchPropertyAgents(term){window.agentSearches.push(term);const behavior=window.agentBehavior?.[term]??{};await new Promise(resolve=>setTimeout(resolve,behavior.delay??0));return behavior.error?{ok:false,error:'Synthetic agent search failure'}:{ok:true,data:window.agentRows.filter(a=>[a.name,a.company_name,a.phone].some(v=>v.toLowerCase().includes(term.toLowerCase())))};}`,
 actions:`import {UnrecognizedActionError} from 'next/dist/client/components/unrecognized-action-error';export async function createProperty(){window.normalCreates++;return {ok:true};}export async function createPropertyForAttachmentUpload(data){window.requiredImage=data.get('required_image')?.name;if(window.staleCreate)throw new UnrecognizedActionError('Server action not found.');window.savedFields=Object.fromEntries(data);window.creates++;return {ok:true,data:{id:'property-1',ref_no:'C7-101'}};}export const extractPropertyFromParagraph=async()=>({ok:false,error:'Not used'});export const updateProperty=async(data)=>{if(window.staleEdit)throw new UnrecognizedActionError('Server action not found.');if(window.failEdit)throw Error('Synthetic edit failure');window.savedFields=Object.fromEntries(data);window.updates++;return {ok:true};};`,
 photo:`import {UnrecognizedActionError} from 'next/dist/client/components/unrecognized-action-error';export async function uploadPropertyPhotosAction(){window.photos++;if(window.stalePhoto)throw new UnrecognizedActionError('Server action not found.');return window.failPhoto?{ok:false,error:'Synthetic photo failure'}:{ok:true};}`,
 upload:`export async function uploadPropertyDocument(refNo,document){window.uploads.push({refNo,id:document.id,name:document.file.name,category:document.category});if(window.failDoc===document.file.name)throw Error('Synthetic upload failure');if(!window.documents.some(d=>d.id===document.id))window.documents.push({id:document.id,file_name:document.file.name,category:document.category,status:'ready',size_bytes:document.file.size,uploaded_by_name:'Owner',created_at:'2026-12-23T04:00:00Z'});}`,
 documents:`export async function listPropertyDocuments(){return {ok:true,data:{documents:window.documents,hasMore:false}};}export async function removePropertyDocument(id){window.documents=window.documents.filter(d=>d.id!==id);return {ok:true,data:null};}`,
};
await build({absWorkingDir:path.join(root,'web'),outfile:path.join(out,'app.js'),bundle:true,format:'iife',jsx:'automatic',nodePaths:[path.join(root,'web/node_modules')],tsconfigRaw:{compilerOptions:{jsx:'react-jsx'}},
 stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client';import {SOCIAL_MEDIA_PLATFORMS} from '@/lib/constants';import {PropertyForm} from '${path.join(root,'web/src/app/app/properties/new/property-form.tsx').replaceAll('\\','/')}';import {PropertyDocumentsPanel} from '${path.join(root,'web/src/app/app/properties/property-documents-panel.tsx').replaceAll('\\','/')}';
 window.creates=0;window.normalCreates=0;window.photos=0;window.updates=0;window.uploads=[];window.documents=[];window.router={push:(url)=>window.navigation=url,replace:()=>{},refresh:()=>{}};
 window.agentSearches=[];window.agentRows=[{id:'alpha',name:'Agent Alpha',company_name:'First Agency',phone:'077 987 6543',phone_2:'+94 77 444 5555',needs_review:false},{id:'beta',name:'Agent Beta',company_name:'Second Agency',phone:'0778889990',phone_2:'',needs_review:true}];
 const options={propertyTypes:['House','Land','Apartment'],opportunityTypes:['Sell','Rent Out'],contactTypes:['Direct','Partner'],currencies:['LKR','USD'],statuses:['Active'],amenities:['Gym','Swimming Pool','Generator'],amenityOptions:[],platforms:[...SOCIAL_MEDIA_PLATFORMS],furnished:['Not Furnished'],statusChangeOptions:[]};
 const complexes=[{id:'complex-a',name:'First Complex'},{id:'complex-b',name:'Second Complex'},{id:'complex-empty',name:'Empty Complex'}];window.complexAmenities={'complex-a':['gym','Swimming Pool','Private rooftop'],'complex-b':['Generator']};
 const values={property_type:'Land',opportunity_type:'Sell',contact_type:'Direct',contact_name:'Test Owner',contact_phone_1:'0771234567',city:'Colombo 02',land_size_perch:'10',price_total:'10000000',currency:'LKR'};
 if(location.search.includes('apartment-edit=1'))Object.assign(values,{property_type:'Apartment',apartment_complex_id:'complex-a',amenities:'Saved extra'});
 if(location.search.includes('bathroom-edit=1'))Object.assign(values,{property_type:'Apartment',bathrooms:'3',...(location.search.includes('split=1')?{common_bathrooms:'1',attached_bathrooms:'2'}:{})});
 createRoot(document.getElementById('root')).render(location.search.includes('panel=1')?React.createElement(PropertyDocumentsPanel,{refNo:'C7-101',configured:true}):React.createElement(PropertyForm,{mode:location.search.includes('edit=1')?'edit':'create',refNo:'C7-101',complexes,options,initialValues:values,initialAmenities:location.search.includes('apartment-edit=1')?['Generator']:[],initialDoNotPublish:true,driveConfigured:!location.search.includes('no-drive=1'),documentsConfigured:!location.search.includes('unconfigured=1')}));`,resolveDir:root,loader:'tsx'},
 plugins:[{name:'synthetic-services',setup(builder){
  builder.onResolve({filter:/^react(?:-dom)?(?:\/.*)?$/},args=>({path:webRequire.resolve(args.path),namespace:'source'}));
  builder.onResolve({filter:/^(next\/navigation|@\/)|^\.\/document-actions$/},args=>{
   const name=args.path==='next/navigation'?'navigation':args.path.endsWith('/cities-context')?'cities':args.path.endsWith('/cities/actions')?'cityAction':args.path==='@/app/app/actions'?'actions':args.path.endsWith('/complex-actions')?'complex':args.path.endsWith('/agent-actions')?'agents':args.path.endsWith('/photo-actions')?'photo':args.path.endsWith('/upload-property-document')?'upload':args.path.endsWith('document-actions')?'documents':null;
   if(name)return {path:name,namespace:'mock'};
   if(args.path.startsWith('@/')){const source=path.join(root,'web/src',args.path.slice(2));return {path:source+(existsSync(source+'.tsx')?'.tsx':'.ts'),namespace:'source'};}
  });
  builder.onLoad({filter:/.*/,namespace:'mock'},({path:name})=>({contents:mocks[name],loader:'jsx',resolveDir:path.join(root,'web')}));
  builder.onResolve({filter:/.*/},args=>{const relative=args.path.startsWith('.')?path.resolve(args.resolveDir,args.path):null;return {path:path.isAbsolute(args.path)?args.path:relative&&existsSync(relative+'.tsx')?relative+'.tsx':relative&&existsSync(relative+'.ts')?relative+'.ts':createRequire(path.join(args.resolveDir,'test.cjs')).resolve(args.path),namespace:'source'};});
  builder.onLoad({filter:/.*/,namespace:'source'},async({path:source})=>({contents:await fs.readFile(source,'utf8'),loader:/\.tsx?$/.test(source)?'tsx':'jsx',resolveDir:path.dirname(source)}));
 }}]});
const styles=await webRequire('postcss')([webRequire('@tailwindcss/postcss')()]).process(await fs.readFile(path.join(root,'web/src/app/globals.css'),'utf8'),{from:path.join(root,'web/src/app/globals.css')});
const server=http.createServer(async(req,res)=>{if(req.url.startsWith('/app.js')){res.setHeader('Content-Type','text/javascript');res.end(await fs.readFile(path.join(out,'app.js')));}else if(req.url.startsWith('/app.css')){res.setHeader('Content-Type','text/css');res.end(styles.css);}else{res.setHeader('Content-Type','text/html');res.end('<html><head><link rel="stylesheet" href="/app.css"></head><body><main style="padding:20px"><div id="root"></div></main><script src="/app.js"></script></body></html>');}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({headless:true,executablePath:process.env.CRM_TEST_BROWSER});const errors=[];
try{
 const page=await browser.newPage({viewport:{width:1440,height:1000}});page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(10000);
 const base='http://127.0.0.1:'+server.address().port;
 await page.goto(base);
 await page.locator('select[name="contact_type"]').selectOption('Partner');
 const agentName=page.getByRole('combobox',{name:'Name of Contact',exact:true});
 await agentName.fill('First Agency');
 await page.getByRole('option',{name:/Agent Alpha/}).waitFor();
 await agentName.press('ArrowDown');await agentName.press('Enter');
 assert.equal(await agentName.inputValue(),'Agent Alpha');
 assert.equal(await page.locator('input[name="contact_phone_1"]').inputValue(),'0779876543');
 assert.equal(await page.locator('input[name="contact_phone_2"]').inputValue(),'+94774445555');
 assert.equal(await page.locator('input[name="contact_agent_id"]').inputValue(),'alpha','Selection keeps the agent identity for the save-time blacklist check');
 await page.locator('input[name="contact_phone_1"]').fill('0779876540');
 assert.equal(await page.locator('input[name="contact_agent_id"]').inputValue(),'','Manual phone corrections clear the selected identity');
 await agentName.fill('First Agency');await page.getByRole('option',{name:/Agent Alpha/}).click();
 await page.locator('input[name="contact_email"]').fill('old@example.com');
 await page.locator('input[name="agent_ref_no"]').fill('OLD-REF');
 await agentName.fill('Agent Beta');
 assert.equal(await page.locator('input[name="contact_phone_1"]').inputValue(),'','Editing a chosen name clears the old contact');
 await page.getByRole('option',{name:/Agent Beta/}).click();
 assert.equal(await page.locator('input[name="contact_phone_1"]').inputValue(),'0778889990');
 assert.equal(await page.locator('input[name="contact_phone_2"]').inputValue(),'');
 assert.equal(await page.locator('input[name="contact_email"]').inputValue(),'');
 assert.equal(await page.locator('input[name="agent_ref_no"]').inputValue(),'');
 assert.equal(await page.locator('form').evaluate(form=>new FormData(form).get('contact_name')),'Agent Beta');
 assert.equal(await page.locator('form').evaluate(form=>new FormData(form).get('contact_agent_id')),'beta');
 await page.locator('select[name="contact_type"]').selectOption('Direct');
 assert.equal(await page.getByRole('listbox',{name:'Agent suggestions'}).count(),0);
 assert.equal(await page.locator('input[name="contact_phone_1"]').inputValue(),'');
 assert.equal(await page.locator('input[name="contact_agent_id"]').inputValue(),'');
 await page.locator('select[name="contact_type"]').selectOption('Partner');
 await page.evaluate(()=>window.agentBehavior={'Agent Alpha':{delay:700}});
 await agentName.fill('Agent Alpha');await page.waitForFunction(()=>window.agentSearches.includes('Agent Alpha'));
 await agentName.fill('Agent Beta');await page.getByRole('option',{name:/Agent Beta/}).waitFor();
 await page.waitForTimeout(750);assert.equal(await page.getByRole('option',{name:/Agent Alpha/}).count(),0,'Late responses cannot overwrite the current search');
 await agentName.press('Escape');assert.equal(await page.getByRole('listbox',{name:'Agent suggestions'}).count(),0);
 await page.evaluate(()=>window.agentBehavior={Failure:{error:true}});
 await agentName.fill('Failure');await page.getByRole('alert').filter({hasText:'Synthetic agent search failure'}).waitFor();
 await agentName.fill('New manual agent');await page.getByText('No agents found. Enter contact details manually.',{exact:true}).waitFor();
 await page.locator('input[name="contact_phone_1"]').fill('0771112223');
 assert.equal(await agentName.inputValue(),'New manual agent');
 await page.setViewportSize({width:390,height:844});await agentName.fill('Agent');await page.getByRole('option',{name:/Agent Beta/}).waitFor();
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await page.getByRole('listbox',{name:'Agent suggestions'}).screenshot({path:path.join(out,'property-agent-suggestions-mobile.png')});
 await page.setViewportSize({width:1440,height:1000});
 console.log('Property agent search passed: company/name suggestions, keyboard selection, both phones, safe contact switching, stale responses, errors, manual entry and mobile layout.');
 await page.goto(base);
 await page.locator('input[name="do_not_publish"]').uncheck();
 await page.getByRole('checkbox',{name:'Website',exact:true}).check();
 assert.equal(await page.locator('form').evaluate(form=>new FormData(form).get('platform_Website')),'on','Website is a selectable publishing platform submitted with the listing');
 await page.locator('input[name="do_not_publish"]').check();
 assert.equal(await page.getByRole('button',{name:'Save listing',exact:true}).isDisabled(),true,'A new property requires a photo');
 await page.getByText('At least one property image is required.',{exact:true}).waitFor();
 const picker=page.getByLabel('Choose confidential documents',{exact:true});
 assert.equal(await page.getByRole('combobox',{name:'Document Category',exact:true}).locator('option').count(),8);
 await picker.setInputFiles({name:'fake.pdf',mimeType:'application/pdf',buffer:Buffer.from('not a PDF document')});
 await page.getByRole('alert').filter({hasText:'content does not match'}).waitFor();
 assert.equal(await page.getByRole('button',{name:'Remove document fake.pdf',exact:true}).count(),0);
 await page.getByRole('combobox',{name:'Document Category',exact:true}).selectOption('Survey Plan');
 const pdf=Buffer.from('%PDF-1.7\n%%EOF\n');
 await picker.setInputFiles([{name:'deed.pdf',mimeType:'application/pdf',buffer:pdf},{name:'survey.pdf',mimeType:'application/pdf',buffer:pdf}]);
 await page.getByRole('combobox',{name:'Category for deed.pdf',exact:true}).selectOption('Deed');
 assert.equal(await page.getByRole('combobox',{name:'Category for survey.pdf',exact:true}).inputValue(),'Survey Plan');
 assert.equal(await page.getByRole('button',{name:'Save listing',exact:true}).isDisabled(),true,'Confidential documents do not count as photos');
 const photoPicker=page.getByLabel('Choose property photos and attachments',{exact:true});
 await photoPicker.setInputFiles({name:'brochure.pdf',mimeType:'application/pdf',buffer:pdf});
 assert.equal(await page.getByRole('button',{name:'Save listing',exact:true}).isDisabled(),true,'General attachments do not count as photos');
 const png=await webRequire('sharp')({create:{width:2,height:2,channels:3,background:'#c8102e'}}).png().toBuffer();
 await photoPicker.setInputFiles({name:'property.png',mimeType:'image/png',buffer:png});
 await page.getByRole('button',{name:'Remove property.png',exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:'Save listing',exact:true}).isEnabled(),true);
 await page.setViewportSize({width:390,height:844});
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await page.screenshot({path:path.join(out,'property-documents-create-mobile.png'),fullPage:true});
 await page.evaluate(()=>window.failDoc='survey.pdf');
 await page.getByRole('button',{name:'Save listing',exact:true}).click();
 await page.getByRole('alert').filter({hasText:'Property C7-101 is saved'}).waitFor();
 assert.equal(await page.evaluate(()=>window.creates),1);
 assert.equal(await page.evaluate(()=>window.photos),2,'The required photo and general attachment upload');
 assert.equal(await page.evaluate(()=>window.requiredImage),'property.png','The server receives an actual image for validation');
 assert.equal(await page.getByRole('button',{name:'Remove document deed.pdf',exact:true}).count(),0,'Completed files leave the pending queue');
 assert.equal(await page.getByRole('button',{name:'Remove document survey.pdf',exact:true}).count(),1);
 await page.evaluate(()=>delete window.failDoc);
 await page.getByRole('button',{name:'Retry file upload',exact:true}).click();
 await page.waitForFunction(()=>window.navigation==='/app/properties/C7-101');
 assert.equal(await page.evaluate(()=>window.creates),1,'Retry reuses the original property');
 assert.deepEqual(await page.evaluate(()=>window.uploads.map(d=>d.name)),['deed.pdf','survey.pdf','survey.pdf']);
 assert.equal(await page.evaluate(()=>window.uploads[1].id===window.uploads[2].id),true,'Retries keep the same document reservation');
 await page.goto(base+'?unconfigured=1');
 assert.equal(await page.getByRole('button',{name:'Attach Documents',exact:true}).isDisabled(),true);
 await page.getByLabel('Choose property photos and attachments',{exact:true}).setInputFiles({name:'property.png',mimeType:'image/png',buffer:png});
 await page.getByRole('button',{name:'Save listing',exact:true}).click();
 await page.waitForFunction(()=>window.navigation==='/app/properties/C7-101');
 assert.equal(await page.evaluate(()=>window.creates),1);
 await page.goto(base+'?no-drive=1');
 assert.equal(await page.getByRole('button',{name:'Save listing',exact:true}).isDisabled(),true,'Missing image configuration cannot bypass the requirement');
 await page.goto(base);
 await page.getByLabel('Choose property photos and attachments',{exact:true}).setInputFiles({name:'property.png',mimeType:'image/png',buffer:png});
 await page.evaluate(()=>window.failPhoto=true);
 await page.getByRole('button',{name:'Save listing',exact:true}).click();
 await page.getByRole('alert').filter({hasText:'Synthetic photo failure'}).waitFor();
 await page.getByRole('button',{name:'Remove property.png',exact:true}).click();
 assert.equal(await page.getByRole('button',{name:'Retry file upload',exact:true}).isDisabled(),true,'An unfinished property still needs a successful photo upload');
 await page.getByLabel('Choose property photos and attachments',{exact:true}).setInputFiles({name:'property.png',mimeType:'image/png',buffer:png});
 await page.evaluate(()=>delete window.failPhoto);
 await page.getByRole('button',{name:'Retry file upload',exact:true}).click();
 await page.waitForFunction(()=>window.navigation==='/app/properties/C7-101');
 assert.equal(await page.evaluate(()=>window.creates),1,'Photo retries reuse the existing property');
 await page.goto(base+'?edit=1');
 assert.equal(await page.getByRole('button',{name:'Save changes',exact:true}).isEnabled(),true,'Existing property edits need no new image');
 await page.getByRole('button',{name:'Save changes',exact:true}).click();
 await page.waitForFunction(()=>window.updates===1);

 // A real Next.js unrecognized-action error keeps the draft and blocks stale retries.
 await page.goto(base);
 await page.getByLabel('Choose property photos and attachments',{exact:true}).setInputFiles({name:'property.png',mimeType:'image/png',buffer:png});
 await page.evaluate(()=>window.staleCreate=true);
 await page.getByRole('button',{name:'Save listing',exact:true}).click();
 await page.getByRole('alert').filter({hasText:'This form is out of date.'}).waitFor();
 assert.equal(await page.locator('input[name="contact_name"]').inputValue(),'Test Owner','Stale actions retain entered details');
 assert.deepEqual(await page.locator('select[name="opportunity_type"],select[name="property_type"],select[name="contact_type"]').evaluateAll(fields=>fields.map(field=>field.value)),['Sell','Land','Direct'],'Failed saves retain selected property details');
 assert.equal(await page.getByRole('button',{name:'Remove property.png',exact:true}).count(),1,'Selected files remain in memory');
 assert.deepEqual(await page.evaluate(()=>[window.creates,window.photos]),[0,0],'An unrecognized create action does not upload or replay');
 assert.equal(await page.getByRole('button',{name:'Save listing',exact:true}).isDisabled(),true);
 await page.getByRole('button',{name:'Reload latest version',exact:true}).click();
 const reload=page.getByRole('dialog',{name:'Reload This Form?',exact:true});
 await reload.getByText('Copy your unsaved details first. Reloading clears this form and its selected files.',{exact:true}).waitFor();
 await reload.getByRole('button',{name:'Cancel',exact:true}).click();
 assert.equal(await page.locator('input[name="contact_name"]').inputValue(),'Test Owner','Cancelling reload keeps the draft');

 await page.goto(base);
 await page.getByLabel('Choose property photos and attachments',{exact:true}).setInputFiles({name:'property.png',mimeType:'image/png',buffer:png});
 await page.evaluate(()=>window.stalePhoto=true);
 await page.getByRole('button',{name:'Save listing',exact:true}).click();
 await page.getByRole('alert').filter({hasText:'Property C7-101 is already saved, but this page is out of date.'}).waitFor();
 assert.equal(await page.evaluate(()=>window.creates),1);
 assert.equal(await page.getByRole('button',{name:'Retry file upload',exact:true}).isDisabled(),true);
 assert.equal(await page.getByRole('link',{name:'Open Saved Property C7-101',exact:true}).getAttribute('href'),'/app/properties/C7-101');
 assert.equal(await page.getByRole('button',{name:'Reload latest version',exact:true}).count(),0,'A saved listing directs users to the existing record');

 await page.goto(base+'?edit=1');
 await page.evaluate(()=>window.staleEdit=true);
 await page.getByRole('button',{name:'Save changes',exact:true}).click();
 await page.getByRole('alert').filter({hasText:'This form is out of date.'}).waitFor();
 assert.equal(await page.getByRole('button',{name:'Save changes',exact:true}).isDisabled(),true);
 assert.equal(await page.evaluate(()=>window.updates),0);
 await page.goto(base+'?edit=1');
 await page.evaluate(()=>window.failEdit=true);
 await page.getByRole('button',{name:'Save changes',exact:true}).click();
 await page.getByRole('alert').filter({hasText:'Synthetic edit failure'}).waitFor();
 assert.equal(await page.getByRole('button',{name:'Save changes',exact:true}).isEnabled(),true,'Other errors remain retryable');
 assert.equal(await page.locator('form').evaluate(form=>form.checkValidity()),true,'A failed action must not reset required selects');
 await page.evaluate(()=>delete window.failEdit);
 await page.getByRole('button',{name:'Save changes',exact:true}).click();
 await page.waitForFunction(()=>window.updates===1);
 console.log('Property save recovery passed: real Next.js stale-action detection, retained draft/files, explicit reload, saved-property handoff, no replay and edit errors.');

 // Complex defaults fill the actual amenities fields and submitted payload.
 await page.goto(base);
 await page.locator('select[name="property_type"]').selectOption('Apartment');
 await page.getByRole('checkbox',{name:'Gym',exact:true}).check();
 await page.locator('input[name="amenities"]').fill('My manual amenity');
 const complex=page.getByRole('combobox',{name:'Apartment Complex',exact:true});
 async function selectComplex(name){await complex.fill(name);await page.getByRole('option',{name,exact:true}).click();}
 await selectComplex('First Complex');
 await page.waitForFunction(()=>document.querySelector('input[name="amenity"][value="Swimming Pool"]').checked);
 assert.equal(await page.getByRole('checkbox',{name:'Gym',exact:true}).isChecked(),true,'Complex names match the checkbox list without case sensitivity');
 assert.equal(await page.locator('input[name="amenities"]').inputValue(),'My manual amenity, Private rooftop');
 assert.deepEqual(await page.locator('form').evaluate(form=>new FormData(form).getAll('amenity')),['Gym','Swimming Pool']);
 await selectComplex('Second Complex');
 await page.waitForFunction(()=>document.querySelector('input[name="amenity"][value="Generator"]').checked);
 assert.equal(await page.getByRole('checkbox',{name:'Swimming Pool',exact:true}).isChecked(),false,'Switching removes defaults belonging to the previous complex');
 assert.equal(await page.getByRole('checkbox',{name:'Gym',exact:true}).isChecked(),true,'Manual checkbox choices survive complex changes');
 assert.equal(await page.locator('input[name="amenities"]').inputValue(),'My manual amenity');
 await complex.fill('');
 assert.equal(await page.getByRole('checkbox',{name:'Generator',exact:true}).isChecked(),false,'Clearing a complex removes its automatic amenities');
 await selectComplex('First Complex');
 await page.waitForFunction(()=>document.querySelector('input[name="amenity"][value="Swimming Pool"]').checked);
 assert.equal(await page.evaluate(()=>window.complexReads.filter(id=>id==='complex-a').length),1,'Reselecting a complex reuses its tiny local result');
 await selectComplex('Empty Complex');
 await page.getByText('Loading complex amenities…',{exact:true}).waitFor({state:'hidden'});
 assert.equal(await page.getByRole('checkbox',{name:'Swimming Pool',exact:true}).isChecked(),false);

 // Slow responses cannot fill the wrong complex or a different property type.
 await page.goto(base);await page.locator('select[name="property_type"]').selectOption('Apartment');
 await page.evaluate(()=>window.complexBehavior={'complex-a':{delay:700}});
 await selectComplex('First Complex');
 await page.getByText('Loading complex amenities…',{exact:true}).waitFor();
 await selectComplex('Second Complex');
 await page.waitForFunction(()=>document.querySelector('input[name="amenity"][value="Generator"]').checked);
 await page.waitForTimeout(800);
 assert.equal(await page.getByRole('checkbox',{name:'Swimming Pool',exact:true}).isChecked(),false);
 await selectComplex('First Complex');
 await page.locator('select[name="property_type"]').selectOption('Land');
 assert.deepEqual(await page.locator('form').evaluate(form=>new FormData(form).getAll('amenity')),[],'Changing to Land clears complex defaults');

 await page.goto(base);await page.locator('select[name="property_type"]').selectOption('Apartment');
 await page.evaluate(()=>window.complexBehavior={'complex-a':{error:true}});
 await selectComplex('First Complex');
 await page.getByRole('alert').filter({hasText:'Synthetic complex failure'}).waitFor();
 await page.evaluate(()=>window.complexBehavior={});await page.getByRole('button',{name:'Retry',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('input[name="amenity"][value="Swimming Pool"]').checked);
 await page.goto(base+'?apartment-edit=1');
 assert.equal(await page.getByRole('checkbox',{name:'Generator',exact:true}).isChecked(),true);
 assert.equal(await page.locator('input[name="amenities"]').inputValue(),'Saved extra');
 assert.equal(await page.evaluate(()=>window.complexReads?.length??0),0,'Opening an existing property preserves its saved amenities');
 console.log('Apartment complex amenities passed: automatic checks/custom extras, payload, switching/clearing, manual choices, local reuse, stale responses, retry and existing edit preservation.');

 // Apartment bathroom categories submit separately while retaining total-based search.
 await page.goto(base);await page.locator('select[name="property_type"]').selectOption('Apartment');
 const commonBaths=page.getByLabel('Number of Common Bathrooms',{exact:true});
 const attachedBaths=page.getByLabel('Number of Attached Bathrooms',{exact:true});
 await commonBaths.fill('1');await attachedBaths.fill('2');
 assert.equal(await page.locator('input[name="bathrooms"]').inputValue(),'3');
 await page.getByText('Total bathrooms: 3',{exact:true}).waitFor();
 await page.getByLabel('Choose property photos and attachments',{exact:true}).setInputFiles({name:'property.png',mimeType:'image/png',buffer:png});
 await page.getByRole('button',{name:'Save listing',exact:true}).click();
 await page.waitForFunction(()=>window.navigation==='/app/properties/C7-101');
 assert.deepEqual(await page.evaluate(()=>['common_bathrooms','attached_bathrooms','bathrooms'].map(key=>window.savedFields[key])),['1','2','3']);
 await page.goto(base+'?bathroom-edit=1&split=1');
 assert.equal(await commonBaths.inputValue(),'1');assert.equal(await attachedBaths.inputValue(),'2');
 await commonBaths.fill('0');await attachedBaths.fill('4');
 await page.getByRole('button',{name:'Save changes',exact:true}).click();await page.waitForFunction(()=>window.updates===1);
 assert.deepEqual(await page.evaluate(()=>['common_bathrooms','attached_bathrooms','bathrooms'].map(key=>window.savedFields[key])),['0','4','4']);
 await page.goto(base+'?bathroom-edit=1');
 assert.equal(await commonBaths.inputValue(),'');assert.equal(await attachedBaths.inputValue(),'');
 await page.getByText('Recorded total: 3. Bathroom breakdown not specified.',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Save changes',exact:true}).click();await page.waitForFunction(()=>window.updates===1);
 assert.equal(await page.evaluate(()=>window.savedFields.bathrooms),'3','Saving a legacy apartment retains the total without inventing a breakdown');
 await page.locator('select[name="property_type"]').selectOption('House');
 assert.equal(await commonBaths.count(),0);assert.equal(await attachedBaths.count(),0);
 assert.equal(await page.locator('input[name="bathrooms"]').inputValue(),'','Changing property type clears bathroom counts');
 console.log('Apartment bathrooms passed: split inputs, derived/submitted totals, zero values, edit roundtrip, legacy total preservation and type switching.');
 await page.goto(base+'?panel=1');
 await page.getByRole('button',{name:'Add Documents',exact:true}).click();
 const popup=page.getByRole('dialog',{name:'Add Confidential Documents',exact:true});
 await popup.getByLabel('Choose confidential documents',{exact:true}).setInputFiles({name:'valuation.pdf',mimeType:'application/pdf',buffer:pdf});
 await popup.getByRole('combobox',{name:'Category for valuation.pdf',exact:true}).selectOption('Valuation Report');
 await popup.getByRole('button',{name:'Upload Documents',exact:true}).click();
 await popup.waitFor({state:'hidden'});
 await page.getByRole('link',{name:'Download',exact:true}).waitFor();
 assert.ok((await page.getByRole('link',{name:'Download',exact:true}).getAttribute('href')).startsWith('/api/property-documents/'));
 await page.screenshot({path:path.join(out,'property-documents-panel-mobile.png'),fullPage:true});
 await page.getByRole('button',{name:'Remove',exact:true}).click();
 const removal=page.getByRole('dialog',{name:'Remove Confidential Document',exact:true});
 await removal.getByRole('button',{name:'Cancel',exact:true}).click();
 assert.equal(await page.getByRole('link',{name:'Download',exact:true}).count(),1);
 await page.getByRole('button',{name:'Remove',exact:true}).click();
 await removal.getByRole('button',{name:'Remove Document',exact:true}).click();
 await removal.waitFor({state:'hidden'});
 await page.getByText('No confidential documents saved.',{exact:true}).waitFor();
 assert.deepEqual(errors,[]);
 console.log('Property browser passed: required photos, documents cannot substitute, photo failure/retry, existing edits, confidential categories, upload retries, download links, removal and mobile layout.');
 console.log('Synthetic screenshots: '+out);
}finally{await browser.close();server.close();}
