import { equivalent } from './cutover-plan.js';
import { type Row } from './cutover-safety.js';

export function checkTargetIntegrity(target:Record<string,Row[]>) {
  const checks:Row[]=[],details:Row[]=[];
  const properties=target['public.properties']??[],byId=new Map(properties.map(row=>[String(row.id),row]));
  const check=(name:string,failures:Row[])=>{checks.push({check:name,result:failures.length?'review required':'pass',failures:failures.length});details.push(...failures.map(row=>({check:name,...row})));};
  check('Property reference and numeric sequence agree',properties.filter(row=>!/^C7-\d+$/.test(String(row.ref_no))||Number(String(row.ref_no).slice(3))!==Number(row.ref_seq)).map(row=>({key:row.ref_no})));
  for(const table of ['public.social_media_queue','public.property_status_events','public.property_media','public.property_documents']) {
    const failures:Row[]=[];
    for(const row of target[table]??[]) {
      if(!row.property_id)continue;
      const property=byId.get(String(row.property_id));
      if(!property||row.ref_no&&row.ref_no!==property.ref_no)failures.push({key:row.ref_no??row.id,reason:property?'Stored reference differs from linked property':'Missing linked property'});
    }
    check(`${table}: property links agree`,failures);
  }
  const completions:Row[]=[];
  for(const row of target['public.social_media_queue']??[])if(row.completed_at){
    const dates=(row.platform_dates??{}) as Row, platforms=Array.isArray(row.requested_platforms)?row.requested_platforms:[];
    const missing=platforms.filter(platform=>!dates[String(platform)]);
    if(!row.approved_at||missing.length)completions.push({key:row.ref_no,reason:!row.approved_at?'Missing approval date':`Missing platform ticks: ${missing.join(', ')}`});
  }
  check('Completed social queue records retain approval and required platform evidence',completions);
  const invoices=target['finance.invoices']??[],byInvoice=new Map(invoices.map(row=>[String(row.id),row]));
  check('Finance payments refer to an existing invoice',(target['finance.payments']??[]).filter(row=>!byInvoice.has(String(row.invoice_id))).map(row=>({key:row.id})));
  check('Finance agent allocations refer to an existing invoice',(target['finance.invoice_agents']??[]).filter(row=>!byInvoice.has(String(row.invoice_id))).map(row=>({key:row.id})));
  const totals:Row[]=[];
  for(const invoice of invoices){
    const paid=(target['finance.payments']??[]).filter(row=>row.invoice_id===invoice.id).reduce((sum,row)=>sum+Number(row.amount),0);
    if(paid>Number(invoice.amount)+0.01)totals.push({key:invoice.invoice_no,invoice_amount:invoice.amount,received:Math.round(paid*100)/100,reason:'Received exceeds current invoice amount; inspect existing data, do not delete payments'});
  }
  check('Finance received totals do not exceed current invoice amounts',totals);
  const staff=new Map((target['public.profiles']??[]).map(row=>[String(row.id),row]));
  const assignments:Row[]=[];
  for(const row of properties)if(row.assigned_user_id){const profile=staff.get(String(row.assigned_user_id));if(!profile||profile.active===false||!['User','Admin'].includes(String(profile.role)))assignments.push({key:row.ref_no,reason:'Assigned staff missing, inactive or outside supported staff roles'});}
  check('Explicit property staff assignments remain valid',assignments);
  // Report manually re-linked finance refs without changing their identities.
  check('Invoice property reference agrees with linked property',invoices.filter(row=>row.property_id&&byId.has(String(row.property_id))&&row.property_ref&&!equivalent(row.property_ref,byId.get(String(row.property_id))!.ref_no)).map(row=>({key:row.invoice_no})));
  return {checks,details};
}
