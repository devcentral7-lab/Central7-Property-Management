/** Render the real PDF with synthetic payment data and the existing signature. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {build} from 'esbuild';
const root=fileURLToPath(new URL('../../',import.meta.url)),web=path.join(root,'web'),requireWeb=createRequire(path.join(web,'package.json'));
const out=await fs.mkdtemp(path.join(os.tmpdir(),'central7-voucher-pdf-')),entry=path.join(out,'render.mjs');
await build({absWorkingDir:web,outfile:entry,bundle:true,platform:'node',format:'esm',jsx:'automatic',banner:{js:"import {createRequire as _createRequire} from 'node:module';const require=_createRequire(import.meta.url);"},
 stdin:{resolveDir:web,contents:`export {renderPaymentVoucherPdf} from './src/lib/invoice/payment-voucher-pdf';`},plugins:[{name:'renderer',setup(builder){builder.onResolve({filter:/^@react-pdf\/renderer$/},()=>({path:pathToFileURL(requireWeb.resolve('@react-pdf/renderer')).href,external:true}));}}]});
const {renderPaymentVoucherPdf}=await import(pathToFileURL(entry).href);
const signature='data:image/png;base64,'+(await fs.readFile(path.join(web,'public/signature.png'))).toString('base64');
const data={id:'test',voucher_no:'PV-2026-000001',voucher_date:'2026-12-30',payee_name:'Synthetic Test Payee',contact_number:'0770000000',invoice_bill_no:'TEST-001',payment_method:'Bank transfer',payment_reference:'TRANSFER-123',amount:12345.67,particulars:'Testing the voucher template.',supporting_documents:['Invoice / bill','Receipt'],other_documents:'',prepared_by:'test-admin',prepared_by_name:'Synthetic Admin',prepared_at:'2026-12-30T07:00:00Z',prepared_on:'2026-12-30',signature_data:signature};
for(const [name,particulars] of [['voucher',data.particulars],['voucher-long',('Additional payment information that must continue onto the next page. ').repeat(55)]]){
 const file=await renderPaymentVoucherPdf({...data,particulars});assert.equal(file.subarray(0,4).toString(),'%PDF');assert.ok(file.length>5000);
 const boxes=[...file.toString('latin1').matchAll(/\/MediaBox\s*\[0\s+0\s+([\d.]+)\s+([\d.]+)\]/g)];assert.ok(boxes.length);for(const box of boxes){assert.ok(Math.abs(Number(box[1])-595.28)<0.1);assert.ok(Math.abs(Number(box[2])-841.89)<0.1,'Every exported page must have the full A4 height');}
 assert.match(file.toString('latin1'),/\/BaseFont \/Times-Bold/);assert.match(file.toString('latin1'),/\/BaseFont \/Helvetica-Bold/);await fs.writeFile(path.join(out,name+'.pdf'),file);
}
const blank={...data,voucher_no:'PV-',voucher_date:'',payee_name:'',contact_number:'',invoice_bill_no:'',payment_method:'',payment_reference:'',amount:0,particulars:'',supporting_documents:[],prepared_by_name:'',prepared_on:'',signature_data:''};
// An unfilled stationery example makes reference alignment easy to inspect.
await fs.writeFile(path.join(out,'voucher-stationery.pdf'),await renderPaymentVoucherPdf(blank));
console.log('Payment voucher PDF rendered standard and long-note versions: '+out);
