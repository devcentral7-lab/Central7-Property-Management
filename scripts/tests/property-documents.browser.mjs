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
 navigation:`export const useRouter=()=>window.router;export const usePathname=()=>location.pathname;export const useSearchParams=()=>new URLSearchParams(location.search);`,
 cities:`export const useCities=()=>['Colombo 02','Kandy'];`,
 cityAction:`export const ensureCity=async(city)=>({ok:true,city});`,
 actions:`export async function createProperty(){window.normalCreates++;return {ok:true};}export async function createPropertyForAttachmentUpload(data){window.requiredImage=data.get('required_image')?.name;window.creates++;return {ok:true,data:{id:'property-1',ref_no:'C7-101'}};}export const extractPropertyFromParagraph=async()=>({ok:false,error:'Not used'});export const updateProperty=async()=>{window.updates++;return {ok:true};};`,
 photo:`export async function uploadPropertyPhotosAction(){window.photos++;return window.failPhoto?{ok:false,error:'Synthetic photo failure'}:{ok:true};}`,
 upload:`export async function uploadPropertyDocument(refNo,document){window.uploads.push({refNo,id:document.id,name:document.file.name,category:document.category});if(window.failDoc===document.file.name)throw Error('Synthetic upload failure');if(!window.documents.some(d=>d.id===document.id))window.documents.push({id:document.id,file_name:document.file.name,category:document.category,status:'ready',size_bytes:document.file.size,uploaded_by_name:'Owner',created_at:'2026-12-23T04:00:00Z'});}`,
 documents:`export async function listPropertyDocuments(){return {ok:true,data:{documents:window.documents,hasMore:false}};}export async function removePropertyDocument(id){window.documents=window.documents.filter(d=>d.id!==id);return {ok:true,data:null};}`,
};
await build({absWorkingDir:path.join(root,'web'),outfile:path.join(out,'app.js'),bundle:true,format:'iife',jsx:'automatic',nodePaths:[path.join(root,'web/node_modules')],tsconfigRaw:{compilerOptions:{jsx:'react-jsx'}},
 stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client';import {PropertyForm} from '${path.join(root,'web/src/app/app/properties/new/property-form.tsx').replaceAll('\\','/')}';import {PropertyDocumentsPanel} from '${path.join(root,'web/src/app/app/properties/property-documents-panel.tsx').replaceAll('\\','/')}';
 window.creates=0;window.normalCreates=0;window.photos=0;window.updates=0;window.uploads=[];window.documents=[];window.router={push:(url)=>window.navigation=url,replace:()=>{},refresh:()=>{}};
 const options={propertyTypes:['House','Land','Apartment'],opportunityTypes:['Sell','Rent Out'],contactTypes:['Direct','Partner'],currencies:['LKR','USD'],statuses:['Active'],amenities:[],amenityOptions:[],platforms:['Website'],furnished:['Not Furnished'],statusChangeOptions:[]};
 const values={property_type:'Land',opportunity_type:'Sell',contact_type:'Direct',contact_name:'Test Owner',contact_phone_1:'0771234567',city:'Colombo 02',land_size_perch:'10',price_total:'10000000',currency:'LKR'};
 createRoot(document.getElementById('root')).render(location.search.includes('panel=1')?React.createElement(PropertyDocumentsPanel,{refNo:'C7-101',configured:true}):React.createElement(PropertyForm,{mode:location.search.includes('edit=1')?'edit':'create',refNo:'C7-101',complexes:[],options,initialValues:values,initialDoNotPublish:true,driveConfigured:!location.search.includes('no-drive=1'),documentsConfigured:!location.search.includes('unconfigured=1')}));`,resolveDir:root,loader:'tsx'},
 plugins:[{name:'synthetic-services',setup(builder){
  builder.onResolve({filter:/^react(?:-dom)?(?:\/.*)?$/},args=>({path:webRequire.resolve(args.path),namespace:'source'}));
  builder.onResolve({filter:/^(next\/navigation|@\/)|^\.\/document-actions$/},args=>{
   const name=args.path==='next/navigation'?'navigation':args.path.endsWith('/cities-context')?'cities':args.path.endsWith('/cities/actions')?'cityAction':args.path==='@/app/app/actions'?'actions':args.path.endsWith('/photo-actions')?'photo':args.path.endsWith('/upload-property-document')?'upload':args.path.endsWith('document-actions')?'documents':null;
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
