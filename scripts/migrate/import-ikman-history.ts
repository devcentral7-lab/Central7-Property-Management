/** History only: never creates requests, approvals, property changes or queue tasks. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import pg from 'pg';
import XLSX from 'xlsx';
import { loadEnvFile } from './load-env.js';
import { parseIkmanHistory, importIkmanHistory } from './ikman-history-import.js';

async function main() {
  const args = process.argv.slice(2), apply = args.includes('--apply'), check = args.includes('--check-db');
  const fileIndex = args.indexOf('--file'), file = path.resolve(fileIndex < 0 ? 'Ikman Republish.xlsx' : args[fileIndex + 1] || '');
  const bytes = fs.readFileSync(file), sha = createHash('sha256').update(bytes).digest('hex');
  const workbook = parseIkmanHistory(XLSX.read(bytes, { type: 'buffer' }), path.basename(file), sha);
  console.log('Workbook:', JSON.stringify({ file: workbook.file, sha256: sha, ...workbook.summary }));
  if (!apply && !check) return;
  for (const env of ['.env', '.env.local', '.env.production', '.env.production.local']) loadEnvFile(env);
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is missing');
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 15000 });
  try { await db.connect(); console.log('Import:', JSON.stringify({ applied: apply, ...await importIkmanHistory(db, workbook, apply) })); }
  finally { await db.end(); }
}
main().catch(error => { console.error(error instanceof Error ? error.message : 'Ikman history import failed'); process.exitCode = 1; });
