/** Isolated PostgreSQL integration tests. Never connects to a real Supabase database.
 * Requires the test-only @electric-sql/pglite package (or pass its dist/index.js path).
 * node scripts/tests/crm.integration.mjs [path/to/pglite/dist/index.js]
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const { PGlite } = await import(process.argv[2] ? pathToFileURL(process.argv[2]).href : '@electric-sql/pglite');
const db = new PGlite();
const admin = '11111111-1111-4111-8111-111111111111';
const user = '22222222-2222-4222-8222-222222222222';
const social = '33333333-3333-4333-8333-333333333333';
const p1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const p2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
let assertions = 0;
async function check(sql, params = []) { return (await db.query(sql, params)).rows; }
async function command(action, id, data = {}) {
  return (await check('select public.crm_mutate($1, $2, $3::jsonb) id', [action, id, JSON.stringify(data)]))[0].id;
}
async function rejects(action, pattern) { await assert.rejects(action, pattern); assertions++; }
function equal(a, b) { assert.deepEqual(a, b); assertions++; }
try {
  // Minimal existing schema contracts; CRM migration is applied unchanged.
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('test.actor_id', true), '')::uuid $$;
    create table profiles(id uuid primary key, display_name text, role text, active boolean default true);
    create function is_admin() returns boolean language sql stable security definer as
      $$ select coalesce((select role = 'Admin' and active from profiles where id = auth.uid()), false) $$;
    create table properties(id uuid primary key, ref_no text unique, property_type text, property_subtype text,
      opportunity_type text, city text, status text default 'Active', currency text default 'LKR', price_total numeric,
      bedrooms numeric, bathrooms numeric, land_size_perch numeric, floor_area_sqft numeric, budget numeric,
      parking_spaces numeric, furnished text, apartment_complex_id uuid, created_by_name text, contact_type text,
      contact_name text, contact_phone_1 text, contact_phone_2 text, view text, do_not_publish boolean default false,
      comments text, internal_comments text, social_pending text, social_state text, created_at timestamptz default now());
    create table audit_log(id uuid default gen_random_uuid(), occurred_at timestamptz default now(), category text,
      action text, actor_id uuid, actor_name text, actor_kind text, subject_type text, subject_id text,
      subject_label text, summary text, details jsonb);
    grant usage on schema public, auth to authenticated, anon;
  `);
  await db.query('insert into profiles(id,display_name,role) values ($1, $2, $3), ($4, $5, $6), ($7, $8, $9)',
    [admin, 'Test Admin', 'Admin', user, 'Test User', 'User', social, 'Social Operator', 'Social Media Manager']);
  await db.query(`insert into properties(id,ref_no,property_type,opportunity_type,city,price_total,bedrooms,bathrooms)
    values ($1,'C7-101','Apartment','Rent Out','Colombo 02',100000,3,2),
    ($2,'C7-102','House','Sell','Kandy',500000,1,1)`, [p1, p2]);
  // Supabase projects may automatically grant table / function privileges to both roles.
  await db.exec('alter default privileges in schema public grant all on tables to anon, authenticated; alter default privileges in schema public grant execute on functions to anon, authenticated;');
  await db.exec(await fs.readFile(new URL('../../supabase/migrations/0064_admin_crm.sql', import.meta.url), 'utf8'));
  await db.query("select set_config('test.actor_id', $1, false)", [admin]);

  const caseId = await command('create', null, { customer_name: 'Example Client', phone: '0771234567', ref_no: 'C7-101', call_notes: 'Asked for a viewing' });
  await db.exec(await fs.readFile(new URL('../../supabase/migrations/0065_crm_contact_source.sql', import.meta.url), 'utf8'));
  equal((await check('select contact_source from crm_cases where id=$1', [caseId]))[0].contact_source, null);
  // Upgrade an already closed inquiry without losing its closure or timeline.
  await command('close', caseId, { stage: 'closed_lost', reason: 'Legacy closed inquiry' });
  await db.exec(await fs.readFile(new URL('../../supabase/migrations/0066_crm_inquiry_status.sql', import.meta.url), 'utf8'));
  equal((await check('select inquiry_status from crm_cases where id=$1', [caseId]))[0].inquiry_status, 'Closed');
  await db.exec(await fs.readFile(new URL('../../supabase/migrations/0067_crm_inquiry_lost_status.sql', import.meta.url), 'utf8'));
  equal((await check('select inquiry_status from crm_cases where id=$1', [caseId]))[0].inquiry_status, 'Closed');
  await db.exec(await fs.readFile(new URL('../../supabase/migrations/0068_crm_inquiry_priority.sql', import.meta.url), 'utf8'));
  await db.exec(await fs.readFile(new URL('../../supabase/migrations/0069_crm_calendar_calls.sql', import.meta.url), 'utf8'));
  equal((await check('select status, completed_at is not null as completed from crm_calls where case_id=$1', [caseId]))[0], { status: 'completed', completed: true });
  equal((await check('select priority from crm_cases where id=$1', [caseId]))[0].priority, 'Normal');
  await rejects(() => command('inquiry_priority', caseId, { priority: 'High' }), /Reopen/);
  await command('reopen', caseId);
  equal((await check('select inquiry_status from crm_cases where id=$1', [caseId]))[0].inquiry_status, 'Active');
  equal((await check('select stage from crm_cases where id=$1', [caseId]))[0].stage, 'call');
  equal((await check('select count(*)::int n from crm_calls where case_id=$1', [caseId]))[0].n, 1);
  const general = await command('create', null, { customer_name: 'General Inquiry', phone: '+94771234568', contact_source: 'Ikman.lk' });
  await command('call', general, { direction: 'outgoing', called_at: '2027-01-05T05:00:00Z', call_status: 'scheduled', notes: 'Calendar slot' });
  const scheduledCall = (await check("select * from crm_calls where case_id=$1 and status='scheduled'", [general]))[0];
  equal(scheduledCall.called_at.toISOString(), '2027-01-05T05:00:00.000Z');
  equal(scheduledCall.completed_at, null);
  await rejects(() => command('call_update', caseId, { call_id: scheduledCall.id, call_status: 'completed' }), /not found for this client/);
  await rejects(() => command('close', general, { stage: 'closed_won', reason: 'Not yet' }), /scheduled calls/);
  await rejects(() => command('inquiry_status', general, { inquiry_status: 'Lost', reason: 'Not yet' }), /scheduled calls/);
  await command('call_update', general, { call_id: scheduledCall.id, call_status: 'completed' });
  equal((await check('select status, completed_at is not null as completed from crm_calls where id=$1', [scheduledCall.id]))[0], { status: 'completed', completed: true });
  await rejects(() => command('call_update', general, { call_id: scheduledCall.id, call_status: 'cancelled' }), /Only scheduled/);
  await command('call', general, { direction: 'outgoing', called_at: '2027-01-05T06:00:00Z', call_status: 'scheduled' });
  const cancelledCall = (await check("select * from crm_calls where case_id=$1 and status='scheduled'", [general]))[0];
  await command('call_update', general, { call_id: cancelledCall.id, call_status: 'cancelled' });
  equal((await check('select status, completed_at from crm_calls where id=$1', [cancelledCall.id]))[0], { status: 'cancelled', completed_at: null });
  await rejects(() => command('call', general, { direction: 'outgoing', call_status: 'invalid' }), /scheduled or completed/);
  equal((await check('select priority from crm_cases where id=$1', [general]))[0].priority, 'Normal');
  for (const priority of ['Low', 'Normal', 'High', 'Urgent']) {
    await command('inquiry_priority', general, { priority });
    equal((await check('select priority from crm_cases where id=$1', [general]))[0].priority, priority);
  }
  await rejects(() => command('inquiry_priority', general, { priority: 'Invalid' }), /valid inquiry priority/);
  await rejects(() => command('inquiry_priority', general, {}), /valid inquiry priority/);
  await rejects(() => command('inquiry_priority', general, { priority: 'Low', expected_updated_at: '2020-01-01T00:00:00Z' }), /record changed/);
  equal((await check("select details->>'previous_priority' value from crm_events where case_id=$1 and action='Inquiry priority changed to Urgent'", [general]))[0].value, 'High');
  equal((await check('select contact_source from crm_cases where id=$1', [general]))[0].contact_source, 'Ikman.lk');
  for (const source of ['Facebook', 'Ikman.lk', 'Lanka Property', 'Website']) {
    await command('details', general, { customer_name: 'General Inquiry', phone: '+94771234568', contact_source: source });
    equal((await check('select contact_source from crm_cases where id=$1', [general]))[0].contact_source, source);
  }
  await command('details', general, { customer_name: 'General Inquiry', phone: '+94771234568' });
  equal((await check('select contact_source from crm_cases where id=$1', [general]))[0].contact_source, 'Website');
  await rejects(() => command('create', null, { customer_name: 'Bad Source', phone: '0771234567', contact_source: 'Invalid Platform' }), /contact_source_check/);
  equal((await check('select initial_property_id from crm_cases where id=$1', [general]))[0].initial_property_id, null);
  await rejects(() => command('create', null, { customer_name: 'Bad Ref', phone: '0771234567', ref_no: 'C7-999999' }), /reference not found/);
  await command('promote', caseId);
  await command('call', caseId, { direction: 'outgoing', notes: 'Confirmed requirements' });
  const filters = { status: 'Active', property_type: 'Apartment', opportunity_type: 'Rent Out', city: 'Colombo 2', price_max: '120000', bedrooms_min: '3' };
  const matches = await check('select * from crm_find_matches($1::jsonb)', [JSON.stringify(filters)]);
  equal(matches.map((m) => m.ref_no), ['C7-101']);
  equal(matches[0].match_percent, 100);
  const refMatches = await check('select * from crm_find_matches($1::jsonb)', ['{"refs":"C7-102","status":""}']);
  equal(refMatches.map((m) => [m.ref_no, m.match_percent]), [['C7-102', 100]]);
  const thresholdFilters = { property_type: 'Apartment', city: 'Colombo 02', bedrooms_min: '3', bathrooms_min: '2' };
  const score80 = await check('select crm_match_score($1::jsonb,$2::jsonb) score', [JSON.stringify({ property_type: 'Apartment', city: 'Colombo 02', bedrooms: 3, bathrooms: 1 }), JSON.stringify(thresholdFilters)]);
  equal(score80[0].score.percent, 80);
  const score70 = await check('select crm_match_score($1::jsonb,$2::jsonb) score', [JSON.stringify({ property_type: 'House', city: 'Colombo 02', bedrooms: 3, bathrooms: 2 }), JSON.stringify(thresholdFilters)]);
  equal(score70[0].score.percent, 70);
  equal((await check('select * from crm_find_matches($1::jsonb)', ['{"status":"Active"}'])).length, 0);
  await command('inquiry', caseId, { description: 'Apartment for rent', filters });
  await command('inquiry_status', caseId, { inquiry_status: 'On Hold' });
  equal((await check('select inquiry_status from crm_cases where id=$1', [caseId]))[0].inquiry_status, 'On Hold');
  await rejects(() => command('inquiry_status', caseId, { inquiry_status: 'Invalid' }), /valid inquiry status/);
  const inside = (await check('select * from crm_options where case_id=$1 and property_id=$2', [caseId, p1]))[0];
  equal(inside.match_percent, 100);
  // Recommendations that were never offered can be replaced safely on refresh.
  await command('inquiry', general, { filters });
  equal((await check('select count(*)::int n from crm_options where case_id=$1', [general]))[0].n, 1);
  await command('inquiry', general, { filters: { status: 'Active', property_type: 'Land' } });
  equal((await check('select count(*)::int n from crm_options where case_id=$1', [general]))[0].n, 0);
  await command('option', caseId, { option_id: inside.id, offered: true });
  await command('outside', caseId, { count: 2, notes: 'Two options from a partner' });
  equal((await check('select stage from crm_cases where id=$1', [caseId]))[0].stage, 'options');
  const outside = await check("select * from crm_options where case_id=$1 and kind='outside' order by created_at,id", [caseId]);
  equal(outside.length, 2);
  await command('option', caseId, { option_id: outside[0].id, label: 'Partner A · Ocean apartment', notes: 'Partner reference A-12', offered: true });
  await command('appointment', caseId, { option_id: inside.id, scheduled_at: '2026-12-25T05:30:00Z', status: 'scheduled', notes: 'Client contact stays in CRM' });
  await command('appointment', caseId, { option_id: outside[0].id, scheduled_at: '2026-12-26T05:30:00Z', status: 'completed', feedback: 'Liked the layout' });
  equal((await check("select count(*)::int n from audit_log where action='crm_appointment'"))[0].n, 1);
  const audit = (await check("select * from audit_log where action='crm_appointment'"))[0];
  equal(audit.subject_label, 'C7-101');
  equal(JSON.stringify(audit).includes('0771234567'), false);
  equal(JSON.stringify(audit).includes('Example Client'), false);
  await rejects(() => command('outside', caseId, { count: 0 }), /appointment history/);
  await rejects(() => command('option', caseId, { option_id: inside.id, offered: false }), /appointment history/);
  await rejects(() => command('close', caseId, { stage: 'closed_won', reason: 'Done' }), /scheduled appointments/);
  await rejects(() => command('inquiry_status', caseId, { inquiry_status: 'Closed', stage: 'closed_won', reason: 'Done' }), /scheduled appointments/);
  await rejects(() => command('inquiry_status', caseId, { inquiry_status: 'Lost', reason: 'Client chose another agent' }), /scheduled appointments/);
  await rejects(() => command('appointment', general, { option_id: inside.id, scheduled_at: '2026-12-25T05:30:00Z', status: 'completed' }), /offered/);

  // A changed inquiry must retain offered options / appointments, but remove their old score.
  await command('inquiry', caseId, { filters: { ...filters, city: 'Kandy' } });
  equal((await check('select inquiry_status from crm_cases where id=$1', [caseId]))[0].inquiry_status, 'On Hold');
  equal((await check('select match_percent from crm_options where id=$1', [inside.id]))[0].match_percent, null);
  equal((await check('select count(*)::int n from crm_appointments where case_id=$1', [caseId]))[0].n, 2);
  const appointment = (await check('select * from crm_appointments where option_id=$1', [inside.id]))[0];
  await command('appointment', caseId, { id: appointment.id, option_id: inside.id, scheduled_at: appointment.scheduled_at.toISOString(), status: 'completed', feedback: 'Viewing done' });
  await command('outside', caseId, { count: 1, notes: 'Retain the visited partner option' });
  equal((await check("select count(*)::int n from crm_options where case_id=$1 and kind='outside'", [caseId]))[0].n, 1);
  await command('close', caseId, { stage: 'closed_won', reason: 'Client selected a property' });
  equal((await check('select stage from crm_cases where id=$1', [caseId]))[0].stage, 'closed_won');
  equal((await check('select inquiry_status from crm_cases where id=$1', [caseId]))[0].inquiry_status, 'Closed');
  await rejects(() => command('call', caseId, { direction: 'incoming' }), /Reopen/);
  await command('reopen', caseId);
  equal((await check('select closed_at from crm_cases where id=$1', [caseId]))[0].closed_at, null);
  equal((await check('select inquiry_status from crm_cases where id=$1', [caseId]))[0].inquiry_status, 'Active');
  await rejects(() => command('inquiry_status', general, { inquiry_status: 'Closed', stage: 'closed_lost' }), /closure summary/);
  await command('inquiry_status', general, { inquiry_status: 'Closed', stage: 'closed_lost', reason: 'No longer looking' });
  equal((await check('select stage, inquiry_status, closed_at is not null as closed from crm_cases where id=$1', [general]))[0], { stage: 'closed_lost', inquiry_status: 'Closed', closed: true });
  await rejects(() => command('inquiry_status', general, { inquiry_status: 'Lost' }), /closure summary/);
  await command('inquiry_status', general, { inquiry_status: 'Lost', stage: 'closed_won', reason: 'Client chose another agent' });
  equal((await check('select stage, inquiry_status, closed_at is not null as closed from crm_cases where id=$1', [general]))[0], { stage: 'closed_lost', inquiry_status: 'Lost', closed: true });
  await rejects(() => command('call', general, { direction: 'incoming' }), /Reopen/);
  equal((await check("select count(*)::int n from crm_events where case_id=$1 and action='Inquiry status changed to Lost'", [general]))[0].n, 1);
  await command('inquiry_status', general, { inquiry_status: 'Active' });
  equal((await check('select priority from crm_cases where id=$1', [general]))[0].priority, 'Urgent');
  equal((await check('select stage, inquiry_status, closed_at from crm_cases where id=$1', [general]))[0], { stage: 'inquiry', inquiry_status: 'Active', closed_at: null });
  await rejects(() => command('inquiry_status', general, { inquiry_status: 'On Hold', expected_updated_at: '2020-01-01T00:00:00Z' }), /record changed/);
  await rejects(() => command('details', caseId, { expected_updated_at: '2020-01-01T00:00:00Z', customer_name: 'Stale', phone: '0771234567' }), /record changed/);
  await command('details', caseId, { customer_name: 'Example Client', phone: '0771234567', remarks: 'Follow up soon', feedback: 'Helpful options', next_follow_up_at: '2027-01-01T04:30:00Z' });
  equal((await check('select feedback from crm_cases where id=$1', [caseId]))[0].feedback, 'Helpful options');

  // The entire command rolls back if any step fails (including its timeline entry).
  const eventCount = (await check('select count(*)::int n from crm_events'))[0].n;
  await rejects(() => command('appointment', caseId, { option_id: inside.id, scheduled_at: '2026-12-25T05:30:00Z', status: 'invalid' }), /check constraint/);
  equal((await check('select count(*)::int n from crm_events'))[0].n, eventCount);

  await db.exec("insert into properties(id,ref_no,property_type,opportunity_type,city,bedrooms,bathrooms) values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc','C7-103','Apartment','Rent Out','Colombo 02',3,1)");
  const ranked = await check('select ref_no, match_percent from crm_find_matches($1::jsonb)', [JSON.stringify(thresholdFilters)]);
  equal(ranked.map(m => [m.ref_no, m.match_percent]), [['C7-101', 100], ['C7-103', 80]]);

  // Real database role + RLS checks, not just application checks.
  await db.exec('set role authenticated');
  for (const actor of [user, social]) {
    await db.query("select set_config('test.actor_id', $1, false)", [actor]);
    equal((await check('select * from crm_cases')).length, 0);
    for (const table of ['crm_calls', 'crm_options', 'crm_appointments', 'crm_events']) equal((await check(`select * from ${table}`)).length, 0);
    await rejects(() => command('create', null, { customer_name: 'Forbidden', phone: '0771234567' }), /Only Admin/);
    await rejects(() => command('inquiry_status', caseId, { inquiry_status: 'Closed' }), /Only Admin/);
    await rejects(() => command('inquiry_priority', caseId, { priority: 'Urgent' }), /Only Admin/);
    await rejects(() => command('call_update', caseId, { call_id: scheduledCall.id, call_status: 'completed' }), /Only Admin/);
    await rejects(() => check('select * from crm_find_matches($1::jsonb)', [JSON.stringify(filters)]), /Only Admin/);
  }
  await db.query("select set_config('test.actor_id', $1, false)", [admin]);
  equal((await check('select count(*)::int n from crm_cases'))[0].n, 2);
  await command('call', general, { direction: 'incoming', notes: 'Admin through authenticated role' });
  await rejects(() => db.exec("update crm_cases set customer_name='Bypass'"), /permission denied/);
  await db.exec('reset role; set role anon');
  await rejects(() => check('select * from crm_cases'), /permission denied/);
  await rejects(() => command('create', null, {}), /permission denied/);
  console.log(`CRM integration passed: ${assertions} assertions (matching, lifecycle, appointments, rollback, history, concurrency and Admin-only access).`);
} catch (error) {
  console.error(error.message);
  if (error.where) console.error(error.where);
  process.exitCode = 1;
} finally {
  await db.close();
}
