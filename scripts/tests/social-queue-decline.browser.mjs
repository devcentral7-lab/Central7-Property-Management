/** Actual queue card and confirmation dialog with synthetic server actions. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const webRequire = createRequire(path.join(root, 'web/package.json'));
const { chromium } = await import(process.argv[2] ? pathToFileURL(process.argv[2]).href : 'playwright-core');
const out = await fs.mkdtemp(path.join(os.tmpdir(), 'central7-social-decline-browser-'));
await build({ absWorkingDir: path.join(root, 'web'), outfile: path.join(out, 'app.js'), bundle: true, format: 'iife', jsx: 'automatic',
  nodePaths: [path.join(root, 'web/node_modules')], tsconfigRaw: { compilerOptions: { jsx: 'react-jsx' } },
  stdin: { contents: `import React from 'react';import {createRoot} from 'react-dom/client';import {QueueItemCard} from '@/app/app/social-queue/queue-actions';import {DeclinedRequestsPanel} from '@/app/app/dashboard/declined-requests-panel';
    window.calls=[];const params=new URLSearchParams(location.search);
    const app=createRoot(document.getElementById('root'));if(params.has('dashboard'))DeclinedRequestsPanel().then(element=>{app.render(element);window.dashboardReady=true;});else app.render(<QueueItemCard id="queue-1" refNo="C7-100" done={params.has('done')} canDecline={(params.get('role')??'Admin')==='Admin'} platforms={['Facebook','Instagram']} dates={params.has('posted')?{Facebook:{at:'2026-12-23T08:00:00Z'}}:{}}><p>C7-100</p></QueueItemCard>);`, resolveDir: path.join(root, 'web'), loader: 'tsx' },
  plugins: [{ name: 'synthetic-actions', setup(builder) {
    builder.onResolve({ filter: /^@\/app\/app\/social-queue\/actions$/ }, () => ({ path: 'actions', namespace: 'mock' }));
    builder.onResolve({ filter: /^@\/lib\/declined-requests$/ }, () => ({ path: 'declines', namespace: 'mock' }));
    builder.onResolve({ filter: /^@\/app\/app\/properties\/property-modal$/ }, () => ({ path: 'property-link', namespace: 'mock' }));
    builder.onLoad({ filter: /.*/, namespace: 'mock' }, ({path:name}) => ({ loader: 'jsx', contents: name === 'property-link' ? `import React from 'react';export const PropertyLink=({refNo,children})=><a href={'/app/properties/'+refNo}>{children}</a>;` : name === 'declines' ? `export async function loadMyDeclinedRequests(){const mode=new URLSearchParams(location.search).get('dashboard');if(mode==='error')throw Error('Could not load your declined requests. Please refresh to try again.');return {requests:mode==='empty'?[]:[{id:'decline-1',ref_no:'C7-100',request_action:'Republish',reason:'Please update the photos.\\nThen submit again.',declined_by_name:'Admin',occurred_at:'2026-12-23T08:00:00Z'},{id:'decline-2',ref_no:'C7-101',request_action:'Publish',reason:null,declined_by_name:'Admin',occurred_at:'2026-12-22T08:00:00Z'}],total:mode==='empty'?0:2};}` : `
      export async function declineApprovedSocialQueueItem(data){window.calls.push({id:data.get('id'),reason:data.get('reason')});if(window.holdDecline)return await new Promise(resolve=>window.resolveDecline=resolve);return window.declineReply??{ok:true};}
      export const declineSocialQueueItem=async()=>({ok:true});export const approveSocialQueueItem=async()=>({ok:true});export const publishSocialQueueItem=async()=>({ok:true});export const revertSocialQueueItem=async()=>({ok:true});export const setSocialQueuePlatform=async()=>({ok:true});` }));
    builder.onResolve({ filter: /^react(?:-dom)?(?:\/.*)?$/ }, args => ({ path: webRequire.resolve(args.path), namespace: 'source' }));
    builder.onResolve({ filter: /^@\// }, args => {
      const source = path.join(root, 'web/src', args.path.slice(2));
      return { path: source + (existsSync(source + '.tsx') ? '.tsx' : '.ts'), namespace: 'source' };
    });
    builder.onResolve({ filter: /.*/ }, args => ({ path: path.isAbsolute(args.path) ? args.path : createRequire(path.join(args.resolveDir, 'test.cjs')).resolve(args.path), namespace: 'source' }));
    builder.onLoad({ filter: /.*/, namespace: 'source' }, async ({ path: source }) => ({ contents: await fs.readFile(source, 'utf8'), loader: /\.tsx?$/.test(source) ? 'tsx' : 'jsx', resolveDir: path.dirname(source) }));
  } }],
});
const styles = await webRequire('postcss')([webRequire('@tailwindcss/postcss')()]).process(await fs.readFile(path.join(root, 'web/src/app/globals.css'), 'utf8'), { from: path.join(root, 'web/src/app/globals.css') });
const server = http.createServer(async (req, res) => {
  if (req.url.startsWith('/app.js')) { res.setHeader('Content-Type', 'text/javascript'); res.end(await fs.readFile(path.join(out, 'app.js'))); }
  else if (req.url.startsWith('/app.css')) { res.setHeader('Content-Type', 'text/css'); res.end(styles.css); }
  else { res.setHeader('Content-Type', 'text/html'); res.end('<html><head><link rel="stylesheet" href="/app.css"></head><body><main style="padding:20px"><div id="root"></div></main><script src="/app.js"></script></body></html>'); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({ headless: true, executablePath: process.env.CRM_TEST_BROWSER });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = []; page.on('pageerror', error => errors.push(error.message)); page.setDefaultTimeout(10000);
  const base = 'http://127.0.0.1:' + server.address().port;
  const decline = page.getByRole('button', { name: 'Decline', exact: true });
  const popup = page.getByRole('dialog', { name: 'Decline Social Media Request', exact: true });
  await page.goto(base); await decline.click(); await popup.waitFor();
  await popup.getByText('C7-100', { exact: true }).waitFor();
  await popup.getByLabel('Reason (optional)').fill('Incorrect request');
  await popup.getByRole('button', { name: 'Cancel', exact: true }).click();
  assert.equal(await page.evaluate(() => window.calls.length), 0, 'Cancel never changes the queue');
  await decline.click(); assert.equal(await popup.getByLabel('Reason (optional)').inputValue(), '');
  await page.evaluate(() => window.declineReply = { ok: false, error: 'Only Admin can decline this request' });
  await popup.getByRole('button', { name: 'Confirm Decline', exact: true }).click();
  await popup.getByRole('alert').filter({ hasText: 'Only Admin' }).waitFor();
  assert.equal(await popup.isVisible(), true, 'Server errors keep the dialog open');
  await popup.getByLabel('Reason (optional)').fill('Duplicate listing');
  await page.evaluate(() => window.holdDecline = true);
  await popup.getByRole('button', { name: 'Confirm Decline', exact: true }).click();
  await page.waitForFunction(() => typeof window.resolveDecline === 'function');
  assert.equal(await popup.getByRole('button', { name: 'Cancel', exact: true }).isDisabled(), true);
  await page.keyboard.press('Escape'); assert.equal(await popup.isVisible(), true, 'Pending declines cannot be dismissed');
  await page.evaluate(() => window.resolveDecline({ ok: true })); await popup.waitFor({ state: 'hidden' });
  assert.deepEqual(await page.evaluate(() => window.calls.at(-1)), { id: 'queue-1', reason: 'Duplicate listing' });
  for (const query of ['?role=User', '?role=Social%20Media%20Manager', '?done=1']) {
    await page.goto(base + query); await page.getByText('C7-100', { exact: true }).waitFor();
    assert.equal(await decline.count(), 0, 'Decline is only shown to admins on pending items');
  }
  await page.goto(base + '?posted=1'); await decline.waitFor();
  assert.equal(await decline.isDisabled(), true, 'Posted platforms retain their status');
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto(base); await decline.click(); await popup.waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.screenshot({ path: path.join(out, 'decline-mobile.png'), fullPage: true });
  await page.keyboard.press('Escape'); await popup.waitFor({ state: 'hidden' });
  await page.goto(base + '?dashboard=1');
  const panel = page.getByRole('region', { name: 'Declined Requests', exact: true });
  await panel.waitFor();
  assert.equal(await panel.getByRole('listitem').count(), 2);
  await panel.getByText('Please update the photos.', { exact: false }).waitFor();
  await panel.getByText('No reason provided.', { exact: true }).waitFor();
  assert.equal(await panel.getByRole('link', { name: 'C7-100', exact: true }).getAttribute('href'), '/app/properties/C7-100');
  await panel.getByText('Admin · 23 Dec 2026, 13:30', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.screenshot({ path: path.join(out, 'declined-requests-mobile.png'), fullPage: true });
  await page.goto(base + '?dashboard=empty'); await page.waitForFunction(() => window.dashboardReady);
  assert.equal(await panel.count(), 0, 'No empty notification section');
  await page.goto(base + '?dashboard=error'); await page.getByRole('status').filter({hasText:'Could not load your declined requests'}).waitFor();
  assert.deepEqual(errors, []);
  console.log('Social queue browser passed: admin visibility, confirmation, errors, mobile layout and declined request dashboard details/links/Colombo time/empty/error states.');
} finally { await browser.close(); server.close(); }
