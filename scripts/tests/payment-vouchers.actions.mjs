/** Exercise the real action/loaders/download handler with synthetic services. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
const root=fileURLToPath(new URL('../../',import.meta.url)),web=path.join(root,'web'),out=await fs.mkdtemp(path.join(os.tmpdir(),'central7-voucher-actions-'));
const id='10000000-0000-4000-8000-000000000001',key='10000000-0000-4000-8000-000000000002';
let checks=0,state;const equal=(a,b)=>{assert.deepEqual(a,b);checks++;};
function reset(role='Admin'){state=globalThis.voucherState={profile:{id,display_name:'Actual Admin',role},calls:[],paths:[],reads:0,audits:[]};}
await build({absWorkingDir:web,outfile:path.join(out,'test.cjs'),bundle:true,platform:'node',format:'cjs',
 stdin:{resolveDir:web,contents:`export * from './src/app/app/finance/payment-vouchers/actions';export * from './src/lib/payment-vouchers';export * from './src/lib/payment-voucher-shared';export {GET} from './src/app/api/finance/payment-vouchers/[id]/download/route';`},
 plugins:[{name:'synthetic',setup(builder){
 builder.onResolve({filter:/^(node:fs\/promises|next\/(cache|server)|@\/lib\/(auth|audit|voucher-documents|drive\/photos|supabase\/(server|admin)|invoice\/payment-voucher-pdf))$/},args=>({path:args.path,namespace:'mock'}));
 builder.onLoad({filter:/.*/,namespace:'mock'},({path:source})=>({contents:
 source==='node:fs/promises'?`export async function readFile(){globalThis.voucherState.reads++;return Buffer.from('89504e470d0a1a0a','hex');}`:
 source==='next/cache'?`export const revalidatePath=path=>globalThis.voucherState.paths.push(path);`:
 source==='next/server'?`export class NextResponse extends Response{static json(value,options){return Response.json(value,options);}}`:
 source.endsWith('/auth')?`export async function requireProfile(){if(!globalThis.voucherState.profile)throw Error('Unauthorized');return globalThis.voucherState.profile;}export const getOptionalProfile=async()=>globalThis.voucherState.profile;`:
 source.endsWith('/audit')?`export const logAudit=async value=>globalThis.voucherState.audits.push(value);`:
 source.endsWith('/voucher-documents')?`export const documentService=async()=>null;`:
 source.endsWith('/drive/photos')?`export const getDriveClient=async()=>{throw Error('No uploads in this test');};`:
 source.endsWith('/payment-voucher-pdf')?`export const renderPaymentVoucherPdf=async()=>Buffer.from('%PDF-test');`:
 `export const ${source.endsWith('/admin')?'createAdminClient=()=>':'createClient=async()=>'}({rpc:async(name,args)=>{const state=globalThis.voucherState;state.calls.push({name,args});return {data:state.error?null:name==='finance_get_payment_voucher'?(state.missing?null:{id:'${id}',voucher_no:'PV-2026-000001'}):name==='finance_payment_vouchers'?{rows:[],total:0,page:1}:'${id}',error:state.error?{message:state.error}:null};}});`
 }));
 }}]});
const api=createRequire(import.meta.url)(path.join(out,'test.cjs'));
const input={voucher_date:'2026-12-30',payee_name:'Payee',payment_method:'Cash',amount:'12,345.67',supporting_documents:['Receipt']};
reset('User');equal((await api.savePaymentVoucher(input,key)).ok,false);equal(state.calls.length,0);equal(state.reads,0);
reset('Social Media Manager');equal((await api.savePaymentVoucher(input,key)).ok,false);equal(state.calls.length,0);
reset();state.profile=null;equal((await api.savePaymentVoucher(input,key)).ok,false);equal(state.reads,0);
reset();equal(await api.savePaymentVoucher({...input,prepared_by_name:'FORGED',prepared_on:'2000-01-01'},key),{ok:true,id});equal(state.calls.map(call=>call.name),['finance_register_voucher_signature','finance_create_payment_voucher_with_documents']);equal(state.calls[1].args.p_data.amount,'12345.67');equal(state.calls[1].args.p_data.prepared_by_name,undefined);equal(state.calls[1].args.p_data.prepared_on,undefined);equal(state.calls[1].args.p_request_key,key);equal(state.paths,['/app/finance/payment-vouchers']);
reset();equal((await api.savePaymentVoucher(input,'bad-key')).ok,false);equal(state.calls.length,0);equal(state.reads,0);
reset();equal((await api.savePaymentVoucher({...input,amount:'0'},key)).ok,false);equal(state.calls.length,0);
reset();state.error='Unavailable';equal((await api.savePaymentVoucher(input,key)).ok,false);equal(state.paths,[]);
for(const role of ['User','Social Media Manager']){reset(role);equal((await api.updatePaymentVoucher(id,input,0)).ok,false);equal(state.calls.length,0);equal(state.reads,0);}
reset();state.profile=null;equal((await api.updatePaymentVoucher(id,input,0)).ok,false);equal(state.calls.length,0);
reset();equal(await api.updatePaymentVoucher(id,{...input,prepared_by_name:'FORGED',voucher_no:'FORGED'},2),{ok:true,id});
equal(state.calls.length,1);equal(state.calls[0].name,'finance_update_payment_voucher');equal(state.calls[0].args.p_id,id);equal(state.calls[0].args.p_expected_revision,2);equal(state.calls[0].args.p_data.amount,'12345.67');equal(state.calls[0].args.p_data.prepared_by_name,undefined);equal(state.calls[0].args.p_data.voucher_no,undefined);equal(state.reads,0);
equal(state.paths,['/app/finance/payment-vouchers',`/app/finance/payment-vouchers/${id}`,`/app/finance/payment-vouchers/${id}/edit`]);
for(const [target,revision] of [['bad',0],[id,-1],[id,1.2]]){reset();equal((await api.updatePaymentVoucher(target,input,revision)).ok,false);equal(state.calls.length,0);}
reset();equal((await api.updatePaymentVoucher(id,{...input,amount:'0'},0)).ok,false);equal(state.calls.length,0);
reset();state.error='This voucher was changed by another admin. Reload it before saving';equal((await api.updatePaymentVoucher(id,input,0)).error,state.error);equal(state.paths,[]);
reset();await api.loadPaymentVouchers('x'.repeat(200),99999);equal(state.calls,[{name:'finance_payment_vouchers',args:{p_query:'x'.repeat(100),p_page:10000}}]);equal(await api.loadPaymentVoucher('invalid'),null);equal(state.calls.length,1);
equal(api.formatVoucherAmount(12345.67),'LKR 12,345.67');assert.throws(()=>api.parseVoucherInput({...input,voucher_date:'2026-02-30'}),/valid voucher date/);checks++;
const request=new Request('https://example.test/download'),params={params:Promise.resolve({id})};
reset();state.profile=null;equal((await api.GET(request,params)).status,401);equal(state.calls.length,0);
reset('User');equal((await api.GET(request,params)).status,403);equal(state.calls.length,0);
reset('Social Media Manager');equal((await api.GET(request,params)).status,403);
reset();state.missing=true;equal((await api.GET(request,params)).status,404);
reset();const response=await api.GET(request,params);equal(response.status,200);equal(response.headers.get('content-type'),'application/pdf');equal(response.headers.get('cache-control'),'private, no-store');equal(response.headers.get('content-disposition'),'attachment; filename="PV-2026-000001.pdf"');equal(state.audits[0].action,'payment_voucher_export');
console.log(`Payment voucher action/download passed ${checks} checks: authorization before asset access, trusted signature, input whitelisting, bounded reads, PDF protection and private caching.`);
