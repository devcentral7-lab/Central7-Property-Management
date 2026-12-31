import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

export type Row = Record<string, unknown>;
export const SECRET_KEY = /password|passwd|webauthn|credential|secret|service.?role.?key|access.?token|refresh.?token|private.?key/i;

export function redact(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(redact);
  if (!value || typeof value !== 'object') return value;
  const row = value as Row;
  return Object.fromEntries(Object.entries(row).filter(([key]) => !SECRET_KEY.test(key)).map(([key, item]) =>
    [key, key === 'value' && SECRET_KEY.test(String(row.key ?? '')) ? '[redacted]' : redact(item)]));
}

export function canonical(value: unknown): string {
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.entries(value).filter(([,v]) => v !== undefined).sort(([a],[b]) => a.localeCompare(b)).map(([k,v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  return JSON.stringify(value ?? null);
}
export const fingerprint = (value: unknown) => createHash('sha256').update(canonical(value)).digest('hex');
export const slug = (table: string) => table.replace(/[^\w]+/g, '_').replace(/^_|_$/g, '');
export const entryPoint = (url: string) => Boolean(process.argv[1] && path.resolve(fileURLToPath(url)).toLowerCase() === path.resolve(process.argv[1]).toLowerCase());

export function env(name: string): string {
  const value = process.env[name];
  if (!value || value.startsWith('REPLACE_ME')) throw new Error(`Missing ${name}`);
  return value;
}

export function projectRef(url: string): string {
  const parsed = new URL(url);
  const match = /^([a-z0-9]+)\.supabase\.co$/i.exec(parsed.hostname);
  if (parsed.protocol !== 'https:' || !match || parsed.username || parsed.password) throw new Error('Expected a hosted HTTPS Supabase project URL');
  return match[1].toLowerCase();
}

export function verifyProjects(legacyUrl: string, targetUrl: string, databaseUrl: string) {
  const source = projectRef(legacyUrl), target = projectRef(targetUrl), db = new URL(databaseUrl);
  if (source === target) throw new Error('Source and target projects must be different');
  if (!['postgres:', 'postgresql:'].includes(db.protocol)) throw new Error('Invalid target database connection');
  const hostRef = /^db\.([a-z0-9]+)\.supabase\.co$/i.exec(db.hostname)?.[1];
  const userRef = /\.([a-z0-9]+)$/i.exec(decodeURIComponent(db.username))?.[1];
  if ((hostRef || userRef)?.toLowerCase() !== target) throw new Error('DATABASE_URL does not identify the configured target Supabase project');
  return { source, target };
}

/** The connection itself defaults to read-only, even before the explicit transaction. */
export function readonlyClient(databaseUrl: string) {
  return new pg.Client({ connectionString: databaseUrl, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 20000,
    options: '-c default_transaction_read_only=on -c statement_timeout=60000' });
}

export function writePrivateJson(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2), { encoding: 'utf8', flag: 'wx', mode: 0o600 });
}

export function newRunDirectory(kind: string) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dir = path.resolve('data', 'clean', kind, `${stamp}-${randomUUID()}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function blockLegacyWrite(tool: string, args: string[], defaultWrites = false) {
  if (defaultWrites || args.some(arg => ['--apply','--force','--replace-collisions','--unlink-extras'].includes(arg))) {
    throw new Error(`${tool}: legacy database writes are disabled for cutover preparation. Generate and review a fresh migration comparison first. No database connection was opened.`);
  }
}

export function safeError(error: unknown) {
  let message = error instanceof Error ? error.message : String(error);
  for (const key of ['DATABASE_URL','SUPABASE_SERVICE_ROLE_KEY','LEGACY_SUPABASE_SERVICE_ROLE_KEY']) {
    const value = process.env[key]; if (value) message = message.split(value).join('[redacted]');
  }
  return message.replace(/postgres(?:ql)?:\/\/[^\s]+/g,'[database connection redacted]');
}
