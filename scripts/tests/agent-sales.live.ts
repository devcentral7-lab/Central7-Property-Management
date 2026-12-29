/** Read-only live check: aggregate credits must match company performance. */
import assert from 'node:assert/strict';
import pg from 'pg';
import { loadEnvFile } from '../migrate/load-env.js';
loadEnvFile(); loadEnvFile('.env.local');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 15000 });
await db.connect();
try {
  await db.query('begin read only');
  const admin = (await db.query("select id from public.profiles where role='Admin' and active limit 1")).rows[0];
  assert.ok(admin, 'An active admin is required');
  const dates = (await db.query("select to_char(current_timestamp at time zone 'Asia/Colombo','YYYY-MM-DD') as today, to_char(current_timestamp at time zone 'Asia/Colombo','YYYY-MM-01') as month")).rows[0];
  await db.query('set local role authenticated');
  await db.query("select set_config('request.jwt.claim.sub',$1,true)", [admin.id]);
  const results = [];
  for (const [label, from] of [['this_month', dates.month], ['all_time', null]] as const) {
    const data = (await db.query('select public.finance_sales_by_agent($1,$2) as value', [from, dates.today])).rows[0].value as { sale: number; rental: number; other: number; total: number }[];
    const company = (await db.query('select public.finance_company_performance($1,$2,$3) as value', [from ?? '0001-01-01', dates.today, Number(dates.today.slice(0,4))])).rows[0].value;
    const total = data.reduce((sum, row) => sum + Number(row.total), 0);
    assert.ok(Math.abs(total - Number(company.sales_value)) < 0.01, 'Agent credits must reconcile with company performance');
    assert.ok(data.every(row => Math.abs(Number(row.sale) + Number(row.rental) + Number(row.other) - Number(row.total)) < 0.01), 'Breakdown must reconcile');
    results.push({ period: label, agents: data.length, totals_match: true, breakdown_matches: true });
  }
  await db.query('rollback');
  console.log(JSON.stringify({ read_only: true, results }, null, 2));
} finally { await db.end(); }
