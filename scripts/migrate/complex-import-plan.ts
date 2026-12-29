import { cleanLegacyComplex, complexNameResolver, tidyName } from './complexes.js';

export type Row = Record<string, unknown>;
export const IMPORT_FIELDS = ['location', 'amenities', 'added_by', 'developer', 'address', 'built_year'] as const;
const empty = (v: unknown): boolean => v == null || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && !v.length);
const equal = (a: unknown, b: unknown): boolean => Array.isArray(a) && Array.isArray(b)
  ? JSON.stringify([...a].sort()) === JSON.stringify([...b].sort())
  : JSON.stringify(a) === JSON.stringify(b);
const key = (v: unknown): string => tidyName(v).toLowerCase();
const nearKey = (v: unknown): string => key(v).replace(/&/g, 'and').replace(/[^\p{L}\p{N}]/gu, '');

/** Only inserts missing complexes and fills empty fields. No renames or listing changes. */
export function planComplexImport(source: Row[], target: Row[]) {
  const resolve = complexNameResolver(source.map(row => tidyName(row.Name)));
  const groups = new Map<string, Row[]>();
  const skipped: { name: string; reason: string }[] = [];
  const preserved: { name: string; field: string; legacy: unknown; current: unknown }[] = [];
  for (const row of source) {
    const c = cleanLegacyComplex(row);
    const name = resolve(c.name);
    if (!name) { skipped.push({ name: c.name, reason: 'Blank name or placeholder' }); continue; }
    if (!empty(row['Built on']) && (c.built_year == null || c.built_year < 1800 || c.built_year > 2200)) {
      skipped.push({ name, reason: `Invalid built year: ${String(row['Built on'])}` });
      c.built_year = null;
    }
    const { created_at: _createdAt, ...fields } = c;
    const cleaned = { ...fields, name, developer: tidyName(row.Developer) || null };
    groups.set(key(name), [...(groups.get(key(name)) ?? []), cleaned]);
  }
  const inserts: Row[] = [];
  const updates: { id: string; name: string; patch: Row }[] = [];
  for (const rows of groups.values()) {
    const candidate = { ...rows[0] };
    let ambiguous = false;
    for (const row of rows.slice(1)) for (const field of IMPORT_FIELDS) {
      if (empty(candidate[field])) candidate[field] = row[field];
      else if (!empty(row[field]) && !equal(candidate[field], row[field])) ambiguous = true;
    }
    if (ambiguous) { skipped.push({ name: String(candidate.name), reason: 'Conflicting duplicate source names' }); continue; }
    const matches = target.filter(row => key(resolve(row.name)) === key(candidate.name));
    if (matches.length > 1) { skipped.push({ name: String(candidate.name), reason: 'Multiple matching target complexes' }); continue; }
    const existing = matches[0];
    if (!existing) {
      const similar = target.filter(row => nearKey(resolve(row.name)) === nearKey(candidate.name));
      if (similar.length) { skipped.push({ name: String(candidate.name), reason: `Possible duplicate: ${similar.map(row => row.name).join(', ')}` }); continue; }
      inserts.push(candidate);
      continue;
    }
    const patch: Row = {};
    for (const field of IMPORT_FIELDS) {
      if (empty(existing[field]) && !empty(candidate[field])) patch[field] = candidate[field];
      else if (!empty(candidate[field]) && !equal(existing[field], candidate[field])) {
        preserved.push({ name: String(existing.name), field, legacy: candidate[field], current: existing[field] });
      }
    }
    if (Object.keys(patch).length) updates.push({ id: String(existing.id), name: String(existing.name), patch });
  }
  // Punctuation variants among new source rows also require review; do not insert duplicates.
  const safeInserts = inserts.filter(row => {
    if (inserts.filter(other => nearKey(other.name) === nearKey(row.name)).length === 1) return true;
    skipped.push({ name: String(row.name), reason: 'Possible duplicate among new source complexes' });
    return false;
  });
  return { inserts: safeInserts, updates, skipped, preserved };
}
