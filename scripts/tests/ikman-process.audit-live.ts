/** Audit only: schema flags and aggregate counts, no business writes or PII output. */
import pg from 'pg';
import { loadEnvFile } from '../migrate/load-env.js';
for (const file of ['.env', '.env.local', '.env.production', '.env.production.local']) loadEnvFile(file);
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is missing');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 15000 });
try {
  await db.connect(); await db.query('begin read only');
  const { rows: [assignments] } = await db.query(`with routes as (
    select p.created_by,p.created_by_name,p.do_not_publish,
      case when by_id.active and by_id.role::text in ('Admin','User') then by_id.id end id_recipient,
      case when by_name.active and by_name.role::text in ('Admin','User') then by_name.id end name_recipient
    from public.properties p left join public.profiles by_id on by_id.id=p.created_by
      left join public.profiles by_name on by_name.display_name=p.created_by_name
    where p.status::text='Active'
  ) select count(*)::int active_properties,
    count(*) filter(where id_recipient is null and name_recipient is null)::int no_active_recipient,
    count(*) filter(where id_recipient is null and name_recipient is null and (created_by is not null or nullif(btrim(created_by_name),'') is not null))::int unroutable_but_import_allowed,
    count(*) filter(where id_recipient is not null and name_recipient is not null and id_recipient<>name_recipient)::int conflicting_id_and_name,
    count(*) filter(where id_recipient is null and name_recipient is not null)::int name_fallback_only,
    count(*) filter(where do_not_publish)::int active_marked_do_not_publish from routes`);
  const { rows: requests } = await db.query('select status::text,count(*)::int total from public.ikman_republish_items group by status order by status');
  const { rows: [flags] } = await db.query(`select
    exists(select 1 from pg_policies where schemaname='public' and tablename='ikman_republish_items' and policyname='ikman_republish_items_admin_all' and cmd='ALL') admin_direct_crud,
    exists(select 1 from pg_trigger where tgrelid='public.ikman_republish_items'::regclass and tgname='guard_ikman_completion' and tgenabled='O') completion_guard,
    to_regclass('public.ikman_republish_items_open_ref_uidx') is not null open_cycle_unique_index,
    (select count(*)::int from public.ikman_spreadsheet_history) archived_rows,
    (select count(*)::int from public.ikman_history_imports) history_imports`);
  await db.query('rollback');
  console.log('Read-only Ikman process audit:', JSON.stringify({ assignments, liveRequests: requests, flags }));
} catch (error) { console.error(error instanceof Error ? error.message : 'Audit failed'); process.exitCode=1; }
finally { await db.end(); }
