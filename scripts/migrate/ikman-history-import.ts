import { createHash } from 'node:crypto';
import path from 'node:path';
import XLSX from 'xlsx';
import type pg from 'pg';

export const HISTORY_DECISIONS = ['Republish', 'Drop', 'Lost', 'Hold', 'Closed', 'New Ad Published'] as const;
type Decision = typeof HISTORY_DECISIONS[number];
const clean = (v: unknown) => String(v ?? '').trim().replace(/\s+/g, ' ');
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function referenceKey(value: unknown): string | null {
  const match = clean(value).match(/^C7-(\d+)$/i);
  return match ? 'C7-' + match[1].replace(/^0+(?=\d)/, '') : null;
}
export type HistoryRow = {
  source_order: number; source_sheet: string; source_row: number; source_values: unknown[];
  ref_no: string; ref_key: string | null; staff_name: string; decision: Decision | null;
  raw_decision: string; issues: string[]; source_hash: string;
};
export type HistoryWorkbook = {
  file: string; fileSha256: string; fingerprint: string; rows: HistoryRow[];
  sheets: string[]; summary: { sourceRows: number; uniqueProperties: number; repeatedRows: number; invalidReferences: number; blankDecisions: number; decisionCounts: Record<string, number>; staffCounts: Record<string, number> };
};
export function parseIkmanHistory(workbook: XLSX.WorkBook, file: string, fileSha256: string): HistoryWorkbook {
  const rows: HistoryRow[] = [], sheets: string[] = [], refs = new Set<string>(), triples = new Set<string>();
  const decisionCounts: Record<string, number> = {}, staffCounts: Record<string, number> = {};
  let repeatedRows = 0, invalidReferences = 0, blankDecisions = 0;
  for (const sheet of workbook.SheetNames) {
    const values = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[sheet], { header: 1, raw: true, defval: null });
    if (!values.some(row => row.slice(0, 3).some(value => clean(value)))) continue;
    if (['ref no', 'user name', 'republish/drop lost'].some((title, i) => clean(values[0]?.[i]).toLowerCase() !== title)) throw new Error(`${sheet}: unexpected Ikman spreadsheet headers`);
    sheets.push(sheet);
    for (let i = 1; i < values.length; i++) {
      const raw = Array.from({ length: 3 }, (_, j) => values[i][j] ?? null);
      if (!raw.some(value => clean(value))) continue;
      const ref = clean(raw[0]).toUpperCase(), key = referenceKey(ref), staff = clean(raw[1]), decisionText = clean(raw[2]);
      const decision = HISTORY_DECISIONS.find(value => value.toLowerCase() === decisionText.toLowerCase()) ?? null;
      const issues: string[] = [];
      if (!key) { issues.push('Invalid property reference'); invalidReferences++; } else refs.add(key);
      if (!staff) issues.push('Missing staff name');
      if (!decisionText) { issues.push('No decision recorded'); blankDecisions++; }
      else if (!decision) issues.push('Unrecognized decision');
      decisionCounts[decisionText || '(blank)'] = (decisionCounts[decisionText || '(blank)'] || 0) + 1;
      staffCounts[staff || '(blank)'] = (staffCounts[staff || '(blank)'] || 0) + 1;
      const triple = JSON.stringify([ref, staff, decisionText]);
      if (triples.has(triple)) repeatedRows++;
      triples.add(triple);
      rows.push({ source_order: rows.length + 1, source_sheet: sheet, source_row: i + 1, source_values: raw,
        ref_no: ref, ref_key: key, staff_name: staff, decision, raw_decision: decisionText, issues,
        source_hash: hash([sheet, i + 1, raw]) });
    }
  }
  if (!rows.length) throw new Error('The workbook contains no Ikman history rows');
  return { file: path.basename(file), fileSha256, fingerprint: hash(rows.map(row => [row.source_sheet, row.source_row, row.source_values])), rows, sheets,
    summary: { sourceRows: rows.length, uniqueProperties: refs.size, repeatedRows, invalidReferences, blankDecisions, decisionCounts, staffCounts } };
}

type PropertyMatch = { id: string; ref_no: string };
type LinkedRow = HistoryRow & { property_id: string | null; matched_ref_no: string | null; staff_id: string | null; reference_state: 'matched' | 'unmatched' | 'invalid' | 'ambiguous' };
export async function importIkmanHistory(db: Pick<pg.Client, 'query'>, workbook: HistoryWorkbook, apply = false) {
  await db.query(apply ? 'begin' : 'begin read only');
  try {
    if (apply) {
      await db.query("set local lock_timeout='10s'");
      await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))', [workbook.fingerprint]);
    }
    const { rows: [schema] } = await db.query<{ ready: boolean }>("select to_regclass('public.ikman_history_imports') is not null ready");
    if (!schema.ready && apply) throw new Error('Apply 0094_ikman_spreadsheet_history.sql before importing');
    if (schema.ready) {
      const { rows: existing } = await db.query<{ id: string; source_fingerprint: string; summary: Record<string, unknown> }>(
        'select id,source_fingerprint,summary from public.ikman_history_imports where source_fingerprint=$1 or source_file=$2', [workbook.fingerprint, workbook.file]);
      const same = existing.find(row => row.source_fingerprint === workbook.fingerprint);
      if (same) {
        const { rows: [count] } = await db.query<{ total: number }>('select count(*)::int total from public.ikman_spreadsheet_history where import_id=$1', [same.id]);
        if (count.total !== workbook.rows.length) throw new Error('Previously imported history is incomplete; review before retrying');
        const { rows: [verified] } = await db.query<{ total: number }>(`select count(*)::int total
          from jsonb_to_recordset($1::jsonb) as expected(source_sheet text,source_row integer,source_values jsonb,source_hash text)
          join public.ikman_spreadsheet_history h on h.import_id=$2::uuid and h.source_sheet=expected.source_sheet and h.source_row=expected.source_row
          where h.source_values=expected.source_values and h.source_hash=expected.source_hash`,
          [JSON.stringify(workbook.rows.map(row => ({ source_sheet: row.source_sheet, source_row: row.source_row, source_values: row.source_values, source_hash: row.source_hash }))), same.id]);
        if (verified.total !== workbook.rows.length) throw new Error('Previously imported source values differ from the workbook; review before retrying');
        await db.query('rollback'); return { ...same.summary, importedRows: 0, alreadyImported: count.total, importId: same.id };
      }
      if (existing.length) throw new Error('A workbook with this filename was already imported with different data. Review before importing another version.');
    }
    const keys = [...new Set(workbook.rows.map(row => row.ref_key).filter((key): key is string => key !== null))];
    const { rows: properties } = await db.query<PropertyMatch>(`select id,ref_no from public.properties where
      case when ref_no ~* '^C7-[0-9]+$' then 'C7-'||coalesce(nullif(ltrim(substring(ref_no from 4),'0'),''),'0') else null end = any($1::text[])`, [keys]);
    const { rows: profiles } = await db.query<{ id: string; display_name: string }>('select id,display_name from public.profiles');
    const exact = new Map(properties.map(property => [property.ref_no.toUpperCase(), property]));
    const byKey = new Map<string, PropertyMatch[]>();
    for (const property of properties) { const key = referenceKey(property.ref_no)!; byKey.set(key, [...(byKey.get(key) || []), property]); }
    const linked: LinkedRow[] = workbook.rows.map(row => {
      const candidates = row.ref_key ? byKey.get(row.ref_key) || [] : [];
      const property = exact.get(row.ref_no) || (candidates.length === 1 ? candidates[0] : null);
      const staff = profiles.filter(profile => clean(profile.display_name).toLowerCase() === row.staff_name.toLowerCase());
      const state = !row.ref_key ? 'invalid' : property ? 'matched' : candidates.length > 1 ? 'ambiguous' : 'unmatched';
      const issues = [...row.issues];
      if (state === 'unmatched') issues.push('Property not found in current database');
      if (state === 'ambiguous') issues.push('Multiple matching property references');
      if (staff.length !== 1) issues.push('Historical staff name has no unique profile match');
      return { ...row, issues, property_id: property?.id || null, matched_ref_no: property?.ref_no || null, staff_id: staff.length === 1 ? staff[0].id : null, reference_state: state };
    });
    const unmatchedReferences = [...new Set(linked.filter(row => row.reference_state === 'unmatched').map(row => row.ref_no))];
    const summary = { ...workbook.summary, matchedRows: linked.filter(row => row.reference_state === 'matched').length,
      unmatchedRows: linked.filter(row => row.reference_state === 'unmatched').length, ambiguousRows: linked.filter(row => row.reference_state === 'ambiguous').length,
      reviewRows: linked.filter(row => row.issues.length).length, unmatchedStaffNames: [...new Set(linked.filter(row => !row.staff_id).map(row => row.staff_name))],
      unmatchedReferenceCount: unmatchedReferences.length, unmatchedReferenceSample: unmatchedReferences.slice(0, 20) };
    if (!apply) { await db.query('rollback'); return { ...summary, importedRows: 0, alreadyImported: 0, schemaReady: schema.ready }; }
    const { rows: [batch] } = await db.query<{ id: string }>(`insert into public.ikman_history_imports(source_file,file_sha256,source_fingerprint,sheet_names,row_count,summary)
      values($1,$2,$3,$4,$5,$6::jsonb) returning id`, [workbook.file, workbook.fileSha256, workbook.fingerprint, workbook.sheets, linked.length, JSON.stringify(summary)]);
    const { rows: [inserted] } = await db.query<{ total: number }>(`with imported as (
      insert into public.ikman_spreadsheet_history(import_id,source_order,source_sheet,source_row,source_values,source_hash,ref_no,staff_name,decision,raw_decision,property_id,matched_ref_no,staff_id,reference_state,issues)
      select $2::uuid,r.source_order,r.source_sheet,r.source_row,r.source_values,r.source_hash,r.ref_no,r.staff_name,r.decision,r.raw_decision,r.property_id,r.matched_ref_no,r.staff_id,r.reference_state,r.issues
      from jsonb_to_recordset($1::jsonb) as r(source_order integer,source_sheet text,source_row integer,source_values jsonb,source_hash text,ref_no text,staff_name text,decision text,raw_decision text,property_id uuid,matched_ref_no text,staff_id uuid,reference_state text,issues text[])
      returning 1) select count(*)::int total from imported`, [JSON.stringify(linked), batch.id]);
    if (inserted.total !== linked.length) throw new Error('Imported row count did not match the workbook');
    await db.query(`insert into public.audit_log(category,action,actor_kind,actor_name,subject_type,subject_id,summary,details)
      values('queue','ikman_spreadsheet_history_imported','system','System import','ikman_history_import',$1,$2,$3::jsonb)`,
      [batch.id, `Imported ${inserted.total} historical Ikman spreadsheet rows`, JSON.stringify({ source_file: workbook.file, source_fingerprint: workbook.fingerprint, source_rows: inserted.total, requests_created: 0 })]);
    await db.query('commit'); return { ...summary, importedRows: inserted.total, alreadyImported: 0, importId: batch.id };
  } catch (error) { await db.query('rollback'); throw error; }
}
