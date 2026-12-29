import { cleanLegacyComplex, tidyName } from './complexes.js';
import { IMPORT_FIELDS, type Row } from './complex-import-plan.js';

export const complexKey = (value: unknown) => tidyName(value).toLowerCase();
export const PARITY_FIELDS = ['name', ...IMPORT_FIELDS] as const;

/** Legacy is authoritative for shared fields; new-system-only details remain intact. */
export function planComplexParity(source: Row[], target: Row[]) {
  if (!source.length) throw new Error('Legacy directory must not be empty');
  const seen = new Set<string>();
  const desired = source.map(raw => {
    const { created_at: _created, ...clean } = cleanLegacyComplex(raw);
    if (!clean.name || ['any', 'other', 'no name'].includes(complexKey(clean.name))) throw new Error('Invalid legacy complex name');
    const k = complexKey(clean.name);
    if (seen.has(k)) throw new Error(`Duplicate legacy complex: ${clean.name}`);
    seen.add(k);
    if (tidyName(raw['Built on']) && (clean.built_year == null || clean.built_year < 1800 || clean.built_year > 2200)) throw new Error(`Invalid legacy built year: ${clean.name}`);
    return { ...clean, developer: tidyName(raw.Developer) || null } as Row;
  });
  const inserts: Row[] = [];
  const updates: { id: string; name: string; patch: Row }[] = [];
  for (const row of desired) {
    const matches = target.filter(item => complexKey(item.name) === complexKey(row.name));
    if (matches.length > 1) throw new Error(`Ambiguous target name: ${String(row.name)}`);
    const match = matches[0];
    if (!match) { inserts.push(row); continue; }
    const patch: Row = {};
    for (const field of PARITY_FIELDS) if (JSON.stringify(row[field]) !== JSON.stringify(match[field])) patch[field] = row[field];
    if (Object.keys(patch).length) updates.push({ id: String(match.id), name: String(match.name), patch });
  }
  const extras = target.filter(row => !seen.has(complexKey(row.name)));
  return { desired, inserts, updates, extras };
}
