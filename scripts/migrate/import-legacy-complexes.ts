/** Targeted legacy complex sync. Preview by default; --apply writes atomically. */
import { createClient } from '@supabase/supabase-js';
import { createHash, randomUUID } from 'node:crypto';
import pg from 'pg';
import { loadEnvFile } from './load-env.js';
import { blockLegacyWrite } from './cutover-safety.js';
import { dataPath, writeJsonFile } from './utils.js';
import { planComplexImport, type Row } from './complex-import-plan.js';

loadEnvFile();
loadEnvFile('.env.local');
const args = process.argv.slice(2);
if (args.some(arg => arg !== '--apply')) throw new Error('Usage: tsx scripts/migrate/import-legacy-complexes.ts [--apply]');
const apply = args.includes('--apply');
function env(name: string): string {
  const value = process.env[name];
  if (!value || value.startsWith('REPLACE_ME')) throw new Error(`Missing ${name}`);
  return value;
}

async function main() {
  blockLegacyWrite('import-legacy-complexes', process.argv.slice(2));
  if (env('LEGACY_SUPABASE_URL') === env('SUPABASE_URL')) throw new Error('Legacy and target projects must differ');
  const legacy = createClient(env('LEGACY_SUPABASE_URL'), env('LEGACY_SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
  const source: Row[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await legacy.from('Apartment Complexes')
      .select('Name,"Added By",Developer,Location,"Default Amenities",Address,"Built on"')
      .order('Name').range(from, from + 999);
    if (error) throw new Error(`Legacy complex read failed: ${error.message}`);
    source.push(...(data ?? []));
    if ((data ?? []).length < 1000) break;
  }
  if (!source.length) throw new Error('Legacy directory is empty; no changes made');
  const db = new pg.Client({ connectionString: env('DATABASE_URL'), ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 15000 });
  const run = dataPath('clean', 'complex-imports', `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID()}`);
  await db.connect();
  try {
    await db.query(apply ? 'begin' : 'begin read only');
    await db.query("set local lock_timeout = '10s'");
    await db.query("set local statement_timeout = '30s'");
    if (apply) await db.query('lock table public.apartment_complexes in share row exclusive mode');
    const before = (await db.query<Row>('select * from public.apartment_complexes order by name, id')).rows;
    const plan = planComplexImport(source, before);
    const summary = {
      mode: apply ? 'apply' : 'preview', legacy_rows: source.length, target_before: before.length,
      insert_count: plan.inserts.length, updated_complexes: plan.updates.length,
      filled_fields: plan.updates.reduce<Record<string, number>>((counts, row) => {
        for (const field of Object.keys(row.patch)) counts[field] = (counts[field] ?? 0) + 1;
        return counts;
      }, {}),
      skipped: plan.skipped.length, preserved_conflicts: plan.preserved.length,
      source_sha256: createHash('sha256').update(JSON.stringify(source)).digest('hex'),
    };
    // Backups must reach disk before the first write. Includes all target columns for recovery.
    writeJsonFile(`${run}/source.json`, source);
    writeJsonFile(`${run}/before.json`, before);
    writeJsonFile(`${run}/plan.json`, { summary, ...plan });
    console.log(JSON.stringify({ ...summary, new_complexes: plan.inserts.map(row => row.name), skipped_details: plan.skipped, report: `${run}/plan.json` }, null, 2));
    if (!apply) { await db.query('rollback'); return; }
    // Ambiguities require resolution rather than a partial import.
    if (plan.skipped.length) throw new Error('Review skipped records in the preview; import rolled back');
    for (const row of plan.inserts) {
      const fields = Object.keys(row);
      await db.query(`insert into public.apartment_complexes (${fields.map(f => `"${f}"`).join(',')}) values (${fields.map((_, i) => `$${i + 1}`).join(',')})`, Object.values(row));
    }
    for (const row of plan.updates) {
      const fields = Object.keys(row.patch);
      const result = await db.query(`update public.apartment_complexes set ${fields.map((f, i) => `"${f}" = $${i + 1}`).join(',')} where id = $${fields.length + 1}`, [...Object.values(row.patch), row.id]);
      if (result.rowCount !== 1) throw new Error('Complex update did not affect exactly one row');
    }
    const after = (await db.query<Row>('select * from public.apartment_complexes order by name, id')).rows;
    if (after.length !== before.length + plan.inserts.length) throw new Error('Complex count verification failed');
    const afterById = new Map(after.map(row => [row.id, row]));
    const updatesById = new Map(plan.updates.map(row => [row.id, row.patch]));
    for (const old of before) {
      const actual = afterById.get(old.id);
      const expected = { ...old, ...(updatesById.get(String(old.id)) ?? {}) };
      if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error('Existing record preservation check failed');
    }
    for (const row of plan.inserts) {
      const actual = after.find(item => item.name === row.name);
      if (!actual || Object.entries(row).some(([field, value]) => JSON.stringify(value) !== JSON.stringify(actual[field]))) throw new Error('Inserted detail verification failed');
    }
    const remaining = planComplexImport(source, after);
    if (remaining.inserts.length || remaining.updates.length || remaining.skipped.length) throw new Error('Repeat-import verification failed');
    writeJsonFile(`${run}/after.json`, after);
    await db.query('commit');
    writeJsonFile(`${run}/result.json`, { committed_at: new Date().toISOString(), target_after: after.length, ...summary });
    console.log(`Committed and verified: ${plan.inserts.length} inserted, ${plan.updates.length} enriched. Repeat import has no changes.`);
  } catch (error) {
    await db.query('rollback').catch(() => {});
    throw error;
  } finally { await db.end(); }
}
main().catch(error => { console.error(error instanceof Error ? error.message : 'Complex import failed'); process.exitCode = 1; });
