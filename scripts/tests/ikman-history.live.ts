/** Read-only verification of the supplied workbook archive and its access controls. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import XLSX from 'xlsx';
import { parseIkmanHistory, importIkmanHistory } from '../migrate/ikman-history-import.js';
import { loadEnvFile } from '../migrate/load-env.js';
for (const file of ['.env', '.env.local', '.env.production', '.env.production.local']) loadEnvFile(file);
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is missing');
const bytes = fs.readFileSync('Ikman Republish.xlsx');
const workbook = parseIkmanHistory(XLSX.read(bytes, { type: 'buffer' }), 'Ikman Republish.xlsx', createHash('sha256').update(bytes).digest('hex'));
const db = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 15000 });
try {
  await db.connect();
  const verified = await importIkmanHistory(db, workbook, false);
  assert.equal(verified.alreadyImported, workbook.rows.length);
  await db.query('begin read only');
  const { rows: [counts] } = await db.query(`select count(*)::int rows,
    count(*) filter(where reference_state='matched')::int matched,
    count(*) filter(where reference_state='unmatched')::int unmatched,
    count(*) filter(where reference_state='invalid')::int invalid,
    count(*) filter(where raw_decision='')::int blank_decisions
    from public.ikman_spreadsheet_history h join public.ikman_history_imports i on i.id=h.import_id where i.source_fingerprint=$1`, [workbook.fingerprint]);
  assert.equal(counts.rows, workbook.rows.length); assert.equal(counts.invalid, workbook.summary.invalidReferences); assert.equal(counts.blank_decisions, workbook.summary.blankDecisions);
  const { rows: decisions } = await db.query(`select coalesce(nullif(h.raw_decision,''),'(blank)') name,count(*)::int n from public.ikman_spreadsheet_history h join public.ikman_history_imports i on i.id=h.import_id where i.source_fingerprint=$1 group by 1`, [workbook.fingerprint]);
  assert.deepEqual(Object.fromEntries(decisions.map(row => [row.name, row.n])), workbook.summary.decisionCounts);
  const { rows: states } = await db.query('select status::text,count(*)::int total from public.ikman_republish_items group by status order by status');
  const { rows: profiles } = await db.query("select distinct on(role) id,role::text from public.profiles where active and role::text in ('Admin','User','Social Media Manager') order by role,id");
  await db.query('rollback');
  for (const profile of profiles) {
    await db.query('begin read only'); await db.query('set local role authenticated'); await db.query("select set_config('request.jwt.claim.sub',$1,true)", [profile.id]);
    if (profile.role === 'Admin') {
      const { rows: [page] } = await db.query("select public.ikman_spreadsheet_history_page('','','','',1) data");
      assert.ok(page.data.total >= workbook.rows.length); assert.equal(page.data.rows.length, 25);
      assert.equal('source_values' in page.data.rows[0], false); assert.equal('source_hash' in page.data.rows[0], false);
      const { rows: [blank] } = await db.query("select public.ikman_spreadsheet_history_page('','blank','','',1) data"); assert.ok(blank.data.total >= workbook.summary.blankDecisions);
      const { rows: [access] } = await db.query("select has_table_privilege('authenticated','public.ikman_history_imports','insert') can_insert,has_table_privilege('authenticated','public.ikman_spreadsheet_history','update') can_update");
      assert.equal(access.can_insert, false); assert.equal(access.can_update, false);
    } else {
      const { rows: [raw] } = await db.query('select count(*)::int n from public.ikman_spreadsheet_history'); assert.equal(raw.n, 0);
      const denied = await db.query("select public.ikman_spreadsheet_history_page('','','','',1)").then(() => false, error => /Admin only/.test(error.message)); assert.equal(denied, true);
    }
    await db.query('rollback');
  }
  console.log('Ikman history live verification passed:', JSON.stringify({ ...counts, sourceValuesVerified: workbook.rows.length, newRequestsCreated: 0, liveRequestCounts: states, roleChecks: profiles.map(profile => profile.role) }));
} catch (error) { console.error(error instanceof Error ? error.message : 'History verification failed'); process.exitCode = 1; }
finally { await db.end(); }
