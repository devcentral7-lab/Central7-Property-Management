/** Run via CRM_SALE_WORKFLOW_SMOKE=1 node scripts/tests/crm.browser.mjs [playwright-core]. */
import assert from 'node:assert/strict';
import path from 'node:path';
export async function runSaleWorkflowBrowser({page,base,out,errors}){
 for(const type of ['direct','agent']){
  console.log(`Checking ${type} call-to-sale screens...`);
  await page.goto(`${base}?sale=1`);
  await page.getByRole('button',{name:'+ Record Phone Call',exact:true}).click();
  let popup=page.getByRole('dialog',{name:'Record Phone Call',exact:true});
  await popup.getByLabel('Call Type *',{exact:true}).selectOption(type);
  console.log(`${type}: type selected`);
  await popup.getByLabel(type==='agent'?'Agent Name *':'Customer Name *',{exact:true}).fill(type==='agent'?'Test Agent':'Test Client');
  await popup.getByLabel(type==='agent'?'Agent Phone Number *':'Phone Number *',{exact:true}).fill('0771111111');
  console.log(`${type}: contact entered`);
  await popup.getByLabel('Property Ref No (Optional)',{exact:true}).fill('C7-101');
  await popup.getByLabel('Contact Source',{exact:true}).selectOption('Website');
  await popup.getByLabel('Call Notes',{exact:true}).fill('Needs three bedrooms. Interested in viewing.');
  await popup.getByLabel('Call Status',{exact:true}).selectOption('completed');
  console.log(`${type}: call form ready`);
  await popup.getByRole('button',{name:'Save Call',exact:true}).click();await popup.waitFor({state:'hidden'});
  console.log(`${type}: call saved`);
  const saved=await page.evaluate(()=>window.__commands.find(c=>c.command==='record_call'));assert.equal(saved.data.call_type,type);assert.equal(saved.data.call_notes,'Needs three bedrooms. Interested in viewing.');
  const callId=await page.evaluate(()=>window.__callRecords.at(-1).id);
  await page.getByRole('button',{name:'View call '+callId,exact:true}).click();
  popup=page.getByRole('dialog',{name:'Call Details',exact:true});await popup.getByText(type==='agent'?'Agent call':'Direct call',{exact:true}).waitFor();
  assert.equal(await popup.getByRole('button',{name:'Convert to Inquiry',exact:true}).count(),1);
  await popup.getByRole('button',{name:'Book Appointment',exact:true}).click();
  popup=page.getByRole('dialog',{name:'Book Appointment',exact:true});
  assert.equal(await popup.getByLabel('Property Ref No *',{exact:true}).inputValue(),'C7-101');
  await popup.getByLabel('Appointment Date & Time (Sri Lanka) *',{exact:true}).fill('2026-12-28T11:30');
  // Required member prevents a booking with incomplete details.
  const before=await page.evaluate(()=>window.__commands.length);
  await popup.getByRole('button',{name:'Book Appointment',exact:true}).click();
  assert.equal(await page.evaluate(()=>window.__commands.length),before);
  await popup.getByLabel('Member *',{exact:true}).selectOption('staff-1');
  await popup.getByLabel('Appointment Notes',{exact:true}).fill('Initial viewing');
  await popup.getByRole('button',{name:'Book Appointment',exact:true}).click();
  await page.getByRole('heading',{name:'Appointments (1)',exact:true}).waitFor();
  console.log(`${type}: appointment booked`);
  const booking=await page.evaluate(()=>window.__commands.find(c=>c.command==='book_appointment'));
  assert.equal(booking.data.member_id,'staff-1');assert.equal(booking.data.scheduled_at,'2026-12-28T06:00:00.000Z');
  await page.getByRole('button',{name:'Move to Inquiries',exact:true}).waitFor();
  await page.getByText(/Staff Member/,{exact:false}).first().waitFor();
  await page.getByRole('button',{name:'Update',exact:true}).click();popup=page.getByRole('dialog',{name:'Update Appointment',exact:true});
  await popup.getByLabel('Status',{exact:true}).selectOption('completed');
  await popup.getByLabel('Appointment Feedback',{exact:true}).fill('Interested in an offer');
  await popup.getByRole('button',{name:'Save Appointment',exact:true}).click();await popup.waitFor({state:'hidden'});
  await page.getByRole('button',{name:'Create Offer',exact:true}).click();
  await page.getByRole('button',{name:'Create Offer',exact:true}).click();popup=page.getByRole('dialog',{name:'Property Offer',exact:true});
  await popup.getByLabel('Completed Appointment *',{exact:true}).selectOption('viewing-1');
  await popup.getByLabel("Buyer's Offer *",{exact:true}).fill('10000000');
  await popup.getByLabel("Seller's Expected Amount *",{exact:true}).fill('12000000');
  await popup.getByLabel('Settled Amount',{exact:true}).fill('11000000');
  await page.evaluate(()=>{window.__failCommand='offer';});
  await popup.getByRole('button',{name:'Save Offer',exact:true}).click();await popup.getByRole('alert').waitFor();
  assert.equal(await popup.getByLabel("Buyer's Offer *",{exact:true}).inputValue(),'10000000','Failed save preserves offer amounts');
  await page.evaluate(()=>{delete window.__failCommand;});
  await popup.getByRole('button',{name:'Save Offer',exact:true}).click();await popup.waitFor({state:'hidden'});
  console.log(`${type}: offer saved`);
  await page.getByRole('button',{name:'Record Advance & Start Legal',exact:true}).click();popup=page.getByRole('dialog',{name:'Record Advance Payment',exact:true});
  await popup.getByLabel('Advance Amount (LKR) *',{exact:true}).fill('1000000');
  await popup.getByLabel('Advance Paid At (Sri Lanka) *',{exact:true}).fill('2026-12-28T12:00');
  await popup.getByRole('button',{name:'Save Advance & Start Legal',exact:true}).click();await popup.waitFor({state:'hidden'});
  await page.getByRole('heading',{name:'Legal Process',exact:true}).waitFor();
  for(const note of ['Deed sent for review','Title report checked']){
   await page.getByRole('button',{name:'+ Add Legal Note',exact:true}).click();popup=page.getByRole('dialog',{name:'Add Legal Note',exact:true});
   await popup.getByLabel('Legal Note *',{exact:true}).fill(note);await popup.getByRole('button',{name:'Add Note',exact:true}).click();await popup.waitFor({state:'hidden'});
   await page.getByText(note,{exact:true}).waitFor();
  }
  assert.equal(await page.getByText('Deed sent for review',{exact:true}).count(),1,'Earlier legal notes remain visible');
  await page.setViewportSize({width:390,height:844});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'Legal view fits mobile');
  await page.screenshot({path:path.join(out,`crm-${type}-legal-mobile.png`),fullPage:true});
  await page.setViewportSize({width:1440,height:1050});
  if(type==='direct'){
   await page.getByRole('button',{name:'Mark Sale Won',exact:true}).click();popup=page.getByRole('dialog',{name:'Complete Sale — Won',exact:true});
   await popup.getByLabel('Sale Completion Notes *',{exact:true}).fill('Sale and transfer completed');
   await popup.getByRole('button',{name:'Confirm Sale Won',exact:true}).click();await popup.waitFor({state:'hidden'});
   await page.getByRole('heading',{name:'Inquiry Outcome',exact:true}).waitFor();
   assert.equal(await page.evaluate(()=>window.__props.detail.record.stage),'closed_won');
  }else{
   await page.getByRole('button',{name:'Mark Lost',exact:true}).click();popup=page.getByRole('dialog',{name:'Mark Process Lost',exact:true});
   await popup.getByLabel('Reason for Loss *',{exact:true}).fill('Agent reported agreement cancelled');await popup.getByRole('button',{name:'Confirm Lost',exact:true}).click();await popup.waitFor({state:'hidden'});
   assert.equal(await page.evaluate(()=>window.__props.detail.record.stage),'closed_lost');
  }
  await page.getByRole('button',{name:'Legal',exact:true}).click();await page.getByText('Title report checked',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'+ Add Legal Note',exact:true}).count(),0,'Closed cases retain a read-only legal history');
 }
 assert.equal(errors.length,0,errors.join('\n'));
 console.log('CRM sale browser passed: Direct/Agent calls, direct booking, required staff member, appointment feedback, offer retry, advance, legal note history, Won/Lost and mobile layout.');
 console.log(`Synthetic UI screenshots: ${out}`);
}
