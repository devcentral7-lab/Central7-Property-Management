/** Admin-only decline actions, including stale confirmations; no live services. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const out = await fs.mkdtemp(path.join(os.tmpdir(), 'central7-social-decline-'));
const bundle = path.join(out, 'actions.cjs');
await build({ absWorkingDir: path.join(root, 'web'), outfile: bundle, bundle: true, platform: 'node', format: 'cjs',
  stdin: { contents: "export * from './src/app/app/social-queue/actions';", resolveDir: path.join(root, 'web') },
  plugins: [{ name: 'synthetic-services', setup(builder) {
    builder.onResolve({ filter: /^(next\/(cache|navigation)|@\/lib\/(auth|audit|supabase\/server))$/ }, ({ path }) => ({ path, namespace: 'mock' }));
    builder.onLoad({ filter: /.*/, namespace: 'mock' }, ({ path: source }) => ({ contents:
      source === 'next/cache' ? 'export const revalidatePath=(path)=>globalThis.testState.paths.push(path);' :
      source === 'next/navigation' ? 'export function unstable_rethrow(){}' :
      source.endsWith('/auth') ? 'export const requireProfile=async()=>({role:globalThis.testState.role,display_name:"Test Admin"});export const canAccessSocialQueue=async()=>true;' :
      source.endsWith('/audit') ? 'export const logAudit=async(event)=>globalThis.testState.audits.push(event);' :
      'export const createClient=async()=>{globalThis.testState.databaseCalls++;return globalThis.mockDatabase;};' }));
    builder.onResolve({ filter: /^(\.\/|@\/)/ }, args => ({ path: (args.path.startsWith('@/') ? path.join(root, 'web/src', args.path.slice(2)) : path.resolve(args.resolveDir, args.path)) + '.ts', namespace: 'source' }));
    builder.onLoad({ filter: /.*/, namespace: 'source' }, async ({ path: source }) => ({ contents: await fs.readFile(source, 'utf8'), loader: 'ts', resolveDir: path.dirname(source) }));
  } }],
});
const api = createRequire(import.meta.url)(bundle);
const initial = { id: 'queue-1', ref_no: 'C7-100', approved_at: '2026-12-23T08:00:00Z', completed_at: null,
  approved_action: 'Publish', requested_platforms: ['Facebook'], platform_dates: {}, updated_at: '2026-12-23T08:00:00Z' };
let state;
function reset(changes = {}) {
  state = globalThis.testState = { role: 'Admin', row: structuredClone(initial), audits: [], rpcCalls: [], paths: [], databaseCalls: 0, ...changes };
}
globalThis.mockDatabase = { from(table) {
  assert.equal(table, 'social_media_queue', 'Decline never changes the property');
  const filters = [];
  const query = {
    select() { return query; },
    eq(key, value) { filters.push(row => row[key] === value); return query; },
    is(key, value) { filters.push(row => row[key] === value); return query; },
    async maybeSingle() {
      if (state.queryError) return { data: null, error: { message: state.queryError } };
      const matches = state.row && filters.every(filter => filter(state.row));
      const data = matches ? structuredClone(state.row) : null;
      return { data, error: null };
    },
  };
  return query;
}, async rpc(name, args) {
  assert.equal(name, 'decline_social_queue_request');
  assert.equal(args.p_id, 'queue-1');
  assert.equal(args.p_expected_updated_at, initial.updated_at);
  state.rpcCalls.push(args);
  if (state.concurrentChange) return { error: { message: 'This request changed or was removed' } };
  state.row = null;
  return { error: null };
} };
function form(reason = '') { const data = new FormData(); data.set('id', 'queue-1'); data.set('reason', reason); return data; }
let checks = 0;
for (const role of ['User', 'Manager', 'Social Media Manager', 'Agent']) {
  for (const action of ['declineSocialQueueItem', 'declineApprovedSocialQueueItem']) {
    reset({ role });
    const result = await api[action](form());
    assert.equal(result.ok, false); assert.match(result.error, /Only Admin/);
    assert.equal(state.databaseCalls, 0); assert.equal(state.audits.length, 0); checks++;
  }
}
for (const [changes, error] of [
  [{ row: null }, /removed/],
  [{ row: { ...initial, completed_at: '2026-12-23T09:00:00Z' } }, /Completed/],
  [{ row: { ...initial, approved_at: null } }, /awaiting approval/],
  [{ row: { ...initial, platform_dates: { Facebook: { at: '2026-12-23T09:00:00Z' } } } }, /posted platforms/],
  [{ concurrentChange: { updated_at: '2026-12-23T09:00:00Z', platform_dates: { Facebook: {} } } }, /changed or was removed/],
  [{ concurrentChange: { completed_at: '2026-12-23T09:00:00Z' } }, /changed or was removed/],
  [{ queryError: 'Synthetic database error' }, /Synthetic database error/],
]) {
  reset(changes);
  const result = await api.declineApprovedSocialQueueItem(form());
  assert.equal(result.ok, false); assert.match(result.error, error);
  assert.equal(state.audits.length, 0); assert.equal(state.paths.length, 0);
  if (changes.row !== null) assert.ok(state.row, 'Failed decline preserves the queue item'); checks++;
}
reset();
assert.equal((await api.declineApprovedSocialQueueItem(new FormData())).ok, false); checks++;
reset();
assert.equal((await api.declineApprovedSocialQueueItem(form('x'.repeat(501)))).ok, false); assert.ok(state.row); checks++;
reset();
assert.equal((await api.declineSocialQueueItem(form())).ok, false, 'An old Admin Approvals confirmation cannot decline a newly approved request');
assert.ok(state.row); checks++;
for (const approved of [true, false]) {
  reset({ row: { ...initial, approved_at: approved ? initial.approved_at : null } });
  const result = await api[approved ? 'declineApprovedSocialQueueItem' : 'declineSocialQueueItem'](form('  Duplicate request  '));
  assert.equal(result.ok, true); assert.equal(state.row, null); assert.equal(state.audits.length, 0, 'The transaction writes history once');
  assert.equal(state.rpcCalls.length, 1);
  assert.equal(state.rpcCalls[0].p_reason, 'Duplicate request');
  assert.equal(state.rpcCalls[0].p_stage, approved ? 'approved' : 'pending');
  for (const page of ['/app/social-queue', '/app/admin-approvals', '/app/activity', '/app/properties', '/app']) assert.ok(state.paths.includes(page));
  checks++;
}
reset();
assert.equal((await api.declineApprovedSocialQueueItem(form())).ok, true, 'Reason remains optional');
assert.equal(state.rpcCalls[0].p_reason, null); checks++;
console.log(`Social queue decline passed: ${checks} checks (admin authorization, pending/approved stages, posted/completed protection, stale requests, errors, transactional decline and refresh).`);
