# Legacy cutover runbook

## Audit remediation: 1 January 2027

The subsequent fixes in `0111` and `0112` have been applied to the target with a
fresh backup, an exact-SQL local rehearsal and a transactional run ledger.
See [the resolution report](../Migration_Audit_Resolution_2027-01-01.md). The web
changes are built and tested but are not yet released to the hosted application.
The user deferred uncertain prices, finance exceptions and photo provenance.
Nine earlier requests were restored to explicit admin review; no approval,
platform selection or business completion was fabricated. The exact test profile
was deactivated under the later instruction to fix the audit findings.

## Completed production cutover: 31 December 2026

The subsequent [full migration audit](../Migration_Audit_Report_2026-12-31.md)
confirmed the core records, Auth preservation and backup, but identified two
high-priority application/workflow gaps plus legacy handoff and media review
items. A committed migration and plan-verification pass do not imply complete
go-live readiness. Audit scripts use read-only database/Drive access; they do not
apply corrections.

The user explicitly authorized migration into the new database while leaving the
legacy database unchanged. The transactional executor committed at
**17:31:04 UTC (23:01:04 Asia/Colombo)**, run
`6b70b99d-ec4a-4940-b7ce-5c00a73cf634`.

Result: **11,358 properties, 177 apartment complexes, 16,272 status events and
552 invoices**. Current staff profiles and Auth accounts were retained. The
user-confirmed legacy name `Jeyendran` maps to the current `Jeyandran` profile;
the profile itself was not renamed. Legacy database and Drive access used read
operations only.

Local evidence (business data is Git-ignored):

- Execution plan, rehearsals and committed result:
  `data/clean/cutover-execution/2026-12-31T17-27-02-853Z-adf968fb-c15d-4b07-878f-e74976a5c18c/`.
- Plan SHA-256:
  `28ad8d6cab1047fd3c1078d45b76676770601222d581224e7aa06b5e63b92097`.
- Complete logical target backup and restore evidence:
  `data/clean/target-recovery-backups/2026-12-31T17-05-08-753Z-26680f74-f7c5-46c6-8418-242e37704235/`.
- Pre-migration immutable comparison snapshot:
  `data/clean/migration-snapshots/2026-12-31T17-05-32-594Z-0ec9de22-9602-4230-b541-de94f6b29a63/`.

The following comparison tools still perform **no writes**. Execution uses the
separate `execute-cutover.ts` entry point and cannot be enabled by the comparison
policy. Do not use the old overwrite loaders or regenerate/reapply this completed
cutover to synchronize later changes.

Independent post-commit verification passed all 15 check groups, including the
unchanged source hashes, staff profiles, 19 untouched application tables and
production dashboard/queue RPCs. See the root
[`Migration_Completion_Report_2026-12-31.md`](../Migration_Completion_Report_2026-12-31.md).

## Confirmed business decisions

The user explicitly selected these rules, saved in
`config/migration-authority.json`:

- Legacy properties win, including all conflicting property numbers. Conflicting
  target listings are test identities; do not retain them as additional live
  listings or merge their linked test records into the authoritative property.
- Legacy values win for shared business details. A common historical baseline is
  no longer needed to decide which system is authoritative. Invalid dates,
  duplicate source identities and incompatible typed values still require checks.
- Only the legacy apartment-complex directory belongs in the final directory.
  Resolve property links from legacy; when no specific directory entry is given,
  use no foreign-key link and retain the original legacy label. Do not invent a
  complex/tower or retain an extra test directory entry.
- Finance comes from the live legacy INVOICE Tracker. Its source is a separate
  Google spreadsheet referenced by `Script/Code.gs.txt`, not a legacy Supabase
  invoice table. The exact spreadsheet was successfully exported with read-only
  Drive permissions; the older root Excel file is not the final source.
- Keep all current staff profiles, roles, active flags, contact details and Auth
  accounts unchanged. Link attribution to a verified existing identity by exact
  name or unique normalized phone. Retain unmatched old names as historical text;
  do not create accounts or guess a match by first name.

These policy decisions select business authority and cannot enable writes. The
user separately authorized execution of this cutover. The target backup and
before-state archive preserve replaced testing data. Dependency checks isolate
conflicting test identities from authoritative listings. No broad CRM or Drive
deletion was authorized or performed.

## Commands and artifacts

From the repository root, with the established root `.env` / `.env.local`:

```sh
npm run migrate:compare -- --fresh
npm run migrate:compare -- --snapshot=data/clean/migration-snapshots/<complete-run>
npm run migrate:typecheck
npm run migrate:test-safety
```

To obtain the current authoritative finance source, first run:

```sh
npm run migrate:finance-source -- --read
npm run migrate:compare -- --fresh "--workbook=<exported workbook path>"
```

The discovery command verifies the exact spreadsheet ID from the legacy code,
exports using a read-only Drive scope and checks that the file version did not
change during export. It saves a byte-bound source manifest beside the workbook.
A same-name file alone is not accepted as proof of source identity. The comparator
verifies that manifest before parsing. A missing, empty, tampered or unverified
finance source cannot authorize finance replacement. Re-export at final cutover.

`migrate:snapshot` (also `migrate:export`) only takes the snapshots. `migrate:sync`
now invokes the comparison; it does not retain an apply mode. Both `--fresh` and
`--snapshot` are explicit, mutually exclusive choices. Unknown flags fail closed.
An optional `--baseline=<earlier-complete-snapshot-directory>` compares both sides
against that earlier snapshot. A baseline that already differed is never treated
as proof that a legacy value may overwrite the target. The old September raw
exports have no verified successful apply manifest and are not selected silently.
The saved authority policy is applied automatically when present; `--policy=<file>`
can select it explicitly. It overrides business winner selection only. Raw
differences, source validation, immutable snapshots and write guards remain.

Outputs:

- `data/clean/migration-snapshots/<run>/`: redacted source and target JSON plus
  a complete manifest, row counts, table hashes, schema, constraints and triggers.
- `data/clean/migration-comparisons/<run>/`: report JSON, summary, Markdown and
  a manifest linking the report and source snapshot hashes.
- Root `Migration_Readiness_Comparison_<date>.xlsx` (a unique timestamp is added
  if that filename already exists): references, field-level before/after values,
  collision review, complexes and links, queues, history, accounts, cities,
  finance, integrity results and coverage. Filter each sheet to review a category.

Files are created with exclusive creation; previous exports and reports are not
overwritten. Business snapshots and workbooks stay local and are ignored by Git.
Keep access to these business-data files limited to the migration team. Credential
fields are removed before snapshot serialization. A report hash is an integrity
check, not an approval or authorization to migrate.

## Read-only guarantees

Legacy access uses GET requests only. Pagination has deterministic ordering,
verified exact counts, explicit failures for incomplete pages and duplicate IDs.
Optional-table absence is distinguished from authentication/network failures.
The discovered public legacy tables are included, not silently discarded.
Two complete matching source reads detect changes during collection. This is a
consistency check, not a substitute for a transactional snapshot or write freeze.

Comparison target access verifies that the PostgreSQL connection identifies the configured
new project, different from legacy. The connection defaults to read-only and
also opens an explicit repeatable-read read-only transaction. PostgreSQL JSON
serialization preserves timestamps, custom enum arrays and nested values. It
reads the public/finance tables and catalogs and then rolls back. A complete
manifest is written only after all reads finish; incomplete runs cannot be used.

`--apply`, `--force`, `--replace-collisions` and `--unlink-extras` are rejected by
the comparison/snapshot entries. The old full loader, social importer (even its
rollback dry run), workbook property writers and finance overwrite execution are
blocked before connection. The complex importers retain previews but their apply
modes are blocked. Bulk `apply_all.sql` / implicit schema reset execution is also
blocked; unrelated future schema changes require an explicit numbered filename.
This is an application safeguard, not revocation of privileged database credentials.

## Comparison and preservation rules

| Area | Preparation behavior |
| --- | --- |
| Properties | Compare every mapped legacy field. Source-only records remain candidates, not executed inserts. With the saved policy, legacy wins and conflicting target test identities/dependencies are excluded after archive. Without that policy, retain both for review. Numeric/padded source duplicates remain blocked. |
| Shared edits | Record before/after values and three-way classifications. The saved explicit user policy chooses legacy for shared business fields; without it, no baseline means no inferred winner. |
| Legacy formats | Normalize Estate to Commercial Property / Estate; explicit `1 Slot` / `2 Slots`, `No Dedicated Parking`, `15 Years`, `Brand new`, and the known `Fully Furnishesd` typo. Ambiguous free text, dates and invalid numbers are reported. Never numeric-cast phones or refs. Missing source columns cannot clear newer fields. |
| Staff | Keep current staff unchanged. Match exact names or unique normalized phones; ambiguous identities stay unlinked. No first-name guessing, account creation, role changes, password copying or Auth replacement. |
| Complexes | Compare authoritative names and shared fields. The saved policy plans a legacy-only directory and a nullable link plan for affected properties. Free-text development labels do not become invented towers. No delete/unlink is executed. |
| Social queue | Inspect existing rows and missing ones. With saved authority, legacy pending/completion evidence wins over test progress; target-only test tasks are archive candidates. Missing approval/platform evidence is never fabricated. Completed records go to history, never new pending work. |
| History | Compare current and archive tables, deduplicate full normalized identity including comments and request metadata, and retain raw-row fingerprints. Existing events with changed metadata are distinct review cases. Missing historical events are archive candidates, never inserted into operational tables during preparation. |
| Finance | Compare verified live legacy invoices, cumulative payments and agent allocations separately. The saved policy chooses verified legacy data over testing edits. Retain before-state for archive; never replace using an unverified/empty workbook. Flag over-crediting and reconciliation facts without silently adjusting them. |
| CRM / agents / Ikman | Preserve target records, blacklists, legal notes, imported workbook history and tasks. Legacy partner logins are distinct from CRM property agents. The empty legacy Republish Queue is not a mapping to new Ikman workflow records. |
| Cities / retired features | Compare curated settings and city names used on listings. Unmatched names need review against the app fallback directory. Messages are snapshotted for provenance; the retired messaging feature is not recreated. |

The Reference Collisions sheet records the user's legacy-wins decision. The
Complex Link Plan, Staff Mapping and Test Dependencies sheets make the resulting
relationships explicit. Test dependencies must not silently follow a reused
property number into a different real listing. The workbook is a review aid, not
an executable import specification.

## Preparation gates used before execution

The checklist below records the original preparation requirements. The completed
executor and actual rehearsal evidence are described in the next section. It is
not a statement that migration remains pending.

1. **Validate the resulting identity and dependency plan.** Legacy authority and
   current staff retention are confirmed. Validate source uniqueness, typed
   conversions, nullable complex links and isolation of test dependencies; the
   source-winner decisions do not need to be requested again.
2. **Refresh complete final sources.** Re-export the verified live invoice tracker; inventory
   Drive folders/photos/documents and validate file references separately. Auth,
   storage objects and Drive contents are outside these business-table snapshots.
3. **Create a recoverable backup and test restoration in isolation.** A local
   JSON comparison snapshot is not a full database backup. Confirm the project
   backup/PITR procedure and retain a complete logical backup, schema, roles and
   the required Auth/storage recovery path. Verify a restore in a disposable
   environment, including counts and representative authenticated workflows.
   PostgreSQL 17 tools were subsequently found outside PATH. A complete logical
   dump and isolated business-schema restore rehearsal were completed. See the
   scope limits below; this was not a full Auth login or PostGIS rehearsal.
4. **Implement and rehearse a reviewed transactional executor.** It must consume
   explicit approved resolutions bound to source/target fingerprints, reject
   stale data, acquire an advisory lock, and apply one transaction with a run
   ledger. Separate archival provenance from operational events so history cannot
   create tasks. Reconcile queue versions without resetting progress. Verify
   postconditions and idempotency before commit; roll back any failure. Current
   comparison JSON deliberately has `can_apply: false` and cannot be used as an
   execution plan. Old blocked writers must not be re-enabled as a shortcut.
5. **Rehearse business workflows in an isolated restored database.** Test pending
   approvals, lost/drop/closed direct routing, user ownership and My Requests,
   Ikman user decision → admin approval → social manager completion, history,
   finance agent shares/payments and Drive attachment permissions. Synthetic
   comparator tests do not replace this rehearsal.
6. **Agree a short cutover window.** Freeze legacy and target business writes,
   stop automated jobs, take final backups and new matching snapshots, regenerate
   and review the delta. Recheck the approved plan against current hashes. Get
   explicit authorization for the concrete migration. No freeze has been imposed.
7. **Only then migrate and validate before reopening writes.** Verify row counts,
   identities, field totals, finance balances and allocations, queue/history
   totals, media/documents, role access and representative staff logins. Record
   the successful run and keep rollback available. Keep legacy read-only as the
   agreed archive after validation; do not destroy it at cutover.

## Validation scope

`migrate:test-safety` uses synthetic fixtures, mock legacy reads, temporary local
files and subprocess rejection checks. It verifies date/array handling, redaction,
reference collisions, true three-way classification, non-destructive comparison,
queue progress/evidence, history deduplication including archive, integrity
reporting, tamper rejection and early write guards. It does not contact live
databases. `migrate:typecheck` checks the preparation modules. The root TypeScript
configuration also resolves the shared web aliases used by maintenance scripts,
so `npm run typecheck` can check the complete script project.

## Transactional execution and recovery

`backup-target.ts` created a 5,175,164-byte custom-format PostgreSQL dump before
any production changes. SHA-256:
`a708a0fe2518607247bdacf42dd441300be8bc31931790d896a4e66547378ebf`.
The dump includes database schemas/data and Auth/Storage metadata. PostgreSQL
roles, ownership/ACL restoration and external Drive/Storage file contents are
outside this backup. The isolated restore used Auth UUID stubs and a text stand-in
for the PostGIS location field; production PostGIS columns and indexes were kept.
All restored business-table row hashes matched the pre-migration snapshot.

`cutover-execution-plan.ts` built a separate immutable execution plan from the
verified source snapshot, exact live finance export and authority policy.
`execute-cutover.ts` required the expected plan hash, verified backup, exact
executor rehearsal, workflow checks and rollback/retry checks before production.
The final plan passed 31 offline safety tests, 21 local workflow checks and four
atomicity/idempotency checks. Root TypeScript checks passed.

Execution locked affected target tables, checked their before-state hashes and
archived every application table in private `legacy_migration.before_state`.
Legacy source data, finance cells and conversion notes were preserved separately
in the same private schema. Application roles cannot access this archive.
All business replacements, archive writes and the run ledger committed together;
PostgreSQL enum additions were a separate required metadata commit. Foreign keys
and check constraints remained enforced. Application triggers were restored to
their original states before commit.

All 11 source table hashes and the live finance spreadsheet version were checked
before execution and again just before commit. The importer uses GET-only legacy
access and a read-only Google Drive scope. It never opens a writable legacy SQL
connection. A source or target mismatch aborts the transaction. Exact-plan retries
use the committed ledger and do not reapply records.

The 32 colliding testing properties were replaced with authoritative legacy
identities after archiving dependencies; 11 extra apartment-complex entries were
removed after resolving property links. Related test photo ordering metadata was
archived, but no Drive file was moved or deleted. Completed legacy social work
became history, not new tasks. Existing unrelated CRM, agent-directory,
finance-voucher and imported Ikman spreadsheet history records were retained.

Independent read-only verification can be rerun with:

```sh
npm run migrate:verify-target -- --plan=<committed-plan-directory>
```

This checks committed data, raw source preservation, staff profiles, before-state
archive hashes, untouched application tables, production queue/dashboard RPCs,
and unchanged legacy source hashes/finance version. A later legitimate business
edit can cause comparison to the cutover plan to fail; investigate the delta
instead of reapplying the migration. Verification files are created exclusively
with unique names beside the committed plan.

Keep the recovery backup and private before-state archive. A rollback is a
separate target-only recovery operation that must account for business writes
after cutover; never restore blindly over new live work. Legacy remains an
independent system: no legacy write freeze, permission change or retirement was
performed by this migration.
