/** CRM_CALL_FORM_SMOKE=1 node scripts/tests/crm.browser.mjs [playwright-core] */
import assert from 'node:assert/strict';
import path from 'node:path';
export async function runCallFormBrowser({page,base,out,errors}){
 page.setDefaultTimeout(30000);
 await page.goto(`${base}?list=1`);
 await page.evaluate(()=>{
  window.__clients.push({id:'agent-1',customer_name:'Example Agent',phone:'0779999999',company_name:'Agency One',phone_2:'0779999998',call_type:'agent',contact_source:'Facebook',updated_at:'2026-12-23T04:00:00Z'});
  window.__inquiries.push({id:'agent-inquiry',client_id:'agent-1',title:'Agent requirement'});
  window.__inquiries.push({id:'held-inquiry',client_id:'client-1',title:'Apartment on hold',inquiry_status:'On Hold'},{id:'closed-inquiry',client_id:'client-1',title:'Apartment closed',inquiry_status:'Closed',closed_at:'2026-12-23T00:00:00Z'});
 });
 await page.getByRole('button',{name:'+ Record Phone Call',exact:true}).click();
 const popup=page.getByRole('dialog',{name:'Record Phone Call',exact:true});
 const clientName=popup.getByRole('combobox',{name:'Customer Name *',exact:true});
 assert.equal(await popup.getByRole('button',{name:'Client Call',exact:true}).getAttribute('aria-pressed'),'true');
 assert.equal(await popup.getByRole('button',{name:/^(New Client|Existing Client)$/}).count(),0);
 assert.equal(await popup.locator('select[name="call_type"]').count(),0);
 assert.equal(await popup.locator('select[name="call_status"],select[name="direction"]').count(),0,'Status and direction are automatic');
 assert.equal(await page.evaluate(()=>window.__searchReads?.length??0),0,'Blank names make no search request');
 await popup.getByRole('checkbox',{name:'Link to Existing Inquiry',exact:true}).check();
 assert.equal(await popup.getByRole('button',{name:'Save Call',exact:true}).isDisabled(),true,'An inquiry link requires an existing caller');
 await clientName.fill('Example');
 await popup.getByRole('option',{name:'Example Client 0771234567',exact:true}).waitFor();
 assert.equal(await popup.getByRole('option',{name:'Example Agent \u00b7 Agency One 0779999999',exact:true}).count(),0,'Client Call only suggests clients');
 await clientName.press('ArrowDown');await clientName.press('Enter');
 assert.equal(await clientName.inputValue(),'Example Client');
 assert.equal(await popup.getByLabel('Phone Number *',{exact:true}).inputValue(),'0771234567');
 assert.equal(await popup.getByLabel('Contact Source',{exact:true}).inputValue(),'Website');
 await popup.getByRole('button',{name:'Save Call',exact:true}).click();
 assert.equal(await page.evaluate(()=>window.__commands.length),0,'An opted-in link requires a real inquiry selection');
 await popup.getByLabel('Find Existing Inquiry',{exact:true}).fill('Apartment');
 await popup.getByRole('option',{name:'Apartment inquiry',exact:true}).waitFor();
 assert.equal(await popup.getByRole('option',{name:/Apartment (on hold|closed)/}).count(),0);
 await popup.getByRole('option',{name:'Apartment inquiry',exact:true}).click();
 await popup.getByLabel('Call Notes',{exact:true}).fill('Follow-up for the active requirement');
 await page.evaluate(()=>window.__failCommand='record_call');
 await popup.getByRole('button',{name:'Save Call',exact:true}).click();await popup.getByRole('alert').waitFor();
 assert.equal(await popup.locator('input[name="case_id"]').inputValue(),'inquiry-1','Failed saves retain the inquiry link');
 await page.evaluate(()=>delete window.__failCommand);
 await popup.getByRole('button',{name:'Save Call',exact:true}).click();await popup.waitFor({state:'hidden'});
 let saved=await page.evaluate(()=>window.__commands.filter(c=>c.command==='record_call').at(-1));
 assert.equal(saved.id,'client-1');assert.equal(saved.data.call_type,'direct');assert.equal(saved.data.case_id,'inquiry-1');
 assert.equal(saved.data.call_status,'completed');assert.equal(saved.data.direction,'incoming');
 assert.equal(saved.data.call_notes,'Follow-up for the active requirement');
 assert.equal(await page.evaluate(()=>window.__clients.length),2,'An existing contact is reused');

 // Unmatched names can be saved directly, without a new/existing mode selector.
 await page.getByRole('button',{name:'+ Record Phone Call',exact:true}).click();
 await clientName.fill('New Client Name');await popup.getByText('No clients found.',{exact:true}).waitFor();
 await popup.getByLabel('Phone Number *',{exact:true}).fill('0771111122');
 await popup.getByLabel('Property Ref No (Optional)',{exact:true}).fill('C7-101');
 await popup.getByLabel('Contact Source',{exact:true}).selectOption('Ikman.lk');
 await popup.getByLabel('Call Time (Sri Lanka)',{exact:true}).fill('2026-12-29T09:30');
 await popup.getByLabel('Call Notes',{exact:true}).fill('Three bedrooms in Colombo');
 await page.evaluate(()=>{window.__failCommand='record_call';});
 await popup.getByRole('button',{name:'Save Call',exact:true}).click();await popup.getByRole('alert').waitFor();
 assert.equal(await clientName.inputValue(),'New Client Name');assert.equal(await popup.getByLabel('Phone Number *',{exact:true}).inputValue(),'0771111122');
 await page.evaluate(()=>{delete window.__failCommand;});
 await popup.getByRole('button',{name:'Save Call',exact:true}).click();await popup.waitFor({state:'hidden'});
 saved=await page.evaluate(()=>window.__commands.filter(c=>c.command==='record_call').at(-1));
 assert.equal(saved.id,null);assert.equal(saved.data.customer_name,'New Client Name');assert.equal(saved.data.called_at,'2026-12-29T04:00:00.000Z');assert.equal(saved.data.ref_no,'C7-101');assert.equal(saved.data.contact_source,'Ikman.lk');assert.equal(saved.data.call_notes,'Three bedrooms in Colombo');

 // Switching tabs cancels old suggestions and removes the selected contact/link.
 await page.getByRole('button',{name:'+ Record Phone Call',exact:true}).click();
 await clientName.fill('Example');await popup.getByRole('option',{name:'Example Client 0771234567',exact:true}).click();
 await popup.getByRole('checkbox',{name:'Link to Existing Inquiry',exact:true}).check();
 await popup.getByLabel('Find Existing Inquiry',{exact:true}).fill('Apartment');await popup.getByRole('option',{name:'Apartment inquiry',exact:true}).click();
 await clientName.fill('Nobody');await popup.getByText('No clients found.',{exact:true}).waitFor();
 await popup.getByRole('checkbox',{name:'Link to Existing Inquiry',exact:true}).uncheck();
 assert.equal(await popup.getByRole('checkbox',{name:'Link to Existing Inquiry',exact:true}).isChecked(),false,'Closing name suggestions must not swallow the toggle click');
 await clientName.fill('Example');await popup.getByRole('option',{name:'Example Client 0771234567',exact:true}).click();
 await popup.getByRole('checkbox',{name:'Link to Existing Inquiry',exact:true}).check();
 await popup.getByLabel('Find Existing Inquiry',{exact:true}).fill('Apartment');await popup.getByRole('option',{name:'Apartment inquiry',exact:true}).click();
 await popup.getByRole('button',{name:'Agent Call',exact:true}).click();
 const agentName=popup.getByRole('combobox',{name:'Agent Name *',exact:true});
 assert.equal(await agentName.inputValue(),'');assert.equal(await popup.getByLabel('Agent Phone Number *',{exact:true}).inputValue(),'');assert.equal(await popup.locator('input[name="case_id"]').count(),0);
 await agentName.fill('Agency One');await popup.getByRole('option',{name:'Example Agent \u00b7 Agency One 0779999999',exact:true}).click();
 assert.equal(await popup.getByLabel('Agent Phone Number *',{exact:true}).inputValue(),'0779999999');assert.equal(await popup.getByLabel('Contact Source',{exact:true}).inputValue(),'Facebook');
 await popup.getByRole('checkbox',{name:'Link to Existing Inquiry',exact:true}).check();
 await popup.getByLabel('Find Existing Inquiry',{exact:true}).fill('Agent requirement');await popup.getByRole('option',{name:'Agent requirement',exact:true}).click();
 await page.setViewportSize({width:390,height:844});
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await page.screenshot({path:path.join(out,'crm-agent-call-autofill-mobile.png'),fullPage:true});
 await popup.getByRole('button',{name:'Save Call',exact:true}).click();await popup.waitFor({state:'hidden'});
 saved=await page.evaluate(()=>window.__commands.filter(c=>c.command==='record_call').at(-1));assert.equal(saved.id,'agent-1');assert.equal(saved.data.call_type,'agent');assert.equal(saved.data.customer_name,'Example Agent');
 assert.equal(saved.data.case_id,'agent-inquiry','Agent calls can link to their active inquiries');
 await page.getByRole('button',{name:'View client Example Agent',exact:true}).click();
 const agentDetails=page.getByRole('dialog',{name:'Agent Details',exact:true});
 await agentDetails.getByText('Agency One',{exact:true}).waitFor();await agentDetails.getByText('0779999998',{exact:true}).waitFor();
 await agentDetails.getByRole('button',{name:'Close',exact:true}).click();

 // A new agent uses the same form. Editing a chosen name clears its identity.
 await page.getByRole('button',{name:'+ Record Phone Call',exact:true}).click();await popup.getByRole('button',{name:'Agent Call',exact:true}).click();
 await agentName.fill('Example');await popup.getByRole('option',{name:'Example Agent \u00b7 Agency One 0779999999',exact:true}).click();
 await agentName.fill('New Agent');
 assert.equal(await popup.getByLabel('Agent Phone Number *',{exact:true}).inputValue(),'');assert.equal(await popup.locator('input[name="case_id"]').count(),0);
 await popup.getByLabel('Agent Phone Number *',{exact:true}).fill('0772222233');
 await popup.getByLabel('Call Time (Sri Lanka)',{exact:true}).fill('2099-01-01T10:30');
 await popup.getByRole('button',{name:'Save Call',exact:true}).click();await popup.waitFor({state:'hidden'});
 saved=await page.evaluate(()=>window.__commands.filter(c=>c.command==='record_call').at(-1));assert.equal(saved.id,null);assert.equal(saved.data.call_type,'agent');assert.equal(saved.data.customer_name,'New Agent');
 assert.equal(saved.data.call_status,'scheduled');assert.equal(saved.data.direction,'outgoing');
 assert.equal(errors.length,0,errors.join('\n'));
 console.log('CRM call form passed: Client/Agent tabs, filtered name suggestions, autofill, existing links, new contacts, failed-save preservation, tab/identity clearing and mobile layout.');
 console.log(`Synthetic UI screenshot: ${out}`);
}
