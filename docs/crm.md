# Admin Client CRM

The CRM lives at `/app/crm`, with an Admin-only **Client CRM** workspace switch and its own navigation. The
page, server actions, database functions, and row-level policies restrict access
to active Admins. It is separate from the legacy `inquiries` table.

## Database setup

After applying existing migrations through `0063`, apply
`supabase/migrations/0064_admin_crm.sql` to the same Supabase project as the app.
Use your normal deployment process or run, from the repository root:

```sh
npx tsx scripts/migrate/apply-schema.ts 0064_admin_crm.sql
```

This is a new migration, not a replacement for `apply_all.sql`. It adds CRM
tables and functions without changing existing property data or policies.
Until applied, opening CRM displays a setup message; other app pages continue
to work. No migration is run automatically by the web application.

For the Contact Source dropdown, also apply `0065_crm_contact_source.sql` after
`0064`. It adds Facebook, Ikman.lk, Lanka Property, and Website as the supported
platforms. Existing clients keep an unknown source until one is selected.

Apply `0066_crm_inquiry_status.sql` after `0065` for the inquiry status selector.
Existing open inquiries become Active; existing closed inquiries remain Closed.
Apply `0067_crm_inquiry_lost_status.sql` afterward to add **Lost**. Lost inquiries
are closed as unsuccessful, require a loss reason, and can be reopened later.
Apply `0068_crm_inquiry_priority.sql` afterward for inquiry priority. Every existing
and new record defaults to **Normal**, with **Low**, **High**, and **Urgent** also
available. Edit it inside **Call & Client** using **Change Priority**, then **Save Priority**. Priority
badges appear on the inquiry list and inquiry header; changes are recorded in the
timeline. Closed and lost inquiries retain their priority and must be reopened
before it can be changed. Priority is not part of the call-adding form.

Apply `0069_crm_calendar_calls.sql` for the calendar workspace. Existing calls
remain completed at their recorded time. New calls can be scheduled or completed;
scheduled calls must be completed or cancelled before closing an inquiry. The
migration also adds date indexes used by the calendar. No new runtime packages
or external calendar account are needed.

Apply `0070_crm_clients_and_calls.sql` after `0069` for separate clients, calls,
and inquiries. It adds `crm_clients`, client events, ownership links, per-call
property/source snapshots, and the transactional `crm_contact_mutate` function.
Existing calls, options, appointments, property history, and timelines are retained.
Each old case becomes a client; historical records sharing a phone are preserved
separately instead of being merged without review. Old call-only containers remain
stored and are reused on the first conversion. They are excluded from inquiry lists
until conversion. New general calls create no inquiry container.

Apply `0071_crm_selected_property_options.sql` for selecting preview matches. The
inquiry command accepts optional `selected_property_ids`: an empty array saves
requirements without adding recommendations; a selection adds only those IDs.
The database recomputes matching scores, rejects stale/nonmatching selections
atomically, and retains existing options and appointment history. Older callers
omitting this parameter retain their previous behavior.

Apply `0072_crm_audit_fixes.sql` after `0071`. It adds canonical phone lookup,
duplicate prevention across client/inquiry edits, call revision timestamps,
call corrections and rescheduling, links to existing inquiries, safe removal of
unused internal options, and before/after client and call history. It makes the
maximum property price mandatory for new matches. Existing clients, options,
appointments and history are retained; historical duplicate clients are not
automatically merged. Before/after values are available for changes made after
this migration; older events cannot reconstruct values that were never recorded.

## Clients, calls and conversion

### Managing agents

Admins and regular Users can open **Property Management → Agents** to manage the
same agent contacts used by Agent Call suggestions. Add agents, view their details,
edit names/company/phone numbers, and explicitly verify imported phone numbers
flagged for review. Only Admins can blacklist or unblacklist an agent in Edit Agent;
normal User edits omit the protected status and preserve its existing value.
Admins can activate/deactivate agents directly with the row's switch, without a
popup. Deactivation removes an agent from new call/property suggestions; activation
adds them back while retaining any blacklist. Inactive replaces the previous
Archived label for the same activation flag. Status changes are checked against
the saved revision and logged with the actual actor. Existing calls, inquiries,
properties and original import metadata remain available.
Changes are recorded in the contact history and stale saves are rejected.

The directory shows who added each agent and when. Creation captures the signed-in
user's ID/name on the database; editing preserves that original attribution.
Search names, companies and phone numbers, or filter by Added by, Active,
Blacklisted, Needs review, Inactive and All. Creator filtering combines with
search/status and persists across pagination. One bounded RPC loads 25 contacts,
counts and creator choices without granting regular Users CRM table access.
This directory does not create
login accounts. Existing partner accounts remain under Users → Partners.

In the property form, **Contact Type → Partner** searches the same active agent
directory and fills the contact name and both available phone numbers. Phone
values remain editable and unmatched names can be entered manually. Search is
debounced by 250 ms with a database cap of 10 matches; blank searches return no
contacts. `0087_property_agent_lookup.sql` provides this limited projection to
active Admin/User staff without granting CRM table access. Email and each
property's partner reference are entered manually; selecting another agent clears
the previous contact's values. Property contacts retain listing snapshots and the
selected agent ID. Blacklisted agents are excluded from property suggestions.
The database rejects new Partner contacts that identify a blacklisted agent,
including manual entry by matching name/phone or a stale selected ID. A selected,
non-blacklisted agent can distinguish legitimate agents sharing an office number.
Blacklisting preserves existing properties and allows unrelated listing edits.

Apply the agent migrations through `0090_admin_agent_status_controls.sql` in order.
Directory and management RPCs require active Admin/User staff; Social Media
Managers, external partner accounts and anonymous users cannot use them. CRM
contact history and raw source metadata remain Admin-only. Blacklist and activation
changes are Admin-only in both server actions and the database; the previous
management implementation cannot be called directly by authenticated users. Validate using
`scripts/tests/crm.agent-import.integration.mjs` and
`scripts/tests/agent-directory.browser.mjs`; the read-only
`npx tsx scripts/tests/agent-directory.live.ts` checks the deployed schema and
permissions without returning contact details.

### Importing an existing agent spreadsheet

Apply `0085_crm_agent_import.sql` after the CRM migrations. It adds company,
additional phone, source metadata and a number-review flag to the existing
Admin-only CRM contacts. Agent Call suggestions use these contacts immediately;
company names appear with suggestions and company/additional phone appear in
agent details. Raw workbook metadata is excluded from routine page/search reads.

From the repository root, `npm run crm:import-agents` validates the local
`Active Agents DB.xlsx` file without connecting to the database. Add `-- --check-db`
for a read-only import preview, or `-- --apply` to write. An alternate file can be
passed with `--file <path>`; `--actor-id <Admin UUID>` chooses the owning Admin.
The creator label and history identify the system spreadsheet import.

The importer preserves every populated source row, including original numeric
values. Only identical name/company/contact records are combined, retaining both
source rows. Different agents sharing a phone remain separate. A single existing
Agent with the same name and canonical phone can be reused; existing client
identities are retained. Repeat imports of the same file do not add contacts or
audit entries, and changed previously imported source data requires review.

This historical backfill holds a write lock and temporarily suspends only the
phone duplicate trigger within its transaction so shared historical numbers can
be retained. It re-enables the trigger before commit; failure rolls back the
entire import and trigger change. Normal application duplicate protection and
Admin access policies continue to apply.

The supplied workbook contains 173 populated rows / 172 distinct agents. Nine-digit
Sri Lankan numbers regain their missing leading zero. Nine unusual source numbers
are retained as supplied and flagged for verification: spreadsheet rows
71, 73, 78, 81, 94, 108, 115, 145 and 163. The spreadsheet stays local and git-ignored.

Validate with `node scripts/tests/crm.agent-import.integration.mjs [pglite-module]`.
After importing, `npx tsx scripts/tests/crm.agent-import.live.ts` compares the stored
records with the workbook in a read-only transaction and prints aggregate checks.

### Call-to-sale workflow (migration 0084)

Apply `0083_crm_workspace_dashboard.sql`, then `0084_crm_call_to_sale_workflow.sql`
after the earlier CRM migrations. Existing calls default to Direct and retain
their details and histories; old appointments keep an unknown assigned member
until edited. No existing client/property records are merged or removed.

- **Client Call / Agent Call** tabs replace the new/existing contact split. The
  name field suggests existing contacts of that type while typing. Selecting a
  suggestion fills the phone and contact source and links the call to that contact;
  an unselected name and phone create a new contact. No database migration is
  needed for this form change. Client Call is stored as the existing Direct type.
  Agent calls use the agent's name and phone instead of the
  customer's. Further calls for an existing contact inherit that contact type.
  Every call retains the current reference, source, direction, time, status and notes.
  The recording form sets status and direction automatically from the call time:
  current/past calls are completed incoming calls; future calls are scheduled outgoing calls.
- **Link to Existing Inquiry** in the recording form optionally saves a call under
  an existing active inquiry. Select the existing client/agent by name, enable the
  option and choose their inquiry. A selected inquiry is required while enabled;
  changing callers clears it. The call stays in Calls and the inquiry's history,
  without creating another inquiry. Search returns only Active, open inquiries;
  `0088_crm_active_call_inquiry.sql` rechecks ownership and status under database
  locks when recording or linking a call. Existing call details can still be
  corrected while their inquiry is on hold.
- Open a completed call and choose **Book Appointment** for an accepted property,
  or **Convert to Inquiry** to use the existing requirements/matching workflow.
  Booking requires an Active property reference, date/time in Sri Lanka, and an
  active Admin/User staff member. Booking links the original call and creates
  one appointment atomically; retrying cannot duplicate the process.
- An unsuitable direct appointment can **Move to Inquiries**. It retains its call,
  property options and viewing history. Inquiry appointments use the same staff
  member field. Internal appointment events still appear in property history.
- A completed appointment can have an **Offer**, with buyer offer, seller expected
  amount, currency (LKR/USD) and an optional settlement while negotiating. One
  offer is tracked per process and remains attached to the chosen appointment.
- **Record Advance & Start Legal** requires an agreed settlement, a positive
  advance no greater than that settlement, and its payment date/time. The accepted
  offer is retained as the process enters Legal.
- Legal notes are dated, attributed, append-only entries, with pages of 25. Admins
  can add notes in a popup and read earlier notes; existing notes cannot be edited
  or deleted through the application or authenticated database access.
- **Mark Sale Won** is available in Legal, requires completion notes and no
  outstanding scheduled calls/viewings, and closes the process as Won. Older
  closure commands cannot bypass the accepted-offer/advance requirement. A lost
  agreement uses **Mark Lost** with a reason. Reopening restores Offer/Legal and
  preserves all amounts and notes.

Offers and Legal have dedicated sidebar views. All new records and commands
remain Admin-only. Legal history is loaded on demand, without polling or realtime
subscriptions. The new schema is additive; it does not change listing statuses.

Validation: `node scripts/tests/crm.sale-workflow.integration.mjs [pglite-module]`
and `CRM_SALE_WORKFLOW_SMOKE=1 node scripts/tests/crm.browser.mjs [playwright-module]`.
Both use synthetic data; the browser test exercises Direct/Agent recording,
direct appointments, offers, advance payments, legal history and Won/Lost.

- **Clients & Agents** lists contact identities. Clicking a row opens only that contact's
  details in a popup. Edit opens the client form; **Record Call** preselects that
  client. **View Calls** and **View Inquiries** open lists filtered by client ID.
- **Calls** lists every individual call, including scheduled, completed, cancelled,
  and already converted calls. Clicking a row opens only that call's details.
  Completed, unlinked calls offer **Convert to Inquiry**. Conversion accepts an
  inquiry title and opens its requirements; the original call remains in Calls.
  A linked call offers **Open Process**. Retrying conversion returns the same
  inquiry, rather than creating another one. Scheduled calls must first be completed.
  **Link to Existing Inquiry** attaches a recorded call to an open inquiry belonging
  to the same client. The recording form also offers an optional inquiry selector
  after choosing an existing client. **Edit Call** (or **Update Call** for scheduled
  calls) opens the complete call form, including time, notes, reference and source.
  Editing checks the saved revision and records before/after values. Reopen a closed
  inquiry before editing its calls. **View History** opens paginated client/call history.
- One client can own many calls and many independent inquiries. Record later calls
  by selecting their name suggestion, including clients whose previous inquiries are closed.
  A new client with an already known phone prompts selection of the existing client.
  Local `077…`, international `+9477…`, spaced and `009477…` numbers use the same
  canonical search/duplicate key. The entered display format remains unchanged.
  Closing or prioritizing an inquiry affects that inquiry alone.
- The Inquiries tab includes all open inquiries, including those with appointments.
  Inquiry links use `?inquiry=...`. Client and call popup deep links use `?client=...`
  and `?call=...`; related lists use `owner=CLIENT_ID`. All lists use pages of 25
  and server-side name/phone searches, with the same Admin access controls.

Client names, phone numbers, and default contact source are synchronized across
their inquiries. Client-wide remarks/feedback belong to the client profile; the
existing inquiry-specific remarks/feedback and follow-up dates remain independent.

## Calendar home

`/app/crm` opens a single full-width calendar. Select a date using the date input,
then click a 30-minute slot to record or schedule a call with that time prefilled.
Day and Week views include all 24 hours and always use Sri Lanka time, regardless
of the employee's device timezone. The default scroll position is the working day.

The call dialog supports a new client or an existing client. Future slots
default to scheduled calls, while past/current times default to completed calls.
The employee can select the call state explicitly. Calls, follow-up due dates,
and appointments use different colors. Clicking a call opens that call's popup;
appointments and inquiry follow-ups open the relevant inquiry. Preserved follow-ups
from unconverted legacy records open the client popup. Month view shows complete calendar rows,
including adjacent days. Select a day to open its time slots, or select an event
to view its details. Today, period arrows, a date picker, and period totals share
the main calendar toolbar; there is no separate mini calendar. Client-list filters
do not affect calendar data. Queries cover one week or the displayed month rows
(at most six weeks), with a visible warning if the
500-per-event-type limit is exceeded.

Client and call lists are full-width rows with individual detail popups.
Opening an inquiry shows its dedicated workflow and a back link to the calendar
or list. Inquiry operations retain the existing requirements, matching, options,
appointments, closure and timeline behavior.

## Workflow

Record the first call in **Calls**, then convert that call to start an inquiry.
Inside each inquiry:

1. **Call & Client:** customer name, phone, optional existing C7 reference,
   contact source platform, call time, and call notes. Remarks and next follow-up are managed in Client
   Details after recording the call. An omitted reference
   represents a general inquiry. Select an existing client record to log later
   incoming or outgoing calls against the same process. Client details and call
   details are displayed by default, including remarks, feedback and follow-up.
   **Edit Client Details** and **Log or Schedule a Follow-up Call** open popups.
   Calls use **Edit Call** / **Update Call** to correct details, change status, or
   reschedule in a popup. Closed inquiries retain read-only call records.
   Cancel discards changes; failed saves retain entered values and show an error.
   **Inquiry Status & Priority** sits below the client details, with saved values
   and **Change Status** / **Change Priority** buttons that open popups. Status can
   be **Active**, **On Hold**, **Closed**, or **Lost**. Closing uses the same outcome,
   summary, and outstanding-work checks as Close Process; selecting Active or On
   Hold on a closed record reopens it without losing history. Priority can be
   changed after reopening a closed record.
   Select the Requirements tab to edit that inquiry's requirements.
2. **Requirements:** retain the call and its original reference. Enter
   requirements using the existing `PropertySearchForm`, including its paragraph
   extraction and advanced filters. CRM embeds that component without navigating
   to the property-search page. Inquiry status and priority are managed in
   **Call & Client**, separately from the property-status search filter. They are
   not shown when recording a new call. Paragraph extraction uses the existing Gemini
   configuration. The compact inquiry editor shows Quick Search and matching
   properties. Its parsed filter fields stay mounted for saving, without a
   separate requirement-summary or manual-filter section. The regular property
   search page continues to provide the existing manual filters.
   **Import from Call Notes** beside Quick Search opens a popup with calls linked
   to this inquiry. Preview and select the notes to copy into the description.
   Existing text is appended by default; replacing it is an explicit choice.
   Import only changes the draft. Use Search Properties to extract filters, then
   Save Inquiry to persist it. Blank notes cannot be imported,
   closed inquiries remain read-only, and the description is limited to 8,000 characters.
   Switching tabs preserves the draft and property selections, including while other
   inquiry details are updated. Navigation away asks before discarding unsaved work;
   property previews remain available without discarding it. Changes to description
   or imported notes require a fresh search before saving. Clear Filters resets all
   CRM criteria, including the hidden advanced fields, and restores Active status.
3. **Select Matching Properties:** PostgreSQL previews the top 100 matches at
   **80% or higher**. Select individual properties or all available matches, then
   use the single **Save Inquiry & Add Selected Properties** button beside
   Matching Properties to save the requirements and add that selection. With
   nothing selected it reads **Save Inquiry**. Saving keeps the current tab open;
   select Property Options to view the saved selection. Existing
   options show **In Property Options** and cannot be added twice. Saving with no
   selection only saves the requirements. Changed requirements invalidate the old
   selection until fresh matches are reviewed. Failed saves preserve selections.
   Existing options and appointment history remain intact; scores are refreshed
   without adding unselected recommendations. New inventory is included on the next refresh; there is no background
   matching schedule. Currency, opportunity and maximum price are mandatory matches when set;
   status defaults to Active. Properties without a known price are excluded when
   a maximum price is specified. Other specified criteria contribute to a weighted
   score. Blank criteria do not increase the score. Exact pasted references can
   also be selected using the shared search editor. Adding an option does not mark
   it as offered; record what was actually shared in Property Options.
   Unshared internal options without appointments offer **Remove**, with a confirmation
   popup. Removal retains an inquiry history entry. Shared options and options with
   any appointment history cannot be removed.
4. **Property Options:** mark inside properties actually offered. Enter the
   outside property count and notes, then label each generated outside option
   with a partner/property reference. Both types are individually selectable for
   appointments. The count measures outside options offered, not recommendations.
5. **Appointments:** record or update the scheduled time, notes, feedback, and
   status: scheduled, completed, cancelled, or no-show. Internal appointments also
   produce property-history entries. Those staff-visible entries contain the
   appointment status, time, and actor, without customer names, phone numbers, or
   private CRM notes. Appointment times always use Sri Lanka time.
6. **Close Inquiry:** enter a successful, closed, or lost outcome and summary.
   Scheduled appointments must first be completed, cancelled, or marked no-show.
   Scheduled calls must be completed or cancelled too. Closed records are read-only
   until reopened. Their entire history is retained. The inquiry uses plain tabs
   without numbered steps, completion ticks or Next/Continue buttons. Timeline is
   available separately.

Client remarks, customer feedback, follow-up dates, calls, options, appointments,
and paginated timelines are available within the same page. Client, call and inquiry
history uses pages of 50 with Newer/Older controls; older entries remain accessible.
Popups move/trap/restore keyboard focus, make the background inert and lock page
scrolling, including stacked dialogs. Lists are paginated
at 25 records; name and phone searches work across the selected tab.

## Implementation and validation

- `web/src/app/app/crm/`: page, UI, and authorized server actions.
- `web/src/lib/crm.ts`: shared types, input validation, and Sri Lanka time helpers.
- `0064_admin_crm.sql`: RLS, ranking, and transactional commands. CRM tables cannot
  be written directly by authenticated clients, including Admins; commands enforce
  lifecycle rules and write the timeline atomically. Stale saves are rejected.
- `0070_crm_clients_and_calls.sql`: client identity, per-call ownership, conversion,
  client audit events, and compatibility with existing inquiry operations.
- `0071_crm_selected_property_options.sql`: atomic, validated selection of preview
  matches, including preservation of previously added options and their history.
- `0072_crm_audit_fixes.sql`: canonical client phones, call maintenance/linking,
  revision guards, safe option removal, edit history and a hard maximum price.
- Existing search consumers retain their normal navigation and default behavior.
  The embedded callback and full paragraph-filter mode are opt-in.

Isolated tests do not access credentials or connect to live services. The database
test uses a minimal existing-schema fixture and applies the real CRM migration.
Browser checks use synthetic data and mocked server actions; they verify actual
shared search controls and CRM forms, rather than live Supabase integration.

Install optional test tooling without changing the project's dependencies:

```sh
npm install --no-save --package-lock=false @electric-sql/pglite@0.3.16 playwright-core@1.63.0
node scripts/tests/crm.integration.mjs
node scripts/tests/crm.contacts.integration.mjs
node scripts/tests/crm.selection.integration.mjs
node scripts/tests/crm.audit.integration.mjs
node scripts/tests/crm.browser.mjs
node scripts/tests/crm.calendar.mjs
```

After explicitly applying the migrations to the configured database, verify only
its schema and permissions with `npx tsx scripts/tests/crm.live-schema.ts`. This
separate, read-only check uses `DATABASE_URL`; it reads no customer data and is not
part of the isolated test suites above.

The browser test needs a Playwright-compatible Chromium installation. Set
`CRM_TEST_BROWSER` to its executable path if it is not in Playwright's default
location. Both scripts also accept an explicit test-package module path as their
first argument. Screenshots are saved in the system temporary directory.
Contact integration checks also apply the actual migration to legacy data and test
preservation, multiple calls/inquiries, conversion retries, lifecycle isolation,
identity synchronization, rollback and RLS. Calendar read checks exercise the real server action against a synthetic database,
including complete month ranges, leap years, Sri Lanka boundaries, and Admin access.
Audit regression checks cover phone equivalence, duplicate prevention, follow-up
links, ownership, rescheduling, stale edits, before/after history, price limits,
protected appointment options and private legacy function permissions. Browser checks
also reproduce draft preservation, full clearing, stale-text blocking, focus isolation,
call links/corrections, option removal and history pagination. Action checks exercise
history scopes and pagination, inquiry ownership filters and canonical phone lookup.

Run web TypeScript and ESLint checks as usual. A normal production build requires
access to Google Fonts for the existing Arimo font. In a restricted environment,
Next's test-only `NEXT_FONT_GOOGLE_MOCKED_RESPONSES` can isolate that network
dependency during compilation; never use a mock font response for deployment.
