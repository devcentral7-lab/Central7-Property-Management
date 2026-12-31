/** Exact directory reconciliation. Preview is read-only; explicit --apply is required. */
import { createClient } from '@supabase/supabase-js';
import pg from 'pg';
import { randomUUID, createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { loadEnvFile } from './load-env.js';
import { blockLegacyWrite } from './cutover-safety.js';
import { dataPath, writeJsonFile } from './utils.js';
import { complexKey, planComplexParity } from './complex-parity-plan.js';
import { COMPLEX_ALIASES, tidyName } from './complexes.js';
import type { Row } from './complex-import-plan.js';

loadEnvFile(); loadEnvFile('.env.local');
const args = process.argv.slice(2);
if (args.some(arg => !['--apply', '--unlink-extras'].includes(arg))) throw new Error('Usage: tsx scripts/migrate/match-legacy-complexes.ts [--apply --unlink-extras]');
const apply = args.includes('--apply');
const allowUnlink = args.includes('--unlink-extras');
function env(name: string): string {
  const value = process.env[name];
  if (!value || value.startsWith('REPLACE_ME')) throw new Error(`Missing ${name}`);
  return value;
}

async function main() {
  blockLegacyWrite('match-legacy-complexes', process.argv.slice(2));
  if (env('LEGACY_SUPABASE_URL') === env('SUPABASE_URL')) throw new Error('Source and target must differ');
  const legacy = createClient(env('LEGACY_SUPABASE_URL'), env('LEGACY_SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
  const source: Row[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await legacy.from('Apartment Complexes')
      .select('Name,"Added By",Developer,Location,"Default Amenities",Address,"Built on"').order('Name').range(from, from + 999);
    if (error) throw new Error(`Legacy directory read failed: ${error.message}`);
    source.push(...(data ?? []));
    if ((data ?? []).length < 1000) break;
  }
  const db = new pg.Client({ connectionString: env('DATABASE_URL'), ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 15000 });
  const run = dataPath('clean', 'complex-reconciliation', `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID()}`);
  await db.connect();
  try {
    // Read references before starting the write transaction so network calls do not hold locks.
    const initialTarget = (await db.query<Row>('select * from public.apartment_complexes order by name, id')).rows;
    const initialPlan = planComplexParity(source, initialTarget);
    const initialLinks = (await db.query<Row>('select id, ref_no, apartment_complex_id from public.properties where apartment_complex_id = any($1::uuid[]) order by id', [initialPlan.extras.map(row => row.id)])).rows;
    const legacyLinks: Row[] = [];
    const refs = initialLinks.map(row => row.ref_no);
    for (let from = 0; from < refs.length; from += 80) {
      const { data, error } = await legacy.from('C7_Pulse_DB_Dev').select('"Ref No","Apartment Complex"').in('Ref No', refs.slice(from, from + 80));
      if (error) throw new Error(`Legacy property lookup failed: ${error.message}`);
      legacyLinks.push(...(data ?? []));
    }
    await db.query(apply ? 'begin' : 'begin read only');
    await db.query("set local lock_timeout = '10s'");
    await db.query("set local statement_timeout = '30s'");
    if (apply) {
      await db.query('lock table public.apartment_complexes in share row exclusive mode');
      // Prevent new foreign-key links to the complexes being removed during verification.
      await db.query('select id from public.apartment_complexes where id = any($1::uuid[]) for update', [initialPlan.extras.map(row => row.id)]);
    }
    const before = (await db.query<Row>('select * from public.apartment_complexes order by name, id')).rows;
    if (!isDeepStrictEqual(before, initialTarget)) throw new Error('Directory changed during comparison; run again');
    const plan = planComplexParity(source, before);
    const links = (await db.query<Row>(`select * from public.properties where apartment_complex_id = any($1::uuid[]) order by id${apply ? ' for update' : ''}`, [plan.extras.map(row => row.id)])).rows;
    if (!isDeepStrictEqual(links.map(row => ({ id: row.id, ref_no: row.ref_no, apartment_complex_id: row.apartment_complex_id })), initialLinks)) throw new Error('Affected property links changed; run again');
    const aliases = new Map(Object.entries(COMPLEX_ALIASES).map(([from, to]) => [complexKey(from), to]));
    const desiredNames = new Map(plan.desired.map(row => [complexKey(row.name), String(row.name)]));
    const extraById = new Map(plan.extras.map(row => [row.id, String(row.name)]));
    const moves = links.map(row => {
      const old = legacyLinks.filter(item => tidyName(item['Ref No']) === row.ref_no);
      if (old.length > 1) throw new Error(`Ambiguous legacy property reference: ${String(row.ref_no)}`);
      const sourceName = tidyName(old[0]?.['Apartment Complex']);
      const resolved = desiredNames.get(complexKey(aliases.get(complexKey(sourceName)) ?? sourceName)) ?? null;
      return { id: row.id, ref_no: row.ref_no, from: extraById.get(row.apartment_complex_id), to: resolved };
    });
    const summary = { mode: apply ? 'apply' : 'preview', source_count: source.length, before_count: before.length, extras: plan.extras.map(row => row.name), updated_complexes: plan.updates.length, inserted_complexes: plan.inserts.length, affected_properties: links.length, remapped: moves.filter(row => row.to).length, unassigned: moves.filter(row => !row.to).length, source_sha256: createHash('sha256').update(JSON.stringify(source)).digest('hex') };
    writeJsonFile(`${run}/source.json`, source);
    writeJsonFile(`${run}/before.json`, before);
    writeJsonFile(`${run}/properties-before.json`, links);
    writeJsonFile(`${run}/legacy-property-complexes.json`, legacyLinks);
    writeJsonFile(`${run}/plan.json`, { summary, ...plan, moves });
    console.log(JSON.stringify({ ...summary, report: `${run}/plan.json` }, null, 2));
    if (!apply) { await db.query('rollback'); return; }
    if (moves.some(row => !row.to) && !allowUnlink) throw new Error('Unresolved links require an explicit decision; no changes applied');
    for (const row of plan.inserts) {
      const fields = Object.keys(row);
      await db.query(`insert into public.apartment_complexes (${fields.map(f => `"${f}"`).join(',')}) values (${fields.map((_, i) => `$${i + 1}`).join(',')})`, Object.values(row));
    }
    for (const row of plan.updates) {
      const fields = Object.keys(row.patch);
      const result = await db.query(`update public.apartment_complexes set ${fields.map((f, i) => `"${f}" = $${i + 1}`).join(',')} where id = $${fields.length + 1}`, [...Object.values(row.patch), row.id]);
      if (result.rowCount !== 1) throw new Error('Unexpected complex update count');
    }
    const retained = (await db.query<Row>('select * from public.apartment_complexes order by name, id')).rows;
    const byName = new Map(retained.map(row => [complexKey(row.name), row]));
    for (const move of moves) {
      // Preserve the former complex label when no valid tower can be inferred.
      const result = await db.query(`update public.properties set apartment_complex_id = $1,
        type_attributes = coalesce(type_attributes, '{}'::jsonb) || jsonb_build_object('apartment_complex_name', $2::text)
        where id = $3`, [move.to ? byName.get(complexKey(move.to))?.id : null, move.to ?? move.from, move.id]);
      if (result.rowCount !== 1) throw new Error('Unexpected property update count');
    }
    const deleted = await db.query('delete from public.apartment_complexes where id = any($1::uuid[])', [plan.extras.map(row => row.id)]);
    if (deleted.rowCount !== plan.extras.length) throw new Error('Unexpected deletion count');
    const after = (await db.query<Row>('select * from public.apartment_complexes order by name, id')).rows;
    const remaining = planComplexParity(source, after);
    if (after.length !== source.length || remaining.extras.length || remaining.inserts.length || remaining.updates.length) throw new Error('Legacy parity verification failed');
    for (const old of before.filter(row => !extraById.has(row.id))) {
      const expected = { ...old, ...(plan.updates.find(row => row.id === old.id)?.patch ?? {}) };
      if (!isDeepStrictEqual(after.find(row => row.id === old.id), expected)) throw new Error('New-system-only detail preservation failed');
    }
    const propertiesAfter = (await db.query<Row>('select * from public.properties where id = any($1::uuid[]) order by id', [links.map(row => row.id)])).rows;
    if (propertiesAfter.length !== links.length) throw new Error('Property record preservation failed');
    for (const old of links) {
      const move = moves.find(row => row.id === old.id)!;
      const actual = propertiesAfter.find(row => row.id === old.id)!;
      const expected = { ...old, apartment_complex_id: move.to ? byName.get(complexKey(move.to))?.id : null, type_attributes: { ...((old.type_attributes ?? {}) as Row), apartment_complex_name: move.to ?? move.from }, updated_at: actual.updated_at };
      if (!isDeepStrictEqual(actual, expected)) throw new Error('Unrelated property detail changed; rolled back');
    }
    writeJsonFile(`${run}/after.json`, after);
    writeJsonFile(`${run}/properties-after.json`, propertiesAfter);
    await db.query('commit');
    writeJsonFile(`${run}/result.json`, { ...summary, after_count: after.length, committed_at: new Date().toISOString() });
    console.log(`Committed: directory matches all ${source.length} legacy complexes; ${plan.extras.length} extras removed. All ${links.length} affected property records retained.`);
  } catch (error) { await db.query('rollback').catch(() => {}); throw error; }
  finally { await db.end(); }
}
main().catch(error => { console.error(error instanceof Error ? error.message : 'Complex reconciliation failed'); process.exitCode = 1; });
