# Migration completion report — 31 December 2026

**Follow-up audit:** the core records reconcile, but application ownership filters
and one pending Republish request have high-priority gaps. Completion of the data
transaction is not full application readiness. See
[the full audit](Migration_Audit_Report_2026-12-31.md) and its issue workbook.

**Status: committed and independently verified.** Only the new database was
updated. The migration made no writes to the legacy database or Google Drive.
All legacy source table hashes and the live legacy finance spreadsheet version
still matched their pre-migration values during the final read-only verification.

Production ledger commit: **31 December 2026, 23:01:04 Asia/Colombo
(17:31:04 UTC)**. Independent verification completed at **23:03:44 Asia/Colombo**.

## Imported and reconciled data

| Area | Result |
| --- | ---: |
| Properties | 11,358 |
| Newly available property references | 646 |
| Conflicting test properties replaced with legacy identities | 32 |
| Authoritative apartment complexes | 177 |
| Extra test complexes removed after resolving property links | 11 |
| Property status/history events | 16,272 |
| Approved social-media tasks awaiting completion | 86 |
| Publish/republish requests awaiting approval | 9 |
| Pending data-change requests | 3 |
| Completed legacy social-media tasks imported as history | 2,800 |
| Staff request records, including history | 3,479 |
| Finance invoices | 552 |
| Total invoiced | LKR 91,089,988.14 |
| Recorded cumulative receipts | LKR 85,567,279.84 |

Legacy values won shared business fields as requested. The live legacy invoice
tracker, identified from the legacy application code and exported through a
read-only Drive connection, supplied invoices, payments, agent allocations and
targets. The older root Excel workbook was not used as the finance authority.

## Preserved data and identities

- All nine current staff profiles, their roles, contact details and active flags
  were preserved. Auth accounts and passwords were not imported or modified.
- The user-confirmed legacy name **Jeyendran** maps to the existing **Jeyandran**
  account for attribution. The current account itself was not renamed.
- Nineteen unrelated application tables matched their complete pre-migration
  row hashes, including CRM data, the agent directory and payment-voucher data.
- Imported Ikman spreadsheet history was retained and its property links were
  reconciled against the authoritative directory. Completed social work went to
  history rather than being recreated as pending work.
- Four legacy partner business records were imported without legacy passwords
  or creation of Auth logins.
- Conflicting test identities and affected database dependencies were archived
  before replacement. Photo ordering metadata for those test properties was
  removed from live tables after archival; no Drive photo or document was moved
  or deleted.

## Source data limitations retained transparently

The plan recorded **166 conversion notes**. Original values are retained in each
property's `legacy_raw` and the private migration source archive. Uninterpretable
typed values were left null rather than invented. This includes 32 source prices
stored as hash characters instead of a numeric amount. Historical `Buy` and
`Rent Wanted` opportunity types were retained, rather than changed to sales.

Existing finance over-allocation entries and one LKR 100 overpayment were kept
as recorded in the authoritative source. This migration did not silently correct
those business records.

## Safety and verification evidence

Before production execution, the exact plan passed **31 offline safety tests,
21 restored-database workflow checks and four rollback/idempotency checks**.
Root TypeScript checking passed. The isolated restore matched the business-table
row hashes in the pre-migration snapshot.

Production execution locked the affected target tables, checked every
pre-migration table hash, archived the before-state and kept foreign keys and
check constraints enforced. All business-data changes and the committed run
ledger used one transaction. PostgreSQL opportunity enum additions required a
separate metadata commit. Source hashes and the live finance version were checked
again immediately before commit.

Independent post-commit verification passed all 15 check groups:

- Exact committed plan and run identity.
- Imported property, complex, event and queue fields; invoice values, receipts
  and agent allocations; complete raw legacy property data.
- Staff preservation, task counts, pending data-change counts and all archived
  before-state hashes.
- Enabled application triggers, restricted recovery-archive access and hashes
  of the 19 untouched application tables.
- Production social queue and dashboard RPC execution.
- Unchanged legacy source table hashes and finance spreadsheet version.

The local restore used Auth UUID stubs and a text stand-in for the PostGIS
location field. It did not rehearse real Auth sign-in or PostGIS operations.
Production PostGIS columns and indexes were retained. Interactive browser login
and external file-opening checks are outside these database verification results.

## Recovery artifacts

Run ID: `6b70b99d-ec4a-4940-b7ce-5c00a73cf634`.

Plan SHA-256:
`28ad8d6cab1047fd3c1078d45b76676770601222d581224e7aa06b5e63b92097`.

Execution plan, rehearsal results, committed result and independent verification:
`data/clean/cutover-execution/2026-12-31T17-27-02-853Z-adf968fb-c15d-4b07-878f-e74976a5c18c/`.

Pre-migration target backup:
`data/clean/target-recovery-backups/2026-12-31T17-05-08-753Z-26680f74-f7c5-46c6-8418-242e37704235/target-before.dump`.

Backup size: **5,175,164 bytes**. SHA-256:
`a708a0fe2518607247bdacf42dd441300be8bc31931790d896a4e66547378ebf`.

The logical backup includes schemas, data and Auth/Storage metadata. It excludes
external Drive/Storage file contents, PostgreSQL roles and ownership/ACL recovery.
Private in-database recovery records are stored under `legacy_migration`, with
application-role access revoked. Keep the backup and local evidence private.

No application deployment, legacy write freeze, legacy permission change or
legacy retirement was performed. Later legacy changes will need a new reviewed
delta; this cutover is not a continuing synchronization job. Recovery must account
for new-system writes made after cutover and must not blindly overwrite live work.
