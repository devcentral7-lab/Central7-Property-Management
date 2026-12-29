import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const out = await fs.mkdtemp(path.join(os.tmpdir(), 'central7-company-sales-period-'));
const bundle = path.join(out, 'period.cjs');
await build({ absWorkingDir: path.join(root, 'web'), outfile: bundle, bundle: true, platform: 'node', format: 'cjs',
  stdin: { contents: "export {resolvePerformancePeriod} from './src/lib/finance-shared';", resolveDir: path.join(root, 'web') } });
const { resolvePerformancePeriod: period } = createRequire(import.meta.url)(bundle);
const NativeDate = globalThis.Date;
let frozen = '2026-12-29T10:00:00Z';
globalThis.Date = class extends NativeDate {
  constructor(...args) { super(...(args.length ? args : [frozen])); }
  static now() { return new NativeDate(frozen).getTime(); }
};
try {
  const ytd = period({}, 'year-to-date');
  assert.deepEqual(ytd, { from: '2026-01-01', to: '2026-12-29', month: '', year: 2026, label: 'Year to date · 2026' });
  assert.deepEqual(period({ from: undefined, to: undefined, month: undefined, year: undefined }, 'year-to-date'), ytd);
  assert.equal(period({}).from, '2026-12-01', 'User dashboard retains its monthly default');
  assert.equal(period({}).to, '2026-12-31');
  const explicitMonth = period({ month: '2', year: '2024' }, 'year-to-date');
  assert.equal(explicitMonth.from, '2024-02-01'); assert.equal(explicitMonth.to, '2024-02-29');
  const fullYear = period({ month: '', year: '2026' }, 'year-to-date');
  assert.equal(fullYear.from, '2026-01-01'); assert.equal(fullYear.to, '2026-12-31');
  const custom = period({ from: '2025-03-02', to: '2025-06-05' }, 'year-to-date');
  assert.equal(custom.from, '2025-03-02'); assert.equal(custom.to, '2025-06-05');
  const swapped = period({ from: '2025-06-05', to: '2025-03-02' }, 'year-to-date');
  assert.equal(swapped.from, '2025-03-02'); assert.equal(swapped.to, '2025-06-05');
  frozen = '2026-12-31T20:00:00Z'; // January 1 in Sri Lanka.
  assert.deepEqual(period({}, 'year-to-date'), { from: '2027-01-01', to: '2027-01-01', month: '', year: 2027, label: 'Year to date · 2027' });
  console.log('Company sales period passed: year-to-date default, explicit filters, leap years, Sri Lanka year rollover and unchanged user defaults.');
} finally { globalThis.Date = NativeDate; }
