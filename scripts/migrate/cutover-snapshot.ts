import fs from 'node:fs';
import path from 'node:path';
import { LEGACY_OPTIONAL_TABLES, LEGACY_TABLES } from './constants.js';
import { canonical, env, fingerprint, newRunDirectory, readonlyClient, redact, safeError, slug, verifyProjects, writePrivateJson, type Row } from './cutover-safety.js';

export type TableSnapshot = { file: string; rows: number; sha256: string; columns: string[] };
export type SnapshotManifest = {
  format: 2; mode: 'read-only'; complete: true; started_at: string; completed_at: string;
  source_project: string; target_project: string; source_consistency: string;
  discovered_source_tables: string[]; discovery_error: string | null; optional_missing: string[];
  source: Record<string, TableSnapshot>; target: Record<string, TableSnapshot>;
  target_schema: Row[]; target_constraints: Row[]; target_triggers: Row[];
};

const missingTable = (code: string) => ['42P01','PGRST205'].includes(code);

/** GET-only source adapter. This module has no source mutation method. */
export class LegacyReader {
  constructor(private url: string, private key: string) {}
  async get(route: string, params = new URLSearchParams(), range?: string) {
    const url = new URL(`${this.url.replace(/\/$/,'')}/rest/v1/${route}`);
    url.search = params.toString();
    for (let attempt = 0; ; attempt++) {
      const response = await fetch(url, { method: 'GET', headers: {
        apikey: this.key, Authorization: `Bearer ${this.key}`, Prefer: 'count=exact',
        ...(range ? { Range: range, 'Range-Unit': 'items' } : {}),
      }, signal: AbortSignal.timeout(60000) });
      if ((response.status === 429 || response.status >= 500) && attempt < 3) {
        await new Promise(resolve => setTimeout(resolve, 500 * (attempt + 1))); continue;
      }
      if (!response.ok) {
        const error = await response.json().catch(() => ({})) as {code?: string; message?: string};
        throw Object.assign(new Error(`Legacy ${route || 'schema'}: HTTP ${response.status}: ${error.message || 'read failed'}`), { code: error.code });
      }
      return { data: await response.json(), count: response.headers.get('content-range')?.split('/')[1] };
    }
  }
  async discover(): Promise<string[]> {
    const {data} = await this.get('');
    return Object.keys(data.paths ?? {}).filter(key => key !== '/' && !key.startsWith('/rpc/')).map(key => decodeURIComponent(key.slice(1))).sort();
  }
  async table(table: string): Promise<Row[]> {
    const probe = await this.get(encodeURIComponent(table), new URLSearchParams({select:'*',limit:'1'}));
    if (!Array.isArray(probe.data)) throw new Error(`Legacy ${table}: expected a row array`);
    if (!probe.data.length) {
      if (probe.count !== '0') throw new Error(`Legacy ${table}: empty result without verified zero count`);
      return [];
    }
    const columns = Object.keys(probe.data[0]);
    const order = ['id','Ref No','Name','Name of the City','Username','Date & Time'].find(key => columns.includes(key));
    if (!order) throw new Error(`Legacy ${table}: no supported deterministic ordering column`);
    const orderColumns = order === 'id' ? ['id'] : [order, ...columns.filter(key => key !== order && (probe.data[0][key] === null || typeof probe.data[0][key] !== 'object')).sort()];
    const orderExpression = orderColumns.map(column => `${JSON.stringify(column)}.asc.nullsfirst`).join(',');
    const all: Row[] = []; let expected: number | null = null;
    for (let start = 0; ; start += 1000) {
      const page = await this.get(encodeURIComponent(table), new URLSearchParams({select:'*',order:orderExpression}), `${start}-${start+999}`);
      if (!Array.isArray(page.data)) throw new Error(`Legacy ${table}: expected a row array`);
      const count = Number(page.count);
      if (!page.count || !Number.isSafeInteger(count)) throw new Error(`Legacy ${table}: exact row count was not returned`);
      if (expected === null) expected = count;
      if (count !== expected) throw new Error(`Legacy ${table} changed during pagination; retry the snapshot`);
      all.push(...(redact(page.data) as Row[]));
      if (all.length >= expected) break;
      if (page.data.length !== 1000) throw new Error(`Legacy ${table}: server row cap or incomplete page; snapshot rejected`);
    }
    if (all.length !== expected) throw new Error(`Legacy ${table}: row count verification failed`);
    if (order === 'id' && new Set(all.map(row => canonical(row.id))).size !== all.length) throw new Error(`Legacy ${table}: duplicate IDs or unstable pagination`);
    return all;
  }
}

export async function captureSnapshot(): Promise<string> {
  const identity = verifyProjects(env('LEGACY_SUPABASE_URL'), env('SUPABASE_URL'), env('DATABASE_URL'));
  const run = newRunDirectory('migration-snapshots'), started = new Date().toISOString();
  const reader = new LegacyReader(env('LEGACY_SUPABASE_URL'), env('LEGACY_SUPABASE_SERVICE_ROLE_KEY'));
  let discovered: string[] = [], discoveryError: string | null = null;
  try { discovered = await reader.discover(); } catch (error) { discoveryError = safeError(error); }
  const source: Record<string, TableSnapshot> = {}, target: Record<string, TableSnapshot> = {}, optionalMissing: string[] = [];
  try {
    for (const table of [...new Set([...LEGACY_TABLES, ...LEGACY_OPTIONAL_TABLES, ...discovered])]) {
      try {
        const rows = await reader.table(table), file = `source/${slug(table)}.json`;
        writePrivateJson(path.join(run,file), rows);
        source[table] = {file,rows:rows.length,sha256:fingerprint(rows),columns:Object.keys(rows[0]??{})};
        console.log(`Read legacy ${table}: ${rows.length} rows`);
      } catch (error) {
        if ((LEGACY_OPTIONAL_TABLES as readonly string[]).includes(table) && missingTable(String((error as {code?: string}).code))) { optionalMissing.push(table); continue; }
        throw error;
      }
    }
    if (!source.C7_Pulse_DB_Dev?.rows) throw new Error('Legacy property table is empty; snapshot rejected');
    // A second complete read detects updates/deletes as well as changes in counts.
    for (const [table, metadata] of Object.entries(source)) {
      const rows = await reader.table(table);
      if (rows.length !== metadata.rows || fingerprint(rows) !== metadata.sha256) throw new Error(`Legacy ${table} changed between reads; retry after a write freeze`);
    }
    console.log('Legacy tables verified by two matching reads. Reading the target in one read-only transaction.');
    const db = readonlyClient(env('DATABASE_URL')); await db.connect();
    try {
      await db.query('begin isolation level repeatable read read only');
      const mode = (await db.query('show transaction_read_only')).rows[0].transaction_read_only;
      if (mode !== 'on') throw new Error('Read-only target transaction was not established');
      const tables = (await db.query<{schema:string;name:string}>(`select n.nspname schema,c.relname name from pg_class c join pg_namespace n on n.oid=c.relnamespace
        where n.nspname in ('public','finance') and c.relkind in ('r','p') order by 1,2`)).rows;
      for (const table of tables) {
        if (!/^[a-z_][a-z0-9_]*$/.test(table.schema) || !/^[a-z_][a-z0-9_]*$/.test(table.name)) throw new Error('Unsupported target identifier');
        // PostgreSQL renders timestamps, numeric values and custom enum arrays as JSON.
        // Avoid driver-specific Date objects and unparsed enum-array strings.
        const rows = redact((await db.query(`select to_jsonb(t) as record from "${table.schema}"."${table.name}" t`)).rows.map(row=>row.record)) as Row[];
        rows.sort((a,b) => canonical(a).localeCompare(canonical(b)));
        const name = `${table.schema}.${table.name}`, file = `target/${name}.json`;
        writePrivateJson(path.join(run,file), rows);
        target[name] = {file,rows:rows.length,sha256:fingerprint(rows),columns:Object.keys(rows[0]??{})};
      }
      const schema = (await db.query(`select table_schema,table_name,column_name,data_type,is_nullable,column_default from information_schema.columns where table_schema in ('public','finance') order by 1,2,ordinal_position`)).rows;
      const constraints = (await db.query(`select n.nspname schema,c.relname table_name,con.conname name,pg_get_constraintdef(con.oid) definition
        from pg_constraint con join pg_class c on c.oid=con.conrelid join pg_namespace n on n.oid=c.relnamespace
        where n.nspname in ('public','finance') order by 1,2,3`)).rows;
      const triggers = (await db.query(`select n.nspname schema,c.relname table_name,t.tgname name,pg_get_triggerdef(t.oid) definition
        from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace
        where n.nspname in ('public','finance') and not t.tgisinternal order by 1,2,3`)).rows;
      await db.query('rollback');
      const manifest: SnapshotManifest = {format:2,mode:'read-only',complete:true,started_at:started,completed_at:new Date().toISOString(),
        source_project:identity.source,target_project:identity.target,source_consistency:'two-pass matched; final migration still requires a source write freeze',
        discovered_source_tables:discovered,discovery_error:discoveryError,optional_missing:optionalMissing,source,target,
        target_schema:schema,target_constraints:constraints,target_triggers:triggers};
      writePrivateJson(path.join(run,'manifest.json'),manifest);
      console.log(`Complete read-only snapshot: ${run}`); return run;
    } finally { await db.end(); }
  } catch (error) {
    writePrivateJson(path.join(run,'FAILED.json'),{complete:false,started_at:started,failed_at:new Date().toISOString(),error:safeError(error)});
    throw error;
  }
}

export function readSnapshot(dir: string) {
  const root = path.resolve(dir), manifest = JSON.parse(fs.readFileSync(path.join(root,'manifest.json'),'utf8')) as SnapshotManifest;
  if (manifest.format !== 2 || !manifest.complete || manifest.mode !== 'read-only') throw new Error('Incomplete or unsupported snapshot. Capture a fresh format-2 snapshot.');
  const read = (metadata: TableSnapshot): Row[] => {
    const file = path.resolve(root,metadata.file);
    if (!file.startsWith(root+path.sep)) throw new Error('Snapshot file escapes its directory');
    const rows = JSON.parse(fs.readFileSync(file,'utf8')) as Row[];
    if (!Array.isArray(rows) || rows.length !== metadata.rows || fingerprint(rows) !== metadata.sha256) throw new Error(`Snapshot integrity failed: ${metadata.file}`);
    return rows;
  };
  return {root,manifest,source:Object.fromEntries(Object.entries(manifest.source).map(([table,metadata])=>[table,read(metadata)])),
    target:Object.fromEntries(Object.entries(manifest.target).map(([table,metadata])=>[table,read(metadata)]))};
}
